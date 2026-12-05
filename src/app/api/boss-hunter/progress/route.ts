import { prisma } from '@/lib/prisma'
import { limitOr429 } from '@/lib/rate-limit'
import { getRequestUser, json, preflight, withCors } from '@/lib/mobile-auth'

export const dynamic = 'force-dynamic'

export function OPTIONS(req: Request) { return preflight(req) }

const GEAR_ID = /^[a-z_]{2,32}$/

async function readProgress(userId: string) {
  const [row, bests] = await Promise.all([
    (prisma as any).bossHunterProgress.findUnique({ where: { userId } }),
    (prisma as any).bossRun.groupBy({ by: ['boss'], where: { userId }, _min: { timeMs: true } }),
  ])
  const best: Record<string, number> = {}
  for (const b of bests as Array<{ boss: number; _min: { timeMs: number | null } }>) if (b._min.timeMs) best[String(b.boss)] = b._min.timeMs
  return { gear: (row?.gear as string[] | undefined) ?? [], best }
}

// Account progress for Boss Hunter (website session or app token).
// gear = unlocked gear ids; best = the account's fastest kill per boss (from its recorded runs).
export async function GET(req: Request) {
  const u = await getRequestUser(req)
  if (!u) return json(req, { error: 'Not signed in' }, { status: 401 })
  try {
    return json(req, await readProgress(u.id))
  } catch (error) {
    console.error('Boss progress read error:', error)
    return json(req, { error: 'Progress unavailable' }, { status: 500 })
  }
}

// Merge gear into the account. Gear is only ever added (a device can't take unlocks away).
export async function PUT(req: Request) {
  const u = await getRequestUser(req)
  if (!u) return json(req, { error: 'Not signed in' }, { status: 401 })
  const limited = limitOr429('bh-progress', u.id, 30, 600)
  if (limited) return withCors(req, limited)

  const body = await req.json().catch(() => null)
  const incoming: string[] = Array.isArray(body?.gear) ? body.gear.filter((g: unknown) => typeof g === 'string' && GEAR_ID.test(g)) : []
  if (incoming.length > 40) return json(req, { error: 'Too much gear' }, { status: 400 })
  try {
    const cur = await (prisma as any).bossHunterProgress.findUnique({ where: { userId: u.id } })
    const merged = Array.from(new Set([...((cur?.gear as string[]) ?? []), ...incoming])).slice(0, 40)
    if (!cur || merged.length !== cur.gear.length) {
      await (prisma as any).bossHunterProgress.upsert({
        where: { userId: u.id },
        create: { userId: u.id, gear: merged },
        update: { gear: merged },
      })
    }
    return json(req, await readProgress(u.id))
  } catch (error) {
    console.error('Boss progress write error:', error)
    return json(req, { error: 'Could not save progress' }, { status: 500 })
  }
}
