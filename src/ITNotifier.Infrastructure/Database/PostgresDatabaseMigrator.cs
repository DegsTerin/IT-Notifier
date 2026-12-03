using System.Reflection;
using Npgsql;

namespace ITNotifier.Infrastructure.Database;

/// <summary>
/// Applies embedded, idempotent PostgreSQL SQL migrations in lexical order.
/// Migration scripts execute in individual database transactions.
/// </summary>
public sealed class PostgresDatabaseMigrator(NpgsqlDataSource dataSource)
{
    public async Task MigrateAsync(CancellationToken cancellationToken)
    {
        await using var connection = await dataSource.OpenConnectionAsync(cancellationToken);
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

            await using var transaction = await connection.BeginTransactionAsync(cancellationToken);
            await using var command = new NpgsqlCommand(sql, connection, transaction);
            await command.ExecuteNonQueryAsync(cancellationToken);
            await transaction.CommitAsync(cancellationToken);
        }
    }
}
