import { NextResponse } from 'next/server'

// Sliding-window rate limiter held in memory.
// On serverless each warm instance keeps its own counters, so this is a
// best-effort brake against spam and scripted abuse — not a hard global cap.
const buckets = new Map<string, number[]>()
let lastSweep = Date.now()

function sweep(now: number) {
  if (now - lastSweep < 60_000) return
  lastSweep = now
  buckets.forEach((hits, key) => {
    if (!hits.length || now - hits[hits.length - 1] > 3_600_000) buckets.delete(key)
  })
}

export function rateLimit(key: string, max: number, windowMs: number) {
  const now = Date.now()
  sweep(now)
  const hits = (buckets.get(key) ?? []).filter(t => now - t < windowMs)
  if (hits.length >= max) {
    buckets.set(key, hits)
    return { ok: false as const, retryAfter: Math.max(1, Math.ceil((windowMs - (now - hits[0])) / 1000)) }
  }
  hits.push(now)
  buckets.set(key, hits)
  return { ok: true as const, retryAfter: 0 }
}

export function clientIp(req: Request): string {
  const fwd = req.headers.get('x-forwarded-for')
  if (fwd) return fwd.split(',')[0].trim()
  return req.headers.get('x-real-ip') ?? 'unknown'
}

/** Returns a 429 response when the caller is over the limit, otherwise null. */
export function limitOr429(scope: string, id: string, max: number, windowSec: number): NextResponse | null {
  const r = rateLimit(`${scope}:${id}`, max, windowSec * 1000)
  if (r.ok) return null
  return NextResponse.json(
    { error: 'Too many requests — slow down and try again shortly.' },
    { status: 429, headers: { 'Retry-After': String(r.retryAfter) } },
  )
}
