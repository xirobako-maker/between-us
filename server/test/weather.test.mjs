import test from 'node:test';
import assert from 'node:assert/strict';
import { parseForecast, formatDay, formatFromHour, createWeather, partOf } from '../weather.mjs';
import { himTurn, worldTurn } from '../prompts.mjs';
import { tempConfig, quiet } from './helpers.mjs';

// Open-Meteo's answer for 2026-12-27 in Asia/Tokyo: clear till 15:00, cloud, then drizzle; one stray hour of the next day.
const answer = (date = '2026-12-27') => ({
  hourly: {
    time: [...Array.from({ length: 24 }, (_, h) => `${date}T${String(h).padStart(2, '0')}:00`), '2026-12-28T00:00'],
    weather_code: [...Array.from({ length: 24 }, (_, h) => (h < 15 ? 1 : h < 17 ? 3 : 51)), 0],
    temperature_2m: [...Array.from({ length: 24 }, (_, h) => 5 + h * 0.4), 0],
  },
  daily: { temperature_2m_max: [12.4], temperature_2m_min: [3.6], wind_speed_10m_max: [14], sunset: [`${date}T16:35`] },
});

test('weather: the day hour by hour for the world, the hour he is in and the rest for him', () => {
  const f = parseForecast(answer(), '2026-12-27');
  assert.equal(f.hours.length, 24, 'only the date asked for');
  assert.equal(formatDay(f), '0時〜15時 晴れ、15時〜17時 曇り、17時〜24時 霧雨。最高12℃・最低4℃、風は弱め。日の入り16:35');
  assert.equal(formatFromHour(f, 15), '今（15時台）は11℃。15時〜17時 曇り、17時〜24時 霧雨。最高12℃・最低4℃、風は弱め。日の入り16:35');
  assert.equal(parseForecast({ hourly: answer().hourly, daily: {} }, '2026-12-27'), null, 'no high and low: not whole');
  assert.equal(parseForecast(answer(), '2026-12-29'), null, 'no hours of that date');
});

test('weather: the place\'s day on the world\'s date and clock, fetched once a part, an earlier one kept when a fetch fails', async () => {
  const urls = [];
  let fail = false;
  const fetchImpl = async url => {
    urls.push(new URL(url));
    if (fail) return { ok: false, status: 503, json: async () => ({}) };
    return { ok: true, json: async () => answer(new URL(url).searchParams.get('start_date')) };
  };
  const config = tempConfig({ weather: true });
  const weather = createWeather(config, { fetchImpl, log: quiet });
  const tz = 'America/New_York';
  // 10:00 on 27 December there is already the 28th in Tokyo: the world's date is the one asked for.
  const morning = new Date('2026-12-27T15:00:00Z');
  assert.equal(partOf(morning, tz), 1);
  assert.match(await weather.himLine(morning, tz), /^今（10時台）は9℃。10時〜15時 晴れ/);
  assert.equal(urls[0].searchParams.get('start_date'), '2026-12-27');
  assert.equal(urls[0].searchParams.get('timezone'), 'Asia/Tokyo');
  assert.equal(urls[0].searchParams.get('latitude'), '35.6895');
  await weather.worldLine(new Date('2026-12-27T16:30:00Z'), tz);
  assert.equal(urls.length, 1, 'the same part: no new fetch');
  fail = true;
  assert.match(await weather.worldLine(new Date('2026-12-27T18:00:00Z'), tz), /^0時〜15時 晴れ/, 'afternoon: a fetch fails, the morning\'s serves');
  assert.equal(urls.length, 2);
  await weather.worldLine(new Date('2026-12-27T18:05:00Z'), tz);
  assert.equal(urls.length, 2, 'the earlier one now serves this part too');
  assert.equal(await weather.himLine(new Date('2026-12-28T15:00:00Z'), tz), '', 'a new day and the fetch fails: nothing, rather than yesterday');
  const before = urls.length;
  assert.equal(await weather.himLine(new Date('2026-12-28T15:05:00Z'), tz), '');
  assert.equal(urls.length, before, 'after a failure with nothing to fall back on, no new try for a while');
  assert.equal(await createWeather(tempConfig(), { fetchImpl, log: quiet }).himLine(morning, tz), '', 'off: nothing');
});

test('weather: where it goes in his turn and the world\'s', () => {
  const now = new Date('2026-12-27T15:00:00Z'), tz = 'America/New_York';
  assert.match(himTurn({ now, tz, weather: '今（10時台）は9℃。', weatherPlace: '東京' }), /【いま】.*\n\n【天気】（東京）今（10時台）は9℃。\n/);
  assert.doesNotMatch(himTurn({ now, tz }), /【天気】/);
  assert.match(worldTurn({ now, tz, weather: '0時〜15時 晴れ。', weatherPlace: '東京' }), /^【いま】.*\n【今日の東京の天気】（実際の天気、1時間ごと。その時刻のことはその時刻の空の下で起きる）0時〜15時 晴れ。\n\n【彼がいま書いている現在地】/);
});

test('weather: a heartbeat gives the world the day and him the hour, and a weather outage leaves both turns as before', async () => {
  const { createStore } = await import('../store.mjs');
  const { createEngine } = await import('../rounds.mjs');
  const { prepareWorkspaces } = await import('../prompts.mjs');
  const { createFakeRuntime } = await import('../fake-runtime.mjs');
  for (const down of [false, true]) {
    const config = tempConfig({ heartbeat: true, tickMs: 60_000, weatherPlace: '東京' });
    const store = createStore(config.dataDir);
    const runtime = createFakeRuntime({
      script: async request => (request.workspace.endsWith('world')
        ? { conversationId: 'w', structured: { around: [], offstage: [], to_him: [], to_her: [], later: [], settled: [], link: 'same' } }
        : { conversationId: 'h', structured: { messages: [], status: { side: 'here', place: '自室', doing: '机に向かう', until: '23:00', phone: 'free' } } }),
    });
    const weather = { enabled: true, worldLine: async () => (down ? '' : '0時〜15時 晴れ。'), himLine: async () => (down ? '' : '今（10時台）は9℃。') };
    const engine = createEngine({ config, store, runtime, workspaces: prepareWorkspaces(config), weather, log: quiet, delay: async () => {} });
    engine.runNow('heartbeat'); await engine.idle(); engine.stop();
    const world = runtime.calls.find(c => c.workspace.endsWith('world')).prompt, his = runtime.calls.find(c => c.workspace.endsWith('him')).prompt;
    if (down) {
      assert.doesNotMatch(world, /天気/); assert.doesNotMatch(his, /【天気】/);
    } else {
      assert.match(world, /【今日の東京の天気】（実際の天気、1時間ごと。その時刻のことはその時刻の空の下で起きる）0時〜15時 晴れ。/);
      assert.match(his, /【天気】（東京）今（10時台）は9℃。/);
    }
  }
});
