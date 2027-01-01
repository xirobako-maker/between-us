// BETWEEN US server: serves dist/, keeps the conversation, runs his turns and pushes live updates.
//   node --env-file-if-exists=server/.env server/index.mjs
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { loadConfig, checkConfig } from './config.mjs';
import { createStore } from './store.mjs';
import { prepareWorkspaces } from './prompts.mjs';
import { createEngine } from './rounds.mjs';
import { createAgyRuntime } from './agy.mjs';
import { createClaudeRuntime, routeByModel } from './claude.mjs';
import { createFakeRuntime } from './fake-runtime.mjs';
import { createOmbreReader } from './ombre.mjs';
import { createPush } from './push.mjs';
import { createMemory } from './memory.mjs';
import { createWeather } from './weather.mjs';
import { createTts } from './tts.mjs';
import { createWorldMemory, geminiEmbedder } from './world-memory.mjs';

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8', '.json': 'application/json', '.webmanifest': 'application/manifest+json',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon', '.woff2': 'font/woff2',
};
const SESSION_DAYS = 180;

export function createServer(config, { runtime, log = console, fetchImpl } = {}) {
  const store = createStore(config.dataDir);
  const workspaces = prepareWorkspaces(config);
  runtime ||= config.runtime === 'fake' ? createFakeRuntime({ delayMs: config.fakeDelayMs }) : routeByModel(createAgyRuntime(config, log), createClaudeRuntime(config, log));
  const memory = createMemory(config, { log, ...(fetchImpl ? { fetchImpl } : {}) });
  const embed = config.geminiKey ? geminiEmbedder({ apiKey: config.geminiKey, model: config.embedModel, ...(fetchImpl ? { fetchImpl } : {}) }) : null;
  const worldMemory = config.worldMemory ? createWorldMemory({ store, embed, log }) : null;
  const weather = createWeather(config, { log, ...(fetchImpl ? { fetchImpl } : {}) });
  const tts = createTts(config, { log, ...(fetchImpl ? { fetchImpl } : {}) });
  const engine = createEngine({ config, store, runtime, workspaces, memory, worldMemory, weather, tts, log });
  const ombre = createOmbreReader(config);
  const push = createPush({ config, store, log, ...(fetchImpl ? { fetchImpl } : {}) });
  // While her page is open and in front, it says so every half minute; his messages are then not pushed.
  let herLookingUntil = 0;
  engine.events.on('message', message => {
    if (message.role !== 'assistant' || Date.now() < herLookingUntil) return;
    push.send({ body: message.audio ? `[语音] ${Math.max(1, Math.round(message.audio.ms / 1000))}″` : message.text, tag: `msg-${message.id}`, url: '/#talk', timestamp: Date.parse(message.date) || Date.now() }).catch(() => {});
  });
  // 「相见」: his invitation and his answer to hers are pushed always; what he says in a meeting only while she is not looking.
  const pushedMeeting = new Map(engine.meetingsForHer().map(m => [m.id, { status: m.status, entries: m.entries.length }]));
  engine.events.on('meeting', m => {
    const seen = pushedMeeting.get(m.id) || { status: null, entries: 0 };
    const hisNew = m.entries.slice(seen.entries).filter(e => e.who === 'him');
    pushedMeeting.set(m.id, { status: m.status, entries: m.entries.length });
    let body = '';
    if (seen.status === null && m.from === 'him' && m.status === 'invited') body = `相见的邀请 · ${m.place}\n${m.words}`;
    else if (m.from === 'her' && seen.status === 'invited' && m.status !== 'invited' && m.reply) body = `${m.reply.text || (m.status === 'declined' ? '这次不行。' : '好。')}`;
    else if (hisNew.length && Date.now() >= herLookingUntil) body = hisNew.flatMap(e => e.lines.filter(l => l.kind === 'say').map(l => `「${l.text}」`)).join(' ').slice(0, 160);
    if (body) push.send({ body, tag: `meet-${m.id}`, url: '/#meet', timestamp: Date.now() }).catch(() => {});
  });
  // Mail to her is pushed whether or not her page is open: it lands in the mailbox, not in the chat.
  engine.events.on('mail', mail => {
    if (mail.to !== 'her') return;
    const body = `${mail.from === 'him' ? '' : `${mail.from}より　`}✉ ${mail.subject || '（件名なし）'}`;
    push.send({ body, tag: `mail-${mail.id}`, url: '/#piece-within', timestamp: Date.parse(mail.date) || Date.now() }).catch(() => {});
  });

  const secretFile = path.join(config.dataDir, 'secret');
  if (!fs.existsSync(secretFile)) fs.writeFileSync(secretFile, crypto.randomBytes(32).toString('hex'), { mode: 0o600 });
  const secret = fs.readFileSync(secretFile, 'utf8').trim();
  const sign = value => crypto.createHmac('sha256', secret).update(value).digest('base64url');
  const sessionValue = () => {
    const issued = String(Date.now());
    return `${issued}.${sign('session:' + issued)}`;
  };
  const authed = req => {
    if (!config.appPassword) return true;
    const cookie = Object.fromEntries((req.headers.cookie || '').split(/;\s*/).filter(Boolean).map(c => c.split('=').map(decodeURIComponent)));
    const [issued, mac] = String(cookie.bu_session || '').split('.');
    if (!issued || !mac) return false;
    const expected = sign('session:' + issued);
    const ok = mac.length === expected.length && crypto.timingSafeEqual(Buffer.from(mac), Buffer.from(expected));
    return ok && Date.now() - Number(issued) < SESSION_DAYS * 86400_000;
  };

  const clients = new Set();
  const broadcast = (event, data) => {
    const chunk = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
    for (const res of clients) res.write(chunk);
  };
  for (const event of ['message', 'presence', 'word-photo', 'voice', 'round', 'mail', 'world', 'meeting']) engine.events.on(event, data => broadcast(event, data));
  const ping = setInterval(() => broadcast('ping', Date.now()), 25_000);
  ping.unref();

  const send = (res, status, body, headers = {}) => {
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers });
    res.end(JSON.stringify(body));
  };
  const readBody = req => new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on('data', c => { size += c.length; if (size > 64 * 1024) { reject(new Error('too large')); req.destroy(); } else chunks.push(c); });
    req.on('end', () => { try { resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {}); } catch { reject(new Error('bad json')); } });
    req.on('error', reject);
  });
  const secure = req => req.headers['x-forwarded-proto'] === 'https';

  async function api(req, res, url) {
    const route = `${req.method} ${url.pathname}`;
    if (route === 'GET /api/status') {
      return send(res, 200, { ok: true, auth: Boolean(config.appPassword), authed: authed(req), runtime: runtime.name, heartbeat: config.heartbeat, running: engine.running, memory: ombre.enabled });
    }
    if (route === 'POST /api/login') {
      const body = await readBody(req).catch(() => ({}));
      const given = Buffer.from(String(body.password || '')), want = Buffer.from(config.appPassword);
      const ok = config.appPassword && given.length === want.length && crypto.timingSafeEqual(given, want);
      if (!ok) { await new Promise(r => setTimeout(r, 800)); return send(res, 401, { error: '密码不对' }); }
      const cookie = `bu_session=${sessionValue()}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${SESSION_DAYS * 86400}${secure(req) ? '; Secure' : ''}`;
      return send(res, 200, { ok: true }, { 'Set-Cookie': cookie });
    }
    if (!authed(req)) return send(res, 401, { error: 'login required' });
    if (req.headers['x-time-zone']) engine.setTimeZone(String(req.headers['x-time-zone']));
    if (route === 'POST /api/logout') return send(res, 200, { ok: true }, { 'Set-Cookie': 'bu_session=; Path=/; Max-Age=0' });
    if (req.method === 'GET' && url.pathname.startsWith('/api/voice-notes/')) return serveVoiceNote(req, res, url.pathname.slice('/api/voice-notes/'.length));
    if (route === 'GET /api/state') {
      const s = store.get('state');
      return send(res, 200, {
        messages: store.get('messages').slice(-3000),
        // What he wrote while his phone reached nothing never reached her.
        presence: store.get('presence').filter(p => !p.hidden).slice(-500),
        wordPhotos: store.get('wordPhotos').filter(p => !p.hidden),
        voices: store.get('voices').filter(v => !v.hidden).slice(-500),
        mails: engine.mailsForHer(),
        world: engine.worldForHer(),
        meetings: engine.meetingsForHer(),
        link: engine.link,
        running: engine.running,
        typing: engine.typing,
        nextWakeAt: config.heartbeat ? s.nextWakeAt : null,
        lastError: s.lastError,
      });
    }
    if (route === 'POST /api/messages') {
      const body = await readBody(req);
      try { return send(res, 200, { message: engine.addUserMessage(body.text, body.id) }); }
      catch (error) { return send(res, 400, { error: error.message }); }
    }
    if (route === 'POST /api/mail') {
      const body = await readBody(req).catch(() => ({}));
      try { return send(res, 200, { mail: engine.addUserMail(body) }); }
      catch (error) { return send(res, 400, { error: error.message }); }
    }
    if (req.method === 'POST' && url.pathname.startsWith('/api/meetings')) {
      const body = await readBody(req).catch(() => ({}));
      const action = url.pathname.slice('/api/meetings'.length);
      try {
        if (action === '') return send(res, 200, { meeting: engine.inviteHim(body) });
        if (action === '/answer') return send(res, 200, { meeting: engine.answerInvitation(String(body.id || ''), body) });
        if (action === '/arrive') return send(res, 200, { meeting: engine.arrive(String(body.id || '')) });
        if (action === '/say') return send(res, 200, { entry: engine.meetingSay(String(body.id || ''), body.text, body.clientId) });
        if (action === '/leave') return send(res, 200, { meeting: engine.leaveMeeting(String(body.id || '')) });
        if (action === '/withdraw') return send(res, 200, { meeting: engine.withdrawInvitation(String(body.id || '')) });
      } catch (error) { return send(res, 400, { error: error.message }); }
    }
    if (route === 'POST /api/mail/read') {
      const body = await readBody(req).catch(() => ({}));
      return send(res, 200, { ok: true, marked: engine.markMailRead(Array.isArray(body.ids) ? body.ids.slice(0, 500) : []) });
    }
    if (route === 'GET /api/events') {
      res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-store', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
      res.write(`event: hello\ndata: ${JSON.stringify({ running: engine.running })}\n\n`);
      clients.add(res);
      req.on('close', () => clients.delete(res));
      return;
    }
    if (route === 'GET /api/memories') {
      if (!ombre.enabled) return send(res, 200, { enabled: false, memories: [] });
      try { return send(res, 200, { enabled: true, memories: await ombre.list() }); }
      catch (error) { log.error?.(`[ombre] ${error.message}`); return send(res, 502, { enabled: true, error: '记忆库暂时连不上' }); }
    }
    if (route === 'POST /api/typing') {
      engine.noteTyping();
      return send(res, 200, { ok: true });
    }
    if (route === 'POST /api/seen') {
      const body = await readBody(req).catch(() => ({}));
      herLookingUntil = body.visible ? Date.now() + 75_000 : 0;
      return send(res, 200, { ok: true });
    }
    if (route === 'GET /api/push') {
      const endpoint = url.searchParams.get('endpoint');
      return send(res, 200, { publicKey: push.publicKey, count: push.count, subscribed: endpoint ? push.has(endpoint) : null });
    }
    if (route === 'POST /api/push/subscribe') {
      const body = await readBody(req).catch(() => ({}));
      try { push.subscribe(body.subscription, req.headers['user-agent'], body.title); return send(res, 200, { ok: true, count: push.count }); }
      catch (error) { return send(res, 400, { error: error.message }); }
    }
    if (route === 'POST /api/push/unsubscribe') {
      const body = await readBody(req).catch(() => ({}));
      return send(res, 200, { ok: push.unsubscribe(String(body.endpoint || '')), count: push.count });
    }
    if (route === 'POST /api/push/test') {
      const results = await push.send({ body: '通知はこれで届く。', tag: `test-${Date.now()}`, url: '/#talk' });
      return send(res, 200, { results });
    }
    // Local testing only: start a turn by hand.
    if (route === 'POST /api/admin/round' && config.loopback && !config.appPassword) {
      const body = await readBody(req).catch(() => ({}));
      engine.runNow(body.kind === 'reply' ? 'reply' : 'heartbeat');
      return send(res, 202, { ok: true });
    }
    return send(res, 404, { error: 'not found' });
  }

  // A voice message of his, by its message id. Safari plays audio only from a server that answers byte ranges.
  function serveVoiceNote(req, res, id) {
    const message = store.get('messages').find(m => m.id === id && m.role === 'assistant' && m.audio);
    const file = message && tts.file(id, message.audio.mime);
    if (!file) return send(res, 404, { error: 'not found' });
    const size = fs.statSync(file).size;
    const headers = { 'Content-Type': message.audio.mime || 'audio/mpeg', 'Accept-Ranges': 'bytes', 'Cache-Control': 'private, max-age=31536000, immutable' };
    const range = /^bytes=(\d*)-(\d*)$/.exec(String(req.headers.range || ''));
    if (range && (range[1] || range[2])) {
      let start = range[1] ? Number(range[1]) : Math.max(0, size - Number(range[2]));
      let end = range[1] && range[2] ? Math.min(Number(range[2]), size - 1) : size - 1;
      if (start >= size || start > end) { res.writeHead(416, { 'Content-Range': `bytes */${size}` }).end(); return; }
      res.writeHead(206, { ...headers, 'Content-Range': `bytes ${start}-${end}/${size}`, 'Content-Length': end - start + 1 });
      fs.createReadStream(file, { start, end }).pipe(res);
      return;
    }
    res.writeHead(200, { ...headers, 'Content-Length': size });
    fs.createReadStream(file).pipe(res);
  }

  function serveStatic(req, res, url) {
    let name;
    try { name = decodeURIComponent(url.pathname); } catch { res.writeHead(400).end(); return; }
    if (name === '/') name = '/index.html';
    const file = path.resolve(config.staticDir, '.' + name);
    if (!file.startsWith(config.staticDir + path.sep)) { res.writeHead(403).end(); return; }
    fs.readFile(file, (error, data) => {
      if (error) { res.writeHead(404).end('Not found'); return; }
      res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-store' });
      res.end(data);
    });
  }

  const server = http.createServer(async (req, res) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'same-origin');
    const url = new URL(req.url, 'http://localhost');
    try {
      if (url.pathname.startsWith('/api/')) await api(req, res, url);
      else if (req.method === 'GET' || req.method === 'HEAD') serveStatic(req, res, url);
      else res.writeHead(405).end();
    } catch (error) {
      log.error?.(`[http] ${error.stack || error.message}`);
      if (!res.headersSent) send(res, 500, { error: 'server error' });
      else res.end();
    }
  });
  server.on('close', () => { engine.stop(); clearInterval(ping); for (const c of clients) c.end(); });
  return { server, engine, store, runtime, workspaces, memory, worldMemory, tts };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const config = loadConfig();
  const problems = checkConfig(config);
  if (problems.length) {
    console.error(problems.join('\n'));
    process.exit(1);
  }
  const { server, engine } = createServer(config);
  server.listen(config.port, config.host, () => {
    console.log(`BETWEEN US on http://${config.host === '::1' ? '[::1]' : config.host}:${config.port}  runtime=${config.runtime} heartbeat=${config.heartbeat ? 'on' : 'off'} data=${config.dataDir}`);
    engine.start();
  });
  const stop = () => server.close(() => process.exit(0));
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
}
