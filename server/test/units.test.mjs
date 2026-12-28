import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createStore } from '../store.mjs';
import { cleanHimOutput, wakeFromUntil } from '../rounds.mjs';
import { himTurn, worldTurn, prepareWorkspaces, herLines } from '../prompts.mjs';
import { parseEnvelope } from '../agy.mjs';
import { nextTime, stamp, gapLabel, validZone } from '../time.mjs';
import { createOmbreReader } from '../ombre.mjs';
import { loadConfig, checkConfig } from '../config.mjs';
import { tempConfig } from './helpers.mjs';

test('store writes atomically and reads back after a restart', () => {
  const config = tempConfig();
  const store = createStore(config.dataDir);
  store.update('messages', list => [...list, { id: 'a', text: 'x' }]);
  assert.deepEqual(createStore(config.dataDir).get('messages'), [{ id: 'a', text: 'x' }]);
  assert.equal(fs.readdirSync(config.dataDir).filter(f => f.endsWith('.tmp')).length, 0);
  assert.equal(createStore(config.dataDir).get('state').himConversation, null);
});

test('store refuses to silently replace a corrupt file', () => {
  const config = tempConfig();
  fs.mkdirSync(config.dataDir, { recursive: true });
  fs.writeFileSync(path.join(config.dataDir, 'messages.json'), '{not json');
  assert.throws(() => createStore(config.dataDir).get('messages'), /could not be read/);
});

test('his answer is checked: blank messages dropped, bad status ignored, long text clipped', () => {
  const out = cleanHimOutput({
    messages: ['  着いた。 ', '', 3, 'x'.repeat(5000)],
    status: { side: 'there', place: '廃ビル', doing: '待つ', until: '18:30' },
    word_photo: { place: '屋上', text: '空が近い。' },
  });
  assert.deepEqual(out.messages.slice(0, 1), ['着いた。']);
  assert.equal(out.messages[1].length, 4000);
  assert.deepEqual(out.status, { side: 'there', place: '廃ビル', doing: '待つ', until: '18:30', phone: 'free' });
  assert.deepEqual(out.wordPhoto, { place: '屋上', text: '空が近い。' });
  assert.equal(cleanHimOutput({ messages: [], status: { side: 'moon', place: 'x' } }).status, null);
  assert.equal(cleanHimOutput({ messages: [], word_photo: { place: 'x', text: ' ' } }).wordPhoto, null);
  assert.throws(() => cleanHimOutput(undefined), /not JSON/);
});

test('next turn time from "until"', () => {
  const now = new Date('2026-12-24T03:00:00Z'); // 12:00 Tokyo
  assert.equal(wakeFromUntil('15:30', now).toISOString(), '2026-12-24T06:30:00.000Z');
  assert.equal(wakeFromUntil('12:05', now).toISOString(), '2026-12-24T03:10:00.000Z', 'at least 10 minutes');
  assert.equal(wakeFromUntil('11:55', now).toISOString(), '2026-12-24T03:10:00.000Z', 'just passed is soon, not tomorrow');
  assert.equal(wakeFromUntil('07:00', now).toISOString(), '2026-12-24T15:00:00.000Z', 'at most 12 hours');
  assert.equal(wakeFromUntil('夜', now).toISOString(), '2026-12-24T06:00:00.000Z', 'unreadable: 3 hours');
  assert.equal(nextTime('25:00', now), null);
});

test('his clock is her clock: another zone, daylight saving, her phone changing zones', () => {
  const tz = 'America/New_York';
  // 12-24 03:00Z is 22:00 on the 23rd in New York (EST, UTC-5).
  const now = new Date('2026-12-24T03:00:00Z');
  assert.equal(stamp(now, tz), '12月23日（水）22:00');
  assert.equal(nextTime('23:30', now, tz).toISOString(), '2026-12-24T04:30:00.000Z');
  assert.equal(nextTime('07:00', now, tz).toISOString(), '2026-12-24T12:00:00.000Z', 'rolls to the next day');
  assert.equal(wakeFromUntil('23:30', now, tz).toISOString(), '2026-12-24T04:30:00.000Z');
  // Summer (EDT, UTC-4), and across the spring-forward night (2027-03-14).
  assert.equal(nextTime('09:00', new Date('2026-07-01T12:00:00Z'), tz).toISOString(), '2026-07-01T13:00:00.000Z', '08:00 EDT now, 09:00 the same day');
  assert.equal(nextTime('08:00', new Date('2027-03-14T03:00:00Z'), tz).toISOString(), '2027-03-14T12:00:00.000Z');
  assert.equal(validZone('America/New_York'), true);
  assert.equal(validZone('Mars/Base'), false);
  assert.equal(validZone(''), false);
});

