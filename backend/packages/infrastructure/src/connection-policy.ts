import { isIP } from 'node:net';
import { URL } from 'node:url';
import type { RuntimeEnvironment } from './runtime-config.js';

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

function parseConnection(value: string, isolated: boolean) {
  if (typeof value !== 'string' || /[\s\\#\p{Cc}]/u.test(value)) throw new Error();
  // Require one authority and one raw path segment before URL normalisation.
  if (!/^postgres(?:ql)?:\/\/[^/?@]+@[^/?@]+\/[^/?]+\?sslmode=(verify-full|disable)$/i.test(value)) {
    throw new Error();
  }
  const url = new URL(value);
  const user = decode(url.username);
  const password = decode(url.password);
  const database = decode(url.pathname.slice(1));
  if (database.trim().toLowerCase() === 'it_notifier' || /[%/\\]/.test(database)) throw new Error();

  const host = url.hostname.startsWith('[') ? url.hostname.slice(1, -1) : url.hostname;
  const port = Number(url.port);
  if (!host || port < 1 || port > 65535) throw new Error();
  if (!isIP(host) && !/^[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?$/i.test(host)) throw new Error();
  const mode = url.searchParams.get('sslmode');
  if (mode !== 'verify-full' && mode !== 'disable') throw new Error();
  const loopback = host === '127.0.0.1' || host === '::1';
  if (mode === 'disable' && (!isolated || !loopback)) throw new Error();
  return { host, port, database, user, password, ssl: mode === 'disable' ? false as const : { rejectUnauthorized: true as const } };
}

export function connectionOptions(databaseUrl: string, env: RuntimeEnvironment) {
  assertCleanEnvironment(env);
  try {
    return parseConnection(databaseUrl, env.RUNTIME_PROFILE === 'isolated-test');
  } catch {
    throw new Error('PostgreSQL connection configuration is invalid.');
  }
}
