// Web Push without dependencies: VAPID (RFC 8292) and aes128gcm payload encryption (RFC 8291), node:crypto only.
// Subscriptions live in the store (pushSubscriptions); the VAPID key pair in <dataDir>/vapid.json (mode 600).
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const DEFAULT_TITLE = 'リュウジ'; // the page's default name for him
const b64u = buf => Buffer.from(buf).toString('base64url');
const fromB64u = str => Buffer.from(String(str || ''), 'base64url');

// Push services the browsers use. Anything else is refused, so the server never posts to an address a client made up.
const PUSH_HOSTS = [/\.push\.apple\.com$/, /^fcm\.googleapis\.com$/, /^updates\.push\.services\.mozilla\.com$/, /\.notify\.windows\.com$/, /^android\.googleapis\.com$/];

export function validSubscription(sub) {
  if (!sub || typeof sub !== 'object') return null;
  let url;
  try { url = new URL(sub.endpoint); } catch { return null; }
  if (url.protocol !== 'https:' || !PUSH_HOSTS.some(re => re.test(url.hostname))) return null;
  const p256dh = fromB64u(sub.keys?.p256dh), auth = fromB64u(sub.keys?.auth);
  if (p256dh.length !== 65 || p256dh[0] !== 4 || auth.length < 16) return null;
  return { endpoint: url.href, keys: { p256dh: b64u(p256dh), auth: b64u(auth) } };
}

function loadVapid(dataDir) {
  const file = path.join(dataDir, 'vapid.json');
  if (fs.existsSync(file)) return JSON.parse(fs.readFileSync(file, 'utf8'));
  const ecdh = crypto.createECDH('prime256v1');
  ecdh.generateKeys();
  const keys = { publicKey: b64u(ecdh.getPublicKey()), privateKey: b64u(ecdh.getPrivateKey()) };
  fs.mkdirSync(dataDir, { recursive: true });
  fs.writeFileSync(file, JSON.stringify(keys), { mode: 0o600 });
  return keys;
}

function vapidKeyObject({ publicKey, privateKey }) {
  const pub = fromB64u(publicKey);
  return crypto.createPrivateKey({
    key: { kty: 'EC', crv: 'P-256', d: privateKey, x: b64u(pub.subarray(1, 33)), y: b64u(pub.subarray(33, 65)) },
    format: 'jwk',
  });
}

// The Authorization header for one push service origin.
export function vapidHeader(vapid, endpoint, subject, now = Date.now()) {
  const header = b64u(JSON.stringify({ typ: 'JWT', alg: 'ES256' }));
  const claims = b64u(JSON.stringify({ aud: new URL(endpoint).origin, exp: Math.floor(now / 1000) + 12 * 3600, sub: subject }));
  const signature = crypto.sign('sha256', Buffer.from(`${header}.${claims}`), { key: vapidKeyObject(vapid), dsaEncoding: 'ieee-p1363' });
  return `vapid t=${header}.${claims}.${b64u(signature)}, k=${vapid.publicKey}`;
}

