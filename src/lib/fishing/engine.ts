// Fishing-conditions engine: turns tides + forecast + sun/moon + observations into
// an hourly score (0-100), daily outlook, best windows, species ratings and a game plan.

import type { Area } from './areas'
import type { AreaData, Obs, TideExtreme, WxHour } from './data'
import { moonInfo, nextPhase, skyEvents, sunAltitude, type MoonInfo, type SkyEvents, type Solunar } from './astro'
import { HOUR, MIN, dayKey, dayStartOf, fmtTime, nextDayStart } from './time'

const clamp = (n: number, lo = 0, hi = 100) => Math.max(lo, Math.min(hi, n))
const avg = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0)

// ── tide interpolation ───────────────────────────────────────────

export interface TideState {
  h: number // height (ft above MLLW)
  norm: number // 0 slack … 1 max flow
  dir: 'rising' | 'falling' | 'slack'
  range: number // size of the current swing (ft)
  next: TideExtreme
  prev: TideExtreme
}

export function tideAt(ext: TideExtreme[], t: number): TideState | null {
  for (let i = 0; i < ext.length - 1; i++) {
    const a = ext[i]
    const b = ext[i + 1]
    if (t >= a.t && t < b.t) {
      const frac = (t - a.t) / (b.t - a.t)
      const h = a.v + (b.v - a.v) * ((1 - Math.cos(Math.PI * frac)) / 2)
      const norm = Math.sin(Math.PI * frac)
      const rising = b.v > a.v
      return { h, norm, dir: norm < 0.22 ? 'slack' : rising ? 'rising' : 'falling', range: Math.abs(b.v - a.v), next: b, prev: a }
    }
  }
  return null
}

// ── component scores ─────────────────────────────────────────────

function interp(points: [number, number][], x: number): number {
  if (x <= points[0][0]) return points[0][1]
  for (let i = 1; i < points.length; i++) {
    if (x <= points[i][0]) {
      const [x0, y0] = points[i - 1]
      const [x1, y1] = points[i]
      return y0 + ((y1 - y0) * (x - x0)) / (x1 - x0)
    }
  }
  return points[points.length - 1][1]
}

const windScore = (mph: number, gust: number | null) => {
  const eff = gust && gust > mph ? mph * 0.65 + gust * 0.35 : mph
  return interp([[0, 90], [4, 96], [9, 86], [14, 66], [19, 42], [25, 20], [35, 4]], eff)
}

function weatherScore(h: WxHour | undefined): number {
  if (!h) return 65
  const s = h.short.toLowerCase()
  let sc = 90
  if (/thunder|storm|tornado|hail/.test(s)) sc = 6
  else if (h.pop >= 70) sc = 30
  else if (h.pop >= 40) sc = 55
  else if (h.pop >= 20) sc = 76
  if (/fog|haze|smoke/.test(s)) sc -= 8
  if (Number.isFinite(h.tempF)) {
    if (h.tempF < 38) sc -= 24
    else if (h.tempF < 48) sc -= 10
    else if (h.tempF > 97) sc -= 20
    else if (h.tempF > 92) sc -= 8
  }
  if (h.sky !== null && h.sky >= 70 && h.isDay && h.pop < 40) sc += 4 // overcast = less spooky fish
  return clamp(sc)
}

function pressureScore(c3: number | null): number {
  if (c3 === null) return 65
  if (c3 <= -4) return 68 // plunging: front/storm imminent
  if (c3 <= -1) return 93 // falling: pre-front feeding
  if (c3 <= -0.3) return 84
  if (c3 < 0.3) return 70 // stable
  if (c3 < 1.5) return 58
  return 40 // rising fast: post-front lockjaw
}

// ── hours ────────────────────────────────────────────────────────

export interface HourRow {
  t: number
  wx?: WxHour
  tide?: TideState | null
  sunUp: boolean
  light: 'dawn' | 'dusk' | 'day' | 'night'
  solKind: 'major' | 'minor' | null
  comp: { tide?: number; sol: number; light: number; wind: number; wx: number; press: number }
  score: number
}

