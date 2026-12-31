# MVP-01 and MVP-02 security and activation prerequisites

**Active in the lab.** The installed API requires dedicated OAuth configuration and rejects sign-in if it is missing. Secrets, provider registration, release installation and database access each require separate approval. No private configuration belongs in Git or a Vite variable.

## Monitoring boundary

Only the Node.js Worker can read the private gateway label. Fixed loopback checks use HTTP without redirects or credentials. PromQL selectors are defined in the reviewed release. Never accept arbitrary queries or addresses from the database or browser. The API and edge expose scoped identifiers and sanitised codes only. Changing a selector or coverage method requires review and a newly verified release. Existing grants cannot authorise changed artefacts automatically.

## Release identity (H01)

Use the locked workspace and the approved Node executable. For a pre-commit lab build, identify the exact inputs by SHA-256 of the sorted compact source manifest in `source.json`. Never label a dirty build with the base commit. Include the two public PEM files below `tls/` in each manifest. Stage only the release artefacts and their runtime dependencies under `/opt/it-notifier/releases/<revision>/backend`. Include both compiled entry points and the lockfile. Keep mutable data and secrets outside that tree. Use separate unprivileged service accounts. All ancestors, directories and regular artefacts must be root-owned, without group or other writes. Regular files must have a single link. npm symlinks must resolve inside the tree.

The standalone built-in-only verifier is compiled from [artifact.ts](../backend/packages/infrastructure/src/artifact.ts). An administrator must install an independently reviewed, root-controlled copy outside the candidate release. A candidate must never supply its own trust anchor. In a clean build directory its `candidate <revision>` mode emits a deterministic JSON inventory of SHA-256 file hashes, internal link targets, revision and Node binary hash. No command writes an approval. Verify provenance independently before accepting any inventory.

For each purpose, approve the compact manifest separately as `/etc/it-notifier/<purpose>.manifest.json`. Its digest is SHA-256 over the compact UTF-8 JSON without the final line break, in lower-case hex. Use the same protected Node binary in preflight and execution. The service manager must clear loader overrides and run the external verifier with `preflight api` or `preflight worker` as the intended service user before any candidate JavaScript executes. Stop on any error. No systemd changes are applied by this repository.

Launch the exact absolute compiled entry point directly with Node, without additional arguments. Each persistent entry point independently verifies the release and `DB_RUNTIME_REVISION`. Data pools also require a matching manifest digest in their H02 grant. Release contents must remain immutable for the process lifetime. Build provenance, root and the external verifier are trusted. Privileged tampering and coordinated rollback of all local state remain outside this protection.

## Local database decisions (H02)

Follow the [backend authorisation protocol](../backend/README.md) and [migration gates](../backend/migrations/README.md). Keep the dedicated role, launcher, environment, reader group, credentials and pool separate for each process.

| Purpose | Role | Permitted new operation |
|---|---|---|
| api | `it_notifier_api` | `snapshot-read` |
| worker | `it_notifier_worker` | `monitoring-write` |

The new grants include the exact `namespace` and `manifestSha256` in addition to the existing approval fields. Both capabilities include a readiness probe. Legacy `readiness` grants cannot read a snapshot or write observations. No automatic upgrade, fallback identity or arbitrary SQL interface is exposed. An administrative revocation advances the common state. A changed approval requires a fresh process. An in-flight write may already have committed when approval expires. Reconcile the stored timestamps before intervention.

Before any live access, independently confirm the real endpoint, role identity, absence of extra privileges, effective hostssl rule and SCRAM-SHA-256 exchange for **each** role. Require `verify-full`, approved DNS SAN, validity, trust chain and independently approved SHA-256 certificate fingerprint. A successful readiness response cannot prove these properties.

## GitHub identity and browser session

Use a dedicated OAuth application with [device authorisation](https://docs.github.com/en/apps/oauth-apps/building-oauth-apps/authorizing-oauth-apps) enabled. No repository or offline scopes are requested. Configure `GITHUB_OAUTH_CLIENT_ID` and the owner's verified, immutable numeric `GITHUB_ALLOWED_USER_ID` only in Fastify's private environment. The API refuses login if either is missing or invalid.

The provider device code never leaves Fastify. A device-flow client shows the verification code and a link to the official GitHub device page. An independent random transaction handle permits polling only. The provider sets the minimum polling interval. Slow-down increases it by at least five seconds. Codes expire within 900 seconds. A single API process permits five starts and 60 poll calls per rolling minute, with a bounded pending map. These are shared limits. Review denial-of-service exposure before wider use.

Fastify checks the authenticated user ID and discards the provider token. If `GITHUB_OAUTH_CLIENT_SECRET` is configured only on the server, Fastify also attempts [individual token revocation](https://docs.github.com/en/rest/apps/oauth-applications#delete-an-app-token), including for a rejected identity. A failed configured revocation blocks session issuance. Without that secret there is no provider-side revocation guarantee.

The current dashboard reads a public projection without login. Treat the four environment labels, service names, states and timestamps as public information. Do not include private addresses or diagnostics. The separate device flow issues an opaque bearer session. It expires absolutely after 30 minutes. Logout invalidates it at the API. If logout cannot reach the API, the server session remains valid until expiry or process restart. All sessions and outstanding device transactions are in process memory. Use one API instance. No cookies, browser persistence, URL tokens or authenticated response caching are used.

The [device flow](../backend/apps/api/src/device-flow.ts) generates independent random handles for polling and logout. `Bearer` describes how the client presents a handle. Fastify looks it up in the corresponding in-memory collection. These handles carry no JWT claims.

Keep [VAPID](NOTIFICATIONS.md#vapid-and-message-encryption) credentials confined to their delivery role. A push subscription, permission to display notifications or a VAPID signature confers no right to read private history or manage a device. Any future API signing keys must be independent of the VAPID key pair and subscription storage keys.

Cloudflare is the only public CORS writer. The Pages origin is shared with other projects on that host. CORS does not establish identity. Restrict scripts and protect the origin from untrusted content. Do not log request headers, authentication bodies, device codes, private responses or credentials. See [the edge policy](CLOUDFLARE-TUNNEL.md) and [the REST contract](../web/ITNotifier.Web/docs/MONITORING_CONTRACT.md).
