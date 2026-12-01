// Sun + moon times for Pearland, TX. Pure math (SunCalc-style algorithm) — no dependencies, no network.

export const HOME = { lat: 29.5636, lng: -95.286, tz: 'America/Chicago', name: 'Pearland' }

const rad = Math.PI / 180
const dayMs = 86400000
const J1970 = 2440588
const J2000 = 2451545
const E = rad * 23.4397
const J0 = 0.0009

const toJulian = (d: Date) => d.valueOf() / dayMs - 0.5 + J1970
const fromJulian = (j: number) => new Date((j + 0.5 - J1970) * dayMs)
const toDays = (d: Date) => toJulian(d) - J2000

const declination = (l: number, b: number) =>
  Math.asin(Math.sin(b) * Math.cos(E) + Math.cos(b) * Math.sin(E) * Math.sin(l))
const rightAscension = (l: number, b: number) =>
  Math.atan2(Math.sin(l) * Math.cos(E) - Math.tan(b) * Math.sin(E), Math.cos(l))
const solarMeanAnomaly = (d: number) => rad * (357.5291 + 0.98560028 * d)
const eclipticLongitude = (M: number) => {
  const C = rad * (1.9148 * Math.sin(M) + 0.02 * Math.sin(2 * M) + 0.0003 * Math.sin(3 * M))
  return M + C + rad * 102.9372 + Math.PI
}
const julianCycle = (d: number, lw: number) => Math.round(d - J0 - lw / (2 * Math.PI))
const approxTransit = (Ht: number, lw: number, n: number) => J0 + (Ht + lw) / (2 * Math.PI) + n
const solarTransitJ = (ds: number, M: number, L: number) =>
  J2000 + ds + 0.0053 * Math.sin(M) - 0.0069 * Math.sin(2 * L)
const hourAngle = (h: number, phi: number, dec: number) =>
  Math.acos((Math.sin(h) - Math.sin(phi) * Math.sin(dec)) / (Math.cos(phi) * Math.cos(dec)))

// ── Central-time helpers ───────────────────────────────────────────────────────
const dateFmt = new Intl.DateTimeFormat('en-CA', {
  timeZone: HOME.tz, year: 'numeric', month: '2-digit', day: '2-digit',
})
const partsFmt = new Intl.DateTimeFormat('en-US', {
  timeZone: HOME.tz, hour12: false,
  year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
})
const timeFmt = new Intl.DateTimeFormat('en-US', {
  timeZone: HOME.tz, hour: 'numeric', minute: '2-digit',
})

/** YYYY-MM-DD in Central time. */
export function centralDateStr(d: Date = new Date()): string {
  return dateFmt.format(d)
}

/** Minutes since midnight in Central time. */
export function centralMinutes(d: Date = new Date()): number {
  const p = partsFmt.formatToParts(d)
  const h = Number(p.find(x => x.type === 'hour')?.value) % 24
  const m = Number(p.find(x => x.type === 'minute')?.value)
  return h * 60 + m
}

export function fmtTime(d: Date): string {
  return timeFmt.format(d)
}

export function addDays(dateStr: string, n: number): string {
  const [y, m, d] = dateStr.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10)
}

export function daysBetween(a: string, b: string): number {
  const [ay, am, ad] = a.split('-').map(Number)
  const [by, bm, bd] = b.split('-').map(Number)
  return Math.round((Date.UTC(by, bm - 1, bd) - Date.UTC(ay, am - 1, ad)) / dayMs)
}

/** Weekday 0-6 (Sun-Sat) of a YYYY-MM-DD string. */
export function weekdayOf(dateStr: string): number {
  const [y, m, d] = dateStr.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay()
}

export function monthOf(dateStr: string): number {
  return Number(dateStr.split('-')[1])
}

/** A Central wall-clock time on a given date, as an absolute Date. */
export function centralToDate(dateStr: string, hour: number, minute = 0): Date {
  const [y, m, d] = dateStr.split('-').map(Number)
  const guess = new Date(Date.UTC(y, m - 1, d, hour, minute))
  const p = partsFmt.formatToParts(guess)
  const get = (t: string) => Number(p.find(x => x.type === t)?.value)
  const asLocal = Date.UTC(get('year'), get('month') - 1, get('day'), get('hour') % 24, get('minute'))
  const offset = asLocal - guess.getTime()
  return new Date(guess.getTime() - offset)
}

