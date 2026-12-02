import { NextResponse } from 'next/server'
import { auth } from '@/auth'
import { prisma } from '@/lib/prisma'
import { limitOr429 } from '@/lib/rate-limit'
import { findAdventure } from '@/lib/adventure-community'
import { centralDateStr, daysBetween } from '@/lib/sun'
import { serializeQuest as serialize } from '@/lib/adventure-quest'

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/

// POST — accept (plan) a quest for a day.
export async function POST(req: Request) {
  const session = await auth()
  if (!session?.user?.id) return NextResponse.json({ error: 'Log in to accept quests.' }, { status: 401 })
  const userId = session.user.id

  const limited = limitOr429('adv-plan', userId, 20, 3600)
  if (limited) return limited

  let body: { adventureId?: string; plannedFor?: string }
  try { body = await req.json() } catch { return NextResponse.json({ error: 'Bad request.' }, { status: 400 }) }

  const adv = body.adventureId ? await findAdventure(String(body.adventureId), prisma as any) : undefined
  if (!adv) return NextResponse.json({ error: 'Unknown adventure.' }, { status: 400 })

  const today = centralDateStr()
  const plannedFor = body.plannedFor && DATE_RE.test(body.plannedFor) ? body.plannedFor : today
  const ahead = daysBetween(today, plannedFor)
  if (ahead < 0 || ahead > 14) {
    return NextResponse.json({ error: 'Pick a day between today and the next two weeks.' }, { status: 400 })
  }

  try {
    const db = prisma as any
    const existing = await db.adventureQuest.findFirst({
      where: { userId, adventureId: adv.id, plannedFor, status: 'PLANNED' },
    })
    if (existing) return NextResponse.json({ quest: serialize(existing), duplicate: true })

    const open = await db.adventureQuest.count({ where: { userId, status: 'PLANNED' } })
    if (open >= 25) return NextResponse.json({ error: 'You have a lot of open quests — finish or cancel some first.' }, { status: 400 })

    const quest = await db.adventureQuest.create({
      data: { userId, adventureId: adv.id, rarity: adv.rarity, plannedFor },
    })
    return NextResponse.json({ quest: serialize(quest) })
  } catch (e) {
    console.error('adventure quest create', e)
    return NextResponse.json({ error: 'Could not save the quest.' }, { status: 500 })
  }
}
