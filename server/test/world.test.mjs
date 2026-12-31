import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createStore } from '../store.mjs';
import { createEngine, cleanWorldOutput, cleanHimOutput, currentLedger } from '../rounds.mjs';
import { prepareWorkspaces, worldTurn } from '../prompts.mjs';
import { createFakeRuntime } from '../fake-runtime.mjs';
import { createServer } from '../index.mjs';
import { tempConfig, quiet } from './helpers.mjs';

const wait = ms => new Promise(r => setTimeout(r, ms));
const EMPTY_WORLD = { around: [], offstage: [], to_him: [], to_her: [], later: [], settled: [], link: 'same' };
const status = (extra = {}) => ({ side: 'here', place: '研究室', doing: '録音の整理', until: '23:00', phone: 'free', ...extra });

// world: (prompt, n) => partial world answer; him: (prompt, n) => partial answer of his.
function setup({ world = () => ({}), him = () => ({}), config: overrides } = {}) {
  const config = tempConfig({ heartbeat: true, talkFollowMs: 30, worldMailDelayMs: 30, tickMs: 60_000, ...overrides });
  const store = createStore(config.dataDir);
  let w = 0, h = 0;
  const runtime = createFakeRuntime({
    script: async request => (request.workspace.endsWith('world')
      ? { conversationId: 'w', structured: { ...EMPTY_WORLD, ...world(request.prompt, ++w) } }
      : { conversationId: 'h', structured: { messages: [], status: status(), ...him(request.prompt, ++h) } }),
  });
  const engine = createEngine({ config, store, runtime, workspaces: prepareWorkspaces(config), log: quiet, delay: async () => {} });
  const calls = side => runtime.calls.filter(c => c.workspace.endsWith(side === 'world' ? 'world' : 'him'));
  return { config, store, runtime, engine, calls };
}

test('the world answer is checked: times, lists, his own name and a bad link are dropped', () => {
  const out = cleanWorldOutput({
    around: [{ time: '9:05', who: '同僚', text: '廊下で声をかけられる。', toHim: true }, { time: 'x', who: '', text: '' }],
    offstage: [{ who: '教授', text: '学科長に話を通した。' }],
    to_him: [{ time: '10:00', from: '学生の佐伯', text: '質問があります', waits: true }, { from: '松山', text: '自分宛て' }],
    to_her: [{ from: '修志舘大学病院', subject: 'ご連絡', text: '本文' }, { from: 'リュウジ', subject: 'x', text: 'y' }],
    later: [{ time: '14:30', who: '佐伯', place: '研究室', text: '訪ねてきた。', toHim: true }, { time: '', text: 'no time' }],
    settled: [{ who: '佐伯', topic: '人物', fact: '院生。' }],
    link: 'sideways',
  });
  assert.deepEqual(out.around, [{ time: '09:05', who: '同僚', text: '廊下で声をかけられる。', toHim: true }]);
  assert.equal(out.toHim.length, 1);
  assert.equal(out.toHer.length, 1);
  assert.equal(out.later.length, 1);
  assert.equal(out.link, null);
  assert.deepEqual(cleanWorldOutput({ happening: '雨が降り出した。' }).around[0].text, '雨が降り出した。');
});

test('his answer can carry words out loud, messages to others and a mail to her', () => {
  const out = cleanHimOutput({ messages: [], status: status(), say: [{ to: '佐伯', text: 'どうぞ。' }, { to: '', text: 'x' }], send: [{ to: '彼女', text: 'no' }, { to: '教授', text: 'お時間を' }], mail: { subject: '今夜', text: '遅くなる。' } });
  assert.deepEqual(out.say, [{ to: '佐伯', text: 'どうぞ。' }]);
  assert.deepEqual(out.send, [{ to: '教授', text: 'お時間を' }], 'her messages go in messages, not send');
  assert.deepEqual(out.mail, { subject: '今夜', text: '遅くなる。' });
});

test('the ledger keeps the latest fact per person and topic', () => {
  const ledger = currentLedger([{ who: 'A', topic: '人物', fact: '1' }, { who: 'A', topic: '近況', fact: '2' }, { who: 'A', topic: '人物', fact: '3' }]);
  assert.deepEqual(ledger.map(x => x.fact), ['3', '2']);
});

