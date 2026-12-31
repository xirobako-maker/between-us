import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createMemory, mergeMemories, tidyMemories } from '../memory.mjs';
import { cleanHimOutput, createEngine } from '../rounds.mjs';
import { createStore } from '../store.mjs';
import { prepareWorkspaces, himRecallTurn } from '../prompts.mjs';
import { tempConfig, quiet } from './helpers.mjs';

// A stand-in Ombre speaking MCP over Streamable HTTP (SSE-framed answers, like the real one can send).
async function fakeOmbre({ forgetAfter = Infinity } = {}) {
  const calls = [];
  let sessions = 0, served = 0;
  const live = new Set();
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', c => (body += c));
    req.on('end', () => {
      if (req.headers.authorization !== 'Bearer t0ken') { res.writeHead(401).end(); return; }
      const msg = JSON.parse(body);
      if (msg.method === 'initialize') {
        const sid = `s${++sessions}`; live.add(sid);
        res.writeHead(200, { 'Content-Type': 'text/event-stream', 'mcp-session-id': sid });
        res.end(`event: message\ndata: ${JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: { protocolVersion: '2025-06-18', capabilities: {} } })}\n\n`);
        return;
      }
      const sid = req.headers['mcp-session-id'];
      if (!live.has(sid)) { res.writeHead(404).end(); return; }
      if (msg.method === 'notifications/initialized') { res.writeHead(202).end(); return; }
      calls.push({ name: msg.params.name, args: msg.params.arguments, sid });
      if (++served >= forgetAfter) { live.clear(); served = -Infinity; }
      const text = msg.params.name === 'breath_search' ? `[bucket_id:b5ff94752e64]\n（12月20日（日））彼女はケーキが好きだと言った (query: ${msg.params.arguments.query})\n👣 Footprint：LLM经hold创建`
        : msg.params.name === 'breath' ? '=== 浮现记忆 ===\n[权重:8.92] [bucket_id:a1]\n矢野のこと' : '新建→c3 饮食';
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: { content: [{ type: 'text', text }] } }));
    });
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  return { url: `http://127.0.0.1:${server.address().port}`, calls, close: () => new Promise(r => server.close(r)) };
}

test('memory: off without settings; recall, surface and keep over MCP with the token', async () => {
  assert.equal(createMemory({ ombreUrl: '', ombreToken: '' }).enabled, false);
  assert.equal(await createMemory({ ombreUrl: '', ombreToken: '' }).recall('x'), '');
  const ombre = await fakeOmbre();
  const memory = createMemory({ ombreUrl: ombre.url, ombreToken: 't0ken' }, { log: quiet });
  assert.match(await memory.recall('ケーキ'), /ケーキが好き/);
  assert.equal(await memory.recall('   '), '', 'nothing to look for, no call');
  assert.match(await memory.surface(), /矢野/);
  assert.equal(await memory.recall('ケーキ'), '（12月20日（日））彼女はケーキが好きだと言った (query: ケーキ)', 'markers gone');
  assert.equal(await memory.surface(), '矢野のこと');
  const saved = await memory.keep([{ content: '彼女は平安夜に予定がないと言った', title: '12/24' }], '12月24日（木）');
  assert.equal(saved.length, 1);
  assert.deepEqual(ombre.calls.map(c => c.name), ['breath_search', 'breath', 'breath_search', 'breath', 'hold']);
  assert.deepEqual(ombre.calls[4].args, { content: '（12月24日（木））彼女は平安夜に予定がないと言った', title: '12/24' });
  assert.equal(new Set(ombre.calls.map(c => c.sid)).size, 1, 'one session reused');
  await ombre.close();
});

test('memory: a restarted Ombre (session gone) gets a new session; a wrong token or a dead server recalls nothing', async () => {
  const ombre = await fakeOmbre({ forgetAfter: 1 });
  const memory = createMemory({ ombreUrl: ombre.url, ombreToken: 't0ken' }, { log: quiet });
  await memory.recall('a');
  assert.match(await memory.recall('b'), /query: b/);
  assert.equal(new Set(ombre.calls.map(c => c.sid)).size, 2);
  assert.equal(await createMemory({ ombreUrl: ombre.url, ombreToken: 'wrong' }, { log: quiet }).recall('a'), '');
  await ombre.close();
  assert.equal(await memory.recall('c'), '', 'Ombre down: the turn goes on without memories');
});

