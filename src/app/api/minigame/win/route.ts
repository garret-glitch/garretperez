import { NextResponse } from 'next/server'
import { auth } from '@/auth'
import { prisma } from '@/lib/prisma'
import { getXpAmount } from '@/lib/award-xp'
import { checkBadges } from '@/lib/badges'
import { mirrorXpToAdmin } from '@/lib/admin-xp'
import { limitOr429 } from '@/lib/rate-limit'

export async function POST() {
  const session = await auth()
  if (!session?.user?.id) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  // a real game takes a while to win: 1 win per 20s, 20 per hour
  const limited = limitOr429('win-burst', session.user.id, 1, 20) ?? limitOr429('win-hour', session.user.id, 20, 3600)
  if (limited) return limited

  try {
    // super admins play but never earn XP
    if (session.user.superAdmin) return NextResponse.json({ success: true, xpAwarded: 0 })

    const xpAmount = await getXpAmount('MINIGAME_WIN')

    await prisma.userSkill.update({
      where: { userId_skill: { userId: session.user.id, skill: 'FUN' } },
      data: { xp: { increment: xpAmount } },
    })
    await checkBadges(session.user.id, 'game')
    await mirrorXpToAdmin('FUN', xpAmount, session.user.id)
    return NextResponse.json({ success: true, xpAwarded: xpAmount })
  } catch (error) {
    console.error('Minigame win error:', error)
    return NextResponse.json({ error: 'Failed to award XP.' }, { status: 500 })
  }
}
