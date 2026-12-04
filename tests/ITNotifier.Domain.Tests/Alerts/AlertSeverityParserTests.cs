using Xunit;
using ITNotifier.Domain.Alerts;

namespace ITNotifier.Domain.Tests.Alerts;

public sealed class AlertSeverityParserTests
{
    [Theory]
    [InlineData("critical", AlertSeverity.Critical)]
    [InlineData("page", AlertSeverity.Critical)]
    [InlineData("warning", AlertSeverity.Warning)]
    [InlineData("warn", AlertSeverity.Warning)]
    [InlineData("info", AlertSeverity.Information)]
    [InlineData("informational", AlertSeverity.Information)]
    [InlineData("unknown-value", AlertSeverity.Warning)]
    [InlineData(null, AlertSeverity.Warning)]
    public void Parse_preserves_current_wpf_normalisation(
        string? input,
        AlertSeverity expected)
    {
        Assert.Equal(expected, AlertSeverityParser.Parse(input));
    }
}
