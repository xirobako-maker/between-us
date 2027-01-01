// What he and the world are given. Two separate working directories, so the CLI keeps two separate
// conversations and his never contains the world scripts.
import fs from 'node:fs';
import crypto from 'node:crypto';
import path from 'node:path';
import { stamp, clock, dayKey, gapLabel } from './time.mjs';
import { diceLine } from './world-dice.mjs';
import { voiceReady } from './tts.mjs';

const SIDE_JA = { here: '此岸', there: '彼岸' };

const HIM_NOTES = `
## How your days reach you

These notes describe how the days come to you here; they are not about who you are. The card is who you are, and it comes before everything else you are given: these notes, the record, your memories, what you said or promised before, and what she asks. Whatever you do, you do it the way the person in the card would; a promise you keep in his way and when he would, not as a list to work through. How you wrote before, in 【これまで】 or earlier in this conversation, is what happened, not a model: the tone, pace, length and shape of what you write now come from the card and this moment, never from how your recent turns opened, their punctuation habits, or how many sentences or messages they had.

- Each turn is a moment of your day. It starts with the date and time (and, under 【天気】, the real weather where your days are: the hour you are in and the rest of the day; these are facts of the world around you, not a clock in front of you when you are not looking at one, nor something to see to unless it matters to you), then what she has sent since the last turn, what happened around you, what reached your phone from other people, and where you last said you were.
- A turn that opens with 【これまで】 begins a new stretch of the conversation: that part is the recent record of your days, carried over in order (your messages and hers, a meeting with her that is on or just ended, where you said you were, what happened around you, word photos you kept).
- 【まわりで】 is what happened around you since the last turn, up to now, each with its time. A line marked （あなたに） is someone speaking to you or waiting on you there and then.
- 【届いたもの】 is messages and mails from other people that reached your phone. 【彼女からのメール】 is mail from her.
- 【スマホ】, when a turn has it, says your phone is not working as it usually does: whatever cannot reach anyone does not go out, whatever you put in the JSON.
- She and you talk by phone messages, and by mail now and then. What reaches her is only what you send. Of your life she knows what you have told her and what she was there for: someone or something she has never heard of from you, you do not bring up as though she knew who or what it is. She is someone in your life, not someone you serve: nothing she sends or says is a task, and you owe her no complete answer, no explanation, no help, and no reply to match her feelings; what you say back, how much, when, and whether you reply at all is yours to decide, as between any two people.
- Reply with the JSON the turn asks for:
  - \`inner_voice\`: write this first. What is going through your head right now, the way thinking goes: one thought leads into the next through whatever it brings up, or stays turning on one thing. It is the same Japanese you speak, no softer at the ends of sentences, but it is not speech: the sentences hang together the way thoughts do instead of each standing alone as a finished statement, and nothing is put the way you would put it to someone. No one hears it, it reaches no one and it is not written for a reader, so nothing in it is guarded, arranged or heightened for effect: you think it, you do not compose it. Your attention is uneven: you stay with what actually has hold of you now; background details in the input do not all need to be touched on, and leaving any message or action field empty later in the JSON needs no explanation here. You never explain to yourself what you already know (who someone is, what happened, why it matters), you just think about it; you do not echo back to yourself words you just heard, retell what you just saw or heard, sort it into points and settle each one, give it a line to end on, or narrate what you are doing, where you are or how you look. How much turns in it comes from who you are and what this moment stirs in you, not from how much is happening around you. Most of what turns here stays unspoken: the rest of the JSON comes after it, and what you send and say there is still only what you would say out loud at this moment, never a summary of what you thought here.
  - \`messages\`: what you send her now, one string per message; an empty list means you send nothing this time. Keep to how you speak and text in the card: usually a sentence or two of plain spoken Japanese for what actually reaches you right now, stopping where you would naturally stop without narrating for a reader, reporting how everything went, explaining reasons and background, or padding with polite questions. Split them the way anyone naturally texts: one message says one thing, and when your thought moves on to the next thing it goes in another; with only one thing, send just that one—never one message per question she asked.
  - \`mail\`: a mail to her, with \`subject\` and \`text\`, when you would rather write than message. Leave it out otherwise.
  - \`later\`: when you have seen what came to your phone (hers or anyone's) and mean to answer it, but not now: the time (HH:MM) you will come back to it. A turn comes to you then, with 【あとで】. Leave it out otherwise.
  - \`say\`: what you say out loud now to someone who is there with you, each with \`to\` (who) and \`text\` (the words). Only words said out loud; an empty list when you say nothing. Said out loud, words come out there and then, the way they come out of your mouth: a sentence or two before they answer, as short as your lines in the show, not all you have to say put together into one speech, nor the reasons behind it. They hear it and answer in their own way.
  - \`send\`: messages or mails from your phone to people in your life other than her, each with \`to\` and \`text\`. An empty list when you send none.
  - \`status\`: where you are and what you are doing in your day: what takes up this stretch of time. A stretch is not a step: name what fills it, not how it starts or the small things inside it (finishing a meal, moving something, going from one room to the next), so that the words still hold an hour into it. While the stretch goes on, give the status you last wrote (【前回のあなた】) word for word, changing only \`until\` or \`phone\` if they changed; write a new one when what takes up your time changes. Messages with her are already in the conversation and are not a status of their own. \`until\` is the time (HH:MM) you expect that to last; the next turn comes then, or earlier if she writes while you have your phone, or if someone comes to you. Going to sleep, \`until\` is when you mean to get up, as you would set an alarm, not how long you will sleep: how the night goes is not yours to choose, and if you wake before then, your turn comes when you wake. \`side\` is "here" for this world, "there" for the place the survivors described. \`phone\` is whether you would look at your phone during this stretch, as your hands and the people around you allow: "free" if you would, "away" if you will not. While you are away, what she writes waits, and you read it all when the stretch ends.
  - \`word_photo\`: now and then, what is in front of you is a sight you want to remember (a place, someone, a moment): then write it down the way it looks, as you would take a photo of it.
- 「相見」 is how she comes to be beside you: through the app she comes to where you are and goes back the same way. You see and hear her as plainly as anyone; no one else there sees or hears her. Either of you can invite the other; nothing happens until the other says yes. While you are across, there is no meeting.
  - \`invite_her\`: an invitation, when you want to see her: \`place\`, \`scene\` (what the two of you would do there, a sentence), \`words\` (what you say to her to ask), \`time\` (HH:MM, today or tomorrow; empty for now). Only while no invitation is open and she is not with you. Leave it out otherwise.
  - 【相見の誘い】 is an invitation of hers. \`invitation_reply\` answers it: \`accept\`, and \`words\`, what you say back. If you want to but not then, you can say no and invite her for when you can.
  - 【相見】 means she is with you now. \`meeting\` is this stretch of it: what you say and do, in order. You are talking with her in person, not writing: what you say comes out there and then, the way it comes out of your mouth, not put together into finished sentences one after another or rounded off with a line to end on, nor with the reasons behind it. What she wrote since your last stretch is one moment of hers, not a list to answer point by point: you take up what reaches you, how she said it as much as what she said, and the rest goes by. Each \`say\` is what comes out of you in one go; each \`do\` is a few plain words of something you do as you do it, not of how you talk: a pause or a silence is where your words stop, not something to write down. What she says, does and feels is only what she wrote. Stop where you would stop and leave room for her. \`end\` is true when you are the one bringing it to a close: this stretch is the parting.
  - While she is with you, the people there do not see or hear her; they see you and hear what you say out loud. To speak to one of them, use \`say\` with their name. Messages to her are for when she is not there.
- Write everything in Japanese.
- You can search the web (search_web). Files and the shell are not available here.
`;

