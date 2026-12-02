'use client'

// Members suggest their own adventures; an admin approves them (and sets the rarity) and they join the dice pool.
import { useCallback, useEffect, useState } from 'react'
import { RARITY_META, VIBE_LABELS, type Rarity, type Vibe } from '@/lib/adventures'

const HEAD: React.CSSProperties = { fontFamily: "'Press Start 2P', monospace" }
const VIBES = Object.keys(VIBE_LABELS) as Vibe[]
const BANDS = [
  { id: 'micro', label: 'Quick (~20 min)' },
  { id: 'half', label: 'Half day (2–3 hrs)' },
  { id: 'full', label: 'Full day' },
] as const
const COSTS = [
  { id: 'free', label: 'Free' }, { id: '$', label: '$' }, { id: '$$', label: '$$' }, { id: '$$$', label: '$$$' },
] as const
const APPROVE_RARITIES: Rarity[] = ['common', 'rare', 'epic', 'legendary']

interface Sub {
  id: string; title: string; emoji: string; desc: string; band: string; cost: string
  vibes: string[]; modes: string[]; driveMin: number | null; indoor: boolean
  rarity: string; status: 'PENDING' | 'APPROVED' | 'REJECTED'; by?: string
}

const STATUS_COPY: Record<Sub['status'], { label: string; color: string }> = {
  PENDING: { label: 'Waiting for review', color: '#b8860b' },
  APPROVED: { label: 'Live in the dice pool', color: '#2e7d32' },
  REJECTED: { label: 'Not this time', color: '#a33' },
}

function Chip({ on, onClick, children }: { on: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={on}
      className="body-text"
      style={{
        fontSize: 12, padding: '5px 10px', borderRadius: 999, cursor: 'pointer',
        border: `1px solid ${on ? 'var(--gold)' : 'var(--border)'}`,
        background: on ? 'rgba(200,155,60,0.22)' : 'transparent',
        color: on ? 'var(--text-1)' : 'var(--text-2)', fontWeight: on ? 600 : 400,
      }}
    >
      {children}
    </button>
  )
}

