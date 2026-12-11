import type { WeatherForecastDay, WeatherSnapshot } from '../../shared/types.js';

export interface CityCoords {
  name: string;
  lat: number;
  lon: number;
}

export const BUILTIN_CN_CITIES: Record<string, CityCoords> = {
  北京: { name: '北京', lat: 39.9042, lon: 116.4074 },
  上海: { name: '上海', lat: 31.2304, lon: 121.4737 },
  广州: { name: '广州', lat: 23.1291, lon: 113.2644 },
  深圳: { name: '深圳', lat: 22.5431, lon: 114.0579 },
  杭州: { name: '杭州', lat: 30.2741, lon: 120.1551 },
  南京: { name: '南京', lat: 32.0603, lon: 118.7969 },
  苏州: { name: '苏州', lat: 31.2989, lon: 120.5853 },
  成都: { name: '成都', lat: 30.5728, lon: 104.0668 },
  重庆: { name: '重庆', lat: 29.563, lon: 106.5516 },
  武汉: { name: '武汉', lat: 30.5928, lon: 114.3055 },
  西安: { name: '西安', lat: 34.3416, lon: 108.9398 },
  天津: { name: '天津', lat: 39.3434, lon: 117.3616 },
  长沙: { name: '长沙', lat: 28.2282, lon: 112.9388 },
  郑州: { name: '郑州', lat: 34.7466, lon: 113.6253 },
  青岛: { name: '青岛', lat: 36.0671, lon: 120.3826 },
  济南: { name: '济南', lat: 36.6512, lon: 117.1201 },
  宁波: { name: '宁波', lat: 29.8683, lon: 121.544 },
  厦门: { name: '厦门', lat: 24.4798, lon: 118.0894 },
  福州: { name: '福州', lat: 26.0745, lon: 119.2965 },
  合肥: { name: '合肥', lat: 31.8206, lon: 117.2272 },
  东莞: { name: '东莞', lat: 23.0205, lon: 113.7518 },
  佛山: { name: '佛山', lat: 23.0215, lon: 113.1214 },
  无锡: { name: '无锡', lat: 31.4912, lon: 120.3119 },
  昆明: { name: '昆明', lat: 25.0389, lon: 102.7183 },
  沈阳: { name: '沈阳', lat: 41.8057, lon: 123.4315 },
  大连: { name: '大连', lat: 38.914, lon: 121.6147 },
  哈尔滨: { name: '哈尔滨', lat: 45.8038, lon: 126.5349 },
  长春: { name: '长春', lat: 43.8171, lon: 125.3235 },
  太原: { name: '太原', lat: 37.8706, lon: 112.5489 },
  石家庄: { name: '石家庄', lat: 38.0428, lon: 114.5149 },
  南宁: { name: '南宁', lat: 22.817, lon: 108.3665 },
  海口: { name: '海口', lat: 20.044, lon: 110.1999 },
  三亚: { name: '三亚', lat: 18.2528, lon: 109.5119 },
  贵阳: { name: '贵阳', lat: 26.647, lon: 106.6302 },
  兰州: { name: '兰州', lat: 36.0611, lon: 103.8343 },
  银川: { name: '银川', lat: 38.4872, lon: 106.2309 },
  西宁: { name: '西宁', lat: 36.6171, lon: 101.7782 },
  呼和浩特: { name: '呼和浩特', lat: 40.8414, lon: 111.7519 },
  乌鲁木齐: { name: '乌鲁木齐', lat: 43.8256, lon: 87.6168 },
  拉萨: { name: '拉萨', lat: 29.65, lon: 91.1 },
  南昌: { name: '南昌', lat: 28.682, lon: 115.8579 },
  温州: { name: '温州', lat: 27.9943, lon: 120.6994 },
  常州: { name: '常州', lat: 31.8112, lon: 119.9741 },
  嘉兴: { name: '嘉兴', lat: 30.7468, lon: 120.7555 },
  珠海: { name: '珠海', lat: 22.2707, lon: 113.5767 },
  中山: { name: '中山', lat: 22.5176, lon: 113.3928 },
  惠州: { name: '惠州', lat: 23.1118, lon: 114.4162 },
  泉州: { name: '泉州', lat: 24.8741, lon: 118.6757 },
  徐州: { name: '徐州', lat: 34.2058, lon: 117.2841 },
  烟台: { name: '烟台', lat: 37.4638, lon: 121.4479 },
  威海: { name: '威海', lat: 37.5131, lon: 122.1204 },
  南通: { name: '南通', lat: 31.9802, lon: 120.8943 },
  绍兴: { name: '绍兴', lat: 30.0303, lon: 120.5802 },
  香港: { name: '香港', lat: 22.3193, lon: 114.1694 },
  澳门: { name: '澳门', lat: 22.1987, lon: 113.5439 },
  台北: { name: '台北', lat: 25.033, lon: 121.5654 },
};