test('time labels', () => {
  assert.equal(stamp(new Date('2026-12-24T03:05:00Z')), '12月24日（木）12:05');
  assert.equal(stamp(new Date('2026-12-24T15:05:00Z')), '12月25日（金）00:05', 'midnight is 00, not 24');
  assert.equal(gapLabel('2026-12-24T01:00:00Z', new Date('2026-12-24T03:05:00Z')), '2時間5分');
  assert.equal(gapLabel(null), '');
});

test('turn text for him and for the world', () => {
  const now = new Date('2026-12-24T03:05:00Z');
  const him = himTurn({
    now, lastRoundAt: '2026-12-24T02:05:00Z',
    newMessages: [{ text: 'お昼食べた？', date: '2026-12-24T03:01:00Z' }],
    happening: '廊下で誰かが呼んでいる。',
    lastStatus: { side: 'here', place: '研究室', doing: 'レポート', until: '13:00' },
  });
  assert.match(him, /【いま】12月24日（木）12:05（前回から1時間）/);
  assert.doesNotMatch(him, /東京/);
  assert.match(himTurn({ now, tz: 'America/New_York' }), /【いま】12月23日（水）22:05/);
  assert.match(him, /12:01「お昼食べた？」/);
  assert.match(him, /【まわりで】\n廊下で誰かが呼んでいる。/);
  assert.match(him, /此岸・研究室・レポート（13:00まで）/);
  assert.match(himTurn({ now }), /新しいメッセージはない。[\s\S]*まだ書いていない/);
  const world = worldTurn({ now, lastStatus: { side: 'there', place: '廃駅', doing: '歩く' }, recentWorld: [{ at: now.toISOString(), text: '風が強い。' }] });
  assert.match(world, /彼岸・廃駅・歩く/);
  assert.match(world, /風が強い。/);
});

test('workspaces: one custom agent per folder, default prompt and tools excluded, scripts never in his', () => {
  const config = tempConfig();
  fs.mkdirSync(path.join(config.dataDir, 'agents', 'him'), { recursive: true });
  fs.writeFileSync(path.join(config.dataDir, 'agents', 'him', 'AGENTS.md'), 'old layout');
  const ws = prepareWorkspaces(config);
  assert.equal(fs.existsSync(path.join(ws.him, 'AGENTS.md')), false, 'old rules file removed');
  const him = fs.readFileSync(path.join(ws.him, '.agents', 'agents', 'matsuyama.md'), 'utf8');
  const world = fs.readFileSync(path.join(ws.world, '.agents', 'agents', 'world.md'), 'utf8');
  assert.match(him, /\ntools: \["finish","search_web"\]\n/, 'he can search the web');
  assert.match(world, /\ntools: \["finish"\]\n/, 'the world cannot');
  assert.match(him, /You can search the web/);
  for (const file of [him, world]) {
    assert.match(file, /^---\n/);
    assert.match(file, /\nexcludeDefaultComponents: true\n/);
    assert.match(file, /\ncommandExecutionPolicy: off\n---\n/);
  }
  assert.match(him, /\nname: matsuyama\n/);
  assert.match(him, /he is the card/);
  assert.doesNotMatch(him, /secret game script/);
  assert.match(world, /secret game script/);
  assert.doesNotMatch(world, /he is the card/);
  assert.equal(fs.readdirSync(path.join(ws.him, '.agents', 'agents')).length, 1);
  assert.deepEqual([ws.himAgent, ws.worldAgent], ['matsuyama', 'world']);
  const settings = JSON.parse(fs.readFileSync(ws.settingsFile, 'utf8'));
  for (const rule of ['command(*)', 'read_file(*)', 'write_file(*)']) assert.ok(settings.permissions.deny.includes(rule));
  assert.deepEqual(settings.permissions.allow, []);
  assert.equal(fs.existsSync(path.join(ws.him, '.agents', 'mcp_config.json')), false);
  assert.doesNotMatch(him, /ombre/);
  const off = prepareWorkspaces(tempConfig({ webSearch: false }));
  const himOff = fs.readFileSync(path.join(off.him, '.agents', 'agents', 'matsuyama.md'), 'utf8');
  assert.match(himOff, /\ntools: \["finish"\]\n/, 'WEB_SEARCH=off takes it away');
});

