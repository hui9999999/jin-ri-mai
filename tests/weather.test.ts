import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { Socket } from 'node:net';
import { PassThrough } from 'node:stream';
import type express from 'express';
import { PriceLedgerDB } from '../server/db.js';
import { createApp } from '../server/index.js';
import {
  buildFreshnessWebQueries,
  shouldAttachCityToWebQuery,
} from '../server/adapters/webSearch.js';
import {
  clearWeatherCache,
  fetchWeatherByCity,
  formatWeatherPromptContext,
  resolveBuiltinCityCoords,
  wmoCodeToChinese,
} from '../server/services/weatherService.js';

async function inject(
  app: express.Express,
  method: string,
  url: string,
  body?: unknown
): Promise<{ status: number; json: <T>() => T }> {
  return new Promise((resolve, reject) => {
    const socket = new PassThrough() as unknown as Socket;
    const req = new http.IncomingMessage(socket);
    req.method = method;
    req.url = url;
    req.headers = {
      host: 'localhost:3456',
      'content-type': 'application/json',
    };
    const payloadStr = body !== undefined ? JSON.stringify(body) : '';
    if (payloadStr) {
      req.headers['content-length'] = String(Buffer.byteLength(payloadStr));
    }

    const res = new http.ServerResponse(req);
    const chunks: Buffer[] = [];
    const origWrite = res.write.bind(res);
    const origEnd = res.end.bind(res);

    res.write = ((chunk: unknown, ...rest: unknown[]) => {
      if (chunk) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)));
      return (origWrite as (...args: unknown[]) => boolean)(chunk, ...rest);
    }) as typeof res.write;

    res.end = ((chunk?: unknown, ...rest: unknown[]) => {
      if (chunk && typeof chunk !== 'function') {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)));
      }
      const ret = (origEnd as (...args: unknown[]) => http.ServerResponse)(chunk, ...rest);
      const raw = Buffer.concat(chunks).toString('utf8');
      resolve({
        status: res.statusCode,
        json: <T>() => JSON.parse(raw) as T,
      });
      return ret;
    }) as typeof res.end;

    app(req, res);

    process.nextTick(() => {
      if (payloadStr) req.push(payloadStr);
      req.push(null);
    });

    res.on('error', reject);
  });
}

test('wmoCodeToChinese, resolveBuiltinCityCoords, and formatWeatherPromptContext handle normal and fallback cases', () => {
  assert.equal(wmoCodeToChinese(0), '晴');
  assert.equal(wmoCodeToChinese(61), '小雨');
  assert.equal(wmoCodeToChinese(95), '雷阵雨');

  const hz = resolveBuiltinCityCoords('杭州市');
  assert.ok(hz);
  assert.equal(hz.name, '杭州');

  assert.equal(formatWeatherPromptContext('', null), '');

  const cityOnly = formatWeatherPromptContext('杭州', null);
  assert.match(cityOnly, /常驻城市：杭州/);
  assert.match(cityOnly, /使用原则/);

  const full = formatWeatherPromptContext('杭州', {
    city: '杭州',
    temperature: 14.2,
    apparentTemperature: 12.6,
    humidity: 78,
    condition: '小雨',
    weatherCode: 61,
    forecast: [
      { date: '2026-12-10', condition: '小雨', tempMin: 9, tempMax: 15, precipProb: 80 },
      { date: '2026-12-11', condition: '多云', tempMin: 7, tempMax: 14, precipProb: 10 },
    ],
    fetchedAt: '2026-12-10T05:00:00.000Z',
    source: 'open-meteo',
  });
  assert.match(full, /城市：杭州/);
  assert.match(full, /小雨 14\.2°C/);
  assert.match(full, /12-10 小雨 9~15°C\(降水80%\)/);
});

