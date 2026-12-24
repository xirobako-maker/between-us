// The round engine. Two kinds of turn:
//   reply     — she wrote; once she has stopped sending and typing for a moment he gets a turn, unless his
//               status says his phone is away: then her messages wait for the heartbeat at his `until`.
//   heartbeat — the time he gave in `status.until` has come; the world takes a step first, then he does.
// One turn at a time. Whatever arrives during a turn waits for the next one.
import { EventEmitter } from 'node:events';
import { newId } from './store.mjs';
import { himTurn, worldTurn, recapBlock } from './prompts.mjs';
import { nextTime, validZone, stamp } from './time.mjs';

const MIN = 60_000;
const RECAP_MESSAGES = 40, RECAP_CHARS = 8000;
// Quota and rate limits are not the conversation's fault: they do not count towards a renewal.
const LIMIT_ERROR = /quota|rate.?limit|resource.?exhausted|\b429\b|usage limit/i;
const clip = (value, max) => (typeof value === 'string' ? value.trim().slice(0, max) : '');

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
  return { messages, status, wordPhoto, keep };
}

// When his next turn comes, from the "HH:MM" he gave. A time just passed means "now-ish", not tomorrow.
export function wakeFromUntil(until, now = new Date(), tz) {
  const at = nextTime(until, now, tz);
  if (!at) return new Date(now.getTime() + 180 * MIN);
  if (at - now > 21 * 60 * MIN) return new Date(now.getTime() + 10 * MIN);
  return new Date(Math.min(Math.max(at.getTime(), now.getTime() + 10 * MIN), now.getTime() + 12 * 60 * MIN));
}

