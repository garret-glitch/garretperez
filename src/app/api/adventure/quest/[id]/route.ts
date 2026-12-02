import { NextResponse } from 'next/server'
import { auth } from '@/auth'
import { prisma } from '@/lib/prisma'
import { limitOr429 } from '@/lib/rate-limit'
import { awardXp } from '@/lib/award-xp'
import { findAdventure } from '@/lib/adventure-community'
import { centralDateStr } from '@/lib/sun'
import { serializeQuest as serialize } from '@/lib/adventure-quest'

// PATCH — tick tasks, or complete the quest. Everything is "day of": only on the planned day.
export async function PATCH(req: Request, { params }: { params: { id: string } }) {
  const session = await auth()
  if (!session?.user?.id) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const userId = session.user.id

  const limited = limitOr429('adv-patch', userId, 60, 3600)
  if (limited) return limited

  let body: { tasksDone?: number[]; complete?: boolean; photo?: string }
  try { body = await req.json() } catch { return NextResponse.json({ error: 'Bad request.' }, { status: 400 }) }

  const db = prisma as any
  const quest = await db.adventureQuest.findUnique({ where: { id: params.id } })
  if (!quest || quest.userId !== userId) return NextResponse.json({ error: 'Quest not found.' }, { status: 404 })
  if (quest.status !== 'PLANNED') return NextResponse.json({ error: 'This quest is already finished.' }, { status: 400 })

  const adv = await findAdventure(quest.adventureId, db)
  if (!adv) return NextResponse.json({ error: 'Unknown adventure.' }, { status: 400 })

  const today = centralDateStr()
  if (quest.plannedFor !== today) {
    return NextResponse.json({ error: quest.plannedFor > today ? 'This quest is planned for another day.' : 'This quest day has passed.' }, { status: 400 })
  }

  const taskCount = adv.tasks?.length ?? 0
  let tasksDone: number[] = []
  try { tasksDone = JSON.parse(quest.tasksDone || '[]') } catch {}

  if (Array.isArray(body.tasksDone)) {
    tasksDone = Array.from(new Set(body.tasksDone.filter(n => Number.isInteger(n) && n >= 0 && n < taskCount))).sort()
  }

  if (!body.complete) {
    const updated = await db.adventureQuest.update({ where: { id: quest.id }, data: { tasksDone: JSON.stringify(tasksDone) } })
    return NextResponse.json({ quest: serialize(updated) })
  }

  if (taskCount > 0 && tasksDone.length < taskCount) {
    return NextResponse.json({ error: 'Finish every task on the checklist first.' }, { status: 400 })
  }

  const photo = body.photo
  if (
    typeof photo !== 'string' ||
    !/^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(photo) ||
    photo.length > 700_000
  ) {
    return NextResponse.json({ error: 'Add a photo to finish this quest (JPEG, under about 500 KB).' }, { status: 400 })
  }

  let xpAwarded = 0
  let xpNote: string | null = null
  try {
    const res = await awardXp({
      userId, eventType: 'ADVENTURE_COMPLETE', eventKey: quest.id, skill: 'TRAVEL',
    })
    if (res.awarded) xpAwarded = res.amount ?? 0
    else if (res.reason === 'daily_limit') xpNote = 'Daily adventure XP limit reached — quest still counts for your streak.'
  } catch (e) {
    console.error('adventure xp', e)
  }

  const updated = await db.adventureQuest.update({
    where: { id: quest.id },
    data: {
      status: 'COMPLETED',
      tasksDone: JSON.stringify(tasksDone),
      completedAt: new Date(),
      completedDay: today,
      xpAwarded,
      photo,
      hasPhoto: true,
    },
    select: {
      id: true, adventureId: true, rarity: true, status: true, plannedFor: true,
      tasksDone: true, completedDay: true, xpAwarded: true, hasPhoto: true,
    },
  })
  return NextResponse.json({ quest: serialize(updated), xpAwarded, xpNote })
}

// DELETE — cancel a planned quest (completed ones stay as history).
export async function DELETE(_req: Request, { params }: { params: { id: string } }) {
  const session = await auth()
  if (!session?.user?.id) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const db = prisma as any
  const quest = await db.adventureQuest.findUnique({ where: { id: params.id } })
  if (!quest || quest.userId !== session.user.id) return NextResponse.json({ error: 'Quest not found.' }, { status: 404 })
  if (quest.status === 'COMPLETED') return NextResponse.json({ error: 'Completed quests stay in your history.' }, { status: 400 })
  await db.adventureQuest.delete({ where: { id: quest.id } })
  return NextResponse.json({ success: true })
}
