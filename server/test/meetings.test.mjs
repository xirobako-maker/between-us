import test from 'node:test';
import assert from 'node:assert/strict';
import { createStore } from '../store.mjs';
import { createEngine, cleanHimOutput } from '../rounds.mjs';
import { prepareWorkspaces } from '../prompts.mjs';
import { meetingForHer } from '../meetings.mjs';
import { createFakeRuntime } from '../fake-runtime.mjs';
import { createServer } from '../index.mjs';
import { tempConfig, quiet } from './helpers.mjs';

const wait = ms => new Promise(r => setTimeout(r, ms));
const EMPTY_WORLD = { around: [], offstage: [], to_him: [], to_her: [], later: [], settled: [], link: 'same' };
const status = (extra = {}) => ({ side: 'here', place: '研究室', doing: '録音の整理', until: '23:00', phone: 'free', ...extra });
const say = (...texts) => ({ lines: texts.map(text => ({ kind: 'say', text })), end: false });

// him: (prompt, n) => partial answer of his; world: (prompt, n) => partial world answer.
function setup({ him = () => ({}), world = () => ({}), config: overrides } = {}) {
  const config = tempConfig({ tickMs: 60_000, meetWorldEveryMs: 60 * 60_000, ...overrides });
  const store = createStore(config.dataDir);
  let h = 0, w = 0;
  const runtime = createFakeRuntime({
    script: async request => {
      if (request.workspace.endsWith('world')) return { conversationId: 'w', structured: { ...EMPTY_WORLD, ...world(request.prompt, ++w) } };
      return { conversationId: 'h', structured: { messages: [], status: status(), ...him(request.prompt, ++h) } };
    },
  });
  const events = [];
  const engine = createEngine({ config, store, runtime, workspaces: prepareWorkspaces(config), log: quiet, delay: async () => {} });
  engine.events.on('meeting', m => events.push(m));
  const calls = side => runtime.calls.filter(c => c.workspace.endsWith(side));
  const settle = async () => { await wait(60); await engine.idle(); await wait(10); await engine.idle(); };
  return { config, store, runtime, engine, calls, events, settle };
}

test('his answer about meeting is checked: a bad reply, empty lines and quotes around words are dropped', () => {
  const out = cleanHimOutput({
    messages: [], status: status(),
    invite_her: { place: '神保町の喫茶店', scene: 'コーヒーを飲む', words: '会わないか', time: '18:30' },
    invitation_reply: { accept: 'yes', words: 'x' },
    meeting: { lines: [{ kind: 'say', text: '「来たか」' }, { kind: 'shout', text: 'x' }, { kind: 'do', text: '' }, { kind: 'do', text: '車椅子を寄せる' }], end: true },
  });
  assert.deepEqual(out.inviteHer, { place: '神保町の喫茶店', scene: 'コーヒーを飲む', words: '会わないか', time: '18:30' });
  assert.equal(out.invitationReply, null, 'accept must be a boolean');
  assert.deepEqual(out.meeting, { lines: [{ kind: 'say', text: '来たか' }, { kind: 'do', text: '車椅子を寄せる' }], end: true });
  assert.equal(cleanHimOutput({ messages: [], status: status() }).meeting, null);
});

test('her page gets his stretch as he wrote it, after what the people there did, without clock times; an old narrated stretch keeps its narration', () => {
  const lines = [{ kind: 'do', text: '車椅子を寄せる' }, { kind: 'say', text: '来たか' }];
  const m = {
    id: 'm', from: 'her', status: 'on', place: '喫茶 桂', at: 'x', createdAt: 'x', himKnows: 'on', himSeenUntil: 'x', narratorConversation: 'n',
    entries: [
      { id: 'a', at: 'x', who: 'him', lines, around: ['16:00 店員が水を置いた。', '9:05  '] },
      { id: 'b', at: 'x', who: 'him', lines, around: [] },
      { id: 'c', at: 'x', who: 'him', lines, around: ['16:10 窓際の客が帰った。'], parts: [{ narration: '店里很安静。' }, { line: 1 }], narrating: false },
    ],
  };
  const her = meetingForHer(m);
  assert.deepEqual(her.entries[0], { id: 'a', at: 'x', who: 'him', lines, around: ['店員が水を置いた。'] });
  assert.deepEqual(her.entries[1], { id: 'b', at: 'x', who: 'him', lines });
  assert.deepEqual(her.entries[2], { id: 'c', at: 'x', who: 'him', lines, parts: [{ narration: '店里很安静。' }, { line: 1 }] });
  for (const key of ['himKnows', 'himSeenUntil', 'narratorConversation']) assert.ok(!(key in her), `${key} stays on the server`);
});

