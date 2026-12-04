# Cloudflare account and Tunnel setup

**Purpose:** publish only the IT-Notifier API running on the local Linux server.  
**Reference date:** 4 December 2026. Recheck the Cloudflare dashboard because menu names can change.

## 1. Cost and prerequisites

### What can be free

- A Cloudflare account can be created for free.
- Cloudflare Tunnel is available on all Cloudflare plans, including Free.
- The basic DNS service has a Free plan.
- A named tunnel does not have a separate Cloudflare Tunnel subscription fee.

### Possible external cost

A named tunnel with a stable hostname such as `api.example.com` requires a domain that is added to Cloudflare. The domain itself may have an annual registration or renewal fee from the registrar. Cloudflare DNS hosting does not mean that domain registration is free.

If a domain is already owned, it can normally be added to Cloudflare without transferring its registration. The domain's authoritative nameservers must be changed to the nameservers Cloudflare assigns.

### Quick Tunnel

Quick Tunnels use a temporary `trycloudflare.com` hostname and do not require a Cloudflare account or a domain. They are intended for development, not permanent deployment:
- The hostname changes when the tunnel is recreated.
- There is no uptime guarantee.
- A Quick Tunnel supports up to 200 in-flight requests.
- Quick Tunnels do not support Server-Sent Events.
- Anyone who knows the temporary URL may be able to reach the exposed service unless an allowed-email restriction is configured.

Use a Quick Tunnel only for a controlled test. Use a named tunnel for the stable API hostname.

