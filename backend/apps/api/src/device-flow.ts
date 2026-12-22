import { randomBytes } from 'node:crypto';
import type { RuntimeEnvironment } from '@it-notifier/infrastructure';

const verificationUri = 'https://github.com/login/device';
const opaque = () => randomBytes(32).toString('base64url');
const fail = (status: number, error: string) => ({ status, body: { error } });
const unavailable = () => fail(503, 'authentication-unavailable');
const limited = () => fail(429, 'rate-limited');
const expired = () => fail(401, 'expired');
interface Transaction {
  code: string;
  expires: number;
  next: number;
  interval: number;
  busy: boolean;
}

function budget(limit: number) {
  const hits: number[] = [];
  return (now: number) => {
    while (hits.length && hits[0]! <= now - 60_000) hits.shift();
    if (hits.length >= limit) return false;
    hits.push(now);
    return true;
  };
}

export function deviceFlow(env: RuntimeEnvironment, request = fetch, now = Date.now) {
  const client = env.GITHUB_OAUTH_CLIENT_ID ?? '';
  const owner = env.GITHUB_ALLOWED_USER_ID ?? '';
  const secret = env.GITHUB_OAUTH_CLIENT_SECRET;
  const configured = /^[a-zA-Z0-9_-]{1,100}$/.test(client) &&
    /^[1-9][0-9]{0,15}$/.test(owner) && Number.isSafeInteger(Number(owner)) &&
    (secret === undefined || !!secret.trim());
  const pending = new Map<string, Transaction>();
  const sessions = new Map<string, number>();
  const canStart = budget(5);
  const canPoll = budget(60);
  const base = { 'User-Agent': 'IT-Notifier', Accept: 'application/json' };
  function prune() {
    const time = now();
    for (const [key, item] of pending) if (time >= item.expires) pending.delete(key);
    for (const [key, expires] of sessions) if (time >= expires) sessions.delete(key);
  }

  async function github(url: string, options: RequestInit, signal: AbortSignal) {
    const response = await request(url, { ...options, signal, redirect: 'error', credentials: 'omit' });
    if (!response.ok) throw new Error('Provider unavailable.');
    const result: unknown = await response.json();
    if (!result || typeof result !== 'object' || Array.isArray(result)) throw new Error('Provider response invalid.');
    return result as Record<string, unknown>;
  }

  async function start() {
    prune();
    if (!configured) return unavailable();
    const started = now();
    if (!canStart(started) || pending.size >= 12) return limited();
    try {
      const data = await github('https://github.com/login/device/code', {
        method: 'POST', headers: base, body: new URLSearchParams({ client_id: client }),
      }, AbortSignal.timeout(3000));
      const { device_code, user_code, interval, expires_in } = data;
      if (typeof device_code !== 'string' || !device_code || typeof user_code !== 'string' ||
          !/^[A-Z0-9]{4}-[A-Z0-9]{4}$/.test(user_code) || data.verification_uri !== verificationUri ||
          typeof interval !== 'number' || !Number.isSafeInteger(interval) || interval < 1 || interval > 900 ||
          typeof expires_in !== 'number' || !Number.isSafeInteger(expires_in) || expires_in < 1) return unavailable();
      const transaction = opaque();
      const expires = started + Math.min(900, expires_in) * 1000;
      if (now() >= expires) return expired();
      pending.set(transaction, { code: device_code, expires, next: now() + interval * 1000, interval, busy: false });
      return { status: 200, body: { transaction, userCode: user_code, verificationUri, interval, expiresAt: expires } };
    } catch { return unavailable(); }
  }

  async function identify(token: string, signal: AbortSignal) {
    try {
      const user = await github('https://api.github.com/user', {
        headers: { ...base, Authorization: 'Bearer ' + token },
      }, signal);
      return Number.isSafeInteger(user.id) && String(user.id) === owner;
    } finally {
      // Revoke this individual OAuth token, including on a rejected identity.
      if (secret) {
        const response = await request('https://api.github.com/applications/' + client + '/token', {
          method: 'DELETE', redirect: 'error', signal: AbortSignal.timeout(1200),
          headers: { ...base, 'Content-Type': 'application/json',
            Authorization: 'Basic ' + Buffer.from(client + ':' + secret).toString('base64') },
          body: JSON.stringify({ access_token: token }),
        });
        if (response.status !== 204) throw new Error('Token disposal failed.');
      }
    }
  }

  async function poll(key: string) {
    prune();
    if (!configured) return unavailable();
    if (!canPoll(now())) return limited();
    const tx = pending.get(key);
    if (!tx) return expired();
    if (tx.busy || now() < tx.next) return limited();
    tx.busy = true;
    const signal = AbortSignal.timeout(2800);
    try {
      const result = await github('https://github.com/login/oauth/access_token', {
        method: 'POST', headers: base, body: new URLSearchParams({
          client_id: client, device_code: tx.code, grant_type: 'urn:ietf:params:oauth:grant-type:device_code',
        }),
      }, signal);
      if (result.error === 'authorization_pending' || result.error === 'slow_down') {
        if (result.error === 'slow_down') {
          const requested = result.interval;
          tx.interval = Math.max(tx.interval + 5, typeof requested === 'number' &&
            Number.isSafeInteger(requested) && requested > 0 ? requested : 0);
        }
        tx.next = now() + tx.interval * 1000;
        if (now() >= tx.expires) { pending.delete(key); return expired(); }
        return { status: 202, body: { interval: tx.interval } };
      }
      pending.delete(key);
      if (result.error === 'expired_token') return expired();
      if (result.error === 'access_denied') return fail(403, 'denied');
      if (typeof result.access_token !== 'string' || !result.access_token) return unavailable();
      const accepted = await identify(result.access_token, signal);
      if (!accepted) return fail(403, 'denied');
      if (now() >= tx.expires) return expired();
      const session = opaque();
      const expiresAt = now() + 1_800_000;
      sessions.set(session, expiresAt);
      return { status: 200, body: { session, expiresAt } };
    } catch {
      pending.delete(key);
      return unavailable();
    } finally { tx.busy = false; }
  }

  return {
    start, poll,
    authorised(key: string) { prune(); return configured && sessions.has(key); },
    logout(key: string) { prune(); return sessions.delete(key); },
  };
}
