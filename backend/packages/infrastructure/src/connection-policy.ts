import { X509Certificate } from 'node:crypto';
import { closeSync, constants, fstatSync, openSync, readFileSync } from 'node:fs';
import { isIP } from 'node:net';
import { isAbsolute, normalize } from 'node:path';
import { checkServerIdentity, type PeerCertificate } from 'node:tls';
import { URL } from 'node:url';
import type { RuntimeEnvironment } from './runtime-config.js';
import { AuthorizationStore, type Purpose } from './authorization-state.js';
import { validNamespace } from './monitoring-store.js';
export type { Purpose } from './authorization-state.js';

const store = new AuthorizationStore();
export type Capability = { operation: 'snapshot-read' | 'monitoring-write'; namespace: string; manifestSha256: string };
const roles = { api: 'it_notifier_api', worker: 'it_notifier_worker' } as const;

export function assertCleanEnvironment(env: RuntimeEnvironment): void {
  if ([env, process.env].some((source) => Object.keys(source).some((key) => /^PG/i.test(key)))) {
    throw new Error('PostgreSQL environment overrides are not allowed.');
  }
}

function decode(value: string): string {
  const decoded = decodeURIComponent(value);
  if (!decoded.trim() || /\p{Cc}/u.test(decoded)) throw new Error();
  return decoded;
}

// Match the raw authority and path before URL can normalise ports or path segments.
function parseConnection(value: string) {
  if (typeof value !== 'string' || /[\s\\#\p{Cc}]/u.test(value)) throw new Error();
  const match = /^postgres(?:ql)?:\/\/([^:@/?]+):([^:@/?]+)@(127\.0\.0\.1|\[::1\]):([1-9][0-9]{0,4})\/([a-z0-9_]+)\?sslmode=(verify-full|disable)$/.exec(value);
  if (!match) throw new Error();
  const [, rawUser, , address, portText, database, mode] = match;
  const url = new URL(value);
  if (!database || url.pathname !== '/' + database || url.hostname !== address ||
      url.port !== portText || url.searchParams.get('sslmode') !== mode) throw new Error();
  const user = decode(url.username);
  const password = decode(url.password);
  const host = address === '[::1]' ? '::1' : '127.0.0.1';
  return { target: { host, port: Number(portText), database, user, password }, rawUser, mode };
}

// Trust a local administrative decision, never a path or a grant supplied by the URL.
const approvalDirectory = '/etc/it-notifier';

function readCertificate(path: string): string {
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile() || stat.size < 1 || stat.size > 16384) throw new Error();
    return readFileSync(fd, 'utf8');
  } finally {
    closeSync(fd);
  }
}

function certificate(file: string) {
  const pem = readCertificate(file);
  if (!/^-----BEGIN CERTIFICATE-----\r?\n[A-Za-z0-9+/=\r\n]+\r?\n-----END CERTIFICATE-----\s*$/.test(pem)) {
    throw new Error();
  }
  const cert = new X509Certificate(pem);
  // OpenSSL may consume only the first DER object in a PEM envelope.
  const body = pem.split(/\r?\n/).slice(1).join('').split('-----END CERTIFICATE-----')[0];
  if (body !== cert.raw.toString('base64')) throw new Error();
  return { cert, pem };
}

function timestamp(value: unknown) {
  if (typeof value !== 'string') throw new Error();
  const time = Date.parse(value);
  if (!Number.isFinite(time) || new Date(time).toISOString() !== value) throw new Error();
  return time;
}