export interface Window3 { start: number; end: number; score: number }

export interface DaySummary {
  index: number
  start: number
  end: number
  key: string
  moon: MoonInfo
  sunrise: number | null
  sunset: number | null
  hiF: number | null
  loF: number | null
  meanF: number | null
  windDirDay: string
  windAvg: number | null
  windMax: number | null
  gustMax: number | null
  popMax: number
  short: string
  tideRange: number | null
  best: Window3 | null
  score: number
  label: string
  hours: HourRow[]
  hasForecast: boolean
}

export function scoreLabel(s: number): string {
  if (s >= 80) return 'Excellent'
  if (s >= 65) return 'Good'
  if (s >= 50) return 'Fair'
  if (s >= 35) return 'Slow'
  return 'Poor'
}

export function scoreColor(s: number): string {
  if (s >= 80) return '#4ade80'
  if (s >= 65) return '#a3e635'
  if (s >= 50) return '#facc15'
  if (s >= 35) return '#fb923c'
  return '#ef4444'
}

export interface Report {
  area: Area
  now: number
  days: DaySummary[]
  obs: Obs
  events: SkyEvents
  tides: TideExtreme[]
  tideNow: TideState | null
  moonNow: MoonInfo
  nextFull: number | null
  nextNew: number | null
  waterTempF: number | null
  waterTempEstimated: boolean
  nextBest: Window3 | null
  ok: { tides: boolean; forecast: boolean; obs: boolean }
  fetchedAt: number
}

const DAYS = 7

