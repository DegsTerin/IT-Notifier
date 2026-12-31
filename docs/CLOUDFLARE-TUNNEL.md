# Cloudflare Tunnel for IT-Notifier

The [GitHub Pages PWA](https://it-notifier.degsterin.com/) checks the running Fastify API through a persistent, remotely managed Cloudflare Tunnel. The public HTTPS address belongs to a Cloudflare Worker. It stays the same when the connector restarts. There is no public hostname on the tunnel itself.

**[VALIDATED]** See the [custom domain runbook](CUSTOM-DOMAINS.md) for the deployed addresses and rollback. The original workers.dev host is retained for compatibility.

## MVP-02 private ingress and restricted edge

The deployed [edge module](../ops/cloudflare/worker/index.js) supports the [restricted routes with V2 snapshots](../web/ITNotifier.Web/docs/MONITORING_CONTRACT.md). **Do not deploy this checkout as a routine connector restart.** The Tunnel and its private VPC destination are unchanged. Fastify holds the OAuth client ID privately and checks the GitHub user ID before issuing a session.

The Cloudflare Worker alone emits public CORS. The original origin is `https://degsterin.github.io`. The revised bridge and Worker also accept `https://it-notifier.degsterin.com` for the two public GETs. The custom API host permits only those reads and their preflights. OPTIONS validates the exact route, method and requested headers locally. Only Authorization and Content-Type are permitted for preflight. No credentialed CORS, wildcard, caller cookies, query strings, arbitrary destinations or readiness routes. Fastify checks the origin on authentication routes and validates the handles for polling and logout. The internal liveness-only launcher in this tree no longer emits CORS.

The edge forwards GET liveness and public snapshot reads plus POST start, poll and logout to fixed paths through the existing API binding. It rejects redirects, bounds the private request at 4.2 seconds, counts streamed response bytes and returns only the expected fields. Limits are 256 bytes for liveness, 1 KiB for auth and 16 KiB for the snapshot. The public response is never cached.

The edge and PWA share the [V2 validator](../ops/cloudflare/worker/snapshot.js). Package it with the edge entry point. It requires three sources, four environments and 13 unique scoped services. Release API, edge and client as compatible versions. A V1 payload is rejected. Neither health probe used by the monitoring Worker is a public route.

The [private ingress](../ops/cloudflare/private-bridge.mjs) replaces the liveness-only launcher using a user-unit override. It checks the same routes and origin, permits no body and forwards only the required fields. Keep the managed tunnel private and unchanged. Follow [operational gates](OPERATIONS.md) before applying any command below.

## What is connected

| Component | Configuration | Where to inspect it |
|---|---|---|
| Browser | `GET /health/live` from `https://it-notifier.degsterin.com` | PWA availability indicator and browser Network panel |
| Public Worker | `https://it-notifier-api.degsterin.com` | [Workers & Pages](https://dash.cloudflare.com/?to=/:account/workers) / **it-notifier-api** / Metrics, Settings and Deployments |
| Private HTTP binding | `API` / VPC Service `it-notifier-api` | [Workers VPC](https://dash.cloudflare.com/?to=/:account/workers/vpc) / VPC Services |
| Cloudflare Tunnel | `it-notifier`, remotely managed | [Workers VPC / Tunnels](https://dash.cloudflare.com/?to=/:account/workers/vpc/tunnels) / **it-notifier** |
| Connector | `it-notifier-tunnel.service`, outbound QUIC | WSL 2 user service and local diagnostics on `127.0.0.1:20245` |
| Private ingress | `it-notifier-live.service` | HTTP on `127.0.0.1:41827` in the same WSL distribution |
| Fastify | `it-notifier-api.service` | HTTP on `127.0.0.1:41828`. Readiness stays here. |

```mermaid
flowchart LR
  Pages[GitHub Pages] -->|Static files| Browser[Browser]
  Browser -->|HTTPS GET /health/live| Edge[Cloudflare Worker]
  Edge -->|API binding| VPC[Private HTTP VPC Service]
  VPC --> Tunnel[Cloudflare Tunnel]
  subgraph WSL[Ubuntu on WSL 2]
    Connector[cloudflared] -->|Loopback HTTP| Bridge[Private ingress]
    Bridge --> API[Fastify]
  end
  Tunnel -->|Request over existing QUIC connection| Connector
```

Arrows show request flow. The connector initiates the connection to Cloudflare. It requires outbound UDP 7844 and working DNS. Do not open inbound router ports, publish an extra route on the tunnel or expose connector diagnostics.

**Online** means Fastify returned the expected liveness result. The Node.js monitoring Worker, PostgreSQL, authentication, readiness, WebSocket, notifications and monitoring snapshots are outside this route. The public Worker permits only the five listed routes. The 13 catalogue entries can all remain `UNKNOWN` while the API is online.

## Verify the running installation

On the Ubuntu host, check the user services, listener addresses and connector separately. A healthy tunnel does not establish that the API can answer.

```bash
systemctl --user is-enabled it-notifier-live it-notifier-tunnel
systemctl --user is-active it-notifier-live it-notifier-tunnel
loginctl show-user "$USER" -p Linger
ss -ltn | grep -E '127[.]0[.]0[.]1:(41827|20245) '
curl -fsS -o /dev/null -w 'Connector HTTP %{http_code}\n' http://127.0.0.1:20245/ready
origin=https://it-notifier.degsterin.com
base=https://it-notifier-api.degsterin.com
curl -i -H "Origin: $origin" http://127.0.0.1:41827/health/live
curl -i -H "Origin: $origin" "$base/health/live"
```

Expect HTTP 200 from the connector and both liveness checks. The public response must contain `{"status":"live"}`, JSON content type, `Cache-Control: no-store`, `Vary: Origin` and `Access-Control-Allow-Origin: https://it-notifier.degsterin.com`.

| Test at the public Worker | Expected result |
|---|---|
| Open the API address with `/health/live` directly in a tab without an Origin header | 403 |
| Send an unlisted origin | 403 |
| POST to liveness, unlisted path, trailing slash or non-empty query | 404 |
| Private request fails, times out or returns an unexpected response | 503, or a platform error if Cloudflare itself cannot serve the request |
| Use **Check API availability** in the published PWA | The browser makes a new request and updates the indicator |

Use browser developer tools to check the request URL and response. The liveness check sends no credentials, rejects redirects, times out after five seconds and repeats the check 15 seconds after completion while visible. It also checks on returning to the tab. A missing or invalid base URL shows **Unconfigured**. Failed calls show **Unavailable**.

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

For V2, install the verified system services first. Install the bridge under `/opt/it-notifier/bin/private-bridge.mjs` with its [readiness module](../ops/cloudflare/loki-readiness.mjs) alongside it. The user override sets `WorkingDirectory=/opt/it-notifier/bin`, resets `ExecStart=` and sets `ExecStart=/opt/it-notifier/bin/node /opt/it-notifier/bin/private-bridge.mjs`. Verify before switching the user listener. The connector retains its own unit and protected token.

#### Historical liveness-only installation

The following launcher instructions describe the previous baseline. Skip them for the V2 ingress. Use the [previous liveness revision](https://github.com/DegsTerin/IT-Notifier/tree/4b65fa5211d0e4a5dbbb42a1f60e7d78c44a3d3b/backend) in a separate checkout. The example unit expects `~/Projects/IT-Notifier-backend/backend`, Node.js 26.15.1 under nvm and the compiled `apps/api/dist/app.js`. On a fresh checkout use the backend's pinned npm version, `npm ci` and `npm run build` in that backend directory. Do not start the database-backed entry point.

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
```

Pause after the dry run and check for a single `API` VPC Service binding. Only after approval for the new domain and live deployment, run `cf deploy --no-provision` in the same session. For a new account the interactive CLI may require a workers.dev subdomain. This installation uses `degsterin`. Allow time for DNS and TLS provisioning. Verify HTTPS without disabling certificate checks. Worker deployment is separate from GitHub Pages deployment.

### 4. Configure GitHub Pages

For the original installation, in **Settings / Secrets and variables / Actions / Variables**, set the repository variable `VITE_API_BASE_URL` to `https://it-notifier-api.degsterin.workers.dev` without a path. The value is public. The [liveness client](../web/ITNotifier.Web/src/services/monitoring-client.ts) accepts that origin or `https://it-notifier-api.degsterin.com` with an optional trailing slash. Follow the [activation order](CUSTOM-DOMAINS.md#activation-after-approval) before switching.

The [Pages workflow](../.github/workflows/deploy-pwa.yml) embeds the value at build time. Use a reviewed pull request for client changes. Deploy from `main` after required checks. For a variable-only correction, rerun the workflow from `main`. Changing a Worker hostname requires a matching client allow-list and variable update. Restarting the tunnel requires neither a new URL nor a Pages deployment.

## Security and capacity

- Both layers check the method, path and exact Pages origin. CORS covers the whole origin, including other projects on the same Pages host. A non-browser client can supply that header. Require authentication and authorisation before adding private data or actions.
- The Worker forwards only the origin and, for poll and logout, the scoped bearer. The edge deadline is 4.2 seconds and the loopback deadline is 3.9 seconds. The launcher limits accepted requests to 240 per minute across all callers. Liveness errors become 503. Private rate limits return 429.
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

## Optional Loki readiness

The bridge requires both Node.js files even when the probe is disabled. The default command makes no Loki requests. With operational approval, deploy the compatible Worker projection using the existing cf procedure, install the two files together and append `--loki` to the bridge command in the user-unit override. Reload the user units and restart only `it-notifier-live.service`. This briefly interrupts API reads. No new tunnel route or public listener is required.

Check that the fixed local endpoint `http://127.0.0.1:3100/ready` belongs to Loki before enabling the option. A refused connection counts as DOWN. Verify the public snapshot carries a sanitised `lokiReadiness` result for the current cycle, that its status matches the local response and that all 13 core checks remain available. The probe runs on snapshot requests. It does not create persistent incidents or deliver background notifications.

For rollback, remove the argument and restart the bridge after reloading its user unit. Restore the previous bridge files and Worker version if needed. Older snapshots leave Loki UNKNOWN.
