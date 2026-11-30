// Live data for the fishing conditions page: NOAA tides/observations + NWS forecast.
// Every fetcher is fail-soft (returns null / empty) so the page always renders.

import type { Area } from './areas'

const NOAA = 'https://api.tidesandcurrents.noaa.gov/api/prod/datagetter'
const NWS_HEADERS = { 'User-Agent': 'garretperez.com fishing conditions', Accept: 'application/geo+json' }
const REVALIDATE = 900 // 15 minutes

async function getJson(url: string, init?: RequestInit): Promise<any | null> {
  try {
    const res = await fetch(url, {
      ...init,
      next: { revalidate: REVALIDATE },
      signal: AbortSignal.timeout(9000),
    } as RequestInit)
    if (!res.ok) return null
    return await res.json()
  } catch {
    return null
  }
}

async function noaa(params: Record<string, string>): Promise<any | null> {
  const q = new URLSearchParams({
    application: 'garretperez_fishing',
    time_zone: 'gmt',
    units: 'english',
    format: 'json',
    ...params,
  })
  const j = await getJson(`${NOAA}?${q.toString()}`)
  if (!j || j.error) return null
  return j
}

/** "2026-11-30 20:48" (GMT) → epoch ms */
function gmtMs(s: string): number {
  const m = /^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2})/.exec(s)
  if (!m) return NaN
  return Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5])
}

const ymd = (ms: number) => {
  const d = new Date(ms)
  return `${d.getUTCFullYear()}${String(d.getUTCMonth() + 1).padStart(2, '0')}${String(d.getUTCDate()).padStart(2, '0')}`
}

// ── tides ────────────────────────────────────────────────────────

export interface TideExtreme { t: number; v: number; type: 'H' | 'L' }

export async function getTides(station: string, fromMs: number, toMs: number): Promise<TideExtreme[]> {
  const j = await noaa({
    product: 'predictions',
    station,
    datum: 'MLLW',
    interval: 'hilo',
    begin_date: ymd(fromMs - 36 * 3_600_000),
    end_date: ymd(toMs + 36 * 3_600_000),
  })
  const rows: any[] = j?.predictions ?? []
  return rows
    .map((r) => ({ t: gmtMs(r.t), v: parseFloat(r.v), type: r.type as 'H' | 'L' }))
    .filter((r) => Number.isFinite(r.t) && Number.isFinite(r.v))
    .sort((a, b) => a.t - b.t)
}

// ── live observations ────────────────────────────────────────────

export interface Obs {
  station: string
  stationName: string
  waterTempF: number | null
  airTempF: number | null
  windMph: number | null
  gustMph: number | null
  windDirDeg: number | null
  windDirTxt: string | null
  pressureHpa: number | null
  /** change over the last 3 hours (hPa) */
  pressureChange3h: number | null
  /** change over the last 12 hours (hPa) */
  pressureChange12h: number | null
  observedAt: number | null
}

const KT_TO_MPH = 1.15078

const lastVal = (j: any): number | null => {
  const v = parseFloat(j?.data?.[j.data.length - 1]?.v)
  return Number.isFinite(v) ? v : null
}

export async function getObs(station: string, stationName: string): Promise<Obs> {
  const [water, air, wind, press] = await Promise.all([
    noaa({ product: 'water_temperature', station, date: 'latest' }),
    noaa({ product: 'air_temperature', station, date: 'latest' }),
    noaa({ product: 'wind', station, date: 'latest' }),
    noaa({ product: 'air_pressure', station, date: 'recent' }),
  ])

  let pressureHpa: number | null = null
  let c3: number | null = null
  let c12: number | null = null
  let observedAt: number | null = null
  const series: { t: number; v: number }[] = (press?.data ?? [])
    .map((r: any) => ({ t: gmtMs(r.t), v: parseFloat(r.v) }))
    .filter((r: any) => Number.isFinite(r.t) && Number.isFinite(r.v))
  if (series.length) {
    const last = series[series.length - 1]
    pressureHpa = last.v
    observedAt = last.t
    const at = (hoursAgo: number) => {
      const target = last.t - hoursAgo * 3_600_000
      let best = series[0]
      for (const p of series) if (Math.abs(p.t - target) < Math.abs(best.t - target)) best = p
      return Math.abs(best.t - target) < 40 * 60_000 ? best.v : null
    }
    const p3 = at(3)
    const p12 = at(12)
    c3 = p3 === null ? null : last.v - p3
    c12 = p12 === null ? null : last.v - p12
  }

  const w = wind?.data?.[wind.data.length - 1]
  const speed = parseFloat(w?.s)
  const gust = parseFloat(w?.g)
  const dir = parseFloat(w?.d)

  return {
    station,
    stationName,
    waterTempF: lastVal(water),
    airTempF: lastVal(air),
    windMph: Number.isFinite(speed) ? speed * KT_TO_MPH : null,
    gustMph: Number.isFinite(gust) ? gust * KT_TO_MPH : null,
    windDirDeg: Number.isFinite(dir) ? dir : null,
    windDirTxt: typeof w?.dr === 'string' ? w.dr : null,
    pressureHpa,
    pressureChange3h: c3,
    pressureChange12h: c12,
    observedAt,
  }
}

