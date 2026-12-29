// What the people around him carry from before the world's recent record, and what the talk right now brings back.
// The world turn shows only the last few dozen lines of the record; without this, someone met yesterday is a stranger
// again today. Ported from atsumu-heartbeat (lib/world-memory.ts, lib/world-vectors.ts, lib/embedding.ts), slimmed:
//
// - For each person in the turn (who he spoke to or messaged, who was around lately, who is set to come, who mailed her):
//   what he said to them in the last two days, the last few things they were there for, what stayed with them
//   (Ombre Brain's decay: importance × e^(−0.05×days), fresher and more stirring weigh more), and what the talk now
//   brings back (rare words in common, or close in meaning by Gemini embeddings). Each knows only what they were there for.
// - Things the talk now brings back that belong to no one present (a place, an account, an invitation).
// - Close in meaning counts only when it stands out: well above that person's own average (z ≥ 2.5) and above the 99th
//   percentile of any two entries (the floor, measured once there are 200 vectors).
// - Vectors: gemini-embedding-2, 768 dimensions, stored normalised as int8 in base64. Without a key, or when Gemini
//   cannot be reached, recall falls back to words alone and nothing else changes.
import crypto from 'node:crypto';

export const EMBED_DIMENSIONS = 768;
export const EMBED_BATCH = 50;
export const DEFAULT_EMBED_MODEL = 'gemini-embedding-2';
const API = 'https://generativelanguage.googleapis.com/v1beta/models';

const MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR;
/** What he said to someone in the last two days, at most this many. */
export const SAID_TO_THEM = 20;
/** The last few things someone was there for. */
export const LAST_WITH_THEM = 4;
/** What stayed with someone: this many each. */
export const STAYED_WITH_THEM = 3;
/** What the talk now brings back: this many each, and this many that belong to no one present. */
export const BROUGHT_BACK = 2;
export const TOPIC_BACK = 3;
/** Important enough to stay with someone (greetings, small talk, meals are 1–3). */
export const STAYS_FROM = 4;
/** Important enough to be brought back by the talk, and to get a vector. */
export const REMINDED_FROM = 3;
export const DECAY_LAMBDA = 0.05;
export const SINK_SCORE = 0.3;
/** Words in common count from this score (ln(1 + entries / entries with the word), summed over the words). */
export const MATCH_FROM = 8;
export const VECTOR_Z = 2.5;
const FLOOR_FROM = 200;
const MAX_PEOPLE = 6;
export const HIM = /^(松山|松山隆二|隆二|リュウジ|松山先生|彼)$/u;
// Not one person: someone alone, a crowd, a group (学生たち, 研究室の連中, みんな).
const NOBODY = /^(一人|ひとり|誰も|みんな|全員|[—-])$|(たち|達|連中|一同)$/u;
// Default importance by kind when the world gave none (older entries).
const IMPORTANCE_OF = { around: 3, offstage: 3, to_him: 4, said: 3, sent: 4, mail: 5 };

// ---------------------------------------------------------------- vectors

/** Gemini embeddings: batchEmbedContents with the key in a header; gemini-embedding-2 takes the task in the text. */
export function geminiEmbedder({ apiKey, model = DEFAULT_EMBED_MODEL, fetchImpl = fetch }) {
  const embed = async (texts, role = 'document', timeoutMs = 30_000) => {
    if (!texts.length) return [];
    const response = await fetchImpl(`${API}/${encodeURIComponent(model)}:batchEmbedContents`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
      body: JSON.stringify({
        requests: texts.map(text => ({
          model: `models/${model}`,
          content: { parts: [{ text: role === 'query' ? `task: search result | query: ${text}` : `title: none | text: ${text}` }] },
          output_dimensionality: EMBED_DIMENSIONS,
        })),
      }),
      signal: AbortSignal.timeout(timeoutMs),
    });
    const body = await response.json().catch(() => null);
    if (!response.ok) throw new Error(`Gemini embeddings answered ${response.status}${body?.error?.status ? ` ${body.error.status}` : ''}`);
    const vectors = (Array.isArray(body?.embeddings) ? body.embeddings : []).map(e => (Array.isArray(e?.values) && e.values.length && e.values.every(v => typeof v === 'number') ? e.values : null));
    if (vectors.length !== texts.length || vectors.some(v => !v)) throw new Error('Gemini embeddings came back in the wrong shape');
    return vectors;
  };
  embed.model = model;
  return embed;
}

