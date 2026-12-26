// Small JSON documents on disk, one file each, written atomically (temp file + rename).
// The server keeps them in memory and is the only writer.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const DEFAULTS = {
  messages: [], // {id, role:'user'|'assistant', text, date}
  presence: [], // {side, place, doing, at, until}
  wordPhotos: [], // {id, side, place, text, at}
  voices: [], // his inner voice, one a turn: {id, at, kind, side, place, text, messageIds, hidden?}; the last 2000
  worldLog: [], // {id, at, kind:'around'|'offstage'|'said'|'sent'|'to_him', who?, to?, from?, text, toHim?, importance?, deliveredAt}; the last 1000
  worldArchive: [], // older world lines, moved out of worldLog, still remembered (world-memory.mjs)
  worldVectors: { model: '', dims: 0, floor: null, vectors: {} }, // id → int8 vector in base64 (world-memory.mjs)
  mails: [], // {id, from:'her'|'him'|name, to:'her'|'him'|name, subject, text, date, sentAt, readAt, replyTo}
  scheduled: [], // what the world set for later: {id, at, who, place, text, toHim, status:'pending'|'woke'|'done'}
  ledger: [], // what the world settled: {at, who, topic, fact}
  meetings: [], // 「相见」: invitations and meetings, with what was said and done (meetings.mjs)
  state: {
    himConversation: null,
    worldConversation: null,
    himContext: 0, // input tokens of his last turn: how long his conversation has grown
    worldContext: 0,
    himFailures: 0, // failed turns in a row on the current conversation
    worldFailures: 0,
    himSessions: 0, // conversations started for him so far
    himRenewedAt: null,
    timeZone: null, seenUserUntil: null, // date of the last message of hers he has been given
    nextWakeAt: null,
    lastRoundAt: null,
    lastError: null,
    link: 'open', // what his phone reaches: 'open', 'cut' (across, before his first game is through), 'her' (only her)
    worldAt: null, // the world's last turn
    seenMailUntil: null, // date of the last mail of hers to him he has been given
    talkChain: 0, // quick rounds in a row while he is talking with someone there
  },
  pushSubscriptions: [],
};

export function createStore(dataDir) {
  fs.mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  const cache = {};
  const file = name => path.join(dataDir, name + '.json');
  const read = name => {
    if (name in cache) return cache[name];
    let value = structuredClone(DEFAULTS[name]);
    try {
      const parsed = JSON.parse(fs.readFileSync(file(name), 'utf8'));
      value = Array.isArray(value) ? (Array.isArray(parsed) ? parsed : value) : { ...value, ...parsed };
    } catch (error) {
      if (error.code !== 'ENOENT') throw new Error(`data/${name}.json could not be read: ${error.message}`);
    }
    return (cache[name] = value);
  };
  const write = (name, value) => {
    const target = file(name);
    const temp = `${target}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
    fs.writeFileSync(temp, JSON.stringify(value, null, 1), { mode: 0o600 });
    fs.renameSync(temp, target);
    cache[name] = value;
    return value;
  };
  return {
    dataDir,
    get: read,
    set: write,
    update(name, fn) {
      return write(name, fn(structuredClone(read(name))));
    },
  };
}

export const newId = () => crypto.randomUUID();
