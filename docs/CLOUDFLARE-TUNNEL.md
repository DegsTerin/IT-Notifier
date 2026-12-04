# Cloudflare Tunnel setup: Quick Tunnel and named Tunnel

**Purpose:** route HTTPS requests from the public PWA to the IT-Notifier API on the local Linux server.  
**Reference date:** 4 December 2026. Recheck the official Cloudflare instructions before installing or changing a tunnel.

## 1. Decision for this project

The maintainer does not currently own a domain and does not have a budget for domain registration. Therefore, the initial choice is **Quick Tunnel**.

A Quick Tunnel:
- Is free.
- Does not require a Cloudflare account.
- Does not require a domain.
- Generates a temporary trycloudflare.com URL.
- Does not require router port forwarding or a public IP address.
- Exists only while its cloudflared process is running.

**No Cloudflare account needs to be created for the initial Quick Tunnel setup.** The account and named-tunnel instructions are documented later for a possible future migration. Do not buy a domain for this project now.

Quick Tunnel is intended for development and testing, not a permanent production endpoint. It has no uptime guarantee, the hostname changes every time a new tunnel is created, it supports up to 200 in-flight requests, and it does not support Server-Sent Events (SSE). Requests above the concurrency limit can receive HTTP 429. Cloudflare supports WebSockets; the application's WebSocket flow must still be tested through the Quick Tunnel. [Official Quick Tunnel limits](https://developers.cloudflare.com/tunnel/get-started/quick-tunnels/).

## 2. Quick Tunnel versus named Tunnel

| Feature | Quick Tunnel | Named Tunnel |
|---|---|---|
| Cloudflare account | Not required | Required |
| Custom domain | Not required | Required for a stable public hostname |
| Hostname | Random *.trycloudflare.com | Stable hostname under your domain |
| Cloudflare Tunnel fee | Free | Available on Free plan |
| Domain registration | No | May have an annual cost |
| URL after restart | Changes | Remains stable |
| Dashboard management | Not listed as a persistent tunnel | Managed in Cloudflare dashboard |
| Best use | Learning, development and temporary tests | Stable access and longer-term operation |
| Current project choice | **Use now** | Future option only |

A named Tunnel is not a separate paid Cloudflare product. The potential cost is registering or renewing the domain. Cloudflare's documentation states that the named-tunnel setup requires a domain in Cloudflare DNS. See [Tunnel availability](https://developers.cloudflare.com/tunnel/) and [named Tunnel setup prerequisites](https://developers.cloudflare.com/tunnel/get-started/).

### Current first-year domain discounts: reduced price, not free

Cloudflare announced first-year registration discounts for selected extensions in its 30 September 2026 Birthday Week update. Its live pricing table currently shows promotional first-year prices for selected extensions. These are **paid registrations**, not free domains.

| Extension | Promotional first-year price | Standard annual renewal |
|---|---:|---:|
| `.fun` | US$4.99 | US$30.20 |
| `.app` | US$8.20 | US$14.20 |
| `.dev` | US$8.20 | US$12.20 |
| `.tech` | US$9.99 | US$49.20 |
| `.io` | US$32.00 | US$50.00 |

Prices are the values currently displayed by Cloudflare Registrar and may change. The promotion's end date is not stated in the announcement. The amount charged in Brazil can vary with currency conversion, card fees and applicable taxes.

Cloudflare Registrar enables auto-renewal by default. Review the renewal price and auto-renew setting before completing a purchase. Do not buy a domain for this project while there is no budget.

