// Member-submitted adventures: validation, DB row -> Adventure conversion, and lookup.
import type { Adventure, Cost, Mode, Rarity, TimeBand, Vibe } from './adventures'
import { ADVENTURE_BY_ID } from './adventures'

export const COMMUNITY_PREFIX = 'community-'
export const BAND_MINUTES: Record<TimeBand, number> = { micro: 20, half: 150, full: 360 }
const BANDS: TimeBand[] = ['micro', 'half', 'full']
const COSTS: Cost[] = ['free', '$', '$$', '$$$']
const VIBES: Vibe[] = ['chill', 'active', 'foodie', 'nature', 'culture', 'water']
const MODES: Mode[] = ['date', 'kid']
export const RARITIES: Rarity[] = ['common', 'rare', 'epic', 'legendary']

export interface SubmissionInput {
  title: string
  emoji: string
  desc: string
  band: TimeBand
  cost: Cost
  vibes: Vibe[]
  modes: Mode[]
  driveMin: number | null
  indoor: boolean
}

const clean = (s: unknown, max: number) =>
  typeof s === 'string' ? s.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max) : ''

/** Returns a cleaned submission, or an error message. */
export function validateSubmission(raw: any): { ok: true; value: SubmissionInput } | { ok: false; error: string } {
  const title = clean(raw?.title, 60)
  const desc = clean(raw?.desc, 280)
  if (title.length < 3) return { ok: false, error: 'Give it a title (at least 3 characters).' }
  if (desc.length < 15) return { ok: false, error: 'Describe it in a sentence or two (at least 15 characters).' }
  const band = BANDS.includes(raw?.band) ? (raw.band as TimeBand) : null
  if (!band) return { ok: false, error: 'Pick how long it takes.' }
  const cost = COSTS.includes(raw?.cost) ? (raw.cost as Cost) : null
  if (!cost) return { ok: false, error: 'Pick a cost.' }
  const vibes = Array.from(new Set((Array.isArray(raw?.vibes) ? raw.vibes : []).filter((v: any) => VIBES.includes(v)))) as Vibe[]
  if (!vibes.length) return { ok: false, error: 'Pick at least one vibe.' }
  const modes = Array.from(new Set((Array.isArray(raw?.modes) ? raw.modes : []).filter((m: any) => MODES.includes(m)))) as Mode[]
  // One emoji-ish glyph: anything with letters/digits is rejected, fall back to a compass.
  const emojiRaw = clean(raw?.emoji, 8)
  const emoji = emojiRaw && !/[a-z0-9]/i.test(emojiRaw) ? Array.from(emojiRaw).slice(0, 2).join('') : '🧭'
  const d = Number(raw?.driveMin)
  const driveMin = Number.isFinite(d) && d > 0 ? Math.min(600, Math.round(d)) : null
  return { ok: true, value: { title, emoji, desc, band, cost, vibes, modes, driveMin, indoor: !!raw?.indoor } }
}

function parseArr(s: string): string[] {
  try { const v = JSON.parse(s); return Array.isArray(v) ? v : [] } catch { return [] }
}

/** DB row (+ submitter username) -> Adventure. Id is `community-<rowId>`. */
export function submissionToAdventure(row: any): Adventure {
  const band = (BANDS.includes(row.band) ? row.band : 'half') as TimeBand
  const modes = parseArr(row.modes).filter(m => MODES.includes(m as Mode)) as Mode[]
  return {
    id: COMMUNITY_PREFIX + row.id,
    title: row.title,
    emoji: row.emoji || '🧭',
    desc: row.desc,
    minutes: BAND_MINUTES[band],
    band,
    cost: (COSTS.includes(row.cost) ? row.cost : 'free') as Cost,
    rarity: (RARITIES.includes(row.rarity) ? row.rarity : 'common') as Rarity,
    vibes: parseArr(row.vibes).filter(v => VIBES.includes(v as Vibe)) as Vibe[],
    modes: modes.length ? modes : undefined,
    indoor: !!row.indoor,
    driveMin: row.driveMin ?? undefined,
    community: { by: row.user?.username ?? 'a member' },
  }
}

/** Static pool first, then approved community adventures from the DB (server only). */
export async function findAdventure(id: string, db: any): Promise<Adventure | undefined> {
  if (ADVENTURE_BY_ID[id]) return ADVENTURE_BY_ID[id]
  if (!id.startsWith(COMMUNITY_PREFIX)) return undefined
  const row = await db.adventureSubmission.findFirst({
    where: { id: id.slice(COMMUNITY_PREFIX.length), status: 'APPROVED' },
    include: { user: { select: { username: true } } },
  })
  return row ? submissionToAdventure(row) : undefined
}

export async function loadApprovedAdventures(db: any): Promise<Adventure[]> {
  const rows = await db.adventureSubmission.findMany({
    where: { status: 'APPROVED' },
    orderBy: { createdAt: 'asc' },
    take: 200,
    include: { user: { select: { username: true } } },
  })
  return rows.map(submissionToAdventure)
}
