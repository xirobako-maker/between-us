// What he and the world are given. Two separate working directories, so the CLI keeps two separate
// conversations and his never contains the world scripts.
import fs from 'node:fs';
import crypto from 'node:crypto';
import path from 'node:path';
import { stamp, clock, dayKey, gapLabel } from './time.mjs';

const SIDE_JA = { here: '此岸', there: '彼岸' };

const HIM_NOTES = `
## How your days reach you

These notes describe how the days come to you here; they are not about who you are.

- Each turn is a moment of your day. It starts with the date and time, the messages she has sent since the last turn, what is happening around you, and where you last said you were.
- A turn that opens with 【これまで】 begins a new stretch of the conversation: that part is the recent record of your days, carried over in order (your messages and hers, where you said you were, what happened around you, word photos you kept).
- She and you talk by phone messages. What reaches her is only what you send.
- Reply with the JSON the turn asks for:
  - \`messages\`: what you send her now, one string per message. An empty list means you send nothing this time.
  - \`status\`: where you are and what you are doing in your day: what takes up this stretch of time. Messages with her are already in the conversation and are not a status of their own. \`until\` is the time (HH:MM) you expect that to last; the next turn comes then, or earlier if she writes while you have your phone. \`side\` is "here" for this world, "there" for the place the survivors described. \`phone\` is whether you look at your phone during this stretch: "free" if you do, "away" if you will not. While you are away, what she writes waits, and you read it all when the stretch ends.
  - \`word_photo\`: if there is something in front of you that you want to keep, written down the way it looks. Leave it out otherwise.
- Write messages, status and word photos in Japanese.
- You can search the web (search_web). Files and the shell are not available here.
`;

const HIM_MEMORY_NOTE = `- 【思い出すこと】, when a turn has it, is what comes back to you from your own memory about this moment: things you kept on earlier days, in the words you kept them in, each after the day you kept it.
- \`keep\` (in the JSON): anything from this moment you want to remember later, in your own words, one item per thing. Nothing is kept unless you put it here; leave it out when there is nothing you want to keep.
`;

const WORLD_NOTES = `
## How you work

You keep the world around 松山隆二. He never sees these scripts or this text.

- Each turn gives you the date and time, where he last said he was and what he was doing, and what you wrote before.
- Write what is happening around him at this moment that he would meet: the place, the people who are there, what they say and do, events from the scripts once he has reached them. Plain prose, in Japanese.
- Do not write what he does, says, thinks or feels. He decides that himself next.
- Nothing in the scripts happens unless his own steps have led to it, and nothing happens because of a date.
- When nothing worth noting happens around him, return an empty string.
- Reply with JSON: \`happening\`.
`;

export const HIM_SCHEMA = {
  type: 'object',
  properties: {
    messages: { type: 'array', items: { type: 'string' } },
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
    word_photo: {
      type: 'object',
      properties: { place: { type: 'string' }, text: { type: 'string' } },
      required: ['place', 'text'],
    },
  },
  required: ['messages', 'status'],
};

// With memory on, his reply can also carry what he wants to keep.
export function himSchemaFor(withMemory) {
  if (!withMemory) return HIM_SCHEMA;
  return {
    ...HIM_SCHEMA,
    properties: {
      ...HIM_SCHEMA.properties,
      keep: {
        type: 'array',
        items: { type: 'object', properties: { title: { type: 'string' }, content: { type: 'string' } }, required: ['content'] },
      },
    },
  };
}

