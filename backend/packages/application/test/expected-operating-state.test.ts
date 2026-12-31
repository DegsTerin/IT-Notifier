import { expect, it } from 'vitest';
import { evaluateWindow, n03Policy, operatingState, type MaintenanceWindow, type WindowInput } from '../src/index.js';
import { cpu, now, point, series } from './n03-fixtures.js';

const key = 'wsl-linux-exporter';
const end = now - 60_000;
const pause = { key, state: 'MAINTENANCE', from: 0, until: end } as const;
const base = { key, policy: n03Policy, previous: 'CLEAR', evaluatedAt: now,
  schedule: { assignments: [pause] }, samples: series(key, [0, 0, 0]) } as const;
it('A31 Hyper-V is intentionally off until explicit resumption', () => {
  for (const target of ['hyperv-linux-exporter', 'mysql-exporter', 'hyperv-linux-exporter-disk-data']) {
    expect(evaluateWindow({ ...base, key: target }).status).toBe('SUPPRESSED');
  }
  expect(operatingState('mysql-exporter', now, { hyperVResumeAt: now })).toEqual({ state: 'EXPECTED_RUNNING', resumeAt: now });
});
it('A32 retains the observed failure during maintenance', () => {
  const samples = [point(0, end - 1)];
  const result = evaluateWindow({ ...base, evaluatedAt: end - 1, samples });
  expect(result.status).toBe('SUPPRESSED');
  expect(samples[0]!.value).toBe(0);
});
it('A33 suppresses opening at the inclusive start of maintenance', () => {
  expect(evaluateWindow({ ...base, evaluatedAt: 0, samples: [point(0, 0)] }).eligibility).toBe('SUSPENDED');
});
it('A34 suppresses recovery until the exclusive end of maintenance', () => {
  expect(evaluateWindow({ ...base, previous: 'CRITICAL', evaluatedAt: end - 1,
    samples: series(key, [1, 1, 1], end - 1) }).status).toBe('SUPPRESSED');
  expect(evaluateWindow({ ...base, previous: 'CRITICAL', samples: series(key, [1, 1, 1]) }).status).toBe('CLEAR');
});
it('A35 pre-resumption samples cannot complete a failure window', () => {
  expect(evaluateWindow({ ...base, samples: series(key, [0, 0, 0], now - 1) }).status).toBe('PENDING');
  expect(evaluateWindow(base).status).toBe('CRITICAL');
});
it('A36 a later check cannot legitimise a pre-resumption observation', () => {
  expect(evaluateWindow({ ...base, evaluatedAt: end, samples: [{ ...point(1, end - 1), checkedAt: end }] }).status).toBe('PENDING');
});
const cpuInput: WindowInput = { ...base, key: cpu, samples: series(cpu, Array(11).fill(90)),
  schedule: { assignments: [{ ...pause, key: cpu, until: now - 600_000 }] } };
it('A37 rejects a CPU calculation that overlaps maintenance by one millisecond', () => {
  const schedule = { assignments: [{ ...pause, key: cpu, until: now - 599_999 }] };
  expect(evaluateWindow({ ...cpuInput, schedule }).status).toBe('PENDING');
});
it('A38 a complete CPU calculation still needs a full confirmation window', () => {
  expect(evaluateWindow({ ...cpuInput, samples: cpuInput.samples.slice(1) }).status).toBe('PENDING');
});
it('A39 permits both complete CPU windows at the exact boundary', () => {
  expect(evaluateWindow(cpuInput).status).toBe('WARNING');
});
it('A40 overlapping assignments resume only at the last effective end', () => {
  const schedule = { assignments: [pause, { state: 'INTENTIONALLY_OFF', environment: 'ubuntu-wsl2', from: 1, until: now }] } as const;
  expect(operatingState(key, end, schedule).state).toBe('INTENTIONALLY_OFF');
  expect(operatingState(key, now, schedule).resumeAt).toBe(now);
  expect(operatingState(key, now, { assignments: [...schedule.assignments].reverse() }).resumeAt).toBe(now);
});
it('A41 distinguishes explicit resumption from a first silent baseline', () => {
  const fresh = { key, policy: n03Policy, evaluatedAt: now, previous: null, samples: base.samples };
  expect(evaluateWindow(fresh).eligibility).toBe('INITIAL_BASELINE');
  expect(evaluateWindow({ ...base, previous: null })).toMatchObject({ status: 'CRITICAL', eligibility: 'RESUMING' });
});
it('A42 a known incident remains established across resumption', () => {
  expect(evaluateWindow({ ...base, previous: 'CRITICAL' })).toEqual({ status: 'CRITICAL', eligibility: 'ESTABLISHED', resumeAt: end });
});
it('A43 an unrelated host suspension leaves shared health checks eligible', () => {
  expect(evaluateWindow({ ...base, key: 'prometheus-ready', samples: [point(0)] }).status).toBe('CRITICAL');
});
it('rejects malformed, unbounded or unknown maintenance assignments', () => {
  for (const entry of [{ ...pause, until: null }, { ...pause, until: 0 }, { ...pause, key: 'missing' },
    { ...pause, from: -1 }, { ...pause, until: NaN }]) {
    expect(() => operatingState(key, now, { assignments: [entry as MaintenanceWindow & { key: string }] })).toThrow();
  }
});