export function prettyDate(dateStr: string, today: string): string {
  const diff = daysBetween(today, dateStr)
  if (diff === 0) return 'Today'
  if (diff === 1) return 'Tomorrow'
  const [y, m, d] = dateStr.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString('en-US', {
    weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC',
  })
}

// ── Sun ────────────────────────────────────────────────────────────────────────
export interface SunInfo {
  sunrise: Date
  sunset: Date
  /** Evening golden hour begins (sun 6° above the horizon). */
  goldenHour: Date
  /** Civil dusk (sun 6° below). */
  civilDusk: Date
  /** Nautical dusk (sun 12° below) — planets and bright stars are out. */
  starsOut: Date
}

export function sunInfo(dateStr: string, lat = HOME.lat, lng = HOME.lng): SunInfo {
  const [y, m, d] = dateStr.split('-').map(Number)
  const date = new Date(Date.UTC(y, m - 1, d, 18, 0, 0)) // ≈ local solar noon in Texas
  const lw = rad * -lng
  const phi = rad * lat
  const days = toDays(date)
  const n = julianCycle(days, lw)
  const ds = approxTransit(0, lw, n)
  const M = solarMeanAnomaly(ds)
  const L = eclipticLongitude(M)
  const dec = declination(L, 0)
  const Jnoon = solarTransitJ(ds, M, L)

  const setFor = (angleDeg: number) => {
    const w = hourAngle(angleDeg * rad, phi, dec)
    const a = approxTransit(w, lw, n)
    return solarTransitJ(a, M, L)
  }
  const riseSet = (angleDeg: number) => {
    const Jset = setFor(angleDeg)
    return { rise: fromJulian(Jnoon - (Jset - Jnoon)), set: fromJulian(Jset) }
  }
  const horizon = riseSet(-0.833)
  return {
    sunrise: horizon.rise,
    sunset: horizon.set,
    goldenHour: riseSet(6).set,
    civilDusk: riseSet(-6).set,
    starsOut: riseSet(-12).set,
  }
}

// ── Moon ───────────────────────────────────────────────────────────────────────
export interface MoonInfo {
  phase: number // 0..1
  illumination: number // 0..1
  name: string
  emoji: string
}

export function moonInfo(dateStr: string): MoonInfo {
  const [y, m, d] = dateStr.split('-').map(Number)
  const date = new Date(Date.UTC(y, m - 1, d + 1, 1, 0, 0)) // ≈ 7-8 PM Central that evening
  const days = toDays(date)

  const sM = solarMeanAnomaly(days)
  const sL = eclipticLongitude(sM)
  const sDec = declination(sL, 0)
  const sRa = rightAscension(sL, 0)

  const L = rad * (218.316 + 13.176396 * days)
  const Mm = rad * (134.963 + 13.064993 * days)
  const F = rad * (93.272 + 13.22935 * days)
  const l = L + rad * 6.289 * Math.sin(Mm)
  const b = rad * 5.128 * Math.sin(F)
  const dist = 385001 - 20905 * Math.cos(Mm)
  const mRa = rightAscension(l, b)
  const mDec = declination(l, b)

  const sdist = 149598000
  const phi = Math.acos(
    Math.sin(sDec) * Math.sin(mDec) + Math.cos(sDec) * Math.cos(mDec) * Math.cos(sRa - mRa),
  )
  const inc = Math.atan2(sdist * Math.sin(phi), dist - sdist * Math.cos(phi))
  const angle = Math.atan2(
    Math.cos(sDec) * Math.sin(sRa - mRa),
    Math.sin(sDec) * Math.cos(mDec) - Math.cos(sDec) * Math.sin(mDec) * Math.cos(sRa - mRa),
  )
  const illumination = (1 + Math.cos(inc)) / 2
  const phase = 0.5 + (0.5 * inc * (angle < 0 ? -1 : 1)) / Math.PI

  const table: Array<[number, string, string]> = [
    [0.03, 'New Moon', '🌑'],
    [0.22, 'Waxing Crescent', '🌒'],
    [0.28, 'First Quarter', '🌓'],
    [0.47, 'Waxing Gibbous', '🌔'],
    [0.53, 'Full Moon', '🌕'],
    [0.72, 'Waning Gibbous', '🌖'],
    [0.78, 'Last Quarter', '🌗'],
    [0.97, 'Waning Crescent', '🌘'],
  ]
  const hit = table.find(([max]) => phase < max)
  return {
    phase,
    illumination,
    name: hit ? hit[1] : 'New Moon',
    emoji: hit ? hit[2] : '🌑',
  }
}
