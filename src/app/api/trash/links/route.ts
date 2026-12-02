import { authenticate, isResponse, json, decrypt } from '@/lib/trash'

export const dynamic = 'force-dynamic'

export async function GET(req: Request) {
  const a = await authenticate(req)
  if (isResponse(a)) return a
  if (a.role !== 'parent') return json({ error: 'parent only' }, 403)
  return json({ kidToken: decrypt(a.h.kidTokenEnc) })
}