const ENGLISH_TO_CN_CITY: Record<string, string> = {
  beijing: '北京',
  peking: '北京',
  shanghai: '上海',
  guangzhou: '广州',
  canton: '广州',
  shenzhen: '深圳',
  hangzhou: '杭州',
  nanjing: '南京',
  suzhou: '苏州',
  chengdu: '成都',
  chongqing: '重庆',
  wuhan: '武汉',
  xian: '西安',
  "xi'an": '西安',
  tianjin: '天津',
  changsha: '长沙',
  zhengzhou: '郑州',
  qingdao: '青岛',
  jinan: '济南',
  ningbo: '宁波',
  xiamen: '厦门',
  fuzhou: '福州',
  hefei: '合肥',
  dongguan: '东莞',
  foshan: '佛山',
  wuxi: '无锡',
  kunming: '昆明',
  shenyang: '沈阳',
  dalian: '大连',
  harbin: '哈尔滨',
  changchun: '长春',
  taiyuan: '太原',
  shijiazhuang: '石家庄',
  nanning: '南宁',
  haikou: '海口',
  sanya: '三亚',
  guiyang: '贵阳',
  lanzhou: '兰州',
  nanchang: '南昌',
  wenzhou: '温州',
  hongkong: '香港',
  'hong kong': '香港',
  macau: '澳门',
  taipei: '台北',
};

const WEATHER_CACHE_TTL_MS = 45 * 60 * 1000;
const weatherCache = new Map<string, { expiresAt: number; snapshot: WeatherSnapshot }>();

export function clearWeatherCache(): void {
  weatherCache.clear();
}

export function normalizeCityName(raw: string): string {
  const trimmed = (raw || '').trim();
  if (!trimmed) return '';
  const lower = trimmed.toLowerCase();
  if (ENGLISH_TO_CN_CITY[lower]) {
    return ENGLISH_TO_CN_CITY[lower];
  }
  return trimmed.replace(/(?:特别行政区|自治州|地区|市|省)$/u, '').trim() || trimmed;
}

export function resolveBuiltinCityCoords(city: string): CityCoords | null {
  const norm = normalizeCityName(city);
  if (!norm) return null;
  if (BUILTIN_CN_CITIES[norm]) return BUILTIN_CN_CITIES[norm];
  const rawTrim = (city || '').trim();
  if (BUILTIN_CN_CITIES[rawTrim]) return BUILTIN_CN_CITIES[rawTrim];
  return null;
}

