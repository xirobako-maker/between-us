// Finding his voice (12/27): design voices from a written description, keep the one that fits, and hear lines in it.
// Keys come from the environment (MINIMAX_API_KEY, ELEVENLABS_API_KEY); this prints file names and voice ids only.
//   node server/voice-try.mjs design minimax <description file> <preview text file> <out dir> [how many, default 2]
//   node server/voice-try.mjs design elevenlabs <description file> <preview text file> <out dir>   (three previews)
//   node server/voice-try.mjs save elevenlabs <generated voice id> <name> <description file>
//   node server/voice-try.mjs say minimax|elevenlabs <voice id> <lines file, one line each> <out dir>
//     (ELEVENLABS_STABILITY / ELEVENLABS_SIMILARITY set the ElevenLabs settings; VOICE_PREFIX goes before every line)
// A MiniMax designed voice costs $3 the first time it speaks (`say`), not when it is designed.
import fs from 'node:fs';
import path from 'node:path';
import { minimaxSpeak, elevenSpeak, spoken } from './tts.mjs';

const [command, provider, ...rest] = process.argv.slice(2);
const read = file => fs.readFileSync(file, 'utf8').trim();
const keyOf = p => {
  const value = p === 'minimax' ? process.env.MINIMAX_API_KEY : p === 'elevenlabs' ? process.env.ELEVENLABS_API_KEY : '';
  if (!value) throw new Error(`no ${p === 'minimax' ? 'MINIMAX_API_KEY' : 'ELEVENLABS_API_KEY'} in the environment`);
  return value;
};
const minimaxBase = (process.env.MINIMAX_BASE || 'https://api.minimax.io').replace(/\/+$/, '');
const write = (dir, name, audio) => { fs.mkdirSync(dir, { recursive: true }); const file = path.join(dir, name); fs.writeFileSync(file, audio); return file; };
async function answer(response, who) {
  const text = await response.text();
  if (!response.ok) throw new Error(`${who} answered ${response.status}: ${text.replace(/\s+/g, ' ').slice(0, 300)}`);
  return JSON.parse(text);
}

async function designMinimax(descriptionFile, textFile, out, count = 2) {
  for (let i = 1; i <= count; i++) {
    const body = await answer(await fetch(`${minimaxBase}/v1/voice_design`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${keyOf('minimax')}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ prompt: read(descriptionFile), preview_text: read(textFile).slice(0, 500) }),
      signal: AbortSignal.timeout(120_000),
    }), 'MiniMax');
    if (body?.base_resp?.status_code !== 0) throw new Error(`MiniMax answered ${body?.base_resp?.status_code}: ${body?.base_resp?.status_msg}`);
    const file = write(out, `minimax-design-${i}.mp3`, Buffer.from(body.trial_audio, 'hex'));
    console.log(`${path.basename(file)}  voice id ${body.voice_id}`);
  }
}

async function designEleven(descriptionFile, textFile, out) {
  const body = await answer(await fetch('https://api.elevenlabs.io/v1/text-to-voice/design?output_format=mp3_44100_128', {
    method: 'POST',
    headers: { 'xi-api-key': keyOf('elevenlabs'), 'Content-Type': 'application/json' },
    body: JSON.stringify({ voice_description: read(descriptionFile), model_id: 'eleven_ttv_v4', text: read(textFile).slice(0, 1000) }),
    signal: AbortSignal.timeout(180_000),
  }), 'ElevenLabs');
  (body.previews || []).forEach((p, i) => {
    const file = write(out, `elevenlabs-design-${i + 1}.mp3`, Buffer.from(p.audio_base_64, 'base64'));
    console.log(`${path.basename(file)}  generated voice id ${p.generated_voice_id}`);
  });
}

async function saveEleven(generatedId, name, descriptionFile) {
  const body = await answer(await fetch('https://api.elevenlabs.io/v1/text-to-voice', {
    method: 'POST',
    headers: { 'xi-api-key': keyOf('elevenlabs'), 'Content-Type': 'application/json' },
    body: JSON.stringify({ voice_name: name, voice_description: read(descriptionFile), generated_voice_id: generatedId }),
    signal: AbortSignal.timeout(60_000),
  }), 'ElevenLabs');
  console.log(`saved: voice id ${body.voice_id}`);
}

async function say(p, voice, linesFile, out) {
  const prefix = process.env.VOICE_PREFIX ? `${process.env.VOICE_PREFIX} ` : ''; // e.g. an ElevenLabs audio tag, to hear what it does
  const lines = read(linesFile).split('\n').map(spoken).filter(Boolean).map((line) => prefix + line);
  for (const [i, text] of lines.entries()) {
    const made = p === 'minimax'
      ? await minimaxSpeak({ text, key: keyOf('minimax'), voice, base: minimaxBase, model: process.env.MINIMAX_MODEL || 'speech-2.8-hd' })
      : await elevenSpeak({ text, key: keyOf('elevenlabs'), voice, model: process.env.ELEVENLABS_MODEL || 'eleven_v4',
        stability: Number(process.env.ELEVENLABS_STABILITY || 0.5), similarity: Number(process.env.ELEVENLABS_SIMILARITY || 0.75) });
    const file = write(out, `${p}-line-${i + 1}.mp3`, made.audio);
    console.log(`${path.basename(file)}  ${(made.ms / 1000).toFixed(1)} s`);
  }
}

try {
  if (command === 'design' && provider === 'minimax') await designMinimax(rest[0], rest[1], rest[2], Number(rest[3]) || 2);
  else if (command === 'design' && provider === 'elevenlabs') await designEleven(rest[0], rest[1], rest[2]);
  else if (command === 'save' && provider === 'elevenlabs') await saveEleven(rest[0], rest[1], rest[2]);
  else if (command === 'say' && ['minimax', 'elevenlabs'].includes(provider)) await say(provider, rest[0], rest[1], rest[2]);
  else { console.error('usage: see the top of server/voice-try.mjs'); process.exitCode = 2; }
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