test('shouldAttachCityToWebQuery and buildFreshnessWebQueries link city for subsidies & climate only when appropriate', () => {
  const now = new Date('2026-12-10T05:00:00.000Z');

  assert.equal(shouldAttachCityToWebQuery('今年买空调有国补吗', '杭州市'), true);
  const subQueries = buildFreshnessWebQueries('今年买空调有国补吗', undefined, now, '杭州市');
  assert.match(subQueries.primaryQuery, /杭州/);
  assert.match(subQueries.primaryQuery, /政策/);
  assert.ok(subQueries.recentQuery && subQueries.recentQuery.includes('杭州'));

  // Does not override if user explicitly asks about another city
  assert.equal(shouldAttachCityToWebQuery('北京家电国补怎么领', '杭州'), false);
  const bjQueries = buildFreshnessWebQueries('北京家电国补怎么领', undefined, now, '杭州');
  assert.doesNotMatch(bjQueries.primaryQuery, /杭州/);

  // Does not attach city to unrelated electronics queries
  assert.equal(shouldAttachCityToWebQuery('推荐一款2TB固态硬盘', '杭州'), false);

  // Attaches city for climate + temporal queries
  assert.equal(shouldAttachCityToWebQuery('最近降温了盖多厚的被子合适', '杭州'), true);
  const climateQueries = buildFreshnessWebQueries('最近降温了盖多厚的被子合适', undefined, now, '杭州');
  assert.match(climateQueries.primaryQuery, /^杭州 /);
});

test('fetchWeatherByCity parses Open-Meteo response and serves cached snapshot within TTL', async () => {
  clearWeatherCache();
  let callCount = 0;

  const mockFetch = (async () => {
    callCount++;
    return new Response(
      JSON.stringify({
        current: {
          temperature_2m: 14.34,
          relative_humidity_2m: 76,
          apparent_temperature: 12.18,
          weather_code: 61,
        },
        daily: {
          time: ['2026-12-10', '2026-12-11', '2026-12-12'],
          weather_code: [61, 2, 0],
          temperature_2m_max: [15.4, 14.2, 16.8],
          temperature_2m_min: [8.6, 6.4, 7.1],
          precipitation_probability_max: [75, 20, 5],
        },
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  }) as unknown as typeof fetch;

  const first = await fetchWeatherByCity('杭州市', { fetchImpl: mockFetch });
  assert.equal(first.ok, true);
  assert.equal(first.weather?.city, '杭州');
  assert.equal(first.weather?.temperature, 14.3);
  assert.equal(first.weather?.condition, '小雨');
  assert.equal(first.weather?.humidity, 76);
  assert.equal(first.weather?.forecast.length, 3);
  assert.equal(callCount, 1);

  const second = await fetchWeatherByCity('杭州', { fetchImpl: mockFetch });
  assert.equal(second.ok, true);
  assert.equal(second.weather?.cached, true);
  assert.equal(callCount, 1);
  clearWeatherCache();
});

test('Settings API persists userCity & enableWeatherContext and /api/weather handles empty city cleanly', async () => {
  const db = new PriceLedgerDB(':memory:');
  const app = createApp(db, { authToken: null });
  try {
    const emptyRes = await inject(app, 'GET', '/api/weather');
    assert.equal(emptyRes.status, 200);
    assert.deepEqual(emptyRes.json(), { ok: true, city: '', weather: null });

    const patchRes = await inject(app, 'PATCH', '/api/settings', {
      userCity: '  杭州  ',
      enableWeatherContext: false,
    });
    assert.equal(patchRes.status, 200);
    const settingsAfterPatch = patchRes.json<{
      settings: { userCity: string; enableWeatherContext: boolean };
    }>().settings;
    assert.equal(settingsAfterPatch.userCity, '杭州');
    assert.equal(settingsAfterPatch.enableWeatherContext, false);

    const getRes = await inject(app, 'GET', '/api/settings');
    assert.equal(getRes.status, 200);
    const loaded = getRes.json<{
      settings: { userCity: string; enableWeatherContext: boolean };
    }>().settings;
    assert.equal(loaded.userCity, '杭州');
    assert.equal(loaded.enableWeatherContext, false);
  } finally {
    db.close();
  }
});
