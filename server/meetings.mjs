// 「相见」: the two of them meeting face to face. She comes through the app to where he is and goes back the same way; only he sees and hears her.
// Either side invites; nothing happens until the other says yes. While they meet, she writes what she says and does,
// he lives his stretch (words out loud and what he does), and a narrator puts his stretch into a few short lines of
// Chinese for her. What she wrote is hers and is never narrated over.
//
// A meeting: { id, from:'her'|'him', place, scene, words, at, createdAt,
//   status: 'invited'|'set'|'on'|'ended'|'declined'|'withdrawn'|'lapsed',
//   reply?: { text, at }, startedAt?, endedAt?, endedBy?: 'her'|'him'|'idle'|'world'|'absent',
//   himKnows?: the last status he was told of, himSeenUntil?: her last line he has read,
//   narratorConversation?, entries: [ {id, at, who:'her', text} | {id, at, who:'him', lines:[{kind,text}], around?, parts?, narrating?} ] }
import { stamp, clock } from './time.mjs';

const clip = (value, max) => (typeof value === 'string' ? value.trim().slice(0, max) : '');
export const OPEN = new Set(['invited', 'set']);

// What he wrote about meeting, checked. Anything malformed is left out.
export function cleanMeetingOutput(raw) {
  const r = raw && typeof raw === 'object' ? raw : {};
  const i = r.invite_her && typeof r.invite_her === 'object' ? r.invite_her : null;
  const inviteHer = i && clip(i.place, 80) && clip(i.words, 1000)
    ? { place: clip(i.place, 80), scene: clip(i.scene, 400), words: clip(i.words, 1000), time: /^\d{1,2}:\d{2}$/.test(String(i.time || '').trim()) ? String(i.time).trim() : '' }
    : null;
  const a = r.invitation_reply && typeof r.invitation_reply === 'object' ? r.invitation_reply : null;
  const invitationReply = a && typeof a.accept === 'boolean' ? { accept: a.accept, words: clip(a.words, 1000) } : null;
  const m = r.meeting && typeof r.meeting === 'object' ? r.meeting : null;
  const lines = (Array.isArray(m?.lines) ? m.lines : [])
    .filter(x => x && typeof x === 'object' && ['say', 'do'].includes(x.kind))
    .map(x => ({ kind: x.kind, text: clip(x.text, x.kind === 'say' ? 600 : 200).replace(/^「([\s\S]*)」$/, '$1') }))
    .filter(x => x.text)
    .slice(0, 14);
  const meeting = m ? { lines, end: m.end === true } : null;
  return { inviteHer, invitationReply, meeting };
}

// The narrator's parts, checked against his spoken lines: each line once and in order, short narration between.
export function cleanNarration(raw, spoken) {
  const parts = Array.isArray(raw?.parts) ? raw.parts : null;
  if (!parts) return null;
  const out = [];
  let next = 1, chars = 0;
  for (const p of parts) {
    if (!p || typeof p !== 'object') continue;
    if (p.kind === 'line') {
      const n = Number(p.n);
      if (n !== next || n > spoken) continue;
      out.push({ line: n });
      next += 1;
    } else if (p.kind === 'narration') {
      const text = clip(p.text, 160);
      if (!text || chars > 260) continue;
      chars += text.length;
      out.push({ narration: text });
    }
  }
  for (; next <= spoken; next += 1) out.push({ line: next }); // a line the narrator dropped still reaches her
  return out;
}

const whenJa = (iso, now, tz) => {
  const at = new Date(iso);
  return Math.abs(at - now) < 5 * 60_000 ? 'いますぐ' : stamp(at, tz);
};
const ENDED_JA = {
  her: '彼女が帰った。',
  idle: '彼女から三時間なにもなく、そこで途切れた。',
  absent: '約束の時間から二時間、彼女は来なかった。',
};

