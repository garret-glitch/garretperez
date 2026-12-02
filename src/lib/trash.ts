import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'crypto'
import * as webpush from 'web-push'
import { NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { clientIp, limitOr429 } from '@/lib/rate-limit'

export type Role = 'kid' | 'parent'
export interface TrashSub { endpoint: string; keys: { p256dh: string; auth: string }; role: Role }
export interface TrashEvent { action: 'out' | 'away'; at: number }
export interface Household {
  id: string; parentHash: string; kidHash: string; kidTokenEnc: string; subsEnc: string
  pickupDays: number[]; tz: string; log: unknown; lastRemind: Date | null
}

const db = () => (prisma as any).trashHousehold
export const MAX_SUBS = 12

// ---------- secrets ----------
// Tokens are 128-bit random (k_/p_ + 22 base64url chars). Only their SHA-256 is stored.
export const newToken = (role: Role) => (role === 'kid' ? 'k_' : 'p_') + randomBytes(16).toString('base64url')
export const hashToken = (t: string) => createHash('sha256').update(t).digest('hex')

function encKey() {
  const k = process.env.TRASH_ENC_KEY
  if (!k || !/^[0-9a-f]{64}$/i.test(k)) throw new Error('TRASH_ENC_KEY missing') // fail closed
  return Buffer.from(k, 'hex')
}
export function encrypt(plain: string) {
  const iv = randomBytes(12)
  const c = createCipheriv('aes-256-gcm', encKey(), iv)
  const body = Buffer.concat([c.update(plain, 'utf8'), c.final()])
  return [iv, c.getAuthTag(), body].map(b => b.toString('base64url')).join('.')
}
export function decrypt(blob: string) {
  const [iv, tag, body] = blob.split('.').map(p => Buffer.from(p, 'base64url'))
  const d = createDecipheriv('aes-256-gcm', encKey(), iv)
  d.setAuthTag(tag)
  return Buffer.concat([d.update(body), d.final()]).toString('utf8')
}

// ---------- auth ----------
export const noStore = { 'Cache-Control': 'no-store' }
export const json = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: noStore })

/** Resolve the Bearer token to a household + role. Returns a Response on failure. */
export async function authenticate(req: Request): Promise<{ h: Household; role: Role } | NextResponse> {
  const ip = clientIp(req)
  const fail = () => limitOr429('trash-bad', ip, 20, 600) ?? json({ error: 'unauthorized' }, 401)
  try {
    const m = /^Bearer ([kp]_[A-Za-z0-9_-]{22})$/.exec(req.headers.get('authorization') ?? '')
    if (!m) return fail()
    const hash = hashToken(m[1])
    const h = await db().findFirst({ where: { OR: [{ parentHash: hash }, { kidHash: hash }] } })
    if (!h) return fail()
    return { h, role: h.parentHash === hash ? 'parent' : 'kid' }
  } catch {
    return json({ error: 'unavailable' }, 503)
  }
}
export const isResponse = (x: unknown): x is NextResponse => x instanceof NextResponse

// ---------- data ----------
export function readSubs(h: Household): TrashSub[] {
  if (!h.subsEnc) return []
  try { return JSON.parse(decrypt(h.subsEnc)) } catch { return [] }
}
export const readLog = (h: Household): TrashEvent[] => (Array.isArray(h.log) ? (h.log as TrashEvent[]) : [])

export async function patchHousehold(id: string, data: Record<string, unknown>) {
  await db().update({ where: { id }, data: { ...data, lastActiveAt: new Date() } })
}

// ---------- time (per-household timezone) ----------
export function validTz(tz: unknown): tz is string {
  if (typeof tz !== 'string' || tz.length > 64) return false
  try { new Intl.DateTimeFormat('en-US', { timeZone: tz }); return true } catch { return false }
}
export function localNow(tz: string, d = new Date()) {
  const p = new Intl.DateTimeFormat('en-US', { timeZone: tz, weekday: 'short', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(d)
  const get = (t: string) => p.find(x => x.type === t)!.value
  return { dow: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(get('weekday')), ymd: `${get('year')}-${get('month')}-${get('day')}` }
}

// ---------- push ----------
let configured = false
export async function pushTo(subs: TrashSub[], payload: { title: string; body: string }, role: Role) {
  const pub = process.env.VAPID_PUBLIC_KEY, priv = process.env.VAPID_PRIVATE_KEY
  if (!pub || !priv) return { sent: 0, dead: [] as string[] }
  if (!configured) { webpush.setVapidDetails('mailto:noreply@garretperez.com', pub, priv); configured = true }
  const dead: string[] = []
  let sent = 0
  await Promise.all(subs.filter(s => s.role === role).map(async s => {
    try { await webpush.sendNotification(s as any, JSON.stringify(payload), { TTL: 3600 }); sent++ }
    catch (e: any) { if (e?.statusCode === 404 || e?.statusCode === 410) dead.push(s.endpoint) }
  }))
  return { sent, dead }
}

/** Only genuine push-service endpoints are accepted (stops the server being aimed at arbitrary URLs — SSRF). */
export function validSub(sub: any): sub is { endpoint: string; keys: { p256dh: string; auth: string } } {
  if (!sub || typeof sub.endpoint !== 'string' || sub.endpoint.length > 600) return false
  let u: URL
  try { u = new URL(sub.endpoint) } catch { return false }
  const okHost = /(^|\.)(googleapis\.com|push\.apple\.com|mozilla\.com|windows\.com|notify\.windows\.com)$/i.test(u.hostname)
  const k = sub.keys
  return u.protocol === 'https:' && okHost && !!k && typeof k.p256dh === 'string' && typeof k.auth === 'string' && k.p256dh.length < 200 && k.auth.length < 100
}
