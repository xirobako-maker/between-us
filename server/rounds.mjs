// The round engine. Turns:
//   reply     — she wrote (a message, or a mail to him); once she has stopped sending and typing for a moment he
//               gets a turn, unless his status says his phone is away (her messages wait for the heartbeat at his
//               `until`) or his phone reaches nothing (across, before his first game is through).
//   heartbeat — the time he gave in `status.until` has come, or something the world set for later comes to him,
//               or he has just said something out loud to someone there: the world takes a step first, then he does.
//   world     — she wrote a mail to someone here: the world takes a step; he follows only if it reached him.
// One turn at a time. Whatever arrives during a turn waits for the next one.
import { EventEmitter } from 'node:events';
import { newId } from './store.mjs';
import { himTurn, worldTurn, recapBlock, worldRecordLine, mailLine } from './prompts.mjs';
import { clampImportance, entryId as entryKey } from './world-memory.mjs';
import { nextTime, lastTime, validZone, stamp, clock } from './time.mjs';

const MIN = 60_000;
const RECAP_MESSAGES = 40, RECAP_CHARS = 8000;
const WORLD_RECORD = 30, LEDGER_SHOWN = 80, MAILS_SHOWN = 12, WORLD_LOG_KEPT = 1000;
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
  return { messages, status, wordPhoto, keep, say, send, mail };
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

