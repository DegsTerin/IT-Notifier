# IT-Notifier backend

This private npm workspace contains the Phase 2 foundation (B2-IMP-01)
and a consumer that checks the compiled contracts (B2-IMP-02).
Its only package is `@it-notifier/contracts`. It exports the frozen
`healthRoutes` collection (`live` = `/health/live`, `ready` = `/health/ready`)
and the literal types `HealthRouteName` and `HealthRoute`. No server runs here.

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
2. `npm run test:unit` runs Vitest against the source exports. These tests
   can run before the package is built.
3. `npm run test:contracts` runs `npm run build`, checks the TypeScript
   consumer without emitting files, then runs the ESM consumer in Node.js.

Both consumers in `test/contracts-consumer/` import `@it-notifier/contracts`
by name. TypeScript checks the public declarations, including invalid names,
invalid paths and attempts to write to a readonly property. Node.js checks
that the package resolves to the compiled entry point and that the route
values remain frozen.

You can run `npm run test:contracts` on its own. The build follows the project
references in `tsconfig.json` and writes ESM files, declarations and incremental
build information to `packages/contracts/dist/`. To compile only the contracts
package, run `./node_modules/.bin/tsc -b packages/contracts`.

## Deferred work

The domain, application and infrastructure packages, API and Worker are
planned. HTTP handlers, health responses and status codes, database access,
migrations, monitoring, deployment and PWA integration are outside this
increment. Building and testing contracts requires no running services.
