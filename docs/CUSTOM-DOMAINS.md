# IT-Notifier custom domains

**[VALIDATED]** On 29 December 2026, [PR #109](https://github.com/DegsTerin/IT-Notifier/pull/109) reached `main`. GitHub Pages serves the custom root over HTTPS. Chrome on Windows loaded the deployed PWA, received HTTP 200 for both public reads and reloaded the static shell offline. The bridge and Worker use the original private binding. Remote Push and a physical iPhone installation remain separate checks.

| Component | Original address | Active address |
|---|---|---|
| GitHub Pages PWA | `https://degsterin.github.io/IT-Notifier/` | `https://it-notifier.degsterin.com/` |
| Cloudflare Worker | `https://it-notifier-api.degsterin.workers.dev` | `https://it-notifier-api.degsterin.com` |

The PWA uses relative assets, manifest, icons, start URL and Service Worker scope. Publish the same artefact at the project path or at the root. Keep the trailing slash. The new host uses the root, with no extra `/IT-Notifier/` prefix.

The public Worker uses the existing private `API` binding, Workers VPC service and named Tunnel. The bridge listens on loopback port 41827 and forwards approved requests to Fastify on port 41828. Keep both in the connector's network namespace. No new tunnel, public tunnel hostname, firewall change, database change or connection to a monitoring service is needed.

## Access rules

| Browser origin | Worker host | Allowed requests |
|---|---|---|
| `https://it-notifier.degsterin.com` | Either configured HTTPS host | GET liveness and public V2 snapshot |
| `https://degsterin.github.io` | Custom API host | The same two GETs |
| `https://degsterin.github.io` | Original workers.dev host | Existing [five-route contract](../web/ITNotifier.Web/docs/MONITORING_CONTRACT.md) |
| Any other origin | Either host | None |

The Worker handles allowed preflights locally. It emits the exact accepted origin and varies responses by Origin. The bridge checks the origin again. No wildcard or credentialed CORS. The dashboard requires no login. A caller outside a browser can supply an Origin header, so treat both reads as public. Review the [ADR-006 discrepancy](AUDIT.md) and approve the public V2 fields before enabling another hostname.

Keep device management, Push tests, private incident history, collection logs, readiness and metrics off both hosts. A domain change does not enable remote Push. See [notification checks](NOTIFICATIONS.md#7-development-and-device-checks).

## Local checks

**[VALIDATED]** The Pages build ran locally in Chrome on Windows at both paths. The checks covered the manifest, icon responses, Service Worker scope, Notifications view and offline shell reload with simulated API responses. The Worker dry run found one existing VPC binding. The live browser checks above were performed separately.

From the repository root with the locked dependencies available, build the backend before the cross-layer tests.

```sh
npm --prefix backend run build
node --test ops/cloudflare/private-bridge.test.mjs ops/cloudflare/worker/index.test.js
npm --prefix web/ITNotifier.Web test
VITE_API_BASE_URL=https://it-notifier-api.degsterin.com npm --prefix web/ITNotifier.Web run build
```

Run the two previews in separate terminals. Open `http://127.0.0.1:4174/` and `http://127.0.0.1:4175/IT-Notifier/`. Use the [fixture](../web/ITNotifier.Web/docs/monitoring-snapshot.example.json) for browser tests. Local origins are excluded from public CORS.

```sh
npm --prefix web/ITNotifier.Web run preview -- --host 127.0.0.1 --port 4174 --strictPort --base /
npm --prefix web/ITNotifier.Web run preview -- --host 127.0.0.1 --port 4175 --strictPort
```

## Activation after approval

This is the recovery and rebuild procedure. The current installation has already completed the cutover. Do not repeat it for routine deployments.

1. Record the current Pages settings, Actions variables, deployed Worker version and installed bridge checksum. Keep a protected copy of the installed bridge for rollback. Verify ownership in [GitHub Pages](https://docs.github.com/en/pages/configuring-a-custom-domain-for-your-github-pages-site/verifying-your-custom-domain-for-github-pages), the active Cloudflare zone and the availability of both names. Stop on conflicting records or routes. Leave the apex, wildcards and unrelated DNS untouched.
2. Install the reviewed [bridge](../ops/cloudflare/private-bridge.mjs) at `/opt/it-notifier/bin/private-bridge.mjs` with the existing owner and mode. Check syntax with `node --check` and restart only `systemctl --user restart it-notifier-live.service`. This briefly interrupts requests. Test loopback liveness with each Origin above. Keep the existing tunnel running.
3. Follow the [Worker deployment checks](CLOUDFLARE-TUNNEL.md#3-deploy-the-public-worker). Supply the existing service ID through `IT_NOTIFIER_VPC_ID` locally. Check that `cf deploy --dry-run --no-provision` shows only the expected binding. After approval, use `cf deploy --no-provision` from `ops/cloudflare/worker`. The [Worker configuration](../ops/cloudflare/worker/cloudflare.config.ts) retains workers.dev and requests a [Cloudflare Custom Domain](https://developers.cloudflare.com/workers/configuration/routing/custom-domains/) for the API. Cloudflare manages API DNS and TLS. Never point this record at the tunnel.
4. Verify the API checks below over HTTPS before changing the frontend. Set the public repository Actions variable `VITE_API_BASE_URL=https://it-notifier-api.degsterin.com`. Release the reviewed changes through the Pages workflow on `main`. Confirm the existing project URL loads the portable build and reads the new API. A variable change requires a fresh build.
5. In the repository's **Settings → Pages**, set the custom domain to `it-notifier.degsterin.com`. Then add the Cloudflare **DNS only** CNAME `it-notifier` targeting `degsterin.github.io` without a scheme or path. The [GitHub Actions deployment](https://docs.github.com/en/pages/configuring-a-custom-domain-for-your-github-pages-site/managing-a-custom-domain-for-your-github-pages-site) needs no CNAME file in the build. Wait for the Pages DNS check and certificate, then enable **Enforce HTTPS**. Allow a maintenance window for redirects and certificate issuance.
6. Verify the new root, the redirect from the old project URL and the certificate chain. Set the Actions variable `PWA_URL=https://it-notifier.degsterin.com/` for subsequent mobile visual checks. It defaults to the existing Pages URL and never selects the API. Confirm the next deployment's audit targets the new address.
7. Open `/#notifications` from the new root in a fresh browser profile. Verify the manifest starts at the root and the controlling script is `/sw.js`. On iPhone add the new URL to the Home Screen from Safari and launch that installation. Recheck notification permission and sound preferences separately on each device. Keep the old installation until the replacement passes.

## Live verification after approval

Test with both exact Origin values. Expect 200, an exact Access-Control-Allow-Origin header and no credentialed CORS. Keep the snapshot body out of logs. Perform snapshot checks only once authorised to use the live service.

```sh
api=https://it-notifier-api.degsterin.com
origin=https://it-notifier.degsterin.com
curl -fsS -i -H "Origin: $origin" "$api/health/live"
curl -fsS -D - -o /dev/null -H "Origin: $origin" "$api/api/v1/monitoring/snapshot"
curl -i -X OPTIONS -H "Origin: $origin" -H 'Access-Control-Request-Method: GET' "$api/health/live"
curl -i -H 'Origin: https://degsterin.com' "$api/health/live"
curl -i -H "Origin: $origin" "$api/health/ready"
```

Expect 204 for the preflight, 403 for the unrelated origin and 404 for readiness. Check the V2 schema in the browser. Liveness alone establishes only that Fastify responded. Offline support covers the static shell.

If Pages initially reports NXDOMAIN, compare both authoritative nameservers with the Pages DNS health check. Allow cached negative responses to expire. Once the check shows a valid and HTTPS-eligible domain, check the certificate state. If issuance has stalled, use [GitHub’s certificate recovery procedure](https://docs.github.com/en/pages/getting-started-with-github-pages/securing-your-github-pages-site-with-https#troubleshooting-certificate-provisioning-certificate-not-yet-created-error) during an authorised maintenance window. Recheck the domain association, certificate hostname, HTTPS enforcement and the redirect from the previous URL. Never bypass certificate validation.

## Rollback

If the custom API fails, restore the original `VITE_API_BASE_URL` and rebuild Pages while both origins are supported. If the PWA cutover fails, remove only the newly created PWA CNAME before releasing the Pages domain to avoid dangling DNS. Restore the previous Pages settings and `PWA_URL`, then verify the project URL. Account for cached redirects and DNS. Once the old site and API are working, remove the new API domain through the Worker controls if needed, restore the previous Worker version and restore the saved bridge with its original permissions. Restart only the bridge and verify liveness again. Keep the VPC binding and tunnel intact.
