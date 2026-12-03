namespace ITNotifier.Api.Security;

/// <summary>
/// Validates the API's network exposure and authentication configuration.
/// </summary>
public static class ApiSecurityConfigurationValidator
{
    public static void Validate(
        bool authenticationEnabled,
        bool isDevelopment,
        string apiUrls,
        string? authority,
        string? audience,
        IReadOnlyCollection<string> allowedOrigins)
    {
        ArgumentNullException.ThrowIfNull(allowedOrigins);

        var urls = apiUrls.Split(
            ';',
            StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries);
        if (urls.Length == 0)
            throw new InvalidOperationException("Api:Urls must contain at least one absolute URL.");

        foreach (var value in urls)
        {
            if (!Uri.TryCreate(value, UriKind.Absolute, out var uri) ||
                uri.Scheme is not ("http" or "https"))
            {
                throw new InvalidOperationException("Api:Urls must contain valid HTTP or HTTPS URLs.");
            }

            if (!authenticationEnabled && !uri.IsLoopback)
            {
                throw new InvalidOperationException(
                    "The API can bind only to loopback addresses when authentication is disabled.");
            }

            if (authenticationEnabled && !uri.IsLoopback && uri.Scheme != Uri.UriSchemeHttps)
            {
                throw new InvalidOperationException(
                    "Non-loopback API bindings must use HTTPS when authentication is enabled.");
            }
        }

        foreach (var origin in allowedOrigins)
        {
            if (!Uri.TryCreate(origin, UriKind.Absolute, out var originUri) ||
                originUri.UserInfo.Length > 0 ||
                originUri.Query.Length > 0 ||
                originUri.Fragment.Length > 0 ||
                !string.Equals(
                    origin.TrimEnd('/'),
                    originUri.GetLeftPart(UriPartial.Authority),
                    StringComparison.OrdinalIgnoreCase))
            {
                throw new InvalidOperationException(
                    "Api:AllowedOrigins must contain exact origins without paths, credentials, queries or wildcards.");
            }

            var isLocalHttpOrigin =
                isDevelopment &&
                originUri.IsLoopback &&
                originUri.Scheme == Uri.UriSchemeHttp;

            if (originUri.Scheme != Uri.UriSchemeHttps && !isLocalHttpOrigin)
            {
                throw new InvalidOperationException(
                    "Browser origins must use HTTPS. HTTP is allowed only for loopback development origins.");
            }
        }

        if (!authenticationEnabled)
        {
            if (!isDevelopment)
            {
                throw new InvalidOperationException(
                    "Authentication must be enabled outside the Development environment.");
            }

            return;
        }

        if (!Uri.TryCreate(authority, UriKind.Absolute, out var authorityUri) ||
            authorityUri.Scheme != Uri.UriSchemeHttps ||
            authorityUri.UserInfo.Length > 0 ||
            authorityUri.Query.Length > 0 ||
            authorityUri.Fragment.Length > 0)
        {
            throw new InvalidOperationException(
                "Authentication:Authority must be an absolute HTTPS issuer URL.");
        }

        if (string.IsNullOrWhiteSpace(audience))
            throw new InvalidOperationException("Authentication:Audience must be configured.");

        if (allowedOrigins.Count == 0)
        {
            throw new InvalidOperationException(
                "Api:AllowedOrigins must contain at least one exact browser origin when authentication is enabled.");
        }
    }
}
