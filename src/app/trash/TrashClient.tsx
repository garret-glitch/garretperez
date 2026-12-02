'use client'
import { useCallback, useEffect, useState } from 'react'

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
const VAPID = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY || ''
const LS = 'trash-key'

interface Status {
  role: 'kid' | 'parent'; tz: string; pickupDays: number[]; today: number; isTrashDay: boolean
  last: { action: 'out' | 'away'; at: number } | null; doneToday: boolean
  recent: { action: 'out' | 'away'; at: number }[]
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
  const [showSetup, setShowSetup] = useState(false)
  const [fresh, setFresh] = useState<{ parent: string; kid: string } | null>(null)
  const [kidKey, setKidKey] = useState('')
  const [kidName, setKidName] = useState('')
  const [picking, setPicking] = useState(false)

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
    setMsg(r.ok ? (action === 'out' ? 'Trash can is OUT. Nice work!' : 'Trash can is AWAY. Nice work!') : 'Something went wrong — try again')
    await load(key); setBusy(false)
    setTimeout(() => setMsg(''), 5000)
  }

  async function enableAlerts() {
    if (!key || !st) return
    try {
      if (!('serviceWorker' in navigator) || !('PushManager' in window)) { setMsg('On iPhone, first add this page to the Home Screen (Share → Add to Home Screen) and open it from there.'); return }
      if ((await Notification.requestPermission()) !== 'granted') { setMsg('Notifications were blocked.'); return }
      const reg = await navigator.serviceWorker.register('/trash-sw.js')
      await navigator.serviceWorker.ready
      const sub = (await reg.pushManager.getSubscription()) ?? await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToBytes(VAPID) })
      const r = await api('/subscribe', key, { sub: sub.toJSON() })
      setMsg(r.ok ? (st.role === 'kid' ? 'This phone will remind you on trash day.' : 'This phone will alert you when it is done.') : 'Could not save alerts')
    } catch { setMsg('Could not turn on alerts on this device.') }
  }

  async function toggleDay(d: number) {
    if (!key || !st) return
    const days = st.pickupDays.includes(d) ? st.pickupDays.filter(x => x !== d) : [...st.pickupDays, d]
    setSt({ ...st, pickupDays: days })
    await api('/config', key, { pickupDays: days }); load(key)
  }

  async function openSetup() {
    const next = !showSetup; setShowSetup(next)
    if (next && key && st?.role === 'parent' && !kidKey) { const r = await api('/links', key); if (r.ok) setKidKey((await r.json()).kidToken) }
  }
  async function rotate() {
    if (!key || !confirm('Make a new kid link? The old link and any phone automations using it will stop working.')) return
    const r = await api('/rotate', key, {}); if (r.ok) { const d = await r.json(); setKidKey(d.kidToken); setMsg('New kid link ready — share it again.') }
  }
  async function wipe() {
    if (!key || !confirm('Delete this family and ALL its data permanently? This cannot be undone.')) return
    const r = await api('/delete', key, {})
    if (r.ok) { localStorage.removeItem(LS); setKey(null); setSt(null); setFresh(null); setKidKey(''); setMsg('Everything was deleted.') }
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

  if (!key || !st) {
    return (
      <div className="body-text" style={{ maxWidth: 420, margin: '0 auto', padding: '64px 20px', textAlign: 'center', color: 'var(--text-1)' }}>
        <div style={{ fontSize: 56 }}>🗑️</div>
        <h1 style={{ color: 'var(--gold)', fontSize: 16, margin: '14px 0' }}>TRASH CAN</h1>
        <p style={{ color: 'var(--text-2)' }}>Kids tap one button when they put the trash can out or away. You get a notification. Their phone can remind them when they get home on trash day.</p>
        <button className="osrs-btn" disabled={busy} onClick={create} style={{ width: '100%', padding: 16, marginTop: 14 }}>Create my family</button>
        {msg && <p style={{ color: 'var(--gold)', marginTop: 14 }}>{msg}</p>}
        <p style={{ color: 'var(--text-3)', fontSize: 13, marginTop: 24 }}>No account, email, or names. Your family gets two secret links — one for parents, one for kids. Your data is private to those links and can be deleted any time. Already have a link? Just open it.</p>
      </div>
    )
  }

  const parent = st.role === 'parent'
  return (
    <div className="body-text" style={{ maxWidth: 440, margin: '0 auto', padding: '28px 18px 60px', color: 'var(--text-1)' }}>
      <div style={{ textAlign: 'center' }}>
        <div style={{ fontSize: 56 }}>🗑️</div>
        <h1 style={{ color: 'var(--gold)', fontSize: 16, margin: '10px 0 6px' }}>TRASH CAN</h1>
        <p style={{ color: 'var(--text-2)', margin: 0 }}>
          {st.pickupDays.length === 0 ? (parent ? 'Pick your trash day(s) in Setup below.' : 'Waiting for a parent to set the trash day.')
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
          <button onClick={() => setFresh(null)} style={{ background: 'none', border: 'none', color: 'var(--text-3)', marginTop: 10, cursor: 'pointer' }}>I saved them</button>
        </div>
      )}

      {parent && (st.pickupDays.length === 0 || picking) && (
        <div style={{ ...card, marginTop: 18, borderColor: 'var(--gold)' }}>
          <b style={{ color: 'var(--gold)' }}>Which day(s) is trash pickup?</b>
          <p style={{ color: 'var(--text-2)', fontSize: 14, margin: '6px 0 12px' }}>Tap every day your trash gets picked up. You can change this any time in Setup.</p>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            {DAYS.map((d, i) => (
              <button key={d} onClick={() => { setPicking(true); toggleDay(i) }} style={{ padding: '12px 14px', borderRadius: 8, border: '1px solid var(--border)', cursor: 'pointer', fontSize: 15, background: st.pickupDays.includes(i) ? 'var(--gold)' : 'var(--bg-elevated)', color: st.pickupDays.includes(i) ? '#000' : 'var(--text-1)' }}>{d}</button>
            ))}
          </div>
          {st.pickupDays.length > 0 && (
            <button className="osrs-btn" style={{ padding: 10, marginTop: 12, width: '100%' }} onClick={() => setPicking(false)}>Done</button>
          )}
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
      {msg && <p style={{ textAlign: 'center', marginTop: 16, color: 'var(--gold)' }}>{msg}</p>}

      {st.recent.length > 0 && (
        <div style={{ ...card, marginTop: 24 }}>
          <div style={{ color: 'var(--text-3)', fontSize: 12, marginBottom: 8 }}>RECENT</div>
          {st.recent.map((e, i) => <div key={i} style={{ padding: '4px 0', color: 'var(--text-2)' }}>{e.action === 'out' ? '🚛 Out' : '🏠 Away'} · {when(e.at)}</div>)}
        </div>
      )}

      <button onClick={openSetup} style={{ display: 'block', margin: '28px auto 0', background: 'none', border: 'none', color: 'var(--text-3)', cursor: 'pointer' }}>
        {showSetup ? 'Hide setup' : '⚙ Setup'}
      </button>
      {showSetup && (
        <div style={{ ...card, marginTop: 12, display: 'grid', gap: 14 }}>
          {parent && (
            <div>
              <div style={{ marginBottom: 6 }}>Trash day(s)</div>
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                {DAYS.map((d, i) => (
                  <button key={d} onClick={() => toggleDay(i)} style={{ padding: '10px 12px', borderRadius: 8, border: '1px solid var(--border)', cursor: 'pointer', background: st.pickupDays.includes(i) ? 'var(--gold)' : 'var(--bg-elevated)', color: st.pickupDays.includes(i) ? '#000' : 'var(--text-1)' }}>{d}</button>
                ))}
              </div>
              <div style={{ color: 'var(--text-3)', fontSize: 12, marginTop: 6 }}>Timezone: {st.tz}</div>
            </div>
          )}
          <button className="osrs-btn" style={{ padding: 12 }} onClick={enableAlerts}>{parent ? '📲 Alert me on this phone when it’s done' : '🔔 Remind me on this phone'}</button>

          {parent && kidKey && (
            <>
              <div>
                <div style={{ marginBottom: 6 }}>Kid link</div>
                <div style={mono}>{link(kidKey)}</div>
                <button className="osrs-btn" style={{ padding: 10, marginTop: 8, width: '100%' }} onClick={() => share(`Trash can — open this on your phone: ${link(kidKey)}`, 'Kid link')}>Send kid link</button>
              </div>
              <div>
                <div style={{ marginBottom: 6 }}>Arrive-home automation (Android: MacroDroid / Tasker)</div>
                <input className="osrs-input" placeholder="Kid's first name (optional)" value={kidName} maxLength={24} onChange={e => setKidName(e.target.value)} style={{ width: '100%', padding: 10, marginBottom: 8 }} />
                <div style={mono}>
                  POST {origin}/api/trash/arrive<br />Header: Authorization: Bearer {kidKey}<br />Header: Content-Type: application/json<br />Body: {JSON.stringify({ kid: kidName })}
                </div>
                <button className="osrs-btn" style={{ padding: 10, marginTop: 8, width: '100%' }} onClick={() => { navigator.clipboard?.writeText(kidKey); setMsg('Key copied.') }}>Copy kid key</button>
              </div>
              <button onClick={rotate} style={{ padding: 10, borderRadius: 8, border: '1px solid var(--border)', background: 'none', color: 'var(--text-2)', cursor: 'pointer' }}>🔄 Make a new kid link (if it leaked)</button>
              <button onClick={wipe} style={{ padding: 10, borderRadius: 8, border: '1px solid #8a2f2f', background: 'none', color: '#e66', cursor: 'pointer' }}>🗑 Delete my family &amp; all data</button>
            </>
          )}
          <p style={{ color: 'var(--text-3)', fontSize: 13, margin: 0 }}>iPhone: open in Safari → Share → Add to Home Screen → open from the Home Screen → then tap the alert button.</p>
        </div>
      )}
    </div>
  )
}