test('her invitation reaches him; he says yes for now and the meeting begins with his first stretch', async () => {
  const { store, engine, calls, events, settle } = setup({
    him: (p, n) => (n === 1 ? { invitation_reply: { accept: true, words: 'いいよ。' }, meeting: { lines: [{ kind: 'do', text: '入口の段差を確かめる' }, { kind: 'say', text: '来たか。' }], end: false } } : {}),
  });
  const m = engine.inviteHim({ place: '神保町「喫茶 桂」', scene: '一緒にコーヒーを飲む', words: '会いたい' });
  assert.equal(m.status, 'invited');
  await settle();
  const prompt = calls('him')[0].prompt;
  for (const part of ['【相見の誘い】', '場所：神保町「喫茶 桂」', 'どんなふうに：一緒にコーヒーを飲む', 'いつ：いますぐ', '彼女の言葉「会いたい」']) assert.ok(prompt.includes(part), part);
  const [meeting] = store.get('meetings');
  assert.equal(meeting.status, 'on');
  assert.equal(meeting.reply.text, 'いいよ。');
  assert.equal(meeting.entries.length, 1);
  assert.deepEqual(meeting.entries[0].lines, [{ kind: 'do', text: '入口の段差を確かめる' }, { kind: 'say', text: '来たか。' }]);
  assert.ok(!('parts' in meeting.entries[0]) && !('narrating' in meeting.entries[0]));
  assert.ok(calls('him')[0].prompt.includes('【相見の誘い】'));
  const last = events.at(-1);
  assert.deepEqual(last.entries[0].lines, meeting.entries[0].lines);
  for (const key of ['himKnows', 'himSeenUntil', 'narratorConversation']) assert.ok(!(key in last), `${key} stays on the server`);
  assert.ok(!('around' in last.entries[0]));
  // The people there heard him; her page sees it in the meeting, not in the world timeline.
  assert.ok(store.get('worldLog').some(w => w.kind === 'said' && w.to === '彼女' && w.meeting === meeting.id));
  assert.equal(engine.worldForHer().length, 0);
  engine.stop();
});

test('what she writes in the meeting becomes his next stretch, without a world step; he can end it', async () => {
  const { store, engine, calls, settle } = setup({
    him: (p, n) => (n === 1 ? { invitation_reply: { accept: true, words: '' } } : n === 2 ? { meeting: { ...say('またな。'), end: true } } : {}),
  });
  store.update('state', st => ({ ...st, worldAt: new Date().toISOString() }));
  const m = engine.inviteHim({ place: '駅前', words: '会おう' });
  await settle();
  engine.meetingSay(m.id, '「待った？」と聞いて隣に座る');
  engine.noteTyping();
  await settle(); await wait(80); await settle();
  assert.equal(calls('world').length, 0, 'the world stepped recently enough');
  const second = calls('him')[1].prompt;
  assert.ok(second.includes('【相見】彼女はいま、あなたと一緒にいる（駅前、'));
  assert.ok(second.includes('「待った？」と聞いて隣に座る'));
  const meeting = store.get('meetings')[0];
  assert.equal(meeting.status, 'ended');
  assert.equal(meeting.endedBy, 'him');
  assert.equal(meeting.himKnows, 'ended');
  assert.deepEqual(meeting.entries.map(e => e.who), ['her', 'him']);
  // Her line reached the world's record for the people there, never her timeline.
  assert.ok(store.get('worldLog').some(w => w.kind === 'her' && w.text.includes('待った')));
  assert.throws(() => engine.meetingSay(m.id, 'まだいる'), /no meeting on/);
  engine.stop();
});