// RFC 8291: one aes128gcm record. `salt` and `serverKeys` are only passed in by tests.
export function encryptPayload(sub, plaintext, { salt = crypto.randomBytes(16), serverKeys } = {}) {
  const uaPublic = fromB64u(sub.keys.p256dh), authSecret = fromB64u(sub.keys.auth);
  const ecdh = crypto.createECDH('prime256v1');
  if (serverKeys) ecdh.setPrivateKey(serverKeys.privateKey); else ecdh.generateKeys();
  const asPublic = ecdh.getPublicKey();
  const shared = ecdh.computeSecret(uaPublic);
  const keyInfo = Buffer.concat([Buffer.from('WebPush: info\0'), uaPublic, asPublic]);
  const ikm = Buffer.from(crypto.hkdfSync('sha256', shared, authSecret, keyInfo, 32));
  const cek = Buffer.from(crypto.hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: aes128gcm\0'), 16));
  const nonce = Buffer.from(crypto.hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: nonce\0'), 12));
  const cipher = crypto.createCipheriv('aes-128-gcm', cek, nonce);
  const body = Buffer.concat([cipher.update(Buffer.concat([Buffer.from(plaintext), Buffer.from([2])])), cipher.final(), cipher.getAuthTag()]);
  const rs = Buffer.alloc(4); rs.writeUInt32BE(4096);
  return Buffer.concat([salt, rs, Buffer.from([asPublic.length]), asPublic, body]);
}

// What one subscription receives. The outer fields are read by sw.js. Subscriptions that remember the page's
// origin also get a declarative push (web_push 8030 + notification): iPhones (iOS 18.4+) show it themselves,
// so a busy phone can't count it as a "silent push" (three of those and WebKit drops the subscription).
export function pushBody(message, origin) {
  if (!origin) return message;
  return {
    ...message,
    web_push: 8030,
    notification: { title: message.title, body: message.body, tag: message.tag, navigate: new URL(message.url, origin).href, data: { url: message.url } },
  };
}

export function createPush({ config, store, log = console, fetchImpl = fetch }) {
  const vapid = loadVapid(config.dataDir);
  const subject = config.publicUrl || 'https://localhost';
  const origin = config.publicUrl || '';
  const list = () => store.get('pushSubscriptions');
  const hostOf = endpoint => { try { return new URL(endpoint).hostname; } catch { return '?'; } };

  async function sendOne(sub, message) {
    const full = { title: sub.title || DEFAULT_TITLE, icon: '/icons/icon-192.png', badge: '/icons/icon-192.png', timestamp: Date.now(), ...message };
    const payload = encryptPayload(sub, JSON.stringify(pushBody(full, origin)));
    const res = await fetchImpl(sub.endpoint, {
      method: 'POST',
      headers: {
        Authorization: vapidHeader(vapid, sub.endpoint, subject),
        'Content-Encoding': 'aes128gcm',
        'Content-Type': 'application/octet-stream',
        TTL: '86400',
        Urgency: 'high',
      },
      body: payload,
    });
    if (res.status === 404 || res.status === 410) {
      store.update('pushSubscriptions', subs => subs.filter(s => s.endpoint !== sub.endpoint));
      log.info?.(`[push] ${hostOf(sub.endpoint)} subscription gone (${res.status}), removed`);
      return 'gone';
    }
    if (!res.ok) {
      log.warn?.(`[push] ${hostOf(sub.endpoint)} answered ${res.status}`);
      return 'failed';
    }
    return 'sent';
  }

  return {
    publicKey: vapid.publicKey,
    get count() {
      return list().length;
    },
    subscribe(raw, userAgent = '', title = '') {
      const sub = validSubscription(raw);
      if (!sub) throw new Error('not a push subscription this server accepts');
      // The name she gave him on that phone goes on its notifications.
      const entry = { ...sub, title: String(title || '').trim().slice(0, 40), ua: String(userAgent).slice(0, 160), at: new Date().toISOString() };
      store.update('pushSubscriptions', subs => [...subs.filter(s => s.endpoint !== sub.endpoint), entry].slice(-20));
      log.info?.(`[push] subscribed ${hostOf(sub.endpoint)} (${list().length} in all)`);
      return entry;
    },
    unsubscribe(endpoint) {
      const before = list().length;
      store.update('pushSubscriptions', subs => subs.filter(s => s.endpoint !== endpoint));
      return before !== list().length;
    },
    has(endpoint) {
      return list().some(s => s.endpoint === endpoint);
    },
    async send(message) {
      const results = await Promise.all(list().map(sub => sendOne(sub, message).catch(error => {
        log.warn?.(`[push] ${hostOf(sub.endpoint)} failed: ${error.message}`);
        return 'failed';
      })));
      if (results.length) log.info?.(`[push] ${message.tag}: ${results.join(', ')}`);
      return results;
    },
  };
}
