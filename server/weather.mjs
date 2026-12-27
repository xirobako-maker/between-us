// The real weather of the place his days are in (Tokyo unless WEATHER_* say otherwise), hour by hour, from Open-Meteo,
// which needs no key. Ported from atsumu-heartbeat (lib/amagasaki-weather.ts) on 12/27.
// He and the world live by her clock (her phone's time zone), not the place's. The day shown is the place's weather on
// the world's date, each hour under its own label: at 15:00 on the world's clock it is the place's 15:00 of that date.
// It is fetched once per part of the world's day (0–5, 5–12, 12–18, 18–24) and kept on the data volume, so the world
// and his turns in one part read the same hours. In atsumu it was first one line for the whole day (the day's worst
// weather and a 「今は」 hours old): the world put rain at 15:00 that came at 17:00, and he stopped it himself.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { dayKey } from './time.mjs';

export const WEATHER_SOURCE = 'https://api.open-meteo.com/v1/forecast';
const PARTS = [[0, 5], [5, 12], [12, 18], [18, 24]];
const FAILURE_BACKOFF_MS = 15 * 60_000; // an outage must not cost every turn a network round trip

/** WMO weather codes, in the short Japanese a forecast would use. Each hour keeps its own name. */
export function describeWeatherCode(code) {
  if (code === 0) return '快晴';
  if (code === 1) return '晴れ';
  if (code === 2) return '晴れ時々曇り';
  if (code === 3) return '曇り';
  if (code === 45 || code === 48) return '霧';
  if (code >= 51 && code <= 55) return '霧雨';
  if (code === 56 || code === 57) return '着氷性の霧雨';
  if (code >= 61 && code <= 65) return code === 61 ? '小雨' : code === 63 ? '雨' : '大雨';
  if (code === 66 || code === 67) return '着氷性の雨';
  if (code >= 71 && code <= 75) return code === 71 ? '小雪' : code === 73 ? '雪' : '大雪';
  if (code === 77) return '霧雪';
  if (code >= 80 && code <= 82) return code === 82 ? '激しいにわか雨' : 'にわか雨';
  if (code === 85 || code === 86) return 'にわか雪';
  if (code === 95) return '雷雨';
  if (code === 96 || code === 99) return '雹を伴う雷雨';
  return '不明';
}

