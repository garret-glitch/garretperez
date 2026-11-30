// Sun / moon maths (low-precision ephemeris, same model as the MIT-licensed SunCalc).
// Accurate to a few minutes — plenty for fishing windows.

const PI = Math.PI
const RAD = PI / 180
const DAY_MS = 86_400_000
const J1970 = 2440588
const J2000 = 2451545
const OBLIQUITY = RAD * 23.4397

const toDays = (ms: number) => ms / DAY_MS - 0.5 + J1970 - J2000

const rightAscension = (l: number, b: number) =>
  Math.atan2(Math.sin(l) * Math.cos(OBLIQUITY) - Math.tan(b) * Math.sin(OBLIQUITY), Math.cos(l))
const declination = (l: number, b: number) =>
  Math.asin(Math.sin(b) * Math.cos(OBLIQUITY) + Math.cos(b) * Math.sin(OBLIQUITY) * Math.sin(l))
const altitudeOf = (H: number, phi: number, dec: number) =>
  Math.asin(Math.sin(phi) * Math.sin(dec) + Math.cos(phi) * Math.cos(dec) * Math.cos(H))
const siderealTime = (d: number, lw: number) => RAD * (280.16 + 360.9856235 * d) - lw

function sunCoords(d: number) {
  const M = RAD * (357.5291 + 0.98560028 * d)
  const C = RAD * (1.9148 * Math.sin(M) + 0.02 * Math.sin(2 * M) + 0.0003 * Math.sin(3 * M))
  const L = M + C + RAD * 102.9372 + PI
  return { dec: declination(L, 0), ra: rightAscension(L, 0) }
}

function moonCoords(d: number) {
  const L = RAD * (218.316 + 13.176396 * d)
  const M = RAD * (134.963 + 13.064993 * d)
  const F = RAD * (93.272 + 13.22935 * d)
  const l = L + RAD * 6.289 * Math.sin(M)
  const b = RAD * 5.128 * Math.sin(F)
  const dist = 385001 - 20905 * Math.cos(M)
  return { ra: rightAscension(l, b), dec: declination(l, b), dist }
}

/** Sun altitude above the horizon, in degrees. */
export function sunAltitude(ms: number, lat: number, lng: number): number {
  const d = toDays(ms)
  const c = sunCoords(d)
  const H = siderealTime(d, RAD * -lng) - c.ra
  return altitudeOf(H, RAD * lat, c.dec) / RAD
}

/** Moon altitude above the horizon, in degrees (geocentric; fine for rise/set/transit). */
export function moonAltitude(ms: number, lat: number, lng: number): number {
  const d = toDays(ms)
  const c = moonCoords(d)
  const H = siderealTime(d, RAD * -lng) - c.ra
  return altitudeOf(H, RAD * lat, c.dec) / RAD
}

export interface MoonInfo {
  fraction: number // 0..1 illuminated
  phase: number // 0 new, .25 first quarter, .5 full, .75 last quarter
  name: string
  emoji: string
  waxing: boolean
}

export function moonInfo(ms: number): MoonInfo {
  const d = toDays(ms)
  const s = sunCoords(d)
  const m = moonCoords(d)
  const sdist = 149_598_000
  const phi = Math.acos(
    Math.sin(s.dec) * Math.sin(m.dec) + Math.cos(s.dec) * Math.cos(m.dec) * Math.cos(s.ra - m.ra),
  )
  const inc = Math.atan2(sdist * Math.sin(phi), m.dist - sdist * Math.cos(phi))
  const angle = Math.atan2(
    Math.cos(s.dec) * Math.sin(s.ra - m.ra),
    Math.sin(s.dec) * Math.cos(m.dec) - Math.cos(s.dec) * Math.sin(m.dec) * Math.cos(s.ra - m.ra),
  )
  const fraction = (1 + Math.cos(inc)) / 2
  const phase = 0.5 + (0.5 * inc * (angle < 0 ? -1 : 1)) / PI
  return { fraction, phase, ...phaseLabel(phase), waxing: phase < 0.5 }
}

function phaseLabel(p: number): { name: string; emoji: string } {
  const i = Math.floor(p * 8 + 0.5) % 8
  return [
    { name: 'New Moon', emoji: '🌑' },
    { name: 'Waxing Crescent', emoji: '🌒' },
    { name: 'First Quarter', emoji: '🌓' },
    { name: 'Waxing Gibbous', emoji: '🌔' },
    { name: 'Full Moon', emoji: '🌕' },
    { name: 'Waning Gibbous', emoji: '🌖' },
    { name: 'Last Quarter', emoji: '🌗' },
    { name: 'Waning Crescent', emoji: '🌘' },
  ][i]
}

