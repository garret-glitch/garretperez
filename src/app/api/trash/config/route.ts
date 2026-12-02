import { NextResponse } from 'next/server'
import { loadState, saveState, pinOk } from '@/lib/trash'

export const dynamic = 'force-dynamic'

export async function POST(req: Request) {
  const { pin, pickupDay } = await req.json().catch(() => ({}))
  if (!pinOk(pin)) return NextResponse.json({ error: 'pin' }, { status: 401 })
  if (!Number.isInteger(pickupDay) || pickupDay < 0 || pickupDay > 6) return NextResponse.json({ error: 'bad day' }, { status: 400 })
  const s = await loadState()
  s.pickupDay = pickupDay
  await saveState(s)
  return NextResponse.json({ ok: true })
}
