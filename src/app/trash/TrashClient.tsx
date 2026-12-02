'use client'
import { useCallback, useEffect, useState } from 'react'

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
const VAPID = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY || ''

interface Status {
  pickupDay: number | null; isTrashDay: boolean; today: number
  last: { action: 'out' | 'away'; at: number } | null; doneToday: boolean
  recent: { action: 'out' | 'away'; at: number }[]
}

function b64ToBytes(s: string) {
  const pad = '='.repeat((4 - (s.length % 4)) % 4)
  const raw = atob((s + pad).replace(/-/g, '+').replace(/_/g, '/'))
  return Uint8Array.from(Array.from(raw).map(c => c.charCodeAt(0)))
}

export default function TrashClient() {
  const [pin, setPin] = useState<string | null>(null)
  const [pinInput, setPinInput] = useState('')
  const [pinErr, setPinErr] = useState(false)
  const [st, setSt] = useState<Status | null>(null)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState('')
  const [showSetup, setShowSetup] = useState(false)

  const load = useCallback(async (p: string) => {
    const r = await fetch(`/api/trash?pin=${encodeURIComponent(p)}`, { cache: 'no-store' })
    if (r.status === 401) { localStorage.removeItem('trash-pin'); setPin(null); setPinErr(true); return }
    setSt(await r.json()); setPin(p); localStorage.setItem('trash-pin', p)
  }, [])

  useEffect(() => { load(localStorage.getItem('trash-pin') ?? '') }, [load])

  async function tap(action: 'out' | 'away') {
    if (pin === null || busy) return
    setBusy(true)
    const r = await fetch('/api/trash', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pin, action }) })
    setMsg(r.ok ? (action === 'out' ? 'Trash can is OUT. Nice work!' : 'Trash can is AWAY. Nice work!') : 'Something went wrong — try again')
    await load(pin); setBusy(false)
    setTimeout(() => setMsg(''), 5000)
  }

  async function enableAlerts(role: 'kid' | 'parent') {
    try {
      if (!('serviceWorker' in navigator) || !('PushManager' in window)) { setMsg('Alerts need this page added to the Home Screen first (Share → Add to Home Screen).'); return }
      const perm = await Notification.requestPermission()
      if (perm !== 'granted') { setMsg('Notifications were blocked.'); return }
      const reg = await navigator.serviceWorker.register('/trash-sw.js')
      await navigator.serviceWorker.ready
      let sub = await reg.pushManager.getSubscription()
      if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToBytes(VAPID) })
      const r = await fetch('/api/trash/subscribe', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pin, sub: sub.toJSON(), role }) })
      setMsg(r.ok ? (role === 'kid' ? 'This device will remind the kids on trash day.' : 'This device will alert you when it is done.') : 'Could not save alerts')
    } catch { setMsg('Could not turn on alerts on this device.') }
  }

  async function setDay(d: number) {
    await fetch('/api/trash/config', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pin, pickupDay: d }) })
    if (pin !== null) load(pin)
  }

  const card: React.CSSProperties = { background: 'var(--bg-card)', border: '1px solid var(--border)', borderRadius: 12, padding: 16 }
  const bigBtn = (bg: string): React.CSSProperties => ({ width: '100%', minHeight: 110, borderRadius: 16, border: 'none', background: bg, color: '#fff', fontSize: 22, fontWeight: 800, cursor: 'pointer', fontFamily: 'Inter, sans-serif', opacity: busy ? 0.6 : 1 })
  const when = (ms: number) => new Date(ms).toLocaleString('en-US', { timeZone: 'America/Chicago', weekday: 'short', hour: 'numeric', minute: '2-digit' })

  if (pin === null) {
    return (
      <div style={{ maxWidth: 360, margin: '0 auto', padding: '80px 20px', textAlign: 'center' }}>
        <div style={{ fontSize: 56 }}>🗑️</div>
        <h1 style={{ color: 'var(--gold)', fontSize: 14, margin: '16px 0 20px' }}>FAMILY PIN</h1>
        <form onSubmit={e => { e.preventDefault(); setPinErr(false); load(pinInput) }}>
          <input className="osrs-input" inputMode="numeric" autoComplete="off" type="password" value={pinInput} onChange={e => setPinInput(e.target.value)} style={{ width: '100%', fontSize: 24, textAlign: 'center', padding: 12 }} aria-label="Family PIN" />
          {pinErr && <p className="body-text" style={{ color: '#e66', marginTop: 10 }}>Wrong PIN</p>}
          <button className="osrs-btn" style={{ marginTop: 16, width: '100%', padding: 14 }}>Enter</button>
        </form>
      </div>
    )
  }

  return (
    <div className="body-text" style={{ maxWidth: 440, margin: '0 auto', padding: '28px 18px 60px', color: 'var(--text-1)' }}>
      <div style={{ textAlign: 'center' }}>
        <div style={{ fontSize: 56 }}>🗑️</div>
        <h1 style={{ color: 'var(--gold)', fontSize: 16, margin: '10px 0 6px' }}>TRASH CAN</h1>
        <p style={{ color: 'var(--text-2)', margin: 0 }}>
          {!st ? 'Loading…' : st.pickupDay === null ? 'Set the pickup day below to get started.' : st.isTrashDay ? `Today is trash day (${DAYS[st.pickupDay]}).` : `Trash day is ${DAYS[st.pickupDay]}.`}
        </p>
      </div>

      {st?.doneToday && st.last && (
        <div style={{ ...card, marginTop: 18, borderColor: '#2f8f4e', textAlign: 'center' }}>
          ✅ Done today — can is <b>{st.last.action === 'out' ? 'OUT' : 'AWAY'}</b> ({when(st.last.at)})
        </div>
      )}

      <div style={{ display: 'grid', gap: 14, marginTop: 20 }}>
        <button disabled={busy} onClick={() => tap('out')} style={bigBtn('#b8741a')}>🚛 Put it OUT</button>
        <button disabled={busy} onClick={() => tap('away')} style={bigBtn('#2f6fb8')}>🏠 Put it AWAY</button>
      </div>
      {msg && <p style={{ textAlign: 'center', marginTop: 16, color: 'var(--gold)' }}>{msg}</p>}

      {st && st.recent.length > 0 && (
        <div style={{ ...card, marginTop: 24 }}>
          <div style={{ color: 'var(--text-3)', fontSize: 12, marginBottom: 8 }}>RECENT</div>
          {st.recent.map((e, i) => <div key={i} style={{ padding: '4px 0', color: 'var(--text-2)' }}>{e.action === 'out' ? '🚛 Out' : '🏠 Away'} · {when(e.at)}</div>)}
        </div>
      )}

      <button onClick={() => setShowSetup(v => !v)} style={{ display: 'block', margin: '28px auto 0', background: 'none', border: 'none', color: 'var(--text-3)', cursor: 'pointer' }}>
        {showSetup ? 'Hide setup' : '⚙ Setup'}
      </button>
      {showSetup && (
        <div style={{ ...card, marginTop: 12, display: 'grid', gap: 14 }}>
          <label>Pickup day
            <select className="osrs-input" value={st?.pickupDay ?? ''} onChange={e => setDay(Number(e.target.value))} style={{ width: '100%', padding: 10, marginTop: 6 }}>
              <option value="" disabled>Choose…</option>
              {DAYS.map((d, i) => <option key={d} value={i}>{d}</option>)}
            </select>
          </label>
          <button className="osrs-btn" style={{ padding: 12 }} onClick={() => enableAlerts('kid')}>🔔 Remind the kids on this device</button>
          <button className="osrs-btn" style={{ padding: 12 }} onClick={() => enableAlerts('parent')}>📲 Alert me on this device when done</button>
          <p style={{ color: 'var(--text-3)', fontSize: 13, margin: 0, wordBreak: 'break-all' }}>Arrival link for each kid&apos;s phone automation (fires when it joins home Wi-Fi): {typeof window !== 'undefined' ? window.location.origin : ''}/api/trash/arrive?pin={pin}&amp;kid=NAME</p>
          <p style={{ color: 'var(--text-3)', fontSize: 13, margin: 0 }}>On iPhone: open this page in Safari, Share → Add to Home Screen, open it from the Home Screen, then tap the alert buttons.</p>
        </div>
      )}
    </div>
  )
}
