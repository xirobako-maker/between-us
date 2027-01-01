import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createStore } from '../store.mjs';
import { cleanHimOutput, wakeFromUntil, laterFrom } from '../rounds.mjs';
import { himTurn, worldTurn, prepareWorkspaces, herLines, modelFamily, himNotesFor } from '../prompts.mjs';
import { parseEnvelope } from '../agy.mjs';
import { EventEmitter } from 'node:events';
import { claudeModel, parseClaudeEnvelope, claudeArgs, createClaudeRuntime, routeByModel, QUIET_MOD } from '../claude.mjs';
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

test('the world\'s notes: what speaks to him happens now; people answer like people; someone left waiting does one thing, once', () => {
  const ws = prepareWorkspaces(tempConfig());
  const world = fs.readFileSync(path.join(ws.world, '.agents', 'agents', 'world.md'), 'utf8');
  assert.match(world, /waits on his answer there and then: that happens now, at the time of this turn, written up to where it reaches him, an opening, not a scene\./);
  assert.match(world, /a quip gets a quip, a real question a real answer/);
  assert.match(world, /People talk and text like people, not like a debate/);
  assert.match(world, /One person's turn is one reply, however many sentences are in it/);
  assert.match(world, /the same gesture is not used twice in one conversation/);
  assert.match(world, /when he says nothing back \(【彼が黙ったままのこと】\), they say or do one thing about it, once, in their own way; a message left unanswered gets one more in their own time; then they let it go\./);
  assert.doesNotMatch(world, /Someone left unanswered tries once more in their own time and way/, 'merged into the paragraph on answering');
  assert.match(world, /someone who leaves him now for something that ends on its own \(an errand, a call taken outside\) and would come back, at the time it would really end/);
  assert.match(world, /Each fact says how it stands now, not how it came about/);
  assert.match(world, /The habits and gestures those give someone come up now and then, not in every scene or message/);
  assert.match(world, /What was set up for a while for a reason lasts as long as its reason/);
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
  assert.match(world, /\ntools: \["finish","search_web"\]\n/, 'the world can too, to check the story the scripts come from');
  assert.match(world, /You can search the web: the people, places and games in the scripts come from an existing story, and when you write them you can look up what that story itself shows and check against it\. Where the scripts or what is settled say otherwise, they hold here\./);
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
  const worldOff = fs.readFileSync(path.join(off.world, '.agents', 'agents', 'world.md'), 'utf8');
  assert.match(worldOff, /\ntools: \["finish"\]\n/, 'from the world too');
  assert.doesNotMatch(worldOff, /You can search the web/);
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

test('his notes: she is someone in his life, not someone he serves; he owes her no reply to match her feelings', () => {
  const ws = prepareWorkspaces(tempConfig());
  assert.match(fs.readFileSync(path.join(ws.him, '.agents', 'agents', 'matsuyama.md'), 'utf8'), /\n- She and you talk by phone messages[^\n]*not someone you serve: nothing she sends or says is a task, and you owe her no complete answer, no explanation, no help, and no reply to match her feelings; [^\n]*as between any two people\.\n/);
  assert.doesNotMatch(fs.readFileSync(path.join(ws.him, '.agents', 'agents', 'matsuyama.md'), 'utf8'), /You do not react by following her emotions/, 'no obligation, not a ban');
});

test('his notes: a sentence or two of plain spoken Japanese for what reaches him now; stops where he would stop, no narrating, reporting, explaining or polite questions; split the way anyone naturally texts, one message one thing (the tightened line with natural splitting, 1/1)', () => {
  const notes = fs.readFileSync(path.join(prepareWorkspaces(tempConfig()).him, '.agents', 'agents', 'matsuyama.md'), 'utf8');
  assert.match(notes, /`messages`: what you send her now, one string per message; an empty list means you send nothing this time\. Keep to how you speak and text in the card: usually a sentence or two of plain spoken Japanese for what actually reaches you right now, stopping where you would naturally stop without narrating for a reader, reporting how everything went, explaining reasons and background, or padding with polite questions\. Split them the way anyone naturally texts: one message says one thing, and when your thought moves on to the next thing it goes in another; with only one thing, send just that one—never one message per question she asked\./);
  assert.doesNotMatch(notes, /All of them together are about as much as you would say|Keep to your natural spoken length from the card|catches your interest|use another string only when shifting to a genuinely separate matter/);
});

test('his notes: with her in person he talks, not writes; what she wrote is one moment, not a list; a pause is not a do', () => {
  const ws = prepareWorkspaces(tempConfig());
  const notes = fs.readFileSync(path.join(ws.him, '.agents', 'agents', 'matsuyama.md'), 'utf8');
  assert.match(notes, /【相見】 means she is with you now\. `meeting` is this stretch of it: what you say and do, in order\. You are talking with her in person, not writing: [^\n]*not put together into finished sentences one after another or rounded off with a line to end on, nor with the reasons behind it\. What she wrote since your last stretch is one moment of hers, not a list to answer point by point: [^\n]*Each `say` is what comes out of you in one go; each `do` is a few plain words of something you do as you do it, not of how you talk: a pause or a silence is where your words stop, not something to write down\. What she says, does and feels is only what she wrote\./);
});

test('card supplement: <card>.<model line>.md follows the card only while his model is of that line', () => {
  for (const [model, line] of [['gemini-4-carbon-high', 'carbon'], ['gemini-4-neon-xhigh', 'neon'], ['cc:claude-fable-5-2:max', 'fable'], ['cc:claude-opus-5-6:xhigh', 'opus'], ['', ''], ['fake', '']]) assert.equal(modelFamily(model), line);
  const notesOf = config => fs.readFileSync(path.join(prepareWorkspaces(config).him, '.agents', 'agents', 'matsuyama.md'), 'utf8');
  const carbon = tempConfig({ modelHim: 'gemini-4-carbon-high' });
  fs.writeFileSync(carbon.cardFile.replace(/\.md$/, '.carbon.md'), '\n  extra:\n    - "only for this line"\n\n');
  assert.match(notesOf(carbon), /he is the card\n\n  extra:\n    - "only for this line"\n\n## How your days reach you/);
  const fable = tempConfig({ modelHim: 'cc:claude-fable-5-2:max' });
  fs.writeFileSync(fable.cardFile.replace(/\.md$/, '.carbon.md'), 'only for this line');
  const notes = notesOf(fable);
  assert.doesNotMatch(notes, /only for this line/);
  assert.match(notes, /he is the card\n\n## How your days reach you/);
});

test('inner voice: for Carbon the thoughts come in short pieces like muttering; for other models they hang together as before', () => {
  const carbon = himNotesFor('gemini-4-carbon-high'), fable = himNotesFor('cc:claude-fable-5-2:max');
  assert.match(carbon, /but it is not speech: it comes in short, loose pieces, the way you mutter to yourself, never a few long sentences strung together with connecting words nor one finished statement after another, and nothing is put the way you would put it to someone\./);
  assert.doesNotMatch(carbon, /the sentences hang together the way thoughts do/);
  assert.match(fable, /but it is not speech: the sentences hang together the way thoughts do instead of each standing alone as a finished statement, and nothing is put/);
  assert.doesNotMatch(fable, /mutter to yourself/);
  const notes = fs.readFileSync(path.join(prepareWorkspaces(tempConfig({ modelHim: 'gemini-4-carbon-high' })).him, '.agents', 'agents', 'matsuyama.md'), 'utf8');
  assert.match(notes, /the way you mutter to yourself/);
});

test('his notes: going to sleep, until is when he means to get up, not how long he sleeps', () => {
  const ws = prepareWorkspaces(tempConfig());
  const notes = fs.readFileSync(path.join(ws.him, '.agents', 'agents', 'matsuyama.md'), 'utf8');
  assert.match(notes, /or if someone comes to you\. Going to sleep, `until` is when you mean to get up, as you would set an alarm, not how long you will sleep: how the night goes is not yours to choose, and if you wake before then, your turn comes when you wake\. `side`/);
});

test('his notes: the inner voice runs the way thinking goes and stays with what grips him, not a recap or a checklist; how much turns in it comes from him, not from how much is happening', () => {
  const ws = prepareWorkspaces(tempConfig());
  const notes = fs.readFileSync(path.join(ws.him, '.agents', 'agents', 'matsuyama.md'), 'utf8');
  assert.match(notes, /What is going through your head right now, the way thinking goes: one thought leads into the next through whatever it brings up, or stays turning on one thing\. It is the same Japanese you speak, no softer at the ends of sentences, but it is not speech: the sentences hang together the way thoughts do instead of each standing alone as a finished statement,/);
  assert.match(notes, /No one hears it, it reaches no one and it is not written for a reader, so nothing in it is guarded, arranged or heightened for effect: you think it, you do not compose it\. Your attention is uneven: you stay with what actually has hold of you now; background details in the input do not all need to be touched on, and leaving any message or action field empty later in the JSON needs no explanation here\./);
  assert.match(notes, /You never explain to yourself what you already know \(who someone is, what happened, why it matters\), you just think about it; you do not echo back to yourself words you just heard, retell what you just saw or heard, sort it into points and settle each one, give it a line to end on, or narrate what you are doing, where you are or how you look\. How much turns in it comes from who you are and what this moment stirs in you, not from how much is happening around you\. Most of what turns here stays unspoken: the rest of the JSON comes after it, and what you send and say there is still only what you would say out loud at this moment, never a summary of what you thought here\./);
  assert.doesNotMatch(notes, /Usually it is short, and less when little is on your mind|go back over what you just saw/, 'a quiet hour read as little on his mind, and thinking on what he saw read as going back over it (1/1)');
  assert.doesNotMatch(notes, /in the same voice you speak in|a few lines, fewer when/, 'his clipped way of talking carried into how he thinks');
  assert.doesNotMatch(notes, /broken off where they stop/, 'cut-off sentences became a device on every turn');
  assert.match(notes, /Of your life she knows what you have told her and what she was there for: someone or something she has never heard of from you, you do not bring up as though she knew who or what it is\./);
  assert.doesNotMatch(notes, /nor a roundup of where things stand/);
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
  assert.match(him, /`recall` \(in the JSON\): when something from before that is not in front of you matters now and you want to remember it: what, in a few words\. Then you write nothing else but your inner voice: what comes back is given to you, and you write the turn after that\. Once a turn/);
  assert.match(him, /It is what you know, the way anything you remember is: in your head, not a record to pass on or a list to work through, and like anything you know, most of it you never say\./);
  assert.match(him, /the way you would remember it rather than a record of everything said and done/);
  assert.doesNotMatch(him, /test-token/);
  const schema = JSON.parse(fs.readFileSync(ws.himSchema, 'utf8'));
  assert.ok(schema.properties.keep, 'keep field with memory on');
  assert.ok(schema.properties.recall, 'recall field with memory on');
  const off = prepareWorkspaces(tempConfig());
  assert.equal(JSON.parse(fs.readFileSync(off.himSchema, 'utf8')).properties.keep, undefined, 'no keep field without memory');
  assert.equal(JSON.parse(fs.readFileSync(off.himSchema, 'utf8')).properties.recall, undefined, 'no recall field without memory');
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

test('Claude Code models are written cc:<model>[:<effort>]; everything else stays on agy', async () => {
  assert.deepEqual(claudeModel('cc:claude-x-1'), { model: 'claude-x-1', effort: null });
  assert.deepEqual(claudeModel('cc:claude-x-1:max'), { model: 'claude-x-1', effort: 'max' });
  assert.equal(claudeModel('cc:claude-x-1:loud'), null);
  assert.equal(claudeModel('gemini-4-neon-xhigh'), null);
  assert.equal(claudeModel('claude-opus-5-5-high'), null, 'a Claude model offered by agy stays on agy');
  const seen = [];
  const route = routeByModel({ run: async r => (seen.push(['agy', r.model]), {}) }, { run: async r => (seen.push(['claude', r.model]), {}) });
  await route.run({ model: 'gemini-4-neon-high' });
  await route.run({ model: 'cc:claude-x-1:high' });
  assert.deepEqual(seen, [['agy', 'gemini-4-neon-high'], ['claude', 'cc:claude-x-1:high']]);
  assert.match(checkConfig({ ...loadConfig({}), modelHim: 'cc:claude-x-1:loud' }).join(' '), /MODEL_HIM for Claude Code/);
  assert.doesNotMatch(checkConfig({ ...loadConfig({}), modelHim: 'cc:claude-x-1:max' }).join(' '), /MODEL_HIM/);
});

test('Claude Code envelope parsing', () => {
  const ok = parseClaudeEnvelope('[notice] something\n' + JSON.stringify({
    type: 'result', subtype: 'success', is_error: false, session_id: 's1', result: '{"messages":["a"]}', structured_output: { messages: ['a'] },
    usage: { input_tokens: 3, cache_read_input_tokens: 900, cache_creation_input_tokens: 100, output_tokens: 40, output_tokens_details: { thinking_tokens: 30 } },
    modelUsage: { 'claude-x-1': {} }, num_turns: 1, duration_ms: 2500,
  }));
  assert.equal(ok.conversationId, 's1');
  assert.deepEqual(ok.structured, { messages: ['a'] });
  assert.equal(ok.usage.input_tokens, 1003, 'what the model read, cached parts included, so conversations renew by size');
  assert.equal(ok.usage.thinking_tokens, 30);
  assert.deepEqual(ok.models, ['claude-x-1']);
  assert.equal(ok.durationSeconds, 2.5);
  const fenced = parseClaudeEnvelope(JSON.stringify({ subtype: 'success', session_id: 's2', result: '```json\n{"happening":"x"}\n```' }));
  assert.deepEqual(fenced.structured, { happening: 'x' });
  assert.throws(() => parseClaudeEnvelope(JSON.stringify({ is_error: true, subtype: 'error_during_execution', result: 'usage limit reached' })), /usage limit reached/);
  // stream-json: the context is what the last main call read, not the turn's sum (a web search makes it several calls)
  const call = (id, read, parent = null) => JSON.stringify({ type: 'assistant', parent_tool_use_id: parent, message: { id, usage: { input_tokens: 2, cache_read_input_tokens: read, cache_creation_input_tokens: 10 } } });
  const streamed = parseClaudeEnvelope([
    JSON.stringify({ type: 'system', subtype: 'init' }),
    call('a', 1000), JSON.stringify({ type: 'user' }), call('b', 2000), call('side', 50, 'tool-1'),
    'a notice line', '{not json',
    JSON.stringify({ type: 'result', subtype: 'success', session_id: 's3', structured_output: { messages: ['m'] }, usage: { input_tokens: 4, cache_read_input_tokens: 3000, cache_creation_input_tokens: 20, output_tokens: 7 } }),
  ].join('\n'));
  assert.equal(streamed.conversationId, 's3');
  assert.deepEqual(streamed.structured, { messages: ['m'] });
  assert.equal(streamed.usage.input_tokens, 2012, 'the last main call, not the sum and not a side call');
  assert.equal(streamed.usage.output_tokens, 7);
  assert.throws(() => parseClaudeEnvelope(''), /printed nothing/);
  assert.throws(() => parseClaudeEnvelope('just text'), /no JSON/);
});

test('Claude Code is run with the card as its whole system prompt, no tools but web search, nothing from the machine', async () => {
  const args = claudeArgs({ prompt: 'turn', conversationId: 's1', model: 'claude-x-1', effort: 'max', systemPromptFile: '/w/sp.md', schema: '{}', webSearch: false });
  const after = flag => args[args.indexOf(flag) + 1];
  assert.equal(after('-p'), 'turn');
  assert.equal(after('--model'), 'claude-x-1');
  assert.equal(after('--effort'), 'max');
  assert.equal(after('--system-prompt-file'), '/w/sp.md');
  assert.equal(after('--json-schema'), '{}');
  assert.equal(after('--tools'), '');
  assert.equal(after('--setting-sources'), '');
  assert.equal(after('--resume'), 's1');
  assert.equal(after('--output-format'), 'stream-json');
  assert.ok(args.includes('--verbose'), 'stream-json needs it in print mode');
  assert.ok(args.includes('--strict-mcp-config') && args.includes('--disable-slash-commands') && args.includes('--no-chrome'));
  assert.deepEqual(JSON.parse(after('--mcp-config')), { mcpServers: {} }, 'not even the account\'s claude.ai connectors');
  assert.deepEqual(JSON.parse(after('--settings')), { alwaysThinkingEnabled: true, switchModelsOnFlag: false, awaySummaryEnabled: false, idleCompaction: false });
  assert.equal(after('--plugin-dir'), QUIET_MOD);
  assert.ok(fs.existsSync(path.join(QUIET_MOD, '.claude-plugin', 'plugin.json')) && fs.existsSync(path.join(QUIET_MOD, 'hooks', 'register.ts')));
  for (const type of ['model', 'environment', 'session_context', 'date']) assert.match(fs.readFileSync(path.join(QUIET_MOD, 'hooks', 'register.ts'), 'utf8'), new RegExp(`type: '${type}' }, \\(\\) => \\(\\{ text: null \\}\\)`));
  assert.ok(!args.includes('--allowedTools'));
  const fresh = claudeArgs({ prompt: 'turn', model: 'claude-x-1', systemPromptFile: '/w/sp.md', webSearch: true });
  assert.ok(!fresh.includes('--resume') && !fresh.includes('--effort'));
  assert.equal(fresh[fresh.indexOf('--tools') + 1], 'WebSearch');
  assert.equal(fresh[fresh.indexOf('--allowedTools') + 1], 'WebSearch');

  const config = tempConfig({ modelHim: 'cc:claude-x-1:high', claudeBin: '/bin/claude-fake', runTimeoutMs: 5000 });
  const ws = prepareWorkspaces(config);
  const calls = [];
  const fakeSpawn = (bin, argv, options) => {
    calls.push({ bin, argv, options });
    const child = new EventEmitter();
    child.stdout = new EventEmitter(); child.stderr = new EventEmitter(); child.kill = () => {};
    setImmediate(() => {
      child.stdout.emit('data', JSON.stringify({ subtype: 'success', session_id: 'new-1', structured_output: { messages: ['m'] }, usage: { input_tokens: 10 } }));
      child.emit('close', 0);
    });
    return child;
  };
  const runtime = createClaudeRuntime(config, { warn() {} }, fakeSpawn);
  const result = await runtime.run({ workspace: ws.him, agent: ws.himAgent, prompt: 'p', conversationId: null, schemaFile: ws.himSchema, model: config.modelHim });
  assert.equal(result.conversationId, 'new-1');
  assert.deepEqual(result.structured, { messages: ['m'] });
  assert.equal(calls[0].bin, '/bin/claude-fake');
  assert.equal(calls[0].options.cwd, ws.him);
  assert.equal(calls[0].options.env.DISABLE_AUTOUPDATER, '1');
  assert.equal(calls[0].options.env.CLAUDE_CODE_TOTAL_TOKENS_REMINDER, 'off');
  assert.equal(calls[0].options.env.CLAUDE_CODE_SILENT_TURN_REMINDER, '0');
  const sp = fs.readFileSync(calls[0].argv[calls[0].argv.indexOf('--system-prompt-file') + 1], 'utf8');
  assert.ok(sp.startsWith(fs.readFileSync(config.cardFile, 'utf8').trim()), 'the card, without the agent file front matter');
  assert.doesNotMatch(sp, /^---/);
  assert.equal(calls[0].argv[calls[0].argv.indexOf('--json-schema') + 1], fs.readFileSync(ws.himSchema, 'utf8'));
  assert.equal(calls[0].argv[calls[0].argv.indexOf('--effort') + 1], 'high');
  assert.equal(calls[0].argv[calls[0].argv.indexOf('--tools') + 1], 'WebSearch');
  await runtime.run({ workspace: ws.world, agent: ws.worldAgent, prompt: 'p', conversationId: null, schemaFile: ws.worldSchema, model: 'cc:claude-x-1:high' });
  assert.equal(calls[1].options.cwd, ws.world);
  assert.equal(calls[1].argv[calls[1].argv.indexOf('--tools') + 1], 'WebSearch', 'the world searches the web too');
  await assert.rejects(runtime.run({ workspace: ws.him, agent: ws.himAgent, prompt: 'p', model: 'gemini-4-neon-high' }), /not a Claude Code model/);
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

test('his notes: the card is who he is and comes before everything else he is given; a promise is kept his way, not worked through as a list; how he wrote before is not a model', () => {
  const notes = fs.readFileSync(path.join(prepareWorkspaces(tempConfig()).him, '.agents', 'agents', 'matsuyama.md'), 'utf8');
  assert.match(notes, /The card is who you are, and it comes before everything else you are given: these notes, the record, your memories, what you said or promised before, and what she asks\. Whatever you do, you do it the way the person in the card would; a promise you keep in his way and when he would, not as a list to work through\./);
  assert.match(notes, /not as a list to work through\. How you wrote before, in 【これまで】 or earlier in this conversation, is what happened, not a model: the tone, pace, length and shape of what you write now come from the card and this moment, never from how your recent turns opened, their punctuation habits, or how many sentences or messages they had\./);
});

test('his notes: the weather is the world around him, not a clock to watch; a status names what fills the stretch; phone is whether he would look; words out loud carry no reasons', () => {
  const notes = fs.readFileSync(path.join(prepareWorkspaces(tempConfig()).him, '.agents', 'agents', 'matsuyama.md'), 'utf8');
  assert.match(notes, /the hour you are in and the rest of the day; these are facts of the world around you, not a clock in front of you when you are not looking at one, nor something to see to unless it matters to you\), then what she has sent/);
  assert.match(notes, /A stretch is not a step: name what fills it, not how it starts or the small things inside it \(finishing a meal, moving something, going from one room to the next\), so that the words still hold an hour into it\./);
  assert.match(notes, /`phone` is whether you would look at your phone during this stretch, as your hands and the people around you allow: "free" if you would, "away" if you will not\./);
  assert.match(notes, /not all you have to say put together into one speech, nor the reasons behind it\. They hear it and answer in their own way\./);
});

test('his answer: what he wants to remember first, cut short; nothing when he leaves it out', () => {
  assert.equal(cleanHimOutput({ messages: [], recall: '  彼女とケーキの話  ' }).recall, '彼女とケーキの話');
  assert.equal(cleanHimOutput({ messages: [], recall: 'あ'.repeat(300) }).recall.length, 200);
  assert.equal(cleanHimOutput({ messages: [] }).recall, '');
});

test('his later (1/1): when he answers is his too; the time he gives comes as a turn with 【あとで】', () => {
  const notes = fs.readFileSync(path.join(prepareWorkspaces(tempConfig()).him, '.agents', 'agents', 'matsuyama.md'), 'utf8');
  assert.match(notes, /what you say back, how much, when, and whether you reply at all is yours to decide, as between any two people\./);
  assert.match(notes, /`later`: when you have seen what came to your phone \(hers or anyone's\) and mean to answer it, but not now: the time \(HH:MM\) you will come back to it\. A turn comes to you then, with 【あとで】\. Leave it out otherwise\./);
  const schema = JSON.parse(fs.readFileSync(prepareWorkspaces(tempConfig()).himSchema, 'utf8'));
  assert.equal(schema.properties.later.type, 'string');
  assert.ok(!schema.required.includes('later'));
  assert.match(himTurn({ tz: 'Asia/Tokyo', later: '15:10' }), /【あとで】15:10に戻ると決めていた。/);
  assert.doesNotMatch(himTurn({ tz: 'Asia/Tokyo' }), /【あとで】/);
  assert.equal(cleanHimOutput({ messages: [], later: ' 9:05 ' }).later, '09:05');
  assert.equal(cleanHimOutput({ messages: [], later: 'あとで' }).later, '');
  assert.equal(cleanHimOutput({ messages: [] }).later, '');
});

test('his later time: as he gave it; a time just passed is soon, not tomorrow; unreadable is none', () => {
  const now = new Date('2026-12-24T03:00:00Z'); // 12:00 Tokyo
  assert.equal(laterFrom('12:40', now, 'Asia/Tokyo').toISOString(), '2026-12-24T03:40:00.000Z');
  assert.equal(laterFrom('07:00', now, 'Asia/Tokyo').toISOString(), '2026-12-24T22:00:00.000Z', 'tomorrow morning stays tomorrow morning');
  assert.equal(laterFrom('11:58', now, 'Asia/Tokyo').toISOString(), '2026-12-24T03:01:00.000Z', 'just passed: in a minute');
  assert.equal(laterFrom('12:00', now, 'Asia/Tokyo').toISOString(), '2026-12-24T03:01:00.000Z', 'now: in a minute');
  assert.equal(laterFrom('あとで', now, 'Asia/Tokyo'), null);
});

test('the world (1/1): when he was on his phone, anyone there could see him at it, never what is on it; whether they notice is theirs', () => {
  const world = fs.readFileSync(path.join(prepareWorkspaces(tempConfig()).world, '.agents', 'agents', 'world.md'), 'utf8');
  assert.match(world, /what he said out loud and what he sent from his phone since your last turn, and when he was on his phone;/);
  assert.match(world, /When he was on his phone, anyone there with him could see him at it, never what is on the screen or who it is with; whether anyone notices, minds or says anything is up to them, as with anything else he does in front of them\./);
  const at = '2027-01-01T03:15:00.000Z';
  const turn = worldTurn({ now: new Date('2027-01-01T04:00:00Z'), tz: 'Asia/Tokyo', phoneUse: [{ at, what: 'type' }, { at, what: 'voice' }, { at, what: 'mail' }] });
  assert.match(turn, /【前回から彼がスマホを使っていたとき】（画面の中身や相手は誰にも見えない）/);
  assert.match(turn, /12:15 スマホで何か打っていた\n.*12:15 スマホに向かって何か話していた\n.*12:15 スマホで長めに何か打っていた/);
  assert.doesNotMatch(worldTurn({ now: new Date('2027-01-01T04:00:00Z'), tz: 'Asia/Tokyo' }), /スマホを使っていた/);
});
