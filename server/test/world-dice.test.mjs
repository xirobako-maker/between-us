import test from 'node:test';
import assert from 'node:assert/strict';
import { rollStretch, spansOf, placeOf, peopleAwakeHours, diceLine } from '../world-dice.mjs';
import { createStore } from '../store.mjs';
import { createEngine } from '../rounds.mjs';
import { prepareWorkspaces, worldTurn } from '../prompts.mjs';
import { createFakeRuntime } from '../fake-runtime.mjs';
import { tempConfig, quiet } from './helpers.mjs';

const T = iso => Date.parse(iso);
const tz = 'Asia/Tokyo';
// random() always just under 1: everything with any chance at all happens (as many times as it may); always 0: nothing does.
const always = () => 0.999999, never = () => 0;
const st = (at, place, doing) => ({ at, side: 'here', place, doing, until: '', phone: 'free' });

test('dice: his statuses over a stretch are the one in force at its start and each one written since', () => {
  const statuses = [st('2026-12-27T00:00:00Z', '自室', '机に向かう'), st('2026-12-27T02:00:00Z', '駅', '駅へ向かう'), st('2026-12-27T05:00:00Z', '研究室', '資料整理')];
  const spans = spansOf(statuses, T('2026-12-27T01:00:00Z'), T('2026-12-27T03:00:00Z'));
  assert.deepEqual(spans.map(s => [s.status.place, (s.to - s.from) / 3600_000]), [['自室', 1], ['駅', 1]]);
  assert.equal(placeOf({ place: '自宅', doing: '机に向かう' }), 'home');
  assert.equal(placeOf({ place: '大学', doing: '講義' }), 'work');
  assert.equal(placeOf({ place: '自宅', doing: '大学へ向かう' }), 'out', 'on the way to work is out, not home');
  assert.equal(placeOf({ place: '渋谷', doing: '喫茶店で人と会う' }), 'out');
  // 07:00–23:00 Tokyo only: 22:00–01:00 Tokyo is one hour of people being up.
  assert.equal(peopleAwakeHours(T('2026-12-27T13:00:00Z'), T('2026-12-27T16:00:00Z'), tz), 1);
});

test('dice: nothing when chance says nothing, and asleep in the small hours only a cold can come', () => {
  const day = { from: T('2026-12-27T00:00:00Z'), to: T('2026-12-27T09:00:00Z'), statuses: [st('2026-12-26T23:00:00Z', '自室', '机に向かう')], tz, month: 12 };
  assert.deepEqual(rollStretch({ ...day, random: never }), []);
  const night = rollStretch({ from: T('2026-12-27T15:00:00Z'), to: T('2026-12-27T20:00:00Z'), statuses: [st('2026-12-27T14:00:00Z', '自室', '眠っている')], tz, month: 12, random: always });
  assert.deepEqual(night.map(r => r.kind), ['cold'], 'asleep from midnight to five: no one is up, nothing happens around him');
});

test('dice: awake at home in the day everything can come, one large at most, and pacing holds medium and large back', () => {
  const input = { from: T('2026-12-27T00:00:00Z'), to: T('2026-12-27T09:00:00Z'), statuses: [st('2026-12-26T23:00:00Z', '自室', '机に向かう')], tz, month: 12, random: always };
  const rolls = rollStretch(input);
  const kinds = new Set(rolls.map(r => r.kind));
  for (const kind of ['luck', 'misc', 'body', 'cold', 'his', 'surroundings', 'others-life', 'close', 'contact', 'around']) assert.ok(kinds.has(kind), kind);
  assert.equal(rolls.filter(r => r.size === 'large').length, 1, 'never two large things in one stretch');
  assert.equal(rolls.find(r => r.kind === 'surroundings').note, 'animal', 'one small thing around him, the first that comes up');
  const paced = rollStretch({ ...input, recent: [{ at: T('2026-12-26T00:00:00Z'), size: 'medium', kind: 'cold' }] });
  assert.ok(paced.every(r => r.size === 'small'), 'a medium thing yesterday: no medium or large for three days');
  const later = rollStretch({ ...input, recent: [{ at: T('2026-12-17T00:00:00Z'), size: 'large', kind: 'his' }] });
  assert.ok(later.some(r => r.size === 'medium') && !later.some(r => r.size === 'large'), 'a large thing ten days ago: medium again, large not yet');
  assert.ok(rollStretch({ ...input, recent: [{ at: T('2026-12-01T00:00:00Z'), size: 'large', kind: 'his' }] }).some(r => r.size === 'large'), 'three weeks on, large again');
});

test('dice: each roll reads as one thing to write, and the world turn says when nothing was rolled', () => {
  assert.equal(diceLine({ kind: 'contact', size: 'small', tone: 'neutral' }), '誰かが彼に連絡してくる（メッセージやメール）（小：その日のうちに終わる）');
  assert.equal(diceLine({ kind: 'close', size: 'medium', tone: 'bad' }), '彼の近くにいる誰か（同僚、学生、知り合い）の身に起きること（中：ひと月たっても気にかかる、悪いこと）');
  assert.equal(diceLine({ kind: 'surroundings', size: 'small', tone: 'neutral', note: 'season' }), 'まわりの季節や天気のこと（小：その日のうちに終わる）');
  const now = new Date('2026-12-27T05:00:00Z');
  assert.match(worldTurn({ now, tz, dice: [{ kind: 'contact', size: 'small', tone: 'neutral' }] }), /【さいころ】（この間に偶然起きたこと。一つずつ、一つの出来事として）\n1\. 誰かが彼に連絡してくる/);
  assert.match(worldTurn({ now, tz, dice: [] }), /【さいころ】この間に偶然起きたことはない。/);
  assert.doesNotMatch(worldTurn({ now, tz }), /さいころ/, 'no dice, no line');
});

test('dice: rolled for the world\'s steps on this side only, and medium rolls kept for pacing', async () => {
  const config = tempConfig({ heartbeat: true, dice: true, tickMs: 60_000 });
  const store = createStore(config.dataDir);
  const runtime = createFakeRuntime({
    script: async request => (request.workspace.endsWith('world')
      ? { conversationId: 'w', structured: { around: [], offstage: [], to_him: [], to_her: [], later: [], settled: [], link: 'same' } }
      : { conversationId: 'h', structured: { messages: [], status: { side: 'here', place: '自室', doing: '机に向かう', until: '23:00', phone: 'free' } } }),
  });
  const realRandom = Math.random;
  Math.random = always;
  try {
    store.update('state', s => ({ ...s, worldAt: new Date(Date.now() - 6 * 3600_000).toISOString() }));
    store.update('presence', () => [{ ...st(new Date(Date.now() - 8 * 3600_000).toISOString(), '自室', '机に向かう') }]);
    const engine = createEngine({ config, store, runtime, workspaces: prepareWorkspaces(config), log: quiet, delay: async () => {} });
    engine.runNow('heartbeat'); await engine.idle();
    const world = () => runtime.calls.filter(c => c.workspace.endsWith('world'));
    assert.match(world()[0].prompt, /【さいころ】（この間に偶然起きたこと/);
    assert.ok(store.get('state').diceRecent.some(r => r.size === 'medium'), 'medium and large rolls are kept');
    store.update('state', s => ({ ...s, link: 'cut', worldAt: new Date(Date.now() - 6 * 3600_000).toISOString() }));
    engine.runNow('heartbeat'); await engine.idle();
    engine.stop();
    assert.doesNotMatch(world().at(-1).prompt, /さいころ/, 'across: the scripts and the games are what happens');
  } finally { Math.random = realRandom; }
});
