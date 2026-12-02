import * as webpush from 'web-push'
import { prisma } from '@/lib/prisma'

// Everything is stored in SiteSetting (no schema change): key `trash-state` holds JSON.
export type Role = 'kid' | 'parent'
export interface TrashSub { endpoint: string; keys: { p256dh: string; auth: string }; role: Role }
export interface TrashEvent { action: 'out' | 'away'; at: number }
export interface TrashState {
  pickupDay: number | null // 0=Sun..6=Sat, Central time
  subs: TrashSub[]
  log: TrashEvent[]
  lastRemind?: number
}

const KEY = 'trash-state'
const TZ = 'America/Chicago'

export async function loadState(): Promise<TrashState> {
  try {
    const row = await (prisma as any).siteSetting.findUnique({ where: { key: KEY } })
    if (row) return { pickupDay: null, subs: [], log: [], ...JSON.parse(row.value) }
  } catch {}
  return { pickupDay: null, subs: [], log: [] }
}

export async function saveState(s: TrashState) {
  const value = JSON.stringify({ ...s, log: s.log.slice(-60) })
  await (prisma as any).siteSetting.upsert({ where: { key: KEY }, update: { value }, create: { key: KEY, value } })
}

export function pinOk(pin: unknown) {
  const want = process.env.TRASH_PIN
  return !!want && String(pin ?? '') === want
}

export function centralNow(d = new Date()) {
  const p = new Intl.DateTimeFormat('en-US', { timeZone: TZ, weekday: 'short', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(d)
  const get = (t: string) => p.find(x => x.type === t)!.value
  const dow = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(get('weekday'))
  return { dow, ymd: `${get('year')}-${get('month')}-${get('day')}` }
}

export function ymdOf(ms: number) { return centralNow(new Date(ms)).ymd }

let configured = false
export async function pushTo(subs: TrashSub[], payload: { title: string; body: string }, role?: Role) {
  const pub = process.env.VAPID_PUBLIC_KEY, priv = process.env.VAPID_PRIVATE_KEY
  if (!pub || !priv) return { sent: 0, dead: [] as string[] }
  if (!configured) { webpush.setVapidDetails('mailto:noreply@garretperez.com', pub, priv); configured = true }
  const dead: string[] = []
  let sent = 0
  await Promise.all(subs.filter(s => !role || s.role === role).map(async s => {
    try { await webpush.sendNotification(s as any, JSON.stringify(payload)); sent++ }
    catch (e: any) { if (e?.statusCode === 404 || e?.statusCode === 410) dead.push(s.endpoint) }
  }))
  return { sent, dead }
}
