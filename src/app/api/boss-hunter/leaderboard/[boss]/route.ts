import { prisma } from '@/lib/prisma'
import { getRequestUser, json, preflight } from '@/lib/mobile-auth'

export const dynamic = 'force-dynamic'

export function OPTIONS(req: Request) { return preflight(req) }

// Top 10 fastest kills for a boss (0-6, 8 = the Dragon). Multiple runs per user are allowed.
// Public; the viewer (site session or app token) only decides which rows are highlighted.
export async function GET(req: Request, { params }: { params: { boss: string } }) {
  const boss = parseInt(params.boss, 10)
  if (Number.isNaN(boss) || boss < 0 || boss > 8 || boss === 7) return json(req, [])

  const viewer = await getRequestUser(req).catch(() => null)
  try {
    const rows = await (prisma as any).bossRun.findMany({
      where: { boss },
      include: { user: { select: { username: true } } },
      orderBy: [{ timeMs: 'asc' }, { createdAt: 'asc' }],
      take: 10,
    })
    const uid = viewer?.id ?? null
    const entries = rows.map((r: any, i: number) => ({
      rank: i + 1,
      username: r.user.username,
      timeMs: r.timeMs,
      isCurrentUser: r.userId === uid,
    }))
    return json(req, entries)
  } catch (error) {
    console.error('Boss leaderboard error:', error)
    return json(req, [])
  }
}
