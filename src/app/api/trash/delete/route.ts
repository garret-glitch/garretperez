import { authenticate, isResponse, json } from '@/lib/trash'
import { prisma } from '@/lib/prisma'

export const dynamic = 'force-dynamic'

// Permanently deletes the household and everything in it.
export async function POST(req: Request) {
  const a = await authenticate(req)
  if (isResponse(a)) return a
  if (a.role !== 'parent') return json({ error: 'parent only' }, 403)
  await (prisma as any).trashHousehold.delete({ where: { id: a.h.id } })
  return json({ ok: true })
}