export function buildReport(area: Area, data: AreaData, now: number): Report {
  const salt = area.kind === 'salt'
  const dayStarts: number[] = [dayStartOf(now)]
  for (let i = 0; i < DAYS; i++) dayStarts.push(nextDayStart(dayStarts[i]))

  const events = skyEvents(dayStarts[0] - 36 * HOUR, dayStarts[DAYS] + 36 * HOUR, area.lat, area.lon)
  const wxByHour = new Map<number, WxHour>()
  for (const w of data.forecast) wxByHour.set(w.t, w)
  const { obs, tides } = data

  const tideNow = salt ? tideAt(tides, now) : null
  const moonNow = moonInfo(now)

  // Water temperature: measured for salt; estimated from air temps for ponds
  let waterTempF = obs.waterTempF
  let waterTempEstimated = false
  if (!salt) {
    const next72 = data.forecast.filter((w) => w.t >= now - 24 * HOUR && w.t < now + 48 * HOUR && Number.isFinite(w.tempF))
    waterTempF = next72.length ? Math.round(avg(next72.map((w) => w.tempF)) - 2) : null
    waterTempEstimated = waterTempF !== null
  }

  const days: DaySummary[] = []
  for (let d = 0; d < DAYS; d++) {
    const start = dayStarts[d]
    const end = dayStarts[d + 1]
    const sunrise = events.sunrises.find((s) => s >= start && s < end) ?? null
    const sunset = events.sunsets.find((s) => s >= start && s < end) ?? null
    const sunEvents = [...events.sunrises, ...events.sunsets]
    const phase = moonInfo(start + 12 * HOUR)

    const hours: HourRow[] = []
    for (let t = start; t < end; t += HOUR) {
      const mid = t + 30 * MIN
      const wx = wxByHour.get(t)
      const tide = salt ? tideAt(tides, mid) : null

      // light
      const dm = Math.min(...sunEvents.map((e) => Math.abs(mid - e) / MIN))
      const sunUp = sunAltitude(mid, area.lat, area.lon) > -0.833
      let light: HourRow['light'] = sunUp ? 'day' : 'night'
      let lightScore: number
      if (dm <= 45) {
        light = events.sunrises.some((e) => Math.abs(mid - e) / MIN <= 45) ? 'dawn' : 'dusk'
        lightScore = 100
      } else if (dm <= 105) {
        light = events.sunrises.some((e) => Math.abs(mid - e) / MIN <= 105) ? 'dawn' : 'dusk'
        lightScore = 85
      } else if (sunUp) {
        const temp = wx?.tempF
        lightScore = temp !== undefined && temp >= 90 ? 34 : temp !== undefined && temp >= 82 ? 50 : 62
      } else {
        lightScore = moonInfo(mid).fraction > 0.6 ? 58 : 48
      }

      // solunar
      let sol = 42 + 14 * Math.abs(Math.cos(2 * Math.PI * phase.phase))
      let solKind: HourRow['solKind'] = null
      for (const w of events.solunar as Solunar[]) {
        if (mid < w.start || mid > w.end) continue
        const off = Math.abs(mid - w.center) / MIN
        const v = w.kind === 'major' ? 100 - (15 * off) / 60 : 85 - (15 * off) / 30
        if (v > sol) {
          sol = v
          solKind = w.kind
        }
      }

      // wind
      let wind = 65
      if (wx) wind = windScore(wx.windMph, wx.gustMph)
      else if (obs.windMph !== null && Math.abs(mid - now) < 2 * HOUR) wind = windScore(obs.windMph, obs.gustMph)

      // pressure trend fades out over ~30 h
      const ahead = (mid - now) / HOUR
      const w = ahead < 0 ? 0.6 : clamp(1 - ahead / 30, 0, 1)
      const press = 65 * (1 - w) + pressureScore(obs.pressureChange3h) * w

      const comp: HourRow['comp'] = {
        sol,
        light: lightScore,
        wind,
        wx: weatherScore(wx),
        press,
      }
      let total: number
      if (salt && tide) {
        const sizeFactor = 0.55 + 0.45 * Math.min(1, tide.range / 1.6)
        comp.tide = 25 + 75 * Math.pow(tide.norm, 0.8) * sizeFactor
        total = (comp.tide * 0.24 + sol * 0.14 + lightScore * 0.2 + wind * 0.2 + comp.wx * 0.14 + press * 0.08) / 1.0
      } else {
        total = (sol * 0.17 + lightScore * 0.25 + wind * 0.2 + comp.wx * 0.2 + press * 0.1) / 0.92
      }
      // storms cap the whole hour
      if (comp.wx <= 10) total = Math.min(total, 25)

      hours.push({ t, wx, tide, sunUp, light, solKind, comp, score: Math.round(clamp(total)) })
    }

    // best 3-hour window, preferably around daylight
    const lo = (sunrise ?? start + 6 * HOUR) - 90 * MIN
    const hi = (sunset ?? start + 18 * HOUR) + 90 * MIN
    let best: Window3 | null = null
    for (let i = 0; i + 2 < hours.length; i++) {
      if (hours[i].t < lo || hours[i + 2].t + HOUR > hi + HOUR) continue
      const s = avg([hours[i].score, hours[i + 1].score, hours[i + 2].score])
      if (!best || s > best.score) best = { start: hours[i].t, end: hours[i + 2].t + HOUR, score: s }
    }
    if (best) best = { ...best, score: Math.round(best.score) }
    const active = hours.filter((h) => h.t >= lo && h.t <= hi)
    const meanActive = avg((active.length ? active : hours).map((h) => h.score))
    const score = Math.round(best ? 0.65 * best.score + 0.35 * meanActive : meanActive)

    const wxHours = hours.map((h) => h.wx).filter((x): x is WxHour => !!x)
    const temps = wxHours.map((x) => x.tempF).filter(Number.isFinite)
    const dayWx = wxHours.filter((x) => x.isDay)
    const shortCount = new Map<string, number>()
    for (const x of dayWx.length ? dayWx : wxHours) shortCount.set(x.short, (shortCount.get(x.short) ?? 0) + 1)
    const short = Array.from(shortCount.entries()).sort((a, b) => b[1] - a[1])[0]?.[0] ?? ''
    const dayExt = tides.filter((e) => e.t >= start && e.t < end)

    days.push({
      index: d,
      start,
      end,
      key: dayKey(start),
      moon: phase,
      sunrise,
      sunset,
      hiF: temps.length ? Math.max(...temps) : null,
      loF: temps.length ? Math.min(...temps) : null,
      meanF: temps.length ? avg(temps) : null,
      windDirDay: (dayWx.length ? dayWx : wxHours)[0]?.windDir ?? '',
      windAvg: wxHours.length ? avg(wxHours.map((x) => x.windMph)) : null,
      windMax: wxHours.length ? Math.max(...wxHours.map((x) => x.windMph)) : null,
      gustMax: wxHours.some((x) => x.gustMph !== null) ? Math.max(...wxHours.map((x) => x.gustMph ?? 0)) : null,
      popMax: wxHours.length ? Math.max(...wxHours.map((x) => x.pop)) : 0,
      short,
      tideRange: dayExt.length >= 2 ? Math.max(...dayExt.map((e) => e.v)) - Math.min(...dayExt.map((e) => e.v)) : null,
      best,
      score,
      label: scoreLabel(score),
      hours,
      hasForecast: wxHours.length > 0,
    })
  }

  // next best 3-hour window from now across the whole week
  const all = days.flatMap((d) => d.hours)
  let nextBest: Window3 | null = null
  for (let i = 0; i + 2 < all.length; i++) {
    if (all[i + 2].t + HOUR <= now) continue
    const h0 = all[i]
    if (!h0.sunUp && h0.light === 'night' && !all[i + 2].sunUp && all[i + 1].light === 'night') continue // skip pure-night windows
    const s = avg([all[i].score, all[i + 1].score, all[i + 2].score])
    if (!nextBest || s > nextBest.score) nextBest = { start: Math.max(all[i].t, now), end: all[i + 2].t + HOUR, score: Math.round(s) }
  }

  return {
    area,
    now,
    days,
    obs,
    events,
    tides,
    tideNow,
    moonNow,
    nextFull: nextPhase(0.5, now),
    nextNew: nextPhase(0, now),
    waterTempF,
    waterTempEstimated,
    nextBest,
    ok: { tides: !salt || tides.length > 1, forecast: data.forecast.length > 0, obs: obs.pressureHpa !== null || obs.waterTempF !== null },
    fetchedAt: data.fetchedAt,
  }
}

