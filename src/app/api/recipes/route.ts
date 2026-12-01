export const dynamic = 'force-dynamic'
import { NextResponse } from 'next/server'
import { auth } from '@/auth'
import { prisma } from '@/lib/prisma'
import { getXpAmount } from '@/lib/award-xp'
import { checkBadges } from '@/lib/badges'
import { mirrorXpToAdmin } from '@/lib/admin-xp'

export async function POST(req: Request) {
  const session = await auth()
  if (!session?.user?.id) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  try {
    const { title, description, ingredients, instructions } = await req.json()

    if (!title?.trim() || !ingredients || !instructions?.trim()) {
      return NextResponse.json({ error: 'Missing required fields.' }, { status: 400 })
    }

    const ingredientList = Array.isArray(ingredients) ? ingredients : [ingredients]
    const xpAmount = await getXpAmount('RECIPE_ADD')

    const noXp = !!session.user.superAdmin // super admins add recipes but never earn XP
    const ops: any[] = [
      prisma.recipe.create({
        data: {
          userId: session.user.id,
          title: title.trim().slice(0, 120),
          description: (description ?? '').trim().slice(0, 200),
          ingredients: JSON.stringify(ingredientList.filter((i: string) => i.trim())),
          instructions: instructions.trim(),
        },
      }),
    ]
    if (!noXp) ops.push(
      prisma.userSkill.update({
        where: { userId_skill: { userId: session.user.id, skill: 'FOOD' } },
        data: { xp: { increment: xpAmount } },
      })
    )
    await prisma.$transaction(ops)

    if (!noXp) {
      await checkBadges(session.user.id, 'recipe')
      await mirrorXpToAdmin('FOOD', xpAmount, session.user.id)
    }

    return NextResponse.json({ success: true, xpAwarded: noXp ? 0 : xpAmount })
  } catch (error) {
    console.error('Recipe error:', error)
    return NextResponse.json({ error: 'Failed to create recipe.' }, { status: 500 })
  }
}

// Delete recipes: admins can delete any, everyone else only their own.
export async function DELETE(req: Request) {
  const session = await auth()
  if (!session?.user?.id) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  try {
    const body = await req.json().catch(() => ({}))
    const ids: string[] = (Array.isArray(body.ids) ? body.ids : [body.id])
      .filter((x: unknown): x is string => typeof x === 'string').slice(0, 300)
    if (!ids.length) return NextResponse.json({ error: 'No recipes given.' }, { status: 400 })
    const isAdmin = session.user.role === 'ADMIN'
    const r = await prisma.recipe.deleteMany({
      where: { id: { in: ids }, ...(isAdmin ? {} : { userId: session.user.id }) },
    })
    return NextResponse.json({ deleted: r.count })
  } catch (error) {
    console.error('Recipe delete error:', error)
    return NextResponse.json({ error: 'Failed to delete.' }, { status: 500 })
  }
}
