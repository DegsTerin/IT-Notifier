import { createHash } from 'node:crypto';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, symlinkSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { manifest, verifyInstalled, verifyManifest } from '../src/artifact.js';

it('binds the entire dependency tree, executable and revision and rejects escaping links', () => {
  const root = mkdtempSync(join(process.cwd(), 'synthetic-release-'));
  try {
    const rev = 'b'.repeat(40);
    const node = join(root, 'synthetic-node');
    for (const part of ['apps/api/dist', 'apps/worker/dist', 'node_modules/lib']) {
      mkdirSync(join(root, part), { recursive: true });
    }
    for (const file of ['apps/api/dist/main.js','apps/worker/dist/main.js','package-lock.json','node_modules/lib/lib.js','synthetic-node']) {
      writeFileSync(join(root,file), file);
    }
    const candidate = () => manifest(root, rev, node, false);
    const approved = candidate();
    const digest = createHash('sha256').update(approved).digest('hex');
    expect(verifyManifest(candidate(), approved, digest)).toBe(digest);
    expect(() => verifyManifest(candidate(), approved, '0'.repeat(64))).toThrow();
    expect(() => verifyManifest(manifest(root, 'a'.repeat(40), node, false), approved)).toThrow();
    writeFileSync(join(root,'node_modules/lib/lib.js'), 'changed');
    expect(() => verifyManifest(candidate(), approved, digest)).toThrow();
    symlinkSync('..', join(root, 'escape'));
    expect(candidate).toThrow();
    expect(() => verifyInstalled('api', rev)).toThrow();
  } finally { rmSync(root, { recursive: true, force: true }); }
});
