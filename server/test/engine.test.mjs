import test from 'node:test';
import fs from 'node:fs';
import assert from 'node:assert/strict';
import { createStore } from '../store.mjs';
import { createEngine } from '../rounds.mjs';
import { prepareWorkspaces, himSchemaFor } from '../prompts.mjs';
import { createFakeRuntime } from '../fake-runtime.mjs';
import { tempConfig, quiet } from './helpers.mjs';
import { clock } from '../time.mjs';

function setup({ script, config: overrides } = {}) {
  const config = tempConfig(overrides);
  const store = createStore(config.dataDir);
  const runtime = createFakeRuntime({ script });
  const engine = createEngine({ config, store, runtime, workspaces: prepareWorkspaces(config), log: quiet, delay: async () => {} });
  return { config, store, runtime, engine };
}
const wait = ms => new Promise(r => setTimeout(r, ms));

test('her messages in a row become one turn for him', async () => {
  const { store, runtime, engine } = setup();
  engine.addUserMessage('ただいま');
  engine.addUserMessage('ごはん食べた？');
  await wait(60);
  await engine.idle();
  assert.equal(runtime.calls.length, 1);
  assert.match(runtime.calls[0].prompt, /「ただいま　ごはん食べた？」/, 'lines in a row read as one thing she said');
  assert.ok(runtime.calls[0].workspace.endsWith('him'));
  assert.equal(runtime.calls[0].agent, 'matsuyama');
  const messages = store.get('messages');
  assert.equal(messages.at(-1).role, 'assistant');
  assert.equal(store.get('state').seenUserUntil, messages[1].date);
  assert.equal(store.get('presence').at(-1).place, 'テストの場所');
  assert.equal(store.get('state').himConversation, 'fake-him-1');
  engine.stop();
});

test('the conversation id is kept and passed back', async () => {
  const { runtime, engine } = setup();
  engine.addUserMessage('一');
  await wait(60); await engine.idle();
  engine.addUserMessage('二');
  await wait(60); await engine.idle();
  assert.equal(runtime.calls[1].conversationId, 'fake-him-1');
  engine.stop();
});

test('a message sent during his turn is answered in the next turn, not lost', async () => {
  let release;
  const gate = new Promise(r => (release = r));
  const { store, runtime, engine } = setup({
    script: async (request, n) => {
      if (n === 1) await gate;
      return { conversationId: 'c', structured: { messages: [`返事${n}`], status: { side: 'here', place: '駅', doing: '待つ', until: '23:00' } } };
    },
  });
  engine.addUserMessage('最初');
  await wait(40);
  assert.equal(engine.running, true);
  engine.addUserMessage('途中');
  release();
  await wait(1700); await engine.idle();
  assert.equal(runtime.calls.length, 2);
  assert.doesNotMatch(runtime.calls[0].prompt, /途中/);
  assert.match(runtime.calls[1].prompt, /「途中」/);
  assert.deepEqual(store.get('messages').map(m => m.text), ['最初', '途中', '返事1', '返事2']);
  engine.stop();
});

test('heartbeat: the world goes first, its happening reaches him once', async () => {
  const { store, runtime, engine } = setup({
    script: async (request, n) => {
      if (request.workspace.endsWith('world')) return { conversationId: 'w', structured: { happening: n === 1 ? '駅前に人だかりができている。' : '' } };
      return { conversationId: 'h', structured: { messages: [], status: { side: 'there', place: '駅前', doing: '様子を見る', until: '16:00' } } };
    },
  });
  engine.runNow('heartbeat');
  await engine.idle();
  assert.equal(runtime.calls.length, 2);
  assert.ok(runtime.calls[0].workspace.endsWith('world'));
  assert.equal(runtime.calls[0].agent, 'world');
  assert.doesNotMatch(runtime.calls[0].prompt, /secret game script/, 'scripts live in the world folder, not in the turn');
  assert.match(runtime.calls[1].prompt, /【まわりで】\n\d{2}:\d{2} 駅前に人だかりができている。/);
  assert.ok(store.get('worldLog')[0].deliveredAt);
  assert.equal(store.get('messages').length, 0, 'he may stay silent');
  assert.ok(store.get('state').nextWakeAt);
  engine.runNow('heartbeat');
  await engine.idle();
  assert.doesNotMatch(runtime.calls[3].prompt, /人だかり/);
  engine.stop();
});

