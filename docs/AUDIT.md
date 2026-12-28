# Repository audit · 27 December 2026

The review started from `dddfe00` on `DegsTerin/IT-Notifier`, matching the remote `main` at inspection. Results below apply to the local working copy after remediation. The review covers the active application, build workflows, edge and infrastructure configuration. The archived Windows clients remain historical material.

## Release decision

**Review public status access before release.** [ADR-006](DECISIONS.md#adr-006-stable-https-liveness-through-cloudflare-tunnel) originally limited the public route to liveness. The current [Fastify routes](../backend/apps/api/src/monitoring-routes.ts), [bridge](../ops/cloudflare/private-bridge.mjs), [edge](../ops/cloudflare/worker/index.js) and [PWA](../web/ITNotifier.Web/src/services/monitoring-client.ts) implement a public V2 status projection. Device polling requires a transaction handle and logout requires a session. Neither controls snapshot reads. This review preserved that behaviour.

The snapshot reveals the catalogue, source health, service availability and observation times. An origin check cannot establish caller identity. The operator should explicitly approve this data classification and record the decision. If the catalogue must be private, coordinate enforcement in Fastify, the bridge, the edge and the client before publication. Keep credentials, internal endpoints and diagnostics outside the projection. Verify the deployed revision separately.

## Findings and corrections

| Area | Evidence before the change | Correction and regression check |
|---|---|---|
| Snapshot parsing | An arbitrary JSON object could reach array operations in React. The documented fixture failed the edge validator. | Reuse the edge stream reader and V2 projection. Reject malformed, oversized or incomplete responses. The fixture now models ten direct checks, three indirect databases and separate API sources. |
| Refresh behaviour | A failed request returned null and left the header loading indefinitely. A previous poll could overwrite a later result. | Cancel superseded requests, stop when hidden, retry on return, enforce a five-second timeout and report failure without exposing upstream text. Tests cover late responses and recovery. |
| Browser settings | Invalid endpoint configuration and blocked local storage could interrupt rendering. | Reject invalid snapshot URLs and allow in-memory theme and sound settings. Private device registration still requires persistent storage. |
| Visual checks | A successful poll caused 24 false failures across five profiles because every badge was expected to remain UNKNOWN. Cross-origin image reads could leave the audit waiting indefinitely. | Test the initial 13 placeholders before resolving a request. Check the resulting ten UP and three UNKNOWN badges against synthetic data. Bound icon and service worker waits and validate observed states separately. |
| Continuous integration | Pages used a mutable installation and skipped tests. Backend and bridge checks had no workflow. | Use locked installs, run PWA tests before publication and trigger rebuilds on shared contract changes. A separate read-only workflow builds and validates backend and edge changes. |
| Repository hygiene | A second empty GitHub funding key shadowed the configured sponsor. Real Vault files were eligible for tracking. Inventory aliases collided with group names. | Keep the configured sponsor, ignore local secrets and generated reports, and use distinct example host aliases without changing groups. |
| Infrastructure | The preparation playbook omitted the PostgreSQL dashboard. Prometheus and dashboard validation ran after file replacement. | Include all three static dashboards and validate candidate configuration and JSON before replacement. Existing post-install checks remain in place. |

## Local evidence

| Check | Outcome |
|---|---|
| Backend on Node.js 26.15.1 and npm 11.21.3 | TypeScript build, type check, 451 Vitest tests and five compiled consumer checks passed. |
| Private bridge and Cloudflare Worker | 27 Node tests passed using injected dependencies. Logout revokes the session while the public snapshot remains readable. |
| Frontend | 88 Vitest tests and the production build passed on Node.js 22.24.0 and 26.15.1. Count the two runs once. |
| Browser checks | Chromium and WebKit loaded development and production builds. The Playwright 1.65.2 visual audit passed at 320, 375, 390, 412 and 1440 pixels. The service worker controlled the reloaded page. A local harness intercepted HTTPS requests for the example snapshot and Apple icon. |
| Dependency and secret checks | npm reported zero known vulnerabilities in the backend, PWA and Worker lockfiles. Gitleaks 8.28.0 found no matches in the source files or the scanned Git history. These are point-in-time checks. |
| Infrastructure | All 41 playbooks passed syntax checks with the example inventory and ansible.windows 3.9.2. Nine templates rendered locally using role defaults, example scrape settings and the role's alert whitespace setting. Promtool 3.16.0 accepted the rendered configuration and three PostgreSQL rules. The preparation playbook completed with zero changes. |
| Static checks | Actionlint 1.7.9 passed. Six migration checksums matched. Local Markdown links, YAML and JSON were checked, including duplicate keys. |

## Repeatable checks

Run from a clean checkout. Use the [backend toolchain](../backend/README.md) for the first block. The workspace must be compiled before running the edge tests. The database integration harness remains disabled.

```bash
set -e
(cd backend && npm ci --ignore-scripts --engine-strict --no-audit --no-fund && npm run validate)
node --test ops/cloudflare/private-bridge.test.mjs ops/cloudflare/worker/index.test.js
(cd backend/migrations && sha256sum -c SHA256SUMS)
```

Run the frontend block from the repository root on the Pages Node.js 22 line. Run the three registry checks with an available npm registry. They may change as advisories are published.

```bash
set -e
(cd web/ITNotifier.Web && npm ci --no-audit --no-fund && npm test && npm run build)
for project in backend web/ITNotifier.Web ops/cloudflare/worker; do
  (cd "$project" && npm audit)
done
actionlint .github/workflows/*.yml
git diff --check
```

Use a clean workspace without a local inventory or private group variables. With Ansible, the collection from [requirements.yml](../requirements.yml) and promtool on PATH, check the example inventory and local assets without applying roles.

```bash
set -e
for playbook in playbooks/*.yml; do
  ansible-playbook -i inventory/hosts-full.example.ini --syntax-check "$playbook"
done
ansible-playbook -i localhost, playbooks/validate_monitoring_preparation.yml
```

## Remaining operational work

- The Grafana repository task uses `apt_repository`, deprecated for removal in ansible-core 2.25. Test a migration to `deb822_repository` on the supported Ubuntu controller and target, including removal of the previous source entry and rollback. Avoid duplicate package sources.
- The client verifies freshness against the server generation time at each poll. It does not recalculate evidence age continuously between polls. MySQL, MongoDB and SQL Server remain indirect checks.
- Follow the [operational gates](OPERATIONS.md) for database backup and restore, privileged migrations, private monitoring, real OAuth, signed release approval, Cloudflare and Pages publication. No production service, grant, database or remote host was changed. GitHub-hosted execution, physical iPhone installation and real push delivery require separate verification.