// ── NWS forecast ─────────────────────────────────────────────────

export interface WxHour {
  t: number // hour start (epoch ms)
  tempF: number
  windMph: number
  gustMph: number | null
  windDir: string
  pop: number // chance of precipitation %
  sky: number | null // cloud cover %
  short: string
  isDay: boolean
}

function parseWind(s: string | undefined): number {
  const nums = (s ?? '').match(/\d+/g)?.map(Number) ?? []
  if (!nums.length) return 0
  return nums.reduce((a, b) => a + b, 0) / nums.length
}

/** "2026-11-30T21:00:00+00:00/PT3H" → [startMs, hours] */
function parseValidTime(v: string): [number, number] | null {
  const [start, dur] = v.split('/')
  const t = Date.parse(start)
  if (!Number.isFinite(t)) return null
  const m = /^P(?:(\d+)D)?(?:T(?:(\d+)H)?)?$/.exec(dur ?? '')
  if (!m) return [t, 1]
  return [t, (m[1] ? +m[1] * 24 : 0) + (m[2] ? +m[2] : 0) || 1]
}

function expandGrid(prop: any, convert: (n: number) => number): Map<number, number> {
  const out = new Map<number, number>()
  for (const row of prop?.values ?? []) {
    if (typeof row.value !== 'number') continue
    const pv = parseValidTime(row.validTime)
    if (!pv) continue
    const [t0, hrs] = pv
    for (let i = 0; i < hrs; i++) out.set(t0 + i * 3_600_000, convert(row.value))
  }
  return out
}

export async function getForecast(lat: number, lon: number): Promise<WxHour[]> {
  const pt = await getJson(`https://api.weather.gov/points/${lat.toFixed(4)},${lon.toFixed(4)}`, { headers: NWS_HEADERS })
  const hourlyUrl: string | undefined = pt?.properties?.forecastHourly
  const gridUrl: string | undefined = pt?.properties?.forecastGridData
  if (!hourlyUrl) return []

  const [hourly, grid] = await Promise.all([
    getJson(hourlyUrl, { headers: NWS_HEADERS }),
    gridUrl ? getJson(gridUrl, { headers: NWS_HEADERS }) : Promise.resolve(null),
  ])
  const periods: any[] = hourly?.properties?.periods ?? []
  if (!periods.length) return []

  const gust = expandGrid(grid?.properties?.windGust, (kmh) => kmh * 0.621371)
  const sky = expandGrid(grid?.properties?.skyCover, (n) => n)

  const out: WxHour[] = []
  for (const p of periods) {
    const t = Date.parse(p.startTime)
    if (!Number.isFinite(t)) continue
    // snap to the hour so lookups line up with grid data
    const hour = Math.floor(t / 3_600_000) * 3_600_000
    out.push({
      t: hour,
      tempF: typeof p.temperature === 'number' ? p.temperature : NaN,
      windMph: parseWind(p.windSpeed),
      gustMph: gust.get(hour) ?? null,
      windDir: String(p.windDirection ?? ''),
      pop: typeof p.probabilityOfPrecipitation?.value === 'number' ? p.probabilityOfPrecipitation.value : 0,
      sky: sky.get(hour) ?? null,
      short: String(p.shortForecast ?? ''),
      isDay: !!p.isDaytime,
    })
  }
  return out
}

// ── everything for an area ───────────────────────────────────────

export interface AreaData {
  tides: TideExtreme[]
  obs: Obs
  forecast: WxHour[]
  fetchedAt: number
}

export async function getAreaData(area: Area, fromMs: number, toMs: number): Promise<AreaData> {
  const [tides, obs, forecast] = await Promise.all([
    area.tideStation ? getTides(area.tideStation, fromMs, toMs) : Promise.resolve([] as TideExtreme[]),
    getObs(area.obsStation, area.obsName),
    getForecast(area.lat, area.lon),
  ])
  return { tides, obs, forecast, fetchedAt: Date.now() }
}