/** Time of the next moon phase (0 new, .25 FQ, .5 full, .75 LQ) after `from`. */
export function nextPhase(target: number, from: number): number | null {
  const circ = (t: number) => ((moonInfo(t).phase - target + 1.5) % 1) - 0.5
  const step = 3 * 3_600_000
  let prevT = from
  let prev = circ(prevT)
  for (let t = from + step; t < from + 36 * DAY_MS; t += step) {
    const cur = circ(t)
    if (prev < 0 && cur >= 0 && cur < 0.25) {
      let lo = prevT
      let hi = t
      for (let i = 0; i < 24; i++) {
        const mid = (lo + hi) / 2
        if (circ(mid) < 0) lo = mid
        else hi = mid
      }
      return (lo + hi) / 2
    }
    prevT = t
    prev = cur
  }
  return null
}

// ── event scanning ───────────────────────────────────────────────

const STEP = 5 * 60_000

type AltFn = (ms: number) => number

function sample(fn: AltFn, start: number, end: number): { t: number[]; v: number[] } {
  const t: number[] = []
  const v: number[] = []
  for (let x = start; x <= end; x += STEP) {
    t.push(x)
    v.push(fn(x))
  }
  return { t, v }
}

/** Times where altitude crosses `level` going up (rises) or down (sets). */
export function crossings(fn: AltFn, start: number, end: number, level: number) {
  const { t, v } = sample(fn, start, end)
  const rises: number[] = []
  const sets: number[] = []
  for (let i = 1; i < t.length; i++) {
    const a = v[i - 1] - level
    const b = v[i] - level
    if (a < 0 && b >= 0) rises.push(t[i - 1] + ((0 - a) / (b - a)) * STEP)
    else if (a >= 0 && b < 0) sets.push(t[i - 1] + ((0 - a) / (b - a)) * STEP)
  }
  return { rises, sets }
}

/** Times of altitude maxima (transits) and minima (underfoot). */
export function extrema(fn: AltFn, start: number, end: number) {
  const { t, v } = sample(fn, start, end)
  const maxs: number[] = []
  const mins: number[] = []
  for (let i = 1; i < t.length - 1; i++) {
    const a = v[i - 1]
    const b = v[i]
    const c = v[i + 1]
    const denom = a - 2 * b + c
    if (denom === 0) continue
    const off = (0.5 * (a - c)) / denom
    if (b > a && b >= c) maxs.push(t[i] + off * STEP)
    else if (b < a && b <= c) mins.push(t[i] + off * STEP)
  }
  return { maxs, mins }
}

export interface Solunar {
  kind: 'major' | 'minor'
  label: string
  center: number
  start: number
  end: number
}

export interface SkyEvents {
  sunrises: number[]
  sunsets: number[]
  dawns: number[] // civil twilight begin
  dusks: number[] // civil twilight end
  moonrises: number[]
  moonsets: number[]
  transits: number[]
  underfoots: number[]
  solunar: Solunar[]
}

export function skyEvents(start: number, end: number, lat: number, lng: number): SkyEvents {
  const sunFn: AltFn = (ms) => sunAltitude(ms, lat, lng)
  const moonFn: AltFn = (ms) => moonAltitude(ms, lat, lng)
  const sun = crossings(sunFn, start, end, -0.833)
  const civil = crossings(sunFn, start, end, -6)
  const moon = crossings(moonFn, start, end, 0.133)
  const ex = extrema(moonFn, start, end)

  const solunar: Solunar[] = []
  for (const c of ex.maxs) solunar.push({ kind: 'major', label: 'Moon overhead', center: c, start: c - 3_600_000, end: c + 3_600_000 })
  for (const c of ex.mins) solunar.push({ kind: 'major', label: 'Moon underfoot', center: c, start: c - 3_600_000, end: c + 3_600_000 })
  for (const c of moon.rises) solunar.push({ kind: 'minor', label: 'Moonrise', center: c, start: c - 1_800_000, end: c + 1_800_000 })
  for (const c of moon.sets) solunar.push({ kind: 'minor', label: 'Moonset', center: c, start: c - 1_800_000, end: c + 1_800_000 })
  solunar.sort((a, b) => a.center - b.center)

  return {
    sunrises: sun.rises,
    sunsets: sun.sets,
    dawns: civil.rises,
    dusks: civil.sets,
    moonrises: moon.rises,
    moonsets: moon.sets,
    transits: ex.maxs,
    underfoots: ex.mins,
    solunar,
  }
}
