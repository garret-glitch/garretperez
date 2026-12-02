import { authenticate, isResponse, json, localNow, readLog, readSubs, patchHousehold, pushTo, encrypt } from '@/lib/trash'

export const dynamic = 'force-dynamic'

export async function GET(req: Request) {
  const a = await authenticate(req)
  if (isResponse(a)) return a
  const { h, role } = a
  const now = localNow(h.tz)
  const log = readLog(h)
  const last = log[log.length - 1] ?? null
  return json({
    role, tz: h.tz, pickupDays: h.pickupDays, today: now.dow,
    isTrashDay: h.pickupDays.includes(now.dow),
    last, doneToday: !!last && localNow(h.tz, new Date(last.at)).ymd === now.ymd,
    recent: log.slice(-6).reverse(),
    ...(role === 'parent' ? (() => { const subs = readSubs(h); return { devices: { parent: subs.filter(s => s.role === 'parent').length, kid: subs.filter(s => s.role === 'kid').length } } })() : {}),
  })
}

export async function POST(req: Request) {
  const a = await authenticate(req)
  if (isResponse(a)) return a
  const { h } = a
  const { action } = await req.json().catch(() => ({}))
  if (action !== 'out' && action !== 'away') return json({ error: 'bad action' }, 400)
  const log = [...(Array.isArray(h.log) ? (h.log as any[]) : []), { action, at: Date.now() }].slice(-30)
  const subs = readSubs(h)
  const res = await pushTo(subs, {
    title: action === 'out' ? '🗑️ Trash can is OUT' : '🏠 Trash can is put AWAY',
    body: action === 'out' ? 'The trash can was put out at the curb.' : 'The trash can was put away.',
  }, 'parent')
  await patchHousehold(h.id, { log })
  if (res.dead.length) {
    await patchHousehold(h.id, { subsEnc: encrypt(JSON.stringify(subs.filter(s => !res.dead.includes(s.endpoint)))) })
  }
  return json({ ok: true, notified: res.sent })
}