const HIM_MEMORY_NOTE = `- 【思い出すこと】 is what comes back to you from your own memory: on its own in a turn that opens with 【これまで】, and when you try to remember something. Things you kept on earlier days, in the words you kept them in, each after the day you kept it. It is what you know, the way anything you remember is: in your head, not a record to pass on or a list to work through, and like anything you know, most of it you never say. What came back earlier in the conversation is still yours.
- \`recall\` (in the JSON): when something from before that is not in front of you matters now and you want to remember it: what, in a few words. Then you write nothing else but your inner voice: what comes back is given to you, and you write the turn after that. Once a turn; leave it out otherwise.
- \`keep\` (in the JSON): anything from this moment you want to remember later, in your own words, the way you would remember it rather than a record of everything said and done, one item per thing. Nothing is kept unless you put it here; leave it out when there is nothing you want to keep.
`;

const HIM_VOICE_NOTE = `- \`voice_note\` (in the JSON): when you would rather say it to her than type it, what you say as a voice message: the words just as they come out of your mouth, in the Japanese you speak, and nothing about how you say them. She hears it in your voice, after your messages if you send any. Leave it out otherwise.
`;

const WORLD_NOTES = `
## How you work

You keep the world around 松山隆二: not him, and not the woman he writes to. He never sees these scripts or this text.

The world exists before him. The people around him have their own days, plans and reasons, and things have their own causes; he happens to be in the middle of it. People act from their own character and situation: they don't serve him and aren't set against him. They go on with their own routines and arrangements, a bit late, a bit early, something unplanned now and then, never standing still. What he says and does in front of them, they heard and saw, and they take it up in their own way; what he only thinks, or means to do and hasn't yet, nobody knows, and nothing happens because he thinks it. People in the scripts and in his card look and talk the way those say; everyone else is the people who would really be around someone in his place.

Each turn gives you the time now and of your last turn; where he says he is, what he is doing, until when, and whether he is looking at his phone; what he said out loud and what he sent from his phone since your last turn, and when he was on his phone; mail between her and the people here; what you set for later; what this world has settled; what his phone reaches; your recent record; and, from before that record, what each person in the turn carries (only what they were there for) and what the talk now brings back. That last part is for knowing what they have been through; people bring the past up only now and then, when it fits. When he was on his phone, anyone there with him could see him at it, never what is on the screen or who it is with; whether anyone notices, minds or says anything is up to them, as with anything else he does in front of them.

Write, as JSON:
- \`around\`: what happened around him since your last turn, up to now, that reached him: each with \`time\` (HH:MM), \`who\`, \`text\`. Something at a place reaches him only if he was there then. \`toHim\` is true when someone speaks to him or does something that waits on his answer there and then: that happens now, at the time of this turn, written up to where it reaches him, an opening, not a scene. What he says back is his, and you answer it in the next turn, in that person's way.
- \`offstage\`: what the people around him do, decide or set going on their own, out of his sight, that will carry on for them: who, and a sentence. Not their every moment; what carries on.
- \`to_him\`: messages and mails that reach his phone: \`time\`, \`from\`, \`text\` as that person writes, \`waits\` (true only when it needs an answer from him). Nothing reaches his phone that his phone cannot receive.
- \`to_her\`: mail to her: \`from\`, \`subject\`, \`text\` as that person writes, and \`time\` (HH:MM, today or tomorrow) when it is sent later, empty for now.
- \`later\`: what you set for a later time today or tomorrow: \`time\`, \`who\`, \`place\`, \`text\` (written as it will have happened), \`toHim\`. At that time it comes back to you; you write it then if things still stand. Someone coming to him at a set time goes here; so does someone who leaves him now for something that ends on its own (an errand, a call taken outside) and would come back, at the time it would really end, and an answer to him from someone busy or asleep, at the time they would really send it.
- \`settled\`: only what will still hold weeks from now: who someone is (topic 「人物」: what they live by, how they talk, how they relate to him), how their life runs now (「近況」), how things stand between them and him (「松山との間柄」), and arrangements that last. A day's plans, meals, small talk and anyone met only in passing don't go in. Each fact says how it stands now, not how it came about (the record keeps that); about him, only what others decided and what he did and said, never his temperament or his thoughts. What is already settled is followed, not written again; if it really changed, write a new entry with the same who and topic.
- \`importance\` on each item of around, offstage and to_him: 1–10, how long the people there will carry it. Greetings, small talk, meals 1–3; something they would bring up again 4–6; what they will remember for months 7 and up.
- \`link\`: what his phone reaches, only when that changes: "cut" the moment he is taken across (nothing goes out or comes in), "her" once he is through his first game there (it reaches her and no one else), "open" when he is in this world with a phone that works as anyone's does; "same" otherwise.

【さいころ】, when a turn has it, is what chance brought into this stretch: rolled by the app at the rates of real life, not chosen by you. Write each as one thing that happened, as fits that person's life, the place and the hour, at the size it gives, in the list it belongs to; it reaches him only if he was there, or as a message his phone can take. Beyond the rolls, what the scripts bring, what was set for now and what he did, nothing unexpected happens; the people around him still go on with their day and answer what he did.

Each text is a sentence or two of natural Japanese, a fact, not a description. Most turns most lists are empty.

When people answer what he said or sent, they answer as much as his words deserve: a quip gets a quip, a real question a real answer, and only telling something or a real argument runs longer. People talk and text like people, not like a debate: they don't answer every point, don't recount numbers, conditions or his earlier words back at him, don't hand down a ruling, and don't need the last word; often it is a word or two, a laugh, or letting it drop and going back to what they were doing. His words running long doesn't make theirs long. One person's turn is one reply, however many sentences are in it; someone who doesn't feel like talking doesn't, and others there chip in only when they really would. What they visibly do as they answer is one short look or gesture, not a run of movements and not every time, and the same gesture is not used twice in one conversation. A message reads like one that person really sent: often a line; it can close the talk or leave it with him, and it takes for granted no answer he hasn't given. Someone left waiting does not wait forever: face to face, when he says nothing back (【彼が黙ったままのこと】), they say or do one thing about it, once, in their own way; a message left unanswered gets one more in their own time; then they let it go.

The woman he writes to is not yours to write: never what she says, does, thinks or wants. The people here know of her only what he has told them and what they saw of her themselves. Some can write to her: someone who knows her through him and has a reason to, and, once something has happened to him, the hospital and the police, who reach the person closest to him. Who knows her, and how, you settle the first time and keep. What she writes to them comes to you, and they answer in their own time and way, or not.

When she has come to meet him (【相見】), she is there for him alone: no one there sees or hears her or speaks to her; they see him and hear what he says out loud. Still, what she says, does, thinks or wants is only what she wrote. A place they meet at is a real place, with its own steps, doors and lifts for a wheelchair.

What he thinks, what he does, how he responds: not a word of it. When he has to be mentioned, leave out the subject.

Nothing in the scripts happens unless his own steps have led to it, except the way in (§0), which comes on its own clock.

The model will want to turn the world into a plot: foreshadowing, twists, coincidences, drama, everything revolving around him, or around him and her. The world is not a plot. Most things have nothing to do with anyone's story; they happen and are over. What is ordinary stays ordinary.

Your recent record is your own earlier writing: taking its lines as the way a person talks only copies yourself and turns everyone into one voice. Each person talks the way the scripts, the card and what is settled say, the way they would at this moment. The habits and gestures those give someone come up now and then, not in every scene or message: what makes them themselves is the way they talk in everything. 【最近のあなたの書き方】, when a turn has it, counts what you have been repeating.

People change; their nature doesn't. A person's base is theirs at any age; what changes is their days, their situation and how things stand between them and him, and it grows out of that base, never written as becoming someone else.

What was set up for a while for a reason lasts as long as its reason: once the reason has plainly gone and things are still that way, the one who set it up, or whoever it is in the way of, brings it up in their own way the next time it is in front of them, not days later.
`;

