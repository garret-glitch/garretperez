import { authenticate, isResponse, json, localNow, readLog, readSubs, patchHousehold, pushTo, encrypt } from '@/lib/trash'

export const dynamic = 'force-dynamic'

// Called by a phone automation (MacroDroid / Tasker) when a kid's phone joins home Wi-Fi / enters the geofence.
// Key goes in the Authorization header (never the URL, so it can't land in logs or history).
export async function POST(req: Request) {
  const a = await authenticate(req)
  if (isResponse(a)) return a
  const { h } = a
  const b = await req.json().catch(() => ({}))
  const who = String(b.kid ?? '').replace(/[^\w .'-]/g, '').slice(0, 24)
  const now = localNow(h.tz)
  if (!h.pickupDays.includes(now.dow)) return json({ skipped: 'not trash day' })
  const last = readLog(h).slice(-1)[0]
  if (last && localNow(h.tz, new Date(last.at)).ymd === now.ymd) return json({ skipped: 'already done' })
  if (h.lastRemind && Date.now() - h.lastRemind.getTime() < 3 * 3600_000) return json({ skipped: 'recently reminded' })
  const subs = readSubs(h)
  const res = await pushTo(subs, { title: '🗑️ Trash day!', body: `${who ? who + ', welcome' : 'Welcome'} home — put the trash can OUT or AWAY, then tap the button.` }, 'kid')
  await patchHousehold(h.id, { lastRemind: new Date(), ...(res.dead.length ? { subsEnc: encrypt(JSON.stringify(subs.filter(s => !res.dead.includes(s.endpoint)))) } : {}) })
  return json({ reminded: res.sent })
}