export function createEngine({ config, store, runtime, workspaces, memory = null, worldMemory = null, log = console, delay = ms => new Promise(r => setTimeout(r, ms)) }) {
  const events = new EventEmitter();
  let running = false, stopped = false, replyTimer = null, wakeTimer = null, retryTimer = null, talkTimer = null, mailTimer = null, ticker = null, retried = false;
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
  const seenByHim = w => w.kind !== 'offstage';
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
  const waitingForHim = () => unseen().length + unseenMails().length;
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
    if (!messages.length && !statuses.length && !world.length && !photos.length) return '';
    return recapBlock({ now, tz: zone(), messages, statuses, world, photos });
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

  function scheduleWake() {
    clearTimeout(wakeTimer);
    const at = state().nextWakeAt;
    if (stopped || !config.heartbeat || !at) return;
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
        const kind = queue.has('heartbeat') ? 'heartbeat' : queue.has('reply') ? 'reply' : 'world';
        queue.delete(kind);
        if (kind === 'heartbeat') { queue.delete('reply'); queue.delete('world'); } // all of it rides along with the heartbeat
        if (kind === 'reply' && (!waitingForHim() || holding())) continue;
        await round(kind);
      }
    } finally {
      running = false;
      events.emit('round', { running: false, error: state().lastError });
      if (waitingForHim() && !holding()) scheduleReply(1500);
      scheduleWake();
    }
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
    const coming = store.get('scheduled').filter(l => l.status === 'pending' && l.toHim && new Date(l.at) <= now);
    if (coming.length && config.heartbeat) {
      const ids = new Set(coming.map(l => l.id));
      store.update('scheduled', list => list.map(l => (ids.has(l.id) ? { ...l, status: 'woke' } : l)));
      log.info?.(`[round] something set for ${coming.map(l => clock(new Date(l.at), zone())).join(', ')} comes to him`);
      enqueue('heartbeat');
    }
  }

  async function worldStep(now) {
    const s = state(), since = s.worldAt;
    const presence = store.get('presence'), worldLog = store.get('worldLog');
    // His words carry the time of the round they came from, the same instant the world stepped at, so that instant counts as new.
    const fresh = w => !since || w.at >= since;
    const said = worldLog.filter(w => w.kind === 'said' && fresh(w));
    const sent = worldLog.filter(w => w.kind === 'sent' && fresh(w));
    const record = worldLog.filter(w => !((w.kind === 'said' || w.kind === 'sent') && fresh(w))).slice(-WORLD_RECORD);
    const mails = store.get('mails').filter(m => (m.from === 'her' && m.to !== 'him') || (m.to === 'her' && m.from !== 'him' && m.sentAt)).slice(-MAILS_SHOWN);
    const scheduled = store.get('scheduled').filter(l => l.status !== 'done');
    const dueLater = scheduled.filter(l => new Date(l.at) <= now), aheadLater = scheduled.filter(l => new Date(l.at) > now);
    // What the people in this turn carry from before the record shown, and what the talk brings back (never blocks the turn).
    const shownIds = new Set([...record, ...said, ...sent].map(entryKey).concat(mails.map(m => m.id)));
    const remembered = worldMemory
      ? await worldMemory.forTurn({ lines: memoryLines(), shownIds, record, status: presence.at(-1), said, sent, dueLater, mails, now: now.getTime() })
        .catch(error => { log.warn?.(`[world memory] left out this turn: ${error.message}`); return null; })
      : null;
    const prompt = worldTurn({
      now, tz: zone(), lastWorldAt: since,
      lastStatus: presence.at(-1), earlierStatuses: presence.slice(-6, -1),
      said, sent, mails, dueLater, aheadLater,
      ledger: currentLedger(store.get('ledger')).slice(-LEDGER_SHOWN),
      link: link(), recentWorld: record, remembered,
    });
    const renew = renewing('world');
    if (renew) log.info?.(`[round] new conversation for the world (context ${s.worldContext}, failures ${s.worldFailures}, scripts or notes ${s.worldPrompt === workspaces.worldPrompt ? 'unchanged' : 'changed'})`);
    const conversationId = renew ? null : s.worldConversation;
    const result = await runtime.run({
      workspace: workspaces.world, agent: workspaces.worldAgent, prompt, conversationId,
      schemaFile: workspaces.worldSchema, settingsFile: workspaces.settingsFile, model: config.modelWorld,
    });
    const out = cleanWorldOutput(result.structured);
    setState({ worldConversation: result.conversationId || conversationId, worldContext: result.usage?.input_tokens || 0, worldFailures: 0, worldPrompt: workspaces.worldPrompt, worldAt: now.toISOString() });
    applyWorld(out, now, since, dueLater);
    return out;
  }

  // What the world wrote, put where it belongs. A time it gives for what already happened falls between its
  // last turn and now; a time for what comes later is the next time that clock comes round.
  function applyWorld(out, now, since, dueLater) {
    const tz = zone(), iso = now.toISOString();
    const past = t => {
      const at = t && lastTime(t, now, tz);
      return at && (!since || at >= new Date(since)) ? at.toISOString() : iso;
    };
    if (out.link && out.link !== link()) {
      setState({ link: out.link });
      log.info?.(`[round] his phone now reaches ${{ open: 'everyone', cut: 'nothing', her: 'only her' }[out.link]}`);
    }
    const phone = link();
    const entries = [
      ...out.around.map(a => ({ at: past(a.time), kind: 'around', who: a.who, text: a.text, toHim: a.toHim, ...(a.importance ? { importance: a.importance } : {}), deliveredAt: null })),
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
      if (kind === 'heartbeat' || kind === 'world') {
        const out = await worldStep(now);
        // Someone here speaking to him, or a message on a phone he can look at, is his turn now; anything else waits for his next one.
        const reached = out.around.some(a => a.toHim) || (out.toHim.length && link() === 'open' && !away());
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
      // What comes back to him: memories about what reached him this turn, and at the start of a new
      // stretch of conversation also what surfaces on its own.
      let memories = '';
      if (memory?.enabled) {
        const recalled = await memory.recall([...newMessages.map(m => m.text), ...herMails.map(m => m.text), happening, received].join('\n'));
        const surfaced = conversationId ? '' : await memory.surface();
        memories = [surfaced, recalled].filter(Boolean).join('\n\n');
      }
      const prompt = himTurn({
        now, tz, lastRoundAt: state().lastRoundAt, newMessages, herMails,
        happening, received, phoneNote: PHONE_NOTE[phone] || '',
        lastStatus: store.get('presence').at(-1),
        recap: conversationId ? '' : recap(now),
        memories,
      });
      const result = await runtime.run({
        workspace: workspaces.him, agent: workspaces.himAgent, prompt, conversationId,
        schemaFile: workspaces.himSchema, settingsFile: workspaces.settingsFile, model: config.modelHim,
      });
      const out = cleanHimOutput(result.structured);
      const started = !conversationId;
      // Saying something out loud to someone there, or sending them a message: the world answers soon, a few times in a row at most.
      const talking = out.say.length || (phone === 'open' && out.send.length);
      const talkChain = talking ? (state().talkChain || 0) + 1 : 0;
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
      });
      const given = new Set([...pendingAround, ...pendingPhone].map(w => `${w.kind}\0${w.at}\0${w.text}`));
      if (given.size) store.update('worldLog', list => list.map(w => (!w.deliveredAt && given.has(`${w.kind}\0${w.at}\0${w.text}`) ? { ...w, deliveredAt: now.toISOString() } : w)));
      const said = out.say.map(x => ({ at: now.toISOString(), kind: 'said', to: x.to, text: x.text, deliveredAt: now.toISOString() }));
      const sent = phone === 'open' ? out.send.map(x => ({ at: now.toISOString(), kind: 'sent', to: x.to, text: x.text, deliveredAt: now.toISOString() })) : [];
      appendWorld([...said, ...sent]);
      // While his phone reaches nothing, what he writes on it stays with him: no status, photo, message or mail reaches her.
      const hidden = phone === 'cut';
      if (out.status) applyStatus(out.status, hidden);
      if (out.wordPhoto) {
        const photo = { id: newId(), side: out.status?.side || store.get('presence').at(-1)?.side || 'here', ...out.wordPhoto, at: new Date().toISOString(), ...(hidden ? { hidden: true } : {}) };
        store.update('wordPhotos', list => [...list, photo]);
        if (!hidden) events.emit('word-photo', photo);
      }
      const dropped = hidden ? out.messages.length + (out.mail ? 1 : 0) : 0;
      if (!hidden) {
        for (const [i, text] of out.messages.entries()) {
          if (i) await delay(Math.min(4000, 700 + text.length * 35));
          const message = { id: newId(), role: 'assistant', text, date: new Date().toISOString() };
          store.update('messages', list => [...list, message]);
          events.emit('message', message);
        }
        if (out.mail) {
          const at = new Date().toISOString();
          const mail = { id: newId(), from: 'him', to: 'her', ...out.mail, date: at, sentAt: at, readAt: null };
          store.update('mails', list => [...list, mail]);
          events.emit('mail', mail);
        }
      }
      // Saved in the background: Ombre tags each memory with a model call, which can take a while.
      if (out.keep.length && memory?.enabled) memory.keep(out.keep, stamp(now, tz).replace(/\s?\d{2}:\d{2}$/, '')).catch(() => {});
      clearTimeout(talkTimer);
      if (talkChain && talkChain <= config.talkChainMax && config.heartbeat && !stopped) {
        // Words out loud are answered in a minute; a message from his phone reaches them a little later, like her mail, and when they answer is theirs.
        if (out.say.length) talkTimer = setTimeout(() => enqueue('heartbeat'), config.talkFollowMs);
        else { clearTimeout(mailTimer); mailTimer = setTimeout(() => enqueue('world'), config.worldMailDelayMs); }
      }
      retried = false;
      const extras = [
        out.mail && !hidden ? 'a mail' : '', out.say.length ? `says ${out.say.length}` : '', sent.length ? `sends ${sent.length}` : '',
        dropped ? `${dropped} not delivered (phone reaches nothing)` : '', out.keep.length ? `keeps ${out.keep.length}` : '',
      ].filter(Boolean);
      log.info?.(`[round] ${kind}: ${hidden ? 0 : out.messages.length} message(s)${extras.length ? `, ${extras.join(', ')}` : ''}, next ${state().nextWakeAt}`);
    } catch (error) {
      log.error?.(`[round] ${kind} failed: ${error.message}`);
      const patch = { lastError: { at: now.toISOString(), kind, message: error.message.slice(0, 500) } };
      if (!LIMIT_ERROR.test(error.message) && state()[`${stage}Conversation`]) patch[`${stage}Failures`] = (state()[`${stage}Failures`] || 0) + 1;
      if (kind === 'heartbeat') patch.nextWakeAt = new Date(Date.now() + 15 * MIN).toISOString();
      setState(patch);
      if (kind === 'reply' && !retried) {
        retried = true;
        clearTimeout(retryTimer);
        if (!stopped) retryTimer = setTimeout(() => enqueue('reply'), MIN);
      }
    }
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
    start() {
      stopped = false;
      if (waitingForHim() && !holding()) scheduleReply(2000);
      if (config.heartbeat && !state().nextWakeAt) setState({ nextWakeAt: new Date(Date.now() + 5000).toISOString() });
      scheduleWake();
      worldMemory?.embedSoon(memoryLines(), 5000);
      clearInterval(ticker);
      ticker = setInterval(tick, config.tickMs);
      ticker.unref?.();
      tick();
    },
    stop() {
      stopped = true;
      for (const t of [replyTimer, wakeTimer, retryTimer, talkTimer, mailTimer]) clearTimeout(t);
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
