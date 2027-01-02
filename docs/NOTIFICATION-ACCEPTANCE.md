# Notification implementation and acceptance

The [current P0 delivery matrix](ALERT-DELIVERY.md) covers the separate worker composition, live observations and outstanding physical checks. The earlier isolated milestones below remain historical records.

31 December 2026 · Local development · No operational activation

## Diagnosis and baseline

**[APPLIED]** The existing Pages deployment at [the custom PWA origin](https://it-notifier.degsterin.com/) corresponds to main at `59832ca9605ba9c9ac60bf183e09c9c92e676351` through PR #111, deployment 8948612075. This includes the incident, persistence and isolated delivery work in #107, the visual audit correction in #108, the custom domains in #109, HTTPS documentation in #110 and the dashboard changes in #111. Pages deployment evidence covers only the frontend.

**[CAUTION]** The public dashboard reads V2 via the Cloudflare Worker, VPC, tunnel and Fastify. The monitoring Worker writes observations to PostgreSQL. The public journal lives in page memory and can miss transitions. The isolated resource Worker already has N01 transitions, N02 persistence and a transactional Outbox. Its scope differs from the development push trial. Subscriptions cannot be transferred across these scopes. No operational device authority exists. Opening either loopback API to the public would bypass the intended boundary.

The initial worktree `IT-Notifier-n02` on `feat/n02-transactional-persistence` at `db486b9adfabe2a69ada8ab95a51d682676684bd` had 42 modified and 34 untracked files. It was left untouched, including the experimental icon work. The dashboard and foreground worktrees were also preserved. Development started in the clean `IT-Notifier-n03` worktree on `feat/n03-a-evaluation-contracts` at `bd674d4da78365eee78940117b58136ab61d3cec`, which includes #111 and the N03-A contracts. During consolidation, the existing lab templates, playbooks and dashboard source were recovered separately. No installation, operational application, migration or public route change took place.

## Implementation and security review

| Area | Local evidence and boundary |
| --- | --- |
| N03-B **[VALIDATED]** | [Trusted transport](N03-RELIABLE-INCIDENT-COLLECTION.md#n03-b-trusted-transport) with synthetic HTTP. Fixed loopback GETs, catalogue selectors, original deadline, three-second cap, cancellation, no redirects or credentials, bounded 256 KiB responses and explicit provenance fields. [Range queries](https://prometheus.io/docs/prometheus/latest/querying/api/#range-queries) carry the scrape time separately from evaluation time. No connection to the scheduler or writer. |
| N04 **[CREATED]** | The unmounted Fastify factory requires a server authority and an exact HTTPS origin under home.arpa. Same-origin JSON POSTs check host, origin, fetch metadata, cookie-backed access, session expiry, active grant, scope and device. Responses prohibit caching. A UUID routes a request and grants no access. Private incident and delivery lookups require separate authorised mappings. The public V2 contract is unchanged. |
| N05 **[VALIDATED]** | Isolated grants, category choices, last result, management-only remote revocation and logout. The dispatcher checks owner, device, generation, event and scope again before sending. Session expiry prevents private reads. Closing a window or expiring an interactive session leaves a valid persistent grant intact. The test adapter simulates authority. |
| N05 **[PENDING]** | Approved pairing, automatic restoration, secure [session handling](https://cheatsheetseries.owasp.org/cheatsheets/Session_Management_Cheat_Sheet.html), protected storage, transaction-bound checks and atomic revocation with pending cancellation. Require least-privilege access, key protection and expiry tests before mounting. A send already accepted externally cannot be recalled. The test fixture uses an owner lookup for assertions only. |
| N06 **[VALIDATED]** | Existing resource cycle, registry, Outbox, queue, dispatcher and private detail lookup exercised together on disposable PostgreSQL. Synthetic inputs and provider only. A separate immutable candidate adds six directional traffic checks to 23 definitions, preserving the three indirect database checks. Default traffic limit remains 100 Mbps. |
| N07 **[VALIDATED]** | Synthetic per-adapter arithmetic only. No GPU selector, rule, migration or hardware coverage activated. |
| N08 **[PENDING]** | Physical acceptance in every row below. Chromium exercised the installed worker with injected events. |
| N09 **[VALIDATED]** | Local private Preferences and six event categories with fixture access. Foreground audio preferences, volume and category patterns remain separate from Push permission. Threshold overrides generate only a validated synthetic profile. Operational editing and persistence remain pending. |

**[CAUTION]** The candidate `incident-collection-v2` has digest `82e14f6d55e950f92a3bc541267c68246cd2b6782fc717e19425ecdef3053c8c`. The existing 23-check N03-A inventory and all previous digests remain fixed. A new scope needs separately reviewed SQL functions, catalogue materialisation, grants, a fresh silent baseline and a plan to retain old history. Migrations 001–012 and their manifest are unchanged. Experimental 013 is excluded.

**[CREATED]** The N03-A candidate retains five-minute warnings above 85% CPU and memory and 80% disk, one-minute availability confirmation, a five percentage point recovery margin and two-minute resource recovery. Missing, stale and repeated evidence cannot prove recovery. Keep Hyper-V intentionally off and require fresh evidence on resumption. The separate threshold preview defaults to 95%, 95% and 90% critical respectively. GPU and dedicated memory previews use 90/98% and 90/97% warning/critical. No new threshold applies to the lab.

### GPU preparation

**[CAUTION]** The reported inventory includes a GeForce GTX 1650 and Intel UHD Graphics with Windows Exporter 0.32.2.1000 running and no identified gpu collector setting. No live metric scrape or driver capability was verified in this run. The [versioned collector reference](https://github.com/prometheus-community/windows_exporter/blob/v0.32.2/docs/collector.gpu.md) describes engine counters. In an approved trial capture existing arguments, preserve all enabled collectors, add only gpu and compare exposure, scrape duration and cardinality before and after. Verify each adapter mapping across restarts. A transient LUID cannot serve as a durable identity.

Use aligned rates of `windows_gpu_engine_time_seconds_total` per process and physical engine on one adapter. Sum distinct process contributions within an engine, then select the [busiest engine](https://devblogs.microsoft.com/directx/gpus-in-the-task-manager/). Reject duplicates and impossible totals. Require a separately verified dedicated capacity. Keep shared memory separate. Missing capability stays unknown. No process names, command lines or hardware diagnostics belong in V2 or a banner. High utilisation alone cannot establish hardware failure.

### Delivery and privacy

**[VALIDATED]** The 31 December presentation revision uses Pulse as the small badge and a themed service icon as the large image. The fixed title and body identify the affected service or resource and transition. The service name may be visible on the lock screen. Only allow-listed codes select assets. The isolated grant adapter projects this code from the claimed Outbox event. Unidentified messages retain Pulse. Clicks resolve opaque references after authorisation. The public status journal opens history.

**[VALIDATED]** The existing web-push implementation handles encryption and VAPID. [Mozilla Autopush](https://mozilla-services.github.io/autopush-rs/http.html) support accepts only the exact updates.push.services.mozilla.com HTTPS host and token paths under /wpush/v1/ or /wpush/v2/ without query or fragment. Existing FCM, Apple and Windows restrictions, public address validation, TLS address pinning and redirect refusal remain. Edge rejection tests include private routes. No operational secrets, device registrations or provider sends were used. This is an isolated code and test review. A live security assessment is pending.

## Verification record

**[VALIDATED]** Local Linux development, Node.js 26.15.1, npm 11.21.3. Final successful runs are shown below. Initial assertions tied to the previous uniform copy were corrected to check safe visible text. React tests now await state updates.

| Command or check | Environment and result | Exit |
| --- | --- | --- |
| `npm run validate` in backend | 837 tests across 41 files, build, type checks and five compiled consumers. Includes baseline, confirmation, hysteresis, escalation, stale and missing evidence, source classification, authorisation, revocation, invalid subscription, retry and provider errors | 0 |
| `sha256sum --check --quiet SHA256SUMS` in backend/migrations | Existing manifest unchanged | 0 |
| `node --test test/integration/incident-persistence.integration.test.mjs` in backend | 25 reported tests, no skips. Disposable PostgreSQL 18.7 with isolated push and resource options. Includes commit ambiguity, authority races, replay, dispatcher recreation and logout | 0 |
| `promtool check rules /dev/stdin` | 56 generated offline expression checks | 0 |
| `promtool test rules /dev/stdin` | Synthetic memory 92% and scrape time 300 s | 0 |
| `npm test -- --reporter=dot` in the PWA | 205 tests in six files. Includes matching copy across channels, click routing, privacy, sound and browser permissions | 0 |
| `npm run build` and private Vite build | Public artefact and separate same-origin fixture, Service Worker generated | 0 |
| `node --test ops/cloudflare/private-bridge.test.mjs ops/cloudflare/worker/index.test.js` | 33 tests including rejection before private forwarding | 0 |
| Local Playwright UI harness | Chromium 159.0.8154.6 on Linux at 1366 × 850 and 390 × 844. Simulated private HTTPS and public responses, category update, incident focus, logout and no horizontal overflow. External reads deliberately blocked | 0 |
| Local Playwright worker harness | Same Chromium, built worker installed on loopback with zero open app windows. Injected warning and resolution. The earlier version 1 check intercepted display and openWindow and verified Pulse and both target fragments | 0 |
| `git diff --check` | Tracked diff whitespace | 0 |

For a repeat use only the [N02 isolation gates](N02-TRANSACTIONAL-PERSISTENCE.md#required-gates-before-isolated-execution) and [isolated push setup](NOTIFICATIONS.md#7-development-and-device-checks) on a fresh disposable instance. Verify its identity and schema, apply 007–012 in order there and grant only the additional execution of `resource_observe` to the fixture writer and `resource_feed` to the fixture push API. Use `RUNTIME_PROFILE=isolated-test`, `RUN_N02_ISOLATED_INTEGRATION=yes`, `RUN_N02_PUSH_INTEGRATION=yes` and `RUN_RESOURCE_PUSH_INTEGRATION=yes` with the protected fixture URLs. Build the backend before running the integration command. Shut down and retire only that temporary fixture. No test listener or cluster was left running by this trial.

**[VALIDATED]** The [integration fixture](../backend/test/integration/resource-delivery.mjs) uses synthetic HTTP in the existing resource-alerts-v1 cycle. Memory rose to 92%, repeated, lost evidence and recovered to 60%. The two committed transitions survived dispatcher recreation. A simulated Service Worker requested service-specific banners and followed both links through Fastify injection. CPU, disk and both traffic directions then rose and recovered. A simulated Grafana outage and recovery followed. Repeats were silent. Twelve synthetic provider acceptances were recorded. A thirteenth Outbox event after logout caused no additional send. This exercise used the existing isolated cycle. N03-C through G and a full operational Worker restart remain unverified.

## Physical acceptance matrix

**[PENDING]** Use one evidence record per device, browser version, mode and event pair. Replace each dash with a measured result or a documented unsupported condition. Record the exact OS build, browser version, installation mode, time and redacted evidence reference. Repeat with the browser process fully terminated as a separate case. A [provider acceptance](https://www.rfc-editor.org/rfc/rfc8030.html) alone cannot establish receipt, display, sound or a click.

| Platform | Browser and version | Device | Open | Background | Closed | Locked | Generated | Persisted | Outbox | Sent | Accepted | Received | Displayed | Sound | Incident opened | Recovery | Evidence | Result |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Windows 11 | Edge · version pending | Laptop | – | – | – | – | – | – | – | – | – | – | – | – | – | – | – | [PENDING] |
| Windows 11 | Chrome · version pending | Laptop | – | – | – | – | – | – | – | – | – | – | – | – | – | – | – | [PENDING] |
| Windows 11 | Firefox · version pending | Laptop | – | – | – | – | – | – | – | – | – | – | – | – | – | – | – | [PENDING] |
| Linux | Chrome · version pending | Desktop | – | – | – | – | – | – | – | – | – | – | – | – | – | – | – | [PENDING] |
| Linux | Chromium · version pending | Desktop | – | – | – | – | – | – | – | – | – | – | – | – | – | – | – | [PENDING] |
| Linux | Firefox · version pending | Desktop | – | – | – | – | – | – | – | – | – | – | – | – | – | – | – | [PENDING] |
| Android | Chrome · version pending | Phone | – | – | – | – | – | – | – | – | – | – | – | – | – | – | – | [PENDING] |
| Android | Chrome installed PWA · version pending | Phone | – | – | – | – | – | – | – | – | – | – | – | – | – | – | – | [PENDING] |
| iOS | Home Screen PWA · version pending | iPhone | – | – | – | – | – | – | – | – | – | – | – | – | – | – | – | [PENDING] |
| iPadOS | Home Screen PWA · version pending | iPad | – | – | – | – | – | – | – | – | – | – | – | – | – | – | – | [PENDING] |

Verify a real incident and recovery for every approved category. Include denied permission, suspended audio, session expiry, explicit logout, revoked access, duplicate prevention, content on the locked screen and access after a click. Capture timestamps for each stage without endpoints, cookies, host names or private diagnostics.

- Windows Edge and Chrome and Linux Chrome or Chromium require verification of the actual subscription provider, background process policy and OS notification settings. Check each Chromium distribution separately. See the [browser push guidance](https://web.dev/articles/push-notifications-faq).
- Test [Firefox](https://support.mozilla.org/en-US/kb/push-notifications-firefox) while running with closed tabs and after full exit separately. Do not assume immediate delivery after exit.
- Test Android Chrome in a tab and installed. Record battery restrictions, background restrictions, force-stop and notification channel settings.
- [Apple mobile Web Push](https://webkit.org/blog/13878/web-push-for-web-apps-on-ios-and-ipados/) requires a compatible Home Screen installation from iOS or iPadOS 16.4 and user-initiated permission. Record Focus settings.
- All platforms can suppress display or sound through permissions, power management or Do Not Disturb. Foreground Web Audio needs a usable audio context. The OS controls background sound. Neither emulation nor the injected worker test demonstrates physical delivery.

## Activation, authorisation and rollback

**[PENDING]** Each row requires its own approval before application. Skip optional infrastructure changes unless evidence establishes a need. Stop on unexpected access, duplicate sends or loss of existing coverage. Disable sending first and preserve incident history.

| Approval | Purpose and impact | Evidence required | Rollback |
| --- | --- | --- | --- |
| Independent N03-B review followed by N03-C | Connect the collector to the Worker in isolation | Review deadlines, selectors, missing evidence and idempotence | Withdraw the new composition |
| Separate reviews for N03-D, E, F and G in order | Add persistence, restart coordination, maintenance handling and isolated acceptance | Commit and replay checks, cold restart, suspension and recovery, no duplicate Outbox rows | Return to the previous isolated version and preserve test evidence |
| Device authority and protected installation | Approve pairing, restoration, ownership, private reads and durable grants | Denial, expiry, scope isolation, logout and concurrency checks | Unmount routes, revoke grants and disable dispatcher |
| Threshold and catalogue changes | Control alert volume and establish a distinct baseline | Replay actual approved evidence and compare counts | Restore prior policy and scope, retain history |
| External components or Windows Exporter change | Optional GPU trial, possible extra load | Compare pre/post inventory, counters and scrape cost | Restore prior component and arguments |
| Service restarts or controlled interruptions | Apply approved settings or generate a known transition with a possible monitoring gap | Health, continuity, warning and recovery | Restore service and previous settings, confirm successful scrapes |
| Prometheus, Grafana or operational playbooks | Separate approvals for any necessary change affecting scrape or dashboard behaviour | Check mode, syntax, rendered templates, promtool configuration and dashboard parity | Restore approved configuration through existing automation |
| H01/H02, real migrations or grants | Separate approvals for access, storage or role changes with potential locks | Reviewed backup, restore rehearsal, digests, privileges and retained history | Revoke new rights, stop new writers and apply a reviewed forward correction or restore |
| Operational secrets | Provision protected signing, encryption and session material | Check isolation and key continuity without disclosure | Disable new signing, restore approved valid keys or rotate compromised ones |
| Cloudflare or host routing | Only for a separately approved private topology, risk of exposure | Use the project cf CLI, prove public denials and unchanged V2 | Restore previous bindings and route restrictions |
| Real device enrolment | Store a real subscription on a chosen device | Explicit consent, ownership and revocation | Revoke grant, cancel pending work and unsubscribe |
| External sends and physical testing | Deliver one approved incident and recovery per trial | Complete the matrix above and reconcile provider outcomes | Stop dispatcher and revoke test enrolment. Already delivered banners cannot be recalled |
| Staging, commit, push, PR, merge and deployment | Separate approvals for each source or publication step | Review full diff, ignored files, secrets, CI, browser build and release smoke checks | Unstage only selected files before commit, close unmerged PRs or use a reviewed revert and previous artefact after publication |

## Consolidation on 31 December

**[VALIDATED]** The 205 PWA tests cover all 13 original service rows, version 1 compatibility, version 2 icons and messages, the isolated Loki preview and notification controls. The browser check on Linux used Chromium 159.0.8154.6 with synthetic V2 responses and intercepted system displays. Modern at 1440 × 900, Classic at 1366 × 768 and Focus at 390 × 844 each showed an Ubuntu exporter failure and recovery, requested the Ubuntu icon and Pulse badge and scheduled the expected audio patterns. Repeated failure remained silent. The isolated database suite verified the resource-specific presentation code, private clicks and revocation. Physical banners and sound remain **[PENDING]**.

The single working directory is `IT-Notifier`. The retained local Git references preserve earlier branches and unfinished work, including older experimental changes. The tracked source excludes lab credentials, inventory, state, cached dependencies and legacy working copies. Use `git diff --name-status 59832ca9605ba9c9ac60bf183e09c9c92e676351...HEAD` on the integration branch for the exact change list. Publishing a branch leaves the Pages release unchanged.
