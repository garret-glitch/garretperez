import { auth } from '@/auth'
import { prisma } from '@/lib/prisma'

// GET — the quest photo, only for its owner. Cached by the browser so each photo is read from the DB once.
export async function GET(_req: Request, { params }: { params: { id: string } }) {
  const session = await auth()
  if (!session?.user?.id) return new Response('Unauthorized', { status: 401 })

  const q = await (prisma as any).adventureQuest.findUnique({
    where: { id: params.id },
    select: { userId: true, photo: true },
  })
  if (!q || q.userId !== session.user.id || !q.photo) return new Response('Not found', { status: 404 })

  const m = /^data:image\/jpeg;base64,(.+)$/.exec(q.photo)
  if (!m) return new Response('Not found', { status: 404 })
  return new Response(Buffer.from(m[1], 'base64'), {
    headers: {
      'Content-Type': 'image/jpeg',
      'Cache-Control': 'private, max-age=31536000, immutable',
    },
  })
}