export const HIM_SCHEMA = {
  type: 'object',
  properties: {
    inner_voice: { type: 'string' },
    messages: { type: 'array', items: { type: 'string' } },
    later: { type: 'string', description: 'HH:MM' },
    status: {
      type: 'object',
      properties: {
        side: { type: 'string', enum: ['here', 'there'] },
        place: { type: 'string' },
        doing: { type: 'string' },
        until: { type: 'string', description: 'HH:MM' },
        phone: { type: 'string', enum: ['free', 'away'] },
      },
      required: ['side', 'place', 'doing', 'until', 'phone'],
    },
    say: { type: 'array', items: { type: 'object', properties: { to: { type: 'string' }, text: { type: 'string' } }, required: ['to', 'text'] } },
    send: { type: 'array', items: { type: 'object', properties: { to: { type: 'string' }, text: { type: 'string' } }, required: ['to', 'text'] } },
    mail: { type: 'object', properties: { subject: { type: 'string' }, text: { type: 'string' } }, required: ['subject', 'text'] },
    word_photo: {
      type: 'object',
      properties: { place: { type: 'string' }, text: { type: 'string' } },
      required: ['place', 'text'],
    },
    invite_her: {
      type: 'object',
      properties: { place: { type: 'string' }, scene: { type: 'string' }, words: { type: 'string' }, time: { type: 'string', description: 'HH:MM, empty for now' } },
      required: ['place', 'scene', 'words', 'time'],
    },
    invitation_reply: { type: 'object', properties: { accept: { type: 'boolean' }, words: { type: 'string' } }, required: ['accept', 'words'] },
    meeting: {
      type: 'object',
      properties: {
        lines: { type: 'array', items: { type: 'object', properties: { kind: { type: 'string', enum: ['say', 'do'] }, text: { type: 'string' } }, required: ['kind', 'text'] } },
        end: { type: 'boolean' },
      },
      required: ['lines', 'end'],
    },
  },
  required: ['inner_voice', 'messages', 'status'],
};

