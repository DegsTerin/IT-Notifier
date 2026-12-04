using Microsoft.Extensions.Hosting;

var builder = Host.CreateApplicationBuilder(args);
using var host = builder.Build();

// The worker host is intentionally only a runnable shell in this commit.
// Source polling is not registered until the existing WPF lifecycle rules
// have been extracted and covered by parity tests.
await host.RunAsync();
