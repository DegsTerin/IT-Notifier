using System.Net.Http.Json;
using ITNotifier.Application.Monitoring;

namespace ITNotifier.Infrastructure.Monitoring;

/// <summary>
/// Polls Prometheus target metadata and database reachability metrics.
/// A target-list failure marks inventory unavailable; optional database query
/// failures leave only the affected database service in an unknown state.
/// </summary>
public sealed class PrometheusTargetSource(HttpClient httpClient) : IMonitoringInventorySource
{
    public async Task<MonitoringInventorySnapshot> PollAsync(
        DateTimeOffset attemptedAt,
        CancellationToken cancellationToken)
    {
        try
        {
            var targetsTask = GetRequiredAsync("api/v1/targets?state=active", cancellationToken);
            var postgresTask = GetOptionalQueryAsync("pg_up", cancellationToken);
            var mysqlTask = GetOptionalQueryAsync("mysql_up", cancellationToken);
            var sqlServerTask = GetOptionalQueryAsync(
                "windows_service_state{service=\"MSSQLSERVER\",state=\"running\"}",
                cancellationToken);

            await Task.WhenAll(targetsTask, postgresTask, mysqlTask, sqlServerTask);

            var parsed = PrometheusTargetParser.Parse(
                await targetsTask,
                postgresTask.Result.Content,
                mysqlTask.Result.Content,
                attemptedAt,
                sqlServerTask.Result.Content);

            var optionalErrors = new[] { postgresTask.Result.Error, mysqlTask.Result.Error, sqlServerTask.Result.Error }
                .Where(error => !string.IsNullOrWhiteSpace(error))
                .ToArray();

            return optionalErrors.Length == 0
                ? parsed
                : parsed with
                {
                    LastError = "One or more database health queries failed. Affected database services are shown as unknown."
                };
        }
        catch (OperationCanceledException) when (cancellationToken.IsCancellationRequested)
        {
            throw;
        }
        catch
        {
            return MonitoringInventorySnapshot.Unavailable(
                attemptedAt,
                "Prometheus target inventory could not be retrieved.");
        }
    }

    private async Task<string> GetRequiredAsync(
        string relativeUri,
        CancellationToken cancellationToken)
    {
        using var response = await httpClient.GetAsync(
            new Uri(relativeUri, UriKind.Relative),
            HttpCompletionOption.ResponseHeadersRead,
            cancellationToken);
        response.EnsureSuccessStatusCode();
        return await response.Content.ReadAsStringAsync(cancellationToken);
    }

    private async Task<(string? Content, string? Error)> GetOptionalQueryAsync(
        string metric,
        CancellationToken cancellationToken)
    {
        try
        {
            var uri = "api/v1/query?query=" + Uri.EscapeDataString(metric);
            return (await GetRequiredAsync(uri, cancellationToken), null);
        }
        catch (OperationCanceledException) when (cancellationToken.IsCancellationRequested)
        {
            throw;
        }
        catch
        {
            return (null, metric + " query failed");
        }
    }
}