test('in a meeting the world steps first when its last step was a while ago, and it is told she is there; what the people there did reaches her page before his stretch', async () => {
  const { store, engine, calls, events, settle } = setup({
    config: { meetWorldEveryMs: 0 },
    him: (p, n) => (n === 1 ? { invitation_reply: { accept: true, words: '' } } : { meeting: say('どうぞ。') }),
    world: () => ({ around: [{ time: '', who: '店員', text: '店員が水を二つ置いた。', toHim: false }] }),
  });
  const m = engine.inviteHim({ place: '喫茶店', words: '会おう' });
  await settle();
  engine.meetingSay(m.id, '水を飲む');
  await settle(); await wait(80); await settle();
  const worldPrompt = calls('world')[0].prompt;
  assert.ok(worldPrompt.includes('【相見】彼女がいま彼と一緒にいる（喫茶店、'));
  assert.ok(worldPrompt.includes('水を飲む'));
  assert.ok(calls('him')[1].prompt.includes('店員が水を二つ置いた。'));
  const stretch = store.get('meetings')[0].entries.find(e => e.who === 'him');
  assert.match(stretch.around[0], /^\d{2}:\d{2} 店員が水を二つ置いた。$/);
  const shown = events.at(-1).entries.find(e => e.who === 'him');
  assert.deepEqual(shown.around, ['店員が水を二つ置いた。']);
  assert.deepEqual(shown.lines, [{ kind: 'say', text: 'どうぞ。' }]);
  engine.stop();
});

test('in a meeting, when the world cannot step, his stretch still comes', async () => {
  const { store, engine, calls, settle } = setup({
    config: { meetWorldEveryMs: 0 },
    him: (p, n) => (n === 1 ? { invitation_reply: { accept: true, words: '' } } : { meeting: say('どうぞ。') }),
    world: () => { throw new Error('claude: the plan cannot be used here (exit 1)'); },
  });
  const m = engine.inviteHim({ place: '喫茶店', words: '会おう' });
  await settle();
  engine.meetingSay(m.id, '水を飲む');
  await settle(); await wait(80); await settle();
  assert.ok(calls('world').length >= 1, 'the world is asked first');
  assert.equal(calls('him').length, 2, 'and his stretch comes all the same');
  assert.deepEqual(store.get('meetings')[0].entries.find(e => e.who === 'him').lines, [{ kind: 'say', text: 'どうぞ。' }]);
  assert.equal(store.get('state').lastError, null);
  engine.stop();
});

test('his invitation: she declines and he is told once; a later one she accepts is set and she arrives when it is time', async () => {
  const { store, engine, calls, settle } = setup({
    him: (p, n) => (n === 1 ? { invite_her: { place: '研究室の近くの定食屋', scene: '夕飯', words: '飯でもどうだ', time: '' } } : n === 3 ? { invite_her: { place: '喫茶 桂', scene: 'コーヒー', words: '明日どうだ', time: '23:30' } } : {}),
  });
  engine.addUserMessage('おつかれ');
  await settle();
  let [m] = store.get('meetings');
  assert.equal(m.from, 'him');
  assert.equal(m.status, 'invited');
  engine.answerInvitation(m.id, { accept: false, words: '今日は親とご飯' });
  await settle();
  assert.ok(calls('him')[1].prompt.includes('【相見のこと】彼女はあなたの誘い（研究室の近くの定食屋、'));
  assert.ok(calls('him')[1].prompt.includes('を断った。彼女の言葉「今日は親とご飯」'));
  engine.addUserMessage('じゃあ明日は？');
  await settle();
  assert.ok(!calls('him')[2].prompt.includes('を断った'), 'told once');
  m = store.get('meetings')[1];
  assert.ok(new Date(m.at) > Date.now());
  engine.answerInvitation(m.id, { accept: true, words: '行く' });
  assert.equal(store.get('meetings')[1].status, 'set');
  await settle();
  assert.ok(calls('him')[3].prompt.includes('を受けた。'));
  if (new Date(m.at) - Date.now() > 10 * 60_000) assert.throws(() => engine.arrive(m.id), /not yet/);
  store.update('meetings', list => list.map(x => (x.id === m.id ? { ...x, at: new Date(Date.now() - 60_000).toISOString() } : x)));
  engine.arrive(m.id);
  await settle();
  assert.ok(calls('him').at(-1).prompt.includes('【相見】彼女が来た。'));
  engine.stop();
});