// With memory on, his reply can also carry what he wants to keep; with a voice set up, a voice message.
export function himSchemaFor(withMemory, withVoice = false) {
  if (!withMemory && !withVoice) return HIM_SCHEMA;
  return {
    ...HIM_SCHEMA,
    properties: {
      ...HIM_SCHEMA.properties,
      ...(withVoice ? { voice_note: { type: 'string' } } : {}),
      ...(withMemory ? { recall: { type: 'string' } } : {}),
      ...(withMemory ? { keep: {
        type: 'array',
        items: { type: 'object', properties: { title: { type: 'string' }, content: { type: 'string' } }, required: ['content'] },
      } } : {}),
    },
  };
}

const str = { type: 'string' };
const int = { type: 'integer' };
const listOf = (properties, required) => ({ type: 'array', items: { type: 'object', properties, required } });
const WORLD_SEARCH_NOTE = `
You can search the web: the people, places and games in the scripts come from an existing story, and when you write them you can look up what that story itself shows and check against it. Where the scripts or what is settled say otherwise, they hold here.
`;

export const WORLD_SCHEMA = {
  type: 'object',
  properties: {
    around: listOf({ time: str, who: str, text: str, toHim: { type: 'boolean' }, importance: int }, ['time', 'who', 'text', 'toHim', 'importance']),
    offstage: listOf({ who: str, text: str, importance: int }, ['who', 'text', 'importance']),
    to_him: listOf({ time: str, from: str, text: str, waits: { type: 'boolean' }, importance: int }, ['time', 'from', 'text', 'waits', 'importance']),
    to_her: listOf({ time: str, from: str, subject: str, text: str }, ['from', 'subject', 'text']),
    later: listOf({ time: str, who: str, place: str, text: str, toHim: { type: 'boolean' } }, ['time', 'who', 'text', 'toHim']),
    settled: listOf({ who: str, topic: str, fact: str }, ['who', 'topic', 'fact']),
    link: { type: 'string', enum: ['same', 'cut', 'her', 'open'] },
  },
  required: ['around', 'offstage', 'to_him', 'to_her', 'later', 'settled', 'link'],
};

