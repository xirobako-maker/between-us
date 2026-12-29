// The ledger only grows, and every world step carried all of it: the more people the world made up, the longer each
// step read. Old people and old matters fade, as in atsumu-heartbeat (lib/world-ledger.ts, 10/17) and in Ombre: at
// λ = 0.05 a day a memory's weight is below 0.3 after about 24 days, and it no longer comes up. Someone who hasn't
// appeared in the world for that long, whose facts were settled that long ago, is no longer carried; they come back as
// soon as they appear again or the step's material mentions them. Nothing is deleted. Facts about him are always
// carried, and so are the people the card and the scripts name: they can come back any day, and what is settled about
// them goes with them. What holds for one day only (「今日…」「明日…」) stops once that day is over. Ported 12/29.
import { DECAY_LAMBDA, HIM, names, samePerson } from './world-memory.mjs';
import { dayKey } from './time.mjs';

const DAY = 86_400_000;
export const FADE_DAYS = Math.round(Math.log(1 / 0.3) / DECAY_LAMBDA);
export const FADE_MS = FADE_DAYS * DAY;
const TODAY_ONLY = /^(今日|今夜|今朝|今晩|本日)/u;
const TOMORROW_ONLY = /^(明日|明朝)/u;
const HONORIFIC = /(さん|くん|君|ちゃん|先輩|せんぱい|先生|教授)$/u;
const bare = text => String(text || '').replace(/[\s　]/gu, '').replace(/[（(][^）)]*[）)]/gu, '');

/** A 「今日…」 or 「明日…」 whose day is over */
function outlived(entry, now, tz) {
  const topic = bare(entry.topic), at = new Date(entry.at);
  if (TODAY_ONLY.test(topic)) return dayKey(now, tz) > dayKey(at, tz);
  if (TOMORROW_ONLY.test(topic)) return dayKey(now, tz) > dayKey(new Date(at.getTime() + DAY), tz);
  return false;
}

/** The material names this person: as written, without an honorific, or by the first two characters of a kanji name
 *  (most often the family name). Carrying a few too many does no harm. */
function mentioned(about, who) {
  const name = bare(who).replace(HONORIFIC, '');
  if (!name) return false;
  const surname = name.length >= 3 && /^\p{Script=Han}{2}/u.test(name) ? [name.slice(0, 2)] : [];
  return [name, ...surname].some(key => about.includes(key));
}

/** When each person last appeared in the world: a line of the record naming them (who, from, to) or a mail between
 *  them and her that has gone. Looked for back to `since` only: anyone seen earlier has faded anyway. */
export function lastSeenIn({ entries = [], mails = [] }, since) {
  const moments = [
    ...entries.map(e => ({ at: Date.parse(e.at), people: [e.who, e.from, e.to].flatMap(names) })),
    ...mails.map(m => ({ at: Date.parse(m.sentAt), people: [m.from, m.to].filter(x => x !== 'her' && x !== 'him').flatMap(names) })),
  ].filter(m => m.at >= since).sort((a, b) => b.at - a.at);
  const seen = new Map();
  return who => {
    const key = bare(who);
    if (!seen.has(key)) seen.set(key, moments.find(m => m.people.some(p => samePerson(p, key)))?.at ?? null);
    return seen.get(key);
  };
}

/** The ledger as this step carries it: facts about him; about anyone the card, the scripts or the step's material
 *  (`about`) names; about anyone seen or with a fact settled in the last FADE_DAYS (a person fades as a whole, not
 *  fact by fact); nothing whose one day is over. */
export function ledgerInTurn(ledger, { now, tz, about = '', lastSeen = () => null }) {
  const fade = now.getTime() - FADE_MS;
  const live = ledger.filter(x => !outlived(x, now, tz));
  const settledAt = new Map();
  for (const x of live) settledAt.set(bare(x.who), Math.max(settledAt.get(bare(x.who)) ?? 0, Date.parse(x.at) || 0));
  const carried = new Map();
  const carries = who => {
    const key = bare(who);
    if (!carried.has(key)) carried.set(key, HIM.test(key) || mentioned(about, who) || Math.max(settledAt.get(key) ?? 0, lastSeen(who) ?? 0) >= fade);
    return carried.get(key);
  };
  return live.filter(x => carries(x.who));
}
