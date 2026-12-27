// The world's dice: whether anything unexpected comes into a stretch of his days, what kind and how big. Only rolled
// here, never written: making it a concrete thing is the world's job. Real randomness (Math.random), not the model:
// left to itself the model writes either nothing at all (12/27: a whole day of steps, one news line) or a plot.
// Ported from atsumu-heartbeat (lib/world-dice.ts) on 12/27 and slimmed to a researcher's days: no sport, no family
// (his card gives him none), no one taking a liking to him.
//
// Where the rates come from (the sources are listed in atsumu's world-dice.ts and its commit):
// - Everyday: in the US daily diary study (NSDE) about four days in ten bring a small hassle, half of them friction
//   between people, and over seven in ten a small good thing (Almeida 2005/2023, Sin 2015), spread over 16 waking hours.
// - Colds two to four a year (IOC consensus), more in winter.
// - Medium and large things in his own life and in the lives of the people close to him, per year at his age
//   (marriage, a child, a new job, grave illness, divorce...); the town's medium things twice a year.
// - His body: no study; a judgement for a man in a wheelchair whose body meets its limit every day: a day worse than
//   usual about every four waking days.
// - His circle is small (colleagues, students, the people he interviews): what happens to people close to him at
//   half atsumu's rate; someone reaching out about once in a day and a half of waking hours.
// - Pacing as in RimWorld / Left 4 Dead: after a large thing no large one for three weeks, after a medium one no
//   medium or large for three days; never two large in one stretch. Only how often, never how severe.

const HOUR = 60 * 60_000;
const DAY = 24 * HOUR;
const AWAKE_HOURS_PER_DAY = 16;

/** Poisson: how many times something at this rate happens (at most cap). */
function poisson(rate, random, cap = 2) {
  let count = 0, p = Math.exp(-rate), s = p;
  const u = random();
  while (u > s && count < cap) { count += 1; p *= rate / count; s += p; }
  return count;
}

function pick(weights, random) {
  let u = random() * weights.reduce((sum, [, w]) => sum + w, 0);
  for (const [value, w] of weights) if ((u -= w) <= 0) return value;
  return weights.at(-1)[0];
}

// Really asleep, not 「寝る前に」 or 「眠いけど」.
const asleep = doing => /就寝|睡眠|仮眠|昼寝|寝落ち|寝て(い)?る|眠って(い)?る|眠りにつ|眠り込/.test(doing || '');
/** Where a status puts him: out, at work, or at home. */
export function placeOf(status) {
  const text = `${status?.place || ''} ${status?.doing || ''}`;
  // On the way somewhere is out (「机に向かう」 is not going anywhere).
  if (/へ向かう|へ移動|に出かけ|出かける|帰り道|外出|移動中/.test(status?.doing || '')) return 'out';
  if (/自宅|自室|家|部屋|マンション|アパート/.test(text)) return 'home';
  if (/大学|研究室|キャンパス|講義|授業|オフィス|学会|病院|図書館/.test(text)) return 'work';
  return 'out';
}

const SURROUNDINGS_PER_HOUR = {
  out: { animal: 0.3, season: 0.05, find: 0.006, mishap: 0.01 },
  work: { animal: 0.01, season: 0.01, find: 0.001, mishap: 0.002 },
  home: { animal: 0.01, season: 0.005, find: 0.0005, mishap: 0.002 },
};
const SOCIAL = { home: 0.6, work: 1, out: 1 };

const AROUND_HIM_BAD = [['friction', 0.5], ['work', 0.13], ['misc', 0.14]];
const BAD_SHARE = 0.5 + 0.13 + 0.14;
// In his thirties (atsumu's grid, band 30–39): times a year.
const HIS = [['medium', 'good', 1.5], ['medium', 'bad', 1.5], ['large', 'good', 0.3], ['large', 'bad', 0.15]];
const CLOSE = [['medium', 'good', 2.5 * 0.5], ['medium', 'bad', 1 * 0.5], ['large', 'good', 0.2 * 0.5]];
const AROUND_MEDIUM_PER_YEAR = 2;
const CONTACT_PER_AWAKE_HOUR = 0.7 / AWAKE_HOURS_PER_DAY;
const BODY_PER_AWAKE_HOUR = 0.25 / AWAKE_HOURS_PER_DAY;
const ofAwakeYear = (perYear, awakeHours) => perYear * (awakeHours / (365 * AWAKE_HOURS_PER_DAY));

