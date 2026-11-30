// Time helpers pinned to Texas Central time (the site is for Gulf-coast fishing).
// The server runs in UTC, so everything is handled as epoch-ms and formatted via Intl.

export const TZ = 'America/Chicago'
export const HOUR = 3_600_000
export const MIN = 60_000

const cache = new Map<string, Intl.DateTimeFormat>()
function fmt(key: string, opts: Intl.DateTimeFormatOptions): Intl.DateTimeFormat {
  let f = cache.get(key)
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', { timeZone: TZ, ...opts })
    cache.set(key, f)
  }
  return f
}

export interface TzParts { year: number; month: number; day: number; hour: number; minute: number; second: number }

export function tzParts(ms: number): TzParts {
  const f = fmt('parts', {
    hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit',
  })
  const o: Record<string, number> = {}
  for (const p of f.formatToParts(new Date(ms))) {
    if (p.type !== 'literal') o[p.type] = parseInt(p.value, 10)
  }
  if (o.hour === 24) o.hour = 0
  return o as unknown as TzParts
}

function tzOffset(ms: number): number {
  const p = tzParts(ms)
  return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - Math.floor(ms / 1000) * 1000
}

/** Epoch-ms of local midnight for a calendar date in Texas time. */
export function localMidnight(year: number, month: number, day: number): number {
  const guess = Date.UTC(year, month - 1, day)
  const t = guess - tzOffset(guess)
  return guess - tzOffset(t)
}

export function dayStartOf(ms: number): number {
  const p = tzParts(ms)
  return localMidnight(p.year, p.month, p.day)
}

export function nextDayStart(dayStart: number): number {
  const p = tzParts(dayStart + 36 * HOUR)
  return localMidnight(p.year, p.month, p.day)
}

export function dayKey(ms: number): string {
  const p = tzParts(ms)
  return `${p.year}-${String(p.month).padStart(2, '0')}-${String(p.day).padStart(2, '0')}`
}

export function fmtTime(ms: number): string {
  return fmt('time', { hour: 'numeric', minute: '2-digit' }).format(new Date(ms))
}
export function fmtHourLabel(ms: number): string {
  return fmt('hour', { hour: 'numeric' }).format(new Date(ms)).replace(' ', '').toLowerCase()
}
export function fmtWeekday(ms: number): string {
  return fmt('wd', { weekday: 'short' }).format(new Date(ms))
}
export function fmtWeekdayLong(ms: number): string {
  return fmt('wdl', { weekday: 'long' }).format(new Date(ms))
}
export function fmtDate(ms: number): string {
  return fmt('date', { month: 'short', day: 'numeric' }).format(new Date(ms))
}
export function fmtDateTime(ms: number): string {
  return fmt('dt', { weekday: 'short', hour: 'numeric', minute: '2-digit' }).format(new Date(ms))
}