export function createEngine({ config, store, runtime, workspaces, memory = null, log = console, delay = ms => new Promise(r => setTimeout(r, ms)) }) {
  const events = new EventEmitter();
  let running = false, stopped = false, replyTimer = null, wakeTimer = null, retryTimer = null, retried = false;
  const queue = new Set();

  const state = () => store.get('state');
  const setState = patch => store.update('state', s => ({ ...s, ...patch }));
  // Her clock: the zone her phone last reported, else the configured one.
  const zone = () => state().timeZone || config.timeZone;
  const unseen = () => {
    const since = state().seenUserUntil;
    return store.get('messages').filter(m => m.role === 'user' && (!since || m.date > since));
  };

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
    const world = store.get('worldLog').filter(w => w.deliveredAt).slice(-6);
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
    const quietFor = Date.now() - lastTypingAt, oldest = unseen()[0];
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
        const kind = queue.has('heartbeat') ? 'heartbeat' : 'reply';
        queue.delete(kind);
        if (kind === 'heartbeat') queue.delete('reply'); // her messages ride along with the heartbeat
        if (kind === 'reply' && (!unseen().length || away())) continue;
        await round(kind);
      }
    } finally {
      running = false;
      events.emit('round', { running: false, error: state().lastError });
      if (unseen().length) scheduleReply(1500);
      scheduleWake();
    }
  }

  async function worldStep(now) {
    const presence = store.get('presence');
    const prompt = worldTurn({
      now, tz: zone(),
      lastStatus: presence.at(-1),
      earlierStatuses: presence.slice(-6, -1),
      recentWorld: store.get('worldLog').slice(-8),
    });
    const renew = renewing('world');
    if (renew) log.info?.(`[round] new conversation for the world (context ${state().worldContext}, failures ${state().worldFailures}, scripts or notes ${state().worldPrompt === workspaces.worldPrompt ? "unchanged" : "changed"})`);
    const conversationId = renew ? null : state().worldConversation;
    const result = await runtime.run({
      workspace: workspaces.world, agent: workspaces.worldAgent, prompt, conversationId,
      schemaFile: workspaces.worldSchema, settingsFile: workspaces.settingsFile, model: config.modelWorld,
    });
    setState({ worldConversation: result.conversationId || conversationId, worldContext: result.usage?.input_tokens || 0, worldFailures: 0, worldPrompt: workspaces.worldPrompt });
    const happening = clip(result.structured?.happening, 4000);
    if (happening) store.update('worldLog', log => [...log, { at: now.toISOString(), text: happening, deliveredAt: null }].slice(-500));
  }

  async function round(kind) {
    events.emit('round', { running: true, kind });
    const now = new Date();
    let stage = 'world';
    try {
      if (kind === 'heartbeat') await worldStep(now);
      stage = 'him';
      const renew = renewing('him');
      if (renew) log.info?.(`[round] new conversation for him (context ${state().himContext}, failures ${state().himFailures}, card or notes ${state().himPrompt === workspaces.himPrompt ? "unchanged" : "changed"})`);
      const conversationId = renew ? null : state().himConversation;
      const newMessages = unseen();
      const pendingWorld = store.get('worldLog').filter(w => !w.deliveredAt);
      const happening = pendingWorld.map(w => w.text).join('\n\n');
      // What comes back to him: memories about what reached him this turn, and at the start of a new
      // stretch of conversation also what surfaces on its own.
      let memories = '';
      if (memory?.enabled) {
        const recalled = await memory.recall([...newMessages.map(m => m.text), happening].join('\n'));
        const surfaced = conversationId ? '' : await memory.surface();
        memories = [surfaced, recalled].filter(Boolean).join('\n\n');
      }
      const prompt = himTurn({
        now, tz: zone(), lastRoundAt: state().lastRoundAt, newMessages,
        happening,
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
      setState({
        himConversation: result.conversationId || conversationId,
        himContext: result.usage?.input_tokens || 0,
        himFailures: 0,
        himPrompt: workspaces.himPrompt,
        himSessions: (state().himSessions || 0) + (started ? 1 : 0),
        himRenewedAt: renew ? now.toISOString() : state().himRenewedAt,
        seenUserUntil: newMessages.at(-1)?.date || state().seenUserUntil,
        lastRoundAt: now.toISOString(),
        lastError: null,
        lastUsage: result.usage || null,
        nextWakeAt: wakeFromUntil(out.status?.until, now, zone()).toISOString(),
      });
      if (pendingWorld.length) store.update('worldLog', log => log.map(w => (w.deliveredAt ? w : { ...w, deliveredAt: now.toISOString() })));
      if (out.status) applyStatus(out.status);
      if (out.wordPhoto) {
        const photo = { id: newId(), side: out.status?.side || store.get('presence').at(-1)?.side || 'here', ...out.wordPhoto, at: new Date().toISOString() };
        store.update('wordPhotos', list => [...list, photo]);
        events.emit('word-photo', photo);
      }
      for (const [i, text] of out.messages.entries()) {
        if (i) await delay(Math.min(4000, 700 + text.length * 35));
        const message = { id: newId(), role: 'assistant', text, date: new Date().toISOString() };
        store.update('messages', list => [...list, message]);
        events.emit('message', message);
      }
      // Saved in the background: Ombre tags each memory with a model call, which can take a while.
      if (out.keep.length && memory?.enabled) memory.keep(out.keep, stamp(now, zone()).replace(/\s?\d{2}:\d{2}$/, '')).catch(() => {});
      retried = false;
      log.info?.(`[round] ${kind}: ${out.messages.length} message(s)${out.keep.length ? `, keeps ${out.keep.length}` : ''}, next ${state().nextWakeAt}`);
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

  function applyStatus(status) {
    const at = new Date().toISOString();
    const last = store.get('presence').at(-1);
    const same = last && last.side === status.side && last.place === status.place && last.doing === status.doing;
    if (same) {
      store.update('presence', list => list.map((p, i) => (i === list.length - 1 ? { ...p, until: status.until, phone: status.phone } : p)));
      return;
    }
    const entry = { ...status, at };
    store.update('presence', list => [...list, entry].slice(-500));
    events.emit('presence', entry);
  }

  return {
    events,
    get running() {
      return running;
    },
    start() {
      stopped = false;
      if (unseen().length) scheduleReply(2000);
      if (config.heartbeat && !state().nextWakeAt) setState({ nextWakeAt: new Date(Date.now() + 5000).toISOString() });
      scheduleWake();
    },
    stop() {
      stopped = true;
      clearTimeout(replyTimer);
      clearTimeout(wakeTimer);
      clearTimeout(retryTimer);
    },
    addUserMessage(text, clientId) {
      const clean = clip(text, 3000);
      if (!clean) throw new Error('empty message');
      const existing = clientId && store.get('messages').find(m => m.id === clientId);
      if (existing) return existing;
      const message = { id: clientId && /^[\w-]{8,100}$/.test(clientId) ? clientId : newId(), role: 'user', text: clean, date: new Date().toISOString() };
      store.update('messages', list => [...list, message]);
      events.emit('message', message);
      if (away()) log.info?.(`[round] she wrote while his phone is away; he reads it at ${state().nextWakeAt}`);
      else scheduleReply();
      return message;
    },
    // The page reports that she is typing: a reply that is due waits a little longer.
    noteTyping() {
      lastTypingAt = Date.now();
    },
    // His phone is away (his last status said so and his time has not come).
    get away() {
      return away();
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
    idle() {
      return new Promise(resolve => {
        const check = () => (!running && !queue.size ? resolve() : setTimeout(check, 20));
        check();
      });
    },
  };
}