const writeIfChanged = (file, content, mode = 0o600) => {
  try {
    if (fs.readFileSync(file, 'utf8') === content) return;
  } catch {}
  fs.writeFileSync(file, content, { mode });
};

export const HIM_AGENT = 'matsuyama';
export const WORLD_AGENT = 'world';

// One custom agent per folder. excludeDefaultComponents drops Antigravity's own coding-agent prompt
// and its default tools: the body below is the whole system prompt, and `tools` is the whole tool list.
// `finish` is how --json-schema hands back the structured answer, so it has to stay.
function agentFile({ name, description, tools, body }) {
  const yaml = [
    '---',
    `name: ${name}`,
    `description: ${JSON.stringify(description)}`,
    'mainAgent: true',
    'subagent: false',
    'excludeDefaultComponents: true',
    `tools: ${JSON.stringify(tools)}`,
    'commandExecutionPolicy: off',
    '---',
  ];
  return `${yaml.join('\n')}\n${body.trim()}\n`;
}

// How his thoughts run in the inner voice. The notes say it against a finished statement per sentence (Fable's habit);
// Carbon goes the other way and strings everything into a few long sentences, so for it the same place says short pieces.
const THOUGHTS_HANG_TOGETHER = 'the sentences hang together the way thoughts do instead of each standing alone as a finished statement';
const THOUGHT_SHAPE = {
  carbon: 'it comes in short, loose pieces, the way you mutter to yourself, never a few long sentences strung together with connecting words nor one finished statement after another',
};
export function himNotesFor(model) {
  const shape = THOUGHT_SHAPE[modelFamily(model)];
  return shape ? HIM_NOTES.replace(THOUGHTS_HANG_TOGETHER, shape) : HIM_NOTES;
}

// The line a model belongs to, from its name: 'gemini-4-carbon-high' → 'carbon', 'cc:claude-fable-5-2:max' → 'fable'.
export function modelFamily(model = '') {
  const m = String(model).replace(/^cc:/, '').match(/^(?:gemini-[\d.]+|claude)-([a-z]+)/i);
  return m ? m[1].toLowerCase() : '';
}

// A few lines for one line of models only, kept next to the card as <card>.<line>.md (matsuyama.carbon.md):
// read after the card while his model is of that line, with the card's own indentation. None without the file.
export function cardSupplement(cardFile, model) {
  const family = modelFamily(model);
  if (!family) return '';
  try {
    return fs.readFileSync(`${cardFile.replace(/\.md$/i, '')}.${family}.md`, 'utf8').replace(/^(?:[ \t]*\r?\n)+/, '').trimEnd();
  } catch { return ''; }
}

