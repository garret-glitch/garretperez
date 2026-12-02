import { NextResponse } from 'next/server'
import { auth } from '@/auth'
import { prisma } from '@/lib/prisma'
import { limitOr429 } from '@/lib/rate-limit'
import { RARITIES } from '@/lib/adventure-community'

export const dynamic = 'force-dynamic'

// PATCH — admin only: approve (with a rarity) or reject.
export async function PATCH(req: Request, { params }: { params: { id: string } }) {
  const session = await auth()
  if (!session?.user?.id || session.user.role !== 'ADMIN') return NextResponse.json({ error: 'Forbidden' }, { status: 403 })

  const limited = limitOr429('adv-moderate', session.user.id, 120, 3600)
  if (limited) return limited

  let body: { action?: string; rarity?: string }
  try { body = await req.json() } catch { return NextResponse.json({ error: 'Bad request.' }, { status: 400 }) }

  const db = prisma as any
  const row = await db.adventureSubmission.findUnique({ where: { id: params.id } })
  if (!row) return NextResponse.json({ error: 'Not found.' }, { status: 404 })

  if (body.action === 'approve') {
    const rarity = RARITIES.includes(body.rarity as any) ? body.rarity : 'common'
    await db.adventureSubmission.update({ where: { id: row.id }, data: { status: 'APPROVED', rarity } })
    return NextResponse.json({ ok: true })
  }
  if (body.action === 'reject') {
    await db.adventureSubmission.update({ where: { id: row.id }, data: { status: 'REJECTED' } })
    return NextResponse.json({ ok: true })
  }
  return NextResponse.json({ error: 'Unknown action.' }, { status: 400 })
}

// DELETE — the owner can withdraw their own; admins can remove any (even approved ones).
export async function DELETE(_req: Request, { params }: { params: { id: string } }) {
  const session = await auth()
  if (!session?.user?.id) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const db = prisma as any
  const row = await db.adventureSubmission.findUnique({ where: { id: params.id } })
  if (!row) return NextResponse.json({ error: 'Not found.' }, { status: 404 })
  const isAdmin = session.user.role === 'ADMIN'
  if (row.userId !== session.user.id && !isAdmin) return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  if (row.status === 'APPROVED' && !isAdmin) {
    return NextResponse.json({ error: 'Approved adventures are live — ask an admin to remove it.' }, { status: 400 })
  }
  await db.adventureSubmission.delete({ where: { id: row.id } })
  return NextResponse.json({ ok: true })
}