export function wmoCodeToChinese(code: number): string {
  const c = Math.round(Number(code));
  if (!Number.isFinite(c)) return '多云';
  if (c === 0) return '晴';
  if (c === 1) return '晴间多云';
  if (c === 2) return '多云';
  if (c === 3) return '阴';
  if (c === 45 || c === 48) return '雾';
  if (c === 51 || c === 53 || c === 55) return '毛毛雨';
  if (c === 56 || c === 57) return '冻毛毛雨';
  if (c === 61) return '小雨';
  if (c === 63) return '中雨';
  if (c === 65) return '大雨';
  if (c === 66 || c === 67) return '冻雨';
  if (c === 71) return '小雪';
  if (c === 73) return '中雪';
  if (c === 75) return '大雪';
  if (c === 77) return '雪粒';
  if (c >= 80 && c <= 82) return '阵雨';
  if (c === 85 || c === 86) return '阵雪';
  if (c >= 95 && c <= 99) return '雷阵雨';
  return '多云';
}

async function fetchJsonTimeout<T>(
  url: string,
  timeoutMs: number,
  fetchImpl: typeof fetch
): Promise<T | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetchImpl(url, {
      method: 'GET',
      signal: controller.signal,
      headers: {
        'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8',
      },
    });
    if (!res.ok) return null;
    return (await res.json()) as T;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function resolveCityCoords(
  city: string,
  timeoutMs: number,
  fetchImpl: typeof fetch
): Promise<CityCoords | null> {
  const builtin = resolveBuiltinCityCoords(city);
  if (builtin) return builtin;

  const norm = normalizeCityName(city);
  if (!norm) return null;

  const geoUrl = `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(
    norm
  )}&count=3&language=zh&format=json`;
  const geo = await fetchJsonTimeout<{
    results?: Array<{
      name?: string;
      latitude?: number;
      longitude?: number;
      country_code?: string;
    }>;
  }>(geoUrl, Math.min(timeoutMs, 2500), fetchImpl);

  const list = Array.isArray(geo?.results) ? geo.results : [];
  if (list.length === 0) return null;

  const cnHit = list.find((r) => (r.country_code || '').toUpperCase() === 'CN') ?? list[0];
  if (typeof cnHit.latitude !== 'number' || typeof cnHit.longitude !== 'number') {
    return null;
  }
  return {
    name: norm,
    lat: cnHit.latitude,
    lon: cnHit.longitude,
  };
}

async function fetchFromWttr(
  city: string,
  timeoutMs: number,
  fetchImpl: typeof fetch
): Promise<WeatherSnapshot | null> {
  const clean = normalizeCityName(city);
  if (!clean) return null;
  const url = `https://wttr.in/${encodeURIComponent(clean)}?format=j1&lang=zh`;
  const data = await fetchJsonTimeout<{
    current_condition?: Array<{
      temp_C?: string;
      FeelsLikeC?: string;
      humidity?: string;
      weatherCode?: string;
      lang_zh?: Array<{ value?: string }>;
      weatherDesc?: Array<{ value?: string }>;
    }>;
    weather?: Array<{
      date?: string;
      maxtempC?: string;
      mintempC?: string;
      hourly?: Array<{ chanceofrain?: string; lang_zh?: Array<{ value?: string }> }>;
    }>;
  }>(url, timeoutMs, fetchImpl);

  const cur = data?.current_condition?.[0];
  if (!cur) return null;

  const temp = Number(cur.temp_C);
  if (!Number.isFinite(temp)) return null;
  const apparent = Number(cur.FeelsLikeC);
  const humidity = Number(cur.humidity);
  const code = Number(cur.weatherCode) || 0;
  const condition =
    cur.lang_zh?.[0]?.value?.trim() ||
    cur.weatherDesc?.[0]?.value?.trim() ||
    wmoCodeToChinese(code);

  const forecast: WeatherForecastDay[] = (data?.weather ?? []).slice(0, 4).map((d) => {
    const midHour = d.hourly?.[Math.floor((d.hourly?.length || 0) / 2)];
    const rainProb = Number(midHour?.chanceofrain);
    return {
      date: String(d.date || ''),
      condition: midHour?.lang_zh?.[0]?.value?.trim() || condition,
      tempMin: Number(d.mintempC) || temp,
      tempMax: Number(d.maxtempC) || temp,
      precipProb: Number.isFinite(rainProb) ? rainProb : null,
    };
  });

  return {
    city: clean,
    temperature: temp,
    apparentTemperature: Number.isFinite(apparent) ? apparent : temp,
    humidity: Number.isFinite(humidity) ? humidity : null,
    condition,
    weatherCode: code,
    forecast,
    fetchedAt: new Date().toISOString(),
    source: 'wttr',
  };
}

