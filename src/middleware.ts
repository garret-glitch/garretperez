import { NextResponse } from 'next/server'
import type { NextRequest } from 'next/server'
import { clientIp, limitOr429 } from '@/lib/rate-limit'

// Blanket abuse protection for the API. Reads are untouched; every write (POST/PUT/PATCH/DELETE)
// is throttled per client IP, content-creating routes and login are throttled harder.
const CONTENT_ROUTES = /^\/api\/(posts|replies|recipes|upvote|wine-comment|wine-rating|project-comments|cool-items|business-cards|youtube-channels|travel-pins)(\/|$)/

export function middleware(req: NextRequest) {
  const { pathname } = req.nextUrl
  const method = req.method
  if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') return NextResponse.next()

  const ip = clientIp(req)

  // Brute-force guard on login/session endpoints
  if (pathname.startsWith('/api/auth')) {
    return limitOr429('auth', ip, 15, 300) ?? NextResponse.next() // 15 / 5 min
  }
  if (CONTENT_ROUTES.test(pathname)) {
    const hit = limitOr429('content', ip, 20, 60) // 20 / min
    if (hit) return hit
  }
  return limitOr429('api-write', ip, 120, 60) ?? NextResponse.next() // 120 / min overall
}

export const config = { matcher: ['/api/:path*'] }
