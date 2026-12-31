import { createHash } from 'node:crypto';
import { expect, it } from 'vitest';
import { n03Inventory, n03Policy, validateEvaluationPolicy } from '../src/index.js';

const memory = 'windows-exporter-memory';
it('A08 freezes the candidate, including threshold windows and inventory entries', () => {
  const draft = structuredClone(n03Policy);
  const validated = validateEvaluationPolicy(draft);
  if (!validated.ok) throw new Error('Invalid candidate.');
  const rule = validated.policy.rules[memory]!;
  if (rule.kind !== 'memory') throw new Error('Unexpected rule.');
  for (const target of [n03Inventory, n03Inventory.catalogue, ...n03Inventory.catalogue, validated.policy,
    validated.policy.rules, rule, rule.warning, rule.warning.recovery, rule.warning.recovery.window]) {
    expect(Object.isFrozen(target)).toBe(true);
  }
  expect(Reflect.set(rule.warning, 'above', 10)).toBe(false);
  Reflect.deleteProperty(draft.rules, memory);
  expect(rule.warning.above).toBe(85);
});
it('A09 rejects missing versions, incompatible inventory and arbitrary profiles', () => {
  for (const [field, reason] of [['version','VERSION'], ['profile','VERSION'], ['inventoryVersion','INVENTORY'], ['format','FORMAT']] as const) {
    const draft = { ...n03Policy };
    Reflect.deleteProperty(draft, field);
    expect(validateEvaluationPolicy(draft)).toEqual({ ok: false, reason });
  }
});
it('A10 projects a canonical policy independently of property order', () => {
  const reorder = (input: object) => Object.fromEntries(Object.entries(input).reverse());
  const result = validateEvaluationPolicy(reorder({ ...n03Policy, rules: reorder(n03Policy.rules) }));
  if (!result.ok) throw new Error('Invalid policy.');
  expect(result.canonical).toBe(JSON.stringify(n03Policy));
  expect(createHash('sha256').update(result.canonical).digest('hex'))
    .toBe('241c353cf3652220682f835a3137bf89d4223d97b2a535a9b9ca20f324306f11');
  expect(validateEvaluationPolicy(JSON.parse(result.canonical))).toEqual(result);
});

it.each([
  { unit: 'bytes' }, { calculationMs: -1 }, { confirmation: { durationMs: 0, minimumPoints: 1 } },
  { warning: { above: NaN } }, { warning: { above: Infinity } }, { warning: { above: 105 } },
  { warning: { above: 85, recovery: { atOrBelow: 90, window: { durationMs: 120000, minimumPoints: 5 } } } },
  { critical: { above: 95 } },
])('rejects a candidate rule override %j', override => {
  const rules = { ...n03Policy.rules, [memory]: { ...n03Policy.rules[memory], ...override } };
  expect(validateEvaluationPolicy({ ...n03Policy, rules }).ok).toBe(false);
});
it('rejects unsupported, promoted, duplicate and missing rules', () => {
  const { rules } = n03Policy;
  for (const bad of [{ ...rules, gpu: rules[memory] }, { ...rules, 'mysql-connectivity': rules[memory] },
    [...Object.values(rules), rules[memory]], {}, { ...rules, [memory]: undefined }]) {
    expect(validateEvaluationPolicy({ ...n03Policy, rules: bad }).ok).toBe(false);
  }
});
it('rejects synthetic critical thresholds at or below warning', () => {
  const rules = { ...n03Policy.rules, [memory]: { ...n03Policy.rules[memory], critical: { above: 85 } } };
  expect(validateEvaluationPolicy({ ...n03Policy, version: 'synthetic-low', profile: 'synthetic', rules }))
    .toEqual({ ok: false, reason: 'CRITICAL' });
});
