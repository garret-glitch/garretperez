import { getRequestUser, json, preflight } from '@/lib/mobile-auth'

export const dynamic = 'force-dynamic'

export function OPTIONS(req: Request) { return preflight(req) }

// The app checks its saved token on launch: 401 = signed out (token expired, account banned/deleted).
export async function GET(req: Request) {
  const u = await getRequestUser(req)
  if (!u) return json(req, { error: 'Not signed in' }, { status: 401 })
  return json(req, { user: { username: u.username, isAdmin: u.isAdmin, superAdmin: u.superAdmin } })
}