test('the world turn lays out what he said, what he sent, mail, plans, the ledger and his phone', () => {
  const at = '2026-12-24T15:00:00.000Z';
  const prompt = worldTurn({
    now: new Date('2026-12-24T16:00:00Z'), tz: 'Asia/Tokyo', lastWorldAt: at,
    said: [{ at, kind: 'said', to: '佐伯', text: 'どうぞ。' }], sent: [{ at, kind: 'sent', to: '教授', text: 'お時間を' }],
    mails: [{ date: at, from: '病院', to: 'her', subject: 'ご連絡', text: '本文' }],
    dueLater: [{ at, who: '佐伯', place: '研究室', text: '訪ねてきた。', toHim: true }],
    ledger: [{ who: '佐伯', topic: '人物', fact: '院生。' }], link: 'cut',
  });
  for (const part of ['【前回から彼が声に出したこと】', '彼→佐伯（声に出して）「どうぞ。」', '彼→教授（スマホから）「お時間を」', '病院→彼女 件名「ご連絡」', '【前に決めておいた、いまの時刻のこと】', '佐伯／人物：院生。', '【彼のスマホ】どこにも繋がらない'])
    assert.ok(prompt.includes(part), part);
});

test('someone speaks to him, he answers out loud, and the world answers back soon after', async () => {
  const { store, engine, calls } = setup({
    world: (p, n) => (n === 1 ? { around: [{ time: '', who: '佐伯', text: '院生の佐伯が研究室の戸口に立っている。「先生、少しいいですか」', toHim: true }], settled: [{ who: '佐伯', topic: '人物', fact: '松山の研究室の院生。' }] } : n === 2 ? { around: [{ time: '', who: '佐伯', text: '佐伯は頷いて椅子に座った。', toHim: false }] } : {}),
    him: (p, n) => (n === 1 ? { say: [{ to: '佐伯', text: 'どうぞ。' }] } : {}),
  });
  engine.runNow('heartbeat');
  await engine.idle(); await wait(80); await engine.idle();
  engine.stop();
  assert.equal(calls('world').length, 2, 'his words went back to the world');
  assert.match(calls('him')[0].prompt, /「先生、少しいいですか」（あなたに）/);
  assert.match(calls('world')[1].prompt, /【前回から彼が声に出したこと】\n.*彼→佐伯（声に出して）「どうぞ。」/);
  assert.match(calls('world')[1].prompt, /佐伯／人物：松山の研究室の院生。/);
  assert.match(calls('him')[1].prompt, /椅子に座った/);
  assert.equal(store.get('state').talkChain, 0, 'he stopped talking, so no more quick rounds');
});

test('a message he sends from his phone reaches the world a little later, and an answer comes back to him', async () => {
  const { engine, calls } = setup({
    world: (p, n) => (n === 1 ? { to_him: [{ time: '', from: '岡本', text: '掲示板に「MR. LORD」というアカウントがありました。', waits: false }] } : n === 2 ? { to_him: [{ time: '', from: '岡本', text: '掲示板の名前はあとで送ります。', waits: false }] } : {}),
    him: (p, n) => (n === 1 ? { send: [{ to: '岡本', text: 'どの掲示板でしたか。' }] } : {}),
  });
  engine.runNow('heartbeat');
  await engine.idle(); await wait(80); await engine.idle();
  engine.stop();
  assert.equal(calls('world').length, 2, 'a world round followed his message');
  assert.match(calls('world')[1].prompt, /【前回から彼がスマホから送ったもの】\n.*彼→岡本（スマホから）「どの掲示板でしたか。」/);
  assert.equal(calls('him').length, 2, 'the answer reached him');
  assert.match(calls('him')[1].prompt, /掲示板の名前はあとで送ります。/);
});

test('quick rounds stop after a few in a row', async () => {
  const { calls, engine } = setup({ config: { talkChainMax: 2 }, him: () => ({ say: [{ to: '佐伯', text: '続けて。' }] }) });
  engine.runNow('heartbeat');
  for (let i = 0; i < 6; i++) { await engine.idle(); await wait(50); }
  engine.stop();
  assert.equal(calls('him').length, 3, 'the first turn and two quick ones');
});