test('tidying Ombre answers: real empty-pool and no-match notices, markers stripped', () => {
  assert.equal(tidyMemories('我的记忆池现在是空的。\n想给我留点种子？用 hold(content="...") 写下第一条；'), '');
  assert.equal(tidyMemories('没有匹配到「ケーキ」相关的记忆。\n可以换个关键词试试'), '');
  assert.equal(tidyMemories('=== 浮现记忆 ===\n[权重:8.92] [bucket_id:b5ff94752e64]\n（テスト）彼女はケーキが好き。\n👣 Footprint：LLM经hold创建\n\n\n\n[权重:3.1] [bucket_id:c2]\n二つ目'), '（テスト）彼女はケーキが好き。\n\n二つ目');
});

test('tidying Ombre answers: relation hints are not part of a memory', () => {
  // The real shape on 12/27: every memory followed by Ombre's relation hints.
  const raw = '[权重:9.1] [bucket_id:aa11]\n（12月26日（土））駅で待ち合わせた。\n↳ 同一事件 → 0123456789ab\n↳ 后续 → 89abcdef0123\n↳ 另有 4 条 relation\n👣 Footprint：LLM经hold创建\n---\n[权重:8.0] [bucket_id:bb22]\n二つ目\n↳ 前段 → 878d0df1bd0e';
  assert.equal(tidyMemories(raw), '（12月26日（土））駅で待ち合わせた。\n\n二つ目');
});

test('merging what surfaced and what was found: each memory once, a cut copy is the same memory', () => {
  assert.equal(mergeMemories('一つ目\n\n二つ目', '二つ目\n\n三つ目'), '一つ目\n\n二つ目\n\n三つ目');
  assert.equal(mergeMemories('一つ目\n\n二つ目の長い話', '三つ目\n\n二つ目の\n…'), '一つ目\n\n二つ目の長い話\n\n三つ目', 'cut copy found later: dropped');
  assert.equal(mergeMemories('一つ目\n\n二つ目の\n…', '二つ目の長い話'), '一つ目\n\n二つ目の長い話', 'cut copy met first: the whole one takes its place');
  assert.equal(mergeMemories('', 'だけ'), 'だけ');
  assert.equal(mergeMemories('', ''), '');
});

test('tidying Ombre answers: memories deleted to the archive are dropped whole', () => {
  // The real shape of a search that also hits archived buckets (12/25).
  const raw = [
    '[权重:9.1] [bucket_id:aa11]',
    '（12月25日（金））喫茶 桂で案内役に会った。',
    '👣 Footprint：LLM经hold创建',
    '---',
    '[query 命中·已删除到档案] [bucket_id:edeb5404cbe0] [状态:已退出日常记忆，原文仍保留]',
    '（12月25日（金））今まで通りにしててくれと返した。',
    '↳ 前段 → 90b95fa26ac6',
    '👣 Footprint：LLM经hold创建 → 删除到档案',
    '[反思：这条记忆对当下的我有帮助吗？它值得被再次回忆吗？]',
    '[若决定恢复：trace(bucket_id="edeb5404cbe0", restore=True)]',
    '---',
    '[权重:8.0] [bucket_id:bb22]',
    '二つ目',
  ].join('\n');
  const out = tidyMemories(raw);
  assert.equal(out, '（12月25日（金））喫茶 桂で案内役に会った。\n\n二つ目');
  assert.doesNotMatch(out, /今まで通り|restore|档案/);
  // Only archived hits: nothing left.
  assert.equal(tidyMemories(raw.split('---')[1]), '');
});

test('his keep field: strings or objects, at most three, empty ones dropped', () => {
  const out = cleanHimOutput({ messages: [], keep: ['一つ目', { title: 'T', content: '二つ目' }, { content: ' ' }, 7, '三つ目', '四つ目'] });
  assert.deepEqual(out.keep, [{ content: '一つ目' }, { title: 'T', content: '二つ目' }, { content: '三つ目' }]);
  assert.deepEqual(cleanHimOutput({ messages: [] }).keep, []);
});