test('a word photo is kept with his side', async () => {
  const { store, engine } = setup({
    script: async request => request.workspace.endsWith('world')
      ? { structured: { happening: '' } }
      : { structured: { messages: [], status: { side: 'there', place: '屋上', doing: '見張り', until: '20:00' }, word_photo: { place: '屋上', text: '給水塔の影が長い。' } } },
  });
  engine.runNow('heartbeat');
  await engine.idle();
  const [photo] = store.get('wordPhotos');
  assert.equal(photo.side, 'there');
  assert.equal(photo.text, '給水塔の影が長い。');
  engine.stop();
});

test('his inner voice is written first, kept for the turn and tied to the messages it led to', async () => {
  const { store, engine } = setup({
    script: async request => request.workspace.endsWith('world')
      ? { structured: { happening: '' } }
      : { structured: { inner_voice: '  考えがまとまらない。  ', messages: ['一つ目', '二つ目'], status: { side: 'here', place: '研究室', doing: '整理', until: '20:00' } } },
  });
  for (const schema of [himSchemaFor(false), himSchemaFor(true)]) {
    assert.equal(Object.keys(schema.properties)[0], 'inner_voice', 'first in the JSON, so it is written before the rest');
    assert.equal(schema.required[0], 'inner_voice');
    assert.equal(Object.keys(schema.properties).sort()[0], 'inner_voice', 'first in alphabetical order too');
  }
  engine.runNow('heartbeat');
  await engine.idle();
  const [voice] = store.get('voices');
  assert.equal(voice.text, '考えがまとまらない。');
  assert.equal(voice.kind, 'heartbeat');
  assert.equal(voice.place, '研究室');
  assert.deepEqual(voice.messageIds, store.get('messages').map(m => m.id));
  assert.equal(voice.messageIds.length, 2);
  engine.stop();
});

test('a turn without an inner voice keeps none', async () => {
  const { store, engine } = setup({
    script: async request => request.workspace.endsWith('world')
      ? { structured: { happening: '' } }
      : { structured: { messages: ['はい'], status: { side: 'here', place: '部屋', doing: '休む', until: '20:00' } } },
  });
  engine.runNow('heartbeat'); await engine.idle();
  assert.equal(store.get('voices').length, 0);
  assert.equal(store.get('messages').length, 1);
  engine.stop();
});

test('same status twice keeps its first time', async () => {
  const { store, engine } = setup({
    script: async () => ({ structured: { messages: [], status: { side: 'here', place: '部屋', doing: '寝る', until: '07:00' } } }),
  });
  engine.runNow('heartbeat'); await engine.idle();
  const first = store.get('presence')[0].at;
  engine.runNow('heartbeat'); await engine.idle();
  assert.equal(store.get('presence').length, 1);
  assert.equal(store.get('presence')[0].at, first);
  engine.stop();
});

test('a failed reply turn is recorded, her message stays unseen and is retried', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let fail = true;
  const { store, runtime, engine } = setup({
    script: async () => {
      if (fail) throw new Error('quota exceeded');
      return { structured: { messages: ['ごめん'], status: { side: 'here', place: '家', doing: '休む', until: '22:00' } } };
    },
  });
  engine.addUserMessage('大丈夫？');
  t.mock.timers.tick(25);
  await Promise.resolve(); await new Promise(r => setImmediate(r));
  assert.equal(store.get('state').lastError.message, 'quota exceeded');
  assert.equal(store.get('state').seenUserUntil, null);
  fail = false;
  t.mock.timers.tick(60_000);
  await new Promise(r => setImmediate(r)); await new Promise(r => setImmediate(r));
  t.mock.timers.reset();
  await engine.idle();
  assert.equal(runtime.calls.length >= 2, true);
  assert.equal(store.get('messages').at(-1).text, 'ごめん');
  assert.equal(store.get('state').lastError, null);
  engine.stop();
});

