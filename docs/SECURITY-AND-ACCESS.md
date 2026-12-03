# API security and remote access

## Security model

The monitoring API uses OpenID Connect (OIDC) for browser and desktop clients.

- The identity provider authenticates the user.
- The PWA uses Authorization Code Flow with PKCE.
- The PWA is a public OIDC client. It has no client secret.
- The API validates bearer tokens. It checks the issuer, signing key and audience.
- Every endpoint under /api/v1 requires authentication when Authentication:Enabled is true.
- /health/live and /health/ready remain public for health monitoring.
- CORS accepts only explicitly configured origins.
- The PWA stores OIDC session state in sessionStorage. It does not persist tokens in localStorage.

The repository does not include an identity provider. Configure an OIDC-compatible provider such as Keycloak, Authentik or an enterprise identity service. The provider must issue access tokens with the audience configured for the IT-Notifier API.

## API configuration

Use environment variables or the deployment secret manager. Do not commit production values.

Example for an API behind a TLS-terminating reverse proxy:

```dotenv
ASPNETCORE_ENVIRONMENT=Production
Api__Urls=http://127.0.0.1:5080
Api__AllowedOrigins=https://degsterin.github.io
Authentication__Enabled=true
Authentication__Authority=https://identity.example.com/realms/it-notifier
Authentication__Audience=it-notifier-api
ConnectionStrings__ITNotifier=Host=127.0.0.1;Port=5432;Database=itnotifier;Username=itnotifier;Password=REPLACE_WITH_SECRET
```

The API can use HTTP on loopback behind a trusted reverse proxy. The reverse proxy must expose the API through HTTPS.

If the API binds directly to a non-loopback interface, configure an HTTPS URL. The API rejects non-loopback HTTP bindings when authentication is enabled.

The API refuses to start outside Development when authentication is disabled. It also refuses to start with an invalid issuer, missing audience or missing CORS origin.

## Local development

Authentication can remain disabled only in the Development environment. The API must bind to loopback.

Example:

```dotenv
ASPNETCORE_ENVIRONMENT=Development
Api__Urls=http://127.0.0.1:5080
Api__AllowedOrigins=http://localhost:5173
Authentication__Enabled=false
```

Do not change the API binding to 0.0.0.0 or a LAN address while authentication is disabled.

## PWA configuration

Configure these variables in the local .env file or as GitHub repository Actions variables:

```dotenv
VITE_API_BASE_URL=https://api.example.com
VITE_OIDC_AUTHORITY=https://identity.example.com/realms/it-notifier
VITE_OIDC_CLIENT_ID=it-notifier-pwa
VITE_OIDC_SCOPE=openid profile email it-notifier-api
```

The API URL must use HTTPS when it is not loopback. The PWA refuses remote API access when OIDC is not configured.

For GitHub Pages, register the following redirect URI and post-logout redirect URI in the OIDC provider:

```text
https://degsterin.github.io/IT-Notifier/
```

Use a public client. Enable Authorization Code Flow with PKCE. Do not configure a client secret in the PWA.

The scope must request the API scope that causes the identity provider to include the configured API audience in the access token. Exact scope and audience mapping depend on the identity provider.

The identity provider must allow browser CORS requests from the PWA origin to its OpenID Provider metadata, authorization and token endpoints. Add the GitHub Pages origin to the provider's allowed web origins. Add the local Vite origin only for development.

## CORS

Configure exact origins. Do not use wildcard origins.

For the published PWA:

```text
https://degsterin.github.io
```

For local development, the API allows an HTTP origin only when that origin is loopback and the environment is Development.

The API allows GET, POST, PUT, DELETE and OPTIONS requests, with the Accept, Authorization and Content-Type headers. POST and DELETE manage push subscriptions. PUT updates notification preferences. The API does not enable cookie credentials.

## Token handling

The PWA uses the oidc-client-ts package and the Authorization Code Flow with PKCE.

- Access tokens are held in sessionStorage through the OIDC client user store.
- Tokens are sent only in the Authorization: Bearer header.
- The fetch client does not send cookies.
- An expired session returns the user to the sign-in state.
- No refresh-token scope is requested by default. Users may need to sign in again when the access token expires.

sessionStorage reduces persistence after the browser session ends. It does not protect tokens from malicious JavaScript running in the same origin. Keep dependencies updated, prevent cross-site scripting and do not render untrusted HTML.

## Deployment boundary

GitHub Pages hosts only the static PWA. It does not host the API, Worker or PostgreSQL database.

Do not publish the API until all of the following are configured:

1. A reachable HTTPS API endpoint.
2. An OIDC provider and a public PWA client.
3. API issuer and audience validation.
4. Exact CORS origins.
5. A TLS-terminating reverse proxy or direct HTTPS binding.
6. Production secrets supplied outside the repository.

This PR adds authentication support and secure configuration checks. It does not provision an identity provider, create production credentials or expose the API publicly.


## Web Push secrets

The Web Push API and Worker require the same configuration:

- `WebPush:PublicKey`: public VAPID key. The API returns this value to the authenticated PWA.
- `WebPush:PrivateKey`: private VAPID key. Keep it server-side.
- `WebPush:Subject`: `mailto:` or HTTPS contact URI.
- `WebPush:SubscriptionEncryptionKey`: Base64-encoded 32-byte AES-256-GCM key.

The API encrypts each subscription endpoint, P-256 key and authentication secret before writing it to PostgreSQL. Do not log subscription payloads. Restrict database access to the API and Worker service identities.

The API validates HTTPS subscription endpoints against known browser push-service hostnames. It does not fetch subscription URLs. The Worker sends encrypted Web Push payloads to those endpoints.

The VAPID private key and subscription encryption key must be supplied through the deployment secret manager. The API and Worker must use the same encryption key. Back it up securely. If it is lost, existing stored subscriptions cannot be decrypted. Do not rotate it without a migration that decrypts and re-encrypts all active subscriptions.

The VAPID public key is not a secret. Do not expose the private key or encryption key through API responses, frontend environment variables, build artefacts or GitHub Pages.


Push notification preferences are stored by OIDC subject. The API derives the owner from the authenticated token. The request body cannot select or override an account ID. The Worker applies these filters during Web Push fan-out. The Tauri client applies them to native desktop notifications. Preferences do not affect monitoring, incident processing or stored history.