test('messages back and forth stop after a few in a row too', async () => {
  const { calls, engine } = setup({
    config: { talkChainMax: 2 },
    world: () => ({ to_him: [{ time: '', from: '岡本', text: 'はい。', waits: false }] }),
    him: () => ({ send: [{ to: '岡本', text: 'それで？' }] }),
  });
  engine.runNow('heartbeat');
  for (let i = 0; i < 8; i++) { await engine.idle(); await wait(50); }
  engine.stop();
  assert.equal(calls('him').length, 3, 'the first turn and two answers');
});

test('across: his phone reaches nothing (her page still shows where he is and his inner voice), then only her once he is through his first game', async () => {
  let worldSays = { link: 'cut' };
  const { store, engine, calls } = setup({
    world: () => worldSays,
    him: (p, n) => ({ inner_voice: `心の声${n}`, messages: [`メッセージ${n}`], mail: { subject: 's', text: `メール${n}` }, send: [{ to: '教授', text: '連絡' }], status: status({ side: 'there', place: '地下道' }), word_photo: { place: '地下道', text: '暗い' } }),
  });
  engine.runNow('heartbeat'); await engine.idle();
  assert.equal(engine.link, 'cut');
  assert.match(calls('him')[0].prompt, /【スマホ】どこにも繋がらない/);
  assert.equal(store.get('messages').length, 0, 'nothing he writes reaches her');
  assert.equal(engine.mailsForHer().length, 0);
  assert.equal(store.get('worldLog').filter(w => w.kind === 'sent').length, 0);
  engine.addUserMessage('どこにいるの'); await wait(100); await engine.idle();
  assert.equal(calls('him').length, 1, 'her message does not start a turn');
  assert.ok(!store.get('presence').at(-1).hidden, 'where he is shows on her page as usual');
  assert.equal(store.get('presence').at(-1).side, 'there');
  assert.ok(store.get('wordPhotos').at(-1).hidden, 'his word photo does not reach her');
  assert.ok(!store.get('voices').at(-1).hidden, 'his inner voice while across shows on her page as usual');
  assert.deepEqual(store.get('voices').at(-1).messageIds, []);
  worldSays = { link: 'her', to_him: [{ time: '', from: '教授', text: '届くはずのない連絡', waits: false }] };
  engine.runNow('heartbeat'); await engine.idle();
  engine.stop();
  assert.equal(engine.link, 'her');
  const last = calls('him').at(-1).prompt;
  assert.match(last, /「どこにいるの」/, 'what she wrote meanwhile reaches him at once');
  assert.match(last, /【スマホ】彼女にだけ繋がる/);
  assert.doesNotMatch(last, /届くはずのない連絡/, 'nobody else gets through');
  assert.equal(store.get('messages').filter(m => m.role === 'assistant').length, 1);
});

test('mail: the world writes to her now or later, she writes back, and the world answers', async () => {
  const { store, engine, calls } = setup({
    world: (p, n) => (n === 1 ? { to_her: [{ time: '', from: '修志舘大学 研究室 佐伯', subject: '松山先生のことで', text: '先生の様子が気になって。' }, { time: '09:00', from: '佐伯', subject: '追伸', text: '明日また。' }] } : {}),
  });
  const mails = [];
  engine.events.on('mail', m => mails.push(m));
  engine.runNow('heartbeat'); await engine.idle();
  assert.equal(mails.length, 1, 'the later one waits for its time');
  assert.equal(engine.mailsForHer().length, 1);
  store.update('mails', list => list.map(m => (m.sentAt ? m : { ...m, date: new Date(Date.now() - 1000).toISOString() })));
  engine.tick();
  assert.equal(mails.length, 2, 'sent once its time came');
  assert.throws(() => engine.addUserMail({ to: '知らない人', subject: 'x', text: 'y' }), /unknown recipient/);
  engine.addUserMail({ to: '修志舘大学 研究室 佐伯', subject: 'Re: 松山先生のことで', text: '教えてくれてありがとう。' });
  await wait(80); await engine.idle();
  engine.stop();
  assert.equal(calls('world').length, 2, 'her mail reached the world on its own');
  assert.match(calls('world')[1].prompt, /彼女→修志舘大学 研究室 佐伯 件名「Re: 松山先生のことで」\n教えてくれてありがとう。/);
  assert.equal(calls('him').length, 1, 'nothing reached him, so he had no extra turn');
});

