import Link from 'next/link'
import { auth } from '@/auth'
import { prisma } from '@/lib/prisma'
import { RECIPE_CATEGORIES, recipeCategory } from '@/lib/recipe-category'
import ShoppingListClient from './ShoppingListClient'

export const dynamic = 'force-dynamic'
export const metadata = { title: 'Grocery HQ' }

function lines(ing: string): string[] {
  try { const j = JSON.parse(ing); if (Array.isArray(j)) return j.map(String) } catch {}
  return ing.split('\n').filter(Boolean)
}

export default async function ShoppingListPage() {
  const session = await auth()
  let recipes: Array<{ id: string; title: string; ingredients: string; instructions: string; category: string }> = []
  try {
    const rows = await prisma.recipe.findMany({
      orderBy: { createdAt: 'desc' }, take: 200,
      select: { id: true, title: true, ingredients: true, instructions: true },
    })
    recipes = rows.map(r => ({ ...r, category: recipeCategory(r.title, lines(r.ingredients)) }))
  } catch { /* DB not configured */ }

  return (
    <div style={{ display: 'grid', gap: 12 }}>
      <div>
        <Link href="/skills/food" style={{ color: '#5a3a0a', fontSize: 13, fontFamily: 'Inter, sans-serif' }}>← Back to Food</Link>
        <h1 style={{ fontFamily: "'Press Start 2P', monospace", fontSize: 14, color: '#3b2608', margin: '12px 0 4px' }}>🛒 GROCERY HQ</h1>
        <p className="body-text" style={{ color: '#4a3410', fontSize: 14, margin: 0 }}>
          Plan meals, track your pantry, build the list and shop it, all in one place. Saved on this device.
        </p>
      </div>
      <ShoppingListClient recipes={recipes} categories={[...RECIPE_CATEGORIES]} isAdmin={session?.user?.role === 'ADMIN'} />
    </div>
  )
}