test('a resent message with the same id is not stored twice', () => {
  const { store, engine } = setup();
  const a = engine.addUserMessage('一回だけ', 'client-id-123');
  const b = engine.addUserMessage('一回だけ', 'client-id-123');
  assert.equal(a.id, b.id);
  assert.equal(store.get('messages').length, 1);
  assert.throws(() => engine.addUserMessage('   '), /empty/);
  engine.stop();
});

test('a long conversation is renewed; the new one opens with the recent record he has seen', async () => {
  const usage = [5_000, 250_000, 6_000];
  const { store, runtime, engine } = setup({
    config: { sessionTokens: 200_000 },
    script: async (request, n) => ({
      conversationId: request.conversationId || `conv-${n}`,
      usage: { input_tokens: usage[n - 1] ?? 1000 },
      structured: { messages: [`返事${n}`], status: { side: 'here', place: '研究室', doing: `作業${n}`, until: '23:00' } },
    }),
  });
  for (const line of ['一つ目', '二つ目', '三つ目']) {
    engine.addUserMessage(line);
    await wait(60); await engine.idle();
  }
  assert.equal(runtime.calls[0].conversationId, null);
  assert.doesNotMatch(runtime.calls[0].prompt, /【これまで】/, 'nothing to carry on the very first turn');
  assert.equal(runtime.calls[1].conversationId, 'conv-1');
  assert.equal(runtime.calls[2].conversationId, null, 'renewed after the context passed the limit');
  const third = runtime.calls[2].prompt;
  assert.match(third, /^【これまで】/);
  assert.match(third, /彼女「一つ目」[\s\S]*あなた「返事1」[\s\S]*彼女「二つ目」[\s\S]*あなた「返事2」/);
  assert.match(third, /◇ あなたが書いた現在地[\s\S]*作業2/);
  const [recap, now] = third.split('【いま】');
  assert.doesNotMatch(recap, /三つ目/, 'the new message is not in the record');
  assert.match(now, /【彼女から】\n.*「三つ目」/);
  const s = store.get('state');
  assert.equal(s.himConversation, 'conv-3');
  assert.equal(s.himContext, 6_000);
  assert.equal(s.himSessions, 2);
  assert.ok(s.himRenewedAt);
  engine.stop();
});

test('history without a conversation (e.g. a lost id) also gets the record', async () => {
  const { store, runtime, engine } = setup();
  store.set('messages', [{ id: 'm1', role: 'user', text: '前の話', date: '2026-12-24T10:00:00.000Z' }, { id: 'm2', role: 'assistant', text: '前の返事', date: '2026-12-24T10:01:00.000Z' }]);
  store.update('state', s => ({ ...s, seenUserUntil: '2026-12-24T10:00:00.000Z' }));
  engine.addUserMessage('続き');
  await wait(60); await engine.idle();
  assert.match(runtime.calls[0].prompt, /【これまで】[\s\S]*彼女「前の話」[\s\S]*あなた「前の返事」[\s\S]*【いま】/);
  engine.stop();
});