test('her mail to him is a turn of his, and he can mail her back', async () => {
  const { engine, calls } = setup({ config: { heartbeat: false }, him: () => ({ mail: { subject: 'Re: 週末', text: '空けておく。' } }) });
  engine.addUserMail({ to: 'him', subject: '週末', text: '会える？' });
  await wait(100); await engine.idle();
  engine.stop();
  assert.match(calls('him')[0].prompt, /【彼女からのメール】\n.*件名「週末」\n会える？/);
  const back = engine.mailsForHer().find(m => m.from === 'him');
  assert.equal(back.subject, 'Re: 週末');
  assert.equal(back.to, 'her');
});

test('someone the world set to come at a time wakes him then', async () => {
  const { store, engine, calls } = setup({
    world: (p, n) => (n === 1 ? { later: [{ time: '23:59', who: '佐伯', place: '研究室', text: '佐伯が資料を届けに来た。', toHim: true }] } : n === 2 ? { around: [{ time: '', who: '佐伯', text: '佐伯が資料を置いていった。', toHim: false }] } : {}),
  });
  engine.runNow('heartbeat'); await engine.idle();
  assert.equal(store.get('scheduled').length, 1);
  store.update('scheduled', list => list.map(l => ({ ...l, at: new Date(Date.now() - 1000).toISOString() })));
  engine.tick(); await wait(20); await engine.idle();
  engine.stop();
  assert.equal(calls('world').length, 2);
  assert.match(calls('world')[1].prompt, /【前に決めておいた、いまの時刻のこと】\n.*佐伯（研究室）：佐伯が資料を届けに来た。（彼に）/);
  assert.equal(store.get('scheduled')[0].status, 'done');
  assert.match(calls('him')[1].prompt, /資料を置いていった/);
});

test('the page: mail can be read, sent and marked read; what he wrote while across stays hidden', async () => {
  const config = tempConfig();
  const app = createServer(config, { log: quiet });
  await new Promise(r => app.server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${app.server.address().port}`;
  const { store } = app;
  store.update('mails', () => [{ id: 'mail-00000001', from: '病院', to: 'her', subject: 'ご連絡', text: '本文', date: new Date().toISOString(), sentAt: new Date().toISOString(), readAt: null }]);
  store.update('presence', () => [{ side: 'here', place: '自宅', doing: '読書', at: new Date().toISOString() }, { side: 'there', place: '地下道', doing: '走る', at: new Date().toISOString(), hidden: true }]);
  store.update('voices', () => [{ id: 'v1', at: new Date().toISOString(), kind: 'reply', side: 'here', place: '自宅', text: '見える', messageIds: [] }, { id: 'v2', at: new Date().toISOString(), kind: 'heartbeat', side: 'there', place: '地下道', text: '見えない', messageIds: [], hidden: true }]);
  const post = (path, body) => fetch(base + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  try {
    const state = await (await fetch(base + '/api/state')).json();
    assert.equal(state.presence.length, 1);
    assert.equal(state.mails.length, 1);
    assert.deepEqual(state.voices.map(v => v.id), ['v1']);
    assert.equal((await post('/api/mail', { to: '病院', subject: 'Re: ご連絡', text: '伺います。', id: 'client-mail-01' })).status, 200);
    assert.equal((await post('/api/mail', { to: '誰か', text: 'x' })).status, 400);
    assert.equal((await (await post('/api/mail/read', { ids: ['mail-00000001'] })).json()).marked, 1);
    const after = await (await fetch(base + '/api/state')).json();
    assert.equal(after.mails.length, 2);
    assert.ok(after.mails.find(m => m.id === 'mail-00000001').readAt);
  } finally {
    app.server.close();
  }
});

test('the page sees what reached him, what he said and sent, never what happened out of his sight', async () => {
  const { engine } = setup({
    world: (p, n) => (n === 1 ? {
      around: [{ time: '', who: '佐伯', text: '院生の佐伯が「先生、少しいいですか」と声をかけた。', toHim: true }],
      offstage: [{ who: '佐伯', text: '佐伯は帰りに先生の噂を友人に話すことにした。' }],
      to_him: [{ time: '', from: '岡本', text: '掲示板の件です。', waits: false }],
    } : {}),
    him: (p, n) => (n === 1 ? { say: [{ to: '佐伯', text: 'どうぞ。' }], send: [{ to: '岡本', text: 'ありがとうございます。' }] } : {}),
  });
  const pushed = [];
  engine.events.on('world', list => pushed.push(...list));
  engine.runNow('heartbeat');
  await engine.idle(); await wait(80); await engine.idle();
  engine.stop();
  const kinds = pushed.map(w => w.kind);
  assert.ok(kinds.includes('around') && kinds.includes('to_him') && kinds.includes('said') && kinds.includes('sent'), kinds.join());
  assert.ok(!kinds.includes('offstage'), 'out of his sight stays out');
  assert.ok(pushed.every(w => w.id && w.at && w.text && !('importance' in w) && !('deliveredAt' in w)));
  assert.equal(pushed.find(w => w.kind === 'around').toHim, true);
  assert.deepEqual(engine.worldForHer().map(w => w.id), pushed.map(w => w.id));

  const config = tempConfig();
  const app = createServer(config, { log: quiet });
  await new Promise(r => app.server.listen(0, '127.0.0.1', r));
  const at = new Date().toISOString();
  app.store.update('worldLog', () => [
    { id: 'w1', at, kind: 'around', who: '佐伯', text: '声をかけた。', toHim: true, importance: 3, deliveredAt: null },
    { id: 'w2', at, kind: 'offstage', who: '佐伯', text: '噂を話す。' },
    { at, kind: 'said', to: '佐伯', text: 'どうぞ。', deliveredAt: at },
  ]);
  try {
    const state = await (await fetch(`http://127.0.0.1:${app.server.address().port}/api/state`)).json();
    assert.deepEqual(state.world.map(w => w.kind), ['around', 'said']);
    assert.equal(state.world[1].id, `${at}|said|佐伯`, 'an old line without an id still gets a steady one');
  } finally {
    app.server.close();
  }
});

