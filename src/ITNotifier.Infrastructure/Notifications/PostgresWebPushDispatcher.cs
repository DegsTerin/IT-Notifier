using System.Net;
using System.Text.Json;
using Npgsql;
using WebPush;

namespace ITNotifier.Infrastructure.Notifications;

/// <summary>
/// Expands the durable notification outbox and delivers individual push attempts.
/// Each subscription has an independent retry record, so a partial batch does not
/// resend to devices that already accepted the notification.
/// </summary>
public sealed class PostgresWebPushDispatcher(
    NpgsqlDataSource dataSource,
    PushSubscriptionCipher cipher,
    WebPushConfiguration configuration,
    IWebPushClient client)
{
    // Provider acceptance is the delivery boundary; operating-system display cannot be confirmed.
    private const int MaximumAttempts = 12;
    private static readonly JsonSerializerOptions JsonOptions = new(JsonSerializerDefaults.Web);
    private readonly IWebPushClient _client = client;
    private readonly VapidDetails _vapid = new(
        configuration.Subject,
        configuration.PublicKey,
        configuration.PrivateKey);

    public async Task<int> DispatchBatchAsync(
        int batchSize,
        CancellationToken cancellationToken)
    {
        if (batchSize is < 1 or > 100)
            throw new ArgumentOutOfRangeException(nameof(batchSize));

        await ExpandOutboxAsync(batchSize, cancellationToken);

        var delivered = 0;
        for (var index = 0; index < batchSize; index++)
        {
            var delivery = await ClaimDeliveryAsync(cancellationToken);
            if (delivery is null)
                break;

            await SendDeliveryAsync(delivery, cancellationToken);
            delivered++;
        }

        await CompleteOutboxEventsAsync(cancellationToken);
        return delivered;
    }

    private async Task ExpandOutboxAsync(int batchSize, CancellationToken cancellationToken)
    {
        await using var connection = await dataSource.OpenConnectionAsync(cancellationToken);
        await using var transaction = await connection.BeginTransactionAsync(cancellationToken);

        // Do not replay stale events after a long Worker or push-configuration outage.
        await using (var expire = new NpgsqlCommand(
            """
            UPDATE notification_outbox
            SET expanded_at = now(),
                dispatched_at = now(),
                last_error = 'Expired before push delivery.'
            WHERE expanded_at IS NULL
              AND created_at < now() - interval '24 hours';
            """,
            connection,
            transaction))
        {
            await expire.ExecuteNonQueryAsync(cancellationToken);
        }

        var pendingIds = new List<Guid>();
        await using (var select = new NpgsqlCommand(
            """
            SELECT outbox_id
            FROM notification_outbox
            WHERE expanded_at IS NULL
            ORDER BY created_at
            LIMIT @limit
            FOR UPDATE SKIP LOCKED;
            """,
            connection,
            transaction))
        {
            select.Parameters.AddWithValue("limit", batchSize);
            await using var reader = await select.ExecuteReaderAsync(cancellationToken);
            while (await reader.ReadAsync(cancellationToken))
                pendingIds.Add(reader.GetGuid(0));
        }

        foreach (var outboxId in pendingIds)
        {
            await using (var insert = new NpgsqlCommand(
                """
                INSERT INTO notification_deliveries
                    (delivery_id, outbox_id, subscription_id)
                SELECT gen_random_uuid(), o.outbox_id, s.subscription_id
                FROM push_subscriptions s
                INNER JOIN notification_outbox o ON o.outbox_id = @outbox_id
                LEFT JOIN push_notification_preferences p ON p.owner_id = s.owner_id
                WHERE
                    CASE o.severity
                        WHEN 'Critical' THEN COALESCE(p.critical_enabled, true)
                        WHEN 'Warning' THEN COALESCE(p.warning_enabled, true)
                        WHEN 'Information' THEN COALESCE(p.information_enabled, true)
                        ELSE true
                    END
                    AND CASE o.event_type
                        WHEN 'IncidentResolved' THEN COALESCE(p.incident_recovery_enabled, true)
                        WHEN 'SourceUnavailable' THEN COALESCE(p.source_health_enabled, true)
                        WHEN 'SourceRecovered' THEN COALESCE(p.source_health_enabled, true)
                        ELSE true
                    END
                ON CONFLICT (outbox_id, subscription_id) DO NOTHING;
                """,
                connection,
                transaction))
            {
                insert.Parameters.AddWithValue("outbox_id", outboxId);
                await insert.ExecuteNonQueryAsync(cancellationToken);
            }

            await using (var update = new NpgsqlCommand(
                """
                UPDATE notification_outbox
                SET expanded_at = now(),
                    dispatched_at = CASE
                        WHEN NOT EXISTS (
                            SELECT 1 FROM notification_deliveries
                            WHERE outbox_id = @outbox_id
                        ) THEN now()
                        ELSE dispatched_at
                    END
                WHERE outbox_id = @outbox_id;
                """,
                connection,
                transaction))
            {
                update.Parameters.AddWithValue("outbox_id", outboxId);
                await update.ExecuteNonQueryAsync(cancellationToken);
            }
        }

        await transaction.CommitAsync(cancellationToken);
    }

    private async Task<PendingDelivery?> ClaimDeliveryAsync(CancellationToken cancellationToken)
    {
        await using var connection = await dataSource.OpenConnectionAsync(cancellationToken);
        await using var transaction = await connection.BeginTransactionAsync(cancellationToken);

        PendingDelivery? delivery = null;
        await using (var select = new NpgsqlCommand(
            """
            SELECT d.delivery_id, d.subscription_id, d.attempt_count + 1,
                   o.event_key, s.endpoint_ciphertext, s.p256dh_ciphertext, s.auth_ciphertext,
                   o.title, o.body, o.target_url, o.severity, o.event_type, o.occurred_at
            FROM notification_deliveries d
            INNER JOIN push_subscriptions s ON s.subscription_id = d.subscription_id
            INNER JOIN notification_outbox o ON o.outbox_id = d.outbox_id
            WHERE d.completed_at IS NULL
              AND d.failed_at IS NULL
              AND d.next_attempt_at <= now()
              AND (d.lease_until IS NULL OR d.lease_until < now())
            ORDER BY d.next_attempt_at, d.delivery_id
            LIMIT 1
            FOR UPDATE OF d SKIP LOCKED;
            """,
            connection,
            transaction))
        {
            await using var reader = await select.ExecuteReaderAsync(cancellationToken);
            if (await reader.ReadAsync(cancellationToken))
            {
                delivery = new PendingDelivery(
                reader.GetGuid(0),
                reader.GetGuid(1),
                reader.GetInt32(2),
                reader.GetString(3),
                reader.GetString(4),
                reader.GetString(5),
                reader.GetString(6),
                reader.GetString(7),
                reader.GetString(8),
                reader.GetString(9),
                reader.GetString(10),
                reader.GetString(11),
                reader.GetFieldValue<DateTimeOffset>(12));
            }
        }

        if (delivery is null)
        {
            await transaction.CommitAsync(cancellationToken);
            return null;
        }

        await using (var update = new NpgsqlCommand(
            """
            UPDATE notification_deliveries
            SET attempt_count = @attempt,
                lease_until = now() + interval '90 seconds'
            WHERE delivery_id = @id;
            """,
            connection,
            transaction))
        {
            update.Parameters.AddWithValue("attempt", delivery.Attempt);
            update.Parameters.AddWithValue("id", delivery.DeliveryId);
            await update.ExecuteNonQueryAsync(cancellationToken);
        }

        await transaction.CommitAsync(cancellationToken);
        return delivery;
    }

    private async Task SendDeliveryAsync(
        PendingDelivery delivery,
        CancellationToken cancellationToken)
    {
        try
        {
            var subscription = new PushSubscription(
                cipher.Decrypt(delivery.EndpointCiphertext),
                cipher.Decrypt(delivery.P256dhCiphertext),
                cipher.Decrypt(delivery.AuthCiphertext));
            var payload = JsonSerializer.Serialize(new
            {
                eventKey = delivery.EventKey,
                title = delivery.Title,
                body = delivery.Body,
                url = delivery.TargetUrl,
                severity = delivery.Severity,
                eventType = delivery.EventType,
                occurredAt = delivery.OccurredAt
            }, JsonOptions);

            await _client.SendNotificationAsync(
                subscription,
                payload,
                _vapid,
                cancellationToken);

            await using var connection = await dataSource.OpenConnectionAsync(cancellationToken);
            await using var transaction = await connection.BeginTransactionAsync(cancellationToken);
            await using (var updateDelivery = new NpgsqlCommand(
                """
                UPDATE notification_deliveries
                SET completed_at = now(), lease_until = NULL, last_error = NULL
                WHERE delivery_id = @id;
                """,
                connection,
                transaction))
            {
                updateDelivery.Parameters.AddWithValue("id", delivery.DeliveryId);
                await updateDelivery.ExecuteNonQueryAsync(cancellationToken);
            }

            await using (var updateSubscription = new NpgsqlCommand(
                """
                UPDATE push_subscriptions SET last_success_at = now()
                WHERE subscription_id = @id;
                """,
                connection,
                transaction))
            {
                updateSubscription.Parameters.AddWithValue("id", delivery.SubscriptionId);
                await updateSubscription.ExecuteNonQueryAsync(cancellationToken);
            }

            await transaction.CommitAsync(cancellationToken);
        }
        catch (WebPushException exception) when (
            exception.StatusCode is HttpStatusCode.Gone or HttpStatusCode.NotFound)
        {
            await RemoveExpiredSubscriptionAsync(delivery.SubscriptionId, cancellationToken);
        }
        catch (OperationCanceledException) when (cancellationToken.IsCancellationRequested)
        {
            throw;
        }
        catch (Exception exception)
        {
            var status = exception is WebPushException pushException
                ? $"HTTP {(int)pushException.StatusCode}"
                : exception.GetType().Name;
            await ScheduleRetryAsync(
                delivery.DeliveryId,
                delivery.Attempt,
                status,
                cancellationToken);
        }
    }

    private async Task RemoveExpiredSubscriptionAsync(
        Guid subscriptionId,
        CancellationToken cancellationToken)
    {
        await using var connection = await dataSource.OpenConnectionAsync(cancellationToken);
        await using var command = new NpgsqlCommand(
            "DELETE FROM push_subscriptions WHERE subscription_id = @id;",
            connection);
        command.Parameters.AddWithValue("id", subscriptionId);
        await command.ExecuteNonQueryAsync(cancellationToken);
    }

    private async Task ScheduleRetryAsync(
        Guid deliveryId,
        int attempt,
        string safeError,
        CancellationToken cancellationToken)
    {
        var delaySeconds = Math.Min(300, 5 * (int)Math.Pow(2, Math.Min(attempt - 1, 6)));
        await using var connection = await dataSource.OpenConnectionAsync(cancellationToken);
        await using var command = new NpgsqlCommand(
            """
            UPDATE notification_deliveries
            SET lease_until = NULL,
                last_error = @error,
                failed_at = CASE WHEN attempt_count >= @maximum THEN now() ELSE NULL END,
                next_attempt_at = now() + (@delay * interval '1 second')
            WHERE delivery_id = @id;
            """,
            connection);
        command.Parameters.AddWithValue("error", safeError);
        command.Parameters.AddWithValue("maximum", MaximumAttempts);
        command.Parameters.AddWithValue("delay", delaySeconds);
        command.Parameters.AddWithValue("id", deliveryId);
        await command.ExecuteNonQueryAsync(cancellationToken);
    }

    private async Task CompleteOutboxEventsAsync(CancellationToken cancellationToken)
    {
        await using var connection = await dataSource.OpenConnectionAsync(cancellationToken);
        await using var command = new NpgsqlCommand(
            """
            UPDATE notification_outbox o
            SET dispatched_at = now()
            WHERE o.expanded_at IS NOT NULL
              AND o.dispatched_at IS NULL
              AND NOT EXISTS (
                  SELECT 1
                  FROM notification_deliveries d
                  WHERE d.outbox_id = o.outbox_id
                    AND d.completed_at IS NULL
                    AND d.failed_at IS NULL
              );
            """,
            connection);
        await command.ExecuteNonQueryAsync(cancellationToken);
    }

    private sealed record PendingDelivery(
        Guid DeliveryId,
        Guid SubscriptionId,
        int Attempt,
        string EventKey,
        string EndpointCiphertext,
        string P256dhCiphertext,
        string AuthCiphertext,
        string Title,
        string Body,
        string TargetUrl,
        string Severity,
        string EventType,
        DateTimeOffset OccurredAt);
}
