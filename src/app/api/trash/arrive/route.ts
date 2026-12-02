import { NextResponse } from 'next/server'
import { loadState, saveState, pinOk, centralNow, ymdOf, pushTo } from '@/lib/trash'

export const dynamic = 'force-dynamic'

// Called by a phone automation (MacroDroid / Tasker) when a kid's phone joins the home Wi-Fi.
// Nudges the kids' devices only on trash day, only if nobody has tapped yet, at most once per 3 hours.
async function handle(pin: unknown, kid: string) {
  if (!pinOk(pin)) return NextResponse.json({ error: 'pin' }, { status: 401 })
  const s = await loadState()
  const now = centralNow()
  if (s.pickupDay === null || s.pickupDay !== now.dow) return NextResponse.json({ skipped: 'not trash day' })
  const last = s.log[s.log.length - 1]
  if (last && ymdOf(last.at) === now.ymd) return NextResponse.json({ skipped: 'already done' })
  if (s.lastRemind && Date.now() - s.lastRemind < 3 * 3600_000) return NextResponse.json({ skipped: 'recently reminded' })
  s.lastRemind = Date.now()
  const who = kid.replace(/[^\w .'-]/g, '').slice(0, 24)
  const res = await pushTo(s.subs, { title: '🗑️ Trash day!', body: `${who ? who + ', welcome' : 'Welcome'} home — put the trash can OUT or AWAY, then tap the button.` }, 'kid')
  if (res.dead.length) s.subs = s.subs.filter(x => !res.dead.includes(x.endpoint))
  await saveState(s)
  return NextResponse.json({ reminded: res.sent })
}

export async function GET(req: Request) {
  const u = new URL(req.url)
  return handle(u.searchParams.get('pin'), u.searchParams.get('kid') ?? '')
}
export async function POST(req: Request) {
  const b = await req.json().catch(() => ({}))
  return handle(b.pin, String(b.kid ?? ''))
}