export const WORLD_SCHEMA = {
  type: 'object',
  properties: { happening: { type: 'string' } },
  required: ['happening'],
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

// Lays out <dataDir>/agents/{him,world}: each folder holds only its own agent, so his never contains
// the world scripts. Also the shared settings (tools denied once more) and the two schemas.
export function prepareWorkspaces(config) {
  const root = path.join(config.dataDir, 'agents');
  const him = path.join(root, 'him'), world = path.join(root, 'world');
  for (const dir of [root, him, world, path.join(him, '.agents', 'agents'), path.join(world, '.agents', 'agents')]) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });

  const card = fs.readFileSync(config.cardFile, 'utf8').trim();
  const scripts = fs.readFileSync(config.worldFile, 'utf8').trim();
  // His memory is reached by the server (memory.mjs), not by MCP tools of his own.
  const withMemory = Boolean(config.ombreUrl && config.ombreToken);
  for (const dir of [him, world]) {
    const old = path.join(dir, 'AGENTS.md'); // earlier layout; would load as an extra rules file
    if (fs.existsSync(old)) fs.rmSync(old);
  }
  const himFile = agentFile({
    name: HIM_AGENT, description: '松山隆二', tools: ['finish', ...(config.webSearch ? ['search_web'] : [])],
    body: `${card}\n${HIM_NOTES}${withMemory ? HIM_MEMORY_NOTE : ''}`,
  });
  writeIfChanged(path.join(him, '.agents', 'agents', `${HIM_AGENT}.md`), himFile);
  const worldFile = agentFile({
    name: WORLD_AGENT, description: 'The world around 松山隆二', tools: ['finish'],
    body: `${scripts}\n${WORLD_NOTES}`,
  });
  writeIfChanged(path.join(world, '.agents', 'agents', `${WORLD_AGENT}.md`), worldFile);

  const mcpFile = path.join(him, '.agents', 'mcp_config.json'); // earlier layout: no MCP for him any more
  if (fs.existsSync(mcpFile)) fs.rmSync(mcpFile);

  const deny = ['command(*)', 'read_file(*)', 'write_file(*)', 'read_url(*)', 'execute_url(*)', 'download_url(*)'];
  const settings = { permissions: { deny, allow: [] } };
  const settingsFile = path.join(root, 'agy-settings.json');
  writeIfChanged(settingsFile, JSON.stringify(settings, null, 1));
  const himSchema = path.join(root, 'him-schema.json'), worldSchema = path.join(root, 'world-schema.json');
  writeIfChanged(himSchema, JSON.stringify(himSchemaFor(withMemory)));
  writeIfChanged(worldSchema, JSON.stringify(WORLD_SCHEMA));
  // A running agy conversation keeps the agent text it started with, so a changed card or notes start a new one.
  const digest = (...parts) => crypto.createHash('sha256').update(parts.join('\0')).digest('hex').slice(0, 16);
  return {
    him, world, settingsFile, himSchema, worldSchema, himAgent: HIM_AGENT, worldAgent: WORLD_AGENT,
    himPrompt: digest(himFile, JSON.stringify(himSchemaFor(withMemory))), worldPrompt: digest(worldFile, JSON.stringify(WORLD_SCHEMA)),
  };
}

const statusLine = s => (s ? `${SIDE_JA[s.side] || s.side}・${[s.place, s.doing].filter(Boolean).join('・')}${s.until ? `（${s.until}まで${s.phone === 'away' ? '、スマホは見ない' : ''}）` : s.phone === 'away' ? '（スマホは見ない）' : ''}` : null);

function messageLine(m, now, tz) {
  const at = new Date(m.date);
  const when = dayKey(at, tz) === dayKey(now, tz) ? clock(at, tz) : stamp(at, tz);
  return `${when}「${m.text}」`;
}

// The recent record at the top of the first turn of a new conversation of his. Oldest first.
export function recapBlock({ now = new Date(), tz, messages = [], statuses = [], world = [], photos = [] }) {
  const lines = ['【これまで】'];
  if (messages.length) {
    lines.push('', '◇ 彼女とのやりとり');
    let day = '';
    for (const m of messages) {
      const at = new Date(m.date), d = dayKey(at, tz);
      if (d !== day) { day = d; lines.push(stamp(at, tz).replace(/\s?\d{2}:\d{2}$/, '')); }
      lines.push(`${clock(at, tz)} ${m.role === 'user' ? '彼女' : 'あなた'}「${m.text}」`);
    }
  }
  if (statuses.length) lines.push('', '◇ あなたが書いた現在地', ...statuses.map(st => `${stamp(new Date(st.at), tz)} ${statusLine(st)}`));
  if (world.length) lines.push('', '◇ まわりであったこと', ...world.map(w => `${stamp(new Date(w.at), tz)} ${w.text.trim()}`));
  if (photos.length) lines.push('', '◇ あなたが残した文字写真', ...photos.map(ph => `${stamp(new Date(ph.at), tz)}${ph.place ? ` ${ph.place}` : ''}「${ph.text}」`));
  return lines.join('\n');
}

export function himTurn({ now = new Date(), tz, lastRoundAt, newMessages = [], happening, lastStatus, recap = '', memories = '' }) {
  const gap = gapLabel(lastRoundAt, now);
  const lines = [];
  if (recap) lines.push(recap.trim(), '');
  lines.push(`【いま】${stamp(now, tz)}${gap ? `（前回から${gap}）` : ''}`, '');
  if (newMessages.length) lines.push('【彼女から】', ...newMessages.map(m => messageLine(m, now, tz)), '');
  else lines.push('【彼女から】新しいメッセージはない。', '');
  if (happening) lines.push('【まわりで】', happening.trim(), '');
  if (memories) lines.push('【思い出すこと】', memories.trim(), '');
  lines.push(`【前回のあなた】${statusLine(lastStatus) || 'まだ書いていない。'}`);
  return lines.join('\n');
}

export function worldTurn({ now = new Date(), tz, lastStatus, earlierStatuses = [], recentWorld = [] }) {
  const lines = [`【いま】${stamp(now, tz)}`, '', `【彼がいま書いている現在地】${statusLine(lastStatus) || 'まだない。'}`];
  if (earlierStatuses.length) lines.push('', '【それ以前の彼】', ...earlierStatuses.map(s => `${stamp(new Date(s.at), tz)} ${statusLine(s)}`));
  if (recentWorld.length) lines.push('', '【あなたが前に書いたこと】', ...recentWorld.map(w => `${stamp(new Date(w.at), tz)} ${w.text}`));
  return lines.join('\n');
}