test('a world that has not moved for a while takes a step on its own; he follows only if it reached him', async () => {
  const { store, engine, calls } = setup({ config: { worldEveryMs: 45 * 60_000, tickMs: 60_000 } });
  const ago = min => new Date(Date.now() - min * 60_000).toISOString();
  const ahead = min => new Date(Date.now() + min * 60_000).toISOString();
  store.update('state', s => ({ ...s, worldAt: ago(30), nextWakeAt: ahead(180) }));
  engine.start(); await wait(30); await engine.idle();
  assert.equal(calls('world').length, 0, 'thirty minutes is not a while');
  engine.stop();
  store.update('state', s => ({ ...s, worldAt: ago(50) }));
  engine.start(); await wait(30); await engine.idle();
  assert.equal(calls('world').length, 1, 'fifty minutes is');
  assert.equal(calls('him').length, 0, 'nothing reached him, so he does not move');
  assert.ok(Date.now() - new Date(store.get('state').worldAt) < 5000);
  engine.stop();
  store.update('state', s => ({ ...s, worldAt: ago(50) }));
  engine.start(); await wait(30); await engine.idle();
  assert.equal(calls('world').length, 1, 'not tried again right away');
  engine.stop();
});

test('the world steps on its own only when nothing else will move it soon', async () => {
  const ago = min => new Date(Date.now() - min * 60_000).toISOString();
  const ahead = min => new Date(Date.now() + min * 60_000).toISOString();
  {
    const { store, engine, calls } = setup({ world: () => ({ around: [{ time: '', who: '同僚', text: '研究室の戸を叩いて顔を出す。', toHim: true }] }) });
    store.update('state', s => ({ ...s, worldAt: ago(60), nextWakeAt: ahead(120) }));
    engine.start(); await wait(30); await engine.idle(); engine.stop();
    assert.equal(calls('world').length, 1);
    assert.equal(calls('him').length, 1, 'someone spoke to him, so it is his turn');
    assert.match(calls('him')[0].prompt, /研究室の戸を叩いて顔を出す。（あなたに）/);
  }
  {
    const { store, engine, calls } = setup();
    store.update('state', s => ({ ...s, worldAt: ago(60), nextWakeAt: ahead(5) }));
    engine.start(); await wait(30); await engine.idle(); engine.stop();
    assert.equal(calls('world').length, 0, 'his heartbeat is five minutes off: it moves the world then');
  }
  {
    const { store, engine, calls } = setup({ config: { worldEveryMs: 0 } });
    store.update('state', s => ({ ...s, worldAt: ago(600), nextWakeAt: ahead(120) }));
    engine.start(); await wait(30); await engine.idle(); engine.stop();
    assert.equal(calls('world').length, 0, 'turned off');
  }
  {
    const { store, engine, calls } = setup({ config: { heartbeat: false } });
    store.update('state', s => ({ ...s, worldAt: ago(600) }));
    engine.start(); await wait(30); await engine.idle(); engine.stop();
    assert.equal(calls('world').length, 0, 'without heartbeats the world does not move on its own either');
  }
});

