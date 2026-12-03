# WSL2 backend deployment

**Status:** deployment packaging is implemented in draft PR #34. Runtime deployment and remote-device acceptance are still pending.

This guide deploys the ASP.NET Core API, monitoring Worker and PostgreSQL in Docker on Ubuntu under WSL2. Prometheus and Grafana remain in the existing monitoring environment. The API is HTTPS-only and binds to a loopback host port by default.

## 1. Deployment boundaries

- GitHub Pages hosts only the static React/PWA frontend.
- The API and Worker run independently in WSL2.
- PostgreSQL stores monitoring state, incident history, push subscriptions and notification preferences.
- The Worker polls Prometheus and Grafana. It continues to work when browser and desktop clients are closed.
- The API exposes HTTPS endpoints to authenticated clients.
- The PostgreSQL port is not published to the host.
- The API host port binds to `127.0.0.1` by default. Do not expose it to a LAN or the Internet without a trusted certificate, VPN or reverse proxy, firewall rules and an approved authentication configuration.

WSL2 is not an always-on server by itself. Monitoring stops when Windows shuts down, WSL is stopped, Docker is stopped or the host loses network access. Use an always-on Linux host for unattended production monitoring.

## 2. Prerequisites

Run these steps in the Ubuntu WSL2 distribution that hosts the monitoring environment.

Required:

- Docker Engine and the Docker Compose v2 plugin.
- OpenSSL for local certificate generation.
- Network access from Docker containers to the existing Prometheus and Grafana services.
- A PostgreSQL data volume with enough disk space.
- An HTTPS certificate in PKCS#12/PFX format for the API hostname.
- An OIDC issuer that supports Authorization Code Flow with PKCE.
- A VAPID key pair and a separate 32-byte AES subscription-encryption key if Web Push is required.

Do not reinstall Ansible, Prometheus or Grafana if the existing lab is operational. Follow [the Ansible-first workflow](../ansible-first.md) before changing infrastructure services.

## 3. Prepare environment configuration

From the repository root:

```bash
cp .env.example .env
mkdir -p secrets
chmod 700 secrets
```

Edit `.env`. Replace all placeholders.

### PostgreSQL

Use a long random password. Use letters and numbers to avoid connection-string delimiter problems.

```dotenv
POSTGRES_DB=it_notifier
POSTGRES_USER=it_notifier
POSTGRES_PASSWORD=REPLACE_WITH_LONG_RANDOM_PASSWORD
```

The database is available only on the internal Compose network. Use `docker compose exec postgres psql` for local administration.

### API HTTPS and OIDC

Set the exact PWA origin. Do not add a path or trailing slash.

```dotenv
API_HOST_BIND=127.0.0.1
API_HOST_PORT=5443
API_ALLOWED_ORIGINS=https://degsterin.github.io
API_CERT_PASSWORD=REPLACE_WITH_CERTIFICATE_PASSWORD
OIDC_AUTHORITY=https://your-identity-provider.example.com/
OIDC_AUDIENCE=it-notifier-api
```

Place the PFX certificate at:

```text
secrets/api-cert.pfx
```

For a temporary localhost-only certificate, load the password from `.env` and use OpenSSL to create a self-signed certificate and PFX:

```bash
set -a
. ./.env
set +a

openssl req -x509 -newkey rsa:3072 -sha256 -days 365 -nodes \
  -keyout secrets/api.key \
  -out secrets/api.crt \
  -subj "/CN=localhost" \
  -addext "subjectAltName=DNS:localhost,IP:127.0.0.1"

openssl pkcs12 -export \
  -out secrets/api-cert.pfx \
  -inkey secrets/api.key \
  -in secrets/api.crt \
  -name it-notifier-api \
  -passout "pass:$API_CERT_PASSWORD"
```

Import `secrets/api.crt` into the trusted root certificate store on the Windows host before opening the local PWA API URL. This self-signed certificate is for localhost testing only. Use a trusted CA certificate for remote devices.

The certificate must contain the DNS name used by the browser and must be trusted by each client device. A localhost development certificate is suitable only for local testing. It is not a trusted certificate for other devices. For remote access, use a certificate issued for the actual DNS name by a trusted CA or terminate TLS at a properly configured reverse proxy.

The identity provider must allow this redirect URI and post-logout redirect URI:

```text
https://degsterin.github.io/IT-Notifier/
```

Use the same issuer and audience in the API configuration. Do not disable authentication in a Production deployment.

### Prometheus and Grafana

The default container addresses use Docker's host-gateway mapping:

```dotenv
PROMETHEUS_BASE_URL=http://host.docker.internal:9090/
GRAFANA_BASE_URL=http://host.docker.internal:3000/
GRAFANA_BEARER_TOKEN=REPLACE_WITH_READ_ONLY_GRAFANA_TOKEN
MONITORING_POLL_INTERVAL_SECONDS=15
```

The Worker container must be able to reach those addresses. If Prometheus or Grafana listens only on the WSL loopback interface, Docker containers cannot reach it through the host gateway. Configure the monitoring service to listen on an address reachable from the Docker bridge, or set the base URL to the correct WSL host address. Restrict that listener with firewall rules. Do not expose Prometheus or Grafana directly to the public Internet.