const hourIn = (now, tz) => Number(new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', hourCycle: 'h23' }).format(now));
export const partOf = (now, tz) => Math.max(0, PARTS.findIndex(([from, to]) => hourIn(now, tz) >= from && hourIn(now, tz) < to));

/** Open-Meteo's answer for one date, or null when it is not whole. */
export function parseForecast(value, date) {
  const record = value && typeof value === 'object' ? value : null;
  const list = (section, key) => (Array.isArray(record?.[section]?.[key]) ? record[section][key] : []);
  const number = x => (typeof x === 'number' && Number.isFinite(x) ? x : null);
  const max = number(list('daily', 'temperature_2m_max')[0]), min = number(list('daily', 'temperature_2m_min')[0]);
  if (max === null || min === null) return null;
  const codes = list('hourly', 'weather_code'), temps = list('hourly', 'temperature_2m');
  const hours = [];
  list('hourly', 'time').forEach((time, i) => {
    if (typeof time !== 'string' || time.slice(0, 10) !== date || time.charAt(10) !== 'T') return;
    const hour = Number(time.slice(11, 13)), code = number(codes[i]), temperature = number(temps[i]);
    if (!Number.isInteger(hour) || hour < 0 || hour > 23 || code === null || !Number.isInteger(code) || code < 0 || temperature === null) return;
    if (!hours.some(h => h.hour === hour)) hours.push({ hour, code, temperature });
  });
  if (!hours.length) return null;
  hours.sort((a, b) => a.hour - b.hour);
  const sunset = list('daily', 'sunset')[0];
  return { hours, max, min, wind: number(list('daily', 'wind_speed_10m_max')[0]), sunset: typeof sunset === 'string' && /T\d\d:\d\d/.test(sunset) ? sunset.slice(11, 16) : null };
}

/** Neighbouring hours under the same sky, as from–to spans. */
function skyRuns(hours) {
  const runs = [];
  for (const { hour, code } of hours) {
    const sky = describeWeatherCode(code), last = runs.at(-1);
    if (last && last.sky === sky && last.to === hour) last.to = hour + 1;
    else runs.push({ from: hour, to: hour + 1, sky });
  }
  return runs.map(r => `${r.from}時〜${r.to}時 ${r.sky}`).join('、');
}

function dayRange(f) {
  const wind = f.wind === null ? '' : f.wind >= 36 ? '、風が強い' : f.wind >= 20 ? '、やや風あり' : '、風は弱め';
  return `最高${Math.round(f.max)}℃・最低${Math.round(f.min)}℃${wind}${f.sunset ? `。日の入り${f.sunset}` : ''}`;
}

/** The whole day hour by hour, for the world: it writes what happens at each hour. */
export function formatDay(f) {
  const runs = skyRuns(f.hours);
  return runs ? `${runs}。${dayRange(f)}` : dayRange(f);
}

/** The hour he is in and the rest of his day, for his turns. */
export function formatFromHour(f, hour) {
  const ahead = f.hours.filter(h => h.hour >= hour);
  const now = ahead[0]?.hour === hour ? `今（${hour}時台）は${Math.round(ahead[0].temperature)}℃。` : '';
  const runs = skyRuns(ahead);
  return `${now}${runs ? `${runs}。` : ''}${dayRange(f)}`;
}

export function createWeather(config, { fetchImpl = fetch, log = console } = {}) {
  const enabled = Boolean(config.weather);
  const file = path.join(config.dataDir, 'weather.json');
  let pending = null, failedAt = null;

  const readCache = () => {
    try {
      const v = JSON.parse(fs.readFileSync(file, 'utf8'));
      return v && typeof v.date === 'string' && Number.isInteger(v.part) && Array.isArray(v.forecast?.hours) && v.forecast.hours.length ? v : null;
    } catch { return null; }
  };
  const writeCache = cache => {
    try {
      fs.mkdirSync(config.dataDir, { recursive: true });
      const tmp = path.join(config.dataDir, `.weather-${crypto.randomUUID()}.tmp`);
      fs.writeFileSync(tmp, JSON.stringify(cache), { mode: 0o600 });
      fs.renameSync(tmp, file);
    } catch (error) { log.warn?.(`[weather] not kept: ${error.message}`); }
  };
  async function fetchDay(date) {
    const url = new URL(WEATHER_SOURCE);
    url.searchParams.set('latitude', String(config.weatherLat));
    url.searchParams.set('longitude', String(config.weatherLon));
    url.searchParams.set('hourly', 'weather_code,temperature_2m');
    url.searchParams.set('daily', 'temperature_2m_max,temperature_2m_min,wind_speed_10m_max,sunset');
    url.searchParams.set('timezone', config.weatherZone);
    url.searchParams.set('start_date', date);
    url.searchParams.set('end_date', date);
    const response = await fetchImpl(url, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(8_000) });
    if (!response.ok) throw new Error(`Open-Meteo answered ${response.status}`);
    const forecast = parseForecast(await response.json(), date);
    if (!forecast) throw new Error('the forecast was not whole');
    return forecast;
  }

  /** The day's forecast on the world's date, or null. Once per part of the day; a failed fetch keeps the day's earlier one. */
  async function forecast(now = new Date(), tz) {
    if (!enabled) return null;
    const date = dayKey(now, tz), part = partOf(now, tz);
    const cached = readCache();
    const today = cached?.date === date ? cached : null;
    if (today && today.part >= part) return today.forecast; // this part's, or a later one's if this clock lags behind
    if (failedAt !== null && now - failedAt < FAILURE_BACKOFF_MS) return today?.forecast ?? null;
    if (pending) return pending;
    pending = (async () => {
      try {
        const f = await fetchDay(date);
        failedAt = null;
        writeCache({ date, part, forecast: f, fetchedAt: now.getTime() });
        return f;
      } catch (error) {
        log.warn?.(`[weather] ${error.message}`);
        if (today) { writeCache({ ...today, part }); return today.forecast; }
        failedAt = now.getTime();
        return null;
      } finally { pending = null; }
    })();
    return pending;
  }

  return {
    enabled,
    forecast,
    /** For the world: the whole day, hour by hour. '' when there is none. */
    async worldLine(now, tz) { const f = await forecast(now, tz).catch(() => null); return f ? formatDay(f) : ''; },
    /** For him: the hour he is in and the rest of the day. */
    async himLine(now, tz) { const f = await forecast(now, tz).catch(() => null); return f ? formatFromHour(f, hourIn(now, tz)) : ''; },
  };
}
