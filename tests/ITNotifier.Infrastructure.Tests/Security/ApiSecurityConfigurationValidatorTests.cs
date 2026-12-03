using ITNotifier.Api.Security;
using Xunit;

namespace ITNotifier.Infrastructure.Tests.Security;

public sealed class ApiSecurityConfigurationValidatorTests
{
    [Fact]
    public void Development_allows_an_unauthenticated_loopback_API()
    {
        Validate(
            authenticationEnabled: false,
            isDevelopment: true,
            apiUrls: "http://127.0.0.1:5080",
            authority: null,
            audience: null);

        Validate(
            authenticationEnabled: false,
            isDevelopment: true,
            apiUrls: "http://localhost:5080",
            authority: null,
            audience: null,
            "http://localhost:5173");
    }

    [Fact]
    public void Production_rejects_disabled_authentication()
    {
        var exception = Assert.Throws<InvalidOperationException>(() =>
            Validate(
                authenticationEnabled: false,
                isDevelopment: false,
                apiUrls: "http://127.0.0.1:5080",
                authority: null,
                audience: null));

        Assert.Contains("Authentication must be enabled", exception.Message);
    }

    [Fact]
    public void Unauthenticated_API_cannot_bind_to_a_non_loopback_address()
    {
        Assert.Throws<InvalidOperationException>(() =>
            Validate(
                authenticationEnabled: false,
                isDevelopment: true,
                apiUrls: "http://0.0.0.0:5080",
                authority: null,
                audience: null));
    }

    [Fact]
    public void Authenticated_API_requires_an_HTTPS_issuer_audience_and_exact_origins()
    {
        Assert.Throws<InvalidOperationException>(() =>
            Validate(
                authenticationEnabled: true,
                isDevelopment: false,
                apiUrls: "http://127.0.0.1:5080",
                authority: "http://identity.example.com",
                audience: "it-notifier-api",
                "https://degsterin.github.io"));

        Assert.Throws<InvalidOperationException>(() =>
            Validate(
                authenticationEnabled: true,
                isDevelopment: false,
                apiUrls: "http://127.0.0.1:5080",
                authority: "https://identity.example.com",
                audience: null,
                "https://degsterin.github.io"));

        Assert.Throws<InvalidOperationException>(() =>
            Validate(
                authenticationEnabled: true,
                isDevelopment: false,
                apiUrls: "http://127.0.0.1:5080",
                authority: "https://identity.example.com",
                audience: "it-notifier-api"));
    }

    [Fact]
    public void Authenticated_API_allows_loopback_HTTP_behind_a_TLS_reverse_proxy()
    {
        Validate(
            authenticationEnabled: true,
            isDevelopment: false,
            apiUrls: "http://127.0.0.1:5080",
            authority: "https://identity.example.com/realms/it-notifier",
            audience: "it-notifier-api",
            "https://degsterin.github.io");
    }

    [Fact]
    public void Authenticated_API_rejects_non_loopback_HTTP_bindings()
    {
        Assert.Throws<InvalidOperationException>(() =>
            Validate(
                authenticationEnabled: true,
                isDevelopment: false,
                apiUrls: "http://0.0.0.0:5080",
                authority: "https://identity.example.com",
                audience: "it-notifier-api",
                "https://degsterin.github.io"));
    }

    [Fact]
    public void Wildcard_CORS_origins_are_rejected()
    {
        Assert.Throws<InvalidOperationException>(() =>
            Validate(
                authenticationEnabled: true,
                isDevelopment: false,
                apiUrls: "http://127.0.0.1:5080",
                authority: "https://identity.example.com",
                audience: "it-notifier-api",
                "*"));
    }

    [Fact]
    public void Development_allows_a_loopback_HTTP_origin_with_OIDC()
    {
        Validate(
            authenticationEnabled: true,
            isDevelopment: true,
            apiUrls: "http://127.0.0.1:5080",
            authority: "https://identity.example.com",
            audience: "it-notifier-api",
            "http://localhost:5173");
    }

    private static void Validate(
        bool authenticationEnabled,
        bool isDevelopment,
        string apiUrls,
        string? authority,
        string? audience,
        params string[] allowedOrigins)
    {
        ApiSecurityConfigurationValidator.Validate(
            authenticationEnabled,
            isDevelopment,
            apiUrls,
            authority,
            audience,
            allowedOrigins);
    }
}
