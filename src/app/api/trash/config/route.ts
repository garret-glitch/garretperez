import { authenticate, isResponse, json, patchHousehold, validTz } from '@/lib/trash'

export const dynamic = 'force-dynamic'

export async function POST(req: Request) {
  const a = await authenticate(req)
  if (isResponse(a)) return a
  if (a.role !== 'parent') return json({ error: 'parent only' }, 403)
  const b = await req.json().catch(() => ({}))
  const data: Record<string, unknown> = {}
  if (b.pickupDays !== undefined) {
    if (!Array.isArray(b.pickupDays) || b.pickupDays.length > 7 || !b.pickupDays.every((d: unknown) => Number.isInteger(d) && (d as number) >= 0 && (d as number) <= 6))
      return json({ error: 'bad days' }, 400)
    data.pickupDays = Array.from(new Set<number>(b.pickupDays)).sort()
  }
  if (b.tz !== undefined) { if (!validTz(b.tz)) return json({ error: 'bad tz' }, 400); data.tz = b.tz }
  await patchHousehold(a.h.id, data)
  return json({ ok: true })
}
