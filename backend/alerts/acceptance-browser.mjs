// Optional acceptance run. Build into a temporary directory, serve only from
// intercepted browser requests and use Fastify injection for the private API.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runInNewContext } from 'node:vm';

const root=fileURLToPath(new URL('../../web/ITNotifier.Web/',import.meta.url));
const web=createRequire(join(root,'package.json'));

// Run the actual click handler with a simulated OS event and no open clients.
// The destination is then loaded by Chromium using the production React bundle.
async function destination(origin,data,app) {
  const listeners={};
  let opened,task;
  const self={
    registration:{scope:origin+'/'},
    addEventListener:(type,listener)=>{listeners[type]=listener;},
    clients:{matchAll:async()=>[],openWindow:async url=>{opened=url;}},
    fetch:async(url,options)=>{
      const result=await app.inject({method:'POST',url:new URL(url).pathname,
        headers:{origin,host:new URL(origin).host,cookie:'fixture=0','sec-fetch-site':'same-origin',
          'content-type':'application/json'},payload:options.body});
      return {ok:result.statusCode===200};
    },
  };
  runInNewContext(await readFile(join(root,'public/push-events.js'),'utf8'),{self,URL,AbortSignal});
  listeners.notificationclick({notification:{data,close(){}},waitUntil:promise=>{task=promise;}});
  await task;
  assert.equal(opened,origin+'/#'+(data.noticeId?'incident/'+data.noticeId:'notification/'+data.id));
  return opened;
}

export async function verifyBrowser({app,origin,history}) {
  const {chromium}=web('playwright');
  const dir=await mkdtemp(join(tmpdir(),'it-notifier-private-'));
  let browser;
  try {
    execFileSync(process.execPath,[join(root,'node_modules/vite/bin/vite.js'),'build','--outDir',dir],
      {cwd:root,env:{...process.env,VITE_PRIVATE_NOTIFICATIONS_ORIGIN:origin},stdio:'pipe'});
    browser=await chromium.launch({headless:true});
    const context=await browser.newContext({serviceWorkers:'block'});
    await context.addCookies([{name:'fixture',value:'0',url:origin,secure:true,httpOnly:true}]);
    const errors=[];
    let denied=false;
    async function intercept(route) {
      const req=route.request();
      const {pathname,origin:target}=new URL(req.url());
      if (target!==origin) return route.abort();
      if (pathname.startsWith('/api/v1/private/notifications/')) {
        const headers=await req.allHeaders();
        // Playwright intercepts before Chrome adds Fetch Metadata. Derive the
        // simulated header only after checking both the frame and request.
        assert.equal(new URL(req.frame().url()).origin,origin);
        assert.equal(headers.origin,origin);
        const result=await app.inject({method:req.method(),url:pathname,payload:req.postData(),
          headers:{host:new URL(origin).host,origin:headers.origin,...(headers.cookie && {cookie:headers.cookie}),
            'sec-fetch-site':headers['sec-fetch-site'] ?? 'same-origin','content-type':headers['content-type']}});
        if (result.statusCode!==200 && !(denied && result.statusCode===401)) errors.push([pathname,result.statusCode]);
        return route.fulfill({status:result.statusCode,contentType:'application/json',body:result.body});
      }
      if (pathname!=='/' && !/^\/(?:[a-zA-Z0-9_-]+\/)*[a-zA-Z0-9_.-]+\.(?:js|css|svg|ico|png|woff2|webmanifest)$/.test(pathname))
        return route.abort();
      return route.fulfill({path:join(dir,pathname==='/'?'index.html':pathname)});
    }
    await context.route('**/*',route=>intercept(route).catch(error=>{
      errors.push(error.message);
      return route.abort().catch(()=>{});
    }));
    const page=await context.newPage();
    page.on('pageerror',error=>errors.push(error.message));
    page.on('console',msg=>{
      if(msg.type()==='error' && !(denied && msg.text().includes('401'))) errors.push(msg.text().slice(0,140));
    });
    const loki=history.find(row=>row.name==='Grafana Loki');
    const sql=history.find(row=>row.name==='Microsoft SQL Server');
    for(const [width,height,entry,data,label] of [
      [1440,900,loki,{noticeId:loki.noticeId},'Grafana Loki'],
      [390,844,sql,{id:sql.noticeId},'Microsoft SQL Server 2025'],
    ]) {
      await page.setViewportSize({width,height});
      await page.goto(await destination(origin,data,app));
      const panel=page.getByRole('region',{name:'Incident details'});
      await panel.getByRole('heading',{name:label,exact:true}).waitFor({timeout:6000}).catch(error=>{
        assert.deepEqual(errors,[]);
        throw error;
      });
      assert.ok((await panel.innerText()).includes(entry.status));
      assert.equal(await page.evaluate(()=>location.hash),'');
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),width);
      const stored=await page.evaluate(()=>JSON.stringify([localStorage,sessionStorage]));
      assert.ok(!stored.includes(entry.noticeId) && !stored.includes(entry.detail));
      console.log('PASS Chromium',browser.version(),width,height,label,entry.status);
    }
    // Lose the cookie while the private detail is visible. The next feed
    // refresh must remove the detail and drop the previously loaded grant.
    denied=true;
    await context.clearCookies();
    const refused=page.waitForResponse(r=>r.url().endsWith('/incidents') && r.status()===401,{timeout:6000});
    await page.evaluate(()=>document.dispatchEvent(new Event('visibilitychange')));
    await refused;
    await page.getByRole('region',{name:'Incident details'}).waitFor({state:'detached',timeout:4000});
    assert.deepEqual(errors,[]);
    console.log('PASS session loss clears an open private incident.');
  } finally {
    await browser?.close();
    await rm(dir,{recursive:true,force:true});
  }
}
