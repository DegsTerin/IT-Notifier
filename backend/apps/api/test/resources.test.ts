import { expect, it, vi } from 'vitest';
import { resourceApi } from '../src/resources.js';

it('only serves the exact loopback preview and never sends backend errors',async()=>{
  const read = vi.fn().mockResolvedValueOnce({active:[]}).mockRejectedValueOnce(new Error('private'));
  const app = resourceApi(read);
  try {
    const req = {url:'/api/v1/incidents',remoteAddress:'127.0.0.1',headers:{origin:'http://127.0.0.1:4173',host:'127.0.0.1:41839'}};
    for(const override of [{headers:{...req.headers,origin:'https://degsterin.github.io'}},
      {remoteAddress:'192.0.2.4'},{headers:{...req.headers,host:'other'}},{url:req.url+'?scope=other'}]) {
      expect((await app.inject({...req,...override})).statusCode).toBe(403);
    }
    expect(read).not.toHaveBeenCalled();
    const ok=await app.inject(req);
    expect(ok.statusCode).toBe(200);
    expect(ok.headers['cache-control']).toBe('no-store');
    const bad=await app.inject(req);
    expect(bad.statusCode).toBe(503);
    expect(bad.body).not.toContain('private');
  } finally { await app.close(); }
});