// Used by the offline administrator too. No driver or runtime credentials are needed.
export function validateGrant(snapshot: string, purpose: Purpose, env?: RuntimeEnvironment) {
  const grant: Record<string, unknown> = JSON.parse(snapshot);
  // One compact object: reject duplicate fields hidden by JSON.parse, even
  // when the last occurrence would match the approved destination.
  if (!grant || typeof grant !== 'object' || Array.isArray(grant) ||
      snapshot.trim() !== JSON.stringify(grant) || typeof grant.approvedBy !== 'string' ||
      !/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/.test(grant.approvedBy)) throw new Error();
  const { servername, fingerprint, file, revision, caFile, caFingerprint } = grant;
  if (typeof caFile !== 'string' || !isAbsolute(caFile) || normalize(caFile) !== caFile ||
      !caFile.endsWith('.pem') || caFile === file || typeof caFingerprint !== 'string' ||
      !/^(?:[A-F0-9]{2}:){31}[A-F0-9]{2}$/.test(caFingerprint) || caFingerprint === fingerprint) throw new Error();
  if (typeof servername !== 'string' || typeof fingerprint !== 'string' ||
      typeof file !== 'string' || typeof revision !== 'string') throw new Error();
  if (!servername || servername.length > 253 || isIP(servername) ||
      !servername.split('.').every(label => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(label)) ||
      !fingerprint || !/^(?:[A-F0-9]{2}:){31}[A-F0-9]{2}$/.test(fingerprint) ||
      !file || !isAbsolute(file) || normalize(file) !== file || !file.endsWith('.pem') ||
      !revision || !/^[a-f0-9]{40}(?:[a-f0-9]{24})?$/.test(revision)) throw new Error();

  const operation = grant.operation;
  let capability: Capability | undefined;
  if (operation !== 'readiness') {
    const { namespace, manifestSha256 } = grant;
    if ((operation !== 'snapshot-read' && operation !== 'monitoring-write') ||
        operation !== (purpose === 'api' ? 'snapshot-read' : 'monitoring-write') ||
        !validNamespace(namespace) || typeof manifestSha256 !== 'string' ||
        !/^[a-f0-9]{64}$/.test(manifestSha256)) throw new Error();
    capability = { operation, namespace, manifestSha256 };
  }
  const expected = {
    operation, ...(capability ?? {}), profile: 'persistent-local', purpose, host: '127.0.0.1', port: 5432,
    database: 'it_notifier', user: roles[purpose],
  };
  const fields = ['approvedBy', 'validFrom', 'validUntil', 'approvalId', 'generation',
    'servername', 'fingerprint', 'file', 'revision', 'caFile', 'caFingerprint'];
  if (Object.entries(expected).some(([key, value]) => grant[key] !== value) ||
      !fields.every(key => Object.hasOwn(grant, key)) ||
      Object.keys(grant).length !== Object.keys(expected).length + fields.length) throw new Error();
  const start = timestamp(grant.validFrom);
  const end = timestamp(grant.validUntil);
  if (Date.now() < start || Date.now() >= end) throw new Error();

  if (env && (env.DB_RUNTIME_REVISION !== revision || env.DB_TLS_SERVERNAME !== servername ||
      env.DB_TLS_CA_FILE !== caFile || env.DB_TLS_CA_SHA256 !== caFingerprint ||
      env.DB_TLS_CERT_SHA256 !== fingerprint || env.DB_TLS_CERT_FILE !== file)) throw new Error();
  const { cert } = certificate(file);
  const { cert: ca, pem } = certificate(caFile);
  if (!ca.ca || cert.ca || !ca.verify(ca.publicKey) || ca.fingerprint256 !== caFingerprint ||
      !cert.checkIssued(ca) || !cert.verify(ca.publicKey) || !cert.checkIP('127.0.0.1') ||
      !cert.keyUsage?.includes('1.3.6.1.5.5.7.3.1')) throw new Error();
  if (cert.fingerprint256 !== fingerprint ||
      !cert.checkHost(servername, { subject: 'never', wildcards: false })) throw new Error();

  const certStart = Math.max(cert.validFromDate.getTime(), ca.validFromDate.getTime());
  const certEnd = Math.min(cert.validToDate.getTime(), ca.validToDate.getTime());
  const now = Date.now();
  if (!(certStart <= now && now <= certEnd)) throw new Error();
  return { capability, servername, fingerprint, file, caFile, caFingerprint, revision, start, end, pem, certStart, certEnd };
}

