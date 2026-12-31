# N03 · Reliable collection and incident processing

**[CREATED]** N03-A implements the pure application contracts from plan 1.1 against the PR #111 baseline `59832ca`. This is an isolated candidate for review. No production process selects it. There is no HTTP executor, database writer, device registration or notification delivery in this increment.

## Inputs and boundaries

The [application package](../backend/packages/application/src/index.ts) exports six modules.

| Module | Responsibility |
| --- | --- |
| [Inventory](../backend/packages/application/src/n03-inventory.ts) | Derive the catalogue and check its identity |
| [Policy](../backend/packages/application/src/evaluation-policy.ts) | Validate a closed, versioned policy and reconstruct its canonical representation |
| [Evidence](../backend/packages/application/src/collection-evidence.ts) | Check operation identity, temporal bounds and source membership |
| [Source coverage](../backend/packages/application/src/source-coverage.ts) | Distinguish reachability from coverage of direct checks |
| [Operating state](../backend/packages/application/src/expected-operating-state.ts) | Resolve overlapping suspensions and the effective return time |
| [Evaluation window](../backend/packages/application/src/evaluation-window.ts) | Classify one check at a caller-supplied time using the last confirmed state |

All instants are safe integer UTC milliseconds. No function reads a clock or generates an ID. Callers supply normalised observations. Operation IDs and sample timestamps are claims to be verified by the future trusted executor. Type checking alone cannot establish network provenance.

### Catalogue and policy

The separate logical scope `incident-collection-v1` reuses the 13 service definitions and adds CPU, memory and primary disk for WSL 2, Windows and Hyper-V, plus Hyper-V data disk. MySQL, MongoDB and Microsoft SQL Server retain indirect coverage. Traffic remains in the 29-check resource preview. GPU and VRAM are deferred to N07.

The immutable candidate `n03-a-v1` fixes the format, inventory pin, 30-second evaluation grid, 45-second freshness limit, suspension rule and one rule per catalogue key. The validator returns a stable failure code or a frozen policy and its canonical JSON. The canonical UTF-8 representation follows the declared field and catalogue order. Verify the version and digest together when binding a future evaluation. The synthetic profile accepts named fixtures with consistent critical thresholds per metric. No candidate percentage rule enables critical alerts.

| Canonical input | SHA-256 test vector |
| --- | --- |
| N03 catalogue | `870b59ab56622d9dc9da0f76fb3ef1648140e576b8ccc4ae30473db74ef53494` |
| Candidate policy | `241c353cf3652220682f835a3137bf89d4223d97b2a535a9b9ca20f324306f11` |

The two earlier catalogue digests remain pinned in the inventory tests. The application serialises values. The tests compute the digests independently using Node.js.

## Window semantics

**[PROPOSED]** The recovery rules below apply to the isolated candidate only. Existing V2 and preview timings are unchanged.

| Check | Calculation | Opening | Recovery |
| --- | --- | --- | --- |
| CPU | Five-minute rate | Above 85% for five minutes | At or below 80% for two minutes |
| Memory | Current value | Above 85% for five minutes | At or below 80% for two minutes |
| Disk | Current value | Above 80% for five minutes | At or below 75% for two minutes |
| Exporter or PostgreSQL | Binary reading | Three failures over one minute | Three successes over one minute |
| Health endpoint | Explicit valid response | Immediate negative | Immediate positive |

Pass the last confirmed status separately from the new evidence. A null prior status means the check has no baseline. Pass points oldest first and leave a gap for an unavailable observation. The newest point must belong to the current evaluation interval. Each historical point must have been fresh when checked. The latest must still be fresh at evaluation. The earlier of the declared expiry and the freshness limit applies.

A qualifying suffix must span the full duration in distinct original observations as well as cover the evaluation grid. One, two and five minutes need at least three, five and eleven points respectively. Repeated scrapes, interrupted coverage or an invalid point break a window. A later uninterrupted suffix can qualify. PostgreSQL requires a positive exporter scrape with the same timestamp as the connectivity sample.

Each severity has its own recovery window and a five-percentage-point hysteresis band. A reading above a recovery limit interrupts that window. A reading at or below the warning recovery limit counts towards both windows when a synthetic critical threshold is present.

For an active critical incident, evaluate recovery in this order.

1. Two minutes at or below the warning recovery limit allow a direct return to `CLEAR`.
2. Otherwise, two minutes at or below the critical recovery limit allow a silent reduction to `WARNING`. Crossing the warning recovery limit within that window does not interrupt critical recovery.
3. If neither window qualifies, `PENDING` retains the previous severity. Missing or expired current evidence remains `UNKNOWN` or `STALE` respectively. Suspension and resumption rules still apply.

For example, with synthetic CPU recovery limits of 80% and 90%, the readings `[89, 79, 88, 80, 87]` at 30-second intervals confirm only critical recovery. N01 owns incident identity and records the reduction without issuing a notification event. Critical resource thresholds remain synthetic only.

## Suspension and return

