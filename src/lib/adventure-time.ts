import type { Adventure } from './adventures'
import { sunInfo, moonInfo, fmtTime, centralToDate, HOME } from './sun'
import { packFor } from './adventure-pack'

export interface AdventureTiming {
  /** Human-readable lines for the card ("🌅 Sunrise 6:58 AM ..."). */
  lines: string[]
  /** The moment the main event happens (sunrise, golden hour...), if timed. */
  target: Date | null
  /** When to leave home to make it. */
  leaveBy: Date
  /** When the calendar event should start. */
  startAt: Date
}

const MIN = 60000

function leave(target: Date, a: Adventure) {
  return new Date(target.getTime() - ((a.timing?.leadMin ?? 0) + (a.driveMin ?? 0)) * MIN)
}

/** Everything time-related about an adventure on a given Central date (YYYY-MM-DD). */
export function timingFor(a: Adventure, dateStr: string): AdventureTiming {
  const sun = sunInfo(dateStr)
  const lines: string[] = []
  let target: Date | null = null
  let leaveBy: Date

  const t = a.timing
  if (!t) {
    // Not time-of-day dependent: pick a sensible default start.
    leaveBy = a.band === 'micro' ? centralToDate(dateStr, 17, 30) : centralToDate(dateStr, 9, 0)
    if (a.sunsetNote) lines.push(`🌇 Sunset is at ${fmtTime(sun.sunset)} — stay for it if you like`)
    return { lines, target, leaveBy, startAt: leaveBy }
  }

  switch (t.kind) {
    case 'sunrise':
      target = sun.sunrise
      leaveBy = leave(target, a)
      lines.push(`🌅 Sunrise ${fmtTime(sun.sunrise)} — leave by ${fmtTime(leaveBy)}`)
      break
    case 'goldenhour':
      target = sun.goldenHour
      leaveBy = leave(target, a)
      lines.push(`🌇 Golden hour starts ~${fmtTime(sun.goldenHour)} (sunset ${fmtTime(sun.sunset)}) — leave by ${fmtTime(leaveBy)}`)
      break
    case 'sunset':
      target = sun.sunset
      leaveBy = leave(target, a)
      lines.push(`🌇 Sunset ${fmtTime(sun.sunset)} — leave by ${fmtTime(leaveBy)}`)
      break
    case 'night': {
      target = sun.starsOut
      leaveBy = leave(target, a)
      const moon = moonInfo(dateStr)
      lines.push(
        leaveBy.getTime() === target.getTime()
          ? `🌌 Stars are out ~${fmtTime(sun.starsOut)} — a good time to head out`
          : `🌌 Stars are out ~${fmtTime(sun.starsOut)} — leave by ${fmtTime(leaveBy)}`,
      )
      lines.push(`${moon.emoji} Moon: ${moon.name} (${Math.round(moon.illumination * 100)}% lit)`)
      break
    }
    case 'sunrise-sunset':
      target = sun.sunrise
      leaveBy = leave(target, a)
      lines.push(`🌅 Sunrise ${fmtTime(sun.sunrise)} — leave by ${fmtTime(leaveBy)}`)
      lines.push(`🌇 Sunset ${fmtTime(sun.sunset)}`)
      break
  }
  if (t.hint) lines.push(`💡 ${t.hint}`)
  return { lines, target, leaveBy: leaveBy!, startAt: leaveBy! }
}

// ── Calendar file ─────────────────────────────────────────────────────────────
function icsDate(d: Date): string {
  return d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '')
}
function icsEscape(s: string): string {
  return s.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n')
}

export function buildIcs(a: Adventure, dateStr: string, uid: string, url: string): string {
  const timing = timingFor(a, dateStr)
  const pack = packFor(a, dateStr)
  const start = timing.startAt
  const end = new Date(start.getTime() + Math.max(a.minutes, 30) * MIN)
  const description = [
    a.desc,
    ...(a.tasks ? ['', 'Checklist:', ...a.tasks.map(t => `- ${t}`)] : []),
    ...(timing.lines.length ? ['', ...timing.lines] : []),
    ...(a.note ? ['', `Note: ${a.note}`] : []),
    '',
    'Pack list:',
    ...[...pack.main, ...pack.extra].map(p => `- ${p}`),
    '',
    `Home base: ${HOME.name}, TX`,
    url,
  ].join('\n')

  return [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    "PRODID:-//Garret's World//Adventure//EN",
    'CALSCALE:GREGORIAN',
    'BEGIN:VEVENT',
    `UID:${uid}@garretperez.com`,
    `DTSTAMP:${icsDate(new Date())}`,
    `DTSTART:${icsDate(start)}`,
    `DTEND:${icsDate(end)}`,
    `SUMMARY:${icsEscape(`${a.emoji} ${a.title}`)}`,
    `DESCRIPTION:${icsEscape(description)}`,
    'BEGIN:VALARM',
    'ACTION:DISPLAY',
    `DESCRIPTION:${icsEscape(`Time to head out: ${a.title}`)}`,
    'TRIGGER:-PT15M',
    'END:VALARM',
    'END:VEVENT',
    'END:VCALENDAR',
  ].join('\r\n')
}
