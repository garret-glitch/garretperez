import {
  ADVENTURES, COST_ORDER,
  type Adventure, type Rarity, type Vibe,
} from './adventures'
import { timingFor } from './adventure-time'
import { centralDateStr, centralMinutes, monthOf, weekdayOf } from './sun'

export type TimeChoice = 'quick' | 'half' | 'full'
const BAND_OF: Record<TimeChoice, string> = { quick: 'micro', half: 'half', full: 'full' }

export interface RollFilters {
  /** The day the quest is for (YYYY-MM-DD, Central). */
  date: string
  /** Any of these lengths. Empty = any. */
  time: TimeChoice[]
  budget: 'any' | 'free' | '$' | '$$'
  /** Matches adventures with at least one of these vibes. Empty = any. */
  vibe: Vibe[]
  who: 'any' | 'date' | 'kid'
  /** Rainy day — indoor only. */
  rainy: boolean
}

export interface RollResult {
  d20: number
  adventure: Adventure | null
  rarity: Rarity | null
  /** True when the rolled rarity had nothing available and a neighbouring tier was used. */
  fellBack: boolean
  /** Filters that had to be loosened to find anything. */
  relaxed: string[]
}

export const DEFAULT_FILTERS = (date: string): RollFilters => ({
  date, time: [], budget: 'any', vibe: [], who: 'any', rainy: false,
})

/** D20 → rarity: 1 cursed, 2-11 common, 12-17 rare, 18-19 epic, 20 legendary. */
export function rarityForD20(n: number): Rarity {
  if (n === 1) return 'cursed'
  if (n <= 11) return 'common'
  if (n <= 17) return 'rare'
  if (n <= 19) return 'epic'
  return 'legendary'
}

const FALLBACK_ORDER: Record<Rarity, Rarity[]> = {
  cursed: ['cursed'],
  legendary: ['legendary', 'epic', 'rare', 'common'],
  epic: ['epic', 'rare', 'common', 'legendary'],
  rare: ['rare', 'common', 'epic', 'legendary'],
  common: ['common', 'rare', 'epic', 'legendary'],
}

/** Is this adventure doable on the filter date, given the real clock when the date is today? */
function possible(a: Adventure, date: string, now: Date): boolean {
  if (a.months && !a.months.includes(monthOf(date))) return false
  if (a.weekdays && !a.weekdays.includes(weekdayOf(date))) return false

  if (date !== centralDateStr(now)) return true // planning ahead: no clock gating
  const nowMin = centralMinutes(now)

  if (a.timing) {
    const { target } = timingFor(a, date)
    if (target) {
      // Night quests can still start a little after dark; others must be before the moment.
      const grace = a.timing.kind === 'night' ? 150 : 0
      return now.getTime() < target.getTime() + grace * 60000
    }
  }
  // Untimed: it should fit before ~9 PM.
  return nowMin + a.minutes <= 21 * 60
}

function matches(a: Adventure, f: RollFilters, skip: Set<string>): boolean {
  if (f.rainy && !a.indoor) return false
  if (!skip.has('time')) {
    if (f.time.length && !f.time.some(t => BAND_OF[t] === a.band)) return false
  }
  if (!skip.has('budget') && f.budget !== 'any') {
    if (COST_ORDER[a.cost] > COST_ORDER[f.budget]) return false
  }
  if (!skip.has('vibe') && f.vibe.length && !f.vibe.some(v => a.vibes.includes(v))) return false
  if (!skip.has('who') && f.who !== 'any' && !(a.modes ?? []).includes(f.who)) return false
  return true
}

export function rollAdventure(
  f: RollFilters,
  now: Date = new Date(),
  rng: () => number = Math.random,
): RollResult {
  const d20 = Math.floor(rng() * 20) + 1
  const want = rarityForD20(d20)
  const pick = <T,>(arr: T[]) => arr[Math.floor(rng() * arr.length)]

  // A natural 1 is a curse — it ignores your filters on purpose.
  if (want === 'cursed') {
    const cursed = ADVENTURES.filter(a => a.rarity === 'cursed')
    return { d20, adventure: pick(cursed), rarity: 'cursed', fellBack: false, relaxed: [] }
  }

  const base = ADVENTURES.filter(a => a.rarity !== 'cursed' && !a.mystery && possible(a, f.date, now))

  // Loosen filters one at a time until something fits (rainy-day stays strict).
  const steps: string[][] = [[], ['vibe'], ['vibe', 'budget'], ['vibe', 'budget', 'time'], ['vibe', 'budget', 'time', 'who']]
  for (const skipList of steps) {
    const skip = new Set(skipList)
    const pool = base.filter(a => matches(a, f, skip))
    if (!pool.length) continue
    for (const tier of FALLBACK_ORDER[want]) {
      const inTier = pool.filter(a => a.rarity === tier)
      if (inTier.length) {
        return {
          d20,
          adventure: pick(inTier),
          rarity: tier,
          fellBack: tier !== want,
          relaxed: skipList,
        }
      }
    }
  }
  return { d20, adventure: null, rarity: null, fellBack: false, relaxed: [] }
}

/** Consecutive-day streak of completed quests, counting back from today or yesterday. */
export function computeStreak(completedDays: string[], today: string): number {
  const set = new Set(completedDays)
  const dayMs = 86400000
  const toNum = (s: string) => {
    const [y, m, d] = s.split('-').map(Number)
    return Date.UTC(y, m - 1, d)
  }
  const fmt = (n: number) => new Date(n).toISOString().slice(0, 10)
  let cursor = toNum(today)
  if (!set.has(fmt(cursor))) cursor -= dayMs // today not done yet — streak still alive from yesterday
  let streak = 0
  while (set.has(fmt(cursor))) {
    streak++
    cursor -= dayMs
  }
  return streak
}