// The parts of his turn about meeting: an invitation of hers, what came of his, and the meeting itself.
export function himMeetingBlock({ now = new Date(), tz, invite = null, invitePending = false, news = [], meeting = null, herLines = [], opening = false }) {
  const lines = [];
  if (invite) {
    lines.push(
      `【相見の誘い】${invitePending ? 'まだ答えていない誘い。' : ''}彼女から、会おうという誘いがアプリに届いた（${stamp(new Date(invite.createdAt), tz)}）。`,
      `場所：${invite.place}`,
      ...(invite.scene ? [`どんなふうに：${invite.scene}`] : []),
      `いつ：${whenJa(invite.at, now, tz)}`,
      ...(invite.words ? [`彼女の言葉「${invite.words}」`] : []),
      '',
    );
  }
  for (const n of news) {
    const what = `${n.from === 'him' ? 'あなたの誘い' : '彼女の誘い'}（${n.place}、${stamp(new Date(n.at), tz)}）`;
    if (n.status === 'set' && n.from === 'him') lines.push(`【相見のこと】彼女は${what}を受けた。${stamp(new Date(n.at), tz)}に会う。${n.reply?.text ? `彼女の言葉「${n.reply.text}」` : ''}`, '');
    else if (n.status === 'declined') lines.push(`【相見のこと】彼女は${what}を断った。${n.reply?.text ? `彼女の言葉「${n.reply.text}」` : ''}`, '');
    else if (n.status === 'withdrawn') lines.push(`【相見のこと】彼女は${what}を取り消した。`, '');
    else if (n.status === 'ended') lines.push(`【相見のこと】${clock(new Date(n.endedAt), tz)}、${n.place}での相見が終わった：${ENDED_JA[n.endedBy] || ''}`, '');
  }
  if (meeting) {
    const since = clock(new Date(meeting.startedAt), tz);
    lines.push(opening
      ? `【相見】彼女が来た。いま、あなたと一緒にいる（${meeting.place}、${since}から）。${meeting.scene ? `\nどんなふうに：${meeting.scene}` : ''}`
      : `【相見】彼女はいま、あなたと一緒にいる（${meeting.place}、${since}から）。`);
    if (herLines.length) lines.push('前回から彼女が書いたこと（彼女が言ったこと、したことのすべて）：', ...herLines.map(e => `${clock(new Date(e.at), tz)} ${e.text}`));
    else if (!opening) lines.push('前回から彼女は何も書いていない。');
    lines.push('');
  }
  return lines.join('\n');
}

// The meeting as the world sees it: she is there for him alone.
export function worldMeetingBlock({ tz, meeting, herLines = [] }) {
  if (!meeting) return '';
  const lines = [`【相見】彼女がいま彼と一緒にいる（${meeting.place}、${clock(new Date(meeting.startedAt), tz)}から）。その場の人には彼女の姿は見えず、声も聞こえない。見えるのは彼で、聞こえるのは彼が声に出したことだけ。`];
  if (herLines.length) lines.push('前回のあなたのターンから彼女が言ったこと、したこと（彼女が書いたとおり。これ以上は書かない）：', ...herLines.map(e => `${clock(new Date(e.at), tz)} ${e.text}`));
  return lines.join('\n');
}

// For a new conversation of his while a meeting is on (or just ended): the meeting so far, oldest first.
export function meetingRecap(meeting, tz, max = 4000) {
  const rows = [];
  for (const e of meeting.entries || []) {
    if (e.who === 'her') rows.push(`${clock(new Date(e.at), tz)} 彼女：${e.text}`);
    else for (const l of e.lines || []) rows.push(`${clock(new Date(e.at), tz)} あなた${l.kind === 'say' ? `「${l.text}」` : `（${l.text}）`}`);
  }
  let kept = rows;
  while (kept.length > 1 && kept.join('\n').length > max) kept = kept.slice(1);
  const state = meeting.status === 'on' ? 'いまの相見' : `終わった相見（${clock(new Date(meeting.endedAt), tz)}まで）`;
  return [`◇ ${state}：${meeting.place}、${stamp(new Date(meeting.startedAt), tz)}から`, ...kept].join('\n');
}

// What the narrator is given for one stretch.
export function narratorTurn({ now = new Date(), tz, meeting, herLines = [], around = [], lines = [], first = false }) {
  const out = [`【いま】${stamp(now, tz)}`, `【場所】${meeting.place}${meeting.scene ? `（${meeting.scene}）` : ''}`];
  if (first) out.push('（相見のはじまり）');
  if (around.length) out.push('', '【まわりの人たち】（世界の記録。日本語）', ...around);
  if (herLines.length) out.push('', '【彼女が書いたこと】（彼女が自分で読む。語り直さない）', ...herLines.map(e => e.text));
  let n = 0;
  out.push('', '【松山のこのひととき】', ...lines.map(l => (l.kind === 'say' ? `${++n}「${l.text}」` : `（している）${l.text}`)));
  return out.join('\n');
}

