/* Offline support for the Adventure page (opt-in).
 *
 * Nothing is cached until the signed-in user switches "Offline mode" on in My Quests. Then the page
 * and its static JS/CSS are stored so the page (quests, pack lists, sun times, dice) still opens with
 * no signal. The page is fetched network-first, so online users always get the fresh version, and a
 * slow connection falls back to the saved copy after a few seconds.
 *
 * Only GET requests for /skills/travel (page loads) and /_next/static/ are ever touched.
 */
const CACHE = 'adv-offline-v1'
const FLAG = '/__adv-offline-on'
const PAGE = '/skills/travel'
const SLOW_MS = 4000

self.addEventListener('install', () => self.skipWaiting())
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()))

self.addEventListener('message', (e) => {
  const d = e.data || {}
  const port = e.ports && e.ports[0]
  const reply = (ok) => { if (port) port.postMessage({ ok }) }

  if (d.type === 'offline-on') {
    e.waitUntil((async () => {
      try {
        const c = await caches.open(CACHE)
        await c.put(FLAG, new Response('1'))
        const urls = [PAGE, ...(Array.isArray(d.assets) ? d.assets : [])]
        await Promise.all(urls.map(async (u) => {
          try {
            const r = await fetch(u, { credentials: 'same-origin' })
            if (r.ok) await c.put(u, r)
          } catch (_) { /* skip anything that fails */ }
        }))
        reply(true)
      } catch (_) { reply(false) }
    })())
  } else if (d.type === 'offline-off') {
    e.waitUntil(caches.delete(CACHE).then(() => reply(true), () => reply(false)))
  }
})

async function enabled() {
  const hit = await caches.match(FLAG, { cacheName: CACHE })
  return !!hit
}

self.addEventListener('fetch', (e) => {
  const req = e.request
  if (req.method !== 'GET') return
  const url = new URL(req.url)
  if (url.origin !== self.location.origin) return

  const isPage = req.mode === 'navigate' && url.pathname === PAGE
  const isAsset = url.pathname.startsWith('/_next/static/')
  if (!isPage && !isAsset) return

  e.respondWith((async () => {
    if (!(await enabled())) return fetch(req)
    const cache = await caches.open(CACHE)

    if (isAsset) {
      const hit = await cache.match(url.pathname)
      if (hit) return hit
      const res = await fetch(req)
      if (res.ok) cache.put(url.pathname, res.clone())
      return res
    }

    // Page: network first, saved copy when offline or very slow.
    const saved = () => cache.match(PAGE)
    const net = fetch(req).then((res) => {
      if (res.ok) cache.put(PAGE, res.clone())
      return res
    })
    try {
      return await Promise.race([
        net,
        new Promise((_, rej) => setTimeout(() => rej(new Error('slow')), SLOW_MS)),
      ])
    } catch (_) {
      net.catch(() => {}) // keep the background refresh quiet
      const hit = await saved()
      if (hit) return hit
      return net
    }
  })())
})