test('a meeting she goes quiet in ends after a while, and he is told at once even with his phone away', async () => {
  const { store, engine, calls, settle } = setup({
    // worldEveryMs: 0: the world's own step after a quiet while would come first and push his turn 1.5 s on.
    config: { meetIdleMs: 50, heartbeat: true, worldEveryMs: 0 },
    him: (p, n) => (n === 1 ? { invitation_reply: { accept: true, words: '' }, status: status({ phone: 'away', until: '23:59' }) } : {}),
  });
  engine.inviteHim({ place: '公園', words: '会おう' });
  await settle();
  await wait(80);
  engine.tick();
  await settle(); await wait(60); await settle();
  const meeting = store.get('meetings')[0];
  assert.equal(meeting.status, 'ended');
  assert.equal(meeting.endedBy, 'idle');
  assert.ok(calls('him').at(-1).prompt.includes('公園での相見が終わった：彼女から三時間なにもなく'));
  assert.equal(store.get('meetings')[0].himKnows, 'ended');
  engine.stop();
});

test('no invitation while he is across, or while one is open; being taken across ends a meeting', async () => {
  const { store, engine, settle } = setup({
    config: { heartbeat: true },
    him: (p, n) => (n === 1 ? { invitation_reply: { accept: true, words: '' } } : {}),
    world: (p, n) => (n === 1 ? { link: 'cut' } : {}),
  });
  const m = engine.inviteHim({ place: '駅', words: '会おう' });
  assert.throws(() => engine.inviteHim({ place: '別の駅', words: 'x' }), /already open/);
  await settle();
  assert.equal(store.get('meetings')[0].status, 'on');
  engine.runNow('heartbeat');
  await settle();
  const ended = store.get('meetings')[0];
  assert.equal(ended.status, 'ended');
  assert.equal(ended.endedBy, 'world');
  assert.throws(() => engine.inviteHim({ place: '駅', words: 'x' }), /across/);
  assert.throws(() => engine.meetingSay(m.id, 'x'), /no meeting on/);
  engine.stop();
});

test('a new conversation of his during a meeting carries the meeting so far', async () => {
  const { store, engine, calls, settle } = setup({
    him: (p, n) => (n === 1 ? { invitation_reply: { accept: true, words: '' }, meeting: say('よう。') } : {}),
  });
  const m = engine.inviteHim({ place: '駅', words: '会おう' });
  await settle();
  store.update('state', s => ({ ...s, himConversation: null }));
  engine.meetingSay(m.id, '手を振る');
  await settle(); await wait(80); await settle();
  const prompt = calls('him').at(-1).prompt;
  assert.ok(prompt.includes('◇ いまの相見：駅、'));
  assert.ok(prompt.includes('あなた「よう。」'));
  engine.stop();
});

test('the server takes her invitation and her lines, and the state carries the meetings', async () => {
  const config = tempConfig();
  const app = createServer(config, { runtime: createFakeRuntime(), log: quiet });
  const { server, engine } = app;
  engine.start();
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const post = (path, body) => fetch(base + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).then(async r => ({ status: r.status, body: await r.json() }));
  try {
    assert.equal((await post('/api/meetings', { place: '' })).status, 400);
    const made = await post('/api/meetings', { place: '駅前', scene: '散歩', words: '会おう' });
    assert.equal(made.body.meeting.status, 'invited');
    await wait(150); await engine.idle();
    const state = await fetch(base + '/api/state').then(r => r.json());
    assert.equal(state.meetings[0].status, 'on', 'the fake runtime says yes');
    assert.equal(state.link, 'open');
    const said = await post('/api/meetings/say', { id: made.body.meeting.id, text: 'こんにちは', clientId: 'abcdefgh-1' });
    assert.equal(said.body.entry.text, 'こんにちは');
    assert.equal((await post('/api/meetings/say', { id: 'nope', text: 'x' })).status, 400);
    const left = await post('/api/meetings/leave', { id: made.body.meeting.id });
    assert.equal(left.body.meeting.status, 'ended');
  } finally {
    await new Promise(r => { server.close(r); server.closeAllConnections(); });
  }
});