test('two failed turns in a row renew the conversation; quota errors do not count', async t => {
  const errors = ['quota exceeded for this period', 'stream broke', 'stream broke'];
  const { store, runtime, engine } = setup({
    script: async (request, n) => {
      if (n === 1) return { conversationId: 'conv-1', usage: { input_tokens: 4000 }, structured: { messages: ['はい'], status: { side: 'here', place: '家', doing: '休む', until: '23:00' } } };
      if (n <= 4) throw new Error(errors[n - 2]);
      return { conversationId: request.conversationId || 'conv-new', structured: { messages: ['戻った'], status: { side: 'here', place: '家', doing: '休む', until: '23:00' } } };
    },
  });
  t.after(() => engine.stop());
  engine.addUserMessage('一');
  await wait(60); await engine.idle();
  for (let i = 0; i < 4; i++) { engine.addUserMessage(`再${i}`); await wait(60); await engine.idle(); }
  assert.equal(store.get('state').himFailures, 0);
  const ids = runtime.calls.filter(c => c.agent === 'matsuyama').map(c => c.conversationId);
  assert.deepEqual(ids.slice(0, 4), [null, 'conv-1', 'conv-1', 'conv-1']);
  assert.equal(ids[4], null, 'renewed after two real failures (the quota one did not count)');
  assert.equal(store.get('state').himConversation, 'conv-new');
  engine.stop();
});

test('the world conversation is renewed on its own size', async () => {
  const { store, runtime, engine } = setup({
    config: { sessionTokens: 10_000 },
    script: async (request, n) => request.agent === 'world'
      ? { conversationId: request.conversationId || `world-${n}`, usage: { input_tokens: 20_000 }, structured: { happening: '' } }
      : { conversationId: request.conversationId || 'him', usage: { input_tokens: 100 }, structured: { messages: [], status: { side: 'here', place: '家', doing: '休む', until: '23:00' } } },
  });
  engine.runNow('heartbeat'); await engine.idle();
  engine.runNow('heartbeat'); await engine.idle();
  const worldIds = runtime.calls.filter(c => c.agent === 'world').map(c => c.conversationId);
  assert.deepEqual(worldIds, [null, null]);
  const himIds = runtime.calls.filter(c => c.agent === 'matsuyama').map(c => c.conversationId);
  assert.deepEqual(himIds, [null, 'him']);
  assert.equal(store.get('state').worldContext, 20_000);
  engine.stop();
});

test('a changed card starts a new conversation for him, with the recent record; unchanged, it carries on', async () => {
  const script = async (request, n) => ({
    conversationId: request.conversationId || `conv-${n}`,
    usage: { input_tokens: 1000 },
    structured: { messages: [`返事${n}`], status: { side: 'here', place: '研究室', doing: `作業${n}`, until: '23:00' } },
  });
  const { config, store, runtime, engine } = setup({ script });
  for (const line of ['一つ目', '二つ目']) { engine.addUserMessage(line); await wait(60); await engine.idle(); }
  engine.stop();
  assert.equal(runtime.calls[1].conversationId, 'conv-1');
  // The server restarts on the same card: same conversation.
  const same = createEngine({ config, store, runtime, workspaces: prepareWorkspaces(config), log: quiet, delay: async () => {} });
  same.addUserMessage('三つ目'); await wait(60); await same.idle();
  same.stop();
  assert.equal(runtime.calls[2].conversationId, 'conv-1', 'unchanged card: carries on');
  // A line is added to the card: the old conversation still holds the old card, so a new one starts.
  fs.appendFileSync(config.cardFile, '\n- one more line about her');
  const changed = createEngine({ config, store, runtime, workspaces: prepareWorkspaces(config), log: quiet, delay: async () => {} });
  changed.addUserMessage('四つ目'); await wait(60); await changed.idle();
  changed.addUserMessage('五つ目'); await wait(60); await changed.idle();
  changed.stop();
  assert.equal(runtime.calls[3].conversationId, null, 'changed card: new conversation');
  assert.match(runtime.calls[3].prompt, /^【これまで】[\s\S]*彼女「三つ目」/);
  assert.equal(runtime.calls[4].conversationId, 'conv-4', 'then it carries on');
});