export async function fetchWeatherByCity(
  city: string,
  opts?: { force?: boolean; timeoutMs?: number; fetchImpl?: typeof fetch }
): Promise<{ ok: boolean; weather?: WeatherSnapshot; error?: string }> {
  const cleanCity = normalizeCityName(city);
  if (!cleanCity) {
    return { ok: false, error: '请先设置常驻城市' };
  }

  const cacheKey = cleanCity.toLowerCase();
  if (!opts?.force) {
    const hit = weatherCache.get(cacheKey);
    if (hit && hit.expiresAt > Date.now()) {
      return {
        ok: true,
        weather: { ...hit.snapshot, cached: true },
      };
    }
  }

  const timeoutMs = opts?.timeoutMs ?? 2800;
  const fetchImpl = opts?.fetchImpl ?? fetch;

  const coords = await resolveCityCoords(cleanCity, timeoutMs, fetchImpl);
  if (coords) {
    const url = `https://api.open-meteo.com/v1/forecast?latitude=${coords.lat}&longitude=${coords.lon}&current=temperature_2m,relative_humidity_2m,apparent_temperature,weather_code&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max&timezone=Asia%2FShanghai&forecast_days=4`;
    const json = await fetchJsonTimeout<{
      current?: {
        temperature_2m?: number;
        relative_humidity_2m?: number;
        apparent_temperature?: number;
        weather_code?: number;
      };
      daily?: {
        time?: string[];
        weather_code?: number[];
        temperature_2m_max?: number[];
        temperature_2m_min?: number[];
        precipitation_probability_max?: Array<number | null>;
      };
    }>(url, timeoutMs, fetchImpl);

    if (json?.current && typeof json.current.temperature_2m === 'number') {
      const code = Number(json.current.weather_code ?? 0);
      const dates = json.daily?.time ?? [];
      const codes = json.daily?.weather_code ?? [];
      const maxTemps = json.daily?.temperature_2m_max ?? [];
      const minTemps = json.daily?.temperature_2m_min ?? [];
      const precipProbs = json.daily?.precipitation_probability_max ?? [];

      const forecast: WeatherForecastDay[] = dates.slice(0, 4).map((date, idx) => ({
        date,
        condition: wmoCodeToChinese(Number(codes[idx] ?? code)),
        tempMin: Math.round(Number(minTemps[idx] ?? json.current!.temperature_2m!)),
        tempMax: Math.round(Number(maxTemps[idx] ?? json.current!.temperature_2m!)),
        precipProb:
          typeof precipProbs[idx] === 'number' ? Math.round(precipProbs[idx] as number) : null,
      }));

      const snapshot: WeatherSnapshot = {
        city: coords.name,
        latitude: coords.lat,
        longitude: coords.lon,
        temperature: Math.round(json.current.temperature_2m * 10) / 10,
        apparentTemperature:
          typeof json.current.apparent_temperature === 'number'
            ? Math.round(json.current.apparent_temperature * 10) / 10
            : Math.round(json.current.temperature_2m * 10) / 10,
        humidity:
          typeof json.current.relative_humidity_2m === 'number'
            ? Math.round(json.current.relative_humidity_2m)
            : null,
        condition: wmoCodeToChinese(code),
        weatherCode: code,
        forecast,
        fetchedAt: new Date().toISOString(),
        source: 'open-meteo',
      };

      weatherCache.set(cacheKey, {
        expiresAt: Date.now() + WEATHER_CACHE_TTL_MS,
        snapshot,
      });

      return { ok: true, weather: snapshot };
    }
  }

  // Fallback to wttr.in
  const wttrSnap = await fetchFromWttr(cleanCity, timeoutMs, fetchImpl);
  if (wttrSnap) {
    weatherCache.set(cacheKey, {
      expiresAt: Date.now() + WEATHER_CACHE_TTL_MS,
      snapshot: wttrSnap,
    });
    return { ok: true, weather: wttrSnap };
  }

  return { ok: false, error: `暂未获取到「${cleanCity}」的实时天气（网络超时或城市名未识别）` };
}

