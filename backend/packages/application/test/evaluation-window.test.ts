import { expect, it } from 'vitest';
import { evaluateWindow, n03Policy, validateEvaluationPolicy, type EvaluationPolicy, type WindowInput } from '../src/index.js';
import { cpu, disk, memory, now, point, series } from './n03-fixtures.js';

const repeated = (value: number, count = 11): number[] => Array(count).fill(value);
function evaluate(key: string, values: readonly number[], previous: WindowInput['previous'] = 'CLEAR', policy = n03Policy) {
  return evaluateWindow({ key, samples: series(key, values), evaluatedAt: now, previous, policy }).status;
}
it.each([
  ['A11 CPU on the limit', cpu, repeated(85), 'CLEAR'],
  ['A12 CPU above the limit for four and a half minutes', cpu, repeated(86, 10), 'PENDING'],
  ['A13 CPU above the limit for five minutes', cpu, repeated(86), 'WARNING'],
  ['A14 memory above the limit for five minutes', memory, repeated(86), 'WARNING'],
  ['A15 disk on the limit', disk, repeated(80), 'CLEAR'],
  ['A16 disk above the limit', disk, repeated(81), 'WARNING'],
] as const)('%s', (_, key, values, expected) => {
  expect(evaluate(key, values)).toBe(expected);
});
it.each([
  ['A17 holds the previous warning in the hysteresis band', cpu, [82, 80, 85, 81, 83], 'PENDING'],
  ['A18 no early recovery', cpu, repeated(80, 4), 'PENDING'],
  ['A19 CPU recovers after two minutes', cpu, repeated(80, 5), 'CLEAR'],
  ['A20 disk recovers at the lower boundary', disk, repeated(75, 5), 'CLEAR'],
  ['A21 crossing back above recovery restarts the window', memory, [79, 79, 82, 79, 79, 79], 'PENDING'],
] as const)('%s', (_, key, values, expected) => {
  expect(evaluate(key, values, 'WARNING')).toBe(expected);
});

function synthetic(): EvaluationPolicy {
  const rules = Object.fromEntries(Object.entries(n03Policy.rules).map(([key, rule]) => {
    if (!('warning' in rule)) return [key, rule];
    const above = rule.kind === 'disk' ? 90 : 95;
    const critical = { above, recovery: { atOrBelow: above - 5, window: rule.warning.recovery.window } };
    return [key, { ...rule, critical }];
  }));
  const result = validateEvaluationPolicy({ ...n03Policy, version: 'synthetic-escalation', profile: 'synthetic', rules });
  if (!result.ok) throw new Error('Invalid synthetic fixture.');
  return result.policy;
}
it.each([cpu, memory, disk])('A22 escalation only under the synthetic policy for %s', key => {
  expect(evaluate(key, repeated(99), 'WARNING')).toBe('WARNING');
  expect(evaluate(key, repeated(99), 'WARNING', synthetic())).toBe('CRITICAL');
  expect(evaluate(key, repeated(99, 10), 'WARNING', synthetic())).toBe('PENDING');
});
it('A23 downgrade and direct recovery are separate outcomes', () => {
  expect(evaluate(cpu, repeated(90, 4), 'CRITICAL', synthetic())).toBe('PENDING');
  expect(evaluate(cpu, repeated(90, 5), 'CRITICAL', synthetic())).toBe('WARNING');
  expect(evaluate(cpu, repeated(80, 5), 'CRITICAL', synthetic())).toBe('CLEAR');
});

it.each([
  [cpu, 80, 90, [89, 79, 88, 80, 87]],
  [memory, 80, 90, [89, 79, 88, 80, 87]],
  [disk, 75, 85, [84, 74, 83, 75, 82]],
] as const)('A23 R01 mixed readings for %s confirm only critical recovery', (key, full, critical, mixed) => {
  const policy = synthetic();
  const recover = (values: readonly number[]) => evaluate(key, values, 'CRITICAL', policy);
  expect(recover(mixed)).toBe('WARNING');
  expect(recover(repeated(critical, 5))).toBe('WARNING');
  expect(recover([critical, ...repeated(full, 4)])).toBe('WARNING');
  expect(recover(repeated(full, 5))).toBe('CLEAR');
  expect(recover([critical + 1, ...repeated(full, 4)])).toBe('PENDING');
  expect(recover([critical + 1, ...mixed])).toBe('WARNING');
  const oscillation = Array.from({ length: 21 }, (_, i) => i % 2 ? critical : full);
  expect(recover(oscillation)).toBe('WARNING');
  expect(evaluate(key, oscillation, 'WARNING', policy)).toBe('PENDING');
});

it.each([cpu, memory, disk])('A23 R01 requires fresh continuous evidence to downgrade %s', key => {
  const input = { key, previous: 'CRITICAL', policy: synthetic(), evaluatedAt: now } as const;
  const samples = series(key, repeated(84, 6));
  expect(evaluateWindow({ ...input, samples: [] }).status).toBe('UNKNOWN');
  expect(evaluateWindow({ ...input, samples, evaluatedAt: now + 45_000 }).status).toBe('STALE');
  expect(evaluateWindow({ ...input, samples: samples.filter((_, i) => i !== 2) }).status).toBe('PENDING');
  for (const invalid of [{ value: NaN }, { validUntil: samples[2]!.checkedAt + 1, observedAt: samples[2]!.checkedAt - 45_000 }]) {
    const interrupted = samples.map((sample, i) => i === 2 ? { ...sample, ...invalid } : sample);
    expect(evaluateWindow({ ...input, samples: interrupted }).status).toBe('PENDING');
  }
});