/** Hours between 07:00 and 23:00 on the world's clock inside [from, to): when people are up. */
export function peopleAwakeHours(from, to, tz) {
  const hourOf = new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', hourCycle: 'h23' });
  let hours = 0;
  for (let t = from; t < to; t += 15 * 60_000) {
    const h = Number(hourOf.format(t));
    if (h >= 7 && h < 23) hours += Math.min(15 * 60_000, to - t) / HOUR;
  }
  return hours;
}

/** His statuses over [from, to): the one in force at `from`, then each one written since, as spans. */
export function spansOf(statuses, from, to) {
  const sorted = [...statuses].filter(s => s?.at).sort((a, b) => a.at.localeCompare(b.at));
  const before = sorted.filter(s => Date.parse(s.at) <= from).at(-1);
  const inside = sorted.filter(s => Date.parse(s.at) > from && Date.parse(s.at) < to);
  const list = [...(before ? [before] : []), ...inside];
  return list.map((s, i) => ({ status: s, from: Math.max(from, Date.parse(s.at)), to: i + 1 < list.length ? Date.parse(list[i + 1].at) : to }))
    .filter(x => x.to > x.from);
}

/**
 * What chance brings into the stretch [from, to) (ms): around him by what he was doing, and on the world's side by
 * its own clock. Empty most of the time. `recent` is [{at, size, kind}] of earlier rolls, for pacing.
 */
export function rollStretch({ from, to, statuses = [], tz, month, recent = [], random = Math.random }) {
  if (!(to > from)) return [];
  const rolls = [];
  const days = (to - from) / DAY;
  const awake = { home: 0, work: 0, out: 0 };
  for (const span of spansOf(statuses, from, to)) {
    if (asleep(span.status.doing)) continue;
    awake[placeOf(span.status)] += (span.to - span.from) / HOUR;
  }
  // A stretch longer than a day (rare): no more than a day's waking hours a day.
  const cap = Math.max(1, days) * AWAKE_HOURS_PER_DAY;
  const total = Object.values(awake).reduce((a, b) => a + b, 0);
  if (total > cap) for (const k of Object.keys(awake)) awake[k] *= cap / total;
  const awakeAll = Math.min(total, cap);
  const social = Object.entries(awake).reduce((sum, [place, h]) => sum + h * SOCIAL[place], 0);

  // Around him: small good and bad things, his body, a cold, the medium and large things of his own life.
  for (let i = poisson((1.3 / AWAKE_HOURS_PER_DAY) * social, random); i > 0; i -= 1)
    rolls.push({ kind: pick([['people-good', 0.75], ['luck', 0.25]], random), size: 'small', tone: 'good' });
  for (let i = poisson(((0.5 * BAD_SHARE) / AWAKE_HOURS_PER_DAY) * social, random); i > 0; i -= 1)
    rolls.push({ kind: pick(AROUND_HIM_BAD, random), size: 'small', tone: 'bad' });
  if (poisson(BODY_PER_AWAKE_HOUR * awakeAll, random, 1)) rolls.push({ kind: 'body', size: 'small', tone: 'bad' });
  const winter = month >= 11 || month <= 2 ? 1.6 : month >= 6 && month <= 8 ? 0.6 : 1;
  if (poisson((3 / 365) * days * winter, random, 1)) rolls.push({ kind: 'cold', size: 'medium', tone: 'bad' });
  for (const [size, tone, perYear] of HIS) if (poisson(ofAwakeYear(perYear, awakeAll), random, 1)) rolls.push({ kind: 'his', size, tone });
  // A small thing around him that has nothing to do with people: by where he was, at most one a stretch.
  if (awakeAll) {
    for (const flavor of ['animal', 'season', 'find', 'mishap']) {
      const rate = Object.entries(awake).reduce((sum, [place, h]) => sum + SURROUNDINGS_PER_HOUR[place][flavor] * h, 0);
      if (!poisson(rate, random, 1)) continue;
      rolls.push({ kind: 'surroundings', size: 'small', tone: flavor === 'mishap' ? 'bad' : flavor === 'find' ? 'good' : 'neutral', note: flavor });
      break;
    }
  }

  // The world's side, by its own clock: the people around him, someone reaching out, the town.
  const up = peopleAwakeHours(from, to, tz);
  for (let i = poisson(((0.5 * 0.15) / AWAKE_HOURS_PER_DAY) * up, random); i > 0; i -= 1) rolls.push({ kind: 'others-life', size: 'small', tone: 'bad' });
  for (let i = poisson(((0.5 * 0.15) / AWAKE_HOURS_PER_DAY) * up, random); i > 0; i -= 1) rolls.push({ kind: 'close', size: 'small', tone: 'good' });
  if (poisson(CONTACT_PER_AWAKE_HOUR * up, random, 1)) rolls.push({ kind: 'contact', size: 'small', tone: 'neutral' });
  for (const [size, tone, perYear] of CLOSE) if (poisson(ofAwakeYear(perYear, up), random, 1)) rolls.push({ kind: 'close', size, tone });
  if (poisson(ofAwakeYear(AROUND_MEDIUM_PER_YEAR, up), random, 1)) rolls.push({ kind: 'around', size: 'medium', tone: random() < 0.5 ? 'good' : 'bad' });

  return paced(rolls, recent, to);
}

