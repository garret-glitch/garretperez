// Client side of "Offline mode" for the Adventure page. The service worker (public/adv-sw.js) keeps
// the page + static assets; this file registers it, hands it the asset list, and keeps a local
// snapshot of the user's quests so the freshest state shows even when the cached HTML is older.

import type { QuestDTO } from '@/lib/adventure-quest'

const FLAG = 'adv-offline-on'
const SNAP = 'adv-offline-snap'
const SW_URL = '/adv-sw.js'

export interface Snapshot { quests: QuestDTO[]; savedAt: number }

export function offlineSupported(): boolean {
  return typeof window !== 'undefined' && 'serviceWorker' in navigator && 'caches' in window
}

export function offlineEnabled(): boolean {
  try { return localStorage.getItem(FLAG) === '1' } catch { return false }
}

export function saveSnapshot(quests: QuestDTO[]) {
  try { localStorage.setItem(SNAP, JSON.stringify({ quests, savedAt: Date.now() })) } catch {}
}

export function loadSnapshot(): Snapshot | null {
  try {
    const raw = localStorage.getItem(SNAP)
    return raw ? (JSON.parse(raw) as Snapshot) : null
  } catch { return null }
}

function ask(sw: ServiceWorker, msg: object, timeoutMs = 25000): Promise<boolean> {
  return new Promise(resolve => {
    const ch = new MessageChannel()
    const t = setTimeout(() => resolve(false), timeoutMs)
    ch.port1.onmessage = e => { clearTimeout(t); resolve(!!e.data?.ok) }
    sw.postMessage(msg, [ch.port2])
  })
}

function staticAssets(): string[] {
  const out = new Set<string>()
  for (const e of performance.getEntriesByType('resource')) {
    try {
      const u = new URL(e.name)
      if (u.origin === location.origin && u.pathname.startsWith('/_next/static/')) out.add(u.pathname)
    } catch {}
  }
  return Array.from(out)
}

/** Turn offline mode on. Resolves true when the page and assets were saved. */
export async function enableOffline(quests: QuestDTO[]): Promise<boolean> {
  if (!offlineSupported()) return false
  try {
    await navigator.serviceWorker.register(SW_URL)
    const reg = await navigator.serviceWorker.ready
    const sw = reg.active
    if (!sw) return false
    const ok = await ask(sw, { type: 'offline-on', assets: staticAssets() })
    if (!ok) return false
    try { localStorage.setItem(FLAG, '1') } catch {}
    saveSnapshot(quests)
    return true
  } catch {
    return false
  }
}

/** Turn offline mode off and delete everything saved on this device. */
export async function disableOffline(): Promise<void> {
  try { localStorage.removeItem(FLAG); localStorage.removeItem(SNAP) } catch {}
  if (!offlineSupported()) return
  try {
    const regs = await navigator.serviceWorker.getRegistrations()
    for (const reg of regs) {
      if (reg.active?.scriptURL.endsWith(SW_URL)) {
        await ask(reg.active, { type: 'offline-off' }, 5000)
        await reg.unregister()
      }
    }
    await caches.delete('adv-offline-v1')
  } catch {}
}