Official references:
- [Cloudflare Tunnel overview](https://developers.cloudflare.com/tunnel/)
- [Set up a Tunnel](https://developers.cloudflare.com/tunnel/get-started/)
- [Quick Tunnels](https://developers.cloudflare.com/tunnel/get-started/quick-tunnels/)

## 2. Create a Cloudflare account

1. Open [Cloudflare sign-up](https://dash.cloudflare.com/sign-up).
2. Enter an email address and a strong, unique password.
3. Select **Create Account**.
4. Open the verification email sent by Cloudflare.
5. Verify the email address.
6. Sign in at [Cloudflare Dashboard](https://dash.cloudflare.com/).
7. Enable multi-factor authentication in the account security settings.
8. Store recovery codes in a secure password manager. Do not commit recovery codes to Git.

Creating the account does not require buying a domain or creating a tunnel immediately.

## 3. Add a domain to Cloudflare

This step is required for a stable public hostname on a named tunnel.

1. Register a domain with a registrar if you do not already own one. Domain registration is separate from the Cloudflare Tunnel service.
2. In the Cloudflare dashboard, choose the option to add/onboard a website or domain.
3. Enter the existing domain name, without a hostname such as `api.`.
4. Select the **Free** plan.
5. Review the DNS records imported by Cloudflare.
6. Compare them with the current DNS provider. Add any missing records before changing nameservers.
7. Open the domain registrar's control panel.
8. Replace the current authoritative nameservers with the two nameservers assigned by Cloudflare.
9. Return to Cloudflare and wait until the domain status is **Active**.

### Important DNS warning

Do not change nameservers until you have reviewed every existing DNS record. Missing MX, SPF, DKIM, DMARC, verification or website records can interrupt email and other services.

Changing nameservers does not transfer the domain registration. It changes which provider is authoritative for DNS.

If you do not own a domain and do not want to buy one now, stop after account creation. You can use a Quick Tunnel for temporary development, but the production hostname will remain pending.

Official guide: [Add a site to Cloudflare](https://developers.cloudflare.com/fundamentals/setup/manage-domains/add-site/).

## 4. Create a named tunnel

Once the domain is Active:

1. Sign in to the Cloudflare dashboard.
2. Open **Networking → Tunnels**.
3. Select **Create Tunnel**.
4. Name the tunnel `it-notifier-api`.
5. Select the `cloudflared` connector.
6. Choose the Linux distribution and architecture that match the server.
7. Cloudflare displays the installation command for that environment.
8. Keep the dashboard open while completing the Linux installation.

The dashboard command contains a tunnel token. Treat it as a password. Do not paste the token into GitHub, screenshots, issue comments, chat messages, shell scripts or tracked `.env.example` files.

Official guide: [Set up Cloudflare Tunnel](https://developers.cloudflare.com/tunnel/get-started/).

## 5. Install the connector on Linux

Use the exact installation command displayed by Cloudflare for the server's operating system and CPU architecture. This avoids installing an incorrect package.

For a Linux server, the dashboard provides the package installation command and a service-install command similar to:

```bash
sudo cloudflared service install <TUNNEL_TOKEN>
```

Replace the placeholder only in the local terminal with the token copied from the Cloudflare dashboard. Do not save the real command in a tracked shell script or paste it into public documentation.

Verify the service:

```bash
sudo systemctl status cloudflared --no-pager
sudo journalctl -u cloudflared -n 50 --no-pager
```

The tunnel should appear as **Healthy** in **Networking → Tunnels**.

The Linux host needs outbound connectivity to Cloudflare. It does not need an inbound port-forwarding rule on the router. If the host firewall blocks outbound traffic, follow Cloudflare's current connection requirements. The documented tunnel transport uses outbound port 7844.

## 6. Publish the API hostname

Do this after the Node.js API is implemented and listening locally.

Recommended example values:

| Setting | Example |
|---|---|
| Tunnel name | `it-notifier-api` |
| Public hostname | `api.example.com` |
| Service type | HTTP |
| Local service URL | `http://127.0.0.1:3000` |

Dashboard procedure:

1. Open **Networking → Tunnels**.
2. Select `it-notifier-api`.
3. Open the tunnel's routes or published-application section.
4. Select **Add route** and choose **Published application**.
5. Select the domain already added to Cloudflare.
6. Enter the subdomain `api`.
7. Set the service URL to `http://localhost:3000` or the loopback address used by the API.
8. Save the route.

Cloudflare creates or associates the required proxied DNS record with the tunnel. The resulting hostname is the public API base URL.

Do not point the tunnel at PostgreSQL, Prometheus, Grafana, Loki, an exporter or the Docker daemon.

## 7. Bind the API safely

The API host port must be bound only to loopback. With Docker Compose, the intended mapping is:

```yaml
ports:
  - "127.0.0.1:3000:3000"
```

The API container can listen on its container interface, but the host mapping must remain loopback-only. The PostgreSQL service must not publish a host port. The Worker does not need a public port.

The Cloudflare connector runs on the Linux host and forwards to the loopback API port.

## 8. Configure the PWA

After the named hostname works, set the GitHub repository Actions variable:

- Variable name: `VITE_API_BASE_URL`
- Example value: `https://api.example.com`

Path in GitHub:
**Repository → Settings → Secrets and variables → Actions → Variables → New repository variable**.

This is a public URL, not a secret. Do not put an API key or password in a `VITE_*` variable. Vite embeds these values in the PWA JavaScript bundle.

The backend must allow the exact frontend origin:

`https://degsterin.github.io`

Do not use a wildcard CORS origin for an authenticated API.

## 9. Security requirements

Cloudflare Tunnel provides a connection between Cloudflare and the local service. It does not automatically authenticate IT-Notifier users.

Before publishing the API to general Internet access:
- Implement application-level authentication and authorisation.
- Restrict CORS to the GitHub Pages origin.
- Add request validation, rate limiting and safe error responses.
- Use secure session/token storage and revocation.
- Keep source credentials and database passwords server-side.
- Publish only the API hostname.
- Keep monitoring services and PostgreSQL private.
- Review Cloudflare Access as an optional extra access layer if appropriate. Do not treat it as a replacement for application authentication.
- Do not expose a public API that returns monitoring data without an access policy.

For personal development before authentication is complete, use a Quick Tunnel with temporary test data or protect the route with a suitable access policy. Do not publish real monitoring data through an unauthenticated public API.

## 10. Quick Tunnel for temporary testing

For a temporary local HTTP service on port 3000:

```bash
cloudflared tunnel --url http://localhost:3000
```

The command prints a temporary `https://<random-name>.trycloudflare.com` hostname.

Stop the command to stop the tunnel. A later run generates a different hostname. Do not configure this random hostname as the permanent `VITE_API_BASE_URL`.

## 11. Validation checklist

- [ ] Cloudflare account created and email verified.
- [ ] MFA enabled.
- [ ] Domain added to Cloudflare, if a stable hostname is required.
- [ ] Existing DNS records reviewed before nameserver changes.
- [ ] Domain status is Active.
- [ ] Named tunnel `it-notifier-api` created.
- [ ] `cloudflared` installed and running as a Linux service.
- [ ] Tunnel status is Healthy.
- [ ] Public route points only to the local IT-Notifier API.
- [ ] API host port is bound to loopback.
- [ ] PostgreSQL, Prometheus, Grafana and Loki are not published.
- [ ] API authentication and CORS are enabled before public use.
- [ ] GitHub Actions variable `VITE_API_BASE_URL` contains only the public API URL.
- [ ] PWA can call the API from GitHub Pages.
- [ ] WebSocket connection works through the named tunnel.
- [ ] Tunnel token and other secrets are not tracked by Git.

## 12. Troubleshooting

| Symptom | Check |
|---|---|
| Tunnel shows Down | Check `systemctl status cloudflared`, outbound connectivity and service logs. |
| Hostname does not resolve | Confirm the domain is Active and the tunnel route/DNS record exists. |
| HTTP 502 from Cloudflare | Confirm the API is running and the local service URL/port is correct. |
| API works with curl but not from the PWA | Check exact CORS origin, HTTPS, authentication headers and browser console/network output. |
| WebSocket fails | Check the WebSocket route, authentication, proxy configuration and backend logs. |
| API is exposed on the LAN | Correct the Docker port binding to `127.0.0.1` and check firewall rules. |
| Email or existing website stopped working after DNS change | Review the DNS zone and restore missing MX, TXT, CNAME or other records at Cloudflare. |

## 13. Official references

- [Create a Cloudflare account](https://developers.cloudflare.com/fundamentals/account/create-account/)
- [Cloudflare Tunnel overview and plan availability](https://developers.cloudflare.com/tunnel/)
- [Set up Cloudflare Tunnel](https://developers.cloudflare.com/tunnel/get-started/)
- [Quick Tunnels](https://developers.cloudflare.com/tunnel/get-started/quick-tunnels/)
- [Cloudflare Tunnel fundamentals](https://developers.cloudflare.com/tunnel/concepts/)
- [Published applications](https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/routing-to-tunnel/)
- [Cloudflare Tunnel FAQ](https://developers.cloudflare.com/cloudflare-one/faq/cloudflare-tunnels-faq/)
