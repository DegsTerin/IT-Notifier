using System.Security.Cryptography;
using System.Text;
using Npgsql;

namespace ITNotifier.Infrastructure.Notifications;

/// <summary>
/// Stores one encrypted Web Push subscription per browser endpoint and user.
/// </summary>
public sealed class PostgresPushSubscriptionStore(
    NpgsqlDataSource dataSource,
    PushSubscriptionCipher cipher)
{
    public async Task UpsertAsync(
        string ownerId,
        string endpoint,
        string p256dh,
        string auth,
        CancellationToken cancellationToken)
    {
        ArgumentException.ThrowIfNullOrWhiteSpace(ownerId);
        ArgumentException.ThrowIfNullOrWhiteSpace(endpoint);
        ArgumentException.ThrowIfNullOrWhiteSpace(p256dh);
        ArgumentException.ThrowIfNullOrWhiteSpace(auth);

        var endpointHash = Convert.ToHexString(
            SHA256.HashData(Encoding.UTF8.GetBytes(endpoint))).ToLowerInvariant();

        await using var connection = await dataSource.OpenConnectionAsync(cancellationToken);
        await using var command = new NpgsqlCommand(
            """
            INSERT INTO push_subscriptions
                (subscription_id, owner_id, endpoint_hash, endpoint_ciphertext,
                 p256dh_ciphertext, auth_ciphertext, created_at, updated_at)
            VALUES
                (@id, @owner, @hash, @endpoint, @p256dh, @auth, now(), now())
            ON CONFLICT (endpoint_hash) DO UPDATE SET
                owner_id = EXCLUDED.owner_id,
                endpoint_ciphertext = EXCLUDED.endpoint_ciphertext,
                p256dh_ciphertext = EXCLUDED.p256dh_ciphertext,
                auth_ciphertext = EXCLUDED.auth_ciphertext,
                updated_at = now();
            """,
            connection);
        command.Parameters.AddWithValue("id", Guid.NewGuid());
        command.Parameters.AddWithValue("owner", ownerId);
        command.Parameters.AddWithValue("hash", endpointHash);
        command.Parameters.AddWithValue("endpoint", cipher.Encrypt(endpoint));
        command.Parameters.AddWithValue("p256dh", cipher.Encrypt(p256dh));
        command.Parameters.AddWithValue("auth", cipher.Encrypt(auth));
        await command.ExecuteNonQueryAsync(cancellationToken);
    }

    public async Task<bool> DeleteAsync(
        string ownerId,
        string endpoint,
        CancellationToken cancellationToken)
    {
        ArgumentException.ThrowIfNullOrWhiteSpace(ownerId);
        ArgumentException.ThrowIfNullOrWhiteSpace(endpoint);

        var endpointHash = Convert.ToHexString(
            SHA256.HashData(Encoding.UTF8.GetBytes(endpoint))).ToLowerInvariant();

        await using var connection = await dataSource.OpenConnectionAsync(cancellationToken);
        await using var command = new NpgsqlCommand(
            """
            DELETE FROM push_subscriptions
            WHERE owner_id = @owner AND endpoint_hash = @hash;
            """,
            connection);
        command.Parameters.AddWithValue("owner", ownerId);
        command.Parameters.AddWithValue("hash", endpointHash);
        return await command.ExecuteNonQueryAsync(cancellationToken) > 0;
    }

    public async Task<int> CountAsync(string ownerId, CancellationToken cancellationToken)
    {
        ArgumentException.ThrowIfNullOrWhiteSpace(ownerId);
        await using var connection = await dataSource.OpenConnectionAsync(cancellationToken);
        await using var command = new NpgsqlCommand(
            "SELECT count(*)::int FROM push_subscriptions WHERE owner_id = @owner;",
            connection);
        command.Parameters.AddWithValue("owner", ownerId);
        return (int)(await command.ExecuteScalarAsync(cancellationToken))!;
    }
}
