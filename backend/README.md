# IT-Notifier backend

This private npm workspace contains the first Phase 2 increment, B2-IMP-01.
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
npm run typecheck
npm run build
npm run test:unit
```

The type check covers source, tests and the Vitest configuration without
emitting files. The build follows the project references in `tsconfig.json`
and emits ESM and declarations to `packages/contracts/dist/`. To compile
only the contracts package, run `./node_modules/.bin/tsc -b packages/contracts`.
Vitest runs the unit tests against the public source exports. Run the type
check as well to verify the literal types.

## Deferred work

The domain, application and infrastructure packages, API and Worker are
planned. HTTP handlers, health responses and status codes, database access,
migrations, monitoring, deployment and PWA integration are outside this
increment. Building and testing contracts requires no running services.
