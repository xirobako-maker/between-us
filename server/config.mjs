// Settings come from the environment (server/.env is read at start, see package.json).
// Nothing secret is written to the repo: the card, the world scripts, keys and data live outside it
// or under data/, which git ignores.
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const home = os.homedir();
const expand = p => (p && p.startsWith('~/') ? path.join(home, p.slice(2)) : p);
const env = process.env;
const num = (value, fallback) => (Number.isFinite(Number(value)) && value !== '' ? Number(value) : fallback);

export function loadConfig(overrides = {}) {
  const host = env.HOST || '127.0.0.1';
  const config = {
    repo,
    host,
    port: num(env.PORT, 4173),
    // The address people open when a reverse proxy (Caddy) sits in front. Set means: reachable from outside.
    publicUrl: (env.PUBLIC_URL || '').replace(/\/+$/, ''),
    staticDir: path.join(repo, 'dist'),
    // Outside the repo by default: the CLI looks for instruction files up to the git root, and data never gets committed.
    dataDir: expand(env.DATA_DIR) || path.join(home, '.between-us'),
    cardFile: expand(env.CARD_FILE) || path.join(home, 'matsuyama-cards', 'matsuyama.md'),
    worldFile: expand(env.WORLD_FILE) || path.join(home, 'matsuyama-cards', 'world-scripts.md'),
    runtime: env.RUNTIME || 'agy', // 'agy' or 'fake' (tests, or trying the page without a model)
    agyBin: expand(env.AGY_BIN) || path.join(home, '.local', 'bin', 'agy'),
    // For a side whose model is written cc:<model>[:<effort>] (claude.mjs).
    claudeBin: expand(env.CLAUDE_BIN) || path.join(home, '.local', 'bin', 'claude'),
    // Chosen 12/24 after comparing replies against his card: Neon XHigh for him, Neon High for the world.
    // No time difference with her: her phone's zone once it has reported one, this until then.
    timeZone: env.TIME_ZONE || 'Asia/Tokyo',
    webSearch: env.WEB_SEARCH !== 'off',
    modelHim: env.MODEL_HIM ?? 'gemini-4-neon-xhigh',
    modelWorld: env.MODEL_WORLD ?? 'gemini-4-neon-high',
    // A conversation is started afresh once its context passes this many tokens.
    sessionTokens: num(env.SESSION_TOKENS, 200_000),
    runTimeoutMs: num(env.RUN_TIMEOUT_MS, 300_000),
    fakeDelayMs: num(env.FAKE_DELAY_MS, 0),
    appPassword: env.APP_PASSWORD || '',
    heartbeat: env.HEARTBEAT === 'on',
    replyDebounceMs: num(env.REPLY_DEBOUNCE_MS, 6000),
    typingHoldMs: num(env.TYPING_HOLD_MS, 10000),
    replyMaxHoldMs: num(env.REPLY_MAX_HOLD_MS, 180000),
    talkFollowMs: num(env.TALK_FOLLOW_MS, 60000), // after he says something out loud, the world answers this soon
    talkChainMax: num(env.TALK_CHAIN_MAX, 8), // quick rounds in a row at most
    waitFollowMs: num(env.WAIT_FOLLOW_MS, 4 * 60_000), // someone spoke to him and he said nothing: the world steps again this soon (0: never)
    worldMailDelayMs: num(env.WORLD_MAIL_DELAY_MS, 180000), // her mail to someone here reaches the world this soon
    tickMs: num(env.TICK_MS, 30000), // how often mail and things set for later are checked
    meetIdleMs: num(env.MEET_IDLE_MS, 3 * 3600_000), // a meeting she has written nothing in for this long ends
    meetWorldEveryMs: num(env.MEET_WORLD_EVERY_MS, 15 * 60_000), // in a meeting the world steps first when its last step is older
    worldEveryMs: num(env.WORLD_EVERY_MS, 45 * 60_000), // otherwise, a world that has not stepped for this long takes a step on its own (0: never)
    ombreUrl: (env.OMBRE_URL || '').replace(/\/+$/, ''),
    ombreToken: env.OMBRE_MCP_TOKEN || '',
    ombreDashboardPassword: env.OMBRE_DASHBOARD_PASSWORD || '',
    // The world's memory (world-memory.mjs): words alone without a key; with one, Gemini embeddings too.
    worldMemory: env.WORLD_MEMORY !== 'off',
    // The world's dice (world-dice.mjs): what chance brings into his days, rolled at real-life rates.
    dice: env.WORLD_DICE !== 'off',
    // The real weather of the place his days are in (weather.mjs), on the world's date and clock.
    weather: env.WEATHER !== 'off',
    weatherPlace: env.WEATHER_PLACE || '東京',
    weatherLat: num(env.WEATHER_LAT, 35.6895),
    weatherLon: num(env.WEATHER_LON, 139.6917),
    weatherZone: env.WEATHER_ZONE || 'Asia/Tokyo',
    // His voice messages (tts.mjs): '' (off), 'minimax', 'elevenlabs', or 'fake' (a tone, for trying the page).
    voiceProvider: env.VOICE_PROVIDER || '',
    voiceSpeed: num(env.VOICE_SPEED, 1),
    minimaxKey: env.MINIMAX_API_KEY || '',
    minimaxVoice: env.MINIMAX_VOICE_ID || '',
    minimaxModel: env.MINIMAX_MODEL || 'speech-2.8-hd',
    minimaxBase: (env.MINIMAX_BASE || 'https://api.minimax.io').replace(/\/+$/, ''),
    elevenKey: env.ELEVENLABS_API_KEY || '',
    elevenVoice: env.ELEVENLABS_VOICE_ID || '',
    elevenModel: env.ELEVENLABS_MODEL || 'eleven_v4',
    elevenStability: num(env.ELEVENLABS_STABILITY, 0.5),
    elevenSimilarity: num(env.ELEVENLABS_SIMILARITY, 0.75),
    elevenTag: (env.ELEVENLABS_TAG || '').trim(), // an audio tag before every line, e.g. how low and flat he speaks
    geminiKey: env.GEMINI_API_KEY || '',
    embedModel: env.EMBED_MODEL || 'gemini-embedding-2',
    ...overrides,
  };
  // Only a loopback address with no proxy in front counts as private (no password, manual rounds allowed).
  config.loopback = ['127.0.0.1', 'localhost', '::1'].includes(config.host) && !config.publicUrl;
  return config;
}

export function checkConfig(config) {
  const problems = [];
  if (!config.appPassword && !config.loopback) problems.push('APP_PASSWORD is required when the server can be reached from outside (HOST not loopback, or PUBLIC_URL set).');
  if (!['agy', 'fake'].includes(config.runtime)) problems.push(`RUNTIME must be "agy" or "fake", not "${config.runtime}".`);
  for (const [name, model] of [['MODEL_HIM', config.modelHim], ['MODEL_WORLD', config.modelWorld]]) {
    if (String(model).startsWith('cc:') && !/^cc:[A-Za-z0-9._-]+(?::(?:low|medium|high|xhigh|max))?$/.test(model)) problems.push(`${name} for Claude Code is cc:<model> or cc:<model>:<low|medium|high|xhigh|max>, not "${model}".`);
  }
  if (config.voiceProvider && !['minimax', 'elevenlabs', 'fake'].includes(config.voiceProvider)) problems.push(`VOICE_PROVIDER must be "minimax", "elevenlabs", "fake" or empty, not "${config.voiceProvider}".`);
  return problems;
}
