// The round engine. Turns:
//   reply     — she wrote (a message, or a mail to him); once she has stopped sending and typing for a moment he
//               gets a turn, unless his status says his phone is away (her messages wait for the heartbeat at his
//               `until`) or his phone reaches nothing (across, before his first game is through).
//   heartbeat — the time he gave in `status.until` has come, or something the world set for later comes to him,
//               or he has just said something out loud to someone there: the world takes a step first, then he does.
//   world     — she wrote a mail to someone here: the world takes a step; he follows only if it reached him.
//   later     — the time he gave in `later` has come: he had seen what came to his phone and left answering it till then.
//               Not while his phone is away (the heartbeat at his `until` brings it) or while she is with him.
//   meet      — she is with him (「相见」, meetings.mjs): she wrote in the meeting, it has just begun, or it has just
//               ended without him. Her phone rules don't apply: she is in front of him. The world steps first only
//               when its last step is a while ago. Her page shows his stretch as he wrote it.
// One turn at a time. Whatever arrives during a turn waits for the next one.
import { EventEmitter } from 'node:events';
import { newId } from './store.mjs';
import { himTurn, himRecallTurn, worldTurn, recapBlock, worldRecordLine, mailLine } from './prompts.mjs';
import { clampImportance, entryId as entryKey } from './world-memory.mjs';
import { mergeMemories } from './memory.mjs';
import { rollStretch } from './world-dice.mjs';
import { worldEchoNote } from './world-echo.mjs';
import { ledgerInTurn, lastSeenIn, FADE_MS } from './world-ledger.mjs';
import { nextTime, lastTime, validZone, stamp, clock, dayKey } from './time.mjs';
import { OPEN, cleanMeetingOutput, himMeetingBlock, worldMeetingBlock, meetingRecap, meetingForHer } from './meetings.mjs';

const MIN = 60_000;
const RECAP_MESSAGES = 40, RECAP_CHARS = 8000;
const WORLD_RECORD = 30, LEDGER_SHOWN = 80, MAILS_SHOWN = 12, WORLD_LOG_KEPT = 1000;
// Someone speaking to him reaches him when his turn comes: within this much of the world's step, it is put at that moment.
const HEARD_WINDOW_MS = 90 * MIN;
// Quota and rate limits are not the conversation's fault: they do not count towards a renewal.
const LIMIT_ERROR = /quota|rate.?limit|resource.?exhausted|\b429\b|usage limit/i;
const clip = (value, max) => (typeof value === 'string' ? value.trim().slice(0, max) : '');
const objects = value => (Array.isArray(value) ? value.filter(x => x && typeof x === 'object') : []);
const hhmm = value => {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(value || '').trim());
  return m && Number(m[1]) < 25 && Number(m[2]) < 60 ? `${m[1].padStart(2, '0')}:${m[2]}` : '';
};
const HIS_NAMES = /^(松山|松山隆二|隆二|リュウジ|松山先生)$/;
const PHONE_NOTE = {
  cut: 'どこにも繋がらない。メッセージもメールも、送っても誰にも届かない。',
  her: '彼女にだけ繋がる。ほかの誰にも、誰からも届かない。',
};

// His answer, checked. Anything malformed is dropped rather than shown to her.
export function cleanHimOutput(raw) {
  if (!raw || typeof raw !== 'object') throw new Error('his answer was not JSON');
  const messages = (Array.isArray(raw.messages) ? raw.messages : []).map(m => clip(m, 4000)).filter(Boolean);
  const s = raw.status && typeof raw.status === 'object' ? raw.status : null;
  const status = s && ['here', 'there'].includes(s.side) && (clip(s.place, 60) || clip(s.doing, 120))
    ? { side: s.side, place: clip(s.place, 60), doing: clip(s.doing, 120), until: clip(s.until, 5), phone: s.phone === 'away' ? 'away' : 'free' }
    : null;
  const w = raw.word_photo && typeof raw.word_photo === 'object' ? raw.word_photo : null;
  const wordPhoto = w && clip(w.text, 800) ? { place: clip(w.place, 60), text: clip(w.text, 800) } : null;
  // What he chose to remember: at most three things a turn.
  const keep = (Array.isArray(raw.keep) ? raw.keep : [])
    .map(k => (typeof k === 'string' ? { content: clip(k, 2000) } : k && typeof k === 'object' ? { title: clip(k.title, 80), content: clip(k.content, 2000) } : null))
    .filter(k => k && k.content)
    .slice(0, 3);
  // Words out loud to people there, and messages from his phone to people other than her.
  const toWhom = list => objects(list).map(x => ({ to: clip(x.to, 60), text: clip(x.text, 2000) })).filter(x => x.to && x.text).slice(0, 6);
  const say = toWhom(raw.say);
  const send = toWhom(raw.send).filter(x => !/^(彼女|あなた|君|her)$/i.test(x.to));
  const m = raw.mail && typeof raw.mail === 'object' ? raw.mail : null;
  const mail = m && clip(m.text, 8000) ? { subject: clip(m.subject, 120), text: clip(m.text, 8000) } : null;
  // What went through his head this turn, written first (the name sorts first too, in case the model writes the fields
  // in alphabetical order). She sees it in the app; no one in his world does.
  const voice = clip(raw.inner_voice, 3000);
  // A voice message to her: the words he says, turned into sound by tts.mjs.
  const voiceNote = clip(raw.voice_note, 600);
  // Something from before he wants to remember first (rounds below search for it and ask him again).
  const recall = clip(raw.recall, 200);
  // When he means to come back to what he has seen on his phone and left for now (HH:MM).
  const later = hhmm(raw.later);
  return { voice, messages, voiceNote, status, wordPhoto, keep, say, send, mail, recall, later, ...cleanMeetingOutput(raw) };
}

// How long the people there carry it (1–10), when the world gave it.
const weighed = x => { const importance = clampImportance(x.importance); return importance ? { importance } : {}; };

// The world's answer, checked. An old-style `happening` string still counts as one thing around him.
export function cleanWorldOutput(raw) {
  if (!raw || typeof raw !== 'object') throw new Error('the world answer was not JSON');
  const around = objects(raw.around).map(a => ({ time: hhmm(a.time), who: clip(a.who, 60), text: clip(a.text, 1500), toHim: a.toHim === true, ...weighed(a) })).filter(a => a.text);
  if (clip(raw.happening, 4000)) around.push({ time: '', who: '', text: clip(raw.happening, 4000), toHim: false });
  const offstage = objects(raw.offstage).map(o => ({ who: clip(o.who, 60), text: clip(o.text, 800), ...weighed(o) })).filter(o => o.text).slice(0, 12);
  const toHim = objects(raw.to_him).map(x => ({ time: hhmm(x.time), from: clip(x.from, 60), text: clip(x.text, 3000), waits: x.waits === true, ...weighed(x) }))
    .filter(x => x.from && x.text && !HIS_NAMES.test(x.from)).slice(0, 10);
  const toHer = objects(raw.to_her).map(x => ({ time: hhmm(x.time), from: clip(x.from, 60), subject: clip(x.subject, 120), text: clip(x.text, 6000) }))
    .filter(x => x.from && x.text && !HIS_NAMES.test(x.from) && !/^(彼女|her)$/i.test(x.from)).slice(0, 4);
  const later = objects(raw.later).map(l => ({ time: hhmm(l.time), who: clip(l.who, 60), place: clip(l.place, 60), text: clip(l.text, 800), toHim: l.toHim === true }))
    .filter(l => l.time && l.text).slice(0, 10);
  const settled = objects(raw.settled).map(x => ({ who: clip(x.who, 60), topic: clip(x.topic, 40), fact: clip(x.fact, 600) })).filter(x => x.who && x.topic && x.fact).slice(0, 8);
  const link = ['cut', 'her', 'open'].includes(raw.link) ? raw.link : null;
  return { around, offstage, toHim, toHer, later, settled, link };
}

