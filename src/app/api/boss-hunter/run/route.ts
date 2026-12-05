import { prisma } from '@/lib/prisma'
import { limitOr429 } from '@/lib/rate-limit'
import { getRequestUser, json, preflight, withCors } from '@/lib/mobile-auth'

export const dynamic = 'force-dynamic'

export function OPTIONS(req: Request) { return preflight(req) }

// Record a Boss Hunter fastest-kill run (boss 0-6, 8 = the Dragon). Users may submit many runs per boss.
// Signed in on the website (session) or in the app (bearer token). Guests never reach here.
export async function POST(req: Request) {
  const user = await getRequestUser(req)
  if (!user) return json(req, { error: 'Unauthorized' }, { status: 401 })
  // super admins (who can play with god mode) never post to the leaderboards
  if (user.superAdmin) return json(req, { success: false, skipped: 'superadmin' })

  const limited = limitOr429('boss-run', user.id, 1, 15) ?? limitOr429('boss-run-hr', user.id, 40, 3600)
  if (limited) return withCors(req, limited)

  const body = await req.json().catch(() => null)
  const boss = body?.boss
  const timeMs = body?.timeMs
  if (typeof boss !== 'number' || !Number.isInteger(boss) || boss < 0 || boss > 8 || boss === 7) {
    return json(req, { error: 'Invalid boss' }, { status: 400 })
  }
  if (typeof timeMs !== 'number' || !Number.isFinite(timeMs) || timeMs < 1000 || timeMs > 3_600_000) {
    return json(req, { error: 'Invalid time' }, { status: 400 })
  }

  const ms = Math.round(timeMs)
  try {
    await (prisma as any).bossRun.create({ data: { userId: user.id, boss, timeMs: ms } })
    // global rank of this time for this boss
    const faster = await (prisma as any).bossRun.count({ where: { boss, timeMs: { lt: ms } } })
    return json(req, { success: true, rank: faster + 1 })
  } catch (error) {
    console.error('Boss run submission error:', error)
    return json(req, { error: 'Failed to save run' }, { status: 500 })
  }
}
