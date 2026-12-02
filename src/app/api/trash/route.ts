import { NextResponse } from 'next/server'
import { loadState, saveState, pinOk, centralNow, ymdOf, pushTo } from '@/lib/trash'

export const dynamic = 'force-dynamic'

export async function GET(req: Request) {
  if (!pinOk(new URL(req.url).searchParams.get('pin'))) return NextResponse.json({ error: 'pin' }, { status: 401 })
  const s = await loadState()
  const now = centralNow()
  const last = s.log[s.log.length - 1] ?? null
  return NextResponse.json({
    pickupDay: s.pickupDay,
    isTrashDay: s.pickupDay !== null && s.pickupDay === now.dow,
    today: now.dow,
    last,
    doneToday: !!last && ymdOf(last.at) === now.ymd,
    recent: s.log.slice(-6).reverse(),
  })
}

export async function POST(req: Request) {
  const { pin, action } = await req.json().catch(() => ({}))
  if (!pinOk(pin)) return NextResponse.json({ error: 'pin' }, { status: 401 })
  if (action !== 'out' && action !== 'away') return NextResponse.json({ error: 'bad action' }, { status: 400 })
  const s = await loadState()
  s.log.push({ action, at: Date.now() })
  const res = await pushTo(s.subs, {
    title: action === 'out' ? '🗑️ Trash can is OUT' : '🏠 Trash can is put AWAY',
    body: action === 'out' ? 'The kids put the trash can out at the curb.' : 'The kids put the trash can away.',
  }, 'parent')
  if (res.dead.length) s.subs = s.subs.filter(x => !res.dead.includes(x.endpoint))
  await saveState(s)
  return NextResponse.json({ ok: true, notified: res.sent })
}
