import test from 'node:test';
import assert from 'node:assert/strict';
import { createStore } from '../store.mjs';
import { createEngine } from '../rounds.mjs';
import { prepareWorkspaces, worldRecordLine, mailLine } from '../prompts.mjs';
import { createFakeRuntime } from '../fake-runtime.mjs';
import {
  names, samePerson, memoriesFrom, remember, peopleInTurn, createWorldMemory, packVector, unpackVector, cosine, entryId, EMBED_DIMENSIONS,
} from '../world-memory.mjs';
import { tempConfig, quiet } from './helpers.mjs';

const DAY = 86_400_000, HOUR = 3_600_000;
const NOW = Date.parse('2026-12-30T20:00:00Z');
const tz = 'America/New_York';
const lines = { recordLine: w => worldRecordLine(w, tz), mailLine: m => mailLine(m, tz) };
const at = ms => new Date(ms).toISOString();
const wait = ms => new Promise(r => setTimeout(r, ms));

// A fake embedder: a text's vector is made of the topics it mentions, plus a little noise of its own.
const TOPICS = ['LORD', '喫茶', '招待', '録音', '雪', '病院'];
function fakeEmbed() {
  const calls = [];
  const embed = async (texts, role) => {
    calls.push({ texts, role });
    return texts.map(text => {
      const v = Array.from({ length: EMBED_DIMENSIONS }, (_, i) => Math.sin(i * 7.3 + text.length * 1.7 + text.charCodeAt(0)) * 0.15);
      TOPICS.forEach((t, k) => { if (text.includes(t)) for (let i = k * 100; i < k * 100 + 100; i++) v[i] += 1; });
      return v;
    });
  };
  embed.model = 'fake-embedding';
  embed.calls = calls;
  return embed;
}

test('names: people, not him and not a crowd; two ways of naming one person are one', () => {
  assert.deepEqual(names('佐伯、岡本圭介'), ['佐伯', '岡本圭介']);
  assert.deepEqual(names('佐伯と岡本'), ['佐伯', '岡本']);
  assert.deepEqual(names('廊下の学生たち'), []);
  assert.deepEqual(names('松山'), []);
  assert.ok(samePerson('佐伯', '佐伯俊介'));
  assert.ok(samePerson('院生 佐伯', '佐伯'));
  assert.ok(!samePerson('佐伯', '岡本'));
});

test('int8 vectors keep their direction', () => {
  const a = Array.from({ length: 16 }, (_, i) => Math.cos(i)), b = a.map(x => x * 3);
  assert.ok(cosine(unpackVector(packVector(a)), unpackVector(packVector(b))) > 0.999);
});

// Older record: 岡本 met days ago (MR. LORD), 佐伯 every day (snow, recordings), and filler.
function olderRecord() {
  const log = [];
  log.push({ at: at(NOW - 6 * DAY), kind: 'to_him', from: '岡本圭介', text: '掲示板に「MR. LORD」というアカウントがありました。', importance: 6 });
  log.push({ at: at(NOW - 6 * DAY + HOUR), kind: 'sent', to: '岡本圭介', text: 'どの掲示板でしたか。' });
  log.push({ at: at(NOW - 5 * DAY), kind: 'around', who: '喫茶店の女', text: '黒髪の女が喫茶店の奥の席で「ゲームがある」と言い、招待は数日後にメールで来ると告げた。', importance: 8 });
  for (let i = 0; i < 40; i++) log.push({ at: at(NOW - 4 * DAY + i * HOUR), kind: 'around', who: '佐伯俊介', text: `佐伯が研究室で書類を片づけている（${i}）。`, importance: 3 });
  log.push({ at: at(NOW - 3 * DAY), kind: 'around', who: '佐伯俊介', text: '佐伯が「先生の聞き取りは誘導ですよ」と言い切って、録音の山を指した。', importance: 6 });
  log.push({ at: at(NOW - 2 * DAY), kind: 'around', who: '佐伯俊介', text: '雪で電車が止まり、佐伯は研究室に泊まった。', importance: 5 });
  return log;
}

test('each person carries what they were there for: the last few, what stayed, what he said to them', () => {
  const older = memoriesFrom({ worldLog: olderRecord(), ...lines });
  const got = remember({ older, people: ['岡本', '佐伯'], now: NOW, query: '' });
  const okamoto = got.people.find(p => p.person === '岡本');
  assert.ok(okamoto.lines.some(l => l.includes('MR. LORD')), 'the message he sent about the account');
  assert.ok(okamoto.lines.some(l => l.includes('彼→岡本圭介（スマホから）')), 'his answer');
  assert.ok(!okamoto.lines.some(l => l.includes('佐伯')), 'not someone else’s day');
  const saeki = got.people.find(p => p.person === '佐伯');
  assert.ok(saeki.lines.some(l => l.includes('誘導ですよ')), 'what stayed with him outlasts the filler');
  assert.ok(saeki.lines.length <= 4 + 3 + 2 + 1);
});

test('the talk brings back rare words in common, and things that belong to no one present', () => {
  const older = memoriesFrom({ worldLog: olderRecord(), ...lines });
  const got = remember({ older, people: ['佐伯'], now: NOW, query: '招待のメールが届いた。喫茶店で言われたとおりだ。' });
  assert.ok(got.topics.some(l => l.includes('喫茶店の奥の席')), got.topics.join('\n'));
});

