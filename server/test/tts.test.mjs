import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { minimaxSpeak, elevenSpeak, voiceReady, spoken, createTts } from '../tts.mjs';
import { himSchemaFor, prepareWorkspaces, recapBlock } from '../prompts.mjs';
import { createStore } from '../store.mjs';
import { createEngine } from '../rounds.mjs';
import { createFakeRuntime } from '../fake-runtime.mjs';
import { createServer } from '../index.mjs';
import { tempConfig, quiet } from './helpers.mjs';

const mp3 = Buffer.alloc(3200, 7); // stands in for 200 ms of 128 kbit/s audio

test('voice: MiniMax and ElevenLabs are asked in their own shapes, and their answers become sound', async () => {
  const asked = [];
  const minimaxFetch = async (url, init) => {
    asked.push({ url, init });
    return { ok: true, json: async () => ({ data: { audio: mp3.toString('hex'), status: 2 }, extra_info: { audio_length: 1840 }, base_resp: { status_code: 0, status_msg: 'success' } }) };
  };
  const m = await minimaxSpeak({ text: 'おはよう。', key: 'k-test', voice: 'v-test', fetchImpl: minimaxFetch });
  assert.equal(asked[0].url, 'https://api.minimax.io/v1/t2a_v2');
  assert.equal(asked[0].init.headers.Authorization, 'Bearer k-test');
  const body = JSON.parse(asked[0].init.body);
  assert.equal(body.model, 'speech-2.8-hd');
  assert.equal(body.language_boost, 'Japanese');
  assert.deepEqual(body.voice_setting, { voice_id: 'v-test', speed: 1, vol: 1, pitch: 0 });
  assert.equal(body.audio_setting.format, 'mp3');
  assert.equal(body.output_format, 'hex');
  assert.deepEqual(m.audio, mp3);
  assert.equal(m.ms, 1840);
  const refused = async () => ({ ok: true, json: async () => ({ base_resp: { status_code: 1004, status_msg: 'authentication failed' } }) });
  await assert.rejects(minimaxSpeak({ text: 'x', key: 'k', voice: 'v', fetchImpl: refused }), /MiniMax answered 1004: authentication failed/);

  const elevenFetch = async (url, init) => { asked.push({ url, init }); return { ok: true, arrayBuffer: async () => mp3 }; };
  const e = await elevenSpeak({ text: 'おはよう。', key: 'k-test', voice: 'v/test', fetchImpl: elevenFetch });
  assert.equal(asked[1].url, 'https://api.elevenlabs.io/v1/text-to-speech/v%2Ftest?output_format=mp3_44100_128');
  assert.equal(asked[1].init.headers['xi-api-key'], 'k-test');
  assert.deepEqual(JSON.parse(asked[1].init.body), { text: 'おはよう。', model_id: 'eleven_v4', language_code: 'ja', voice_settings: { stability: 0.5, similarity_boost: 0.75 } });
  assert.equal(e.ms, 200);
  const failed = async () => ({ ok: false, status: 401, text: async () => '{"detail":"invalid api key"}' });
  await assert.rejects(elevenSpeak({ text: 'x', key: 'k', voice: 'v', fetchImpl: failed }), /ElevenLabs answered 401/);

  assert.equal(spoken('「また明日。」'), 'また明日。');
  assert.equal(spoken('行ってくる\nまた後で'), '行ってくる。また後で');
  assert.equal(voiceReady({ voiceProvider: 'minimax', minimaxKey: 'k' }), false, 'no voice id: not ready');
  assert.equal(voiceReady({ voiceProvider: 'elevenlabs', elevenKey: 'k', elevenVoice: 'v' }), true);
  assert.equal(voiceReady({ voiceProvider: '' }), false);

  // The set audio tag goes before his words, and the settings come from the config.
  const tagged = createTts({ dataDir: '/nonexistent', voiceProvider: 'elevenlabs', elevenKey: 'k', elevenVoice: 'v', elevenModel: 'eleven_v4',
    elevenStability: 0.85, elevenSimilarity: 0.75, elevenTag: '[deadpan, low voice]' }, { fetchImpl: elevenFetch, log: { warn() {} } });
  await tagged.synthesize('「行ってくる\nまた後で」');
  assert.deepEqual(JSON.parse(asked[2].init.body), { text: '[deadpan, low voice] 行ってくる。また後で', model_id: 'eleven_v4', language_code: 'ja', voice_settings: { stability: 0.85, similarity_boost: 0.75 } });
  const plain = createTts({ dataDir: '/nonexistent', voiceProvider: 'elevenlabs', elevenKey: 'k', elevenVoice: 'v', elevenStability: 0.5, elevenSimilarity: 0.75, elevenTag: '' }, { fetchImpl: elevenFetch, log: { warn() {} } });
  await plain.synthesize('はい。');
  assert.equal(JSON.parse(asked[3].init.body).text, 'はい。');
});

test('voice: he is offered a voice note only when a voice is set up, and his record marks it', () => {
  assert.equal(himSchemaFor(false, false).properties.voice_note, undefined);
  assert.deepEqual(himSchemaFor(false, true).properties.voice_note, { type: 'string' });
  assert.ok(himSchemaFor(true, true).properties.keep && himSchemaFor(true, true).properties.voice_note);
  const off = prepareWorkspaces(tempConfig()), on = prepareWorkspaces(tempConfig({ voiceProvider: 'fake' }));
  assert.doesNotMatch(fs.readFileSync(`${off.him}/.agents/agents/${off.himAgent}.md`, 'utf8'), /voice_note/);
  assert.match(fs.readFileSync(`${on.him}/.agents/agents/${on.himAgent}.md`, 'utf8'), /`voice_note` \(in the JSON\)/);
  assert.notEqual(off.himPrompt, on.himPrompt, 'turning it on starts a new conversation');
  const recap = recapBlock({ tz: 'Asia/Tokyo', messages: [{ role: 'assistant', text: '今から出る', date: '2026-12-27T01:00:00Z', audio: { ms: 1200 } }] });
  assert.match(recap, /10:00 あなた（ボイス）「今から出る」/);
});

