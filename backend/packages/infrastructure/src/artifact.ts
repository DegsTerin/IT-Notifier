import { createHash } from 'node:crypto';
import { lstatSync, readFileSync, readlinkSync, readdirSync, realpathSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Purpose } from './authorization-state.js';

const hash = (bytes: Buffer | string) => createHash('sha256').update(bytes).digest('hex');
function deny(): never { throw new Error('Unverified runtime artefact.'); }

function protectedPath(path: string, directory = false) {
  const st = lstatSync(path);
  if (st.uid !== 0 || (st.mode & 0o022) || (directory ? !st.isDirectory() : !st.isFile() || st.nlink !== 1)) deny();
  if (path !== '/') protectedPath(dirname(path), true);
}

// Generate only from a clean release tree. A candidate cannot authorise itself.
export function manifest(root: string, revision: string, node: string, enforceOwnership: boolean) {
  if (!/^[0-9a-f]{40}(?:[0-9a-f]{24})?$/.test(revision) || resolve(root) !== root || realpathSync(root) !== root) deny();
  if (enforceOwnership) {
    protectedPath(root, true);
    protectedPath(node);
  }
  const files: [string, string][] = [];
  function walk(folder: string) {
    for (const entry of readdirSync(folder).sort()) {
      const path = join(folder, entry);
      const stat = lstatSync(path);
      const key = relative(root, path);
      if (enforceOwnership && stat.uid !== 0) deny();
      if (stat.isSymbolicLink()) {
        // npm workspace and executable links must stay inside the reviewed tree.
        const link = readlinkSync(path);
        if (link.startsWith('/') || !resolve(folder, link).startsWith(root + sep)
            || !realpathSync(path).startsWith(root + sep)) deny();
        files.push([key, 'link:' + link]);
      } else {
        if (enforceOwnership && (stat.mode & 0o022)) deny();
        if (stat.isDirectory()) walk(path);
        else if (stat.isFile() && stat.nlink === 1) files.push([key, hash(readFileSync(path))]);
        else deny();
      }
    }
  }
  walk(root);
  const required = ['apps/api/dist/main.js', 'apps/worker/dist/main.js', 'package-lock.json'];
  // An uncommitted release is identified by the full source SHA-256, never by its parent HEAD.
  if (revision.length === 64) required.push('tls/ca.pem', 'tls/server.pem', 'source.json');
  for (const key of required) {
    if (!files.some(([name, value]) => name === key && !value.startsWith('link:'))) deny();
  }
  return JSON.stringify({ version: 1, revision, node: hash(readFileSync(node)), files });
}

export function verifyManifest(actual: string, approved: string, digest?: string) {
  if (actual !== approved || (digest !== undefined && hash(actual) !== digest)) deny();
  return hash(actual);
}

function inspectRelease(purpose: Purpose, revision: string, digest?: string) {
  if (purpose !== 'api' && purpose !== 'worker') deny();
  if (!/^[a-f0-9]{40}(?:[a-f0-9]{24})?$/.test(revision) || process.getuid?.() === 0 ||
      process.execArgv.length || process.env.NODE_OPTIONS || process.env.NODE_PATH ||
      process.env.LD_PRELOAD || process.env.LD_LIBRARY_PATH) deny();
  const root = '/opt/it-notifier/releases/' + revision + '/backend';
  const entry = join(root, 'apps', purpose, 'dist/main.js');
  const record = '/etc/it-notifier/' + purpose + '.manifest.json';
  if (realpathSync(entry) !== entry) deny();
  protectedPath(record);
  const actual = manifest(root, revision, process.execPath, true);
  return verifyManifest(actual, readFileSync(record, 'utf8').trim(), digest);
}

export function verifyInstalled(purpose: Purpose, revision: string, digest?: string) {
  const root = '/opt/it-notifier/releases/' + revision + '/backend';
  if (process.argv.length !== 2 || process.argv[1] !== join(root, 'apps', purpose, 'dist/main.js') ||
      fileURLToPath(import.meta.url) !== join(root, 'packages/infrastructure/dist/artifact.js')) deny();
  return inspectRelease(purpose, revision, digest);
}

// A separately reviewed copy of this built-in-only file is the external trust anchor.
// Run it BEFORE executing any code from a candidate release.
if (import.meta.main) {
  try {
    const [, , action, argument] = process.argv;
    if (process.argv.length !== 4 || !argument) deny();
    if (action === 'candidate') {
      console.log(manifest(process.cwd(), argument, process.execPath, false));
    } else if (action === 'preflight' && (argument === 'api' || argument === 'worker')) {
      protectedPath(fileURLToPath(import.meta.url));
      inspectRelease(argument, process.env.DB_RUNTIME_REVISION ?? '');
    } else deny();
  } catch {
    console.error('Release verification failed.');
    process.exitCode = 1;
  }
}
