import { NextResponse } from 'next/server'
import { auth } from '@/auth'
import { limitOr429 } from '@/lib/rate-limit'
import { awardXp } from '@/lib/award-xp'

export const dynamic = 'force-dynamic'

// POST — a member caught the little pixel creature that wanders the Adventure page.
// The daily cap (XP_COUNT_LIMITS.ADVENTURE_CREATURE) is enforced inside awardXp.
export async function POST() {
  const session = await auth()
  if (!session?.user?.id) return NextResponse.json({ awarded: false, reason: 'login' })

  const limited = limitOr429('adv-creature', session.user.id, 20, 3600)
  if (limited) return limited

  try {
    const r = await awardXp({ userId: session.user.id, eventType: 'ADVENTURE_CREATURE', skill: 'TRAVEL' })
    return NextResponse.json(r)
  } catch (e) {
    console.error('adventure creature xp', e)
    return NextResponse.json({ awarded: false, reason: 'error' })
  }
}