export async function detectCityByIp(opts?: {
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}): Promise<{
  ok: boolean;
  city?: string;
  region?: string;
  countryCode?: string;
  isProxySuspected?: boolean;
  error?: string;
}> {
  const timeoutMs = opts?.timeoutMs ?? 2800;
  const fetchImpl = opts?.fetchImpl ?? fetch;

  // Primary: ipwho.is
  const res1 = await fetchJsonTimeout<{
    success?: boolean;
    city?: string;
    region?: string;
    country_code?: string;
  }>('https://ipwho.is/?lang=zh-CN', timeoutMs, fetchImpl);

  if (res1 && res1.success !== false && res1.city) {
    const countryCode = (res1.country_code || '').toUpperCase();
    const city = normalizeCityName(res1.city);
    return {
      ok: true,
      city,
      region: (res1.region || '').trim() || undefined,
      countryCode: countryCode || undefined,
      isProxySuspected: Boolean(countryCode && countryCode !== 'CN'),
    };
  }

  // Fallback: ipapi.co
  const res2 = await fetchJsonTimeout<{
    city?: string;
    region?: string;
    country_code?: string;
  }>('https://ipapi.co/json/', timeoutMs, fetchImpl);

  if (res2 && res2.city) {
    const countryCode = (res2.country_code || '').toUpperCase();
    const city = normalizeCityName(res2.city);
    return {
      ok: true,
      city,
      region: (res2.region || '').trim() || undefined,
      countryCode: countryCode || undefined,
      isProxySuspected: Boolean(countryCode && countryCode !== 'CN'),
    };
  }

  return { ok: false, error: '自动定位超时或不可用，请手动输入常驻城市（如：杭州）' };
}

export function formatWeatherPromptContext(
  city: string,
  weather: WeatherSnapshot | null
): string {
  const cleanCity = (city || '').trim();
  if (!cleanCity) return '';

  const guidance =
    '使用原则：仅当问题与季节气候（服饰/鞋履/寝具被芯/空调/除湿机/加湿器/取暖器/防晒/雨具/户外）、水质、各地以旧换新国补/消费券或近期物流送达时效强相关时才主动结合；若问题与气候地域无关（如内存条/固态硬盘/充电宝/数据线），请勿生硬提及天气。';

  if (!weather) {
    return `\n【用户所在城市参考】\n常驻城市：${cleanCity}（本次未拉取到实时气象详情，仅作地域/国补/季节背景参考）\n${guidance}\n`;
  }

  const humidityStr = weather.humidity !== null ? `，湿度 ${weather.humidity}%` : '';
  const forecastStr =
    weather.forecast.length > 0
      ? weather.forecast
          .slice(0, 3)
          .map((d) => {
            const md = d.date.length >= 10 ? d.date.slice(5) : d.date;
            const rain =
              d.precipProb !== null && d.precipProb >= 30 ? `(降水${d.precipProb}%)` : '';
            return `${md} ${d.condition} ${d.tempMin}~${d.tempMax}°C${rain}`;
          })
          .join('；')
      : '暂无';

  return `\n【用户所在城市与天气参考】
城市：${weather.city}｜当前：${weather.condition} ${weather.temperature}°C（体感 ${weather.apparentTemperature}°C${humidityStr}）
近3日预报：${forecastStr}
${guidance}\n`;
}
