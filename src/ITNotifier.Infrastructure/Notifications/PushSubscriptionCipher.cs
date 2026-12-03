using System.Security.Cryptography;
using System.Text;

namespace ITNotifier.Infrastructure.Notifications;

/// <summary>
/// Encrypts browser push subscription material before it is stored in PostgreSQL.
/// The same 256-bit key must be configured for the API and Worker.
/// </summary>
public sealed class PushSubscriptionCipher
{
    private readonly byte[] _key;

    public PushSubscriptionCipher(string encodedKey)
    {
        if (string.IsNullOrWhiteSpace(encodedKey))
            throw new InvalidOperationException("WebPush:SubscriptionEncryptionKey must be configured.");

        try
        {
            _key = Convert.FromBase64String(encodedKey);
        }
        catch (FormatException exception)
        {
            throw new InvalidOperationException(
                "WebPush:SubscriptionEncryptionKey must be a Base64-encoded 256-bit key.",
                exception);
        }

        if (_key.Length != 32)
            throw new InvalidOperationException(
                "WebPush:SubscriptionEncryptionKey must decode to exactly 32 bytes.");
    }

    public string Encrypt(string value)
    {
        ArgumentNullException.ThrowIfNull(value);
        var nonce = RandomNumberGenerator.GetBytes(12);
        var plaintext = Encoding.UTF8.GetBytes(value);
        var ciphertext = new byte[plaintext.Length];
        var tag = new byte[16];

        using var aes = new AesGcm(_key, tag.Length);
        aes.Encrypt(nonce, plaintext, ciphertext, tag);

        var envelope = new byte[nonce.Length + tag.Length + ciphertext.Length];
        nonce.CopyTo(envelope, 0);
        tag.CopyTo(envelope, nonce.Length);
        ciphertext.CopyTo(envelope, nonce.Length + tag.Length);
        CryptographicOperations.ZeroMemory(plaintext);

        return Convert.ToBase64String(envelope);
    }

    public string Decrypt(string envelope)
    {
        ArgumentException.ThrowIfNullOrWhiteSpace(envelope);
        var bytes = Convert.FromBase64String(envelope);
        if (bytes.Length < 28)
            throw new CryptographicException("The encrypted push subscription value is invalid.");

        var nonce = bytes.AsSpan(0, 12);
        var tag = bytes.AsSpan(12, 16);
        var ciphertext = bytes.AsSpan(28);
        var plaintext = new byte[ciphertext.Length];

        using var aes = new AesGcm(_key, tag.Length);
        aes.Decrypt(nonce, ciphertext, tag, plaintext);

        try
        {
            return Encoding.UTF8.GetString(plaintext);
        }
        finally
        {
            CryptographicOperations.ZeroMemory(plaintext);
        }
    }
}