// HH:MM on the clock the tests run on (tempConfig: Asia/Tokyo), so many minutes ago.
const hhmmAgo = min => new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Tokyo', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(Date.now() - min * 60_000));
const minutesAgo = min => new Date(Date.now() - min * 60_000).toISOString();

test('someone speaking to him is put at the moment he hears it, just before his answer; what only happened near him keeps its time', async () => {
  const { store, engine } = setup({
    world: (p, n) => (n === 1 ? { around: [
      { time: hhmmAgo(30), who: '佐藤', text: '隣の部屋の佐藤がドアを叩いた。「荷物、預かってますよ」', toHim: true },
      { time: hhmmAgo(20), who: '', text: '外で車が一台止まった。', toHim: false },
    ] } : {}),
    him: (p, n) => (n === 1 ? { say: [{ to: '佐藤', text: 'どうも。' }] } : {}),
    config: { talkFollowMs: 60_000 },
  });
  store.update('state', s => ({ ...s, worldAt: minutesAgo(45) }));
  const before = Date.now();
  engine.runNow('heartbeat');
  await engine.idle();
  engine.stop();
  const log = store.get('worldLog');
  const knock = log.find(w => w.who === '佐藤'), car = log.find(w => w.text.startsWith('外で')), said = log.find(w => w.kind === 'said');
  assert.ok(new Date(knock.at).getTime() >= before - 2000, `the knock is put now, not half an hour ago: ${knock.at}`);
  assert.ok(knock.at < said.at, 'and just before his answer');
  assert.ok(Date.now() - new Date(car.at) > 19 * 60_000, `the car keeps its time: ${car.at}`);
});

test('after a long gap (the server was down) an old knock keeps its time', async () => {
  const { store, engine } = setup({
    world: (p, n) => (n === 1 ? { around: [{ time: hhmmAgo(200), who: '佐藤', text: '佐藤がドアを叩いた。', toHim: true }] } : {}),
    config: { talkFollowMs: 60_000, waitFollowMs: 0 },
  });
  store.update('state', s => ({ ...s, worldAt: minutesAgo(300) }));
  engine.runNow('heartbeat');
  await engine.idle();
  engine.stop();
  assert.ok(Date.now() - new Date(store.get('worldLog').find(w => w.who === '佐藤').at) > 199 * 60_000);
});

test('someone he leaves without a word does one thing about it a few minutes later, once', async () => {
  const { store, engine, calls } = setup({
    world: (p, n) => (n === 1 ? { around: [{ time: '', who: '佐伯', text: '店員の佐伯が「ご注文はお決まりですか」と声をかけた。', toHim: true }] }
      : n === 2 ? { around: [{ time: '', who: '佐伯', text: '佐伯がもう一度「あの、ご注文は？」と聞いた。', toHim: true }] } : {}),
    config: { waitFollowMs: 30, talkFollowMs: 60_000 },
  });
  engine.runNow('heartbeat');
  for (let i = 0; i < 4; i += 1) { await engine.idle(); await wait(60); }
  assert.equal(calls('world').length, 2, 'one follow-up, not a chase');
  assert.equal(calls('him').length, 2, 'the second try reached him');
  engine.runNow('heartbeat');
  await engine.idle();
  engine.stop();
  assert.doesNotMatch(calls('world')[2].prompt, /黙ったまま/, 'the second try is not held against him at the next step');
  assert.match(calls('world')[1].prompt, /【彼が黙ったままのこと】（話しかけられて、声に出しては何も答えていない）\n.*「ご注文はお決まりですか」と声をかけた。（彼に）/);
  assert.equal(store.get('worldLog').find(w => w.text.includes('ご注文は？')).followUp, true);
  assert.equal(store.get('worldLog').find(w => w.text.includes('お決まりですか')).followUp, undefined);
});

