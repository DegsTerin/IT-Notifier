const pages = 'https://degsterin.github.io';

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const headers = { 'Cache-Control': 'no-store', Vary: 'Origin' };
    if (request.method !== 'GET' || url.pathname !== '/health/live' || url.search) {
      return new Response(null, { status: 404, headers });
    }
    if (request.headers.get('Origin') !== pages) {
      return new Response(null, { status: 403, headers });
    }
    headers['Access-Control-Allow-Origin'] = pages;
    // Use a fixed VPC destination. Never relay user headers, cookies or credentials.
    try {
      const result = await env.API.fetch('http://localhost/health/live', {
        headers: { Origin: pages },
        redirect: 'manual',
        signal: AbortSignal.timeout(3500),
      });
      if (result.status === 200 && result.headers.get('Content-Type')?.split(';')[0] === 'application/json'
          && Number(result.headers.get('Content-Length') ?? Infinity) <= 256
          && (await result.json())?.status === 'live') {
        return Response.json({ status: 'live' }, { headers });
      }
      await result.body?.cancel();
    } catch {
      // A tunnel or origin failure never counts as a successful probe.
    }
    return new Response(null, { status: 503, headers });
  },
};