// Lays out <dataDir>/agents/{him,world}: each folder holds only its own agent, so his never contains
// the world scripts. Also the shared settings (tools denied once more) and the two schemas.
export function prepareWorkspaces(config) {
  const root = path.join(config.dataDir, 'agents');
  const him = path.join(root, 'him'), world = path.join(root, 'world');
  for (const dir of [root, him, world, ...[him, world].map(d => path.join(d, '.agents', 'agents'))]) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });

  const card = fs.readFileSync(config.cardFile, 'utf8').trim();
  const extra = cardSupplement(config.cardFile, config.modelHim);
  const scripts = fs.readFileSync(config.worldFile, 'utf8').trim();
  // His memory is reached by the server (memory.mjs), not by MCP tools of his own.
  const withMemory = Boolean(config.ombreUrl && config.ombreToken);
  const withVoice = voiceReady(config);
  for (const dir of [him, world]) {
    const old = path.join(dir, 'AGENTS.md'); // earlier layout; would load as an extra rules file
    if (fs.existsSync(old)) fs.rmSync(old);
  }
  const himFile = agentFile({
    name: HIM_AGENT, description: '松山隆二', tools: ['finish', ...(config.webSearch ? ['search_web'] : [])],
    body: `${card}${extra ? `\n\n${extra}` : ''}\n${himNotesFor(config.modelHim)}${withMemory ? HIM_MEMORY_NOTE : ''}${withVoice ? HIM_VOICE_NOTE : ''}`,
  });
  writeIfChanged(path.join(him, '.agents', 'agents', `${HIM_AGENT}.md`), himFile);
  const worldFile = agentFile({
    name: WORLD_AGENT, description: 'The world around 松山隆二', tools: ['finish', ...(config.webSearch ? ['search_web'] : [])],
    body: `${scripts}\n${WORLD_NOTES}${config.webSearch ? WORLD_SEARCH_NOTE : ''}`,
  });
  writeIfChanged(path.join(world, '.agents', 'agents', `${WORLD_AGENT}.md`), worldFile);

  const mcpFile = path.join(him, '.agents', 'mcp_config.json'); // earlier layout: no MCP for him any more
  if (fs.existsSync(mcpFile)) fs.rmSync(mcpFile);

  const deny = ['command(*)', 'read_file(*)', 'write_file(*)', 'read_url(*)', 'execute_url(*)', 'download_url(*)'];
  const settings = { permissions: { deny, allow: [] } };
  const settingsFile = path.join(root, 'agy-settings.json');
  writeIfChanged(settingsFile, JSON.stringify(settings, null, 1));
  const himSchema = path.join(root, 'him-schema.json'), worldSchema = path.join(root, 'world-schema.json');
  writeIfChanged(himSchema, JSON.stringify(himSchemaFor(withMemory, withVoice)));
  writeIfChanged(worldSchema, JSON.stringify(WORLD_SCHEMA));
  // A running conversation keeps the agent text it started with, so a changed card or notes start a new one; so does
  // another model (an agy conversation cannot go on in Claude Code, nor one model's in another's).
  const digest = (...parts) => crypto.createHash('sha256').update(parts.join('\0')).digest('hex').slice(0, 16);
  return {
    him, world, settingsFile, himSchema, worldSchema, himAgent: HIM_AGENT, worldAgent: WORLD_AGENT,
    himPrompt: digest(himFile, JSON.stringify(himSchemaFor(withMemory, withVoice)), config.modelHim || ''), worldPrompt: digest(worldFile, JSON.stringify(WORLD_SCHEMA), config.modelWorld || ''),
    // The people the card and the scripts name: their settled facts never fade from the world's ledger (world-ledger.mjs).
    roster: `${card}\n${scripts}`,
  };
}

const statusLine = s => (s ? `${SIDE_JA[s.side] || s.side}・${[s.place, s.doing].filter(Boolean).join('・')}${s.until ? `（${s.until}まで${s.phone === 'away' ? '、スマホは見ない' : ''}）` : s.phone === 'away' ? '（スマホは見ない）' : ''}` : null);

function messageLine(m, now, tz) {
  const at = new Date(m.date);
  const when = dayKey(at, tz) === dayKey(now, tz) ? clock(at, tz) : stamp(at, tz);
  return `${when}「${m.text}」`;
}

// Lines she sends a few minutes apart reach him as one thing she said, not as a list to answer line by line (12/27).
const HER_RUN_GAP_MS = 5 * 60_000;
export function herLines(messages, now, tz) {
  const runs = [];
  for (const m of messages) {
    const run = runs.at(-1);
    if (run && new Date(m.date) - new Date(run.at(-1).date) <= HER_RUN_GAP_MS) run.push(m);
    else runs.push([m]);
  }
  return runs.map(run => {
    if (run.length === 1) return messageLine(run[0], now, tz);
    const first = messageLine({ date: run[0].date, text: '' }, now, tz).replace(/「」$/, '');
    const last = clock(new Date(run.at(-1).date), tz);
    const span = first.endsWith(last) ? first : `${first}〜${last}`;
    return `${span}「${run.map(m => m.text).join('　')}」`;
  });
}

