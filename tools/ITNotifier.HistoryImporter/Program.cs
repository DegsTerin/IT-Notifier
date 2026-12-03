using Microsoft.Data.Sqlite;
using ITNotifier.Infrastructure.Database;
using Npgsql;

const string usage = """
IT-Notifier WPF SQLite history importer

Usage:
  dotnet run --project tools/ITNotifier.HistoryImporter -- [--source <path>] [--apply]

Options:
  --source <path>  SQLite database path. Defaults to ITNOTIFIER_SQLITE_PATH.
  --apply          Commit imported events. Without this option, perform a dry run.
  --help           Show this help.

Environment:
  ITNOTIFIER_SQLITE_PATH
  ConnectionStrings__ITNotifier or ITNOTIFIER_POSTGRES_CONNECTION_STRING

The PostgreSQL connection string must be supplied through the environment.
Do not pass passwords as command-line arguments.
""";

string? sourcePath = Environment.GetEnvironmentVariable("ITNOTIFIER_SQLITE_PATH");
var apply = false;

for (var index = 0; index < args.Length; index++)
{
    switch (args[index])
    {
        case "--source" when index + 1 < args.Length:
            sourcePath = args[++index];
            break;
        case "--apply":
            apply = true;
            break;
        case "--help":
        case "-h":
            Console.WriteLine(usage);
            return 0;
        default:
            Console.Error.WriteLine($"Unknown or incomplete argument: {args[index]}");
            Console.Error.WriteLine(usage);
            return 2;
    }
}

if (string.IsNullOrWhiteSpace(sourcePath))
{
    Console.Error.WriteLine("Set ITNOTIFIER_SQLITE_PATH or provide --source.");
    return 2;
}

var connectionString =
    Environment.GetEnvironmentVariable("ConnectionStrings__ITNotifier") ??
    Environment.GetEnvironmentVariable("ITNOTIFIER_POSTGRES_CONNECTION_STRING");

if (string.IsNullOrWhiteSpace(connectionString))
{
    Console.Error.WriteLine(
        "Set ConnectionStrings__ITNotifier or ITNOTIFIER_POSTGRES_CONNECTION_STRING.");
    return 2;
}

try
{
    await using var dataSource = NpgsqlDataSource.Create(connectionString);
    await new PostgresDatabaseMigrator(dataSource).MigrateAsync(CancellationToken.None);

    var importer = new SqliteIncidentHistoryImporter(dataSource);
    var sourceRows = await importer.CountSourceEventsAsync(sourcePath, CancellationToken.None);

    Console.WriteLine($"SQLite source: {Path.GetFullPath(sourcePath)}");
    Console.WriteLine($"Historical events found: {sourceRows}");

    if (!apply)
    {
        Console.WriteLine("Dry run only. No PostgreSQL records were changed.");
        Console.WriteLine("Review the source and rerun with --apply to import the history.");
        return 0;
    }

    var result = await importer.ImportAsync(sourcePath, CancellationToken.None);
    Console.WriteLine($"Imported: {result.ImportedRows}");
    Console.WriteLine($"Already present: {result.ExistingRows}");
    Console.WriteLine($"Source rows processed: {result.SourceRows}");
    Console.WriteLine("Import completed. Historical events were not sent as notifications.");
    return 0;
}
catch (Exception exception) when (
    exception is IOException or UnauthorizedAccessException or InvalidDataException or
    SqliteException or NpgsqlException or InvalidOperationException or ArgumentException)
{
    Console.Error.WriteLine($"History import failed: {exception.Message}");
    return 1;
}