test('engine: what surfaces reaches the first turn of a conversation only, each memory once; nothing is searched for him on its own; what he keeps is saved', async () => {
  const config = tempConfig({ ombreUrl: 'http://memory.test', ombreToken: 'x' });
  const store = createStore(config.dataDir);
  const prompts = [], kept = [], searched = [];
  let keptDay = '';
  const memory = {
    enabled: true,
    recall: async q => { searched.push(q); return '12/20 彼女はケーキが好きだと言った'; },
    surface: async () => '山田のこと\n\n12/20 彼女はケーキが好きだと言った\n\n山田のこと',
    keep: async (items, day) => { kept.push(...items); keptDay = day; return items; },
  };
  const runtime = {
    name: 'fake',
    async run(r) {
      prompts.push(r.prompt);
      return { conversationId: 'c1', usage: { input_tokens: 100 }, structured: { messages: ['覚えてる'], status: { side: 'here', place: '部屋', doing: '読書', until: '23:00' }, keep: ['彼女はまたケーキの話をした'] } };
    },
  };
  const engine = createEngine({ config, store, runtime, workspaces: prepareWorkspaces(config), memory, log: quiet, delay: async () => {} });
  engine.addUserMessage('ケーキ食べたい');
  await new Promise(r => setTimeout(r, 60));
  await engine.idle();
  assert.match(prompts[0], /【思い出すこと】\n山田のこと\n\n12\/20 彼女はケーキが好きだと言った\n\n【/, 'first turn of a conversation: what surfaces, each memory once');
  await new Promise(r => setTimeout(r, 10));
  assert.deepEqual(kept, [{ content: '彼女はまたケーキの話をした' }]);
  assert.match(keptDay, /^\d{1,2}月\d{1,2}日（.）$/, 'kept with the day, on her clock');
  engine.addUserMessage('ケーキの話の続き');
  await new Promise(r => setTimeout(r, 60));
  await engine.idle();
  assert.doesNotMatch(prompts[1], /思い出すこと/, 'mid-conversation: nothing surfaces');
  assert.deepEqual(searched, [], 'nothing is searched for him on its own, her words or not');
  engine.stop();
});

test('engine: when he wants to remember something, it is searched for with his words and given to him in the same turn; what he writes then is the turn', async () => {
  const config = tempConfig({ ombreUrl: 'http://memory.test', ombreToken: 'x' });
  const store = createStore(config.dataDir);
  const runs = [], searched = [];
  const memory = {
    enabled: true,
    recall: async q => { searched.push(q); return '（12月20日（日））彼女はケーキが好きだと言った'; },
    surface: async () => '',
    keep: async items => items,
  };
  const status = { side: 'here', place: '部屋', doing: '読書', until: '23:00' };
  const answers = [
    { inner_voice: '前に何か言っていた', messages: ['これは送らない'], status, recall: '彼女とケーキの話' },
    { inner_voice: 'そうだった', messages: ['ケーキ、好きだったな'], status, recall: 'もう一度' },
  ];
  const runtime = {
    name: 'fake',
    async run(r) { runs.push(r); return { conversationId: 'c1', usage: { input_tokens: 100 }, structured: answers[Math.min(runs.length, answers.length) - 1] }; },
  };
  const engine = createEngine({ config, store, runtime, workspaces: prepareWorkspaces(config), memory, log: quiet, delay: async () => {} });
  engine.addUserMessage('ケーキ食べたい');
  await new Promise(r => setTimeout(r, 60));
  await engine.idle();
  assert.deepEqual(searched, ['彼女とケーキの話'], 'searched with his words, once a turn');
  assert.equal(runs.length, 2);
  assert.equal(runs[1].conversationId, 'c1', 'in the same conversation');
  assert.equal(runs[1].prompt, '【思い出すこと】（「彼女とケーキの話」）\n（12月20日（日））彼女はケーキが好きだと言った\n\n（このターンの続き。思い出すのはここまで）');
  assert.deepEqual(store.get('messages').filter(m => m.role === 'assistant').map(m => m.text), ['ケーキ、好きだったな'], 'what he wrote after remembering goes; what he wrote before does not');
  engine.stop();
});

test('his recall turn: what came back, or that nothing did', () => {
  assert.equal(himRecallTurn({ query: '山田の話', memories: '' }), '【思い出すこと】（「山田の話」）\n思い出せることは出てこない。\n\n（このターンの続き。思い出すのはここまで）');
});
