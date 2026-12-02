import { NextResponse } from 'next/server'
import { auth } from '@/auth'
import { prisma } from '@/lib/prisma'
import { limitOr429 } from '@/lib/rate-limit'
import { validateSubmission } from '@/lib/adventure-community'

export const dynamic = 'force-dynamic'

function safeArr(s: string): string[] {
  try { const v = JSON.parse(s); return Array.isArray(v) ? v : [] } catch { return [] }
}

const toDTO = (r: any) => ({
  id: r.id, title: r.title, emoji: r.emoji, desc: r.desc, band: r.band, cost: r.cost,
  vibes: safeArr(r.vibes), modes: safeArr(r.modes), driveMin: r.driveMin, indoor: r.indoor,
  rarity: r.rarity, status: r.status, by: r.user?.username ?? undefined,
})

// GET — the signed-in member's own submissions (+ every pending one for admins).
export async function GET() {
  const session = await auth()
  if (!session?.user?.id) return NextResponse.json({ mine: [], pending: [] })
  const db = prisma as any
  const isAdmin = session.user.role === 'ADMIN'
  try {
    const [mine, pending] = await Promise.all([
      db.adventureSubmission.findMany({ where: { userId: session.user.id }, orderBy: { createdAt: 'desc' }, take: 30 }),
      isAdmin
        ? db.adventureSubmission.findMany({
            where: { status: 'PENDING' }, orderBy: { createdAt: 'asc' }, take: 50,
            include: { user: { select: { username: true } } },
          })
        : Promise.resolve([]),
    ])
    return NextResponse.json({ mine: mine.map(toDTO), pending: pending.map(toDTO) })
  } catch (e) {
    console.error('submission list', e)
    return NextResponse.json({ mine: [], pending: [] })
  }
}

// POST — submit a new adventure for review.
export async function POST(req: Request) {
  const session = await auth()
  if (!session?.user?.id) return NextResponse.json({ error: 'Log in to submit an adventure.' }, { status: 401 })
  const userId = session.user.id

  const limited = limitOr429('adv-submit', userId, 5, 3600)
  if (limited) return limited

  let body: any
  try { body = await req.json() } catch { return NextResponse.json({ error: 'Bad request.' }, { status: 400 }) }
  const v = validateSubmission(body)
  if (!v.ok) return NextResponse.json({ error: v.error }, { status: 400 })

  const db = prisma as any
  try {
    const openCount = await db.adventureSubmission.count({ where: { userId, status: 'PENDING' } })
    if (openCount >= 5) {
      return NextResponse.json({ error: 'You already have 5 waiting for review — give those a moment first.' }, { status: 400 })
    }
    const row = await db.adventureSubmission.create({
      data: {
        userId,
        title: v.value.title, emoji: v.value.emoji, desc: v.value.desc,
        band: v.value.band, cost: v.value.cost,
        vibes: JSON.stringify(v.value.vibes), modes: JSON.stringify(v.value.modes),
        driveMin: v.value.driveMin, indoor: v.value.indoor,
      },
    })
    return NextResponse.json({ submission: toDTO(row) })
  } catch (e) {
    console.error('submission create', e)
    return NextResponse.json({ error: 'Could not save your idea. Try again in a bit.' }, { status: 500 })
  }
}