export function packVector(vector) {
  const norm = Math.sqrt(vector.reduce((sum, v) => sum + v * v, 0)) || 1;
  const bytes = new Int8Array(vector.length);
  for (let i = 0; i < vector.length; i++) bytes[i] = Math.max(-127, Math.min(127, Math.round((vector[i] / norm) * 127)));
  return Buffer.from(bytes.buffer).toString('base64');
}

export function unpackVector(packed) {
  const buffer = Buffer.from(packed, 'base64');
  return new Int8Array(buffer.buffer, buffer.byteOffset, buffer.byteLength);
}

export function cosine(a, b) {
  if (!a || !b || a.length !== b.length || !a.length) return 0;
  let dot = 0, aa = 0, bb = 0;
  for (let i = 0; i < a.length; i++) { dot += a[i] * b[i]; aa += a[i] * a[i]; bb += b[i] * b[i]; }
  return aa && bb ? dot / Math.sqrt(aa * bb) : 0;
}

export function percentile(values, p) {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.floor((p / 100) * (sorted.length - 1))))];
}

// ---------------------------------------------------------------- the record as memories

/** An id for a record line written before lines had one: the same line always gets the same id. */
export const entryId = w => w.id || 'w' + crypto.createHash('sha1').update([w.at, w.kind, w.who, w.from, w.to, w.text].map(x => x ?? '').join('\0')).digest('hex').slice(0, 16);

/** The people a name field holds: 「佐伯、岡本」, 「佐伯と岡本」; not him, not a crowd. */
export function names(text) {
  return String(text || '')
    .replace(/[（(][^）)]*[）)]/gu, '')
    .split(/[、,，・/／&＆]|と(?=\S)/u)
    .map(n => n.replace(/[\s　]/gu, ''))
    .filter(n => n && !HIM.test(n) && !NOBODY.test(n));
}

/** Two ways of naming one person: 佐伯 and 佐伯俊介, 院生 佐伯 and 佐伯. */
export function samePerson(a, b) {
  const x = String(a || '').replace(/[\s　]/gu, ''), y = String(b || '').replace(/[\s　]/gu, '');
  if (!x || !y) return false;
  if (x === y) return true;
  const [short, long] = x.length <= y.length ? [x, y] : [y, x];
  return short.length >= 2 && long.includes(short);
}

/** One memory: a record line or a mail between her and someone here. `show()` is how the world turn shows it. */
export function memoriesFrom({ worldLog = [], archive = [], mails = [], recordLine, mailLine }) {
  const fromLog = [...archive, ...worldLog].filter(w => w && w.text).map(w => {
    const who = w.kind === 'to_him' ? w.from : w.kind === 'said' || w.kind === 'sent' ? w.to : w.who;
    return {
      id: entryId(w), at: Date.parse(w.at), kind: w.kind, people: names(who), his: w.kind === 'said' || w.kind === 'sent',
      importance: clampImportance(w.importance) ?? IMPORTANCE_OF[w.kind] ?? 3, text: String(w.text).trim(), show: () => recordLine(w),
    };
  });
  const fromMail = mails.filter(m => m && m.text && ((m.from === 'her' && m.to !== 'him') || (m.to === 'her' && m.from !== 'him' && m.sentAt))).map(m => ({
    id: m.id, at: Date.parse(m.sentAt || m.date), kind: 'mail', people: names(m.from === 'her' ? m.to : m.from), his: false,
    importance: IMPORTANCE_OF.mail, text: `${m.subject || ''}\n${m.text}`.trim(), show: () => mailLine({ ...m, text: m.text.length > 400 ? m.text.slice(0, 400) + '…' : m.text }),
  }));
  return [...fromLog, ...fromMail].filter(m => Number.isFinite(m.at)).sort((a, b) => a.at - b.at);
}

export function clampImportance(value) {
  const n = Math.round(Number(value));
  return Number.isFinite(n) && n >= 1 ? Math.min(10, n) : null;
}