test('close in meaning counts only when it stands out from the rest', async () => {
  const embed = fakeEmbed();
  const config = tempConfig();
  const store = createStore(config.dataDir);
  store.update('worldLog', () => olderRecord());
  const memory = createWorldMemory({ store, embed, log: quiet });
  const done = await memory.embedPending(lines);
  assert.equal(done.embedded, olderRecord().filter(w => (w.importance ?? 3) >= 3).length, 'filler under importance 3 gets no vector');
  assert.equal(store.get('worldVectors').model, 'fake-embedding');
  const older = memoriesFrom({ worldLog: store.get('worldLog'), ...lines });
  // No shared words: only the meaning (the fake topic 喫茶) links them.
  const recall = await memory.recall('LORD');
  const got = remember({ older, people: [], now: NOW, query: 'LORD', recall });
  assert.ok(got.topics.some(l => l.includes('MR. LORD')), got.topics.join('\n'));
  assert.ok(!got.topics.some(l => l.includes('雪で電車')), 'an unrelated line is not brought back');
  // A second run embeds nothing new; a model change starts over.
  assert.equal((await memory.embedPending(lines)).embedded, 0);
  const other = fakeEmbed(); other.model = 'another-model';
  assert.ok((await createWorldMemory({ store, embed: other, log: quiet }).embedPending(lines)).embedded > 0);
});

test('without a key, or when Gemini fails, memory still works by words', async () => {
  const config = tempConfig();
  const store = createStore(config.dataDir);
  store.update('worldLog', () => olderRecord());
  const none = createWorldMemory({ store, embed: null, log: quiet });
  assert.equal(await none.recall('LORD'), null);
  const broken = async () => { throw new Error('Gemini embeddings answered 503'); };
  broken.model = 'fake-embedding';
  const failing = createWorldMemory({ store, embed: broken, log: quiet });
  assert.deepEqual(await failing.embedPending(lines), { embedded: 0, pending: olderRecord().filter(w => (w.importance ?? 3) >= 3).length, floor: null });
  const got = await failing.forTurn({ lines, shownIds: new Set(), record: [], status: null, said: [{ to: '岡本', text: 'その掲示板、LORDの件です。' }], sent: [], dueLater: [], mails: [], now: NOW });
  assert.ok(got.people.find(p => p.person === '岡本'));
});

test('people in a turn: whom he spoke to, who is due, who was around, who mailed her', () => {
  const people = peopleInTurn({
    said: [{ to: '佐伯' }], sent: [{ to: '岡本' }], dueLater: [{ who: '教授' }],
    record: [{ kind: 'around', who: '廊下の学生たち' }, { kind: 'to_him', from: '佐伯俊介' }],
    mails: [{ from: '東京湾岸総合病院', to: 'her' }],
  });
  assert.deepEqual(people, ['佐伯', '岡本', '教授', '東京湾岸総合病院']);
});

test('the world turn shows what people carry from before the record, and the log moves its oldest lines to the archive', async () => {
  const config = tempConfig({ heartbeat: true, tickMs: 60_000 });
  const store = createStore(config.dataDir);
  const old = olderRecord();
  const filler = Array.from({ length: 1000 }, (_, i) => ({ at: at(NOW - DAY + i * 1000), kind: 'around', who: '', text: `時計が進む（${i}）。` }));
  store.update('worldLog', () => [...old, ...filler].slice(-1000));
  store.update('worldArchive', () => [...old, ...filler].slice(0, -1000));
  store.update('presence', () => [{ side: 'here', place: '研究室', doing: '岡本からの返事を待っている', until: '23:00', phone: 'free', at: at(Date.now() - HOUR) }]);
  const embed = fakeEmbed();
  const worldMemory = createWorldMemory({ store, embed, log: quiet });
  await worldMemory.embedPending(lines);
  let w = 0;
  const runtime = createFakeRuntime({
    script: async request => (request.workspace.endsWith('world')
      ? { conversationId: 'w', structured: { around: [], offstage: [], to_him: w++ === 0 ? [{ time: '', from: '岡本圭介', text: 'LORDの掲示板の名前です。', waits: false, importance: 5 }] : [], to_her: [], later: [], settled: [], link: 'same' } }
      : { conversationId: 'h', structured: { messages: [], status: { side: 'here', place: '研究室', doing: '返事を読む', until: '23:00', phone: 'free' } } }),
  });
  const engine = createEngine({ config, store, runtime, workspaces: prepareWorkspaces(config), worldMemory, log: quiet, delay: async () => {} });
  engine.runNow('heartbeat');
  await engine.idle(); await wait(30); await engine.idle();
  engine.stop();
  const worldPrompt = runtime.calls.find(c => c.workspace.endsWith('world')).prompt;
  assert.doesNotMatch(worldPrompt, /【それぞれが前から覚えていること】[\s\S]*■岡本/, 'nobody named 岡本 is in this turn yet');
  // The record now ends with 岡本's message: in the next turn he is someone present, and what he was there for comes back.
  const log = store.get('worldLog');
  assert.equal(log.length, 1000, 'the log keeps the last thousand');
  assert.equal(log.at(-1).importance, 5);
  assert.ok(log.at(-1).id, 'new lines get an id');
  assert.ok(store.get('worldArchive').some(x => x.text.includes('MR. LORD')), 'older lines moved to the archive');
  const next = await worldMemory.forTurn({ lines, shownIds: new Set(log.slice(-30).map(entryId)), record: log.slice(-30), status: store.get('presence').at(-1), said: [], sent: [], dueLater: [], mails: [], now: Date.now() });
  const okamoto = next.people.find(p => p.person === '岡本圭介');
  assert.ok(okamoto && okamoto.lines.some(l => l.includes('MR. LORD')), JSON.stringify(next));
});