// ── per-day events for the almanac ───────────────────────────────

export function dayEvents(r: Report, day: DaySummary) {
  const inDay = (xs: number[]) => xs.filter((x) => x >= day.start && x < day.end)
  return {
    dawn: inDay(r.events.dawns)[0] ?? null,
    sunrise: day.sunrise,
    sunset: day.sunset,
    dusk: inDay(r.events.dusks)[0] ?? null,
    moonrise: inDay(r.events.moonrises)[0] ?? null,
    moonset: inDay(r.events.moonsets)[0] ?? null,
    transit: inDay(r.events.transits)[0] ?? null,
    underfoot: inDay(r.events.underfoots)[0] ?? null,
    solunar: r.events.solunar.filter((s) => s.center >= day.start && s.center < day.end),
    tides: r.tides.filter((e) => e.t >= day.start && e.t < day.end),
  }
}

// A front = the next day's average temperature is well below this day's.
function frontAhead(r: Report, day: DaySummary): boolean {
  const next = r.days[day.index + 1]
  if (!next || day.meanF === null || next.meanF === null) return false
  const drop = day.meanF - next.meanF
  return drop >= 8 || (drop >= 6 && /^(N|NNW|NW|NNE)$/.test(next.windDirDay))
}

function frontPassed(r: Report, day: DaySummary): boolean {
  const prev = r.days[day.index - 1]
  if (!prev || day.meanF === null || prev.meanF === null) return false
  return prev.meanF - day.meanF >= 8
}

// ── species ──────────────────────────────────────────────────────