Sources:
- [Cloudflare announcement, 30 September 2026](https://blog.cloudflare.com/simplifying-domains/)
- [Live Cloudflare Registrar price table](https://pricing.registrar.cloudflare.com/)


## 3. Security warning

A Quick Tunnel creates a public URL. **Anyone who knows that URL can reach the local service**, unless the service itself enforces authentication or an additional access restriction is configured.

The random hostname is not authentication. Do not treat it as a password.

Before the PWA can access real monitoring information:
- Implement application-level authentication and authorisation in the Node.js API.
- Protect every endpoint that returns incidents, source health or configuration.
- Validate every request and apply rate limiting.
- Restrict CORS to https://degsterin.github.io.
- Never expose database credentials or Prometheus/Grafana tokens.
- Keep PostgreSQL, Prometheus, Grafana, Loki and exporters private.
- Publish only the IT-Notifier API.
- Use temporary or mock data while API authentication is not ready.

Cloudflare documents an optional --allowed-mail restriction for Quick Tunnels. It requires cloudflared 2026.9.2 or later and an interactive browser session. It may not fit background API requests made by the PWA. Treat it only as an additional browser access gate, not as a replacement for API authentication. [Cloudflare Quick Tunnel email restriction](https://developers.cloudflare.com/tunnel/get-started/quick-tunnels/).

## 4. Install cloudflared on Ubuntu/Linux

Run these commands on the Linux server. They use Cloudflare's official APT package repository.

### 4.1. Add the package signing key

~~~bash
sudo mkdir -p --mode=0755 /usr/share/keyrings
curl -fsSL https://pkg.cloudflare.com/cloudflare-main.gpg | sudo tee /usr/share/keyrings/cloudflare-main.gpg >/dev/null
~~~

### 4.2. Add the Cloudflare APT repository

~~~bash
echo "deb [signed-by=/usr/share/keyrings/cloudflare-main.gpg] https://pkg.cloudflare.com/cloudflared any main" | sudo tee /etc/apt/sources.list.d/cloudflared.list
~~~

### 4.3. Install and verify

~~~bash
sudo apt-get update
sudo apt-get install cloudflared
cloudflared --version
~~~

Use the package repository instructions for the exact Linux distribution. For a different distribution or CPU architecture, use [Cloudflare downloads](https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/downloads/).

## 5. Start a Quick Tunnel

The Node.js API must be running locally before the tunnel starts.

The planned local API address is:

**http://127.0.0.1:3000**

First, verify the local API health endpoint:

~~~bash
curl -i http://127.0.0.1:3000/health/live
~~~

The endpoint will exist after the API is implemented. Until then, use a temporary local HTTP test service for the tunnel exercise.

Start the Quick Tunnel:

~~~bash
cloudflared tunnel --url http://127.0.0.1:3000
~~~

The terminal prints a public URL similar to:

~~~text
https://random-words-here.trycloudflare.com
~~~

Copy the exact URL. Do not use the example hostname above.

Keep this terminal process running. The tunnel stops when the process exits or the Linux host shuts down. Press Ctrl+C to stop it.

The API should remain bound to the Linux host loopback address. If Docker Compose is used, publish the API port as:

~~~yaml
ports:
  - "127.0.0.1:3000:3000"
~~~

Do not publish PostgreSQL or monitoring service ports.

## 6. Connect the GitHub Pages PWA to a Quick Tunnel

The frontend is built as a static site. The repository's current configuration passes the public API address through the Vite variable VITE_API_BASE_URL at build time.

After the Quick Tunnel is running:

1. Copy the full https://....trycloudflare.com URL from the Linux terminal.
2. Open the [IT-Notifier repository](https://github.com/DegsTerin/IT-Notifier).
3. Go to **Settings → Secrets and variables → Actions → Variables**.
4. Create or update the repository variable VITE_API_BASE_URL.
5. Set its value to the current Quick Tunnel URL, without an endpoint path.
6. Open **Actions → Deploy IT-Notifier PWA to GitHub Pages**.
7. Select **Run workflow** and choose the main branch.
8. Wait for the build and Pages deployment to complete.
9. Open the PWA and test its API connection.

This integration is a future step. The current PWA does not yet consume the Node.js API.

### Important: the Quick Tunnel URL changes

When the Quick Tunnel process stops and a new one is started, Cloudflare assigns a different hostname.

Until the PWA has a runtime API URL setting, repeat the GitHub variable update and Pages deployment whenever the Quick Tunnel URL changes. The current VITE_API_BASE_URL value is embedded in the public JavaScript build. It is not read dynamically from GitHub Actions at runtime.

A later improvement may allow an administrator to change the API URL from the PWA's settings without rebuilding the frontend. That feature is not implemented or approved as a requirement yet.

## 7. Run the Quick Tunnel for a temporary test

Keep the command in a foreground terminal while testing:

~~~bash
cloudflared tunnel --url http://127.0.0.1:3000
~~~

For a learning exercise, a terminal multiplexer such as tmux can keep the command alive after disconnecting from an SSH session. This does not make Quick Tunnel a persistent or production service.

Do not install a Quick Tunnel as though it were a permanent named tunnel. Its public hostname is temporary and may change after a restart.

## 8. Quick Tunnel limitations and operational impact

| Limitation | Impact on IT-Notifier |
|---|---|
| No uptime guarantee | The API may become unreachable without notice. |
| Random hostname on each start | The PWA API URL must be updated after the hostname changes. |
| Tunnel exists only while the process runs | Keep the terminal/session and Linux server available during tests. |
| Maximum 200 in-flight requests | Additional concurrent requests can receive HTTP 429. |
| No Server-Sent Events | Use the planned WebSocket transport and test it. |
| Public URL | API authentication is mandatory before exposing real monitoring information. |
| Temporary development service | Do not rely on this route for critical or guaranteed monitoring notifications. |

If the tunnel stops, the backend Worker can continue monitoring locally while the Linux server remains operational. The PWA will lose remote access until the tunnel is started again. Push notifications depend on their own delivery path and must not be assumed to remain available merely because the Worker is running.

## 9. Named Tunnel for a future stable hostname

Use this option only when a domain is already available or the domain registration cost is acceptable. Do not purchase a domain now solely to follow this section.

A named tunnel provides a stable hostname such as api.example.com. Cloudflare Tunnel is available on the Free plan, but the domain itself may have a registration and renewal fee.

### 9.1. Create a Cloudflare account

1. Open [Cloudflare sign-up](https://dash.cloudflare.com/sign-up).
2. Create an account and verify the email address.
3. Sign in to the [Cloudflare dashboard](https://dash.cloudflare.com/).
4. Enable multi-factor authentication.
5. Store recovery codes securely.

### 9.2. Add a domain

1. Register a domain with a registrar, if one is not already owned.
2. Add the domain to Cloudflare and select the Free plan.
3. Review all imported DNS records.
4. Compare them with the current DNS provider.
5. Add missing records before changing nameservers.
6. Change the domain's authoritative nameservers at the registrar to the pair assigned by Cloudflare.
7. Wait until Cloudflare reports the zone as **Active**.

Do not change nameservers before checking MX, SPF, DKIM, DMARC, verification and website records. Missing DNS records can interrupt email and other services.

A domain can remain registered at another registrar. Adding it to Cloudflare does not transfer the registration, but it does require the nameserver/DNS setup to be completed.

Official guide: [Add a site to Cloudflare](https://developers.cloudflare.com/fundamentals/setup/manage-domains/add-site/).

### 9.3. Create the named tunnel

1. Open **Networking → Tunnels** in the Cloudflare dashboard.
2. Select **Create Tunnel**.
3. Name the tunnel it-notifier-api.
4. Select the cloudflared connector.
5. Select the Linux distribution and architecture.
6. Copy the installation command shown by Cloudflare.
7. Run the command on the Linux server.

The command includes a tunnel token. Treat it as a password. Never add the token to Git, screenshots, issue comments, documentation or a public chat.

### 9.4. Publish the API hostname

Use these example values:

| Setting | Example |
|---|---|
| Tunnel name | it-notifier-api |
| Public hostname | api.example.com |
| Service type | HTTP |
| Local service | http://127.0.0.1:3000 |

In the tunnel dashboard:
1. Open the named tunnel.
2. Add a **Published application** route.
3. Select the domain in Cloudflare.
4. Enter api as the subdomain.
5. Set the service to http://127.0.0.1:3000.
6. Save the route.

Cloudflare creates or associates the required DNS record. Publish only the IT-Notifier API.

### 9.5. Install the named tunnel as a service

Use the installation command supplied by Cloudflare for the named tunnel. The command is similar to:

~~~bash
sudo cloudflared service install <TUNNEL_TOKEN>
sudo systemctl status cloudflared --no-pager
sudo journalctl -u cloudflared -n 50 --no-pager
~~~

The token must be entered only in the local server terminal. Do not save the real value in a tracked file.

### 9.6. Update the PWA configuration

Set the GitHub repository Actions variable:

- Name: VITE_API_BASE_URL
- Value: https://api.example.com

Run the **Deploy IT-Notifier PWA to GitHub Pages** workflow from main. The URL remains stable across tunnel process restarts, so the PWA does not need a rebuild merely because cloudflared restarts.

## 10. Security requirements for both tunnel types

Cloudflare Tunnel is a transport and routing mechanism. It does not automatically authenticate IT-Notifier users.

Before publishing real monitoring data:
- Implement application-level authentication and authorisation.
- Restrict CORS to https://degsterin.github.io.
- Add request validation, rate limiting and safe error responses.
- Keep database and monitoring credentials on the Linux server.
- Publish only the IT-Notifier API.
- Bind the API host port to loopback.
- Do not publish PostgreSQL, Prometheus, Grafana, Loki, exporters, SSH or the Docker daemon.
- Ensure API responses never expose internal credentials or unrestricted monitoring endpoints.

Cloudflare Access may be evaluated as an extra access layer. It does not replace API authentication and must be tested with PWA fetch and WebSocket requests before adoption.

## 11. Validation checklist

### Quick Tunnel: initial project path

- [ ] cloudflared installed from the official Cloudflare package source.
- [ ] Local API or temporary test server responds on loopback.
- [ ] Quick Tunnel starts and prints a trycloudflare.com URL.
- [ ] API port is bound to loopback only.
- [ ] No router inbound port is opened.
- [ ] No database or monitoring endpoint is exposed.
- [ ] API authentication is enabled before real monitoring data is used.
- [ ] GitHub Actions variable VITE_API_BASE_URL contains the current public URL.
- [ ] Pages deployment completes after the API URL is updated.
- [ ] WebSocket behaviour is tested through the Quick Tunnel.
- [ ] Tunnel stop/start and hostname-change behaviour is understood.

### Named Tunnel: future option

- [ ] Cloudflare account created and secured with MFA.
- [ ] Domain registered and added to Cloudflare.
- [ ] DNS records reviewed before nameserver changes.
- [ ] Cloudflare zone status is Active.
- [ ] Named tunnel it-notifier-api created.
- [ ] cloudflared installed as a Linux service.
- [ ] Tunnel status is Healthy.
- [ ] Public hostname points only to the local IT-Notifier API.
- [ ] API authentication, CORS and authorisation are enabled.
- [ ] GitHub Actions variable uses the stable HTTPS hostname.

## 12. Troubleshooting

| Symptom | Check |
|---|---|
| Quick Tunnel does not start | Check the local service, cloudflared --version, outbound network access and terminal output. |
| Quick Tunnel URL changed | Copy the new URL, update VITE_API_BASE_URL and redeploy the PWA. |
| Quick Tunnel stopped | Restart the command. The newly generated hostname may be different. |
| HTTP 502 from Cloudflare | Confirm the API is running and that the local URL/port is correct. |
| HTTP 429 | Reduce concurrent requests; the Quick Tunnel concurrency limit may have been reached. |
| API works with curl but not from the PWA | Check CORS, HTTPS, authentication headers and browser network logs. |
| WebSocket fails | Check the API WebSocket endpoint, authentication, proxy behaviour and backend logs. |
| API is exposed on the LAN | Correct Docker port binding to 127.0.0.1 and check firewall rules. |
| Named hostname does not resolve | Confirm the domain zone is Active and the tunnel's DNS route exists. |
| Email or website stopped after nameserver changes | Review and restore missing DNS records at Cloudflare. |

## 13. Official references

- [Quick Tunnels](https://developers.cloudflare.com/tunnel/get-started/quick-tunnels/)
- [Cloudflare Tunnel overview and plan availability](https://developers.cloudflare.com/tunnel/)
- [Tunnel fundamentals](https://developers.cloudflare.com/tunnel/concepts/)
- [Set up a named Tunnel](https://developers.cloudflare.com/tunnel/get-started/)
- [Cloudflare downloads](https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/downloads/)
- [Cloudflare WebSockets](https://developers.cloudflare.com/network/websockets/)
- [Add a site to Cloudflare](https://developers.cloudflare.com/fundamentals/setup/manage-domains/add-site/)
- [Cloudflare Tunnel FAQ](https://developers.cloudflare.com/cloudflare-one/faq/cloudflare-tunnels-faq/)