function engineWith(config, speak, structured) {
  const store = createStore(config.dataDir);
  const runtime = createFakeRuntime({
    script: async request => (request.workspace.endsWith('world')
      ? { conversationId: 'w', structured: { around: [], offstage: [], to_him: [], to_her: [], later: [], settled: [], link: 'same' } }
      : { conversationId: 'h', structured: { inner_voice: '（考え）', status: { side: 'here', place: '自室', doing: '机に向かう', until: '23:00', phone: 'free' }, ...structured } }),
  });
  const tts = createTts(config, { log: quiet });
  if (speak) tts.synthesize = speak;
  const engine = createEngine({ config, store, runtime, workspaces: prepareWorkspaces(config), tts, log: quiet, delay: async () => {} });
  return { store, engine, tts };
}

test('voice: his voice note goes after his messages with its sound kept; if the sound fails his words still go; a dead phone keeps it', async () => {
  const config = tempConfig({ voiceProvider: 'fake' });
  const { store, engine, tts } = engineWith(config, null, { messages: ['先に一言'], voice_note: '「今から帰る」' });
  engine.runNow('heartbeat'); await engine.idle(); engine.stop();
  const [text, note] = store.get('messages');
  assert.equal(text.text, '先に一言');
  assert.equal(note.text, '「今から帰る」');
  assert.equal(note.audio.mime, 'audio/wav');
  assert.ok(note.audio.ms >= 1000);
  assert.ok(fs.existsSync(tts.file(note.id, note.audio.mime)), 'the sound is on the data volume');
  assert.deepEqual(store.get('voices')[0].messageIds, [text.id, note.id], 'his inner voice points at both');

  const broken = engineWith(tempConfig({ voiceProvider: 'fake' }), async () => { throw new Error('service down'); }, { messages: [], voice_note: '今から帰る' });
  broken.engine.runNow('heartbeat'); await broken.engine.idle(); broken.engine.stop();
  assert.deepEqual(broken.store.get('messages').map(m => [m.text, m.audio]), [['今から帰る', undefined]]);

  const off = engineWith(tempConfig(), null, { messages: ['一言'], voice_note: '今から帰る' });
  off.engine.runNow('heartbeat'); await off.engine.idle(); off.engine.stop();
  assert.deepEqual(off.store.get('messages').map(m => m.text), ['一言'], 'no voice set up: nothing comes of it');

  const cutConfig = tempConfig({ voiceProvider: 'fake' });
  const cut = engineWith(cutConfig, async () => assert.fail('nothing is made while his phone reaches nothing'), { messages: [], voice_note: '今から帰る' });
  cut.store.update('state', s => ({ ...s, link: 'cut' }));
  cut.engine.runNow('heartbeat'); await cut.engine.idle(); cut.engine.stop();
  assert.equal(cut.store.get('messages').length, 0);
});

test('voice: her page gets the sound only when logged in, in byte ranges for Safari', async () => {
  const config = tempConfig({ voiceProvider: 'fake', appPassword: 'pw-test' });
  const app = createServer(config, { log: quiet });
  await new Promise(r => app.server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${app.server.address().port}`;
  try {
    const id = '0123abcd-0000-4000-8000-000000000001';
    const audio = app.tts.keep(id, { audio: mp3, mime: 'audio/mpeg', ms: 200 });
    app.store.update('messages', list => [...list, { id, role: 'assistant', text: 'テスト', date: new Date().toISOString(), audio }]);
    assert.equal((await fetch(`${base}/api/voice-notes/${id}`)).status, 401);
    const login = await fetch(`${base}/api/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: 'pw-test' }) });
    const cookie = login.headers.get('set-cookie').split(';')[0];
    const whole = await fetch(`${base}/api/voice-notes/${id}`, { headers: { cookie } });
    assert.equal(whole.status, 200);
    assert.equal(whole.headers.get('content-type'), 'audio/mpeg');
    assert.equal(whole.headers.get('accept-ranges'), 'bytes');
    assert.deepEqual(Buffer.from(await whole.arrayBuffer()), mp3);
    const part = await fetch(`${base}/api/voice-notes/${id}`, { headers: { cookie, range: 'bytes=0-1' } });
    assert.equal(part.status, 206);
    assert.equal(part.headers.get('content-range'), `bytes 0-1/${mp3.length}`);
    assert.equal((await part.arrayBuffer()).byteLength, 2);
    assert.equal((await fetch(`${base}/api/voice-notes/${id}`, { headers: { cookie, range: `bytes=${mp3.length}-` } })).status, 416);
    assert.equal((await fetch(`${base}/api/voice-notes/..%2Fstate`, { headers: { cookie } })).status, 404);
    assert.equal((await fetch(`${base}/api/voice-notes/0123abcd-0000-4000-8000-000000000002`, { headers: { cookie } })).status, 404);
    const state = await (await fetch(`${base}/api/state`, { headers: { cookie } })).json();
    assert.deepEqual(state.messages.at(-1).audio, { ms: 200, mime: 'audio/mpeg', provider: 'fake' });
  } finally {
    await new Promise(r => { app.server.close(r); app.server.closeAllConnections(); });
  }
});