type CompKey = 'tide' | 'sol' | 'light' | 'wind' | 'wx' | 'press' | 'temp'

interface SpeciesDef {
  id: string
  name: string
  emoji: string
  kind: 'salt' | 'fresh'
  fit: [number, number, number, number] // min, ideal-lo, ideal-hi, max (water °F)
  w: Partial<Record<CompKey, number>>
  windTolerance: number // 0..1, softens wind penalty
  baits: string
  where: string
  bonus?: (ctx: SpeciesCtx) => { pts: number; note: string } | null
}

interface SpeciesCtx {
  month: number // 1-12
  waterF: number | null
  cold: boolean
  night: number // avg light for night hours (unused for most)
  tideMove: number // 0..100
  windAvg: number
  windDir: string
  frontNear: boolean
  salt: boolean
}

const SPECIES: SpeciesDef[] = [
  {
    id: 'trout', name: 'Speckled Trout', emoji: '🐟', kind: 'salt', fit: [48, 60, 80, 92],
    w: { tide: 0.25, light: 0.22, wind: 0.2, sol: 0.05, wx: 0.08, temp: 0.2 }, windTolerance: 0.15,
    baits: 'Live shrimp under a popping cork, soft plastics, topwater at first light',
    where: 'Grass flats, shell reefs and drains; work the edges of moving water',
    bonus: (c) => (c.windDir.startsWith('N') && c.windAvg < 15 ? { pts: 4, note: 'North wind clears the water, which trout like' } : null),
  },
  {
    id: 'redfish', name: 'Redfish', emoji: '🔴', kind: 'salt', fit: [45, 58, 88, 98],
    w: { tide: 0.28, light: 0.1, wind: 0.12, sol: 0.1, wx: 0.1, temp: 0.12 }, windTolerance: 0.5,
    baits: 'Cut mullet or crab on the bottom, gold spoons, soft plastics on a jighead',
    where: 'Marsh edges, oyster shell, jetties and potholes; shallow when the tide is high',
    bonus: (c) => (c.tideMove > 70 ? { pts: 5, note: 'Strong tide movement pushes reds up to feed' } : null),
  },
  {
    id: 'flounder', name: 'Flounder', emoji: '🐟', kind: 'salt', fit: [52, 62, 80, 90],
    w: { tide: 0.3, light: 0.12, wind: 0.13, sol: 0.05, wx: 0.1, temp: 0.3 }, windTolerance: 0.3,
    baits: 'Live mud minnows or finger mullet on a Carolina rig; slow-drag jigs',
    where: 'Drains, channel edges, pier pilings and gut mouths; fish the bottom',
    bonus: (c) =>
      c.month >= 10 && c.month <= 12 && c.frontNear
        ? { pts: 6, note: 'Fall flounder run: fronts push fish toward the passes (check TPWD season rules)' }
        : c.month >= 10 && c.month <= 12
          ? { pts: 3, note: 'Fall flounder run is on; fish move toward the passes' }
          : null,
  },
  {
    id: 'drum', name: 'Black Drum', emoji: '⚫', kind: 'salt', fit: [45, 55, 85, 95],
    w: { tide: 0.18, light: 0.08, wind: 0.14, sol: 0.1, wx: 0.1, temp: 0.4 }, windTolerance: 0.45,
    baits: 'Fresh shrimp or crab on the bottom; they feed by smell, so go heavy on scent',
    where: 'Deeper channels, jetties, pilings and mud flats',
    bonus: (c) => (c.cold ? { pts: 4, note: 'Drum stay active in cool water' } : null),
  },
  {
    id: 'sheepshead', name: 'Sheepshead', emoji: '🦷', kind: 'salt', fit: [40, 50, 72, 88],
    w: { tide: 0.15, light: 0.08, wind: 0.12, sol: 0.05, wx: 0.1, temp: 0.5 }, windTolerance: 0.4,
    baits: 'Fiddler crab, small shrimp or oyster on a small hook right against the structure',
    where: 'Pilings, jetty rocks, bridges and docks; lift gently on the bite',
    bonus: (c) => (c.cold ? { pts: 6, note: 'Cool water is prime sheepshead season' } : null),
  },
  {
    id: 'bass', name: 'Largemouth Bass', emoji: '🐟', kind: 'fresh', fit: [50, 65, 82, 92],
    w: { light: 0.22, wx: 0.18, wind: 0.12, sol: 0.1, press: 0.18, temp: 0.2 }, windTolerance: 0.3,
    baits: 'Soft plastics, spinnerbaits and crankbaits; topwater at dawn and dusk',
    where: 'Weed edges, docks, laydowns and points; cloud cover pulls them shallow',
    bonus: (c) => (c.windAvg >= 5 && c.windAvg <= 14 ? { pts: 3, note: 'A light chop breaks up the light and gets bass roaming' } : null),
  },
  {
    id: 'catfish', name: 'Channel / Blue Catfish', emoji: '🐱', kind: 'fresh', fit: [52, 68, 90, 98],
    w: { light: 0.12, wx: 0.12, wind: 0.1, sol: 0.12, press: 0.14, temp: 0.4 }, windTolerance: 0.6,
    baits: 'Cut bait, chicken liver, stink bait or worms on the bottom',
    where: 'Deep holes, creek bends and channel edges; night and low light are best',
    bonus: (c) => (c.night > 0 ? { pts: 4, note: 'Evening and night bites are strongest' } : null),
  },
  {
    id: 'crappie', name: 'Crappie', emoji: '🐠', kind: 'fresh', fit: [42, 52, 70, 82],
    w: { light: 0.2, wx: 0.12, wind: 0.14, sol: 0.08, press: 0.1, temp: 0.36 }, windTolerance: 0.2,
    baits: 'Small minnows or 1/16 oz jigs fished under a float',
    where: 'Brush piles, docks and bridge pilings in 6–12 ft of water',
    bonus: (c) => (c.cold ? { pts: 5, note: 'Cool water bunches crappie around cover' } : null),
  },
  {
    id: 'bluegill', name: 'Bluegill / Sunfish', emoji: '🔵', kind: 'fresh', fit: [55, 70, 88, 98],
    w: { light: 0.2, wx: 0.2, wind: 0.14, sol: 0.06, press: 0.05, temp: 0.35 }, windTolerance: 0.2,
    baits: 'Worms, crickets or tiny jigs under a bobber (great for kids)',
    where: 'Shallow shorelines, docks and weed edges',
  },
]

