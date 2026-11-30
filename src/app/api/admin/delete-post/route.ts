import { NextResponse } from 'next/server'
import { auth } from '@/auth'
import { prisma } from '@/lib/prisma'

export const dynamic = 'force-dynamic'

// Admins can delete any post; regular users can delete their own.
export async function POST(req: Request) {
  const session = await auth()
  if (!session?.user?.id) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  }
  const { postId } = await req.json()
  const post = await prisma.post.findUnique({ where: { id: postId }, select: { userId: true } })
  if (!post) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  if (post.userId !== session.user.id && session.user.role !== 'ADMIN') {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  }
  await prisma.post.delete({ where: { id: postId } })
  return NextResponse.json({ success: true })
}