const base = { key: memory, previous: 'CLEAR', evaluatedAt: now, policy: n03Policy } as const;
it('A24 ignores a repeated scrape even at distinct evaluation times', () => {
  const samples = series(memory, repeated(90));
  samples[6] = { ...samples[6]!, observedAt: samples[5]!.observedAt };
  expect(evaluateWindow({ ...base, samples }).status).toBe('PENDING');
});
it('A25 requires the full original observation span', () => {
  const samples = series(memory, repeated(90));
  samples[10] = { ...samples[10]!, observedAt: now - 1 };
  expect(evaluateWindow({ ...base, samples }).status).toBe('PENDING');
});
it('A26 a gap breaks the window, and a fresh continuous suffix can recover', () => {
  const samples = series(memory, repeated(90, 16));
  samples.splice(9, 1);
  expect(evaluateWindow({ ...base, samples }).status).toBe('PENDING');
  expect(evaluateWindow({ ...base, samples: [point(NaN, now - 330000), ...series(memory, repeated(90))] }).status).toBe('WARNING');
});
it.each([NaN, Infinity, -1, 101])('A27 rejects invalid percentage %s', value => {
  expect(evaluate(memory, [value])).toBe('UNKNOWN');
});
it('A28 rejects future evidence', () => {
  expect(evaluateWindow({ ...base, samples: [point(10, now + 1)] }).status).toBe('UNKNOWN');
});
it('A29 expires at the freshness boundary even with a longer claimed validity', () => {
  const sample = { ...point(1, now - 45000), validUntil: now + 1000 };
  expect(evaluateWindow({ ...base, previous: 'WARNING', samples: [sample] }).status).toBe('STALE');
});
it('A30 deterministic evaluation preserves the caller’s sample order and input objects', () => {
  const samples = Object.freeze(series(cpu, repeated(90)).map(p => Object.freeze(p)));
  const input = Object.freeze({ ...base, key: cpu, samples });
  const frozen = JSON.stringify(input);
  expect(evaluateWindow(input)).toEqual(evaluateWindow(JSON.parse(frozen)));
  expect(JSON.stringify(input)).toBe(frozen);
});
it.each(['wsl-linux-exporter', 'pg-connectivity'])('requires one minute to fail and recover for %s', key => {
  expect(evaluate(key, [0, 0])).toBe('PENDING');
  expect(evaluate(key, [0, 0, 0])).toBe('CRITICAL');
  expect(evaluate(key, [1, 1], 'CRITICAL')).toBe('PENDING');
  expect(evaluate(key, [1, 1, 1], 'CRITICAL')).toBe('CLEAR');
  expect(evaluate(key, [0.5])).toBe('UNKNOWN');
});
it('A52 expires a single check independently of other current checks', () => {
  expect(evaluateWindow({ ...base, samples: [point(1, now - 46000)] }).status).toBe('STALE');
  expect(evaluate(disk, [10])).toBe('CLEAR');
});
it('A54 PostgreSQL requires a successful exporter scrape with exactly the same timestamp', () => {
  const key = 'pg-connectivity';
  for (const exporter of [{ up: false, observedAt: now }, { up: true, observedAt: now - 1 }]) {
    expect(evaluateWindow({ ...base, key, samples: [{ ...point(1), exporter }] }).status).toBe('UNKNOWN');
  }
  expect(evaluateWindow({ ...base, key, samples: [point(1)] }).status).toBe('UNKNOWN');
});
it('A55 exporter failure does not establish database failure', () => {
  expect(evaluate('mongodb-exporter', [0, 0, 0])).toBe('CRITICAL');
  expect(evaluate('mongodb-connectivity', [0, 0, 0])).toBe('INDIRECT');
});
it('does not fill a missing right edge with a recent measurement', () => {
  expect(evaluateWindow({ ...base, samples: series(memory, repeated(90), now - 30000) }).status).toBe('UNKNOWN');
});
it('rejects a gap in the original scrapes hidden behind a regular query grid', () => {
  const samples = series(memory, repeated(90));
  samples[3] = { ...samples[3]!, observedAt: samples[3]!.observedAt - 20000 };
  expect(evaluateWindow({ ...base, samples }).status).toBe('PENDING');
});
it('does not accept a point reading for a CPU rate or a rate for a gauge', () => {
  expect(evaluateWindow({ ...base, key: cpu, samples: [point(1)] }).status).toBe('UNKNOWN');
  expect(evaluateWindow({ ...base, samples: series(cpu, [1]) }).status).toBe('UNKNOWN');
});
it('does not recover on missing, invalid or expired readings', () => {
  const active = { ...base, previous: 'WARNING' as const };
  expect(evaluateWindow({ ...active, samples: [] }).status).toBe('UNKNOWN');
  for (const sample of [point(NaN), { ...point(1, now - 1), validUntil: now }]) {
    expect(evaluateWindow({ ...active, samples: [sample] }).status).not.toBe('CLEAR');
  }
});