export const NARRATOR_NOTES = `
You narrate 「相见」, the meetings of 松山隆二 and the woman he writes to, for her to read. You are neither of them and decide nothing for either.

Each turn is one stretch of the meeting: the place and what they came to do; what the people around did, from the world's record (Japanese); what she wrote since the last stretch, which she reads on her own; and, in order, what he did: a numbered line in 「」 is what he said out loud, word for word, and a line marked （している） is something he noted he was doing.

Put his stretch into a scene, as \`parts\`, in order. \`{"kind":"line","n":k}\` places his k-th spoken line; she sees it in his own Japanese. \`{"kind":"narration","text":"…"}\` is narration in Chinese. Every spoken line appears once, in order.

Narration is neither long nor short. Every stretch has some: a sentence or two before his first line, and between lines where it adds something that can be seen or heard: what he does, the people there, the place, a sound. All the narration of one stretch together comes to roughly 40 to 100 Chinese characters; the start of a meeting, which also sets the place, can go to about 120.

How it reads: plain sketch (白描). Sentences mostly of middling length, commas as breaths, so a small scene holds together in one sentence; a short sentence only where a pause is wanted, never several short ones in a row. Concrete nouns over adjectives: one exact thing in the scene (a cup going cold on the table, the umbrella stand by the door) says more than a general mood. Sight first, then smell and the air on the skin; other senses come inside an action, not laid out on their own.

- Only what someone standing there could see, hear, smell or feel in the air. No feelings, no explaining, no metaphors, no 「仿佛、像是、似乎、感到、意识到」: things and what he does carry the moment.
- What she wrote is hers and she has already read it: don't retell it, add to it, or give her a look, a gesture, a feeling or a line.
- She is there for him alone: no one else there sees or hears her. The people around never look at her, speak to her or make room for her.
- He uses a wheelchair. His movements are as he noted them, no more, told plainly and only as far as they matter: no frame-by-frame breakdown, no anatomy or medical words, no measurements. A small movement that adds nothing can be left out.
- No stock phrases: 「嘴角勾起」「嘴角微微扬起」「一丝」「不易察觉」「眼中闪过…」「声音里带着…」「这一刻」「话音落下」 and the like. Say the plain thing instead.
- No parallel structures, and no two sentences in a row opening the same way. No 「不是A，而是B」 or any turn that says the wrong thing first. No em dash 「——」; 「……」 only for something left unfinished, never for mood.
- Narration does not say again what his line says (no 「他道了谢」 before his thanks), and leaves out movements that only get him from one spot to another.
- The people there do only what this stretch's record of them says. What an earlier stretch already described, of the place or the people, is not described again; a sound or a passer-by already mentioned does not come back, and a phrase used before is not used again: a second nod is told another way or left out.
- No dates or clock times.
- He is 「松山」 or 「他」; she is 「你」.
`;

export const NARRATOR_SCHEMA = {
  type: 'object',
  properties: {
    parts: {
      type: 'array',
      items: { type: 'object', properties: { kind: { type: 'string', enum: ['narration', 'line'] }, text: { type: 'string' }, n: { type: 'integer' } }, required: ['kind'] },
    },
  },
  required: ['parts'],
};

// What her page gets of a meeting: no conversation ids, nothing about what he has been told.
export function meetingForHer(m) {
  return {
    id: m.id, from: m.from, status: m.status, place: m.place, scene: m.scene || '', words: m.words || '', at: m.at, createdAt: m.createdAt,
    ...(m.reply ? { reply: m.reply } : {}),
    ...(m.startedAt ? { startedAt: m.startedAt } : {}),
    ...(m.endedAt ? { endedAt: m.endedAt, endedBy: m.endedBy } : {}),
    entries: (m.entries || []).map(e => (e.who === 'her'
      ? { id: e.id, at: e.at, who: 'her', text: e.text }
      : { id: e.id, at: e.at, who: 'him', lines: e.lines, ...(e.parts ? { parts: e.parts } : {}), ...(e.narrating ? { narrating: true } : {}) })),
  };
}