test('another model for him starts a new conversation', async () => {
  const script = async (request, n) => ({
    conversationId: request.conversationId || `conv-${n}`,
    usage: { input_tokens: 1000 },
    structured: { messages: [`返事${n}`], status: { side: 'here', place: '研究室', doing: `作業${n}`, until: '23:00' } },
  });
  const { config, store, runtime, engine } = setup({ script });
  engine.addUserMessage('一つ目'); await wait(60); await engine.idle();
  engine.stop();
  const other = { ...config, modelHim: 'cc:some-model:high' };
  const switched = createEngine({ config: other, store, runtime, workspaces: prepareWorkspaces(other), log: quiet, delay: async () => {} });
  switched.addUserMessage('二つ目'); await wait(60); await switched.idle();
  switched.stop();
  assert.equal(runtime.calls[1].conversationId, null, 'a conversation of the old model is not carried into the new one');
  assert.equal(runtime.calls[1].model, 'cc:some-model:high');
});

test('a conversation from before the card check is renewed once', async () => {
  const { store, runtime, engine } = setup();
  store.update('state', s => ({ ...s, himConversation: 'old-conv', himContext: 5000 }));
  engine.addUserMessage('ただいま'); await wait(60); await engine.idle();
  engine.stop();
  assert.equal(runtime.calls[0].conversationId, null);
});

test('while she is typing, his reply waits; then her lines become one turn', async () => {
  const { runtime, engine } = setup();
  engine.addUserMessage('一つ目');
  engine.noteTyping(); // she goes straight on to the next line
  for (let i = 0; i < 6; i++) { await wait(30); engine.noteTyping(); }
  assert.equal(runtime.calls.length, 0, 'still typing: no turn yet');
  engine.addUserMessage('二つ目');
  await wait(150); await engine.idle();
  engine.stop();
  assert.equal(runtime.calls.length, 1);
  assert.match(runtime.calls[0].prompt, /「一つ目　二つ目」/);
});

test('typing does not hold his reply forever', async () => {
  const { runtime, engine } = setup();
  engine.addUserMessage('ずっと打ってる');
  for (let i = 0; i < 22; i++) { await wait(30); engine.noteTyping(); }
  await engine.idle();
  engine.stop();
  assert.equal(runtime.calls.length, 1, 'answered once the longest hold had passed');
});

test('his phone away: her messages wait for the heartbeat at his time, and he reads them all then', async () => {
  const script = async (request, n) => (request.workspace.endsWith('world')
    ? { conversationId: 'w', structured: { happening: '' } }
    : { conversationId: request.conversationId || `c${n}`, usage: { input_tokens: 100 }, structured: { messages: [`返事${n}`], status: { side: 'there', place: '闘技場', doing: 'げぇむの最中', until: '23:00', phone: n === 1 ? 'away' : 'free' } } });
  const { store, runtime, engine } = setup({ script, config: { heartbeat: true } });
  engine.addUserMessage('今から？'); await wait(60); await engine.idle();
  assert.equal(store.get('presence').at(-1).phone, 'away');
  assert.equal(engine.away, true);
  engine.addUserMessage('気をつけて');
  engine.addUserMessage('終わったら教えて');
  await wait(200); await engine.idle();
  assert.equal(runtime.calls.length, 1, 'no turn while his phone is away');
  engine.runNow('heartbeat'); await wait(20); await engine.idle();
  engine.stop();
  const him = runtime.calls.filter(c => !c.workspace.endsWith('world'));
  assert.equal(him.length, 2);
  assert.match(him[1].prompt, /「気をつけて　終わったら教えて」/, 'both read at once');
  assert.match(him[1].prompt, /【前回のあなた】.*スマホは見ない/);
  assert.equal(engine.away, false, 'he put it back: replies as usual');
});

// He leaves what came to his phone for later (`later`, 1/1): the time comes as a turn of its own.
const laterScript = plan => async (request, n) => (request.workspace.endsWith('world')
  ? { conversationId: 'w', structured: { happening: '' } }
  : { conversationId: request.conversationId || `c${n}`, usage: { input_tokens: 100 }, structured: { messages: [], status: { side: 'here', place: '部屋', doing: '本を読む', until: '23:00', phone: 'free' }, ...plan(n) } });
