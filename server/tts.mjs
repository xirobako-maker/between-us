// His voice messages (12/27): what he chose to say to her out loud, turned into sound by MiniMax or ElevenLabs
// (VOICE_PROVIDER), kept on the data volume and played in her chat as a voice bubble. The words stay with it as text.
// Keys come from the environment only and are never logged: errors carry the service's status, not the request.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

export const VOICE_PROVIDERS = ['minimax', 'elevenlabs', 'fake'];
const TIMEOUT_MS = 60_000;
const EXT = { 'audio/mpeg': '.mp3', 'audio/wav': '.wav' };

/** Whether his turns can carry a voice note: a known provider with its key and voice set. */
export function voiceReady(config) {
  if (config.voiceProvider === 'fake') return true;
  if (config.voiceProvider === 'minimax') return Boolean(config.minimaxKey && config.minimaxVoice);
  if (config.voiceProvider === 'elevenlabs') return Boolean(config.elevenKey && config.elevenVoice);
  return false;
}

// What goes to the service: his words as said, without line breaks or brackets left around the whole thing.
export const spoken = text => String(text || '').replace(/\s*\n+\s*/g, '。').replace(/^[「『]([^「『」』]*)[」』]$/, '$1').trim().slice(0, 600);

async function failure(response, who) {
  let detail = '';
  try { detail = (await response.text()).replace(/\s+/g, ' ').slice(0, 200); } catch {}
  return new Error(`${who} answered ${response.status}${detail ? `: ${detail}` : ''}`);
}

/** MiniMax T2A v2 (https://platform.minimax.io/docs/api-reference/speech-t2a-http): hex audio in the JSON answer. */
export async function minimaxSpeak({ text, key, voice, model = 'speech-2.8-hd', base = 'https://api.minimax.io', speed = 1, fetchImpl = fetch }) {
  const response = await fetchImpl(`${base}/v1/t2a_v2`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model, text, stream: false, language_boost: 'Japanese', output_format: 'hex',
      voice_setting: { voice_id: voice, speed, vol: 1, pitch: 0 },
      audio_setting: { sample_rate: 32000, bitrate: 128000, format: 'mp3', channel: 1 },
    }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!response.ok) throw await failure(response, 'MiniMax');
  const body = await response.json();
  const code = body?.base_resp?.status_code;
  if (code !== 0) throw new Error(`MiniMax answered ${code}: ${String(body?.base_resp?.status_msg || '').slice(0, 200)}`);
  const hex = body?.data?.audio;
  if (typeof hex !== 'string' || !hex || hex.length % 2 || !/^[0-9a-f]+$/i.test(hex)) throw new Error('MiniMax sent no audio');
  const audio = Buffer.from(hex, 'hex');
  const ms = Number(body?.extra_info?.audio_length);
  return { audio, mime: 'audio/mpeg', ms: ms > 0 ? Math.round(ms) : Math.round(audio.length / 16) };
}

/** ElevenLabs text to speech (https://elevenlabs.io/docs/api-reference/text-to-speech/convert): the audio itself. */
export async function elevenSpeak({ text, key, voice, model = 'eleven_v4', stability = 0.5, similarity = 0.75, fetchImpl = fetch }) {
  const response = await fetchImpl(`https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(voice)}?output_format=mp3_44100_128`, {
    method: 'POST',
    headers: { 'xi-api-key': key, 'Content-Type': 'application/json', Accept: 'audio/mpeg' },
    body: JSON.stringify({ text, model_id: model, language_code: 'ja', voice_settings: { stability, similarity_boost: similarity } }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!response.ok) throw await failure(response, 'ElevenLabs');
  const audio = Buffer.from(await response.arrayBuffer());
  if (audio.length < 200) throw new Error('ElevenLabs sent no audio');
  return { audio, mime: 'audio/mpeg', ms: Math.round(audio.length / 16) }; // 128 kbit/s: 16 bytes a millisecond
}

/** For trying the page without a service: a soft tone about as long as the words would take. */
export function fakeSpeak(text) {
  const seconds = Math.min(20, Math.max(1, [...text].length / 7)), rate = 8000, n = Math.round(seconds * rate);
  const audio = Buffer.alloc(44 + n * 2);
  audio.write('RIFF', 0); audio.writeUInt32LE(36 + n * 2, 4); audio.write('WAVE', 8); audio.write('fmt ', 12);
  audio.writeUInt32LE(16, 16); audio.writeUInt16LE(1, 20); audio.writeUInt16LE(1, 22); audio.writeUInt32LE(rate, 24);
  audio.writeUInt32LE(rate * 2, 28); audio.writeUInt16LE(2, 32); audio.writeUInt16LE(16, 34); audio.write('data', 36); audio.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) audio.writeInt16LE(Math.round(Math.sin(i / rate * 2 * Math.PI * 220) * 3000 * Math.min(1, i / 800, (n - i) / 800)), 44 + i * 2);
  return { audio, mime: 'audio/wav', ms: Math.round(seconds * 1000) };
}

export function createTts(config, { fetchImpl = fetch, log = console } = {}) {
  const provider = config.voiceProvider || '';
  const enabled = voiceReady(config);
  if (provider && !enabled) log.warn?.(`[voice] ${provider} is not set up (key or voice id missing): no voice notes`);
  const dir = path.join(config.dataDir, 'voice-notes');

  async function synthesize(words) {
    const text = spoken(words);
    if (!text) throw new Error('nothing to say');
    if (provider === 'fake') return fakeSpeak(text);
    if (provider === 'minimax') return minimaxSpeak({ text, key: config.minimaxKey, voice: config.minimaxVoice, model: config.minimaxModel, base: config.minimaxBase, speed: config.voiceSpeed, fetchImpl });
    return elevenSpeak({ text: config.elevenTag ? `${config.elevenTag} ${text}` : text, key: config.elevenKey, voice: config.elevenVoice, model: config.elevenModel, stability: config.elevenStability, similarity: config.elevenSimilarity, fetchImpl });
  }

  /** Writes the sound beside the data and returns what the message keeps of it. */
  function keep(id, { audio, mime, ms }) {
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    const target = path.join(dir, `${id}${EXT[mime] || '.mp3'}`);
    const temp = `${target}.${crypto.randomBytes(4).toString('hex')}.tmp`;
    fs.writeFileSync(temp, audio, { mode: 0o600 });
    fs.renameSync(temp, target);
    return { ms, mime, provider };
  }

  /** The file of a kept voice note, or null. */
  function file(id, mime) {
    if (!/^[A-Za-z0-9-]{8,64}$/.test(String(id))) return null;
    const target = path.join(dir, `${id}${EXT[mime] || '.mp3'}`);
    return fs.existsSync(target) ? target : null;
  }

  return { enabled, provider, synthesize, keep, file };
}
