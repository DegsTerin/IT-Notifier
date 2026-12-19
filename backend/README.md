# IT-Notifier backend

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
injection. It starts no listener or application process and needs no database.
It cannot establish functional acceptance against PostgreSQL.

## Runtime processes

After building and obtaining operational authorisation, use `npm run start:api`
and `npm run start:worker` independently. Each process validates its own
configuration and owns a separate PostgreSQL pool. Invalid configuration
causes a failed start. A valid configuration permits the API to start even
when the database is unreachable.

| GET route | Success | Failure |
| --- | --- | --- |
| `/health/live` | 200 `{"status":"live"}` without a database check | No dependency check |
| `/health/ready` | 200 `{"status":"ready"}` after a successful `SELECT 1` | 503 `{"status":"not-ready"}` for a negative or failed probe |

Responses use `Cache-Control: no-store`. The API listens on IPv4 loopback
only. The Worker checks PostgreSQL once on startup and exits with an error
on failure. After success it stays idle without polling or opening an HTTP
listener. Both processes handle SIGINT and SIGTERM, stop accepting work
and drain resources once. A failed or overdue shutdown forces termination
with a non-zero exit code. JSON logs contain timestamp, component, level and
event only. Request logging is disabled.

### Effective database policy

The runtime applies stricter checks after the existing syntax loaders.
Supply a URL with explicit user, password, host, port, database and exactly
one query parameter, `sslmode=verify-full`. Percent-encode reserved characters
in credentials. The only exception is `sslmode=disable` with
`RUNTIME_PROFILE=isolated-test` on loopback (`127.0.0.1` or `[::1]`).
Never target the protected `it_notifier` database. The adapter rejects
that name after decoding. Operators must also isolate the destination and
exclude aliases, proxies and credentials that could reach protected data.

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

Physical schema, migrations, business jobs, monitoring adapters, public
exposure, deployment and PWA integration remain outside this batch.
