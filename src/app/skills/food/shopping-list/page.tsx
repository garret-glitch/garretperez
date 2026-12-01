import Link from 'next/link'
import { prisma } from '@/lib/prisma'
import ShoppingListClient from './ShoppingListClient'

export const dynamic = 'force-dynamic'
export const metadata = { title: 'Smart Shopping List' }

export default async function ShoppingListPage() {
  let recipes: Array<{ id: string; title: string; ingredients: string }> = []
  try {
    recipes = await prisma.recipe.findMany({
      orderBy: { createdAt: 'desc' }, take: 200,
      select: { id: true, title: true, ingredients: true },
    })
  } catch { /* DB not configured */ }

  return (
    <div style={{ display: 'grid', gap: 16 }}>
      <div>
        <Link href="/skills/food" style={{ color: '#c89b3c', fontSize: 13, fontFamily: 'Inter, sans-serif' }}>← Back to Food</Link>
        <h1 style={{ fontFamily: "'Press Start 2P', monospace", fontSize: 14, color: '#c89b3c', margin: '12px 0 4px' }}>🛒 SMART SHOPPING LIST</h1>
        <p className="body-text" style={{ color: '#b8986c', fontSize: 14, margin: 0 }}>
          Pick recipes and the list merges duplicates and groups items by aisle. It saves on this device.
        </p>
      </div>
      <ShoppingListClient recipes={recipes} />
    </div>
  )
}