function tempFit(t: number | null, fit: SpeciesDef['fit']): number {
  if (t === null) return 65
  const [a, b, c, d] = fit
  if (t <= a || t >= d) return 8
  if (t >= b && t <= c) return 100
  if (t < b) return 8 + (92 * (t - a)) / (b - a)
  return 8 + (92 * (d - t)) / (d - c)
}

export interface SpeciesRating {
  id: string
  name: string
  emoji: string
  rating: number
  label: string
  baits: string
  where: string
  notes: string[]
}

export function speciesFor(r: Report, dayIndex: number): SpeciesRating[] {
  const day = r.days[dayIndex]
  if (!day) return []
  const hours = day.best
    ? day.hours.filter((h) => h.t >= day.best!.start && h.t < day.best!.end)
    : day.hours.filter((h) => h.sunUp)
  const use = hours.length ? hours : day.hours
  const mean = (k: 'tide' | 'sol' | 'light' | 'wind' | 'wx' | 'press') =>
    avg(use.map((h) => h.comp[k]).filter((v): v is number => typeof v === 'number'))
  const wxHours = use.map((h) => h.wx).filter((x): x is WxHour => !!x)
  const windAvg = wxHours.length ? avg(wxHours.map((x) => x.windMph)) : (r.obs.windMph ?? 8)
  const windDir = wxHours[0]?.windDir ?? r.obs.windDirTxt ?? ''
  const month = Number(day.key.slice(5, 7))
  const salt = r.area.kind === 'salt'

  const frontNear = frontAhead(r, day) || frontPassed(r, day)

  const ctx: SpeciesCtx = {
    month,
    waterF: r.waterTempF,
    cold: r.waterTempF !== null && r.waterTempF < 66,
    night: day.hours.some((h) => !h.sunUp && h.score >= 60) ? 1 : 0,
    tideMove: salt ? mean('tide') : 0,
    windAvg,
    windDir,
    frontNear,
    salt,
  }

  const out: SpeciesRating[] = []
  for (const sp of SPECIES.filter((s) => s.kind === r.area.kind)) {
    const tf = tempFit(r.waterTempF, sp.fit)
    const rawWind = mean('wind')
    const wind = 100 - (100 - rawWind) * (1 - sp.windTolerance)
    const vals: Record<CompKey, number> = {
      tide: salt ? mean('tide') : 65,
      sol: mean('sol'),
      light: mean('light'),
      wind,
      wx: mean('wx'),
      press: mean('press'),
      temp: tf,
    }
    let num = 0
    let den = 0
    for (const [k, w] of Object.entries(sp.w) as [CompKey, number][]) {
      num += vals[k] * w
      den += w
    }
    let rating = den ? num / den : day.score
    const notes: string[] = []
    const b = sp.bonus?.(ctx)
    if (b) {
      rating += b.pts
      notes.push(b.note)
    }
    if (r.waterTempF !== null) {
      if (tf >= 90) notes.push(`Water around ${Math.round(r.waterTempF)}°F is in their comfort zone`)
      else if (tf < 45) notes.push(`Water around ${Math.round(r.waterTempF)}°F is outside their comfort range, so expect a slow bite`)
      else if (tf < 75) notes.push(`Water around ${Math.round(r.waterTempF)}°F is a little off their ideal range`)
    }
    // storms always hurt
    if (mean('wx') < 20) rating = Math.min(rating, 25)
    rating = Math.round(clamp(rating, 0, 97))
    out.push({ id: sp.id, name: sp.name, emoji: sp.emoji, rating, label: scoreLabel(rating), baits: sp.baits, where: sp.where, notes })
  }
  return out.sort((a, b) => b.rating - a.rating)
}

