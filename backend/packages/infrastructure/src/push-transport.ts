import { createCipheriv, createDecipheriv, createHmac, createECDH, ECDH, randomBytes } from 'node:crypto';
import { lookup } from 'node:dns/promises';
import { request } from 'node:https';
import { BlockList } from 'node:net';
import { generateRequestDetails } from 'web-push';
import { pushMessage, PushFailure, type PushSender } from '@it-notifier/application';
import type { BrowserSubscription, PushIcon, PushType } from '@it-notifier/contracts';

export function decodeKey(value: string, size: number) {
  const bytes = Buffer.from(value, 'base64url');
  if (bytes.length !== size || bytes.toString('base64url') !== value) throw new PushFailure(400);
  return bytes;
}
export function publicPoint(value: string) {
  try {
    const point = decodeKey(value, 65);
    if (point[0] === 4 && ECDH.convertKey(point, 'prime256v1').equals(point)) return value;
  } catch { /* Reject without revealing any input. */ }
  throw new PushFailure(400);
}

export function checkSubscription(s: BrowserSubscription) {
  let url: URL;
  try { url = new URL(s.endpoint); } catch { throw new PushFailure(400); }
  const host = url.hostname;
  // Mozilla Autopush publishes /wpush/ endpoints. Keep its registration
  // and management routes outside the sender's allow-list.
  const autopush = host === 'updates.push.services.mozilla.com' &&
    /^\/wpush\/v[12]\/[A-Za-z0-9_-]+={0,2}$/.test(url.pathname) && !url.href.includes('?');
  const allowed = autopush || host === 'fcm.googleapis.com' || host === 'web.push.apple.com' ||
    /^[a-z0-9-]+\.notify\.windows\.com$/.test(host);
  if (!allowed || url.protocol !== 'https:' || url.username || url.password || url.port || url.href.includes('#') ||
    url.href !== s.endpoint || url.pathname === '/' || s.endpoint.length > 2048) throw new PushFailure(400);
  publicPoint(s.keys.p256dh);
  decodeKey(s.keys.auth, 16);
  return url;
}

export function pushVault(secret: string, index: string, version: string) {
  const key = decodeKey(secret, 32);
  const mac = decodeKey(index, 32);
  if (secret === index || !/^[a-z0-9_-]{1,24}$/.test(version)) throw new Error('Invalid vault configuration.');
  const digest = (value: string) => createHmac('sha256', mac).update(value).digest('hex');
  const aad = (scope: string, owner: string, hash: string) => Buffer.from(JSON.stringify([version, scope, owner, hash]));
  return {
    seal(scope: string, owner: string, s: BrowserSubscription) {
      checkSubscription(s);
      const hash = digest(s.endpoint);
      const text = JSON.stringify({ endpoint: s.endpoint, keys: { auth: s.keys.auth, p256dh: s.keys.p256dh } });
      const iv = randomBytes(12);
      const cipher = createCipheriv('aes-256-gcm', key, iv);
      cipher.setAAD(aad(scope, owner, hash));
      const body = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()]);
      return { hash, material: digest(text), sealed: version + '.' + Buffer.concat([iv, cipher.getAuthTag(), body]).toString('base64url') };
    },
    open(scope: string, owner: string, hash: string, sealed: string): BrowserSubscription {
      if (!sealed.startsWith(version + '.')) throw new Error('Unknown subscription key.');
      const bytes = Buffer.from(sealed.slice(version.length + 1), 'base64url');
      const cipher = createDecipheriv('aes-256-gcm', key, bytes.subarray(0, 12));
      cipher.setAAD(aad(scope, owner, hash));
      cipher.setAuthTag(bytes.subarray(12, 28));
      const result = JSON.parse(Buffer.concat([cipher.update(bytes.subarray(28)), cipher.final()]).toString()) as BrowserSubscription;
      checkSubscription(result);
      if (digest(result.endpoint) !== hash) throw new Error('Invalid subscription.');
      return result;
    },
  };
}

