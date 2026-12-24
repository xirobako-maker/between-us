import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { encryptPayload, vapidHeader, validSubscription, pushBody } from '../push.mjs';
import { createServer } from '../index.mjs';
import { tempConfig, quiet } from './helpers.mjs';

const b64u = buf => Buffer.from(buf).toString('base64url');

// A browser's side of a subscription: its key pair and auth secret.
function fakeBrowser(host = 'web.push.apple.com') {
  const ecdh = crypto.createECDH('prime256v1');
  ecdh.generateKeys();
  const auth = crypto.randomBytes(16);
  return {
    ecdh, auth,
    subscription: { endpoint: `https://${host}/QH${crypto.randomBytes(8).toString('hex')}`, keys: { p256dh: b64u(ecdh.getPublicKey()), auth: b64u(auth) } },
  };
}

// RFC 8291 from the receiving end, written separately from push.mjs.
function decrypt(browser, body) {
  const salt = body.subarray(0, 16), idlen = body[20], asPublic = body.subarray(21, 21 + idlen), cipher = body.subarray(21 + idlen);
  assert.equal(body.readUInt32BE(16), 4096);
  const shared = browser.ecdh.computeSecret(asPublic);
  const info = Buffer.concat([Buffer.from('WebPush: info\0'), browser.ecdh.getPublicKey(), asPublic]);
  const hmac = (key, data) => crypto.createHmac('sha256', key).update(data).digest();
  const ikm = hmac(hmac(browser.auth, shared), Buffer.concat([info, Buffer.from([1])]));
  const prk = hmac(salt, ikm);
  const cek = hmac(prk, Buffer.from('Content-Encoding: aes128gcm\0\x01')).subarray(0, 16);
  const nonce = hmac(prk, Buffer.from('Content-Encoding: nonce\0\x01')).subarray(0, 12);
  const d = crypto.createDecipheriv('aes-128-gcm', cek, nonce);
  d.setAuthTag(cipher.subarray(-16));
  const plain = Buffer.concat([d.update(cipher.subarray(0, -16)), d.final()]);
  assert.equal(plain.at(-1), 2, 'last-record delimiter');
  return plain.subarray(0, -1).toString('utf8');
}

test('payload encryption: the browser can read it, and each push uses a fresh key and salt', () => {
  const browser = fakeBrowser();
  const a = encryptPayload(browser.subscription, '{"body":"もう寝たか？"}');
  const b = encryptPayload(browser.subscription, '{"body":"もう寝たか？"}');
  assert.equal(decrypt(browser, a), '{"body":"もう寝たか？"}');
  assert.notDeepEqual(a.subarray(0, 86), b.subarray(0, 86));
  const other = fakeBrowser();
  assert.throws(() => decrypt(other, a), 'another browser cannot');
});

test('VAPID header: ES256 over the push service origin, verifiable with the public key', () => {
  const ecdh = crypto.createECDH('prime256v1'); ecdh.generateKeys();
  const vapid = { publicKey: b64u(ecdh.getPublicKey()), privateKey: b64u(ecdh.getPrivateKey()) };
  const header = vapidHeader(vapid, 'https://web.push.apple.com/QHabc', 'https://example.test', Date.UTC(2026, 11, 24));
  const [, jwt, k] = /^vapid t=([^,]+), k=(.+)$/.exec(header);
  assert.equal(k, vapid.publicKey);
  const [h, c, s] = jwt.split('.');
  const claims = JSON.parse(Buffer.from(c, 'base64url'));
  assert.deepEqual(claims, { aud: 'https://web.push.apple.com', exp: Date.UTC(2026, 11, 24) / 1000 + 43200, sub: 'https://example.test' });
  const pub = ecdh.getPublicKey();
  const key = crypto.createPublicKey({ key: { kty: 'EC', crv: 'P-256', x: b64u(pub.subarray(1, 33)), y: b64u(pub.subarray(33)) }, format: 'jwk' });
  assert.equal(crypto.verify('sha256', Buffer.from(`${h}.${c}`), { key, dsaEncoding: 'ieee-p1363' }, Buffer.from(s, 'base64url')), true);
});

