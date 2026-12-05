import { useCallback, useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import BossHunterGame from '../../../src/components/boss-hunter/BossHunterGame'

// Standalone app. Guests play fully offline with progress on the device; signing in (same account
// as garretperez.com) syncs gear to the account and posts kill times to the online boards.
// Guest times never go online.

declare const __API_BASE__: string
const API = __API_BASE__                       // https://www.garretperez.com (debug builds may point elsewhere)
const SITE = 'https://www.garretperez.com'
const AUTH_KEY = 'bh-auth'

interface Auth { token: string; username: string; isAdmin: boolean }
type NativeBridge = { openUrl?: (url: string) => void }

function loadAuth(): Auth | null {
  try {
    const a = JSON.parse(localStorage.getItem(AUTH_KEY) || 'null')
    if (a && typeof a.token === 'string' && typeof a.username === 'string') return { token: a.token, username: a.username, isAdmin: !!a.isAdmin }
  } catch {}
  return null
}
function saveAuth(a: Auth | null) {
  try { if (a) localStorage.setItem(AUTH_KEY, JSON.stringify(a)); else localStorage.removeItem(AUTH_KEY) } catch {}
}
function openSite(path: string) {
  const url = SITE + path
  const native = (window as Window & { BHNative?: NativeBridge }).BHNative
  if (native?.openUrl) native.openUrl(url)
  else window.open(url, '_blank', 'noopener')
}

const font = '"Press Start 2P", monospace'
const chip: React.CSSProperties = {
  background: 'rgba(4,4,14,0.85)', border: '1px solid #3a3424', color: '#C89B3C', padding: '10px 12px',
  borderRadius: 8, fontSize: 8, fontFamily: font, cursor: 'pointer', touchAction: 'manipulation',
}

function SignInPanel({ onDone, onClose }: { onDone: (a: Auth) => void; onClose: () => void }) {
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (busy) return
    setBusy(true); setErr('')
    try {
      const r = await fetch(`${API}/api/mobile/login`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: username.trim(), password }),
      })
      const d = await r.json().catch(() => ({}))
      if (!r.ok || !d.token) { setErr(d.error || 'Sign-in failed.'); return }
      onDone({ token: d.token, username: d.user.username, isAdmin: !!d.user.isAdmin })
    } catch {
      setErr('No connection — you can keep playing as a guest.')
    } finally {
      setBusy(false)
    }
  }
  const input: React.CSSProperties = {
    width: '100%', fontSize: 16, padding: '10px 12px', borderRadius: 8, border: '1px solid #3a3424',
    background: '#0b0b14', color: '#E8E6E0', fontFamily: 'system-ui, sans-serif', outline: 'none',
  }
  return (
    // sits at the top so the on-screen keyboard (bottom half in landscape) never covers the fields
    <div role="dialog" aria-label="Sign in" style={{ position: 'fixed', inset: 0, zIndex: 10000, background: 'rgba(3,2,8,0.86)', display: 'flex', justifyContent: 'center', alignItems: 'flex-start', padding: '12px', overflowY: 'auto' }}>
      <form onSubmit={submit} style={{ width: 'min(560px, 100%)', background: 'linear-gradient(180deg,#121220,#08080f)', border: '1px solid #C89B3C66', borderRadius: 14, padding: '14px 16px', fontFamily: font }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 10 }}>
          <div style={{ fontSize: 10, color: '#C89B3C', letterSpacing: 2 }}>SIGN IN</div>
          <button type="button" onClick={onClose} aria-label="Close" style={{ ...chip, padding: '6px 10px', color: '#A09880' }}>✕</button>
        </div>
        <div style={{ display: 'flex', gap: 8, marginBottom: 8 }}>
          <input style={input} placeholder="Username" autoComplete="username" autoCapitalize="none" autoCorrect="off" spellCheck={false}
            value={username} onChange={e => setUsername(e.target.value)} />
          <input style={input} placeholder="Password" type="password" autoComplete="current-password"
            value={password} onChange={e => setPassword(e.target.value)} />
        </div>
        {err && <div style={{ fontSize: 7, color: '#ff8a80', lineHeight: 1.8, marginBottom: 8 }}>{err}</div>}
        <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
          <button type="submit" disabled={busy || !username.trim() || !password}
            style={{ ...chip, background: 'linear-gradient(135deg,#E2B44C,#8B6914)', color: '#0d0d14', border: '1px solid #C89B3C', opacity: busy || !username.trim() || !password ? 0.6 : 1 }}>
            {busy ? 'SIGNING IN…' : '▶ SIGN IN'}
          </button>
          <button type="button" onClick={() => openSite('/register')} style={{ ...chip, color: '#A09880' }}>CREATE ACCOUNT ↗</button>
        </div>
        <div style={{ fontSize: 6, color: '#7a6f58', lineHeight: 1.9, marginTop: 10 }}>
          Use your garretperez.com account. Signed in, your gear syncs to your account and your kill times go on the online boards.
          Guest times stay on this device.
        </div>
      </form>
    </div>
  )
}

function App() {
  const [auth, setAuth] = useState<Auth | null>(loadAuth)
  const [open, setOpen] = useState(false)
  const [confirmOut, setConfirmOut] = useState(false)

  const signIn = useCallback((a: Auth) => { saveAuth(a); setAuth(a); setOpen(false) }, [])
  const signOut = useCallback(() => { saveAuth(null); setAuth(null); setConfirmOut(false) }, [])

  // on launch, make sure the saved token still works (expired / banned / deleted → signed out).
  // No connection → keep it; the game simply can't post until it's back online.
  useEffect(() => {
    const a = loadAuth(); if (!a) return
    fetch(`${API}/api/mobile/me`, { headers: { Authorization: `Bearer ${a.token}` } })
      .then(r => {
        if (r.status === 401) signOut()
        else if (r.ok) r.json().then(d => { if (d?.user) signIn({ ...a, username: d.user.username, isAdmin: !!d.user.isAdmin }) })
      })
      .catch(() => {})
  }, [signIn, signOut])

  // phone back button: close the sign-in panel / sign-out prompt before the game handles it
  useEffect(() => {
    const w = window as Window & { __bhHostBack?: () => boolean }
    w.__bhHostBack = () => {
      if (open) { setOpen(false); return true }
      if (confirmOut) { setConfirmOut(false); return true }
      return false
    }
    return () => { delete w.__bhHostBack }
  }, [open, confirmOut])

  const slot = auth ? (
    confirmOut
      ? <div style={{ display: 'flex', gap: 6 }}>
          <button onClick={signOut} style={{ ...chip, color: '#E07a6a' }}>SIGN OUT</button>
          <button onClick={() => setConfirmOut(false)} style={{ ...chip, color: '#A09880' }}>KEEP</button>
        </div>
      : <button onClick={() => setConfirmOut(true)} style={chip} aria-label={`Signed in as ${auth.username}`}>👤 {auth.username.toUpperCase()}</button>
  ) : (
    <button onClick={() => setOpen(true)} style={chip}>👤 SIGN IN</button>
  )

  return (
    <>
      <BossHunterGame
        inApp
        online
        apiBase={API}
        isAdmin={!!auth?.isAdmin}
        account={auth ? { username: auth.username } : null}
        authToken={auth?.token ?? null}
        accountSlot={slot}
      />
      {open && <SignInPanel onDone={signIn} onClose={() => setOpen(false)} />}
    </>
  )
}

createRoot(document.getElementById('root')!).render(<App />)
