import { authenticate, isResponse, json, readSubs, patchHousehold, validSub, encrypt, MAX_SUBS } from '@/lib/trash'

export const dynamic = 'force-dynamic'

export async function POST(req: Request) {
  const a = await authenticate(req)
  if (isResponse(a)) return a
  const { h, role } = a
  const { sub } = await req.json().catch(() => ({}))
  if (!validSub(sub)) return json({ error: 'bad subscription' }, 400)
  const subs = readSubs(h).filter(s => s.endpoint !== sub.endpoint)
  if (subs.length >= MAX_SUBS) return json({ error: 'too many devices' }, 400)
  subs.push({ endpoint: sub.endpoint, keys: { p256dh: sub.keys.p256dh, auth: sub.keys.auth }, role }) // role comes from the key, not the client
  await patchHousehold(h.id, { subsEnc: encrypt(JSON.stringify(subs)) })
  return json({ ok: true })
}