const inTokyo = ms => clock(new Date(Date.now() + ms), 'Asia/Tokyo');
const him = runtime => runtime.calls.filter(c => !c.workspace.endsWith('world'));
const comeRound = store => store.update('state', s => ({ ...s, laterAt: new Date(Date.now() - 1000).toISOString() }));

test('he can leave what she sent for later: nothing goes out now, and at his time a turn comes with 【あとで】 and he answers then', async () => {
  const two = inTokyo(2 * 3600_000);
  const { store, runtime, engine } = setup({ script: laterScript(n => (n === 1 ? { later: two } : { messages: ['さっきの話だけど'] })) });
  engine.addUserMessage('いまひま？'); await wait(60); await engine.idle();
  assert.equal(store.get('messages').filter(m => m.role === 'assistant').length, 0, 'nothing sent now');
  const at = new Date(store.get('state').laterAt).getTime();
  assert.ok(Math.abs(at - (Date.now() + 2 * 3600_000)) < 61_000, 'his time is kept');
  comeRound(store); // two hours on
  engine.runNow('later'); await wait(20); await engine.idle();
  engine.stop();
  const calls = him(runtime);
  assert.equal(calls.length, 2);
  assert.match(calls[1].prompt, /【あとで】\d{2}:\d{2}に戻ると決めていた。/);
  assert.match(calls[1].prompt, /【彼女から】新しいメッセージはない。/);
  assert.doesNotMatch(calls[0].prompt, /【あとで】/);
  assert.deepEqual(store.get('messages').filter(m => m.role === 'assistant').map(m => m.text), ['さっきの話だけど']);
  assert.equal(store.get('state').laterAt, null, 'done once its turn has come');
});

test('his time stands through other turns until it comes; a new time replaces it; before it comes no later turn runs', async () => {
  const two = inTokyo(2 * 3600_000), three = inTokyo(3 * 3600_000);
  const { store, runtime, engine } = setup({ script: laterScript(n => (n === 1 ? { later: two } : n === 3 ? { later: three } : {})) });
  engine.addUserMessage('一つ目'); await wait(60); await engine.idle();
  const first = store.get('state').laterAt;
  engine.runNow('later'); await wait(20); await engine.idle();
  assert.equal(him(runtime).length, 1, 'not yet: no turn');
  engine.addUserMessage('二つ目'); await wait(60); await engine.idle();
  assert.equal(store.get('state').laterAt, first, 'a turn that gives no time leaves his');
  assert.doesNotMatch(him(runtime)[1].prompt, /【あとで】/, 'not shown before it comes');
  engine.addUserMessage('三つ目'); await wait(60); await engine.idle();
  engine.stop();
  assert.ok(new Date(store.get('state').laterAt) - new Date(first) > 50 * 60_000, 'the new time replaces it');
});

test('his later while his phone is away waits for the heartbeat at his time, which brings it', async () => {
  const script = async (request, n) => (request.workspace.endsWith('world')
    ? { conversationId: 'w', structured: { happening: '' } }
    : { conversationId: request.conversationId || `c${n}`, usage: { input_tokens: 100 }, structured: { messages: [], ...(n === 1 ? { later: inTokyo(3600_000) } : {}), status: { side: 'here', place: '部屋', doing: '片づけ', until: '23:00', phone: 'away' } } });
  const { store, runtime, engine } = setup({ script, config: { heartbeat: true } });
  engine.addUserMessage('あとででいいよ'); await wait(60); await engine.idle();
  assert.equal(engine.away, true);
  comeRound(store);
  engine.runNow('later'); await wait(20); await engine.idle();
  assert.equal(him(runtime).length, 1, 'phone away: no later turn');
  engine.runNow('heartbeat'); await wait(20); await engine.idle();
  engine.stop();
  assert.equal(him(runtime).length, 2);
  assert.match(him(runtime)[1].prompt, /【あとで】\d{2}:\d{2}に戻ると決めていた。/);
  assert.equal(store.get('state').laterAt, null);
});