Assignments apply to a catalogue key or environment over a half-open interval. Maintenance requires an end. Intentional shutdown can remain open. Hyper-V starts intentionally off and requires an explicit return time. Supply the full relevant schedule, including ended assignments. The last effective end establishes `resumeAt`. An active suspension always takes precedence.

Preserve the observed data independently. Suspended direct checks yield `SUPPRESSED`. Indirect checks retain `INDIRECT` and are never promoted. A return at 10:00 permits the earliest exporter failure at 10:01, a memory or disk warning at 10:05 and a CPU warning at 10:10 on a complete grid. The CPU calculation interval itself must start at or after 10:00. A late reply cannot move an old sample past this boundary.

`INITIAL_BASELINE` identifies a first silent observation. `RESUMING` distinguishes a return without an earlier baseline. It cannot authorise a transition until the decision is conclusive. `ESTABLISHED` retains a known condition across a suspension. N03-F must bind a durable, single-use return marker to the expected-state change before integrating this distinction into N01 and SQL. This increment neither consumes a marker nor creates a healthy predecessor.

## Source coverage

One source request may contain a probe and multiple range operations, or one health operation. Supply one terminal outcome for each attempted operation. Results must match the request, scope, policy, inventory, owner, attempt and generations. Reject duplicate keys or IDs and future completion times. A missing call needs no invented response. An outcome at the deadline is late.

| Evidence | Source and check interpretation |
| --- | --- |
| Valid probe and usable matrices for all direct checks | Available with complete direct coverage |
| Valid probe and some usable matrices | Available with partial coverage once remaining calls finish or expire |
| Valid empty or ambiguous matrix only | Available with insufficient coverage, affected checks unknown |
| Probe alone, missing calls or cancellation without a valid matrix | Incomplete before expiry, missing at the deadline |
| Proven probe failure or uniform range timeouts or refusals | Unavailable with the corresponding transport cause |
| Invalid probe, all invalid results or mixed failures without a valid matrix | Unknown |
| Valid negative health response | Reachable source and failed health check |

`COMPLETE` as a source outcome describes a normalised response covering the expected keys. Direct coverage can still be partial or insufficient. A valid empty matrix can establish source recovery without clearing any resource. The three indirect checks do not count towards direct coverage. A deadline cannot prove an outage. Only the N02 writer may seal missing evidence. A classification at expiry cannot grant extra time to persist a late result.

## Verification and handover

**[VALIDATED]** Local synthetic validation on 30 December 2026 used Node.js 26.15.1 and npm 11.21.3. All 95 N03-A tests passed, covering A01–A57. The backend validation passed 789 tests across 38 files and five compiled consumer checks. This evidence does not establish live collection, persistence or delivery.

Run `npm run validate` from `backend` with the pinned Node.js and npm versions. This runs the build, type checks, unit tests and five compiled consumers. The [synthetic suites](../backend/packages/application/test/) cover the following acceptance cases.

| Cases | Evidence |
| --- | --- |
| A01–A07 | Catalogue size, duplicate key and environment/identifier rejection, cross-environment reuse, previous pins and exclusions |
| A08–A10 | Immutability, invalid configuration and canonical serialisation |
| A11–A30 | Boundaries, hysteresis, synthetic escalation and independent recovery windows, gaps, expiry and determinism |
| A31–A43 | Hyper-V, overlapping suspensions, return boundaries and baseline distinction |
| A44–A51 | Direct coverage, probe failures, partial replies and cancellation |
| A52–A57 | Individual expiry, negative health, database dependencies, context and deadline |

**[PENDING]** Stop for independent review and explicit authorisation after every increment. N03-B owns trusted transport, N03-C collector integration, N03-D persistence, N03-E recovery and coordination, N03-F maintenance integration and N03-G isolated acceptance. Operational authority and device authorisation require separate approvals.

Migrations 001–012 and their manifest remain unchanged. Keep the experimental push icon migration excluded. Review 014 as a possible next number before N03-D, including the current contiguous numbering test. No migration number is allocated here.

To withdraw the candidate, omit its exports, modules, synthetic tests and consumer additions together through a reviewed change. There is no database, service or client rollback for N03-A.

## N03-B trusted transport

**[CREATED]** The [HTTP adapter](../backend/packages/infrastructure/src/evidence-transport.ts) selects a fixed loopback operation from an N03-A request. It restricts source, method, selector, time range, deadline and response size. Each request has an operation ID. A completed response has a separate ID. Failures and cancellation cannot supply readings. The adapter returns observations to its caller and has no scheduler or database access.

**[VALIDATED]** Local synthetic [transport tests](../backend/packages/infrastructure/test/evidence-transport.test.ts) and offline PromQL checks are recorded in [notification acceptance](NOTIFICATION-ACCEPTANCE.md). Existing preview queries use their original defaults. No live source was queried. Withdraw the adapter, its tests and the optional matching-scrape query changes together to roll back this increment.

**[PENDING]** Independent N03-B review and explicit N03-C authorisation precede collector integration. Preserve the N03-A digest. The separate traffic inventory and threshold previews have no effect on this transport.
