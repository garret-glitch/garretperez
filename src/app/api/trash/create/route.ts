import { clientIp, limitOr429 } from '@/lib/rate-limit'
import { newToken, hashToken, encrypt, validTz, json } from '@/lib/trash'
import { prisma } from '@/lib/prisma'

export const dynamic = 'force-dynamic'

export async function POST(req: Request) {
  const limited = limitOr429('trash-create', clientIp(req), 5, 3600)
  if (limited) return limited
  try {
    const body = await req.json().catch(() => ({}))
    const tz = validTz(body.tz) ? body.tz : 'America/Chicago'
    const db = (prisma as any).trashHousehold
    if ((await db.count()) > 20000) return json({ error: 'full' }, 503)
    const parent = newToken('parent'), kid = newToken('kid')
    await db.create({ data: { parentHash: hashToken(parent), kidHash: hashToken(kid), kidTokenEnc: encrypt(kid), tz, pickupDays: [] } })
    // The parent key is returned exactly once and never stored in readable form.
    return json({ parentToken: parent, kidToken: kid })
  } catch {
    return json({ error: 'unavailable' }, 503)
  }
}
