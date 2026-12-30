# N02 transactional incident persistence

**[VALIDATED]** Local corrective implementation based on N01 at `29c0c4c2f26d82cfe2bf6c48e7b70fa5ba5ed391`. Migrations 007–009 were applied only in an isolated PostgreSQL 18.7 fixture. Collection used synthetic inputs. The [010 storage checks](NOTIFICATIONS.md#validation-boundary) used the same fixture without starting delivery. Operational activation remains pending.

**[CAUTION]** The supplied revision 3 requirements and the clarification on sequence reservation govern this work. Full original examples were unavailable. The byte vectors, exact rejection causes, intermediate routes to readiness, time units and limits, administrative bootstrap and approval artefact binding require comparison with the original before activation. Do not infer full compliance from local tests.

**[CREATED]** [N03-A](N03-RELIABLE-INCIDENT-COLLECTION.md) describes operation evidence under a source request. These data contracts confer no authority. Neither the new catalogue nor a coverage decision can be submitted to the N02 writer. Its two inventory pins, canonical content, receipts and six event types remain unchanged.

## N02-C1 · Inventory, evidence and decisions

The [monitoring contract](../backend/packages/contracts/src/monitoring.ts) defines four hosts, thirteen catalogue items and the three required sources `prometheus`, `prometheus-health` and `grafana-health`. All are `checks`, including before the first successful baseline. Three indirect checks remain inconclusive. No Grafana Alert feed participates.

[Canonicalisation](../backend/packages/application/src/incident-canonical.ts) projects the frozen hosts, ordered source descriptors and catalogue in contract order. The local inventoryVersion is SHA-256 of those compact UTF-8 bytes, `00e945014450b7b15f45b518515aaa381883c69863f7eb18561acb6605ba9b4c`. Only inventory administration can materialise it. PostgreSQL verifies the exact pin, canonical bytes, stored document and existing scope association. Inventory rows are immutable through the granted interface. A catalogue change needs a reviewed version transition.

The canonical batch orders results by source declaration, then checks by catalogue position. Each result has sourceId, outcome and, for COMPLETE only, checks containing key and status. Duplicate sources fail. Incomplete, duplicate or unknown check sets normalise to INVALID. SQL reconstructs the exact text using the pinned ASCII keys and enumerated values, verifies individual SHA-256 digests and joins the verified fragments in source order. Preparation freezes the bytes and contentFingerprint. The adapter recalculates this digest on retrieval. JSONB provides structural comparison only. No digest uses a JSONB text cast. The provisional all-MISSING vector is `0041d2ffb029d9f09c2ecd65d8553ea0d63be0fff9ab43ec9d20476641c45115`.

| Evidence | N01 input and effect |
|---|---|
| Valid, exhaustive COMPLETE | AVAILABLE. Establish a silent first successful baseline. Inconclusive checks retain prior reliable evidence. |
| Observed and durably recorded TIMEOUT | UNAVAILABLE. An established available source can become unavailable. |
| Proven and durably recorded CONNECTION_FAILED | UNAVAILABLE under the same rule. |
| Invalid response | UNKNOWN. Preserve reliable evidence. |
| Worker stopped before a call, interrupted request, cancelled shutdown, lost in-memory timeout or no durable result | INCOMPLETE while waiting. Preparation at or after the original deadline records MISSING as UNKNOWN. |
| Old owner responds after recovery | Reject against the original attempt and generation. Never reassign the response. |

A deadline alone cannot emit `source.unavailable`. The trusted collector must establish the terminal cause. Neither SQL nor the adapter can independently prove a remote transport failure. Collection must occur outside every transaction.

The [decision boundary](../backend/packages/application/src/incident-decision.ts) runs N01 against the locked state and frozen evidence and checks the serialisable result against the same pure engine. The application cannot supply SQL or an arbitrary decision to the writer. The SQL validator independently reconstructs the constrained checks projection, including source preservation, active identities, previous and next versions, severities, times, exact ordered changes, event identities and payloads. It assumes one catalogue source per identity. A new identity model or alerts require review and cross-engine test vectors.

## N02-C2 · Authority, ordering and ownership

The [authority binding](../backend/packages/infrastructure/src/incident-authority.ts) issues opaque handles only for an isolated test composition. An approved artefact identifies revision, approval UUID, manifest digest, validity interval, scope, namespace, capability, actor, generation and target. The context checks the live authority before admission, after checkout, around calls and before commit. Each pool is bound to a principal and target within the context. The transaction verifies session and effective principal, database, loopback address, port and the fixture cluster marker. SQL checks session_user against the approved epoch, generation, approval UUID and digest. Request data cannot select the administrative actor.

| Capability | Permitted actions |
|---|---|
| monitoring-write | Existing monitoring writes only. No N02 authority. |
| incident-write | Reserve, collect, recover, inspect pending work, prepare, finalise and reconcile own capability. |
| incident-abandon | Abandon eligible work, retrieve the actor's receipt and reconcile. |
| incident-inventory-admin | Materialise the pinned inventory and scope, verify an existing version and reconcile. |
| incident-authorization-admin | Approve, revoke or reapprove the three subordinate capabilities by expected generation and reconcile. |

The root epoch must be independently established and rotated under controlled ownership. No self-approval, role provisioning, runtime grants, N04 reader or N05 access is supplied. Existing API and Worker identities have no incident rights. The fixture verifies synthetic artefact metadata only. Operational activation requires an independently verified approval publisher, protected connection factory, a tested recovery procedure for the shared PostgreSQL journal, membership checks and separate approval. No runtime factory is installed.

Each transaction uses one checked-out client at READ COMMITTED. Lock order is the matching epoch FOR SHARE, then scope FOR UPDATE, then the evaluation when present, the relevant intent rows and dependent writes. Inventory administration serialises on its own epoch FOR UPDATE and locks an existing scope before the intent. The business transaction checks the pinned inventory and creates or verifies the scope. Epoch administration serialises on its own epoch FOR UPDATE before the target epoch FOR UPDATE and generation comparison. There is no queue scanning with skipped locks. A writer already holding its shared lock may finish before database revocation is confirmed. If revocation wins, the old generation fails. Reapproval increments generation again and requires fresh authority.

### C5.1 and C5.4 · Administrative admission and generations

Only a live `incident-authorization-admin` handle from the issuing composition may request an epoch change. The store checks shutdown, handle identity, current approval, validity interval, capability and generation before changing local state. Validation and publication of the request happen synchronously. One request per scope and target may proceed. Identical concurrent requests share the same result. Conflicting targets, operation identities and stale expectations fail. An invalid administrative handle cannot block another principal.

`status()` reports the last locally known generation, active generation if admitted, observed revoked approvals, outstanding operationId and phase. It is a local view. PostgreSQL rechecks every transaction. A valid revocation permanently invalidates handles issued under the previous admission, including idle handles. Independent reconciliation may allow a fresh binding after a rejected request. It cannot revive an invalidated handle.

| Phase | Meaning |
|---|---|
| requested | An admitted request is in flight. New local admissions for its target are closed. |
| revocation-pending-database | Persistence is outstanding. If registration never started or was definitively interrupted before commit, a valid administrator can explicitly submit the same request again. Registered work requires reconciliation. |
| generation-conflict | The database rejected the expected generation. Obtain a fresh authorised snapshot. |
| rejected | A request failed or reconciliation established that it did not take effect. Retain the block until independent verification of the current epoch. |
| indeterminate | An acknowledgement or settlement is missing. Reconcile independently. |
| confirmed | The change has a durable receipt. A later generation can already be active. |

The existing epoch counter advances on both revocation and approval. Successive approved writers therefore use generations 1, 3 and 5, with revocation records at 2 and 4. The local history retains revoked approvals 1 and 3. The separate attempt and lease counters do not rotate the authority. A replay of an old receipt cannot roll back a known generation.

### Evaluation transitions

| Current state | Permitted next states | Condition |
|---|---|---|
| New cycle | collecting | Reserve exactly once for a coordinator-created evaluationId UUID. |
| collecting | incomplete, ready, abandoned | Partial preparation, complete or sealed evidence, or valid administration. |
| incomplete | collecting, ready, abandoned | Recovery before the deadline, sealed evidence, or valid administration. |
| ready | committed | Ordered, versioned consolidation of the frozen batch only. |
| committed | None | Matching replay returns the existing result. |
| rejected | None | Read and skip only. No rejection cause has been inferred from transient failures. |
| abandoned | None | Matching administrative replay returns its receipt. |

Every unlisted state change is denied. Repeated preparation while incomplete and recovery without a state change are possible. Collection status, attempt ownership, lease expiry, original deadline and database commit outcome are independent of this matrix. Only preparation can seal missing results. No clock automatically commits or abandons work.

Reservation increments last_sequence under the scope lock and preserves a monotonic logical instant. Each attempt has an independent attemptId, owner, authorisation generation, lease generation and lease expiry. Recovery compares the prior generation and requires expiry or a superseded authority. It increments only the lease generation for ownership transfer, retains observations, original instant, evaluation ID, sequence, inventory and deadline, and never reopens a ready batch. Replaying the same recovery returns its original receipt or a superseded result. Divergent content fails.

### C5.2 · Collection provenance

Inspection and pending-work discovery omit owner and attempt UUIDs. Only reservation or recovery can issue an attempt. The writer calls `collect(attempt, source)`. The adapter freezes the evaluation UUID, sequence, original instant, deadline, inventory version, attempt, owner, lease and authorisation generations and source with a new request UUID. It allocates a response UUID before execution. The private synthetic executor consumes a normalised input fixed when the fixture was composed. No writer callback accepts a SourceResult. A suspended request observes shutdown and the writer checks ownership again after completion.

The adapter retains the canonical result privately and exposes only an immutable response handle to `record`. Copies, altered identifiers and attempts reconstructed from inspection carry no authority. An original handle can repeat the same bytes and identifiers. A genuine new request may return identical bytes under a different attempt. Request and response UUIDs are unique within a scope and excluded from content fingerprints. MISSING has neither UUID. PostgreSQL checks the original owner, attempt, generations, deadline and live lease for new evidence. At most one terminal result per evaluation and source can become durable.

**[PENDING]** N03 must own the trusted transport, bind each request to its actual response or observed failure, enforce cancellation and remaining time, and prevent injection of external results. No TypeScript type proves network provenance against arbitrary code controlling the executor or database credentials. The fixture makes no HTTP requests.

Abandonment accepts only collecting or incomplete work after reconciliation of uncertain writes. It checks the expected stateVersion and requires operationId, reasonCode and approvalReference. The only business changes are the evaluation status and actor-bound audit receipt. Technical registration and settlement are described below. Repeated matching operations return the original receipt. A different actor or content fails. No cursor, last_sequence, stateVersion, consolidated state, history or Outbox entry changes.

Only a valid consolidation advances the cursor and increments stateVersion once. Every intervening sequence must exist and be abandoned or rejected. For example, committing sequence 1, abandoning 2 and committing 3 yields cursor 3 and stateVersion 2. A pending or missing predecessor blocks consolidation.

## N02-C3 · Transaction outcome and Outbox

[Transaction management](../backend/packages/infrastructure/src/incident-transaction.ts) bounds checkout, server statements, client queries, overall transaction time and shutdown. The future fixture uses 2,000 / 8,000 / 10,000 / 15,000 / 2,500 ms respectively, four clients per pool, a 60,000 ms lease and a 30,000 ms collection deadline unless a test deliberately shortens them. These are synthetic parameters. The collector must bound concurrency, honour cancellation and use the remaining original deadline. Neither a pool wait nor recovery gives the collector more time. Shutdown closes admissions, interrupts outstanding work and destroys late checkouts. Pre-commit failures roll back when safe or destroy the client.

| Outcome | Response |
|---|---|
| Confirmed COMMIT | Return the durable result. Later revocation prevents reuse. |
| Definitive rollback or recognised server rejection | Report rejection, including deferred integrity violations. The evaluation does not become rejected. |
| Invalid authority | Deny the operation. Never automatically retry under the old context. |
| Indeterminate acknowledgement | Destroy the original connection without rollback or retry. Keep the operation identity and request for reconciliation. |

### C5.3 · Durable coordination across compositions

Each new write uses three separately bounded READ COMMITTED transactions. Each checks out one client and verifies its authority. The additional checkouts and intent rows have a cost. Measure latency, storage growth and recovery time before activation. No automatic deletion policy is supplied.

1. `incident_intend` registers a pending row in `incident_intents` keyed by scope, capability and operationId. It binds context UUID, actor, generation, evaluation when applicable and the typed request. A lost registration acknowledgement stops the operation before business execution.
2. Each business function requires a matching intent under lock. The receipt commits in the same transaction as all business changes. Finalisation computes N01 under the scope lock. Its intent identifies the attempt, expected version and frozen fingerprint. The receipt additionally contains the validated state, history and events.
3. `incident_reconcile` settles the intent by checking the immutable receipt. Normal acknowledgement, definitive rejection and a read-only replay of a previous finalisation have distinct settlement paths. A lost business acknowledgement leaves the intent pending. `IncidentResolutionPending.committed` distinguishes a successful business commit from failure before business commit when technical settlement fails. No settlement repeats the business write.

An independently authorised handle for the same scope and capability uses a fresh checkout to compare operation UUID, original actor and generation, typed arguments and relevant fingerprints with the durable operation record or abandonment receipt. Reservation and recovery use attemptId. Observation uses responseId. Preparation, application and materialisation use individual operation UUIDs. Administrative requests use the supplied operationId. Absence, rejection, confirmation, supersession, unknown outcome and conflict are distinct. A conflict or failed lookup retains the pending intent. The lookup cannot mint a lease. A revoked writer must never resubmit its old operation automatically.

The scope lock serialises registration, abandonment, settlement and business execution for one evaluation. Registration checks pending abandonment in both directions. Abandonment rechecks pending intents under lock before changing status. A racing independent reconciler either observes the receipt after the business transaction releases its lock or closes the intent as absent before a delayed business transaction can use it. A missing registration can only be fenced with a matching local witness under the same locks. With neither record nor witness, the answer is unknown.

After a restart, an independent, current holder of the same capability can discover pending UUIDs through `unresolved(evaluationId?)` and call `reconcile(operationId)` without the original process. An empty discovery list never proves rollback. If a shared composition retained a local block, an independent handle in that composition must also refresh its view. Reconcile only operations handed over for recovery. Premature reconciliation can prevent a live writer from completing. No background reconciler, local persistent file or additional service exists.

**[CAUTION]** Only handles within one composition share the immediate admission block. A revocation requested while PostgreSQL is unreachable cannot be communicated to another process or survive a restart through memory alone. The eventual operational composition must start closed, verify outstanding approvals and reconcile durable intents before admitting work. PostgreSQL enforcement starts with a durable registration or epoch change. A context UUID correlates attempts. Authentication still depends on the principal, approved artefact and epoch.

The finalisation business transaction changes the evaluation, state, stateVersion, cursor, history and Outbox together. A silent baseline or downgrade retains history without an event. The allowed types are `incident.warning`, `incident.critical`, `incident.escalated`, `incident.resolved`, `source.unavailable` and `source.recovered`. Keys are (scope_id, event_id) and (scope_id, evaluation_sequence, event_ordinal). History uses a separate change ordinal. Forward and deferred reverse foreign keys require matching history and event rows. There is no dispatcher, claim, Push path or delivery permission.

## N02-C4 and C5.5 · Evidence and future acceptance

**[VALIDATED]** Local Node.js 26.15.1 validation in backend passed the build, typecheck, 620 tests in 27 files and all five compiled consumer checks. The 491 pre-existing tests include the 54 N01 tests also run separately. N02 contributes 129 tests across four files, comprising 30 application tests, 78 simulated adapter and authority tests and 21 static migration tests. C5 adds 34 cases to the 586 recorded for C1–C4. All nine SHA-256 entries matched. The original Git inventory was ten new files and four tracked modifications. The corrective work adds six files, bringing the unstaged set to sixteen new files and four tracked modifications, including the pre-existing migration README change.

**[VALIDATED]** On 27 December 2026 the [isolated acceptance suite](../backend/test/integration/incident-persistence.integration.test.mjs) passed on PostgreSQL 18.7. Node reported 24 passes including the parent, 20 incident cases and three optional Push storage cases. The tests exercised real role restrictions, both lock orders for six revocation races, recovery, deferred rollback and N01 projections. The lost acknowledgement case intercepts a real commit response in the client. Physical network failure and operational recovery remain pending.

The isolated upgrade restored the synthetic 006 backup before applying 007–010. A second empty schema accepted 007–010 independently. All 34 function definitions matched after normalising the schema name. The full behavioural suite ran in the upgraded schema. No operational history was inferred. The suite stays outside Vitest and the default integration command.

| Audit topic | Local implementation or check | Acceptance coverage and remaining checks |
|---|---|---|
| H01 decision integrity | N01 comparison and SQL validation | Tampered decisions, rollback and six event types |
| H02 authority chain | Opaque fixture handle and principal checks | Effective roles and independently verified operational composition |
| H03 original owner | Private executor, request and response identities and attempt fences | Concurrent recovery and late response |
| M01 commit classification | Simulated acknowledgement loss and definitive errors | Real lost acknowledgement and deferred failure |
| M02 reconciliation | Durable intent schema and simulated independent recovery | Verify durable identity and conflicts |
| M03 limits | Bounded checkout, queries, transaction and shutdown | Driver and server timeout behaviour |
| M04 interruption | Cancellation before collection, during checkout, finalisation and commit | Real connection interruption |
| M05 recovery replay | Immutable recovery receipt | Two recoveries and acknowledgement loss |
| M06 revocation races | Local pending and generation checks | Both server lock orders across six paths |
| M07 privileges | Typed signatures and explicit revocations | Positive and negative function and table matrix |
| L01 inventory | Exact pin, bytes and stored document | Materialisation and corruption checks |
| L02 returned data | Strict counters, identities, state and fingerprint checks | Driver round trips |
| L03 lock order | Documented above and checked statically | Observe blocking on the server |
| L04 resource limits | Fixture budgets documented above | Measure under an approved workload |
| L05 file count | Original and corrective Git counts separated | Recount before staging |
| L06 complementary decisions | Revision 3 uncertainties recorded above | Compare against original vectors and rules |

These short references group topics locally. They do not replace the historical audit classification of three HIGH, six MEDIUM, three LOW and four INFORMATIONAL findings or establish unverified mappings. H01 and H02 in this table refer to high-severity findings only. The existing H01/H02 subsystems are unchanged.

### Required gates before isolated execution

1. Obtain explicit separate authorisation for an externally prepared disposable fixture. Review ownership, membership, default privileges, backups and the external change record. Verify a fresh fixture and an upgrade from 006 separately. Leave migrations 001–006 byte-identical. There is no migration ledger assumption.
2. Under that approval, verify the three transactions in order. 007 creates lifecycle, epoch, attempt, intent, witness and audit tables. 008 adds the Outbox and deferred history constraint. 009 creates typed functions with restricted ownership, pg_catalog first and pg_temp last, and revokes default execution before commit. Use a trusted psql client with startup files disabled and the reviewed namespace. Stop on mismatch or uncertain outcome. Reconcile before any forward fix or approved restoration. Never replay a committed file blindly.
3. Require the synthetic n02_test schema, restricted n02_test_owner, separate n02_test_writer, n02_test_admin, n02_test_inventory and n02_test_epoch principals and synthetic counterparts of the two legacy roles. Only the owner may seed the test root epoch. The fixture must allow owner identity checks against pg_control_system and the data directory. Review schema usage and the suite's matrix of 11 tables and 24 functions. Each dedicated role needs its business methods and the capability-checked intend, unresolved and reconcile entry points. Internal functions remain private. No operational identities or credentials may be used.
4. Require RUNTIME_PROFILE=isolated-test and RUN_N02_ISOLATED_INTEGRATION=yes. Reject PG* overrides. Provide protected N02_TEST_{OWNER,WRITER,ADMIN,INVENTORY,EPOCH}_URL values for the same 127.0.0.1 target away from 5432 and the exclusive it_notifier_test_n02_ database prefix. Never use it_notifier. Verify N02_TEST_DATABASE, N02_TEST_UID, N02_TEST_DATA_DIRECTORY, N02_TEST_POSTMASTER_PID, N02_TEST_POSTGRES_EXE and N02_TEST_SYSTEM_ID independently. The dedicated directory must end in n02-test- followed by the fixture identifier. The synthetic cluster_name marker must equal the system identifier. The harness checks the effective non-root UID, process executable, working directory, PID file, server identity and principals before test writes.
5. Confirm lease expiry with the server clock. The synthetic owner sets both current lease timestamps in a transaction scoped to the test evaluation and attempt. The fixture reads back the expired lease and unchanged deadline before starting competing recoveries. The separate deadline test polls a bounded server-time predicate.
6. Observe pg_blocking_pids in both lock orders during reservation, observation, recovery, preparation, finalisation and abandonment. Check stale generations after reapproval, double recovery, lost acknowledgement after actual commit, direct DML denial, forbidden execution, malformed decisions, deferred rollback and silent history. Compare stored state, ordered history and payloads with the actual N01 projection. Verify pinned inventory constraints, cross-context abandonment denial during lost acknowledgement, independent discovery and closure before a delayed recovery call. Repeat under separately approved process restart and transport failure conditions before operational use. The suite owns only its pools and randomly scoped synthetic rows. It closes those pools and leaves the disposable fixture for its separately authorised owner. It never starts, stops or deletes a cluster. Keep operational activation disabled.