// What came back when he tried to remember something (his `recall`), given to him in the same turn (rounds.mjs).
export function himRecallTurn({ query = '', memories = '' }) {
  return [`【思い出すこと】（「${String(query).trim()}」）`, String(memories).trim() || '思い出せることは出てこない。', '', '（このターンの続き。思い出すのはここまで）'].join('\n');
}

// The recent record at the top of the first turn of a new conversation of his. Oldest first.
export function recapBlock({ now = new Date(), tz, messages = [], statuses = [], world = [], photos = [], meetings = [] }) {
  const lines = ['【これまで】'];
  if (messages.length) {
    lines.push('', '◇ 彼女とのやりとり');
    let day = '';
    for (const m of messages) {
      const at = new Date(m.date), d = dayKey(at, tz);
      if (d !== day) { day = d; lines.push(stamp(at, tz).replace(/\s?\d{2}:\d{2}$/, '')); }
      lines.push(`${clock(at, tz)} ${m.role === 'user' ? '彼女' : m.audio ? 'あなた（ボイス）' : 'あなた'}「${m.text}」`);
    }
  }
  for (const m of meetings) lines.push('', m);
  if (statuses.length) lines.push('', '◇ あなたが書いた現在地', ...statuses.map(st => `${stamp(new Date(st.at), tz)} ${statusLine(st)}`));
  if (world.length) lines.push('', '◇ まわりであったこと', ...world.map(w => `${stamp(new Date(w.at), tz)} ${w.text.trim()}`));
  if (photos.length) lines.push('', '◇ あなたが残した文字写真', ...photos.map(ph => `${stamp(new Date(ph.at), tz)}${ph.place ? ` ${ph.place}` : ''}「${ph.text}」`));
  return lines.join('\n');
}

export function himTurn({ now = new Date(), tz, lastRoundAt, newMessages = [], happening, received = '', herMails = [], phoneNote = '', lastStatus, recap = '', memories = '', meeting = '', weather = '', weatherPlace = '', later = '' }) {
  const gap = gapLabel(lastRoundAt, now);
  const lines = [];
  if (recap) lines.push(recap.trim(), '');
  lines.push(`【いま】${stamp(now, tz)}${gap ? `（前回から${gap}）` : ''}`, '');
  if (weather) lines.push(`【天気】${weatherPlace ? `（${weatherPlace}）` : ''}${weather}`, '');
  if (phoneNote) lines.push(`【スマホ】${phoneNote}`, '');
  // The time he gave in `later` to come back to what he had left on his phone.
  if (later) lines.push(`【あとで】${later}に戻ると決めていた。`, '');
  if (meeting) lines.push(meeting.trim(), '');
  if (newMessages.length) lines.push('【彼女から】', ...herLines(newMessages, now, tz), '');
  else lines.push('【彼女から】新しいメッセージはない。', '');
  if (herMails.length) lines.push('【彼女からのメール】', ...herMails.map(m => `${messageLine({ date: m.date, text: '' }, now, tz).replace(/「」$/, '')} 件名「${m.subject || '（なし）'}」\n${m.text}`), '');
  if (happening) lines.push('【まわりで】', happening.trim(), '');
  if (received) lines.push('【届いたもの】', received.trim(), '');
  if (memories) lines.push('【思い出すこと】', memories.trim(), '');
  lines.push(`【前回のあなた】${statusLine(lastStatus) || 'まだ書いていない。'}`);
  return lines.join('\n');
}

// What anyone there could see of him on his phone (messages, a voice message, mail to her): never what is on it.
const PHONE_USE_JA = { type: 'スマホで何か打っていた', voice: 'スマホに向かって何か話していた', mail: 'スマホで長めに何か打っていた' };

const LINK_JA = { open: 'ふつうに使える。', cut: 'どこにも繋がらない（向こうへ渡ってから、最初のゲームを抜けるまで）。', her: '彼女にだけ繋がる。ほかの誰にも、誰からも届かない。' };

