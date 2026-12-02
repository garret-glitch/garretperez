import { NextResponse } from 'next/server'
import { loadState, saveState, pinOk } from '@/lib/trash'

export const dynamic = 'force-dynamic'

export async function POST(req: Request) {
  const { pin, sub, role } = await req.json().catch(() => ({}))
  if (!pinOk(pin)) return NextResponse.json({ error: 'pin' }, { status: 401 })
  if (!sub?.endpoint || !sub?.keys?.p256dh || !sub?.keys?.auth || (role !== 'kid' && role !== 'parent'))
    return NextResponse.json({ error: 'bad subscription' }, { status: 400 })
  const s = await loadState()
  s.subs = s.subs.filter(x => x.endpoint !== sub.endpoint)
  s.subs.push({ endpoint: sub.endpoint, keys: { p256dh: sub.keys.p256dh, auth: sub.keys.auth }, role })
  await saveState(s)
  return NextResponse.json({ ok: true })
}