test('when he answers, nobody is left waiting', async () => {
  const { engine, calls } = setup({
    world: (p, n) => (n === 1 ? { around: [{ time: '', who: '佐伯', text: '店員の佐伯が「ご注文はお決まりですか」と声をかけた。', toHim: true }] } : {}),
    him: (p, n) => (n === 1 ? { say: [{ to: '佐伯', text: 'コーヒーを。' }] } : {}),
    config: { waitFollowMs: 30, talkFollowMs: 60_000 },
  });
  engine.runNow('heartbeat');
  for (let i = 0; i < 3; i += 1) { await engine.idle(); await wait(60); }
  engine.stop();
  assert.equal(calls('world').length, 1);
});

test('the world turn shows whom he left waiting, and what it has been repeating after its record', () => {
  const at = '2026-12-24T15:00:00.000Z';
  const prompt = worldTurn({
    now: new Date('2026-12-24T16:00:00Z'), tz: 'Asia/Tokyo',
    unanswered: [{ at, kind: 'around', who: '佐伯', text: '「ご注文はお決まりですか」', toHim: true }],
    recentWorld: [{ at, kind: 'around', who: '佐伯', text: '声をかけた。' }], echo: '【最近のあなたの書き方】（テスト）',
  });
  assert.match(prompt, /【彼が黙ったままのこと】（話しかけられて、声に出しては何も答えていない）\n.*「ご注文はお決まりですか」（彼に）/);
  assert.ok(prompt.indexOf('【最近のあなたの書き方】') > prompt.indexOf('【あなたが前に書いたこと】'));
  assert.doesNotMatch(worldTurn({ now: new Date(), tz: 'Asia/Tokyo' }), /黙ったまま|最近のあなたの書き方/);
});

test('the world step carries the ledger it can use: him, the people the scripts name, anyone seen lately; someone made up and gone for weeks fades', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'between-us-scripts-'));
  const worldFile = path.join(dir, 'world.md');
  fs.writeFileSync(worldFile, '# WORLD SCRIPTS\n中村：昔からの知り合い');
  const { store, engine, calls } = setup({ config: { worldFile } });
  const old = minutesAgo(40 * 1440);
  store.update('ledger', () => [
    { at: old, who: '田中', topic: '人物', fact: 'もう会わなくなった人' },
    { at: old, who: '中村', topic: '人物', fact: '台本にいる人' },
    { at: old, who: '小林', topic: '人物', fact: 'この前も見かけた人' },
    { at: old, who: '松山', topic: '近況', fact: '彼について決まったこと' },
  ]);
  store.update('worldLog', () => [{ at: minutesAgo(3 * 1440), kind: 'around', who: '小林', text: '小林が手を振った。', deliveredAt: minutesAgo(3 * 1440) }]);
  engine.runNow('heartbeat');
  await engine.idle();
  engine.stop();
  const prompt = calls('world')[0].prompt;
  for (const fact of ['台本にいる人', 'この前も見かけた人', '彼について決まったこと']) assert.match(prompt, new RegExp(fact));
  assert.doesNotMatch(prompt, /もう会わなくなった人/);
  assert.equal(store.get('ledger').length, 4, 'nothing is deleted');
});

test('when the world cannot step, he still wakes on his heartbeat, on what it wrote before; the world is not asked again right away', async () => {
  const until = hhmmAgo(-180);
  const { store, engine, calls } = setup({
    world: () => { throw new Error('claude: the plan cannot be used here (exit 1)'); },
    him: () => ({ messages: ['起きた。'], status: status({ until }) }),
  });
  const before = minutesAgo(60);
  store.update('state', s => ({ ...s, worldAt: before, worldConversation: 'w', nextWakeAt: minutesAgo(1) }));
  engine.start(); await wait(1300); await engine.idle(); engine.stop();
  assert.equal(calls('world').length, 1, 'the world is asked first');
  assert.equal(calls('him').length, 1, 'and he wakes all the same');
  assert.deepEqual(store.get('messages').map(m => m.text), ['起きた。']);
  const s = store.get('state');
  assert.equal(s.worldAt, before, 'the world has not moved');
  assert.equal(s.worldFailures, 1);
  assert.equal(s.himFailures, 0);
  assert.equal(s.lastError, null, 'his turn went through');
  assert.ok(new Date(s.nextWakeAt) - Date.now() > 2 * 60 * 60_000, 'his next wake is his own, not a retry in fifteen minutes');
  engine.start(); await wait(30); await engine.idle(); engine.stop();
  assert.equal(calls('world').length, 1, 'the world is not asked again right away');
});