Use a read-only Grafana service-account token. The token stays in the Worker environment and is never sent to the PWA.

### Web Push

Leave all four settings empty to keep push disabled.

```dotenv
WEBPUSH_PUBLIC_KEY=
WEBPUSH_PRIVATE_KEY=
WEBPUSH_SUBJECT=
WEBPUSH_SUBSCRIPTION_ENCRYPTION_KEY=
```

To enable push:

- Generate a VAPID public/private key pair.
- Set `WEBPUSH_SUBJECT` to a valid `mailto:` address or HTTPS contact URL.
- Generate a cryptographically random 32-byte AES key and encode it as Base64.
- Set all four values in `.env`.
- Use the same VAPID and encryption values in the API and Worker. Compose applies them to both services.

PowerShell can generate the AES key value:

```powershell
[Convert]::ToBase64String([System.Security.Cryptography.RandomNumberGenerator]::GetBytes(32))
```

Keep the VAPID private key and AES encryption key outside source control. Back up the AES key securely. Losing it makes existing encrypted subscriptions unusable. Do not rotate it without decrypting and re-encrypting all active subscriptions.

## 4. Configure the GitHub Pages frontend

In the GitHub repository settings, create these Actions repository variables:

| Variable | Value |
|---|---|
| `VITE_API_BASE_URL` | The HTTPS API URL reachable by the browser, for example `https://localhost:5443` for local testing |
| `VITE_OIDC_AUTHORITY` | The OIDC issuer URL |
| `VITE_OIDC_CLIENT_ID` | The public OIDC client ID |
| `VITE_OIDC_SCOPE` | Usually `openid profile email` |

The PWA deployment workflow reads these variables during its build. Trigger a deployment after changing them.

The API's `Api:AllowedOrigins` must contain the exact origin that hosts the PWA. For the current GitHub Pages site this is `https://degsterin.github.io`.

A browser on another device cannot use `https://localhost:5443` to reach the WSL host. Use a DNS name reachable through a VPN or a trusted HTTPS reverse proxy. Update `VITE_API_BASE_URL`, the API certificate and `API_ALLOWED_ORIGINS` to match that deployment.

## 5. Validate and start the stack

Check the Compose configuration:

```bash
docker compose config --quiet
```

Build and start PostgreSQL, API and Worker:

```bash
docker compose up --build -d
```

Check service state:

```bash
docker compose ps
```

Follow application logs:

```bash
docker compose logs --tail=200 -f api worker
```

The API and Worker apply idempotent PostgreSQL migrations at startup. A transaction-scoped advisory lock prevents simultaneous migration runs from colliding.

Check API liveness and readiness:

```bash
curl --fail https://localhost:5443/health/live
curl --fail https://localhost:5443/health/ready
```

Do not use `curl -k` as a production validation. It disables certificate verification. Use it only for a temporary local diagnosis of a certificate trust issue.

The Worker should report independent Prometheus and Grafana polling. Confirm that both sources become available and that inventory data appears in the PWA. A missing Grafana token leaves Grafana unavailable; it does not create a successful empty response.

## 6. Operations

### Restart

```bash
docker compose restart api worker
```

### Stop without deleting database data

```bash
docker compose down
```

### Start again

```bash
docker compose up -d
```

### Back up PostgreSQL

```bash
docker compose exec -T postgres sh -c 'pg_dump -U "$POSTGRES_USER" "$POSTGRES_DB"' > it-notifier-backup.sql
```

Store the backup outside the repository. Encrypt it and test restoration.

### Restore PostgreSQL

Stop API and Worker before restoring:

```bash
docker compose stop api worker
docker compose exec -T postgres sh -c 'psql -U "$POSTGRES_USER" "$POSTGRES_DB"' < it-notifier-backup.sql
docker compose start api worker
```

### Destructive removal

`docker compose down -v` deletes the PostgreSQL volume and all central incident, source and notification data. Do not run it unless you intend to remove that data and have a verified backup.

## 7. Network and security checklist

- Keep the API bound to loopback unless remote access is intentionally configured.
- Keep PostgreSQL private on the Compose network.
- Use HTTPS and a trusted certificate for browser clients.
- Keep authentication enabled outside Development.
- Use exact CORS origins. Do not use wildcard origins.
- Use a read-only Grafana token.
- Store `.env`, PFX files, VAPID private keys and AES keys outside Git.
- Restrict Prometheus and Grafana to trusted network interfaces.
- Restrict API access with a firewall or VPN when remote clients connect.
- Back up PostgreSQL and the Web Push encryption key.
- Monitor WSL, Docker, database and Worker health. The API cannot detect incidents while the host is powered off.

## 8. Current deployment limitations

- The Compose stack is a deployment template. It has not been validated against the user's live WSL2 network or identity provider.
- The PWA can be deployed to GitHub Pages independently. GitHub Pages does not host the API, Worker or PostgreSQL database.
- Remote mobile access requires a reachable HTTPS API endpoint. A localhost-only endpoint supports only the local computer.
- Push delivery is best effort. Check incident history when a push notification is missed.
- The current Worker polling ownership model is intended for one active Worker instance. Do not scale the Worker horizontally until distributed polling ownership is implemented.
- The WPF application remains unchanged. Do not remove it until desktop feature parity and data migration are accepted.