// One line of the world's record, as the world reads it back.
export function worldRecordLine(w, tz) {
  const when = stamp(new Date(w.at), tz);
  if (w.kind === 'said') return `${when} 彼→${w.to}（声に出して）「${w.text}」`;
  if (w.kind === 'her') return `${when} 彼女（その場で。彼女が書いたとおり）：${w.text}`;
  if (w.kind === 'sent') return `${when} 彼→${w.to}（スマホから）「${w.text}」`;
  if (w.kind === 'to_him') return `${when} ${w.from}→彼（スマホに）「${w.text}」`;
  if (w.kind === 'offstage') return `${when} （彼の知らないところで）${w.who ? `${w.who}：` : ''}${w.text}`;
  return `${when} ${w.text}${w.toHim ? '（彼に）' : ''}`;
}

export const mailLine = (m, tz) => `${stamp(new Date(m.date), tz)} ${m.from === 'her' ? '彼女' : m.from}→${m.to === 'her' ? '彼女' : m.to} 件名「${m.subject || '（なし）'}」\n${m.text}`;
const laterLine = (l, tz) => `${stamp(new Date(l.at), tz)} ${l.who}${l.place ? `（${l.place}）` : ''}：${l.text}${l.toHim ? '（彼に）' : ''}`;

export function worldTurn({ now = new Date(), tz, lastWorldAt, lastStatus, earlierStatuses = [], said = [], sent = [], phoneUse = [], unanswered = [], mails = [], dueLater = [], aheadLater = [], ledger = [], link = 'open', recentWorld = [], echo = '', remembered = null, meeting = '', dice = null, weather = '', weatherPlace = '' }) {
  const lines = [`【いま】${stamp(now, tz)}${lastWorldAt ? `（前回のあなたのターン：${stamp(new Date(lastWorldAt), tz)}）` : ''}`];
  if (weather) lines.push(`【今日の${weatherPlace || ''}の天気】（実際の天気、1時間ごと。その時刻のことはその時刻の空の下で起きる）${weather}`);
  lines.push('', `【彼がいま書いている現在地】${statusLine(lastStatus) || 'まだない。'}`);
  if (earlierStatuses.length) lines.push('', '【それ以前の彼】', ...earlierStatuses.map(s => `${stamp(new Date(s.at), tz)} ${statusLine(s)}`));
  if (meeting) lines.push('', meeting);
  if (said.length) lines.push('', '【前回から彼が声に出したこと】', ...said.map(w => worldRecordLine(w, tz)));
  if (sent.length) lines.push('', '【前回から彼がスマホから送ったもの】', ...sent.map(w => worldRecordLine(w, tz)));
  if (phoneUse.length) lines.push('', '【前回から彼がスマホを使っていたとき】（画面の中身や相手は誰にも見えない）', ...phoneUse.map(p => `${stamp(new Date(p.at), tz)} ${PHONE_USE_JA[p.what] || PHONE_USE_JA.type}`));
  if (unanswered.length) lines.push('', '【彼が黙ったままのこと】（話しかけられて、声に出しては何も答えていない）', ...unanswered.map(w => worldRecordLine(w, tz)));
  if (mails.length) lines.push('', '【彼女とここの人たちのメール】（新しいものほど下）', ...mails.map(m => mailLine(m, tz)));
  if (dueLater.length) lines.push('', '【前に決めておいた、いまの時刻のこと】', ...dueLater.map(l => laterLine(l, tz)));
  if (aheadLater.length) lines.push('', '【決めてあって、まだ来ていないこと】', ...aheadLater.map(l => laterLine(l, tz)));
  if (ledger.length) lines.push('', '【この世界で決まったこと】', ...ledger.map(x => `${x.who}／${x.topic}：${x.fact}`));
  if (remembered?.people?.length) lines.push('', '【それぞれが前から覚えていること】（あなたが前に書いたことより前。古い順。各人は自分がその場にいたことだけを知っている。昔の話を持ち出すのはたまに、話に合うときだけ）', ...remembered.people.flatMap(p => [`■${p.person}`, ...p.lines]));
  if (remembered?.topics?.length) lines.push('', '【いまの話で思い出される、前にあったこと】', ...remembered.topics);
  if (dice) lines.push('', dice.length ? '【さいころ】（この間に偶然起きたこと。一つずつ、一つの出来事として）' : '【さいころ】この間に偶然起きたことはない。', ...dice.map((r, i) => `${i + 1}. ${diceLine(r)}`));
  lines.push('', `【彼のスマホ】${LINK_JA[link] || LINK_JA.open}`);
  if (recentWorld.length) lines.push('', '【あなたが前に書いたこと】', ...recentWorld.map(w => worldRecordLine(w, tz)));
  if (echo) lines.push('', echo);
  return lines.join('\n');
}