/** After a large thing no large one for three weeks; after a medium one no medium or large for three days. */
function paced(rolls, recent, to) {
  const since = size => recent.filter(r => r.size === size).reduce((latest, r) => Math.max(latest, r.at), -Infinity);
  const lastLarge = since('large'), lastMedium = Math.max(since('medium'), lastLarge);
  let largeTaken = false;
  return rolls.filter(roll => {
    if (roll.size === 'large') {
      if (largeTaken || to - lastLarge < 21 * DAY || to - lastMedium < 3 * DAY) return false;
      return (largeTaken = true);
    }
    if (roll.size === 'medium') return to - lastMedium >= 3 * DAY;
    return true;
  });
}

const LABELS = {
  'people-good': 'まわりの人とのちょっとした良いひととき',
  luck: 'ちょっとした幸運',
  friction: '人とのちょっとした行き違い',
  work: '仕事（研究や大学）での小さなつまずき',
  misc: 'ほかのちょっとした不運',
  body: 'いつもより体のきつい日（痛み、疲れ、体のことで何かが思うようにいかない）',
  cold: '風邪',
  his: '彼自身の身に起きること（体のことではなく、人の都合か運によるもので、本人が選んだことではない）',
  'others-life': 'まわりの誰かの身に起きたこと、その人が抱えていること',
  close: '彼の近くにいる誰か（同僚、学生、知り合い）の身に起きること',
  around: '住んでいる町や世の中の出来事で、彼に届くもの（彼にも彼のまわりの人にも関わりはない）',
  contact: '誰かが彼に連絡してくる（メッセージやメール）',
};
const SURROUNDINGS = {
  animal: 'いる場所で出会う動物',
  season: 'まわりの季節や天気のこと',
  find: '人からではない偶然の小さな幸運（自販機のあたり、道に落ちている小銭など）',
  mishap: '物とのちょっとしたアクシデント（人とではない）',
};
const SIZE = { small: '小：その日のうちに終わる', medium: '中：ひと月たっても気にかかる', large: '大：その季節や一年が変わる' };
const TONE = { good: '良いこと', bad: '悪いこと' };

/** One roll as the world turn shows it. */
export function diceLine(roll) {
  const label = roll.kind === 'surroundings' ? SURROUNDINGS[roll.note] || 'まわりの小さな出来事' : LABELS[roll.kind] || roll.kind;
  const tone = ['his', 'close', 'around'].includes(roll.kind) && TONE[roll.tone] ? `、${TONE[roll.tone]}` : '';
  return `${label}（${SIZE[roll.size]}${tone}）`;
}