function persistentPolicy(env: RuntimeEnvironment, purpose: Purpose) {
  // Require the operator to select the process-specific file independently
  // of the connection URL. Never follow an arbitrary path from the environment.
  const pathKey = purpose === 'api' ? 'DB_API_AUTHORIZATION_FILE' : 'DB_WORKER_AUTHORIZATION_FILE';
  const approvalFile = env[pathKey];
  if (approvalFile !== approvalDirectory + '/' + purpose + '.json') throw new Error();

  const snapshot = store.readApproval(purpose);
  const { capability, servername, fingerprint, file, caFile, caFingerprint, revision, start, end, pem, certStart, certEnd } =
    validateGrant(snapshot, purpose, env);
  // Never adopt a renewed grant or a different pin into an already constructed pool.
  let revoked = false;
  function assertAccess() {
    try {
      assertCleanEnvironment(env);
      if (revoked || env[pathKey] !== approvalFile) throw new Error();
      const current = store.readApproval(purpose);
      const now = Date.now();
      if (current !== snapshot || env.RUNTIME_PROFILE !== 'persistent-local' ||
          env.DB_RUNTIME_REVISION !== revision || env.DB_TLS_SERVERNAME !== servername ||
          env.DB_TLS_CA_FILE !== caFile || env.DB_TLS_CA_SHA256 !== caFingerprint ||
      env.DB_TLS_CERT_SHA256 !== fingerprint || env.DB_TLS_CERT_FILE !== file ||
          !(start <= now && now < end && certStart <= now && now <= certEnd)) throw new Error();
    } catch {
      // Restoring the previous file must not silently revive this pool.
      revoked = true;
      throw new Error('Database access denied.');
    }
  }

  assertAccess();
  const ssl = {
    ca: pem, servername, minVersion: 'TLSv1.2' as const, rejectUnauthorized: true as const,
    checkServerIdentity(name: string, peer: PeerCertificate) {
      try {
        assertAccess();
        if (name === servername && !checkServerIdentity(servername, peer) &&
            !checkServerIdentity('127.0.0.1', peer) && peer.fingerprint256 === fingerprint) return undefined;
      } catch {
        // The TLS callback must return an error, even on local authorisation failure.
      }
      return new Error('Database TLS verification failed.');
    },
  };
  return { ssl, assertAccess, capability };
}

export function prepareConnection(databaseUrl: string, env: RuntimeEnvironment, purpose?: Purpose) {
  assertCleanEnvironment(env);
  try {
    const { target, rawUser, mode } = parseConnection(databaseUrl);
    if (env.RUNTIME_PROFILE === 'isolated-test') {
      // The opt-in lives in the harness. It does not forward its flag to child processes.
      if (!/^it_notifier_test_[a-z0-9_]{1,40}$/.test(target.database) ||
          [roles.api, roles.worker, 'it_notifier_monitor'].includes(target.user.trim().toLowerCase())) {
        throw new Error();
      }
      if (env.DB_API_AUTHORIZATION_FILE !== undefined || env.DB_WORKER_AUTHORIZATION_FILE !== undefined) {
        throw new Error();
      }
      const ssl = mode === 'disable' ? false as const : { rejectUnauthorized: true as const };
      return { options: { ...target, ssl }, capability: undefined, assertAccess: () => assertCleanEnvironment(env) };
    }

    if (env.RUNTIME_PROFILE !== 'persistent-local' || (purpose !== 'api' && purpose !== 'worker') ||
        target.host !== '127.0.0.1' || target.port !== 5432 || target.database !== 'it_notifier' ||
        rawUser !== roles[purpose] || target.user !== roles[purpose] || mode !== 'verify-full') {
      throw new Error();
    }
    const { ssl, assertAccess, capability } = persistentPolicy(env, purpose);
    return { options: { ...target, ssl }, assertAccess, capability };
  } catch {
    throw new Error('PostgreSQL connection configuration is invalid.');
  }
}

export function connectionOptions(databaseUrl: string, env: RuntimeEnvironment) {
  return prepareConnection(databaseUrl, env).options;
}