test('her lines a few minutes apart reach him as one thing she said', () => {
  const now = new Date('2026-12-27T15:16:00Z'), tz = 'America/New_York';
  const m = (date, text) => ({ date, text, role: 'user' });
  const out = herLines([
    m('2026-12-27T14:47:42Z', 'トランプ...？'), m('2026-12-27T14:47:51Z', '想像と違った'), m('2026-12-27T14:48:12Z', 'その人は何て？'),
    m('2026-12-27T15:15:10Z', 'それってどこ？'),
  ], now, tz);
  assert.deepEqual(out, ['09:47〜09:48「トランプ...？　想像と違った　その人は何て？」', '10:15「それってどこ？」']);
  assert.deepEqual(herLines([m('2026-12-27T15:15:10Z', 'a'), m('2026-12-27T15:15:40Z', 'b')], now, tz), ['10:15「a　b」'], 'same minute: one time');
  const turn = himTurn({ now, tz, newMessages: [m('2026-12-27T15:15:10Z', 'a'), m('2026-12-27T15:15:40Z', 'b')] });
  assert.match(turn, /【彼女から】\n10:15「a　b」\n/);
});

test('his notes: she is someone in his life, not someone he serves', () => {
  const ws = prepareWorkspaces(tempConfig());
  assert.match(fs.readFileSync(path.join(ws.him, '.agents', 'agents', 'matsuyama.md'), 'utf8'), /\n- She and you talk by phone messages[^\n]*not someone you serve: nothing she sends is a task[^\n]*as between any two people\.\n/);
});

test('his notes: going to sleep, until is when he means to get up, not how long he sleeps', () => {
  const ws = prepareWorkspaces(tempConfig());
  const notes = fs.readFileSync(path.join(ws.him, '.agents', 'agents', 'matsuyama.md'), 'utf8');
  assert.match(notes, /or if someone comes to you\. Going to sleep, `until` is when you mean to get up, as you would set an alarm, not how long you will sleep: how the night goes is not yours to choose, and if you wake before then, your turn comes when you wake\. `side`/);
});

test('his notes: the inner voice is the thoughts of this moment, not a roundup of where things stand', () => {
  const ws = prepareWorkspaces(tempConfig());
  const notes = fs.readFileSync(path.join(ws.him, '.agents', 'agents', 'matsuyama.md'), 'utf8');
  assert.match(notes, /broken off where they break off; not a description of what you are doing, where you are or how you look, nor a roundup of where things stand\. It is yours alone/);
});

test('workspaces with memory: no MCP for him, the memory note and the keep field instead', () => {
  const config = tempConfig({ ombreUrl: 'http://127.0.0.1:18001', ombreToken: 'test-token' });
  fs.mkdirSync(path.join(config.dataDir, 'agents', 'him', '.agents'), { recursive: true });
  fs.writeFileSync(path.join(config.dataDir, 'agents', 'him', '.agents', 'mcp_config.json'), '{}');
  const ws = prepareWorkspaces(config);
  assert.equal(fs.existsSync(path.join(ws.him, '.agents', 'mcp_config.json')), false, 'old MCP config removed');
  assert.deepEqual(JSON.parse(fs.readFileSync(ws.settingsFile, 'utf8')).permissions.allow, []);
  const him = fs.readFileSync(path.join(ws.him, '.agents', 'agents', 'matsuyama.md'), 'utf8');
  assert.match(him, /\ntools: \["finish","search_web"\]\n/);
  assert.match(him, /【思い出すこと】/);
  assert.match(him, /`keep`/);
  assert.doesNotMatch(him, /test-token/);
  const schema = JSON.parse(fs.readFileSync(ws.himSchema, 'utf8'));
  assert.ok(schema.properties.keep, 'keep field with memory on');
  const off = prepareWorkspaces(tempConfig());
  assert.equal(JSON.parse(fs.readFileSync(off.himSchema, 'utf8')).properties.keep, undefined, 'no keep field without memory');
  assert.doesNotMatch(fs.readFileSync(path.join(off.him, '.agents', 'agents', 'matsuyama.md'), 'utf8'), /思い出すこと/);
});