// The latest entry for each person and topic, in the order they were first settled.
export function currentLedger(ledger) {
  const latest = new Map();
  for (const x of ledger) latest.set(`${x.who}\0${x.topic}`, x);
  return [...latest.values()];
}

// When his next turn comes, from the "HH:MM" he gave. A time just passed means "now-ish", not tomorrow.
export function wakeFromUntil(until, now = new Date(), tz) {
  const at = nextTime(until, now, tz);
  if (!at) return new Date(now.getTime() + 180 * MIN);
  if (at - now > 21 * 60 * MIN) return new Date(now.getTime() + 10 * MIN);
  return new Date(Math.min(Math.max(at.getTime(), now.getTime() + 10 * MIN), now.getTime() + 12 * 60 * MIN));
}

// When he comes back to what he left on his phone, from the "HH:MM" he gave: a time just passed means soon, not tomorrow.
export function laterFrom(time, now = new Date(), tz) {
  const at = nextTime(time, now, tz);
  if (!at) return null;
  if (at - now > 21 * 60 * MIN) return new Date(now.getTime() + MIN);
  return new Date(Math.max(at.getTime(), now.getTime() + MIN));
}

export function createEngine({ config, store, runtime, workspaces, memory = null, worldMemory = null, weather = null, tts = null, log = console, delay = ms => new Promise(r => setTimeout(r, ms)) }) {
  const events = new EventEmitter();
  let worldTriedAt = 0; // when the world last stepped on its own (tick), tried or not
  let running = false, stopped = false, replyTimer = null, wakeTimer = null, retryTimer = null, talkTimer = null, mailTimer = null, meetTimer = null, waitTimer = null, laterTimer = null, ticker = null, retried = false;
  // His messages are going out (her page shows him typing): not while he reads, thinks, or leaves it for later.
  let typing = false;
  // The world's next step is the one that follows up on someone he left waiting (what it has them do is marked, so it is not chased again).
  let followDue = false;
  const queue = new Set();
  // World lines as the world turn shows them; the memory uses the same.
  const memoryLines = () => { const tz = zone(); return { recordLine: w => worldRecordLine(w, tz), mailLine: m => mailLine(m, tz) }; };
  // New world lines: the log keeps the last WORLD_LOG_KEPT, older ones move to the archive, where the memory still finds them.
  function appendWorld(entries) {
    if (!entries.length) return;
    let overflow = [];
    const added = entries.map(e => ({ id: newId(), ...e }));
    store.update('worldLog', list => {
      const all = [...list, ...added];
      overflow = all.slice(0, Math.max(0, all.length - WORLD_LOG_KEPT));
      return all.slice(-WORLD_LOG_KEPT);
    });
    if (overflow.length) store.update('worldArchive', list => [...list, ...overflow]);
    worldMemory?.embedSoon(memoryLines());
    const shown = added.filter(seenByHim).map(forHer);
    if (shown.length) events.emit('world', shown);
  }

  const state = () => store.get('state');
  // What she sees of the world: what reached him, what he said and sent, never what happened out of his sight.
  // His words to her in a meeting and her own lines there are on the meeting page, not here.
  const seenByHim = w => w.kind !== 'offstage' && w.kind !== 'her' && !w.meeting;
  const forHer = w => ({ id: w.id || `${w.at}|${w.kind}|${w.who || w.to || w.from || ''}`, at: w.at, kind: w.kind, ...(w.who ? { who: w.who } : {}), ...(w.to ? { to: w.to } : {}), ...(w.from ? { from: w.from } : {}), text: w.text, ...(w.toHim ? { toHim: true } : {}) });
  const setState = patch => store.update('state', s => ({ ...s, ...patch }));
  // Her clock: the zone her phone last reported, else the configured one.
  const zone = () => state().timeZone || config.timeZone;
  const link = () => state().link || 'open';
  const unseen = () => {
    const since = state().seenUserUntil;
    return store.get('messages').filter(m => m.role === 'user' && (!since || m.date > since));
  };
  const unseenMails = () => {
    const since = state().seenMailUntil;
    return store.get('mails').filter(m => m.from === 'her' && m.to === 'him' && (!since || m.date > since));
  };
  // 「相见」. A new invitation of hers and her answers to his come through the app like a message; a meeting
  // that begins, what she writes in it and its end without him come to him at once (she is there).
  const meetings = () => store.get('meetings');
  const activeMeeting = () => meetings().find(m => m.status === 'on') || null;
  const openInvitation = () => meetings().find(m => OPEN.has(m.status)) || null;
  const invitationForHim = () => meetings().find(m => m.from === 'her' && m.status === 'invited') || null;
  const updateMeeting = (id, fn) => {
    let before = null, after = null;
    store.update('meetings', list => list.map(m => (m.id === id ? (before = m, after = fn(m)) : m)));
    if (after && after !== before) events.emit('meeting', meetingForHer(after));
    return after;
  };
  // What came of an invitation since he was last told, through the app (waits like a message).
  const appNews = () => meetings().filter(m => m.himKnows && m.himKnows !== m.status
    && ((m.from === 'him' && ['set', 'declined'].includes(m.status)) || (m.status === 'withdrawn' && OPEN.has(m.himKnows))));
  // A meeting that ended without him (she left, went quiet, or never came): he is told at once.
  const endedNews = () => meetings().filter(m => m.status === 'ended' && m.himKnows && m.himKnows !== 'ended');
  const herNewLines = m => (m?.entries || []).filter(e => e.who === 'her' && (!m.himSeenUntil || e.at > m.himSeenUntil));
  const meetPending = () => Boolean(activeMeeting() && (activeMeeting().himKnows !== 'on' || herNewLines(activeMeeting()).length)) || endedNews().length > 0;
  const waitingForHim = () => unseen().length + unseenMails().length + (invitationForHim() && !invitationForHim().himKnows ? 1 : 0) + appNews().length;
  // Someone here she has mail from: only they can be written back to.
  const senders = () => new Set(store.get('mails').filter(m => m.to === 'her' && m.sentAt && m.from !== 'him').map(m => m.from));

  // Start this side's conversation afresh? Only an existing one is renewed; a missing one simply starts.
  function renewing(side) {
    const s = state();
    if (!s[`${side}Conversation`]) return false;
    // A conversation keeps the card and notes it started with: when they changed (or it predates the check), start afresh.
    const promptChanged = Boolean(workspaces[`${side}Prompt`]) && s[`${side}Prompt`] !== workspaces[`${side}Prompt`];
    return promptChanged || (s[`${side}Context`] || 0) >= config.sessionTokens || (s[`${side}Failures`] || 0) >= 2;
  }

  // The recent record, for the first turn of a new conversation of his. Only what he has already seen.
  function recap(now) {
    const since = state().seenUserUntil;
    const seen = store.get('messages').filter(m => m.role === 'assistant' || (since && m.date <= since));
    let messages = seen.slice(-RECAP_MESSAGES);
    while (messages.length > 1 && messages.reduce((n, m) => n + m.text.length, 0) > RECAP_CHARS) messages = messages.slice(1);
    const statuses = store.get('presence').slice(-6);
    const world = store.get('worldLog').filter(w => w.deliveredAt && (!w.kind || w.kind === 'around')).slice(-6);
    const photos = store.get('wordPhotos').slice(-3);
    // A meeting that is on, or ended in the last six hours, carries over whole (what he said and did, what she wrote).
    const recent = meetings().filter(m => m.startedAt && (m.status === 'on' || (m.status === 'ended' && now - new Date(m.endedAt) < 6 * 60 * MIN))).slice(-1);
    const met = recent.map(m => meetingRecap(m, zone()));
    if (!messages.length && !statuses.length && !world.length && !photos.length && !met.length) return '';
    return recapBlock({ now, tz: zone(), messages, statuses, world, photos, meetings: met });
  }

  function scheduleReply(ms = config.replyDebounceMs) {
    if (stopped) return;
    clearTimeout(replyTimer);
    replyTimer = setTimeout(replyDue, ms);
  }

  // She may be typing the next one: wait while she types, but not past a few minutes after her first unread line.
  let lastTypingAt = 0;
  function replyDue() {
    const quietFor = Date.now() - lastTypingAt, oldest = [...unseen(), ...unseenMails()].sort((a, b) => a.date.localeCompare(b.date))[0];
    const waited = oldest ? Date.now() - new Date(oldest.date).getTime() : 0;
    if (quietFor < config.typingHoldMs && waited < config.replyMaxHoldMs) {
      replyTimer = setTimeout(replyDue, config.typingHoldMs - quietFor);
      return;
    }
    enqueue('reply');
  }

  // His last status put the phone away and his `until` is still ahead: her messages wait for that heartbeat.
  // Without heartbeats nothing would ever come back for them, so then he is never away.
  function away() {
    const last = store.get('presence').at(-1), at = state().nextWakeAt;
    return Boolean(config.heartbeat && last?.phone === 'away' && at && new Date(at) > Date.now());
  }
  // Her messages do not start a turn: his phone is away, or it reaches nothing at all.
  const holding = () => away() || link() === 'cut';
  // The time he gave in `later` has come.
  const laterDue = () => Boolean(state().laterAt && new Date(state().laterAt) <= Date.now());
  // His `later` comes as a turn of its own at its time; while his phone is away the heartbeat at his `until` brings it, and while
  // she is with him it waits for the meeting to end.
  function scheduleLater() {
    clearTimeout(laterTimer);
    const at = state().laterAt;
    if (stopped || !at || (laterDue() && (holding() || activeMeeting()))) return;
    const ms = Math.max(1000, new Date(at) - Date.now());
    laterTimer = setTimeout(() => enqueue('later'), Math.min(ms, 2 ** 31 - 1));
  }

  function scheduleWake() {
    clearTimeout(wakeTimer);
    const at = state().nextWakeAt;
    // While she is with him his own time does not move him on; things set for later still come (tick).
    if (stopped || !config.heartbeat || !at || activeMeeting()) return;
    const ms = Math.max(1000, new Date(at) - Date.now());
    wakeTimer = setTimeout(() => enqueue('heartbeat'), Math.min(ms, 2 ** 31 - 1));
  }

  function enqueue(kind) {
    queue.add(kind);
    if (!running) drain();
  }

  async function drain() {
    running = true;
    try {
      while (queue.size) {
        const kind = ['heartbeat', 'meet', 'reply', 'later', 'world'].find(k => queue.has(k));
        queue.delete(kind);
        if (kind === 'heartbeat') { queue.delete('reply'); queue.delete('world'); queue.delete('meet'); } // all of it rides along with the heartbeat
        if (kind === 'meet') queue.delete('reply'); // her messages ride along too
        if (kind === 'reply' && (!waitingForHim() || holding())) continue;
        if (kind === 'later' && (!laterDue() || holding() || activeMeeting())) continue;
        if (kind === 'meet' && !meetPending()) continue;
        await round(kind);
      }
    } finally {
      running = false;
      typing = false;
      events.emit('round', { running: false, error: state().lastError, link: link() });
      if (waitingForHim() && !holding()) scheduleReply(1500);
      if (meetPending()) scheduleMeet(1500);
      scheduleWake();
      scheduleLater();
    }
  }

  // A meeting that begins or ends comes to him within a second (sooner in tests).
  const soonMs = () => Math.min(1000, config.replyDebounceMs);
  // She writes in the meeting: like her messages, wait while she types, but not for long.
  function scheduleMeet(ms = config.replyDebounceMs) {
    if (stopped) return;
    clearTimeout(meetTimer);
    meetTimer = setTimeout(meetDue, ms);
  }
  function meetDue() {
    const m = activeMeeting(), first = herNewLines(m)[0];
    const quietFor = Date.now() - lastTypingAt, waited = first ? Date.now() - new Date(first.at).getTime() : 0;
    if (first && quietFor < config.typingHoldMs && waited < config.replyMaxHoldMs) {
      meetTimer = setTimeout(meetDue, config.typingHoldMs - quietFor);
      return;
    }
    enqueue('meet');
  }

  // Mail to her that the world set for a later time, and people the world set to come to him: checked on a tick.
  function tick() {
    if (stopped) return;
    const now = Date.now();
    const due = store.get('mails').filter(m => m.to === 'her' && !m.sentAt && new Date(m.date) <= now);
    if (due.length) {
      const ids = new Set(due.map(m => m.id)), sentAt = new Date().toISOString();
      store.update('mails', list => list.map(m => (ids.has(m.id) ? { ...m, sentAt } : m)));
      for (const m of due) events.emit('mail', { ...m, sentAt });
    }
    // A meeting she has not come to two hours after its time, or one she has written nothing in for a while, ends.
    for (const m of meetings()) {
      if (m.status === 'set' && now - new Date(m.at) > 2 * 60 * MIN) endMeeting(m.id, 'absent');
      const last = m.status === 'on' && [m.startedAt, ...(m.entries || []).filter(e => e.who === 'her').map(e => e.at)].sort().at(-1);
      if (last && now - new Date(last) > config.meetIdleMs) endMeeting(m.id, 'idle');
    }
    const coming = store.get('scheduled').filter(l => l.status === 'pending' && l.toHim && new Date(l.at) <= now);
    if (coming.length && config.heartbeat) {
      const ids = new Set(coming.map(l => l.id));
      store.update('scheduled', list => list.map(l => (ids.has(l.id) ? { ...l, status: 'woke' } : l)));
      log.info?.(`[round] something set for ${coming.map(l => clock(new Date(l.at), zone())).join(', ')} comes to him`);
      enqueue('heartbeat');
      return;
    }
    // The world goes on while she and he talk: her messages give him turns but not the world, and each of his turns can
    // put his next heartbeat (his `until`) hours off. A world that has not stepped for a while takes a step on its own; he
    // follows only if it reached him (or she is waiting). Not in a meeting, which steps the world itself; not when his
    // heartbeat is coming soon anyway; after a failed try, not again for a while.
    if (!config.heartbeat || !config.worldEveryMs || running || queue.size || activeMeeting()) return;
    const last = state().worldAt, wake = state().nextWakeAt;
    const stale = !last || now - new Date(last) > config.worldEveryMs;
    const heartbeatSoon = wake && new Date(wake) - now < Math.min(10 * MIN, config.worldEveryMs / 3);
    if (!stale || heartbeatSoon || now - worldTriedAt < Math.min(15 * MIN, config.worldEveryMs)) return;
    worldTriedAt = now;
    log.info?.(`[round] the world has not moved since ${last ? clock(new Date(last), zone()) : 'the start'}: it takes a step`);
    enqueue('world');
  }

  async function worldStep(now, following = false) {
    const s = state(), since = s.worldAt;
    const presence = store.get('presence'), worldLog = store.get('worldLog');
    // His words carry the time of the round they came from, the same instant the world stepped at, so that instant counts as new.
    const fresh = w => !since || w.at >= since;
    const said = worldLog.filter(w => w.kind === 'said' && fresh(w));
    const sent = worldLog.filter(w => w.kind === 'sent' && fresh(w));
    // When he was on his phone since the last step (to her: what is on it stays his).
    const phoneUse = (s.phoneUse || []).filter(p => !since || p.at >= since);
    // While she is with him, what she wrote there since the world's last step is shown with the meeting.
    const meeting = activeMeeting();
    const herThere = meeting ? worldLog.filter(w => w.kind === 'her' && w.meeting === meeting.id && fresh(w)) : [];
    const shownFresh = w => ((w.kind === 'said' || w.kind === 'sent') && fresh(w)) || herThere.includes(w);
    const record = worldLog.filter(w => !shownFresh(w)).slice(-WORLD_RECORD);
    // What someone here said to him since the world's last step that he left without a word out loud (in a meeting, what
    // he says to her is heard there too). A second try is not listed again: they let it go after that.
    const unanswered = worldLog.filter(w => w.kind === 'around' && w.toHim && !w.followUp && w.deliveredAt && (!since || w.deliveredAt >= since)
      && !worldLog.some(x => x.kind === 'said' && x.at >= w.deliveredAt));
    const mails = store.get('mails').filter(m => (m.from === 'her' && m.to !== 'him') || (m.to === 'her' && m.from !== 'him' && m.sentAt)).slice(-MAILS_SHOWN);
    const scheduled = store.get('scheduled').filter(l => l.status !== 'done');
    const dueLater = scheduled.filter(l => new Date(l.at) <= now), aheadLater = scheduled.filter(l => new Date(l.at) > now);
    // What the people in this turn carry from before the record shown, and what the talk brings back (never blocks the turn).
    const shownIds = new Set([...record, ...said, ...sent].map(entryKey).concat(mails.map(m => m.id)));
    const remembered = worldMemory
      ? await worldMemory.forTurn({ lines: memoryLines(), shownIds, record, status: presence.at(-1), said, sent, dueLater, mails, now: now.getTime() })
        .catch(error => { log.warn?.(`[world memory] left out this turn: ${error.message}`); return null; })
      : null;
    // What chance brings into the stretch since the world's last step: only on this side, where his days run as anyone's
    // (across, the scripts and the games are what happens). Re-rolled if this turn fails, as the stretch is still open.
    const dice = config.dice && since && link() === 'open'
      ? rollStretch({ from: Date.parse(since), to: now.getTime(), statuses: presence, tz: zone(), month: Number(dayKey(now, zone()).slice(5, 7)), recent: s.diceRecent || [] })
      : null;
    if (dice?.length) log.info?.(`[dice] ${dice.map(r => `${r.kind}${r.note ? `/${r.note}` : ''}:${r.size}${r.tone === 'neutral' ? '' : `:${r.tone}`}`).join(', ')}`);
    const weatherDay = weather?.enabled ? await weather.worldLine(now, zone()) : '';
    const turn = {
      now, tz: zone(), lastWorldAt: since, dice, weather: weatherDay, weatherPlace: config.weatherPlace,
      lastStatus: presence.at(-1), earlierStatuses: presence.slice(-6, -1),
      said, sent, phoneUse, unanswered, mails, dueLater, aheadLater,
      link: link(), recentWorld: record, echo: worldEchoNote(record), remembered,
      meeting: worldMeetingBlock({ tz: zone(), meeting, herLines: herThere.map(w => ({ at: w.at, text: w.text })) }),
    };
    // The ledger carries what this step can use (world-ledger.mjs): facts about him, about the people the card and the
    // scripts name, about anyone the rest of this turn mentions, and about anyone seen or settled lately; the people the
    // world made up who have not been around for weeks fade, and come back when they turn up or are mentioned.
    const ledger = ledgerInTurn(currentLedger(store.get('ledger')), {
      now, tz: zone(), about: `${workspaces.roster || ''}\n${worldTurn(turn)}`,
      lastSeen: lastSeenIn({ entries: [...store.get('worldArchive'), ...worldLog], mails: store.get('mails') }, now.getTime() - FADE_MS),
    }).slice(-LEDGER_SHOWN);
    const prompt = worldTurn({ ...turn, ledger });
    const renew = renewing('world');
    if (renew) log.info?.(`[round] new conversation for the world (context ${s.worldContext}, failures ${s.worldFailures}, scripts or notes ${s.worldPrompt === workspaces.worldPrompt ? 'unchanged' : 'changed'})`);
    const conversationId = renew ? null : s.worldConversation;
    const result = await runtime.run({
      workspace: workspaces.world, agent: workspaces.worldAgent, prompt, conversationId,
      schemaFile: workspaces.worldSchema, settingsFile: workspaces.settingsFile, model: config.modelWorld,
    });
    const out = cleanWorldOutput(result.structured);
    // Medium and large rolls are kept for pacing (a month and a half is enough for its three weeks).
    const diceRecent = [...(s.diceRecent || []), ...(dice || []).filter(r => r.size !== 'small').map(r => ({ at: now.getTime(), size: r.size, kind: r.kind }))]
      .filter(r => now.getTime() - r.at < 45 * 1440 * MIN);
    setState({ worldConversation: result.conversationId || conversationId, worldContext: result.usage?.input_tokens || 0, worldFailures: 0, worldPrompt: workspaces.worldPrompt, worldAt: now.toISOString(), diceRecent });
    applyWorld(out, now, since, dueLater, following);
    return out;
  }

  // What the world wrote, put where it belongs. A time it gives for what already happened falls between its
  // last turn and now; a time for what comes later is the next time that clock comes round. Someone speaking to him
  // there and then is the exception: he hears it when his turn comes, right after this step, so it is put at this
  // moment, a second or so before his answer (which carries this moment too), in the order written. Otherwise his
  // answer looks as if it kept them waiting (12/29: a knock the 13:04 step put at 12:47, answered at 13:04; atsumu did
  // the same on 10/19). After a long gap (the server was down) an old one keeps its time.
  function applyWorld(out, now, since, dueLater, following = false) {
    const tz = zone(), iso = now.toISOString();
    const past = t => {
      const at = t && lastTime(t, now, tz);
      return at && (!since || at >= new Date(since)) ? at.toISOString() : iso;
    };
    const heard = out.around.filter(a => a.toHim && now - new Date(past(a.time)) <= HEARD_WINDOW_MS);
    const aroundAt = a => (heard.includes(a) ? new Date(now.getTime() - (heard.length - heard.indexOf(a)) * 1000).toISOString() : past(a.time));
    if (out.link && out.link !== link()) {
      setState({ link: out.link });
      log.info?.(`[round] his phone now reaches ${{ open: 'everyone', cut: 'nothing', her: 'only her' }[out.link]}`);
      // Taken across: a meeting that is on ends there, an invitation still open lapses. He knows why.
      if (out.link !== 'open') {
        for (const m of meetings()) {
          if (m.status === 'on') endMeeting(m.id, 'world', { himKnows: 'ended' });
          else if (OPEN.has(m.status)) updateMeeting(m.id, x => ({ ...x, status: 'lapsed', himKnows: 'lapsed' }));
        }
      }
    }
    const phone = link();
    const entries = [
      ...out.around.map(a => ({ at: aroundAt(a), kind: 'around', who: a.who, text: a.text, toHim: a.toHim, ...(a.toHim && following ? { followUp: true } : {}), ...(a.importance ? { importance: a.importance } : {}), deliveredAt: null })),
      ...out.offstage.map(o => ({ at: iso, kind: 'offstage', who: o.who, text: o.text, ...(o.importance ? { importance: o.importance } : {}), deliveredAt: null })),
      ...(phone === 'open' ? out.toHim.map(m => ({ at: past(m.time), kind: 'to_him', from: m.from, text: m.text, waits: m.waits, ...(m.importance ? { importance: m.importance } : {}), deliveredAt: null })) : []),
    ].sort((a, b) => a.at.localeCompare(b.at));
    if (out.toHim.length && phone !== 'open') log.info?.(`[round] ${out.toHim.length} message(s) to his phone dropped: it reaches ${phone === 'cut' ? 'nothing' : 'only her'}`);
    appendWorld(entries);
    if (out.toHer.length) {
      const mails = out.toHer.map(m => {
        const at = m.time ? nextTime(m.time, now, tz) : null;
        const soon = !at || at - now > 26 * 60 * MIN || at - now < 2 * MIN;
        return { id: newId(), from: m.from, to: 'her', subject: m.subject, text: m.text, date: (soon ? now : at).toISOString(), sentAt: soon ? iso : null, readAt: null };
      });
      store.update('mails', list => [...list, ...mails]);
      for (const m of mails.filter(x => x.sentAt)) events.emit('mail', m);
    }
    const done = new Set(dueLater.map(l => l.id));
    const later = out.later.map(l => ({ id: newId(), at: nextTime(l.time, now, tz).toISOString(), who: l.who, place: l.place, text: l.text, toHim: l.toHim, status: 'pending' }));
    if (done.size || later.length) {
      const keepUntil = now.getTime() - 7 * 1440 * MIN;
      store.update('scheduled', list => [...list.map(l => (done.has(l.id) ? { ...l, status: 'done' } : l)), ...later].filter(l => l.status !== 'done' || new Date(l.at) > keepUntil));
    }
    if (out.settled.length) store.update('ledger', list => [...list, ...out.settled.map(x => ({ at: iso, ...x }))]);
  }

  async function round(kind) {
    events.emit('round', { running: true, kind });
    const now = new Date();
    let stage = 'world';
    try {
      const awayAtStart = away();
      const worldStale = !state().worldAt || now - new Date(state().worldAt) > config.meetWorldEveryMs;
      if (kind === 'heartbeat' || kind === 'world' || (kind === 'meet' && activeMeeting() && worldStale)) {
        const following = followDue && kind !== 'meet';
        followDue = false;
        let out = null;
        try {
          out = await worldStep(now, following);
        } catch (error) {
          // His own turn (waking up, a stretch with her) does not wait on the world: it goes on with what the world wrote
          // before, and the world tries again on its own later, not right away. Only the world's own step ends here.
          if (kind === 'world') throw error;
          followDue = following;
          worldTriedAt = Date.now();
          log.error?.(`[round] world failed: ${error.message}; the ${kind} goes on without it`);
          if (!LIMIT_ERROR.test(error.message) && state().worldConversation) setState({ worldFailures: (state().worldFailures || 0) + 1 });
        }
        // Someone here speaking to him, or a message on a phone he can look at, is his turn now; anything else waits for his next one.
        const reached = out && (out.around.some(a => a.toHim) || (out.toHim.length && link() === 'open' && !away()));
        if (kind === 'world' && !reached && !(waitingForHim() && !holding())) {
          log.info?.(`[round] world: ${out.toHer.length} mail(s) to her, nothing reached him`);
          setState({ lastError: null });
          return;
        }
      }
      stage = 'him';
      const phone = link();
      const renew = renewing('him');
      if (renew) log.info?.(`[round] new conversation for him (context ${state().himContext}, failures ${state().himFailures}, card or notes ${state().himPrompt === workspaces.himPrompt ? 'unchanged' : 'changed'})`);
      const conversationId = renew ? null : state().himConversation;
      // Across and before his first game is through, nothing of hers reaches him: it waits.
      const newMessages = phone === 'cut' ? [] : unseen();
      const herMails = phone === 'cut' ? [] : unseenMails();
      const worldLog = store.get('worldLog');
      const pendingAround = worldLog.filter(w => (!w.kind || w.kind === 'around') && !w.deliveredAt);
      // Other people's messages wait while his phone is away, like hers.
      const pendingPhone = awayAtStart ? [] : worldLog.filter(w => w.kind === 'to_him' && !w.deliveredAt);
      const tz = zone();
      const happening = pendingAround.map(w => (w.kind ? `${clock(new Date(w.at), tz)} ${w.text}${w.toHim ? '（あなたに）' : ''}` : w.text)).join('\n');
      const received = pendingPhone.map(w => `${clock(new Date(w.at), tz)} ${w.from}「${w.text}」`).join('\n');
      // What comes back to him on its own: what surfaces at the start of a new stretch of conversation (Ombre's breath, the way
      // its author has a conversation begin, and atsumu did). Anything else he remembers when he tries to (his `recall`, below).
      let memories = '';
      if (memory?.enabled && !conversationId) memories = mergeMemories(await memory.surface());
      // 「相见」: an invitation of hers (through the app, so not while his phone is away), what came of invitations,
      // and the meeting itself with what she wrote since his last stretch. Remembered as shown, so that what
      // changes during his turn is told next time.
      const shownInvite = phone === 'cut' || awayAtStart ? null : invitationForHim();
      const news = [...(phone === 'cut' || awayAtStart ? [] : appNews()), ...endedNews()];
      const meetingNow = activeMeeting();
      const herLines = herNewLines(meetingNow);
      const opening = Boolean(meetingNow && meetingNow.himKnows !== 'on');
      const shown = [...(shownInvite ? [[shownInvite.id, shownInvite.status]] : []), ...news.map(m => [m.id, m.status]), ...(meetingNow ? [[meetingNow.id, 'on']] : [])];
      const meetingText = himMeetingBlock({ now, tz, invite: shownInvite, invitePending: Boolean(shownInvite?.himKnows), news, meeting: meetingNow, herLines, opening });
      const weatherNow = weather?.enabled ? await weather.himLine(now, tz) : '';
      // The time he gave in `later` has come: this turn is the one he left it for (not while she is with him).
      const laterAt = state().laterAt;
      const laterCame = !meetingNow && laterAt && new Date(laterAt) <= now ? laterAt : null;
      const prompt = himTurn({
        now, tz, lastRoundAt: state().lastRoundAt, newMessages, herMails, weather: weatherNow, weatherPlace: config.weatherPlace,
        happening, received, phoneNote: PHONE_NOTE[phone] || '',
        lastStatus: store.get('presence').at(-1),
        recap: conversationId ? '' : recap(now),
        memories, meeting: meetingText, later: laterCame ? clock(new Date(laterCame), tz) : '',
      });
      let result = await runtime.run({
        workspace: workspaces.him, agent: workspaces.himAgent, prompt, conversationId,
        schemaFile: workspaces.himSchema, settingsFile: workspaces.settingsFile, model: config.modelHim,
      });
      let out = cleanHimOutput(result.structured);
      // He tried to remember something first (in atsumu he searched his memory himself): what comes back is given to him in the
      // same conversation, and what he writes then is the turn. Once a turn.
      let recalled = '';
      if (memory?.enabled && out.recall) {
        const back = await memory.recall(out.recall);
        recalled = `recalls ${back ? back.split(/\n\s*\n/).filter(Boolean).length : 0}`;
        const again = await runtime.run({
          workspace: workspaces.him, agent: workspaces.himAgent, prompt: himRecallTurn({ query: out.recall, memories: back }),
          conversationId: result.conversationId || conversationId,
          schemaFile: workspaces.himSchema, settingsFile: workspaces.settingsFile, model: config.modelHim,
        });
        result = { ...again, conversationId: again.conversationId || result.conversationId || conversationId };
        out = cleanHimOutput(again.structured);
      }
      const started = !conversationId;
      // Saying something out loud to someone there, or sending them a message: the world answers soon, a few times in a row at most.
      const talking = out.say.length || (phone === 'open' && out.send.length);
      const talkChain = talking ? (state().talkChain || 0) + 1 : 0;
      // Someone here spoke to him and he said nothing back out loud: a few minutes on, the world steps again and they do
      // one thing about it, once (atsumu 10/12); what they do then is not followed up again. Not in a meeting, which
      // steps the world itself.
      const leftWaiting = !meetingNow && !out.say.length && pendingAround.some(w => w.toHim && !w.followUp);
      setState({
        himConversation: result.conversationId || conversationId,
        himContext: result.usage?.input_tokens || 0,
        himFailures: 0,
        himPrompt: workspaces.himPrompt,
        himSessions: (state().himSessions || 0) + (started ? 1 : 0),
        himRenewedAt: renew ? now.toISOString() : state().himRenewedAt,
        seenUserUntil: newMessages.at(-1)?.date || state().seenUserUntil,
        seenMailUntil: herMails.at(-1)?.date || state().seenMailUntil,
        lastRoundAt: now.toISOString(),
        lastError: null,
        lastUsage: result.usage || null,
        nextWakeAt: wakeFromUntil(out.status?.until, now, tz).toISOString(),
        talkChain,
        // A new time replaces the one he had; the one whose turn this is is done; one still ahead stands.
        laterAt: out.later ? laterFrom(out.later, now, tz).toISOString() : laterCame ? null : state().laterAt || null,
      });
      for (const [id, status] of shown) updateMeeting(id, m => ({ ...m, himKnows: status, ...(status === 'on' ? { himSeenUntil: herLines.at(-1)?.at || m.himSeenUntil || null } : {}) }));
      const meetingNote = applyMeeting(out, { now, tz, shownInvite, phone, around: meetingNow ? pendingAround.map(w => `${clock(new Date(w.at), tz)} ${w.text}`) : [] });
      const given = new Set([...pendingAround, ...pendingPhone].map(w => `${w.kind}\0${w.at}\0${w.text}`));
      if (given.size) store.update('worldLog', list => list.map(w => (!w.deliveredAt && given.has(`${w.kind}\0${w.at}\0${w.text}`) ? { ...w, deliveredAt: now.toISOString() } : w)));
      const said = out.say.map(x => ({ at: now.toISOString(), kind: 'said', to: x.to, text: x.text, deliveredAt: now.toISOString() }));
      const sent = phone === 'open' ? out.send.map(x => ({ at: now.toISOString(), kind: 'sent', to: x.to, text: x.text, deliveredAt: now.toISOString() })) : [];
      appendWorld([...said, ...sent]);
      // While his phone reaches nothing, what he writes on it stays with him: no status, photo, message or mail reaches her.
      // Across and before his first game is through, nothing he sends reaches her (messages, voice notes, mail, word photos); where he
      // is and his inner voice still show on her page as usual: he does not send her those.
      const hidden = phone === 'cut';
      if (out.status) applyStatus(out.status);
      if (out.wordPhoto) {
        const photo = { id: newId(), side: out.status?.side || store.get('presence').at(-1)?.side || 'here', ...out.wordPhoto, at: new Date().toISOString(), ...(hidden ? { hidden: true } : {}) };
        store.update('wordPhotos', list => [...list, photo]);
        if (!hidden) events.emit('word-photo', photo);
      }
      const dropped = hidden ? out.messages.length + (out.mail ? 1 : 0) + (out.voiceNote ? 1 : 0) : 0;
      // A voice message goes after his messages; its sound is made while they go out. If the sound cannot be made, his words still go, as text.
      const noteId = out.voiceNote && !hidden && tts?.enabled ? newId() : null;
      const sound = noteId ? tts.synthesize(out.voiceNote).catch(error => { log.warn?.(`[voice] ${error.message}`); return null; }) : null;
      // His inner voice for this turn, tied to the messages it led to, so a tap on one of them finds it. Before them, so it is there when they arrive.
      const messageIds = hidden ? [] : [...out.messages.map(() => newId()), ...(noteId ? [noteId] : [])];
      if (out.voice) {
        const voice = { id: newId(), at: new Date().toISOString(), kind, side: out.status?.side || store.get('presence').at(-1)?.side || 'here', place: out.status?.place || store.get('presence').at(-1)?.place || '', text: out.voice, messageIds };
        store.update('voices', list => [...list, voice].slice(-2000));
        events.emit('voice', voice);
      }
      if (!hidden) {
        // She sees him typing only now, as his messages go out, not while he read and thought.
        if (out.messages.length || noteId) { typing = true; events.emit('round', { running: true, kind, typing: true }); }
        const used = []; // when anyone there could see him on his phone
        for (const [i, text] of out.messages.entries()) {
          await delay(Math.min(4000, 700 + text.length * 35));
          const message = { id: messageIds[i], role: 'assistant', text, date: new Date().toISOString() };
          store.update('messages', list => [...list, message]);
          events.emit('message', message);
          if (!i) used.push({ at: message.date, what: 'type' });
        }
        if (noteId) {
          await delay(Math.min(4000, 700 + out.voiceNote.length * 35));
          const made = await sound;
          let audio = null;
          try { audio = made ? tts.keep(noteId, made) : null; } catch (error) { log.warn?.(`[voice] not kept: ${error.message}`); }
          const message = { id: noteId, role: 'assistant', text: out.voiceNote, date: new Date().toISOString(), ...(audio ? { audio } : {}) };
          store.update('messages', list => [...list, message]);
          events.emit('message', message);
          used.push({ at: message.date, what: 'voice' });
        }
        if (typing) { typing = false; events.emit('round', { running: true, kind, typing: false }); }
        if (out.mail) {
          const at = new Date().toISOString();
          const mail = { id: newId(), from: 'him', to: 'her', ...out.mail, date: at, sentAt: at, readAt: null };
          store.update('mails', list => [...list, mail]);
          events.emit('mail', mail);
          used.push({ at, what: 'mail' });
        }
        // The people there see him on his phone, never what is on it: the world's next step is told when.
        if (used.length) setState({ phoneUse: [...(state().phoneUse || []), ...used].slice(-40) });
      }
      // Saved in the background: Ombre tags each memory with a model call, which can take a while.
      if (out.keep.length && memory?.enabled) memory.keep(out.keep, stamp(now, tz).replace(/\s?\d{2}:\d{2}$/, '')).catch(() => {});
      if (out.say.length) clearTimeout(waitTimer);
      if (leftWaiting && config.waitFollowMs && config.heartbeat && !stopped) {
        clearTimeout(waitTimer);
        waitTimer = setTimeout(() => { followDue = true; enqueue('world'); }, config.waitFollowMs);
      }
      clearTimeout(talkTimer);
      if (talkChain && talkChain <= config.talkChainMax && config.heartbeat && !stopped) {
        // Words out loud are answered in a minute; a message from his phone reaches them a little later, like her mail, and when they answer is theirs.
        if (out.say.length) talkTimer = setTimeout(() => enqueue('heartbeat'), config.talkFollowMs);
        else { clearTimeout(mailTimer); mailTimer = setTimeout(() => enqueue('world'), config.worldMailDelayMs); }
      }
      retried = false;
      const extras = [
        noteId ? 'a voice note' : '', out.mail && !hidden ? 'a mail' : '', out.later ? `later ${out.later}` : '', out.say.length ? `says ${out.say.length}` : '', sent.length ? `sends ${sent.length}` : '', leftWaiting ? 'leaves someone waiting' : '',
        dropped ? `${dropped} not delivered (phone reaches nothing)` : '', out.keep.length ? `keeps ${out.keep.length}` : '', recalled, meetingNote,
      ].filter(Boolean);
      log.info?.(`[round] ${kind}: ${hidden ? 0 : out.messages.length} message(s)${extras.length ? `, ${extras.join(', ')}` : ''}, next ${state().nextWakeAt}`);
    } catch (error) {
      log.error?.(`[round] ${kind} failed: ${error.message}`);
      const patch = { lastError: { at: now.toISOString(), kind, message: error.message.slice(0, 500) } };
      if (!LIMIT_ERROR.test(error.message) && state()[`${stage}Conversation`]) patch[`${stage}Failures`] = (state()[`${stage}Failures`] || 0) + 1;
      if (kind === 'heartbeat') patch.nextWakeAt = new Date(Date.now() + 15 * MIN).toISOString();
      // His later turn failed: it comes again in a while, not over and over.
      if (kind === 'later' && laterDue()) patch.laterAt = new Date(Date.now() + 15 * MIN).toISOString();
      setState(patch);
      if (kind === 'reply' && !retried) {
        retried = true;
        clearTimeout(retryTimer);
        if (!stopped) retryTimer = setTimeout(() => enqueue('reply'), MIN);
      }
    }
  }

  // What he wrote about meeting, put where it belongs. Returns a few words for the log.
  function applyMeeting(out, { now, tz, shownInvite, phone, around }) {
    const iso = now.toISOString(), notes = [];
    if (shownInvite && out.invitationReply) {
      const { accept, words } = out.invitationReply;
      const soon = new Date(shownInvite.at) - now < 5 * MIN;
      const status = !accept ? 'declined' : soon ? 'on' : 'set';
      updateMeeting(shownInvite.id, m => (m.status !== 'invited' ? m : {
        ...m, status, himKnows: status, reply: { text: words, at: iso },
        ...(status === 'on' ? { startedAt: iso, himSeenUntil: iso } : {}),
      }));
      notes.push(`invitation ${status === 'declined' ? 'declined' : status === 'on' ? 'accepted, meeting now' : 'accepted for later'}`);
    }
    const meeting = activeMeeting();
    const lines = out.meeting?.lines || [];
    if (meeting && lines.length) {
      const entry = { id: newId(), at: iso, who: 'him', lines, around };
      updateMeeting(meeting.id, m => ({ ...m, entries: [...m.entries, entry] }));
      // The people there hear what he says to her.
      appendWorld(lines.filter(l => l.kind === 'say').map(l => ({ at: iso, kind: 'said', to: '彼女', text: l.text, meeting: meeting.id, deliveredAt: iso })));
      notes.push(`meeting ${lines.length} line(s)`);
    } else if (lines.length) notes.push('meeting lines dropped (no meeting on)');
    if (meeting && out.meeting?.end) { endMeeting(meeting.id, 'him', { himKnows: 'ended' }); notes.push('he ends the meeting'); }
    if (out.inviteHer) {
      if (openInvitation() || activeMeeting() || phone !== 'open') notes.push('invitation dropped (one is open, a meeting is on, or he is across)');
      else {
        const at = out.inviteHer.time ? nextTime(out.inviteHer.time, now, tz) : now;
        const m = { id: newId(), from: 'him', status: 'invited', himKnows: 'invited', place: out.inviteHer.place, scene: out.inviteHer.scene, words: out.inviteHer.words, at: (at || now).toISOString(), createdAt: iso, entries: [] };
        store.update('meetings', list => [...list, m].slice(-200));
        events.emit('meeting', meetingForHer(m));
        notes.push('invites her');
      }
    }
    return notes.join(', ');
  }

  function endMeeting(id, by, extra = {}) {
    const at = new Date().toISOString();
    const m = updateMeeting(id, x => (x.status === 'on' || x.status === 'set' ? { ...x, status: 'ended', endedAt: at, endedBy: by, ...extra } : x));
    if (!m || m.endedAt !== at) return;
    log.info?.(`[round] meeting at ${m.place} ended (${by})`);
    // A meeting that ended without him reaches him now; his own time moves him on again.
    if (m.himKnows && m.himKnows !== 'ended') scheduleMeet(soonMs());
    scheduleWake();
  }

  function applyStatus(status, hidden = false) {
    const at = new Date().toISOString();
    const last = store.get('presence').at(-1);
    const same = last && last.side === status.side && last.place === status.place && last.doing === status.doing && Boolean(last.hidden) === hidden;
    if (same) {
      store.update('presence', list => list.map((p, i) => (i === list.length - 1 ? { ...p, until: status.until, phone: status.phone } : p)));
      return;
    }
    const entry = { ...status, at, ...(hidden ? { hidden: true } : {}) };
    store.update('presence', list => [...list, entry].slice(-500));
    if (!hidden) events.emit('presence', entry);
  }

  return {
    events,
    get running() {
      return running;
    },
    // His messages are going out right now.
    get typing() {
      return typing;
    },
    start() {
      stopped = false;
      if (waitingForHim() && !holding()) scheduleReply(2000);
      if (meetPending()) scheduleMeet(2000);
      if (config.heartbeat && !state().nextWakeAt) setState({ nextWakeAt: new Date(Date.now() + 5000).toISOString() });
      scheduleWake();
      scheduleLater();
      worldMemory?.embedSoon(memoryLines(), 5000);
      clearInterval(ticker);
      ticker = setInterval(tick, config.tickMs);
      ticker.unref?.();
      tick();
    },
    stop() {
      stopped = true;
      for (const t of [replyTimer, wakeTimer, retryTimer, talkTimer, mailTimer, meetTimer, waitTimer, laterTimer]) clearTimeout(t);
      clearInterval(ticker);
    },
    addUserMessage(text, clientId) {
      const clean = clip(text, 3000);
      if (!clean) throw new Error('empty message');
      const existing = clientId && store.get('messages').find(m => m.id === clientId);
      if (existing) return existing;
      const message = { id: clientId && /^[\w-]{8,100}$/.test(clientId) ? clientId : newId(), role: 'user', text: clean, date: new Date().toISOString() };
      store.update('messages', list => [...list, message]);
      events.emit('message', message);
      if (link() === 'cut') log.info?.('[round] she wrote while his phone reaches nothing; it waits');
      else if (away()) log.info?.(`[round] she wrote while his phone is away; he reads it at ${state().nextWakeAt}`);
      else scheduleReply();
      return message;
    },
    // Her mail: to him, or back to someone here who wrote to her.
    addUserMail({ to, subject, text, replyTo, id } = {}) {
      const body = clip(text, 10000), target = to === 'him' ? 'him' : clip(to, 60);
      if (!body) throw new Error('empty mail');
      if (target !== 'him' && !senders().has(target)) throw new Error('unknown recipient');
      const existing = id && store.get('mails').find(m => m.id === id);
      if (existing) return existing;
      const date = new Date().toISOString();
      const mail = { id: id && /^[\w-]{8,100}$/.test(id) ? id : newId(), from: 'her', to: target, subject: clip(subject, 120), text: body, date, sentAt: date, readAt: date, replyTo: clip(replyTo, 100) || null };
      store.update('mails', list => [...list, mail]);
      events.emit('mail', mail);
      if (target === 'him') {
        if (holding()) log.info?.('[round] she mailed him while his phone is away or reaches nothing; it waits');
        else scheduleReply();
      } else if (!stopped) {
        clearTimeout(mailTimer);
        mailTimer = setTimeout(() => enqueue('world'), config.worldMailDelayMs);
      }
      return mail;
    },
    markMailRead(ids = []) {
      const set = new Set(ids.map(String)), at = new Date().toISOString();
      let n = 0;
      store.update('mails', list => list.map(m => (set.has(m.id) && m.to === 'her' && !m.readAt ? (n++, { ...m, readAt: at }) : m)));
      return n;
    },
    // What she can see of the mail: what was sent to her, and what she sent.
    mailsForHer() {
      return store.get('mails').filter(m => (m.to === 'her' && m.sentAt) || m.from === 'her');
    },
    // 「相见」 from her side.
    meetingsForHer() {
      return meetings().slice(-60).map(meetingForHer);
    },
    // Her invitation: where, what they would do there, her words, and when (now, or a time within two days).
    inviteHim({ place, scene, words, at } = {}) {
      const p = clip(place, 80);
      if (!p) throw new Error('empty place');
      if (link() !== 'open') throw new Error('he is across');
      if (openInvitation() || activeMeeting()) throw new Error('one is already open');
      const now = Date.now(), when = at ? new Date(at) : new Date(now);
      if (Number.isNaN(when.getTime()) || when - now > 48 * 60 * MIN) throw new Error('bad time');
      const m = { id: newId(), from: 'her', status: 'invited', place: p, scene: clip(scene, 400), words: clip(words, 1000), at: new Date(Math.max(now, when.getTime())).toISOString(), createdAt: new Date(now).toISOString(), entries: [] };
      store.update('meetings', list => [...list, m].slice(-200));
      events.emit('meeting', meetingForHer(m));
      if (holding()) log.info?.('[round] she invited him while his phone is away; it waits');
      else scheduleReply();
      return meetingForHer(m);
    },
    // Her answer to his invitation. Yes for now (or once its time has come) means she is there.
    answerInvitation(id, { accept, words } = {}) {
      const m = meetings().find(x => x.id === id);
      if (!m || m.from !== 'him' || m.status !== 'invited') throw new Error('no such invitation');
      const iso = new Date().toISOString(), soon = new Date(m.at) - Date.now() < 5 * MIN;
      const status = !accept ? 'declined' : soon ? 'on' : 'set';
      const next = updateMeeting(id, x => ({ ...x, status, reply: { text: clip(words, 1000), at: iso }, ...(status === 'on' ? { startedAt: iso } : {}) }));
      if (status === 'on') { clearTimeout(wakeTimer); scheduleMeet(soonMs()); } else if (!holding()) scheduleReply();
      return meetingForHer(next);
    },
    // She goes to a meeting that was set for later, once its time has come (a few minutes early is fine).
    arrive(id) {
      const m = meetings().find(x => x.id === id);
      if (!m || m.status !== 'set') throw new Error('no such meeting');
      if (new Date(m.at) - Date.now() > 10 * MIN) throw new Error('not yet');
      if (link() !== 'open') throw new Error('he is across');
      const next = updateMeeting(id, x => ({ ...x, status: 'on', startedAt: new Date().toISOString() }));
      clearTimeout(wakeTimer);
      scheduleMeet(soonMs());
      return meetingForHer(next);
    },
    // What she says and does in the meeting, as she writes it.
    meetingSay(id, text, clientId) {
      const m = activeMeeting(), clean = clip(text, 2000);
      if (!m || m.id !== id) throw new Error('no meeting on');
      if (!clean) throw new Error('empty');
      const existing = clientId && m.entries.find(e => e.id === clientId);
      if (existing) return existing;
      const entry = { id: clientId && /^[\w-]{8,100}$/.test(clientId) ? clientId : newId(), at: new Date().toISOString(), who: 'her', text: clean };
      updateMeeting(id, x => ({ ...x, entries: [...x.entries, entry] }));
      appendWorld([{ at: entry.at, kind: 'her', text: clean, meeting: id, deliveredAt: entry.at }]);
      scheduleMeet();
      return { id: entry.id, at: entry.at, who: 'her', text: clean };
    },
    // She leaves the meeting.
    leaveMeeting(id) {
      const m = activeMeeting();
      if (!m || m.id !== id) throw new Error('no meeting on');
      endMeeting(id, 'her');
      return meetingForHer(meetings().find(x => x.id === id));
    },
    // She takes back her invitation, or cancels a meeting set for later.
    withdrawInvitation(id) {
      const m = meetings().find(x => x.id === id);
      if (!m || !(m.status === 'set' || (m.status === 'invited' && m.from === 'her'))) throw new Error('nothing to take back');
      const next = updateMeeting(id, x => ({ ...x, status: 'withdrawn' }));
      if (next.himKnows && !holding()) scheduleReply();
      return meetingForHer(next);
    },
    // What she can see of the world, the last 500 lines: offstage stays out.
    worldForHer() {
      return store.get('worldLog').filter(seenByHim).slice(-500).map(forHer);
    },
    // The page reports that she is typing: a reply that is due waits a little longer.
    noteTyping() {
      lastTypingAt = Date.now();
    },
    // His phone is away (his last status said so and his time has not come).
    get away() {
      return away();
    },
    get link() {
      return link();
    },
    // The page reports her phone's time zone; his clock follows it. Returns true when it changed.
    setTimeZone(tz) {
      if (!validZone(tz) || tz === state().timeZone) return false;
      setState({ timeZone: tz });
      log.info?.(`[clock] her time zone is now ${tz}`);
      return true;
    },
    get timeZone() {
      return zone();
    },
    runNow(kind = 'heartbeat') {
      enqueue(kind);
    },
    tick,
    idle() {
      return new Promise(resolve => {
        const check = () => (!running && !queue.size ? resolve() : setTimeout(check, 20));
        check();
      });
    },
  };
}
