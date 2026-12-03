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

        if (requireEncryptionKey && string.IsNullOrWhiteSpace(encryptionKey))
            throw new InvalidOperationException(
                "WebPush:SubscriptionEncryptionKey must be configured when Web Push is enabled.");

        return new WebPushConfiguration(publicKey, privateKey, subject, encryptionKey ?? string.Empty);
    }
}
