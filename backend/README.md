# IT-Notifier backend

This private Phase 2 npm workspace contains four independent packages.
No server runs here.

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
  `WorkerConfig`.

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
probe keeps its check pending. Future adapters must bound their own work.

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
neither database availability nor application readiness. The workspace
tests use synthetic inputs and require no environment configuration.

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

```bash
npm ci
npm ls --workspaces --depth=0
npm run validate
```

## Workspace validation

`npm run validate` runs the following steps in order and stops at the first failure.

1. `npm run typecheck` checks the source, unit tests and Vitest configuration
   without emitting files. This step checks the literal types in the unit tests.
2. `npm run test:unit` runs Vitest against all four packages' source exports.
   These tests can run before the packages are built.
3. `npm run test:contracts` builds all four packages, then checks the TypeScript
   and ESM consumers in `test/contracts-consumer/`.
4. `npm run test:domain:compiled` reuses that build to check the TypeScript
   and ESM consumers in `test/domain-consumer/`.
5. `npm run test:application:compiled` reuses the same build to check the
   TypeScript and ESM consumers in `test/application-consumer/`.
6. `npm run test:infrastructure:compiled` reuses the same build to check the
   TypeScript and ESM consumers in `test/infrastructure-consumer/`.

Each consumer imports its package by name. TypeScript checks the public
declarations, including rejection of invalid literals, readonly writes
and invalid probe signatures. Node.js checks the compiled entry points,
frozen collections, readiness outcomes and runtime configuration.

Run `npm run build` before running any `:compiled` script separately.
The build follows the project references in `tsconfig.json` and writes ESM
files, declarations and incremental build information to
`packages/contracts/dist/`, `packages/domain/dist/`, `packages/application/dist/`
and `packages/infrastructure/dist/`.

## Deferred work

The API and Worker are planned. HTTP handlers, health responses and status
codes, database access, migrations, monitoring, deployment and PWA integration
are outside this increment. Building and testing the packages requires no
running services.