/** Ombre Brain's calculate_score (recalled once): the more it mattered and the newer it is, the higher. */
export function memoryScore(m, now) {
  const hours = Math.max(0, (now - m.at) / HOUR), days = hours / 24;
  const arousal = m.importance >= 7 ? 0.6 : 0.3;
  const time = 1 + Math.exp(-hours / 36), emotion = 1 + 0.8 * arousal;
  const weight = days <= 3 ? 0.7 * time + 0.3 * emotion : 0.7 * emotion + 0.3 * time;
  return m.importance * Math.exp(-DECAY_LAMBDA * days) * weight;
}

// Words: Japanese has no spaces, so runs of kanji, katakana, letters or digits (two or more) count as one word each.
const WORD = /[\p{Script=Han}\p{Script=Katakana}ー々A-Za-z0-9０-９Ａ-Ｚａ-ｚ]{2,}/gu;
export const contentWords = text => [...new Set(String(text || '').match(WORD) ?? [])];

/** The people in this turn: whom he spoke to or messaged, who is set to come, who was around lately, who mailed her. */
export function peopleInTurn({ said = [], sent = [], dueLater = [], record = [], mails = [] }) {
  const picked = [];
  const add = name => { if (picked.length < MAX_PEOPLE && !picked.some(p => samePerson(p, name))) picked.push(name); };
  for (const w of [...said, ...sent]) names(w.to).forEach(add);
  for (const l of dueLater) names(l.who).forEach(add);
  for (const w of [...record].reverse().slice(0, 12)) names(w.kind === 'to_him' ? w.from : w.who).forEach(add);
  for (const m of [...mails].reverse().slice(0, 3)) names(m.from === 'her' ? m.to : m.from).forEach(add);
  return picked;
}

/** The talk now: the last few lines of the record, where he is and what he is doing, what he just said or sent, what is due, her latest mail. */
export function memoryQuery({ record = [], status, said = [], sent = [], dueLater = [], mails = [] }) {
  return [
    ...record.slice(-3).map(w => w.text),
    status ? [status.place, status.doing].filter(Boolean).join('　') : '',
    ...said.map(w => w.text), ...sent.map(w => w.text), ...dueLater.map(l => l.text),
    mails.at(-1) ? `${mails.at(-1).subject || ''} ${mails.at(-1).text}` : '',
  ].filter(Boolean).join('\n').slice(0, 2000);
}

/** Entries of the pool close in meaning, standing out from `reference` (a person's own past, or everything when that is
 *  too little to tell): z standard deviations above its mean, and above the floor once there is one. */
function closeInMeaning(pool, recall, reference) {
  const near = new Map();
  if (!recall) return near;
  const similarity = new Map();
  const of = m => {
    if (!similarity.has(m)) { const v = recall.vectorOf(m.id); similarity.set(m, v ? cosine(recall.query, v) : null); }
    return similarity.get(m);
  };
  const scored = reference.map(of).filter(x => x !== null);
  if (scored.length < 10) return near;
  const mean = scored.reduce((a, x) => a + x, 0) / scored.length;
  const spread = Math.sqrt(scored.reduce((a, x) => a + (x - mean) ** 2, 0) / scored.length) || 1e-9;
  for (const m of pool) {
    const s = of(m);
    if (s === null) continue;
    const z = (s - mean) / spread;
    if (z >= VECTOR_Z && (recall.floor == null || s >= recall.floor)) near.set(m, z / VECTOR_Z);
  }
  return near;
}

/** Rare words in common with the talk, as a score per entry: ln(1 + all older entries / entries with the word), summed. */
function wordLikeness(corpus, query) {
  const asked = new Set(contentWords(query));
  const wordsOf = new Map();
  const words = m => { if (!wordsOf.has(m)) wordsOf.set(m, contentWords(m.text)); return wordsOf.get(m); };
  const seenIn = new Map();
  if (asked.size) for (const m of corpus) for (const w of words(m)) if (asked.has(w)) seenIn.set(w, (seenIn.get(w) || 0) + 1);
  return m => {
    if (!seenIn.size) return 0;
    let sum = 0;
    for (const w of words(m)) if (seenIn.has(w)) sum += Math.log(1 + corpus.length / seenIn.get(w));
    return sum >= MATCH_FROM ? sum / MATCH_FROM : 0;
  };
}

const rankBack = (m, relevance, now) => relevance * m.importance * (0.5 + 0.5 * Math.exp(-DECAY_LAMBDA * ((now - m.at) / DAY)));

