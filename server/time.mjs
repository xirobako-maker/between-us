// The clock he and the world live by. There is no time difference between them and her: it is her
// phone's time zone (sent by the page), or TIME_ZONE until her phone has said.
export const DEFAULT_ZONE = 'Asia/Tokyo';

export function validZone(tz) {
  if (typeof tz !== 'string' || !tz || tz.length > 64) return false;
  try { new Intl.DateTimeFormat('en-US', { timeZone: tz }); return true; } catch { return false; }
}

const parts = (date, tz, options) =>
  Object.fromEntries(
    new Intl.DateTimeFormat('ja-JP', { timeZone: tz || DEFAULT_ZONE, hourCycle: 'h23', ...options })
      .formatToParts(date)
      .map(p => [p.type, p.value]),
  );

export function stamp(date = new Date(), tz) {
  const p = parts(date, tz, { month: 'numeric', day: 'numeric', weekday: 'short', hour: '2-digit', minute: '2-digit' });
  return `${p.month}月${p.day}日（${p.weekday}）${p.hour}:${p.minute}`;
}

export function clock(date, tz) {
  const p = parts(date, tz, { hour: '2-digit', minute: '2-digit' });
  return `${p.hour}:${p.minute}`;
}

export function dayKey(date, tz) {
  const p = parts(date, tz, { year: 'numeric', month: '2-digit', day: '2-digit' });
  return `${p.year}-${p.month}-${p.day}`;
}

export function gapLabel(fromIso, now = new Date()) {
  if (!fromIso) return '';
  const minutes = Math.max(0, Math.round((now - new Date(fromIso)) / 60000));
  if (minutes < 60) return `${minutes}分`;
  const h = Math.floor(minutes / 60), m = minutes % 60;
  if (h < 48) return m ? `${h}時間${m}分` : `${h}時間`;
  return `${Math.round(h / 24)}日`;
}

// Minutes the zone is ahead of UTC at that instant (daylight saving included).
function offsetMinutes(date, tz) {
  const p = parts(date, tz, { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' });
  const asUtc = Date.UTC(Number(p.year), Number(p.month) - 1, Number(p.day), Number(p.hour), Number(p.minute), Number(p.second));
  return Math.round((asUtc - Math.floor(date.getTime() / 1000) * 1000) / 60000);
}

// The instant a wall-clock time (y, m, d, h, min) happens in the zone.
function zonedInstant(y, mo, d, h, mi, tz) {
  const guess = Date.UTC(y, mo - 1, d, h, mi);
  let at = new Date(guess - offsetMinutes(new Date(guess), tz) * 60000);
  at = new Date(guess - offsetMinutes(at, tz) * 60000); // second pass settles daylight-saving edges
  return at;
}

// "HH:MM" on that clock, the next time it comes round after `now`.
export function nextTime(hhmm, now = new Date(), tz) {
  const match = /^(\d{1,2}):(\d{2})$/.exec(String(hhmm || '').trim());
  if (!match) return null;
  const hour = Number(match[1]), minute = Number(match[2]);
  if (hour > 24 || minute > 59) return null;
  const p = parts(now, tz, { year: 'numeric', month: '2-digit', day: '2-digit' });
  const y = Number(p.year), mo = Number(p.month), d = Number(p.day);
  let at = zonedInstant(y, mo, d, hour, minute, tz);
  if (at <= now) {
    const next = new Date(Date.UTC(y, mo - 1, d + 1));
    at = zonedInstant(next.getUTCFullYear(), next.getUTCMonth() + 1, next.getUTCDate(), hour, minute, tz);
  }
  return at;
}

// "HH:MM" on that clock, the last time it came round at or before `now` (within the past day).
export function lastTime(hhmm, now = new Date(), tz) {
  const at = nextTime(hhmm, new Date(now.getTime() - 86_400_000), tz);
  return at && at <= now ? at : null;
}
