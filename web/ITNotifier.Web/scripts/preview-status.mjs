// Local preview of the public dashboard using the lab's existing Fastify API.
// Only these two read models are available. No caller headers reach Fastify.
import { preview } from 'vite';
import { createLokiCheck } from '../../../ops/cloudflare/loki-readiness.mjs';
import { projectSnapshot, readJson } from '../../../ops/cloudflare/worker/snapshot.js';

const host = '127.0.0.1';
const checkLoki = process.argv.includes('--loki') ? createLokiCheck() : null;
const port = checkLoki ? 4176 : 4175;
const live = '/health/live';
const snapshot = '/api/v1/monitoring/snapshot';

const server = await preview({
  preview: {host, port, strictPort:true, cors:false},
  plugins: [{
    name:'local-status-preview',
    configurePreviewServer(server) {
      server.middlewares.use(async (req,res,next) => {
        if (req.headers.host !== host+':'+port || req.socket.remoteAddress !== host) {
          res.writeHead(403).end();
          return;
        }
        if (!req.url.startsWith('/health/') && !req.url.startsWith('/api/')) return next();
        if (req.method !== 'GET' || ![live,snapshot].includes(req.url) ||
            req.headers['sec-fetch-site'] !== 'same-origin' || req.headers.authorization || req.headers.cookie) {
          res.writeHead(403).end();
          return;
        }
        res.setHeader('Cache-Control','no-store');
        res.setHeader('Content-Type','application/json');
        try {
          const budget = AbortSignal.timeout(4000);
          const result = await fetch('http://127.0.0.1:41828'+req.url,{
            redirect:'error', credentials:'omit', signal:budget,
          });
          if (result.status !== 200) throw new Error();
          const data = await readJson(result,16384);
          if (req.url === live && data.status !== 'live') throw new Error();
          const body = req.url === live ? {status:'live'} : projectSnapshot(data);
          if (checkLoki && req.url === snapshot) body.loki = await checkLoki(body.checkedAt, budget);
          res.end(JSON.stringify(body));
        } catch {
          res.writeHead(503).end('{}');
        }
      });
    },
  }],
});
server.printUrls();