/** A big thing from more than a week ago comes back now and then: about one day in three, the same one all that day. */
function longAgoToday(now) {
  const mixed = Math.imul(Math.floor(now / DAY) ^ 0x9e3779b9, 2654435761) >>> 0;
  return mixed % 3 === 0 ? mixed : null;
}

/**
 * older: memories not shown in this turn's record, oldest first. people: from peopleInTurn. query: from memoryQuery.
 * recall: { query: Int8Array, vectorOf(id), floor } or null (words only). Returns { people: [{ person, lines }], topics: [lines] }.
 */
export function remember({ older, people, now, query = '', recall = null }) {
  const used = new Set();
  const words = wordLikeness(older, query);
  const theirs = people.map(person => ({ person, entries: older.filter(m => m.people.some(p => samePerson(p, person))) }));
  const chosen = theirs.map(({ person, entries }) => {
    const picked = new Set();
    for (const m of entries.filter(x => x.his && x.at >= now - 2 * DAY).slice(-SAID_TO_THEM)) picked.add(m);
    for (const m of entries.slice(-LAST_WITH_THEM)) picked.add(m);
    entries.filter(m => !picked.has(m) && m.importance >= STAYS_FROM)
      .map(m => ({ m, score: memoryScore(m, now) })).filter(x => x.score >= SINK_SCORE)
      .sort((a, b) => b.score - a.score || b.m.at - a.m.at).slice(0, STAYED_WITH_THEM)
      .forEach(x => picked.add(x.m));
    const reminders = entries.filter(m => !picked.has(m) && m.importance >= REMINDED_FROM);
    const near = closeInMeaning(reminders, recall, entries.length >= 10 ? entries : older);
    reminders.map(m => ({ m, relevance: words(m) + (near.get(m) || 0) })).filter(x => x.relevance > 0)
      .sort((a, b) => rankBack(b.m, b.relevance, now) - rankBack(a.m, a.relevance, now) || b.m.at - a.m.at)
      .slice(0, BROUGHT_BACK).forEach(x => picked.add(x.m));
    return { person, entries, picked };
  });
  const longAgo = longAgoToday(now);
  if (longAgo !== null) {
    const candidates = chosen.flatMap(c => c.entries.filter(m => !c.picked.has(m) && m.at <= now - 7 * DAY && m.importance >= 8).map(m => ({ c, m })));
    if (candidates.length) { const one = candidates[longAgo % candidates.length]; one.c.picked.add(one.m); }
  }
  for (const c of chosen) for (const m of c.picked) used.add(m);
  // What the talk brings back that belongs to no one here: places, an account, an invitation.
  const rest = older.filter(m => !used.has(m) && m.importance >= STAYS_FROM);
  const near = closeInMeaning(rest, recall, older);
  const topics = rest.map(m => ({ m, relevance: words(m) + (near.get(m) || 0) })).filter(x => x.relevance > 0)
    .sort((a, b) => rankBack(b.m, b.relevance, now) - rankBack(a.m, a.relevance, now)).slice(0, TOPIC_BACK)
    .map(x => x.m).sort((a, b) => a.at - b.at);
  return {
    people: chosen.map(c => ({ person: c.person, lines: [...c.picked].sort((a, b) => a.at - b.at).map(m => m.show()) })).filter(c => c.lines.length),
    topics: topics.map(m => m.show()),
  };
}

// ---------------------------------------------------------------- the store side

/**
 * store: worldLog, worldArchive, mails, worldVectors. embed: geminiEmbedder(...) or null.
 * lines: { recordLine(w), mailLine(m) } as the world turn writes them.
 */
