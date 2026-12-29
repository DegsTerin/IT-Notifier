import { projectSnapshot, readJson } from './snapshot.js';
const pages = 'https://degsterin.github.io';
const customPages = 'https://it-notifier.degsterin.com';
const customApi = 'https://it-notifier-api.degsterin.com';
const legacyApi = 'https://it-notifier-api.degsterin.workers.dev';
const routes = new Map([
  ['/health/live', 'GET'],
  ['/api/v1/monitoring/snapshot', 'GET'],
  ['/api/v1/auth/device/start', 'POST'],
  ['/api/v1/auth/device/poll', 'POST'],
  ['/api/v1/auth/logout', 'POST'],
]);
const allowedHeaders = new Set(['authorization', 'content-type']);
const opaque = value => typeof value === 'string' && /^[\w-]{43}$/.test(value);

function project(path, status, body) {
  if (path === '/health/live' && status === 200 && body.status === 'live') return { status: 'live' };
  if (path === '/api/v1/monitoring/snapshot' && status === 200) return projectSnapshot(body);
  const { transaction, userCode, verificationUri, interval, session, expiresAt } = body;
  if (path.endsWith('/device/start') && status === 200 && opaque(transaction)
      && typeof userCode === 'string' && /^[A-Z0-9]{4}-[A-Z0-9]{4}$/.test(userCode)
      && verificationUri === 'https://github.com/login/device' && Number.isSafeInteger(expiresAt)
      && Number.isSafeInteger(interval) && interval > 0) {
    return { transaction, userCode, verificationUri, interval, expiresAt };
  }
  if (path.endsWith('/device/poll')) {
    if (status === 202 && Number.isSafeInteger(interval) && interval > 0) return { interval };
    if (status === 200 && opaque(session) && Number.isSafeInteger(expiresAt)) return { session, expiresAt };
  }
  throw new Error();
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const path = url.pathname;
    const method = routes.get(path);
    const headers = { 'Cache-Control': 'no-store', Vary: 'Origin' };
    const empty = status => new Response(null, { status, headers });
    const denied = status => Response.json({ error: 'request-failed' }, { status, headers });
    if (!method || url.href !== url.origin + path ||
        (request.method !== method && request.method !== 'OPTIONS')) return empty(404);
    // The new domain only serves the two public reads. Preserve the old
    // authentication surface on the existing host for legacy callers.
    if (url.origin !== legacyApi && !(url.origin === customApi && method === 'GET')) return empty(404);
    const origin = request.headers.get('Origin');
    if (origin !== pages && !(origin === customPages && method === 'GET')) return empty(403);
    headers['Access-Control-Allow-Origin'] = origin;
    if (request.method === 'OPTIONS') {
      const names = request.headers.get('Access-Control-Request-Headers');
      if (request.headers.get('Access-Control-Request-Method') !== method ||
          (names && names.split(',').some(name => !allowedHeaders.has(name.trim().toLowerCase())))) return empty(403);
      headers['Access-Control-Allow-Methods'] = method;
      headers['Access-Control-Allow-Headers'] = 'Authorization, Content-Type';
      headers.Vary = 'Origin, Access-Control-Request-Method, Access-Control-Request-Headers';
      return empty(204);
    }
    // Workers may supply a non-null, empty stream for a bodyless POST.
    // Never forward that stream or trust Content-Length alone.
    if (request.body !== null) {
      if (request.method !== 'POST' || Number(request.headers.get('Content-Length') ?? 0) !== 0) {
        return denied(400);
      }
      const reader = request.body.getReader();
      let timer;
      try {
        const { done } = await Promise.race([
          reader.read(),
          new Promise(resolve => { timer = setTimeout(() => resolve({ done: false }), 1000); }),
        ]);
        if (!done) return denied(400);
      } catch {
        return denied(400);
      } finally {
        clearTimeout(timer);
        void reader.cancel().catch(() => {});
      }
    }
    const upstream = { Origin: origin };
    // PUBLIC: /api/v1/monitoring/snapshot does not require Bearer token
    const isPublicSnapshot = path === '/api/v1/monitoring/snapshot' && method === 'GET';
    if (!isPublicSnapshot && path !== '/health/live' && !path.endsWith('/device/start')) {
      const bearer = request.headers.get('Authorization');
      if (!bearer || !/^Bearer [\w-]{43}$/.test(bearer)) return denied(401);
      upstream.Authorization = bearer;
    }
    try {
      const result = await env.API.fetch('http://localhost' + path, {
        method, headers: upstream, redirect: 'manual', signal: AbortSignal.timeout(4200),
      });
      if (path.endsWith('/logout') && result.status === 204) return empty(204);
      if (!result.ok) {
        await result.body?.cancel();
        if (path === '/health/live') return empty(503);
        return denied([400, 401, 403, 404, 429].includes(result.status) ? result.status : 503);
      }
      const limit = path === '/health/live' ? 256 : path.endsWith('/snapshot') ? 16_384 : 1024;
      const data = project(path, result.status, await readJson(result, limit));
      if (new TextEncoder().encode(JSON.stringify(data)).length > limit) return denied(503);
      return Response.json(data, { status: result.status, headers });
    } catch {
      return denied(503);
    }
  },
};
