using System.Reflection;
using Npgsql;

namespace ITNotifier.Infrastructure.Database;

/// <summary>
/// Applies embedded, idempotent PostgreSQL SQL migrations in lexical order.
/// A transaction-scoped advisory lock prevents API and Worker startup races.
/// </summary>
public sealed class PostgresDatabaseMigrator(NpgsqlDataSource dataSource)
{
    private const long MigrationLockKey = 0x49544E4F54494658;

    public async Task MigrateAsync(CancellationToken cancellationToken)
    {
        await using var connection = await dataSource.OpenConnectionAsync(cancellationToken);
        await using var transaction = await connection.BeginTransactionAsync(cancellationToken);

        await using (var lockCommand = new NpgsqlCommand(
            "SELECT pg_advisory_xact_lock(@lock_key);",
            connection,
            transaction))
        {
            lockCommand.Parameters.AddWithValue("lock_key", MigrationLockKey);
            await lockCommand.ExecuteNonQueryAsync(cancellationToken);
        }

        var assembly = typeof(PostgresDatabaseMigrator).Assembly;
        var migrationNames = assembly.GetManifestResourceNames()
            .Where(name => name.Contains(".Database.Migrations.", StringComparison.Ordinal) &&
                           name.EndsWith(".sql", StringComparison.OrdinalIgnoreCase))
            .OrderBy(name => name, StringComparer.Ordinal)
            .ToArray();

        if (migrationNames.Length == 0)
            throw new InvalidOperationException("No embedded PostgreSQL migration scripts were found.");

        foreach (var migrationName in migrationNames)
        {
            await using var stream = assembly.GetManifestResourceStream(migrationName)
                ?? throw new InvalidOperationException($"Migration resource '{migrationName}' could not be opened.");
            using var reader = new StreamReader(stream);
            var sql = await reader.ReadToEndAsync(cancellationToken);

            await using var command = new NpgsqlCommand(sql, connection, transaction);
            await command.ExecuteNonQueryAsync(cancellationToken);
        }

        await transaction.CommitAsync(cancellationToken);
    }
}
