import { NextResponse } from 'next/server'
import { auth } from '@/auth'
import { limitOr429 } from '@/lib/rate-limit'

export const dynamic = 'force-dynamic'

// Units Instacart understands for weight/volume; anything else is sent as a count ("each").
const KNOWN_UNITS = new Set(['cup', 'tbsp', 'tsp', 'oz', 'lb', 'g', 'kg', 'ml', 'l'])

type In = { name?: unknown; qty?: unknown; unit?: unknown }

/**
 * Turns a shopping list into an Instacart "shopping list page" link (Instacart Developer Platform).
 * The shopper opens the link, picks H-E-B (or any store), reviews the cart and checks out on Instacart.
 * Needs INSTACART_API_KEY in the environment (INSTACART_API_BASE overrides the host, e.g. for the dev sandbox).
 */
export async function POST(req: Request) {
  const session = await auth()
  if (!session?.user?.id) return NextResponse.json({ error: 'Log in to send your list to Instacart.' }, { status: 401 })
  const limited = limitOr429('instacart', session.user.id, 10, 60)
  if (limited) return limited

  const key = process.env.INSTACART_API_KEY
  if (!key) return NextResponse.json({ error: 'not-configured' }, { status: 503 })

  let body: { items?: In[] }
  try { body = await req.json() } catch { return NextResponse.json({ error: 'Bad request.' }, { status: 400 }) }
  const raw = Array.isArray(body.items) ? body.items.slice(0, 100) : []
  const line_items = raw.flatMap((it: In) => {
    const name = typeof it.name === 'string' ? it.name.trim().slice(0, 100) : ''
    if (!name) return []
    const qty = typeof it.qty === 'number' && isFinite(it.qty) && it.qty > 0 ? Math.min(it.qty, 999) : 1
    const unit = typeof it.unit === 'string' && KNOWN_UNITS.has(it.unit) ? it.unit : 'each'
    return [{ name, line_item_measurements: [{ quantity: Math.round(qty * 100) / 100, unit }] }]
  })
  if (line_items.length === 0) return NextResponse.json({ error: 'Your list is empty.' }, { status: 400 })

  const base = process.env.INSTACART_API_BASE || 'https://connect.instacart.com'
  try {
    const res = await fetch(`${base}/idp/v1/products/products_link`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json', Authorization: `Bearer ${key}` },
      body: JSON.stringify({ title: 'My grocery list', link_type: 'shopping_list', expires_in: 7, line_items }),
      signal: AbortSignal.timeout(15000),
    })
    const data = await res.json().catch(() => ({}))
    const url = data?.products_link_url ?? data?.url
    if (!res.ok || typeof url !== 'string') {
      console.error('instacart error', res.status, JSON.stringify(data).slice(0, 300))
      return NextResponse.json({ error: 'Instacart could not build the list right now.' }, { status: 502 })
    }
    return NextResponse.json({ url })
  } catch (e) {
    console.error('instacart fetch failed', e)
    return NextResponse.json({ error: 'Instacart did not respond.' }, { status: 502 })
  }
}
