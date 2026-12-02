import { authenticate, isResponse, json, patchHousehold, newToken, hashToken, encrypt } from '@/lib/trash'

export const dynamic = 'force-dynamic'

// Issue a fresh kid key (old one stops working immediately) — use if a kid link leaked.
export async function POST(req: Request) {
  const a = await authenticate(req)
  if (isResponse(a)) return a
  if (a.role !== 'parent') return json({ error: 'parent only' }, 403)
  const kid = newToken('kid')
  await patchHousehold(a.h.id, { kidHash: hashToken(kid), kidTokenEnc: encrypt(kid) })
  return json({ kidToken: kid })
}