export function createWorldMemory({ store, embed = null, log = console }) {
  let running = null, soon = null;
  const askedCache = new Map();
  const corpus = lines => memoriesFrom({ worldLog: store.get('worldLog'), archive: store.get('worldArchive'), mails: store.get('mails'), ...lines });
  const fresh = vectors => (vectors.model === embed?.model ? vectors : { model: embed?.model || '', dims: 0, floor: null, vectors: {} });

  async function calibrate(vectors, memories, random = Math.random) {
    const ids = memories.map(m => m.id).filter(id => vectors.vectors[id]);
    if (ids.length < FLOOR_FROM) return null;
    const byId = new Map(memories.map(m => [m.id, m]));
    const pick = n => Array.from({ length: n }, () => ids[Math.floor(random() * ids.length)]);
    const askers = [...new Set(pick(30))];
    const asked = await embed(askers.map(id => byId.get(id).text), 'query');
    const similarities = [];
    asked.forEach((v, i) => { const q = unpackVector(packVector(v)); for (const id of pick(150)) if (id !== askers[i]) similarities.push(cosine(q, unpackVector(vectors.vectors[id]))); });
    return Math.round(percentile(similarities, 99) * 1000) / 1000;
  }

  /** Vectors for what has none yet (new lines, or everything after a model change). One run at a time. */
  function embedPending(lines) {
    if (!embed) return Promise.resolve(null);
    if (running) return running;
    running = (async () => {
      const memories = corpus(lines);
      const vectors = fresh(store.get('worldVectors'));
      const pending = memories.filter(m => m.importance >= REMINDED_FROM && m.text && !vectors.vectors[m.id]).slice(-3000);
      let embedded = 0;
      try {
        for (let i = 0; i < pending.length; i += EMBED_BATCH) {
          const batch = pending.slice(i, i + EMBED_BATCH);
          const got = await embed(batch.map(m => m.text), 'document');
          batch.forEach((m, j) => { vectors.vectors[m.id] = packVector(got[j]); vectors.dims = got[j].length; });
          embedded += batch.length;
        }
        if (vectors.floor == null) vectors.floor = await calibrate(vectors, memories);
      } catch (error) {
        log.warn?.(`[world memory] embedding stopped after ${embedded}: ${error.message}`);
      }
      if (embedded || vectors.floor != null) store.update('worldVectors', latest => (latest.model === vectors.model ? { ...vectors, vectors: { ...latest.vectors, ...vectors.vectors }, floor: vectors.floor ?? latest.floor } : vectors));
      if (embedded) log.info?.(`[world memory] ${embedded} new vector(s), ${Object.keys(store.get('worldVectors').vectors).length} in all${vectors.floor != null ? `, floor ${vectors.floor}` : ''}`);
      return { embedded, pending: pending.length - embedded, floor: vectors.floor };
    })().finally(() => { running = null; });
    return running;
  }

  /** After the record gets new lines: embed them a little later in the background (several writes, one run). */
  function embedSoon(lines, delayMs = 20_000) {
    if (!embed || soon) return;
    soon = setTimeout(() => { soon = null; embedPending(lines).catch(() => {}); }, delayMs);
    soon.unref?.();
  }

  /** The talk now as a vector; null without a key, without vectors yet, or when Gemini does not answer in time. */
  async function recall(query) {
    if (!embed || !query) return null;
    const vectors = store.get('worldVectors');
    if (vectors.model !== embed.model || !Object.keys(vectors.vectors).length) return null;
    let q = askedCache.get(query);
    if (!q) {
      try {
        const [raw] = await embed([query], 'query', 8_000);
        q = unpackVector(packVector(raw));
      } catch (error) {
        log.warn?.(`[world memory] recall without meaning: ${error.message}`);
        return null;
      }
      askedCache.set(query, q);
      if (askedCache.size > 32) askedCache.delete(askedCache.keys().next().value);
    }
    const unpacked = new Map();
    return {
      query: q, floor: vectors.floor,
      vectorOf: id => {
        const packed = vectors.vectors[id];
        if (!packed) return undefined;
        if (!unpacked.has(id)) unpacked.set(id, unpackVector(packed));
        return unpacked.get(id);
      },
    };
  }

  /** What to show the world this turn. shownIds: lines already in the turn's record, his words since, mails shown. */
  async function forTurn({ lines, shownIds, record, status, said, sent, dueLater, mails, now }) {
    const older = corpus(lines).filter(m => !shownIds.has(m.id) && m.at <= now);
    if (!older.length) return { people: [], topics: [] };
    const people = peopleInTurn({ said, sent, dueLater, record, mails });
    const query = memoryQuery({ record, status, said, sent, dueLater, mails });
    return remember({ older, people, now, query, recall: await recall(query) });
  }

  return { enabled: Boolean(embed), embedPending, embedSoon, recall, forTurn };
}
