var builder = WebApplication.CreateBuilder(args);
var app = builder.Build();

// Local development liveness endpoint. Readiness will include database and
// worker health when those integrations are implemented.
app.MapGet("/health/live", () => Results.Ok(new
{
    status = "alive",
    service = "it-notifier-api"
}));

app.Run();

public partial class Program
{
}