test('agy envelope parsing', () => {
  const ok = parseEnvelope(JSON.stringify({ conversation_id: 'c1', status: 'success', response: '', structured_output: { messages: ['a'] }, usage: { input_tokens: 5 } }));
  assert.equal(ok.conversationId, 'c1');
  assert.deepEqual(ok.structured, { messages: ['a'] });
  const fenced = parseEnvelope('log line\n' + JSON.stringify({ conversation_id: 'c2', response: '```json\n{"happening":"x"}\n```' }));
  assert.deepEqual(fenced.structured, { happening: 'x' });
  assert.throws(() => parseEnvelope(JSON.stringify({ error: 'quota exceeded' })), /quota exceeded/);
  assert.throws(() => parseEnvelope(''), /printed nothing/);
});

test('Ombre reader only logs in and reads', async () => {
  const calls = [];
  const fakeFetch = async (url, options) => {
    calls.push([options.method, new URL(url).pathname]);
    if (url.endsWith('/auth/login')) return new Response('{}', { status: 200, headers: { 'Set-Cookie': 'ombre_session=abc; Path=/' } });
    return Response.json([{ id: 'b1', name: '初めての連絡', content: '彼女から', created: '2026-12-24', metadata: { domain: '日常' } }]);
  };
  const reader = createOmbreReader({ ombreUrl: 'http://ombre.test', ombreDashboardPassword: 'pw' }, fakeFetch);
  assert.equal(reader.enabled, true);
  const list = await reader.list();
  assert.deepEqual(list[0], { id: 'b1', title: '初めての連絡', text: '彼女から', domain: '日常', created: '2026-12-24', pinned: false });
  assert.deepEqual(calls, [['POST', '/auth/login'], ['GET', '/api/buckets']]);
  assert.equal(createOmbreReader({ ombreUrl: '', ombreDashboardPassword: '' }).enabled, false);
});

test('behind a proxy (PUBLIC_URL) the server counts as public: password required', () => {
  const local = loadConfig({ host: '127.0.0.1', publicUrl: '', appPassword: '' });
  assert.equal(local.loopback, true);
  assert.deepEqual(checkConfig(local), []);
  const proxied = loadConfig({ host: '127.0.0.1', publicUrl: 'https://example.test', appPassword: '' });
  assert.equal(proxied.loopback, false);
  assert.match(checkConfig(proxied).join(), /APP_PASSWORD is required/);
  assert.deepEqual(checkConfig(loadConfig({ host: '127.0.0.1', publicUrl: 'https://example.test', appPassword: 'x'.repeat(12) })), []);
});

test('prompt fingerprints: the card changes only his, the scripts only the world', () => {
  const config = tempConfig();
  const a = prepareWorkspaces(config);
  assert.equal(prepareWorkspaces(config).himPrompt, a.himPrompt, 'stable');
  fs.appendFileSync(config.cardFile, '\nnew line');
  const b = prepareWorkspaces(config);
  assert.notEqual(b.himPrompt, a.himPrompt);
  assert.equal(b.worldPrompt, a.worldPrompt);
  fs.appendFileSync(config.worldFile, '\nnew game');
  const c = prepareWorkspaces(config);
  assert.equal(c.himPrompt, b.himPrompt);
  assert.notEqual(c.worldPrompt, b.worldPrompt);
  assert.notEqual(prepareWorkspaces({ ...config, ombreUrl: 'http://x', ombreToken: 't' }).himPrompt, c.himPrompt, 'memory on changes his notes and schema');
});

test('the phone in his status: away or free, shown back to him; in the schema', () => {
  assert.equal(cleanHimOutput({ messages: [], status: { side: 'here', place: '大学', doing: '講義', until: '15:00', phone: 'away' } }).status.phone, 'away');
  assert.equal(cleanHimOutput({ messages: [], status: { side: 'here', place: '大学', doing: '講義', until: '15:00' } }).status.phone, 'free', 'missing: free');
  const turn = himTurn({ tz: 'Asia/Tokyo', lastStatus: { side: 'here', place: '大学', doing: '講義', until: '15:00', phone: 'away' } });
  assert.match(turn, /（15:00まで、スマホは見ない）/);
  assert.doesNotMatch(himTurn({ tz: 'Asia/Tokyo', lastStatus: { side: 'here', place: '大学', doing: '講義', until: '15:00', phone: 'free' } }), /スマホ/);
  const ws = prepareWorkspaces(tempConfig());
  const schema = JSON.parse(fs.readFileSync(ws.himSchema, 'utf8'));
  assert.deepEqual(schema.properties.status.properties.phone.enum, ['free', 'away']);
  assert.ok(schema.properties.status.required.includes('phone'));
});
