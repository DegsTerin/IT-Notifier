import type { LivenessResponse, ReadinessResponse } from '@it-notifier/contracts';
import type { ReadinessProbe } from '@it-notifier/application';
import {
  createDatabase, loadRuntimeLimits, runProcess, runtimeReporter,
  type Compose, type Database, type RuntimeLimits, type RuntimeService,
} from '@it-notifier/infrastructure/runtime';

const live: LivenessResponse = { status: 'live' };
const ready: ReadinessResponse = { status: 'ready' };
const unavailable: ReadinessResponse = { status: 'not-ready' };
// @ts-expect-error Application errors stay private.
const error: ReadinessResponse = { status: 'probe-error' };
// @ts-expect-error Liveness never asserts readiness.
const invalid: LivenessResponse = ready;
// @ts-expect-error Responses are readonly.
live.status = 'live';

const limits: RuntimeLimits = loadRuntimeLimits({});
// @ts-expect-error Limits are immutable.
limits.poolMax = 1;
const report = runtimeReporter('worker');
report('worker.started');
// @ts-expect-error Arbitrary error details are not runtime events.
report('unfiltered details');
declare const db: Database;
const probe: ReadinessProbe = db.probe;
// @ts-expect-error The runtime boundary does not expose arbitrary SQL.
db.query('SELECT 1');
const service: RuntimeService = { start: async () => {}, close: db.close, forceClose: db.forceClose };
const compose: Compose = async () => service;
const running: Promise<void> = runProcess('worker', {}, compose, () => {});
const opening: Promise<Database> = createDatabase('synthetic', {}, limits, report);
