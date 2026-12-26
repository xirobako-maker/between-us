import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createServer } from '../index.mjs';
import { tempConfig, quiet } from './helpers.mjs';

async function start(overrides) {
  const config = tempConfig(overrides);
  const app = createServer(config, { log: quiet });
  await new Promise(r => app.server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${app.server.address().port}`;
  return { ...app, base, close: () => new Promise(r => { app.server.close(r); app.server.closeAllConnections(); }) };
}

test('without a password (local): state, sending and live events work', async () => {
  const app = await start();
  const status = await (await fetch(app.base + '/api/status')).json();
  assert.equal(status.authed, true);
  assert.equal(status.runtime, 'fake');

  const events = [];
  const sse = await new Promise(resolve => {
    const req = http.get(app.base + '/api/events', res => {
      res.setEncoding('utf8');
      res.on('data', chunk => events.push(chunk));
      resolve(req);
    });
  });
  const sent = await fetch(app.base + '/api/messages', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text: 'もしもし', id: 'client-0001' }) });
  assert.equal(sent.status, 200);
  await new Promise(r => setTimeout(r, 80));
  await app.engine.idle();
  await new Promise(r => setTimeout(r, 30));
  const state = await (await fetch(app.base + '/api/state')).json();
  assert.deepEqual(state.messages.map(m => m.role), ['user', 'assistant']);
  assert.equal(state.messages[0].id, 'client-0001');
  assert.equal(state.presence.length, 1);
  assert.equal(state.voices.length, 1);
  assert.deepEqual(state.voices[0].messageIds, [state.messages[1].id]);
  const stream = events.join('');
  assert.match(stream, /event: voice\ndata: .*テストの心の声/);
  assert.match(stream, /event: hello/);
  assert.match(stream, /event: message\ndata: .*もしもし/);
  assert.match(stream, /event: presence/);
  sse.destroy();
  await app.close();
});

test('with a password: everything but status and login is closed until login', async () => {
  const app = await start({ appPassword: 'correct horse', host: '0.0.0.0', loopback: false });
  assert.equal((await fetch(app.base + '/api/state')).status, 401);
  assert.equal((await fetch(app.base + '/api/messages', { method: 'POST', body: '{"text":"x"}' })).status, 401);
  assert.equal((await fetch(app.base + '/api/admin/round', { method: 'POST' })).status, 401);
  const wrong = await fetch(app.base + '/api/login', { method: 'POST', body: JSON.stringify({ password: 'nope' }) });
  assert.equal(wrong.status, 401);
  const right = await fetch(app.base + '/api/login', { method: 'POST', body: JSON.stringify({ password: 'correct horse' }) });
  assert.equal(right.status, 200);
  const cookie = right.headers.get('set-cookie');
  assert.match(cookie, /HttpOnly/);
  const session = cookie.split(';')[0];
  assert.equal((await fetch(app.base + '/api/state', { headers: { Cookie: session } })).status, 200);
  assert.equal((await fetch(app.base + '/api/state', { headers: { Cookie: session.slice(0, -2) + 'xx' } })).status, 401);
  assert.equal((await fetch(app.base + '/api/admin/round', { method: 'POST', headers: { Cookie: session } })).status, 404, 'no manual rounds once a password is set');
  await app.close();
});

test('static files are served and nothing outside dist/ is', async () => {
  const app = await start();
  const index = await fetch(app.base + '/');
  assert.equal(index.status, 200);
  assert.match(index.headers.get('content-type'), /text\/html/);
  const raw = await new Promise(resolve => {
    http.get({ host: '127.0.0.1', port: app.server.address().port, path: '/../server/config.mjs' }, res => { res.resume(); resolve(res.statusCode); });
  });
  assert.ok([403, 404].includes(raw));
  const encoded = await fetch(app.base + '/%2e%2e/package.json'); // the URL parser folds this to /package.json inside dist/
  assert.notEqual(encoded.status, 200);
  await encoded.body?.cancel();
  await app.close();
});

test('memory page reports Ombre as not connected when it is not configured', async () => {
  const app = await start();
  assert.deepEqual(await (await fetch(app.base + '/api/memories')).json(), { enabled: false, memories: [] });
  await app.close();
});

test('his clock follows the time zone her phone reports; bad zones and logged-out requests change nothing', async () => {
  const app = await start({ appPassword: 'correct horse battery' });
  assert.equal(app.engine.timeZone, 'Asia/Tokyo');
  const out = await fetch(app.base + '/api/state', { headers: { 'X-Time-Zone': 'America/New_York' } });
  assert.equal(out.status, 401);
  assert.equal(app.engine.timeZone, 'Asia/Tokyo', 'not before login');
  const login = await fetch(app.base + '/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: 'correct horse battery' }) });
  const cookie = login.headers.get('set-cookie').split(';')[0];
  await (await fetch(app.base + '/api/state', { headers: { cookie, 'X-Time-Zone': 'America/New_York' } })).json();
  assert.equal(app.engine.timeZone, 'America/New_York');
  await (await fetch(app.base + '/api/state', { headers: { cookie, 'X-Time-Zone': 'Not/AZone' } })).json();
  assert.equal(app.engine.timeZone, 'America/New_York', 'an unknown zone is ignored');
  assert.equal(app.store.get('state').timeZone, 'America/New_York', 'kept across restarts');
  await app.close();
});
