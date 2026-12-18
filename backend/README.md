# IT-Notifier backend

This private Phase 2 npm workspace contains two independent packages.
Neither imports the other. No server runs here.

- `@it-notifier/contracts` (B2-IMP-01) exports the frozen `healthRoutes`
  collection (`live` = `/health/live`, `ready` = `/health/ready`) and the
  literal types `HealthRouteName` and `HealthRoute`. B2-IMP-02 added checks
  for consumers of the compiled package.
- `@it-notifier/domain` (B2-IMP-03) exports the frozen `targetStatuses`
  collection and the `TargetStatus` type derived from it. The four values
  describe a monitored target. Their order carries no priority or severity.

| Target status | Meaning |
| --- | --- |
| `UP` | The target is healthy. |
| `DEGRADED` | The target is available with a degraded condition. |
| `DOWN` | The target is confirmed unavailable. |
| `UNKNOWN` | There is insufficient fresh evidence to assess the target. |

The domain package defines the vocabulary only. It does not evaluate
observations, decide transitions or recovery, or aggregate statuses.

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
2. `npm run test:unit` runs Vitest against both packages' source exports.
   These tests can run before either package is built.
3. `npm run test:contracts` builds both packages, then checks the TypeScript
   and ESM consumers in `test/contracts-consumer/`.
4. `npm run test:domain:compiled` reuses that build to check the TypeScript
   and ESM consumers in `test/domain-consumer/`.

Each consumer imports its package by name. TypeScript checks the public
declarations, including rejection of invalid literals and readonly writes.
Node.js checks the compiled entry point, exported values and immutability.

Before running `npm run test:domain:compiled` separately, run `npm run build`.
The build follows the project references in `tsconfig.json` and writes ESM
files, declarations and incremental build information to
`packages/contracts/dist/` and `packages/domain/dist/`.

## Deferred work

The application and infrastructure packages, API and Worker are
planned. HTTP handlers, health responses and status codes, database access,
migrations, monitoring, deployment and PWA integration are outside this
increment. Building and testing the packages requires no running services.