test('her page sees him typing only as his messages go out: not while he reads, and never when he sends nothing', async () => {
  const { store, engine } = setup({ script: laterScript(n => (n === 1 ? {} : { messages: ['うん', 'いいよ'] })) });
  const rounds = [];
  engine.events.on('round', r => rounds.push({ ...r, sent: store.get('messages').filter(m => m.role === 'assistant').length }));
  engine.addUserMessage('聞いてる？'); await wait(60); await engine.idle();
  assert.ok(rounds.length >= 2 && !rounds.some(r => r.typing), 'he sent nothing: no typing at any point');
  assert.equal(engine.typing, false);
  rounds.length = 0;
  engine.addUserMessage('ねえ'); await wait(60); await engine.idle();
  engine.stop();
  assert.equal(rounds[0].running, true);
  assert.ok(!rounds[0].typing, 'the turn begins without typing (he reads)');
  const on = rounds.findIndex(r => r.typing === true), off = rounds.findIndex(r => r.typing === false);
  assert.ok(on > 0 && off > on, 'typing on, then off');
  assert.equal(rounds[on].sent, 0, 'typing shows before the first message');
  assert.equal(rounds[off].sent, 2, 'and stops once both are out');
  assert.equal(rounds.at(-1).running, false);
  assert.equal(engine.typing, false);
});

test('a later turn that fails comes again in a while, not over and over', async () => {
  let fail = false;
  const base = laterScript(n => (n === 1 ? { later: inTokyo(3600_000) } : {}));
  const script = async (request, n) => { if (fail && !request.workspace.endsWith('world')) throw new Error('boom'); return base(request, n); };
  const { store, runtime, engine } = setup({ script });
  engine.addUserMessage('またあとで'); await wait(60); await engine.idle();
  comeRound(store);
  fail = true;
  engine.runNow('later'); await wait(20); await engine.idle();
  await wait(1300); await engine.idle();
  engine.stop();
  assert.equal(him(runtime).length, 2, 'tried once');
  assert.equal(store.get('state').lastError.kind, 'later');
  assert.ok(new Date(store.get('state').laterAt) - Date.now() > 14 * 60_000, 'next try in a while');
});

test('the people there can see him on his phone, never what is on it: the next world step is told when he was on it, once', async () => {
  const script = async (request, n) => (request.workspace.endsWith('world')
    ? { conversationId: 'w', structured: { happening: '' } }
    : { conversationId: request.conversationId || `c${n}`, usage: { input_tokens: 100 }, structured: { messages: n === 1 ? ['誰にも言ってない話', 'もう一つ'] : [], status: { side: 'there', place: 'ロビー', doing: '昼食', until: '23:00', phone: 'free' } } });
  const { store, runtime, engine } = setup({ script, config: { heartbeat: true } });
  engine.addUserMessage('いま何してる？'); await wait(60); await engine.idle();
  assert.equal(store.get('state').phoneUse.length, 1, 'one time for the turn, however many messages');
  engine.runNow('heartbeat'); await wait(20); await engine.idle();
  engine.runNow('heartbeat'); await wait(20); await engine.idle();
  engine.stop();
  const world = runtime.calls.filter(c => c.workspace.endsWith('world'));
  assert.equal(world.length, 2);
  assert.match(world[0].prompt, /【前回から彼がスマホを使っていたとき】（画面の中身や相手は誰にも見えない）\n.+スマホで何か打っていた/);
  assert.doesNotMatch(world[0].prompt, /誰にも言ってない話|もう一つ/, 'never what he wrote');
  assert.doesNotMatch(world[1].prompt, /スマホを使っていたとき/, 'told once; a turn that sends nothing adds nothing');
  assert.ok(!engine.worldForHer().some(w => /スマホで何か打っていた/.test(w.text)), 'not on her page');
});
