'use client'
import { useCallback, useEffect, useState } from 'react'

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
const VAPID = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY || ''
const LS = 'trash-key'

interface Status {
  role: 'kid' | 'parent'; tz: string; pickupDays: number[]; today: number; isTrashDay: boolean
  last: { action: 'out' | 'away'; at: number } | null; doneToday: boolean
  recent: { action: 'out' | 'away'; at: number }[]
  devices?: { parent: number; kid: number }
}

function b64ToBytes(s: string) {
  const pad = '='.repeat((4 - (s.length % 4)) % 4)
  const raw = atob((s + pad).replace(/-/g, '+').replace(/_/g, '/'))
  return Uint8Array.from(Array.from(raw).map(c => c.charCodeAt(0)))
}

export default function TrashClient() {
  const [key, setKey] = useState<string | null>(null)
  const [ready, setReady] = useState(false)
  const [st, setSt] = useState<Status | null>(null)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState('')
  const [fresh, setFresh] = useState<{ parent: string; kid: string } | null>(null)
  const [kidKey, setKidKey] = useState('')
  const [kidName, setKidName] = useState('')
  const [setupOpen, setSetupOpen] = useState<boolean | null>(null) // null = auto (open while setup is unfinished)
  const [alertsOn, setAlertsOn] = useState(false)
  const [needsInstall, setNeedsInstall] = useState(false)
  const [inApp, setInApp] = useState(false) // running inside the Trash Can Reminder Android app's WebView

  // Messages show as a toast that is always on screen, then fade away.
  useEffect(() => { if (!msg) return; const t = setTimeout(() => setMsg(''), 7000); return () => clearTimeout(t) }, [msg])

  // Is this phone already registered for alerts? Does it still need to be installed first (iPhone)?
  useEffect(() => {
    const ua = navigator.userAgent
    const ios = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1)
    const standalone = (navigator as any).standalone === true || window.matchMedia('(display-mode: standalone)').matches
    setNeedsInstall(ios && !standalone)
    setInApp(ua.includes('TrashCanApp'))
    if (!('serviceWorker' in navigator) || !('PushManager' in window)) return
    navigator.serviceWorker.getRegistration('/trash').then(r => r?.pushManager.getSubscription()).then(sub => setAlertsOn(!!sub && Notification.permission === 'granted')).catch(() => {})
  }, [])

  const origin = typeof window !== 'undefined' ? window.location.origin : ''
  const link = (k: string) => `${origin}/trash#key=${k}`
  const api = useCallback((path: string, key: string, body?: unknown) =>
    fetch(`/api/trash${path}`, { method: body === undefined ? 'GET' : 'POST', cache: 'no-store', referrerPolicy: 'no-referrer',
      headers: { Authorization: `Bearer ${key}`, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
      body: body === undefined ? undefined : JSON.stringify(body) }), [])

  const load = useCallback(async (k: string) => {
    const r = await api('', k)
    if (r.status === 401) { localStorage.removeItem(LS); setKey(null); setSt(null); setMsg('That link is no longer valid.'); return }
    if (!r.ok) { setMsg('Could not reach the server — try again.'); return }
    setSt(await r.json()); setKey(k)
  }, [api])

  useEffect(() => {
    // Keys arrive in the URL *fragment* (never sent to servers), are saved locally, then wiped from the address bar.
    const m = /[#&]key=([kp]_[A-Za-z0-9_-]{22})/.exec(window.location.hash)
    if (m) { localStorage.setItem(LS, m[1]); history.replaceState(null, '', window.location.pathname) }
    const k = localStorage.getItem(LS)
    if (k) load(k).finally(() => setReady(true)); else setReady(true)
  }, [load])

  async function create() {
    setBusy(true)
    const r = await fetch('/api/trash/create', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ tz: Intl.DateTimeFormat().resolvedOptions().timeZone }) })
    setBusy(false)
    if (!r.ok) { setMsg(r.status === 429 ? 'Too many tries — wait a bit.' : 'Could not create — try again.'); return }
    const d = await r.json()
    localStorage.setItem(LS, d.parentToken)
    setFresh({ parent: d.parentToken, kid: d.kidToken })
    await load(d.parentToken)
  }

  async function tap(action: 'out' | 'away') {
    if (!key || busy) return
    setBusy(true)
    const r = await api('', key, { action })
    setMsg(r.ok ? (action === 'out' ? '✅ Trash can is OUT. Nice work!' : '✅ Trash can is AWAY. Nice work!') : 'Something went wrong — try again')
    await load(key); setBusy(false)
  }

  async function enableAlerts() {
    if (!key || !st) return
    try {
      if (needsInstall) { setMsg('iPhone: first tap Share → Add to Home Screen, then open the app from your Home Screen and try again.'); return }
      if (!('serviceWorker' in navigator) || !('PushManager' in window) || typeof Notification === 'undefined') { setMsg('This browser can’t do alerts. On Android use Chrome; on iPhone add the page to your Home Screen first.'); return }
      if (!VAPID) { setMsg('Alerts are not set up on the server yet.'); return }
      const perm = await Notification.requestPermission()
      if (perm !== 'granted') { setMsg('Notifications are blocked. Turn them on for this site/app in your phone Settings, then try again.'); return }
      // Own scope so this never collides with the Adventure page's offline worker (one worker per scope).
      const reg = await navigator.serviceWorker.register('/trash-sw.js', { scope: '/trash' })
      if (!reg.active) {
        const w = reg.installing || reg.waiting
        await new Promise<void>((res, rej) => {
          if (!w) return rej(new Error('no worker'))
          const t = setTimeout(() => rej(new Error('worker timeout')), 10000)
          w.addEventListener('statechange', () => { if (w.state === 'activated') { clearTimeout(t); res() } })
        })
      }
      const sub = (await reg.pushManager.getSubscription()) ?? await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToBytes(VAPID) })
      const r = await api('/subscribe', key, { sub: sub.toJSON() })
      if (!r.ok) { setMsg('Could not save alerts — try again.'); return }
      setAlertsOn(true)
      setMsg(st.role === 'kid' ? '🔔 Done! This phone will remind you on trash day.' : '🔔 Done! This phone will alert you when it is done.')
    } catch (e) { setMsg('Could not turn on alerts: ' + (e instanceof Error ? e.message : 'unknown error')) }
  }

  async function toggleDay(d: number) {
    if (!key || !st) return
    const days = st.pickupDays.includes(d) ? st.pickupDays.filter(x => x !== d) : [...st.pickupDays, d]
    setSt({ ...st, pickupDays: days })
    await api('/config', key, { pickupDays: days }); load(key)
  }

  useEffect(() => {
    if (key && st?.role === 'parent' && !kidKey) api('/links', key).then(async r => { if (r.ok) setKidKey((await r.json()).kidToken) }).catch(() => {})
  }, [key, st?.role, kidKey, api])
  async function copy(text: string, label: string) {
    try { await navigator.clipboard.writeText(text); setMsg(label + ' copied') } catch { setMsg('Could not copy — press and hold the text to copy it.') }
  }

  async function rotate() {
    if (!key || !confirm('Make a new kid link? The old link and any phone automations using it will stop working.')) return
    const r = await api('/rotate', key, {}); if (r.ok) { const d = await r.json(); setKidKey(d.kidToken); setMsg('New kid link ready — share it again.') }
  }
  async function wipe() {
    if (!key || !confirm('Delete this family and ALL its data permanently? This cannot be undone.')) return
    const r = await api('/delete', key, {})
    if (r.ok) { localStorage.removeItem(LS); setKey(null); setSt(null); setFresh(null); setKidKey(''); setSetupOpen(null); setMsg('Everything was deleted.') }
  }
  async function share(text: string, label: string) {
    try { if (navigator.share) { await navigator.share({ text }); return } } catch { return }
    await navigator.clipboard?.writeText(text); setMsg(`${label} copied.`)
  }

  const card: React.CSSProperties = { background: 'var(--bg-card)', border: '1px solid var(--border)', borderRadius: 12, padding: 16 }
  const bigBtn = (bg: string): React.CSSProperties => ({ width: '100%', minHeight: 110, borderRadius: 16, border: 'none', background: bg, color: '#fff', fontSize: 22, fontWeight: 800, cursor: 'pointer', fontFamily: 'Inter, sans-serif', opacity: busy ? 0.6 : 1 })
  const when = (ms: number) => new Date(ms).toLocaleString('en-US', { timeZone: st?.tz, weekday: 'short', hour: 'numeric', minute: '2-digit' })
  const mono: React.CSSProperties = { wordBreak: 'break-all', fontSize: 12, color: 'var(--text-2)', background: 'var(--bg-elevated)', padding: 8, borderRadius: 8 }

  if (!ready) return null

  const toast = msg ? (
    <div role="status" onClick={() => setMsg('')} style={{ position: 'fixed', left: 14, right: 14, bottom: 'max(14px, env(safe-area-inset-bottom))', maxWidth: 412, margin: '0 auto', zIndex: 10000, background: 'var(--bg-card)', color: 'var(--text-1)', border: '2px solid var(--gold)', borderRadius: 12, padding: '14px 16px', fontWeight: 600, textAlign: 'center', boxShadow: '0 6px 24px rgba(0,0,0,.35)' }}>{msg}</div>
  ) : null

  if (!key || !st) {
    return (
      <div className="body-text" style={{ maxWidth: 420, margin: '0 auto', padding: '64px 20px', textAlign: 'center', color: 'var(--text-1)' }}>
        <div style={{ fontSize: 56 }}>🗑️</div>
        <h1 style={{ color: 'var(--gold)', fontFamily: "'Press Start 2P', monospace", fontSize: 14, lineHeight: 1.5, margin: '14px 0' }}>TRASH CAN</h1>
        <p style={{ color: 'var(--text-2)' }}>Kids tap one button when they put the trash can out or away. You get a notification. Their phone can remind them when they get home on trash day.</p>
        <button className="osrs-btn" disabled={busy} onClick={create} style={{ width: '100%', padding: 16, marginTop: 14 }}>Create my family</button>
        {toast}
        <p style={{ color: 'var(--text-2)', fontSize: 13, marginTop: 24 }}>No account, email, or names. Your family gets two secret links — one for parents, one for kids. Your data is private to those links and can be deleted any time. Already have a link? Just open it.</p>
      </div>
    )
  }

  const parent = st.role === 'parent'
  const daysSet = st.pickupDays.length > 0
  const alertsDone = alertsOn || (st.devices?.parent ?? 0) > 0
  const kidsDone = (st.devices?.kid ?? 0) > 0
  const incomplete = parent ? !daysSet || (!alertsDone && !inApp) : (!alertsOn && !inApp)
  const open = setupOpen ?? incomplete
  const step = (n: number, title: string, done: boolean | null, children: React.ReactNode) => (
    <div style={{ ...card, background: 'var(--bg-elevated)' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 10 }}>
        <span style={{ width: 28, height: 28, borderRadius: 14, flex: 'none', display: 'grid', placeItems: 'center', fontWeight: 800, background: done ? '#2f8f4e' : 'var(--gold)', color: done ? '#fff' : 'var(--bg-card)' }}>{done ? '✓' : n}</span>
        <b>{title}</b>
      </div>
      {children}
    </div>
  )
  const small: React.CSSProperties = { color: 'var(--text-2)', fontSize: 14, margin: '0 0 10px' }
  const arriveUrl = origin + '/api/trash/arrive'
  const arriveBody = JSON.stringify({ kid: kidName })

  return (
    <div className="body-text" style={{ maxWidth: 440, margin: '0 auto', padding: '28px 18px 60px', color: 'var(--text-1)' }}>
      <div style={{ textAlign: 'center' }}>
        <div style={{ fontSize: 56 }}>🗑️</div>
        <h1 style={{ color: 'var(--gold)', fontFamily: "'Press Start 2P', monospace", fontSize: 14, lineHeight: 1.5, margin: '10px 0 8px' }}>TRASH CAN</h1>
        <p style={{ color: 'var(--text-2)', margin: 0 }}>
          {!daysSet ? (parent ? 'Finish setup below to get started.' : 'Waiting for a parent to set the trash day.')
            : st.isTrashDay ? 'Today is trash day!' : `Trash day: ${st.pickupDays.map(d => DAYS[d]).join(', ')}`}
        </p>
      </div>

      {fresh && (
        <div style={{ ...card, marginTop: 18, borderColor: 'var(--gold)' }}>
          <b style={{ color: 'var(--gold)' }}>Save these links now</b>
          <p style={{ color: 'var(--text-2)', fontSize: 14 }}>The parent link is the only way back in if you lose this phone. It can&apos;t be recovered.</p>
          <div style={mono}>{link(fresh.parent)}</div>
          <button className="osrs-btn" style={{ padding: 10, margin: '8px 0 14px', width: '100%' }} onClick={() => share(`Trash can — PARENT link (keep private): ${link(fresh.parent)}`, 'Parent link')}>Save / send parent link</button>
          <div style={mono}>{link(fresh.kid)}</div>
          <button className="osrs-btn" style={{ padding: 10, marginTop: 8, width: '100%' }} onClick={() => share(`Trash can — open this on your phone: ${link(fresh.kid)}`, 'Kid link')}>Send kid link</button>
          <button onClick={() => setFresh(null)} style={{ width: '100%', marginTop: 12, padding: 12, borderRadius: 8, border: '1px solid var(--gold)', background: 'none', color: 'var(--text-1)', fontWeight: 600, cursor: 'pointer' }}>✓ I saved them</button>
        </div>
      )}

      {st.isTrashDay && !st.doneToday && (
        <div style={{ ...card, marginTop: 18, borderColor: 'var(--gold)', textAlign: 'center', fontWeight: 600 }}>
          🗑️ It&apos;s trash day! Put the can OUT or AWAY, then tap the matching button.
        </div>
      )}
      {st.doneToday && st.last && (
        <div style={{ ...card, marginTop: 18, borderColor: '#2f8f4e', textAlign: 'center' }}>
          ✅ Done today — can is <b>{st.last.action === 'out' ? 'OUT' : 'AWAY'}</b> ({when(st.last.at)})
        </div>
      )}

      <div style={{ display: 'grid', gap: 14, marginTop: 20 }}>
        <button disabled={busy} onClick={() => tap('out')} style={bigBtn('#b8741a')}>🚛 Put it OUT</button>
        <button disabled={busy} onClick={() => tap('away')} style={bigBtn('#2f6fb8')}>🏠 Put it AWAY</button>
      </div>
      {toast}

      {st.recent.length > 0 && (
        <div style={{ ...card, marginTop: 24 }}>
          <div style={{ color: 'var(--text-2)', fontSize: 12, marginBottom: 8 }}>RECENT</div>
          {st.recent.map((e, i) => <div key={i} style={{ padding: '4px 0', color: 'var(--text-2)' }}>{e.action === 'out' ? '🚛 Out' : '🏠 Away'} · {when(e.at)}</div>)}
        </div>
      )}

      <button onClick={() => setSetupOpen(!open)} style={{ display: 'block', width: '100%', margin: '28px 0 0', padding: 14, borderRadius: 12, border: '1px solid var(--gold)', background: incomplete ? 'var(--gold)' : 'none', color: incomplete ? 'var(--bg-card)' : 'var(--text-1)', fontSize: 16, fontWeight: 700, cursor: 'pointer' }}>
        {open ? 'Hide setup' : incomplete ? '⚙ Finish setup' : '⚙ Setup & settings'}
      </button>

      {open && (
        <div style={{ display: 'grid', gap: 12, marginTop: 12 }}>
          {parent && step(1, 'Trash day(s)', daysSet, (
            <>
              <p style={small}>Tap every day your trash gets picked up.</p>
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                {DAYS.map((d, i) => (
                  <button key={d} onClick={() => toggleDay(i)} style={{ padding: '12px 14px', borderRadius: 8, border: '1px solid var(--border)', cursor: 'pointer', fontSize: 15, background: st.pickupDays.includes(i) ? 'var(--gold)' : 'var(--bg-card)', color: st.pickupDays.includes(i) ? 'var(--bg-card)' : 'var(--text-1)', fontWeight: st.pickupDays.includes(i) ? 700 : 400 }}>{d}</button>
                ))}
              </div>
              <div style={{ color: 'var(--text-2)', fontSize: 12, marginTop: 8 }}>Timezone: {st.tz}</div>
            </>
          ))}

          {step(parent ? 2 : 1, parent ? 'Get an alert when it\u2019s done' : 'Get reminders on this phone', alertsDone, (
            <>
              <p style={small}>{parent ? 'This phone gets a notification whenever a kid taps OUT or AWAY.' : 'This phone gets a reminder on trash day.'}</p>
              {inApp && (
                <p style={{ ...small, color: 'var(--text-1)', fontWeight: 600 }}>
                  {parent ? 'Alerts for parents work from your phone’s browser (Chrome or Safari) — open garretperez.com/trash there.' : 'In this app, reminders come from the app itself: tap “📍 Home fence” at the top to set your home.'}
                </p>
              )}
              {needsInstall && (
                <p style={{ ...small, color: 'var(--text-1)', fontWeight: 600 }}>iPhone: first tap Share → Add to Home Screen, then open the app from your Home Screen and come back here. Alerts can&apos;t work from a normal Safari tab.</p>
              )}
              {!inApp && (
              <button className="osrs-btn" style={{ padding: 12, width: '100%' }} onClick={enableAlerts}>
                {alertsOn ? '✅ Alerts are ON for this phone' : '🔔 Turn on alerts on this phone'}
              </button>
              )}
              {parent && <p style={{ ...small, marginTop: 8, marginBottom: 0 }}>{st.devices?.parent ?? 0} of your phone(s) set up.</p>}
            </>
          ))}

          {parent && step(3, 'Connect the kids\u2019 phones', kidsDone, (
            <>
              <p style={small}>Send each kid this link. They open it on their own phone and tap <b>Turn on alerts</b>.</p>
              {kidKey ? (
                <>
                  <div style={mono}>{link(kidKey)}</div>
                  <button className="osrs-btn" style={{ padding: 10, marginTop: 8, width: '100%' }} onClick={() => share(`Trash can — open this on your phone: ${link(kidKey)}`, 'Kid link')}>Send kid link</button>
                </>
              ) : <p style={small}>Loading…</p>}
              <p style={{ ...small, marginTop: 8, marginBottom: 0 }}>{st.devices?.kid ?? 0} kid phone(s) connected.</p>
            </>
          ))}

          {parent && kidKey && step(4, 'Optional: remind them when they get home', null, (
            <>
              <p style={small}>This part isn&apos;t in the app — a website can&apos;t track a phone&apos;s location in the background. Instead, a free Android app called <b>MacroDroid</b> on each kid&apos;s phone does the &quot;fence&quot;: when the phone reaches your house, it pings this app, and this app sends the reminder (only on trash day, only if the can hasn&apos;t been done yet).</p>
              <details>
                <summary style={{ cursor: 'pointer', fontWeight: 600 }}>Show me how (about 5 minutes per phone)</summary>
                <ol style={{ ...small, listStyle: 'decimal outside', paddingLeft: 22, marginTop: 10, lineHeight: 1.6 }}>
                  <li>On the <b>kid&apos;s Android phone</b>, install <b>MacroDroid</b> from the Play Store.</li>
                  <li>Tap <b>Add Macro</b>. Under Triggers choose <b>Location → Enter area</b> and set the fence: pick your house on the map and a radius of about 200–300 m. (Easier alternative: <b>Connectivity → Wi-Fi State → Connected</b> to your home Wi-Fi.)</li>
                  <li>Under Actions choose <b>Connectivity → HTTP Request</b>. Set the type to <b>POST</b>, then paste the values below.</li>
                  <li>Save the macro. In Android settings give MacroDroid location <b>Allow all the time</b> and battery <b>Unrestricted</b>.</li>
                </ol>
                <input className="osrs-input" placeholder="Kid's first name (optional)" value={kidName} maxLength={24} onChange={e => setKidName(e.target.value)} style={{ width: '100%', padding: 10, marginBottom: 8 }} />
                {([['URL', arriveUrl, 'URL'], ['Header: Authorization', 'Bearer ' + kidKey, 'Authorization header'], ['Header: Content-Type', 'application/json', 'Content-Type'], ['Body', arriveBody, 'Body']] as const).map(([label, val, short]) => (
                  <div key={label} style={{ marginBottom: 8 }}>
                    <div style={{ fontSize: 12, color: 'var(--text-2)', marginBottom: 3 }}>{label}</div>
                    <div style={mono}>{val}</div>
                    <button onClick={() => copy(val, short)} style={{ marginTop: 4, padding: '8px 12px', borderRadius: 8, border: '1px solid var(--gold)', background: 'none', color: 'var(--text-1)', fontWeight: 600, cursor: 'pointer' }}>Copy</button>
                  </div>
                ))}
              </details>
            </>
          ))}

          {parent && (
            <div style={{ display: 'grid', gap: 10, marginTop: 4 }}>
              <button onClick={rotate} style={{ padding: 12, borderRadius: 8, border: '1px solid var(--gold)', background: 'none', color: 'var(--text-1)', fontWeight: 600, cursor: 'pointer' }}>🔄 Make a new kid link (if it leaked)</button>
              <button onClick={wipe} style={{ padding: 12, borderRadius: 8, border: 'none', background: '#8a2f2f', color: '#fff', fontWeight: 600, cursor: 'pointer' }}>🗑 Delete my family &amp; all data</button>
            </div>
          )}
        </div>
      )}
    </div>
  )
}
