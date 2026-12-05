import { NextResponse } from 'next/server'
import { encode, decode } from 'next-auth/jwt'
import { auth } from '@/auth'
import { prisma } from '@/lib/prisma'

/*
 * Sign-in for the standalone apps (Boss Hunter Android). The app's page is served from
 * https://appassets.androidplatform.net, so it can't use the site's session cookie: it signs in
 * with /api/mobile/login and sends the returned token as `Authorization: Bearer <token>`.
 * Tokens are Auth.js-encrypted JWTs (AUTH_SECRET + a salt of their own, so a site session cookie
 * can never be replayed as an app token or the reverse). Every request re-checks the user in
 * the DB, so a banned or deleted account stops working at once.
 */

export const APP_ORIGINS = ['https://appassets.androidplatform.net']
const SALT = 'garretperez.mobile.v1'
const TOKEN_DAYS = 180

function secret(): string {
  const s = process.env.AUTH_SECRET || process.env.NEXTAUTH_SECRET
  if (!s) throw new Error('AUTH_SECRET is not set')
  return s
}

export interface RequestUser {
  id: string
  username: string
  isAdmin: boolean      // ADMIN or SUPERADMIN (same meaning as session.user.role === 'ADMIN')
  superAdmin: boolean
}

export async function signMobileToken(userId: string): Promise<string> {
  return encode({ token: { sub: userId, kind: 'mobile' }, secret: secret(), salt: SALT, maxAge: TOKEN_DAYS * 86400 })
}

async function userFromToken(token: string): Promise<RequestUser | null> {
  try {
    const t = await decode({ token, secret: secret(), salt: SALT })
    if (!t || t.kind !== 'mobile' || typeof t.sub !== 'string') return null
    const u = await prisma.user.findUnique({ where: { id: t.sub }, select: { id: true, username: true, role: true, banned: true } })
    if (!u || u.banned) return null
    const role = u.role as string
    return { id: u.id, username: u.username, isAdmin: role === 'ADMIN' || role === 'SUPERADMIN', superAdmin: role === 'SUPERADMIN' }
  } catch {
    return null
  }
}

/** The signed-in user for this request: app bearer token first, else the website session. */
export async function getRequestUser(req: Request): Promise<RequestUser | null> {
  const h = req.headers.get('authorization')
  if (h && h.startsWith('Bearer ')) return userFromToken(h.slice(7).trim())
  const session = await auth()
  if (!session?.user?.id) return null
  return {
    id: session.user.id,
    username: session.user.name ?? '',
    isAdmin: session.user.role === 'ADMIN',
    superAdmin: !!session.user.superAdmin,
  }
}

/** CORS for the app origin only (the website itself is same-origin and needs none). */
export function cors(req: Request): Record<string, string> {
  const origin = req.headers.get('origin')
  if (!origin || !APP_ORIGINS.includes(origin)) return {}
  return {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Methods': 'GET, POST, PUT, OPTIONS',
    'Access-Control-Allow-Headers': 'Authorization, Content-Type',
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin',
  }
}

/** JSON response with the app's CORS headers. */
export function json(req: Request, body: unknown, init?: { status?: number; headers?: Record<string, string> }) {
  return NextResponse.json(body, { status: init?.status, headers: { ...cors(req), ...(init?.headers ?? {}) } })
}

/** Adds the CORS headers to an existing response (e.g. a 429 from limitOr429). */
export function withCors(req: Request, res: NextResponse) {
  for (const [k, v] of Object.entries(cors(req))) res.headers.set(k, v)
  return res
}

export function preflight(req: Request) {
  return new NextResponse(null, { status: 204, headers: cors(req) })
}
