using System.Security.Cryptography;
using ITNotifier.Infrastructure.Notifications;
using Xunit;

namespace ITNotifier.Infrastructure.Tests.Notifications;

public sealed class PushSubscriptionCipherTests
{
    [Fact]
    public void Encrypt_and_decrypt_round_trip_subscription_secrets()
    {
        var cipher = CreateCipher();
        const string value = "https://fcm.googleapis.com/fcm/send/private-endpoint-token";

        var encrypted = cipher.Encrypt(value);

        Assert.NotEqual(value, encrypted);
        Assert.Equal(value, cipher.Decrypt(encrypted));
    }

    [Fact]
    public void Encrypt_uses_a_fresh_nonce_for_each_value()
    {
        var cipher = CreateCipher();
        const string value = "subscription-secret";

        var first = cipher.Encrypt(value);
        var second = cipher.Encrypt(value);

        Assert.NotEqual(first, second);
        Assert.Equal(value, cipher.Decrypt(first));
        Assert.Equal(value, cipher.Decrypt(second));
    }

    [Fact]
    public void Decrypt_rejects_tampered_ciphertext()
    {
        var cipher = CreateCipher();
        var encrypted = Convert.FromBase64String(cipher.Encrypt("secret"));
        encrypted[^1] ^= 0x01;

        Assert.ThrowsAny<CryptographicException>(() =>
            cipher.Decrypt(Convert.ToBase64String(encrypted)));
    }

    [Fact]
    public void Constructor_rejects_keys_that_are_not_256_bits()
    {
        var invalidKey = Convert.ToBase64String(RandomNumberGenerator.GetBytes(16));

        Assert.Throws<InvalidOperationException>(() => new PushSubscriptionCipher(invalidKey));
    }

    private static PushSubscriptionCipher CreateCipher() =>
        new(Convert.ToBase64String(RandomNumberGenerator.GetBytes(32)));
}
