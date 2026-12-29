// The world writes each step with its own recent record in view, and copies it: in atsumu's world, by the fourth day
// one person opened 23% of his lines with the same word and 27% with 「……」 (2% each on the first), and every beat of
// narration began the same way. The scripts say how a person talks; thirty of the world's own lines say it louder.
//
// So this counts what has already repeated in the record the step is about to read, per person, and hands it over
// as material: it forbids nothing, and goes away by itself once the habit stops. Ported from atsumu-heartbeat
// (lib/world-echo.ts, 10/12) on 12/29, with the openers of standard Japanese instead of Kansai ones.

const OPENERS = ['……', 'まあ', 'でも', 'いや', 'あの', 'えっと', 'ええと', 'ねえ', 'ほら', 'そういえば', 'ところで', 'じゃあ', 'で、', 'あ、', 'へえ', 'なるほど'];
/** A person needs this many lines in the record before their shapes say anything */
const MIN_LINES = 4;
/** An opener counts as a habit once it starts this many of one person's sentences */
const OPENER_THRESHOLD = 3;
/** A run of narration counts once it turns up in this many separate lines */
const NARRATION_THRESHOLD = 3;
const NARRATION_MAX = 14;
const NARRATION_MIN = 6;

const SENTENCE_END = /(?<=[。！？!?])/u;
const PUNCTUATION_START = /^[、。，．！？!?…‥・「」\s]/u;
const ASCII = /[ -~]/;

/** Top-level 「…」 in a line (a quote inside a quote stays with its outer one) */
function quotesIn(text) {
  const quotes = [];
  let depth = 0, start = 0;
  const characters = Array.from(text);
  characters.forEach((character, index) => {
    if (character === '「') {
      if (depth === 0) start = index + 1;
      depth += 1;
    } else if (character === '」' && depth > 0) {
      depth -= 1;
      if (depth === 0) quotes.push(characters.slice(start, index).join(''));
    }
  });
  return quotes;
}

function withoutQuotes(text) {
  let depth = 0;
  return Array.from(text).filter(character => {
    if (character === '「') depth += 1;
    const outside = depth === 0;
    if (character === '」' && depth > 0) depth -= 1;
    return outside;
  }).join('');
}

/** Who said what in these lines of the world's, and the narration around it. His words and hers are not the world's. */
function linesOf(entries) {
  const said = new Map(), narration = [];
  const add = (who, line) => { const text = line.trim(); if (text) said.set(who, [...(said.get(who) || []), text]); };
  for (const w of entries) {
    if (w.kind === 'said' || w.kind === 'sent' || w.kind === 'her') continue;
    const text = String(w.text || '').trim();
    // A message on his phone is all that person's own words.
    if (w.kind === 'to_him') { if (w.from) add(w.from, text); continue; }
    const speaker = String(w.who || '').trim();
    if (speaker && !/[、,，・&＆]/u.test(speaker)) for (const quote of quotesIn(text)) add(speaker, quote);
    const rest = withoutQuotes(text).trim();
    if (rest) narration.push(rest);
  }
  return { said, narration };
}

function openersOf(lines) {
  const sentences = lines.flatMap(line => line.split(SENTENCE_END).map(part => part.trim()).filter(Boolean));
  return OPENERS.map(opener => ({
    opener,
    // 「……」 is how a line starts; the other openers start a sentence anywhere in it.
    count: (opener === '……' ? lines : sentences).filter(part => part.startsWith(opener) && part.length > opener.length).length,
  })).filter(({ count }) => count >= OPENER_THRESHOLD);
}

/** The longest run of narration that keeps coming back, with how many lines it is in */
function repeatedNarration(narration) {
  for (let length = NARRATION_MAX; length >= NARRATION_MIN; length -= 1) {
    const counts = new Map();
    for (const text of narration) {
      const characters = Array.from(text), runs = new Set();
      for (let start = 0; start + length <= characters.length; start += 1) {
        const run = characters.slice(start, start + length).join('');
        if (!PUNCTUATION_START.test(run) && !ASCII.test(run)) runs.add(run);
      }
      for (const run of runs) counts.set(run, (counts.get(run) || 0) + 1);
    }
    const best = [...counts.entries()].filter(([, count]) => count >= NARRATION_THRESHOLD).sort((a, b) => b[1] - a[1])[0];
    if (best) return { text: best[0], count: best[1] };
  }
  return null;
}

/** What the world has been repeating in the record it is about to read, or '' when nothing has */
export function worldEchoNote(entries) {
  const { said, narration } = linesOf(entries);
  const parts = [];
  for (const [who, lines] of said) {
    if (lines.length < MIN_LINES) continue;
    const habits = openersOf(lines).map(({ opener, count }) => `「${opener}」で始まる×${count}`);
    if (habits.length) parts.push(`${who}（${lines.length}行）：${habits.join('、')}`);
  }
  const repeated = repeatedNarration(narration);
  if (repeated) parts.push(`地の文：「${repeated.text}」×${repeated.count}`);
  if (!parts.length) return '';
  return `【最近のあなたの書き方】（上の記録から数えたもの。資料であって、禁止ではない）${parts.join('／')}。同じ形を繰り返すと、その人の癖でもないのに癖になる。今回の一行一行は、その人がいま言うとおりに。`;
}