// ── game plan (plain-English advice) ─────────────────────────────

const DIR_NAME: Record<string, string> = {
  N: 'north', NNE: 'north-northeast', NE: 'northeast', ENE: 'east-northeast', E: 'east', ESE: 'east-southeast',
  SE: 'southeast', SSE: 'south-southeast', S: 'south', SSW: 'south-southwest', SW: 'southwest', WSW: 'west-southwest',
  W: 'west', WNW: 'west-northwest', NW: 'northwest', NNW: 'north-northwest',
}

export function planFor(r: Report, dayIndex: number): string[] {
  const day = r.days[dayIndex]
  if (!day) return []
  const out: string[] = []
  const isToday = dayIndex === 0

  if (day.best) {
    out.push(`Best window: ${fmtTime(day.best.start)} – ${fmtTime(day.best.end)} (${day.best.score}/100, ${scoreLabel(day.best.score).toLowerCase()}).`)
  }

  // storms / rain
  const stormy = day.hours.some((h) => h.wx && /thunder|storm/i.test(h.wx.short))
  if (stormy) out.push('Thunderstorms in the forecast. Stay off the water and out of open areas when lightning is near.')
  else if (day.popMax >= 60) out.push(`Rain likely (up to ${Math.round(day.popMax)}%). Pack rain gear, and fish before or after the heaviest bands.`)

  // wind
  if (day.windAvg !== null) {
    const dir = day.hours.find((h) => h.wx && h.sunUp)?.wx?.windDir ?? ''
    const dn = DIR_NAME[dir] ? `${DIR_NAME[dir]} ` : ''
    const gust = day.gustMax && day.gustMax > day.windAvg + 8 ? `, gusting to ${Math.round(day.gustMax)}` : ''
    if (day.windAvg < 8) out.push(`Light ${dn}wind (${Math.round(day.windAvg)} mph${gust}). Good for sight-fishing, topwater and covering open water.`)
    else if (day.windAvg < 15) out.push(`${Math.round(day.windAvg)} mph ${dn}wind${gust}. Fish wind-protected shorelines and coves, and use heavier jigheads to stay in contact.`)
    else if (day.windAvg < 22) out.push(`Windy: ${Math.round(day.windAvg)} mph ${dn}wind${gust}. Stick to protected water, and check the marine forecast before taking a small boat out.`)
    else out.push(`Very windy (${Math.round(day.windAvg)} mph${gust}). Small-craft conditions: shore-fish a lee side or pick another day.`)
  }

  // tide
  if (r.area.kind === 'salt') {
    const win = day.best ? day.hours.filter((h) => h.t >= day.best!.start && h.t < day.best!.end) : []
    const mid = win[Math.floor(win.length / 2)]?.tide
    if (mid) {
      const nx = mid.next
      const tail = ` (${nx.type === 'H' ? 'high' : 'low'} ${nx.v.toFixed(1)} ft at ${fmtTime(nx.t)})`
      if (mid.dir === 'rising') out.push(`Tide is coming in through your best window${tail}. Fish points, shell reefs and the edges of flats as water floods in.`)
      else if (mid.dir === 'falling') out.push(`Tide is going out through your best window${tail}. Fish drains, cuts and channel mouths where bait gets swept out.`)
      else out.push(`Tide is near slack during your best window${tail}. Slow the presentation down, and look for the first push of current.`)
    }
    if (day.tideRange !== null && day.tideRange < 0.9) out.push(`Small tide swing today (${day.tideRange.toFixed(1)} ft), so the bite leans more on light and wind.`)
    else if (day.tideRange !== null && day.tideRange > 1.8) out.push(`Big tide swing (${day.tideRange.toFixed(1)} ft). Expect strong current, and be careful at the passes.`)
  }

  // pressure (today only — observation based)
  if (isToday && r.obs.pressureChange3h !== null) {
    const c = r.obs.pressureChange3h
    if (c <= -1) out.push(`Barometer falling (${c.toFixed(1)} hPa in 3 hours). That often switches fish on before the weather arrives.`)
    else if (c >= 1.5) out.push(`Barometer rising fast (+${c.toFixed(1)} hPa). The bite can slow for a day after a front, so downsize lures and fish slower.`)
  }

  // cold front
  const nextDay = r.days[day.index + 1]
  if (frontAhead(r, day) && nextDay && day.meanF !== null && nextDay.meanF !== null) {
    out.push(`A cold front arrives by ${nextDay.index === 0 ? 'today' : 'tomorrow'} (about ${Math.round(day.meanF - nextDay.meanF)}°F cooler). Fish often feed hard just before it hits, then slow for a day or two.`)
  } else if (frontPassed(r, day)) {
    out.push('A front just passed, so the bite is often slower for a day. Downsize lures, fish slowly and expect clear water and bright skies.')
  }

  // water temp
  if (r.waterTempF !== null) {
    const w = Math.round(r.waterTempF)
    const est = r.waterTempEstimated ? ' (estimated)' : ''
    if (w < 55) out.push(`Cold water (${w}°F${est}). Fish slowly, work deeper holes or dark shallow flats once the sun warms them, and expect a mid-day bite.`)
    else if (w > 85) out.push(`Warm water (${w}°F${est}). Go early or late, and look for deeper or well-oxygenated water.`)
  }

  // moon
  const mp = day.moon.phase
  if (Math.abs(((mp + 0.5) % 1) - 0.5) < 0.06 || Math.abs(mp - 0.5) < 0.06) {
    out.push(`${day.moon.emoji} ${day.moon.name}. Stronger tides and solunar periods than usual.`)
  }
  return out.slice(0, 7)
}
