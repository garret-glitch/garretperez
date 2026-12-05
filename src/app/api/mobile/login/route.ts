import bcrypt from 'bcryptjs'
import { prisma } from '@/lib/prisma'
import { clientIp, limitOr429 } from '@/lib/rate-limit'
import { json, preflight, signMobileToken, withCors } from '@/lib/mobile-auth'

export const dynamic = 'force-dynamic'

export function OPTIONS(req: Request) { return preflight(req) }

// App sign-in: same username + password as the website. Returns a long-lived app token.
export async function POST(req: Request) {
  const limited = limitOr429('mobile-login', clientIp(req), 10, 900)
  if (limited) return withCors(req, limited)

  const body = await req.json().catch(() => null)
  const username = typeof body?.username === 'string' ? body.username.trim() : ''
  const password = typeof body?.password === 'string' ? body.password : ''
  if (!username || !password || username.length > 64 || password.length > 200) {
    return json(req, { error: 'Enter your username and password.' }, { status: 400 })
  }

  try {
    const user = await prisma.user.findUnique({ where: { username } })
    // one message for every failure, so the form doesn't reveal which usernames exist
    const ok = !!user && !user.banned && await bcrypt.compare(password, user.passwordHash)
    if (!user || !ok) return json(req, { error: 'Wrong username or password.' }, { status: 401 })

    const role = user.role as string
    return json(req, {
      token: await signMobileToken(user.id),
      user: { username: user.username, isAdmin: role === 'ADMIN' || role === 'SUPERADMIN', superAdmin: role === 'SUPERADMIN' },
    })
  } catch (error) {
    console.error('Mobile login error:', error)
    return json(req, { error: 'Sign-in is unavailable right now. Try again later.' }, { status: 500 })
  }
}
