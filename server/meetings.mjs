// 「相见」: the two of them meeting face to face. She comes through the app to where he is and goes back the same way; only he sees and hears her.
// Either side invites; nothing happens until the other says yes. While they meet, she writes what she says and does,
// and he lives his stretch: words out loud and what he does, which her page shows as he wrote them, after what the
// people there did since his last stretch (the world's record). What she wrote is hers and is never told over.
//
// A meeting: { id, from:'her'|'him', place, scene, words, at, createdAt,
//   status: 'invited'|'set'|'on'|'ended'|'declined'|'withdrawn'|'lapsed',
//   reply?: { text, at }, startedAt?, endedAt?, endedBy?: 'her'|'him'|'idle'|'world'|'absent',
//   himKnows?: the last status he was told of, himSeenUntil?: her last line he has read,
//   entries: [ {id, at, who:'her', text} | {id, at, who:'him', lines:[{kind,text}], around?} ] }
// Stretches from before 12/26 may also carry `parts`, the narration a narrator wrote for them then; her page still shows it.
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

// What the people there did before his stretch, as the world wrote it, without its clock times.
const aroundForHer = around => {
  const lines = (Array.isArray(around) ? around : []).map(a => String(a).replace(/^\d{1,2}:\d{2}\s*/, '').trim()).filter(Boolean);
  return lines.length ? { around: lines } : {};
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
      : { id: e.id, at: e.at, who: 'him', lines: e.lines, ...(e.parts ? { parts: e.parts } : aroundForHer(e.around)) })),
  };
}
