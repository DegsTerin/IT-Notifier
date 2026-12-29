# IT-Notifier backend

## MVP-02 local extension

The scheduled Worker combines shared Prometheus targets, metric ranges and independent API health checks. See [the registry and private Worker gateway setting](../docs/BACKEND.md#local-mvp-02). Fastify serves the public read-only four-environment snapshot. No database changes or activation are part of local validation.

- Review [the V2 contract](../web/ITNotifier.Web/docs/MONITORING_CONTRACT.md), [migration prerequisites](migrations/README.md), [H01, H02 and OAuth](../docs/MVP-01-SECURITY.md) and [operational gates](../docs/OPERATIONS.md).
- Private settings `GITHUB_OAUTH_CLIENT_ID`, `GITHUB_ALLOWED_USER_ID` and optional `GITHUB_OAUTH_CLIENT_SECRET` belong to Fastify only. Missing required settings prevent authentication.
- A data grant uses `snapshot-read` for the API or `monitoring-write` for the Worker, plus the exact approved `namespace` and `manifestSha256`. Older single-certificate approvals fail closed. Fresh approvals require separate CA and leaf pins even for readiness. Each role receives only its own capability. No default namespace exists.
- With monitoring authority, the Worker schedules a cycle immediately after a successful initial probe. Polls never overlap. A failed write emits a sanitised event and the next scheduled cycle can recover. No uncommitted value is advertised. Without monitoring authority the original idle behaviour is preserved.
- Run `npm run validate` in this directory. From the repository root, run `node --test ops/cloudflare/private-bridge.test.mjs ops/cloudflare/worker/index.test.js` after compilation. Run `npm test` separately in `web/ITNotifier.Web`. These checks use synthetic dependencies and Fastify injection. Keep the disposable integration harness disabled.

## Phase 2 foundation

This private Phase 2 npm workspace contains four packages and two applications.

- `@it-notifier/contracts` (B2-IMP-01) exports the frozen `healthRoutes`
  collection (`live` = `/health/live`, `ready` = `/health/ready`) and the
  literal types `HealthRouteName` and `HealthRoute`. B2-IMP-02 added checks
  for consumers of the compiled package.
- `@it-notifier/domain` (B2-IMP-03) exports the frozen `targetStatuses`
  collection and the `TargetStatus` type derived from it. The four values
  describe a monitored target. Their order carries no priority or severity.
- `@it-notifier/application` (B2-IMP-04) exports `checkReadiness` and the
  types `ReadinessProbe` and `ReadinessResult`.
- `@it-notifier/infrastructure` (B2-IMP-05) exports `loadApiConfig`,
  `loadWorkerConfig` and the types `RuntimeEnvironment`, `ApiConfig` and
  `WorkerConfig`. The `@it-notifier/infrastructure/runtime` subpath supplies
  connection policy, pool management and process lifecycle support.
- `@it-notifier/api` serves the health routes using Fastify and the public
  `LivenessResponse` and `ReadinessResponse` contracts.
- `@it-notifier/worker` runs independently of the API.

| Target status | Meaning |
| --- | --- |
| `UP` | The target is healthy. |
| `DEGRADED` | The target is available with a degraded condition. |
| `DOWN` | The target is confirmed unavailable. |
| `UNKNOWN` | There is insufficient fresh evidence to assess the target. |

The domain package defines the vocabulary only. It does not evaluate
observations, decide transitions or recovery, or aggregate statuses.

## Application readiness

`checkReadiness` calls an injected `() => Promise<boolean>` probe once per
check. It returns `ready` for `true` and `not-ready` for `false`. A synchronous
throw, a rejection or a non-boolean result produces `probe-error` without
exposing error details. These results describe application readiness and
are independent of monitored target statuses and HTTP routes.

Checks share no state. There is no caching, retry or timeout. A pending
probe keeps its check pending. The PostgreSQL adapter bounds its own work.

## Runtime configuration

Both loaders take an explicit map of environment variables and return a
new frozen object. They never read `process.env` or load files themselves.

| Loader | Required variables | Returned properties |
| --- | --- | --- |
| `loadApiConfig` | `DATABASE_URL`, `API_PORT` | `databaseUrl`, `host` fixed at `127.0.0.1`, numeric `port` |
| `loadWorkerConfig` | `DATABASE_URL` | `databaseUrl` only |

Both loaders check `DATABASE_URL` first. Supply a `postgres://` or
`postgresql://` URL with a host, a single database name and an optional
port from 1 to 65535. Outer whitespace, control characters and fragments
are invalid. The original URL is preserved, including any query string.
`TEST_DATABASE_URL` is never a fallback.

The API requires decimal digits representing a port from 1 to 65535,
with no default. The Worker ignores `API_PORT`. Missing or invalid settings
throw an error identifying only the variable and the failure category.
Never log the returned configuration or the environment. The database
URL may contain credentials.

Validation checks syntax only. It opens no connection and establishes
neither database availability nor application readiness.

## Local development

Run these commands from `backend/` in Linux Bash with NVM installed.
Use Node.js 26.15.1 and its bundled npm 11.21.3. Both executables must resolve
inside the selected Linux NVM installation.

```bash
source "$HOME/.nvm/nvm.sh" --no-use
nvm use
command -v node
command -v npm
node --version
npm --version
```

If the pinned runtime is missing, use `nvm install 26.15.1` before `nvm use`.
Keep the frontend installation separate. Use the single lockfile in this directory.

For an authorised **clean installation** in a disposable or fresh workspace,
`npm ci` replaces any existing `node_modules` and requires a matching lockfile.
Disable installation scripts. Stop if a package requires a lifecycle script
and obtain separate approval before running it.

```bash
npm ci --ignore-scripts --no-audit --no-fund --registry=https://registry.npmjs.org/
npm ls --workspaces --depth=0
npm run validate
```

For **controlled dependency changes** in an existing workspace, use the
procedure followed for this batch. Agree exact versions and destinations,
review registry metadata, then simulate the root install with `--dry-run --json`.
Generate only the lockfile with `--package-lock-only`. Compare all pre-existing
entries, new transitive dependencies, integrity hashes, origins and workspace
links. Stop on any unapproved change. Repeat the simulation and apply the
reviewed install only when authorised. Use these options throughout:

```bash
npm install --ignore-scripts --no-audit --no-fund --engine-strict --registry=https://registry.npmjs.org/ --dry-run --json
```

For lockfile generation replace `--dry-run --json` with `--package-lock-only`.
For the approved installation omit `--dry-run --json` and retain all other
options. Prefer `--offline` when cached packages suffice. Downloads require
explicit permission. Verify the installed tree with `npm ls --all` and check
the reviewed lockfile again. Keep installation hooks disabled at every stage.

## Workspace validation

Run `npm run validate` with a clean environment free of PG-prefixed keys.
It builds the six projects in reference order, checks the source, tests and
Vitest configuration, then runs the unit tests and five compiled consumer
checks (contracts, domain, application, infrastructure and runtime).
Build first when running individual tests or `:compiled` scripts. Each
workspace writes JavaScript, declarations and build metadata to its own
`dist/`. The public consumers resolve package exports by name.

This validation uses synthetic configuration, injected probes and Fastify
injection. The authorisation tests also use disposable local directories,
hard links, directory synchronisation and /usr/bin/flock on Linux. They need
no elevated privileges. Validation starts no listener or application process
and needs no database.
It cannot establish functional acceptance against PostgreSQL.

## Runtime processes

Operational entry points require independent approval. For persistent use follow the external verifier and direct executable requirements above. Each process validates its own
configuration and owns a separate PostgreSQL pool. Invalid configuration
causes a failed start. A valid configuration permits the API to start even
when the database is unreachable.

| GET route | Success | Failure |
| --- | --- | --- |
| `/health/live` | 200 `{"status":"live"}` without a database check | No dependency check |
| `/health/ready` | 200 `{"status":"ready"}` after a successful `SELECT 1` | 503 `{"status":"not-ready"}` for a negative or failed probe |

Responses use `Cache-Control: no-store`. The API listens on IPv4 loopback
only. The Worker checks PostgreSQL once on startup and exits with an error
on failure. With readiness-only permissions it stays idle. A monitoring grant starts polling without an HTTP listener. Both processes handle SIGINT and SIGTERM, stop accepting work
and drain resources once. A failed or overdue shutdown forces termination
with a non-zero exit code. JSON logs contain timestamp, component, level and
event only. Request logging is disabled.

### Effective database policy

Select `RUNTIME_PROFILE` explicitly. Missing and unknown profiles fail closed.
The syntax loaders above do not grant access. The adapter requires a
`postgres://` or `postgresql://` URL with explicit credentials, a canonical
loopback address and decimal port, a single literal database segment and
exactly one `sslmode` parameter. Percent-encode reserved credential characters.
A rejected target is never retried with a different identity, database or TLS mode.

**Persistent pilot.** Only `persistent-local` can use `127.0.0.1:5432/it_notifier`.
The API entry point binds `createDatabaseFor('api')` to `it_notifier_api`.
The Worker binds `createDatabaseFor('worker')` to `it_notifier_worker`.
Use separate credentials, process environments and pools. The four-argument
`createDatabase` has no persistent authority. A profile or URL alone cannot
authorise an operation. Keep the runtime account unprivileged.

Provide these local settings separately from the URL. Keep actual deployment
values, grants and certificates out of the repository.

| Setting | Required value for the pilot |
| --- | --- |
| `DB_API_AUTHORIZATION_FILE` | API only. Explicit path `/etc/it-notifier/api.json`. |
| `DB_WORKER_AUTHORIZATION_FILE` | Worker only. Explicit path `/etc/it-notifier/worker.json`. |
| `DB_TLS_SERVERNAME` | Approved DNS SAN, independent of the TCP address. |
| `DB_TLS_CERT_SHA256` | Independently approved uppercase colon-separated SHA-256 fingerprint of the DER certificate. |
| `DB_TLS_CA_FILE`, `DB_TLS_CA_SHA256` | Canonical public root CA PEM and independent uppercase colon-separated DER fingerprint. |
| `DB_TLS_CERT_FILE` | Absolute canonical path to a regular public PEM file containing exactly one certificate. |
| `DB_RUNTIME_REVISION` | Lowercase 40-digit Git revision or 64-digit SHA-256 of the source inventory supplied by the trusted launcher. |

Each entry point requires its own path setting. The two paths are allowlisted
by purpose. An omitted setting, an alias or the other process's path cannot
select a file. A profile alone never supplies approval. Keep both authorisation
settings out of disposable test environments.

The maintainer must separately approve each process and its release. The
launcher must verify the deployed revision. The runtime compares the declared
revision with the approval and cannot attest the running code. It reads
`/etc/it-notifier/api.json` or `/etc/it-notifier/worker.json` according to the
bound purpose. The directory and file must be root-owned and must not allow
group or other writes. Neither may be a symlink. Keep these local files on a
trusted filesystem. The runtime never creates them or changes permissions.

Each grant is one JSON object with exactly these fields (no credentials).

| Fields | Required contents |
| --- | --- |
| `approvalId`, `generation` | Fresh UUID v4 and increasing positive safe integer for this purpose, supplied by the administrator tool. |
| `approvedBy`, `operation`, `profile` | Non-empty maintainer identifier, `readiness`, `persistent-local`. |
| `purpose`, `user` | `api` or `worker` and its corresponding PostgreSQL role. |
| `host`, `port`, `database` | `127.0.0.1`, numeric `5432`, `it_notifier`. |
| `servername`, `fingerprint`, `file`, `revision` | Approved DNS name, leaf pin, leaf file and release revision. |
| `caFile`, `caFingerprint` | Separate approved root CA path and pin. |
| `validFrom`, `validUntil` | UTC timestamps in `YYYY-MM-DDTHH:mm:ss.sssZ` format, inclusive start and exclusive end. |

Use compact UTF-8 JSON as emitted by `JSON.stringify` without indentation.
Surrounding whitespace is allowed. Duplicate keys and extra fields are
invalid. Use a maintainer ID of 1 to 64 ASCII letters, digits, dots, hyphens
or underscores, starting with a letter or digit. Never store connection URLs,
passwords or private keys in a grant. The administrator controls approver
identity through file ownership. The ID is an audit label, not a signature.

Synthetic field examples for an offline review include `approvedBy=reviewer-1`,
`servername=db.invalid`, `file=/synthetic/db.pem` and
`validFrom=2030-01-01T00:00:00.000Z`, `validUntil=2030-01-01T01:00:00.000Z`.
These examples do not constitute a grant. The approved fingerprint and
revision must come from independent local review.

The grant, state and public PEM are each limited to 16 KiB. The process checks the
grant before opening the pool, on physical connection and around each checkout
and probe. A missing, expired or changed grant blocks new work. A late client
is discarded and an invalidated result cannot report readiness. This does not
retract a query already sent. Only a new policy instance can adopt a new
approval. Restart the affected process under separate authorisation after
reviewing the deployment. Retain each human decision and result separately.

#### Persistent authorisation and recovery

The runtime has read-only access. It never issues, repairs or revokes a grant
on disk. A successful administrative revocation persists across policy
recreation and process restarts. Expiry ends the validity window according
to the local clock. A failed check, including temporary file unavailability,
permanently blocks the observing pool. Only an administrative decision records
a revocation for all processes. Checks run at use time. There is no watcher,
forced termination of idle sessions or immediate cancellation of in-flight work.

The common directory is `/var/lib/it-notifier/authorization`. Provisioning it
and operating the administrator tool require separate explicit permission.
Neither action authorises a PostgreSQL connection, a probe or process startup.

| Local resource | Required setup |
| --- | --- |
| Common directory, its `bindings/` subdirectory and `/etc/it-notifier` | Root-owned local directories on the same Linux mount, mode `0750`, with traversal for a dedicated shared reader group. All ancestors must be root-owned directories without group or other writes. No symlinks. |
| `state.json` | Root-owned, mode `0640`, group inherited from the common directory. Give the shared group only to authorised runtime accounts. |
| `administration.lock` | Stable, root-only file, mode `0600`. Never replace it while administrators may be active. |
| `bindings/api.json` and `bindings/worker.json` | Each is a hard link to its corresponding grant in `/etc/it-notifier`. Use mode `0640` and a separate purpose-specific reader group for each pair. Neither runtime may write these files or directories. |

The version 1 state contains `schemaVersion`, a positive `stateVersion`,
`purposes` with exactly `api` and `worker`, and a SHA-256 `checksum` of the
compact JSON preceding the checksum field (the complete object without that
field). This detects accidental corruption. Protection against unauthorised
writers depends on OS permissions. Each purpose has a `generation`, `status`,
`approvalId` and `grantSha256`. A revoked decision has two null identity fields.
An approved decision must match the grant ID, generation and SHA-256 of the
exact file bytes. Legacy grants are rejected and require fresh approval.

Each check reads the common state before and after the grant and checks
the decision for the requested purpose. A change to the other purpose alone
does not revoke a healthy pool. Checks include the two open files' device,
inode, link count and stable metadata. Removing a grant and copying back
identical bytes breaks the physical link. An in-place edit changes both names
and fails the approved digest check. Never edit a grant directly or restore
links to re-enable access. An administrator who puts the original inode back
without recording a revocation can undo a temporary absence for a new reader.

Restoring the configuration directory alone cannot reverse a recorded
revocation. Rolling back all local state together, including both links,
can reproduce a previously valid decision. There is no independent monotonic
anchor. A privileged operator can bypass local controls. After a suspected
rollback keep processes stopped, reconcile with the independent decision
record, revoke both purposes and require new approvals before reuse.
The checks use synchronous local I/O and can delay readiness. They narrow
the race between validation and use without making a database operation
atomic with a filesystem update. They do not attest the running artefacts.

#### Offline administrator contract

The separate compiled entry point is
`packages/infrastructure/dist/authorization-admin.js`. Use only a trusted,
reviewed, root-controlled installation with a clean environment. Never run a
user-writable build as root. The tool takes no arguments and reads one compact
JSON object from standard input. It requires Linux `/usr/bin/flock`, hard links,
atomic rename and file and directory synchronisation. It accepts no path
override for the authority and never starts the runtime or opens PostgreSQL.

| Action | Required input fields in addition to `action` | Effect |
| --- | --- | --- |
| `initialise` | None | Only for an empty installation with pre-provisioned directories. Both purposes start revoked at version 1. |
| `revoke` | `expectedVersion`, `purpose` | Select `api`, `worker` or `both`. Advance the selected generations and publish one state replacement before removing bindings. |
| `approve` | `expectedVersion`, `purpose`, `groupId`, `grant` | One explicit decision for `api` or `worker`. Provide the reviewed grant fields above, excluding the tool-generated ID and generation, and the numeric GID of its dedicated group. |
| `recover` | `versionFloor` | Only for missing or unreadable state. Use a separately verified upper bound on all previous versions and generations. Both purposes are revoked above that bound. |

Writers take an exclusive non-blocking lock. Review the current state version
before a decision. A stale request or competing writer fails. Approval first
publishes a denial, then prepares and verifies a fresh grant and binding, then
publishes the approval. Each publication advances the common version and the
affected generation. The tool synchronises temporary files before rename and
directories afterwards. A successful result reports the action, new version
and both statuses. Preserve it with the approver, purpose, time and reviewed
release in the independent administrative record. Never include secrets.

Missing, malformed, unsafe, inconsistent or inaccessible state denies use.
A failed write before publication can leave the previous decision in force.
A failure after rename can leave a visible but unconfirmed decision. On any
failure keep affected processes stopped, verify the protected state and
bindings and record the outcome. Never assume revocation succeeded on error.
When state is readable, repeat the reviewed revocation against its current
version. When state is lost, require explicit recovery and new approvals.
If the version bound is unknown, keep access disabled pending reconciliation.
Never recreate approval from the old JSON, a temporary file or a backup.

#### Transport and test profiles

Use only `sslmode=verify-full` for the pilot. The adapter checks validity,
server purpose, DNS and IP SANs, separate root and leaf fingerprints and the
leaf signature. Only the CA is supplied as the trust anchor. The TLS callback
requires native identity checks for both DNS and IP and pins the peer. TLS 1.2
is the minimum. The persistent pg client enables SCRAM channel binding. It never changes global trust. Obtain separate
approval for certificate rotation and recheck the certificate actually served
before using credentials. Never derive the approved fingerprint from a new
certificate automatically.

Require SCRAM-SHA-256 on the server. Operational acceptance must independently
confirm TLS, destination and the actual authentication method for **each**
role. The driver is not restricted to SCRAM by a client option. Readiness
alone cannot establish these facts. Only login and database connectivity
are needed for the probe. Review inherited privileges and PUBLIC grants.
Do not grant table access, ownership, schema changes or administrative rights.

**Disposable tests.** Only `isolated-test` admits literal loopback
(`127.0.0.1` or `[::1]`) and names matching
`^it_notifier_test_[a-z0-9_]{1,40}$`. Persistent roles are forbidden.
This profile accepts `verify-full` or `disable`. Only the latter is used by
the separate IPv4 harness below. That harness checks the explicit opt-in
before launching children. It does not forward the opt-in flag. Children
check profile and target but cannot prove who launched them. A matching
name cannot establish physical isolation. Never run the harness against
the persistent cluster or use a proxy to a protected destination.

Any environment key starting with `PG` (case-insensitive, even if empty)
blocks pool creation. The adapter checks both the supplied map and the real
process environment and repeats the check before acquisition. It passes
explicit fields to the driver. Keep the environment fixed for the process
lifetime. Neither process reads `TEST_DATABASE_URL` as its connection URL.

All limits are mandatory positive decimal integers up to 2147483647.
Durations are in milliseconds. There are no operational defaults.

| Variable | Effect |
| --- | --- |
| `DB_POOL_MAX` | Maximum clients **per process**. Budget the sum of all API and Worker instances plus capacity for other users. |
| `DB_CONNECT_TIMEOUT_MS` | Deadline for acquisition including queue time and connection establishment. Discard late clients. |
| `DB_STATEMENT_TIMEOUT_MS` | PostgreSQL statement timeout. Must be shorter than the client deadline. |
| `DB_QUERY_TIMEOUT_MS` | Client wait after acquisition. Destroy a timed-out client even when the server outcome is unknown. |
| `DB_IDLE_TIMEOUT_MS` | Eviction interval for idle connections in each pool. |
| `SHUTDOWN_TIMEOUT_MS` | Overall drain deadline, independent of query and acquisition deadlines. |

Only a successful probe returns a reusable client. A query error, invalid
result or forced stop discards the client. Dropping a connection does not
prove immediate server-side cancellation. The server deadline bounds work
independently. No probe is retried.

## Separate functional acceptance

`npm run test:integration` requires separate permission to start processes,
open loopback sockets and query a newly provisioned disposable PostgreSQL
cluster. Never point it at an existing installation. Build first. Confirm
isolation, restrict access to the test database and reserve a free API port.
The harness requires all of the following.

- `RUN_ISOLATED_INTEGRATION=yes` and `RUNTIME_PROFILE=isolated-test`.
- Explicit `DATABASE_URL` for the child processes and `TEST_DATABASE_URL`
  for direct test clients. Both must target the same disposable IPv4
  loopback port and database, with `sslmode=disable` and a database name
  matching `^it_notifier_test_[a-z0-9_]{1,40}$`.
- An explicit `API_PORT` distinct from the database port. The cluster must
  accommodate both pools and the test observer. No application schema or
  elevated database privileges are required.

The suite uses separate synthetic limits for the API and Worker and checks
both process lifecycles. The local composition tests verify that each process
passes its own capacity to the database factory. The integration harness
saturates two direct pools in a single process and checks distinct session
IDs against the sum of their limits. The observer needs separate capacity.
This does not measure simultaneous peak usage in the two application
processes. The Worker remains idle after its initial check.

The isolated suite simulates database unavailability with a test-owned
listener. Its stalled-response fixture uses a disposable TCP relay built
with `node:net`, bound to IPv4 loopback on an ephemeral port. After
establishing a database session, the relay pauses forwarding from the
server to the client. The harness checks client disposal, socket closure
and session removal through an independent PostgreSQL observer. Bytes
submitted to the relay do not establish that PostgreSQL processed the
query. Functional acceptance requires a separately authorised run against
a disposable PostgreSQL cluster. The harness does not provision or remove
a cluster.

## Deferred work

The disposable harness covers the Phase 2 foundation only. The local MVP adds the monitoring implementation described above. See [lab activation](../docs/OPERATIONS.md#lab-activation-record) for the deployed state.