// Reject special-use IPv4 ranges and accept only global-unicast IPv6.
// Pin the checked address to this connection while retaining TLS hostname checks.
const blocked = new BlockList();
for (const subnet of ['0.0.0.0/8', '10.0.0.0/8', '100.64.0.0/10', '127.0.0.0/8', '169.254.0.0/16',
  '172.16.0.0/12', '192.0.0.0/24', '192.0.2.0/24', '192.88.99.0/24', '192.168.0.0/16',
  '198.18.0.0/15', '198.51.100.0/24', '203.0.113.0/24', '224.0.0.0/3']) {
  const [base, bits] = subnet.split('/');
  blocked.addSubnet(base!, Number(bits));
}
const globalV6 = new BlockList();
globalV6.addSubnet('2000::', 3, 'ipv6');
blocked.addSubnet('2001::', 23, 'ipv6');
blocked.addSubnet('2001:db8::', 32, 'ipv6');
blocked.addSubnet('2002::', 16, 'ipv6');
export function allowedAddress(address: string, family: number) {
  return family === 4 ? !blocked.check(address) :
    family === 6 && globalV6.check(address, 'ipv6') && !blocked.check(address, 'ipv6');
}

export function retrySeconds(value: string | undefined, now = Date.now()) {
  if (!value) return 0;
  const seconds = /^\d+$/.test(value) ? Number(value) : Math.ceil((Date.parse(value) - now) / 1000);
  return Number.isNaN(seconds) ? 0 : Math.min(900, Math.max(0, seconds));
}

// Project again at the network boundary. Structural typing cannot prevent
// callers from passing an object containing extra private properties.
export function wirePayload(type: PushType, id: string, icon?: PushIcon) {
  if (!/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(id)) throw new PushFailure(400);
  return JSON.stringify(pushMessage(id, type, icon));
}

// RFC 8292 section 2.1 allows an HTTPS contact instead of a personal email.
export function validVapidContact(subject: string) {
  if (/^mailto:[^\s@]+@[^\s@]+\.[^\s@]+$/.test(subject)) return true;
  const url = URL.parse(subject);
  return url?.protocol === 'https:' && url.href === subject && !url.username &&
    !url.password && !url.search && !url.hash;
}

export function webPushSender(publicKey: string, privateKey: string, subject: string): PushSender {
  const pair = createECDH('prime256v1');
  pair.setPrivateKey(decodeKey(privateKey, 32));
  if (pair.getPublicKey('base64url') !== publicPoint(publicKey) || !validVapidContact(subject)) {
    throw new Error('Invalid VAPID settings.');
  }
  return async ({ subscription, ttl, type }, message) => {
    const target = checkSubscription(subscription);
    const details = generateRequestDetails(subscription, wirePayload(type, message.id, message.version === 2 ? message.icon : undefined), {
      TTL: Math.min(900, ttl), contentEncoding: 'aes128gcm', urgency: 'high', topic: message.id.replaceAll('-', ''),
      vapidDetails: { publicKey, privateKey, subject },
    });
    return new Promise((resolve, reject) => {
      const req = request(target, {
        method: 'POST', headers: details.headers, agent: false, rejectUnauthorized: true,
        signal: AbortSignal.timeout(10000), ...{ autoSelectFamily: false },
        lookup(host, _, done) {
          void lookup(host, { all: true }).then(rows => {
            const safe = rows.find(r => allowedAddress(r.address, r.family));
            if (!safe) throw new Error();
            done(null, safe.address, safe.family);
          }).catch(() => done(new Error('Provider unavailable.'), '', 4));
        },
      }, response => {
        // Never follow redirects or log a provider response, endpoint or key.
        const status = response.statusCode ?? 503;
        const retryAfter = retrySeconds(response.headers['retry-after']);
        response.destroy();
        resolve({ status, retryAfter });
      });
      req.once('error', () => reject(new Error('Push transport failed.')));
      req.end(details.body);
    });
  };
}
