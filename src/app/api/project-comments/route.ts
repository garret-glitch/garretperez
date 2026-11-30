import { NextResponse } from 'next/server'
import { auth } from '@/auth'
import { prisma } from '@/lib/prisma'

export const dynamic = 'force-dynamic'
const db = prisma as any

export async function GET(req: Request) {
  const projectId = new URL(req.url).searchParams.get('projectId')
  if (!projectId) return NextResponse.json({ error: 'Missing projectId' }, { status: 400 })
  try {
    const rows = await db.projectComment.findMany({
      where: { projectId },
      orderBy: { createdAt: 'desc' },
      take: 100,
      include: { user: { select: { username: true } } },
    })
    return NextResponse.json({
      comments: rows.map((c: any) => ({
        id: c.id, body: c.body, createdAt: c.createdAt, userId: c.userId, username: c.user?.username ?? 'Unknown',
      })),
    })
  } catch {
    return NextResponse.json({ comments: [] })
  }
}

export async function POST(req: Request) {
  const session = await auth()
  if (!session?.user?.id) return NextResponse.json({ error: 'Log in to comment.' }, { status: 401 })
  const { projectId, body } = await req.json().catch(() => ({}))
  const text = typeof body === 'string' ? body.trim().slice(0, 1000) : ''
  if (!projectId || !text) return NextResponse.json({ error: 'Write a comment first.' }, { status: 400 })
  const exists = await db.project.findUnique({ where: { id: projectId }, select: { id: true } })
  if (!exists) return NextResponse.json({ error: 'Project not found.' }, { status: 404 })
  const c = await db.projectComment.create({
    data: { projectId, userId: session.user.id, body: text },
    include: { user: { select: { username: true } } },
  })
  return NextResponse.json({
    comment: { id: c.id, body: c.body, createdAt: c.createdAt, userId: c.userId, username: c.user?.username ?? 'Unknown' },
  })
}

export async function DELETE(req: Request) {
  const session = await auth()
  if (!session?.user?.id) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const id = new URL(req.url).searchParams.get('id')
  if (!id) return NextResponse.json({ error: 'Missing id' }, { status: 400 })
  const c = await db.projectComment.findUnique({ where: { id } })
  if (!c) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  if (c.userId !== session.user.id && session.user.role !== 'ADMIN') {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  }
  await db.projectComment.delete({ where: { id } })
  return NextResponse.json({ success: true })
}
