using Microsoft.Extensions.Configuration;

namespace ITNotifier.Infrastructure.Notifications;

/// <summary>
/// Server-side Web Push configuration. Private values must come from a secret store.
/// </summary>
public sealed record WebPushConfiguration(
    string PublicKey,
    string PrivateKey,
    string Subject,
    string SubscriptionEncryptionKey)
{
    public static WebPushConfiguration? FromConfiguration(
        IConfiguration configuration,
        bool requireEncryptionKey = true)
    {
        var publicKey = configuration["WebPush:PublicKey"]?.Trim();
        var privateKey = configuration["WebPush:PrivateKey"]?.Trim();
        var subject = configuration["WebPush:Subject"]?.Trim();
        var encryptionKey = configuration["WebPush:SubscriptionEncryptionKey"]?.Trim();

        if (string.IsNullOrWhiteSpace(publicKey) &&
            string.IsNullOrWhiteSpace(privateKey) &&
            string.IsNullOrWhiteSpace(subject) &&
            string.IsNullOrWhiteSpace(encryptionKey))
            return null;

        if (string.IsNullOrWhiteSpace(publicKey) ||
            string.IsNullOrWhiteSpace(privateKey) ||
            string.IsNullOrWhiteSpace(subject))
            throw new InvalidOperationException(
                "WebPush:PublicKey, WebPush:PrivateKey and WebPush:Subject must be configured together.");

        if (!Uri.TryCreate(subject, UriKind.Absolute, out var subjectUri) ||
            subjectUri.Scheme is not ("mailto" or "https"))
            throw new InvalidOperationException(
                "WebPush:Subject must be a mailto: or HTTPS URL.");

        if (!IsBase64UrlKey(publicKey, 65, requireUncompressedPoint: true) ||
            !IsBase64UrlKey(privateKey, 32))
            throw new InvalidOperationException(
                "WebPush:PublicKey and WebPush:PrivateKey must be valid URL-safe Base64 P-256 VAPID keys.");

        if (requireEncryptionKey && string.IsNullOrWhiteSpace(encryptionKey))
            throw new InvalidOperationException(
                "WebPush:SubscriptionEncryptionKey must be configured when Web Push is enabled.");

        return new WebPushConfiguration(publicKey, privateKey, subject, encryptionKey ?? string.Empty);
    }

    private static bool IsBase64UrlKey(
        string value,
        int expectedLength,
        bool requireUncompressedPoint = false)
    {
        if (value.Any(character => !(char.IsAsciiLetterOrDigit(character) || character is '-' or '_')))
            return false;

        try
        {
            var base64 = value.Replace('-', '+').Replace('_', '/');
            base64 = base64.PadRight((base64.Length + 3) / 4 * 4, '=');
            var bytes = Convert.FromBase64String(base64);
            return bytes.Length == expectedLength &&
                   (!requireUncompressedPoint || bytes[0] == 0x04);
        }
        catch (FormatException)
        {
            return false;
        }
    }
}