test('only real push services are accepted as subscription addresses', () => {
  const good = fakeBrowser().subscription;
  assert.ok(validSubscription(good));
  assert.ok(validSubscription({ ...good, endpoint: 'https://fcm.googleapis.com/fcm/send/abc' }));
  for (const endpoint of ['http://web.push.apple.com/x', 'https://127.0.0.1/x', 'https://evil.example/push.apple.com', 'https://push.apple.com.evil.example/x', 'not a url'])
    assert.equal(validSubscription({ ...good, endpoint }), null, endpoint);
  assert.equal(validSubscription({ ...good, keys: { p256dh: 'short', auth: good.keys.auth } }), null);
  assert.equal(validSubscription(null), null);
});

test('declarative push wrapper for iPhones, only when the page origin is known', () => {
  const message = { title: 'リュウジ', body: 'おはよう', tag: 'msg-1', url: '/#talk' };
  assert.deepEqual(pushBody(message), message);
  const wrapped = pushBody(message, 'https://example.test');
  assert.equal(wrapped.web_push, 8030);
  assert.deepEqual(wrapped.notification, { title: 'リュウジ', body: 'おはよう', tag: 'msg-1', navigate: 'https://example.test/#talk', data: { url: '/#talk' } });
});

test('server: his messages are pushed when she is not looking, not while she is; gone subscriptions are dropped', async () => {
  const sent = [];
  let answer = 201;
  const fetchImpl = async (url, init) => { sent.push({ url, init }); return { status: answer, ok: answer < 300 }; };
  const config = tempConfig({ publicUrl: 'https://example.test', appPassword: 'correct horse battery' });
  const app = createServer(config, { log: quiet, fetchImpl });
  await new Promise(r => app.server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${app.server.address().port}`;
  const login = await fetch(base + '/api/login', { method: 'POST', body: JSON.stringify({ password: 'correct horse battery' }) });
  const cookie = login.headers.get('set-cookie').split(';')[0];
  const post = (p, body) => fetch(base + p, { method: 'POST', headers: { cookie, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

  const info = await (await fetch(base + '/api/push', { headers: { cookie } })).json();
  assert.equal(Buffer.from(info.publicKey, 'base64url').length, 65);
  assert.equal((await post('/api/push/subscribe', { subscription: { endpoint: 'https://evil.example/x', keys: {} } })).status, 400);
  const browser = fakeBrowser();
  assert.equal((await post('/api/push/subscribe', { subscription: browser.subscription, title: '隆二さん' })).status, 200);
  assert.equal((await (await fetch(base + '/api/push?endpoint=' + encodeURIComponent(browser.subscription.endpoint), { headers: { cookie } })).json()).subscribed, true);

  app.engine.events.emit('message', { id: 'm1', role: 'assistant', text: 'まだ起きてる', date: new Date().toISOString() });
  app.engine.events.emit('message', { id: 'u1', role: 'user', text: 'うん', date: new Date().toISOString() });
  await new Promise(r => setTimeout(r, 30));
  assert.equal(sent.length, 1, 'only his message');
  assert.equal(sent[0].url, browser.subscription.endpoint);
  assert.equal(sent[0].init.headers['Content-Encoding'], 'aes128gcm');
  assert.match(sent[0].init.headers.Authorization, /^vapid t=.+, k=/);
  const payload = JSON.parse(decrypt(browser, sent[0].init.body));
  assert.equal(payload.title, '隆二さん', 'the name she gave him');
  assert.equal(payload.body, 'まだ起きてる');
  assert.equal(payload.notification.navigate, 'https://example.test/#talk');

  await post('/api/seen', { visible: true });
  app.engine.events.emit('message', { id: 'm2', role: 'assistant', text: '見てるな', date: new Date().toISOString() });
  await new Promise(r => setTimeout(r, 30));
  assert.equal(sent.length, 1, 'not pushed while her page is in front');
  await post('/api/seen', { visible: false });

  answer = 410;
  app.engine.events.emit('message', { id: 'm3', role: 'assistant', text: 'おやすみ', date: new Date().toISOString() });
  await new Promise(r => setTimeout(r, 30));
  assert.equal(sent.length, 2);
  assert.equal(app.store.get('pushSubscriptions').length, 0, 'a 410 removes it');

  await new Promise(r => { app.server.close(r); app.server.closeAllConnections(); });
});