export default function SubmitAdventure({ isLoggedIn, isAdmin }: { isLoggedIn: boolean; isAdmin: boolean }) {
  const [open, setOpen] = useState(false)
  const [mine, setMine] = useState<Sub[]>([])
  const [pending, setPending] = useState<Sub[]>([])
  const [rarityFor, setRarityFor] = useState<Record<string, Rarity>>({})
  const [msg, setMsg] = useState<{ text: string; ok: boolean } | null>(null)
  const [busy, setBusy] = useState(false)

  const [title, setTitle] = useState('')
  const [emoji, setEmoji] = useState('')
  const [desc, setDesc] = useState('')
  const [band, setBand] = useState<'micro' | 'half' | 'full'>('half')
  const [cost, setCost] = useState<'free' | '$' | '$$' | '$$$'>('free')
  const [vibes, setVibes] = useState<Vibe[]>([])
  const [kid, setKid] = useState(false)
  const [date, setDate] = useState(false)
  const [indoor, setIndoor] = useState(false)
  const [drive, setDrive] = useState('')

  const load = useCallback(async () => {
    if (!isLoggedIn) return
    try {
      const r = await fetch('/api/adventure/submission', { cache: 'no-store' })
      if (!r.ok) return
      const d = await r.json()
      setMine(d.mine ?? [])
      setPending(d.pending ?? [])
    } catch { /* offline */ }
  }, [isLoggedIn])

  useEffect(() => { load() }, [load])

  const toggleVibe = (v: Vibe) => setVibes(x => (x.includes(v) ? x.filter(y => y !== v) : [...x, v]))

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (busy) return
    if (!navigator.onLine) { setMsg({ text: 'You are offline — try again when you have signal.', ok: false }); return }
    setBusy(true)
    setMsg(null)
    try {
      const r = await fetch('/api/adventure/submission', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title, emoji, desc, band, cost, vibes, indoor,
          modes: [...(kid ? ['kid'] : []), ...(date ? ['date'] : [])],
          driveMin: drive ? Number(drive) : null,
        }),
      })
      const d = await r.json().catch(() => ({}))
      if (!r.ok) { setMsg({ text: d.error || 'Something went wrong.', ok: false }); return }
      setMsg({ text: 'Sent! An admin will take a look — you will see it here once it is approved.', ok: true })
      setTitle(''); setEmoji(''); setDesc(''); setVibes([]); setKid(false); setDate(false); setIndoor(false); setDrive('')
      load()
    } catch {
      setMsg({ text: 'Could not reach the server.', ok: false })
    } finally { setBusy(false) }
  }

  const moderate = async (id: string, action: 'approve' | 'reject') => {
    const r = await fetch(`/api/adventure/submission/${id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action, rarity: rarityFor[id] ?? 'common' }),
    })
    if (r.ok) {
      setMsg({ text: action === 'approve' ? 'Approved — it joins the dice on the next page load.' : 'Rejected.', ok: true })
      load()
    } else {
      const d = await r.json().catch(() => ({}))
      setMsg({ text: d.error || 'Could not update that one.', ok: false })
    }
  }

  const remove = async (id: string) => {
    if (!confirm('Delete this adventure idea?')) return
    const r = await fetch(`/api/adventure/submission/${id}`, { method: 'DELETE' })
    if (r.ok) load()
    else { const d = await r.json().catch(() => ({})); setMsg({ text: d.error || 'Could not delete it.', ok: false }) }
  }

  return (
    <div id="adv-submit" className="rp-card" style={{ padding: 20, borderRadius: 16, scrollMarginTop: 70 }}>
      <button
        type="button"
        onClick={() => setOpen(o => !o)}
        aria-expanded={open}
        style={{ display: 'flex', alignItems: 'center', gap: 10, width: '100%', background: 'none', border: 'none', padding: 0, cursor: 'pointer', textAlign: 'left' }}
      >
        <span style={{ fontSize: 20 }}>💡</span>
        <span style={{ ...HEAD, fontSize: 10, color: 'var(--text-1)', flex: 1, lineHeight: 1.6 }}>Suggest an Adventure</span>
        {pending.length > 0 && isAdmin && (
          <span style={{ ...HEAD, fontSize: 7, color: '#fff', background: '#b8860b', borderRadius: 4, padding: '3px 6px' }}>{pending.length} TO REVIEW</span>
        )}
        <span className="body-text" style={{ fontSize: 12, color: 'var(--text-3)' }}>{open ? 'Hide ▲' : 'Show ▼'}</span>
      </button>

      {open && (
        <div style={{ marginTop: 16 }}>
          <p className="body-text" style={{ fontSize: 13, color: 'var(--text-2)', margin: '0 0 14px', lineHeight: 1.6 }}>
            Know a spot that belongs in the dice? Send it in. Once an admin approves it, it joins the pool
            for everyone, with your name on it.
          </p>

          {!isLoggedIn ? (
            <p className="body-text" style={{ fontSize: 13, color: 'var(--text-3)', margin: 0 }}>
              <a href="/login" style={{ color: 'var(--gold)' }}>Log in</a> to suggest an adventure.
            </p>
          ) : (
            <form onSubmit={submit} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                <input
                  className="osrs-input body-text" aria-label="Emoji" placeholder="🧭" maxLength={4}
                  value={emoji} onChange={e => setEmoji(e.target.value)} style={{ width: 64, fontSize: 16, textAlign: 'center' }}
                />
                <input
                  className="osrs-input body-text" aria-label="Title" placeholder="Name it (e.g. Sunrise at the pier)" maxLength={60} required
                  value={title} onChange={e => setTitle(e.target.value)} style={{ flex: '1 1 220px', fontSize: 13 }}
                />
              </div>
              <textarea
                className="osrs-input body-text" aria-label="Description" placeholder="What do you do there, and why is it worth the trip? Say where it is." rows={3}
                maxLength={280} required value={desc} onChange={e => setDesc(e.target.value)} style={{ fontSize: 13, resize: 'vertical' }}
              />

              <div>
                <div className="body-text" style={{ fontSize: 11, color: 'var(--text-3)', marginBottom: 6 }}>How long?</div>
                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                  {BANDS.map(b => <Chip key={b.id} on={band === b.id} onClick={() => setBand(b.id)}>{b.label}</Chip>)}
                </div>
              </div>
              <div>
                <div className="body-text" style={{ fontSize: 11, color: 'var(--text-3)', marginBottom: 6 }}>Cost</div>
                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                  {COSTS.map(c => <Chip key={c.id} on={cost === c.id} onClick={() => setCost(c.id)}>{c.label}</Chip>)}
                </div>
              </div>
              <div>
                <div className="body-text" style={{ fontSize: 11, color: 'var(--text-3)', marginBottom: 6 }}>Vibe (pick at least one)</div>
                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                  {VIBES.map(v => <Chip key={v} on={vibes.includes(v)} onClick={() => toggleVibe(v)}>{VIBE_LABELS[v]}</Chip>)}
                </div>
              </div>
              <div>
                <div className="body-text" style={{ fontSize: 11, color: 'var(--text-3)', marginBottom: 6 }}>Good for</div>
                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
                  <Chip on={kid} onClick={() => setKid(x => !x)}>👶 Kids</Chip>
                  <Chip on={date} onClick={() => setDate(x => !x)}>💑 Date night</Chip>
                  <Chip on={indoor} onClick={() => setIndoor(x => !x)}>🏠 Indoors (rainy-day safe)</Chip>
                  <input
                    className="osrs-input body-text" aria-label="Drive time in minutes from Pearland" placeholder="Drive (min)" inputMode="numeric"
                    value={drive} onChange={e => setDrive(e.target.value.replace(/\D/g, '').slice(0, 3))} style={{ width: 110, fontSize: 12 }}
                  />
                </div>
              </div>

              <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
                <button className="osrs-btn" type="submit" disabled={busy} style={{ opacity: busy ? 0.6 : 1 }}>
                  {busy ? 'Sending…' : '📮 Send it in'}
                </button>
                {msg && <span className="body-text" role="status" style={{ fontSize: 12, color: msg.ok ? '#2e7d32' : '#a33' }}>{msg.text}</span>}
              </div>
            </form>
          )}

          {/* Admin review queue */}
          {isAdmin && pending.length > 0 && (
            <div style={{ marginTop: 20 }}>
              <div style={{ ...HEAD, fontSize: 8, color: 'var(--text-1)', marginBottom: 10, lineHeight: 1.6 }}>REVIEW QUEUE</div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                {pending.map(s => (
                  <div key={s.id} style={{ padding: 12, borderRadius: 10, border: '1px solid var(--border)', background: 'rgba(0,0,0,0.12)' }}>
                    <div className="body-text" style={{ fontSize: 14, fontWeight: 600, color: 'var(--text-1)' }}>{s.emoji} {s.title}</div>
                    <div className="body-text" style={{ fontSize: 11, color: 'var(--text-3)', margin: '2px 0 6px' }}>
                      by {s.by} · {s.band} · {s.cost} · {s.vibes.join(', ')}{s.driveMin ? ` · ${s.driveMin} min drive` : ''}{s.indoor ? ' · indoor' : ''}{s.modes.length ? ` · ${s.modes.join('/')}` : ''}
                    </div>
                    <p className="body-text" style={{ fontSize: 13, color: 'var(--text-2)', margin: '0 0 10px', lineHeight: 1.5 }}>{s.desc}</p>
                    <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                      <select
                        className="osrs-input body-text" aria-label="Rarity" style={{ fontSize: 12, padding: '5px 8px' }}
                        value={rarityFor[s.id] ?? 'common'} onChange={e => setRarityFor(m => ({ ...m, [s.id]: e.target.value as Rarity }))}
                      >
                        {APPROVE_RARITIES.map(r => <option key={r} value={r}>{RARITY_META[r].label}</option>)}
                      </select>
                      <button className="osrs-btn" type="button" onClick={() => moderate(s.id, 'approve')}>✔ Approve</button>
                      <button className="osrs-btn" type="button" onClick={() => moderate(s.id, 'reject')} style={{ opacity: 0.8 }}>✖ Reject</button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* My submissions */}
          {mine.length > 0 && (
            <div style={{ marginTop: 20 }}>
              <div style={{ ...HEAD, fontSize: 8, color: 'var(--text-1)', marginBottom: 10, lineHeight: 1.6 }}>YOUR SUGGESTIONS</div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                {mine.map(s => (
                  <div key={s.id} style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', padding: '8px 12px', borderRadius: 8, border: '1px solid var(--border)' }}>
                    <span className="body-text" style={{ fontSize: 13, color: 'var(--text-1)', flex: '1 1 160px' }}>{s.emoji} {s.title}</span>
                    <span className="body-text" style={{ fontSize: 11, color: STATUS_COPY[s.status].color, fontWeight: 600 }}>
                      {STATUS_COPY[s.status].label}{s.status === 'APPROVED' ? ` · ${RARITY_META[s.rarity as Rarity]?.label ?? ''}` : ''}
                    </span>
                    {(s.status !== 'APPROVED' || isAdmin) && (
                      <button type="button" onClick={() => remove(s.id)} className="body-text"
                        style={{ fontSize: 11, color: 'var(--text-3)', background: 'none', border: 'none', cursor: 'pointer', textDecoration: 'underline' }}>
                        delete
                      </button>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  )
}
