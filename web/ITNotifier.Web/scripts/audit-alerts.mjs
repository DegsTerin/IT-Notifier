// Chromium DevTools injects events into the installed service worker.
// Capture browser display requests without sending to a provider or desktop.
import { randomUUID } from 'node:crypto';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { preview } from 'vite';
import { pushIcons } from '../../../backend/packages/contracts/dist/push.js';

const origin='http://127.0.0.1:41971';
const server=await preview({preview:{host:'127.0.0.1',port:41971,strictPort:true}});
let browser;
try {
  browser=await chromium.launch({headless:true});
  const context=await browser.newContext();
  await context.route('https://**',route=>route.abort());
  const page=await context.newPage();
  const client=await context.newCDPSession(page);
  let registrationId;
  client.on('ServiceWorker.workerRegistrationUpdated',({registrations})=>{
    for(const registration of registrations) if (registration.scopeURL===origin+'/IT-Notifier/' && !registration.isDeleted)
      registrationId=registration.registrationId;
  });
  await client.send('ServiceWorker.enable');
  await page.goto(origin+'/IT-Notifier/');
  await page.evaluate(async()=>{await navigator.serviceWorker.ready;});
  assert.ok(registrationId);
  const worker=context.serviceWorkers()[0];
  assert.ok(worker);
  await worker.evaluate(()=>{
    self.captured=new Map();
    self.registration.showNotification=async (title,options)=>{
      const {id}=options.data;
      const result=await fetch(options.icon);
      self.captured.set(id,{id,title,icon:options.icon,badge:options.badge,
        png:result.ok && result.headers.get('Content-Type')?.startsWith('image/png')});
    };
  });
  let count=0;
  for(const icon of pushIcons) {
    for(const [type,severity] of [['incident.critical','CRITICAL'],['incident.resolved',null]]) {
      const id=randomUUID();
      const data=JSON.stringify({id,type,severity,icon,version:2});
      await client.send('ServiceWorker.deliverPushMessage',{origin,registrationId,data});
      const report=await worker.evaluate(async id=>{
        for(let i=0;i<60;i++) {
          const item=self.captured.get(id);
          if (item) return item;
          await new Promise(resolve=>setTimeout(resolve,50));
        }
      },id);
      assert.equal(report?.id,id,'Missing browser notification for '+icon);
      assert.ok(report.png);
      assert.match(report.icon,/\/notifications\/(dark\/)?[a-z]+\.png$/);
      assert.match(report.badge,/\/pwa-192x192.png$/);
      assert.ok(report.title.endsWith(severity?' — Critical':' — Recovery'));
      count++;
    }
  }
  console.log('Chromium',browser.version(),count,'display requests intercepted with injected events.');
} finally {
  await browser?.close();
  await server.close();
}
