import { createHash } from 'node:crypto';
import { expect, it } from 'vitest';
import { assertN03Catalogue } from '../src/n03-inventory.js';
import { canonicalN03Inventory, incidentInventory, n03Check, n03Inventory, n03InventoryVersion,
  n03Scope, resourceInventory } from '../src/index.js';

const sha = (text: string) => createHash('sha256').update(text).digest('hex');
const { catalogue } = n03Inventory;

it('A01 derives exactly 13 services and ten measurements in a separate scope', () => {
  expect(n03Scope).toBe('incident-collection-v1');
  expect(catalogue).toHaveLength(23);
  expect(catalogue.slice(0, 13)).toEqual(incidentInventory.catalogue);
  expect(catalogue.slice(13).map(d => d.id)).toEqual([
    'resource-cpu', 'resource-memory', 'resource-disk',
    'resource-cpu', 'resource-memory', 'resource-disk', 'resource-disk-data',
    'resource-cpu', 'resource-memory', 'resource-disk',
  ]);
  expect(sha(canonicalN03Inventory)).toBe(n03InventoryVersion);
  expect(n03InventoryVersion).toBe('870b59ab56622d9dc9da0f76fb3ef1648140e576b8ccc4ae30473db74ef53494');
});
it('A02 verifies unique keys and environment identities in the current catalogue', () => {
  expect(new Set(catalogue.map(d => d.key)).size).toBe(catalogue.length);
  expect(new Set(catalogue.map(d => [d.environment, d.id].join('/'))).size).toBe(catalogue.length);
  expect(n03Check('wsl-linux-exporter').environment).not.toBe(n03Check('hyperv-linux-exporter').environment);
  expect(() => n03Check('unknown')).toThrow();
});
it('A02 R02 accepts 23 checks including the same identifier in different environments', () => {
  const wsl = n03Check('wsl-linux-exporter');
  const hyperv = n03Check('hyperv-linux-exporter');
  expect(wsl.id).toBe(hyperv.id);
  expect(wsl.environment).not.toBe(hyperv.environment);
  expect(wsl.key).not.toBe(hyperv.key);
  expect(catalogue).toHaveLength(23);
  expect(() => assertN03Catalogue(catalogue)).not.toThrow();
});
it('A02 R02 rejects a duplicate key with distinct environment identities', () => {
  const wsl = n03Check('wsl-linux-exporter');
  const entries = catalogue.map(d => d.key === 'hyperv-linux-exporter' ? { ...d, key: wsl.key } : d);
  expect(() => assertN03Catalogue(entries)).toThrow('Inconsistent N03 inventory.');
});
it('A02 R02 rejects a duplicate environment and identifier with distinct keys', () => {
  const wsl = n03Check('wsl-linux-exporter');
  const entries = catalogue.map(d => d.key === 'hyperv-linux-exporter' ? { ...d, environment: wsl.environment } : d);
  expect(() => assertN03Catalogue(entries)).toThrow('Inconsistent N03 inventory.');
});
it('A02 R02 rejects an incomplete catalogue even when all identities are unique', () => {
  expect(() => assertN03Catalogue(catalogue.slice(1))).toThrow('Inconsistent N03 inventory.');
});
it('A03 preserves the N02 inventory pin', () => {
  expect(sha(JSON.stringify(incidentInventory))).toBe('00e945014450b7b15f45b518515aaa381883c69863f7eb18561acb6605ba9b4c');
});
it('A04 preserves the preview inventory pin', () => {
  expect(sha(JSON.stringify(resourceInventory))).toBe('4a7d11298daf6c5ca9f777a6eeb38cb17bcbddc570f7c10b1f740f277ddf40aa');
});
it('A05 leaves traffic in the preview', () => {
  expect(resourceInventory.catalogue.filter(d => d.key.includes('traffic'))).toHaveLength(6);
  expect(canonicalN03Inventory).not.toContain('traffic');
});
it('A06 excludes GPU and VRAM', () => {
  expect(canonicalN03Inventory).not.toMatch(/gpu|vram/i);
});
it('A07 preserves all three indirect database identities', () => {
  expect(catalogue.filter(d => d.coverage === 'INDIRECT').map(d => d.id)).toEqual(['mysql', 'mssql-server', 'mongodb']);
});
