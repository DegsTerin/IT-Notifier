# Cloudflare Tunnel for IT-Notifier

The [GitHub Pages PWA](https://degsterin.github.io/IT-Notifier/) checks the running Fastify API through a persistent, remotely managed Cloudflare Tunnel. The public HTTPS address belongs to a Cloudflare Worker. It stays the same when the connector restarts. There is no public hostname on the tunnel itself.

## What is connected

| Component | Configuration | Where to inspect it |
|---|---|---|
| Browser | `GET /health/live` from `https://degsterin.github.io` | PWA availability indicator and browser Network panel |
| Public Worker | `https://it-notifier-api.degsterin.workers.dev` | [Workers & Pages](https://dash.cloudflare.com/?to=/:account/workers) / **it-notifier-api** / Metrics, Settings and Deployments |
| Private HTTP binding | `API` / VPC Service `it-notifier-api` | [Workers VPC](https://dash.cloudflare.com/?to=/:account/workers/vpc) / VPC Services |
| Cloudflare Tunnel | `it-notifier`, remotely managed | [Workers VPC / Tunnels](https://dash.cloudflare.com/?to=/:account/workers/vpc/tunnels) / **it-notifier** |
| Connector | `it-notifier-tunnel.service`, outbound QUIC | WSL 2 user service and local diagnostics on `127.0.0.1:20245` |
| Fastify | `it-notifier-live.service` | HTTP on `127.0.0.1:41827` in the same WSL distribution |

```mermaid
flowchart LR
  Pages[GitHub Pages] -->|Static files| Browser[Browser]
  Browser -->|HTTPS GET /health/live| Edge[Cloudflare Worker]
  Edge -->|API binding| VPC[Private HTTP VPC Service]
  VPC --> Tunnel[Cloudflare Tunnel]
  subgraph WSL[Ubuntu on WSL 2]
    Connector[cloudflared] -->|Loopback HTTP| API[Fastify]
  end
  Tunnel -->|Request over existing QUIC connection| Connector
```

Arrows show request flow. The connector initiates the connection to Cloudflare. It requires outbound UDP 7844 and working DNS. Do not open inbound router ports, publish an extra route on the tunnel or expose connector diagnostics.

**Online** means Fastify returned the expected liveness result. The Node.js monitoring Worker, PostgreSQL, authentication, readiness, WebSocket, notifications and monitoring snapshots are outside this route. The public Cloudflare Worker only handles incoming liveness requests. The 13 catalogue entries can all remain `UNKNOWN` while the API is online.

## Verify the running installation

On the Ubuntu host, check the user services, listener addresses and connector separately. A healthy tunnel does not establish that the API can answer.

```bash
systemctl --user is-enabled it-notifier-live it-notifier-tunnel
systemctl --user is-active it-notifier-live it-notifier-tunnel
loginctl show-user "$USER" -p Linger
ss -ltn | grep -E '127[.]0[.]0[.]1:(41827|20245) '
curl -fsS -o /dev/null -w 'Connector HTTP %{http_code}\n' http://127.0.0.1:20245/ready
origin=https://degsterin.github.io
base=https://it-notifier-api.degsterin.workers.dev
curl -i -H "Origin: $origin" http://127.0.0.1:41827/health/live
curl -i -H "Origin: $origin" "$base/health/live"
```

Expect HTTP 200 from the connector and both liveness checks. The public response must contain `{"status":"live"}`, JSON content type, `Cache-Control: no-store`, `Vary: Origin` and `Access-Control-Allow-Origin: https://degsterin.github.io`.

| Test at the public Worker | Expected result |
|---|---|
| Open the API address with `/health/live` directly in a tab without an Origin header | 403 |
| Send another origin | 403 |
| POST, different path, trailing slash or non-empty query | 404 |
| Private request fails, times out or returns an unexpected response | 503, or a platform error if Cloudflare itself cannot serve the request |
| Use **Check API availability** in the published PWA | The browser makes a new request and updates the indicator |

Use browser developer tools to check the request URL and response. The PWA sends no credentials, rejects redirects, times out after five seconds and repeats the check 15 seconds after completion while visible. It also checks on returning to the tab. A missing or invalid base URL shows **Unconfigured**. Failed calls show **Unavailable**.

## Rebuild or move the installation

### 1. Check the Cloudflare account

Use the authenticated Cloudflare CLI `cf`. The account needs permission to manage tunnels and Workers, and to create or bind VPC Services. Check the [Cloudflare setup guide](https://developers.cloudflare.com/workers-vpc/get-started/) before provisioning. Use the existing resources for restarts and redeployments.

```powershell
cf auth whoami
$t = (cf tunnels list --is-deleted false | ConvertFrom-Json) | Where-Object name -eq 'it-notifier'
$s = (cf workers-vpc services list | ConvertFrom-Json) | Where-Object name -eq 'it-notifier-api'
$t | Select-Object name,status
$s | Select-Object name,http_port
```

For a **new installation only**, create missing resources in order. Confirm the intended account and check the dashboard first. Keep the create response private because it can contain connector credentials. Stop if the returned name or configuration differs.

```powershell
if (!$t) {
  $t = cf tunnels create --name it-notifier --config-source cloudflare | ConvertFrom-Json
}
if (!$t.id) { throw 'Check the tunnel in the dashboard' }
if (!$s) {
  $s = cf workers-vpc services create --name it-notifier-api --type http --http-port 41827 --host-ipv4 127.0.0.1 --host-network-tunnel-id $t.id | ConvertFrom-Json
}
```

### 2. Prepare the Linux host

Use Ubuntu with systemd, a dedicated user and a verified [Cloudflare package](https://pkg.cloudflare.com/). The installed user unit expects the `cloudflared` executable under `~/.local/share/it-notifier/`. Install a verified binary there or adapt the local unit to the packaged executable. Keep the package patched. Automatic binary updates are disabled in the unit.

Use the [backend revision used for this deployment](https://github.com/DegsTerin/IT-Notifier/tree/4b65fa5211d0e4a5dbbb42a1f60e7d78c44a3d3b/backend) in a separate checkout. The example unit expects `~/Projects/IT-Notifier-backend/backend`, Node.js 26.15.1 under nvm and the compiled `apps/api/dist/app.js`. On a fresh checkout use the backend's pinned npm version, `npm ci` and `npm run build` in that backend directory. Do not start the database-backed entry point.

From the root of the checkout containing [ops/cloudflare](../ops/cloudflare/), install the [launcher](../ops/cloudflare/pages-live.mjs) and [user units](../ops/cloudflare/systemd/). Review the paths before installing. Use a fresh directory or back up customised units first.

```bash
umask 077
dir="$HOME/.local/share/it-notifier"
install -d -m 700 "$dir" "$HOME/.config/systemd/user"
install -m 600 ops/cloudflare/pages-live.mjs "$dir/pages-live.mjs"
install -m 600 ops/cloudflare/systemd/*.service "$HOME/.config/systemd/user/"
test -x "$dir/cloudflared"
test -f "$HOME/Projects/IT-Notifier-backend/backend/apps/api/dist/app.js"
```

Obtain the connector token from the selected tunnel using the dashboard or `cf tunnels token get` with the tunnel ID on a trusted administration machine. Send only the raw token through a protected channel into `$dir/tunnel.token` with mode 0600. Do not echo it, put it on a command line, commit it or copy it to GitHub Actions. The service reads it with `--token-file`. Never put it in Worker code or a Vite variable.

```bash
test -s "$dir/tunnel.token" || exit 1
chmod 600 "$dir/tunnel.token"
loginctl enable-linger "$USER"
systemctl --user daemon-reload
systemctl --user enable --now it-notifier-live.service
systemctl --user enable --now it-notifier-tunnel.service
```

Both units restart automatically. Lingering starts the user manager when the distribution boots and keeps it available after logout. This setting affects all enabled user services for that user. It does not boot Windows, launch WSL at Windows startup or prevent suspension. After a shutdown, start the distribution and repeat the checks. Move the connector and listener together to an always-on host if continuous service is required.

### 3. Deploy the public Worker

From [ops/cloudflare/worker](../ops/cloudflare/worker/), use the same authenticated PowerShell session and resource objects as in step 1. The service ID is supplied to the build locally. The binding is the only private destination available to this Worker. The CLI delegates the build to the pinned Wrangler dependency.

```powershell
if (!$t.id -or !$s.service_id -or $s.host.network.tunnel_id -ne $t.id -or
    $s.host.ipv4 -ne '127.0.0.1' -or $s.http_port -ne 41827) {
  throw 'Unexpected private service destination'
}
$env:IT_NOTIFIER_VPC_ID = $s.service_id
npm ci --ignore-scripts
if ($LASTEXITCODE -ne 0) { throw 'Dependency installation failed' }
cf deploy --dry-run --no-provision
if ($LASTEXITCODE -ne 0) { throw 'Check the Worker build and binding' }
cf deploy --no-provision
```

Pause after the dry run and check for a single `API` VPC Service binding before the live deployment. For a new account the interactive CLI may require a workers.dev subdomain. This installation uses `degsterin`. Allow time for DNS and TLS provisioning. Verify HTTPS without disabling certificate checks. Worker deployment is separate from GitHub Pages deployment.

### 4. Configure GitHub Pages

In **Settings / Secrets and variables / Actions / Variables**, set the repository variable `VITE_API_BASE_URL` to `https://it-notifier-api.degsterin.workers.dev` without a path. The value is public. The [PWA client](../web/ITNotifier.Web/src/services/use-api-liveness.ts) allows that exact origin with an optional trailing slash.

The [Pages workflow](../.github/workflows/deploy-pwa.yml) embeds the value at build time. Use a reviewed pull request for client changes. Deploy from `main` after required checks. For a variable-only correction, rerun the workflow from `main`. Changing a Worker hostname requires a matching client allow-list and variable update. Restarting the tunnel requires neither a new URL nor a Pages deployment.

## Security and capacity

- Both layers check the method, path and exact Pages origin. CORS covers the whole origin, including other projects on the same Pages host. A non-browser client can supply that header. Require authentication and authorisation before adding private data or actions.
- The Worker constructs a fixed VPC request, forwards no caller credentials and accepts only a small JSON liveness response. Its private request timeout is 3.5 seconds. The launcher limits accepted requests to 240 per minute across all callers. An origin 429 becomes a public 503.
- Keep PostgreSQL, readiness, Grafana, Loki, Prometheus, exporters, SSH, Docker and metrics inaccessible through the Worker. Do not add a catch-all proxy.
- No domain purchase or paid upgrade is necessary for the current setup. [Workers Free](https://developers.cloudflare.com/workers/platform/pricing/) allows 100,000 requests per day and 10 ms CPU per invocation. One continuously visible tab can use roughly 5,760 scheduled requests per day, plus refreshes. Other requests count towards the account quota.
- [Workers VPC is free during open beta](https://developers.cloudflare.com/workers-vpc/platform/pricing/). Review terms before production. Cloudflare recommends a custom domain or route for business-critical [Workers deployments](https://developers.cloudflare.com/workers/configuration/routing/workers-dev/).

## Troubleshooting and rollback

| Symptom | Action |
|---|---|
| Local API fails | Check the backend build, Node path, listener port and `journalctl --user -u it-notifier-live -n 30`. |
| Tunnel disconnected | Check WSL, the token permissions, DNS and [outbound QUIC](https://developers.cloudflare.com/workers-vpc/configuration/tunnel/). Inspect `journalctl --user -u it-notifier-tunnel -n 30` privately. |
| Worker returns 503 | Verify the loopback response, connector status and private service binding in that order. Check request volume and Worker metrics. |
| HTTP 403 | Check the exact Origin header. Cloudflare also returned error 1010 to a Python urllib probe during validation. Compare with the PWA and curl before diagnosing a tunnel failure. |
| TLS fails just after registration | Wait for certificate provisioning and repeat the HTTPS check. Confirm the hostname in Workers & Pages. |
| PWA still uses an old address | Check the Actions variable, deployed commit, browser Network panel and service worker update. Close older tabs and reopen the PWA. |

For planned maintenance, `systemctl --user restart it-notifier-tunnel` briefly interrupts private access. Recheck the same HTTPS address. For containment, stop `it-notifier-tunnel` and `it-notifier-live` with `systemctl --user stop`. Disable the public Worker route if it must stop receiving requests. Rotate compromised tokens in Cloudflare, replace the protected file, restart the connector and remove any untrusted connectors.

For a faulty release, restore the last reviewed Worker deployment and matching user units, run `systemctl --user daemon-reload`, restart both units and repeat the checks. Use a reviewed GitHub revert for client changes. If there is no safe endpoint, remove the Actions variable and rebuild Pages so that the indicator remains unconfigured. Never redirect the PWA to an abandoned hostname.
