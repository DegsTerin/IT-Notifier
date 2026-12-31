// Only the private bridge and loopback preview call Loki. Never relay its response body or headers.
async function probe(request, budget) {
  const signal = AbortSignal.any([budget, AbortSignal.timeout(2500)]);
  try {
    const result = await request('http://127.0.0.1:3100/ready', {
      method: 'GET', credentials: 'omit', redirect: 'error', cache: 'no-store', signal,
    });
    if (result.status !== 200 || result.headers.get('content-type')?.split(';')[0] !== 'text/plain') {
      await result.body?.cancel();
      signal.throwIfAborted();
      return result.status === 503 ? 'DOWN' : 'UNKNOWN';
    }
    // The local endpoint returns "ready" with a trailing newline. Reject unrelated responses.
    const reader = result.body.getReader();
    let text = '';
    const decoder = new TextDecoder();
    for (;;) {
      const {done, value} = await reader.read();
      signal.throwIfAborted();
      if (done) return text.trim() === 'ready' ? 'UP' : 'UNKNOWN';
      if (text.length + value.length > 64) {
        await reader.cancel();
        return 'UNKNOWN';
      }
      text += decoder.decode(value);
    }
  } catch (error) {
    // A refused connection to the fixed local listener confirms it cannot serve requests.
    if (!signal.aborted && error?.cause?.code === 'ECONNREFUSED') return 'DOWN';
  }
  return 'UNKNOWN';
}

// Share a single result per V2 cycle across tabs and manual refreshes.
export function createLokiCheck(request = fetch) {
  let latest = 0;
  let pending;
  return (checkedAt, budget) => {
    const at = Date.parse(checkedAt);
    const age = Date.now() - at;
    if (!Number.isFinite(at) || at < latest || age < 0 || age >= 45000) return null;
    if (at > latest) {
      latest = at;
      pending = probe(request, budget).then(status => ({
        checkedAt, status, observedAt: new Date().toISOString(),
      }));
    }
    return pending;
  };
}
