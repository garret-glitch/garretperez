'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import Link from 'next/link'
import { MYSTERY_ADVENTURES, RARITY_META, type Adventure } from '@/lib/adventures'
import { addDays, prettyDate } from '@/lib/sun'
import { packFor } from '@/lib/adventure-pack'
import type { QuestDTO } from '@/lib/adventure-quest'

const HEAD: React.CSSProperties = { fontFamily: "'Press Start 2P', monospace" }

/** Chance of landing on the Mystery Destination sliver. The sliver is drawn exactly this wide. */
export const MYSTERY_ODDS = 0.01

interface Preset { id: string; label: string; icon: string; options: string[] }

const PRESETS: Preset[] = [
  { id: 'eat', label: 'Where to eat', icon: '🍽️',
    options: ['Tacos', 'BBQ', 'Pizza', 'Burgers', 'Seafood', 'Vietnamese', 'Sushi', 'Mexican food', 'Fried chicken', 'Kolaches'] },
  { id: 'park', label: 'Park or trail', icon: '🌳',
    options: ['Hermann Park', 'Buffalo Bayou', 'Memorial Park', 'Armand Bayou', 'Arboretum', 'Brazos Bend', 'Discovery Green', 'Galveston Seawall'] },
  { id: 'who', label: 'Who picks?', icon: '👑',
    options: ['Mom picks', 'Dad picks', 'Kiddo picks', 'Coin flip', 'Rock paper scissors', 'Youngest picks'] },
  { id: 'custom', label: 'Your own list', icon: '✏️', options: [] },
]

const COLORS: Array<{ bg: string; fg: string }> = [
  { bg: '#7b2d26', fg: '#fff1e0' }, { bg: '#c89b3c', fg: '#241a08' }, { bg: '#2d5a7b', fg: '#e8f3ff' },
  { bg: '#3f7a4a', fg: '#eaffee' }, { bg: '#6b3f8c', fg: '#f5eaff' }, { bg: '#a85a2a', fg: '#fff1e0' },
  { bg: '#2a6f6f', fg: '#e6ffff' }, { bg: '#8c3f5f', fg: '#ffe9f1' },
]

const DEFAULT_CUSTOM = 'Pizza night\nMovie night\nGame night\nBoard games'

function pt(cx: number, cy: number, r: number, deg: number): [number, number] {
  const a = (deg * Math.PI) / 180
  return [cx + r * Math.sin(a), cy - r * Math.cos(a)]
}

function wedge(cx: number, cy: number, r: number, a0: number, a1: number): string {
  const [x0, y0] = pt(cx, cy, r, a0)
  const [x1, y1] = pt(cx, cy, r, a1)
  return `M${cx} ${cy} L${x0.toFixed(2)} ${y0.toFixed(2)} A${r} ${r} 0 ${a1 - a0 > 180 ? 1 : 0} 1 ${x1.toFixed(2)} ${y1.toFixed(2)} Z`
}

interface Slice { label: string; start: number; size: number; mystery: boolean; color: { bg: string; fg: string } }

function buildSlices(options: string[]): Slice[] {
  const n = options.length
  if (n < 2) return []
  const mysteryDeg = 360 * MYSTERY_ODDS
  const each = (360 - mysteryDeg) / n
  const slices: Slice[] = options.map((label, i) => {
    let c = COLORS[i % COLORS.length]
    // Avoid the last wedge matching the first one when the palette wraps.
    if (i === n - 1 && n > 1 && (n - 1) % COLORS.length === 0) c = COLORS[2]
    return { label, start: i * each, size: each, mystery: false, color: c }
  })
  slices.push({ label: '?', start: 360 - mysteryDeg, size: mysteryDeg, mystery: true, color: { bg: '#f8e27a', fg: '#241a08' } })
  return slices
}

export default function AdventureWheel({ today, isLoggedIn }: { today: string; isLoggedIn: boolean }) {
  const [presetId, setPresetId] = useState('eat')
  const [customText, setCustomText] = useState(DEFAULT_CUSTOM)
  const [rotation, setRotation] = useState(0)
  const [spinning, setSpinning] = useState(false)
  const [landed, setLanded] = useState<Slice | null>(null)
  const [mystery, setMystery] = useState<Adventure | null>(null)
  const [date, setDate] = useState(today)
  const [busy, setBusy] = useState(false)
  const [accepted, setAccepted] = useState<string | null>(null) // planned date once accepted
  const [msg, setMsg] = useState<string | null>(null)
  const pending = useRef<Slice | null>(null)
  const safety = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => {
    try {
      const saved = localStorage.getItem('adv-wheel-custom')
      if (saved) setCustomText(saved)
    } catch {}
  }, [])

  const options = useMemo(() => {
    if (presetId === 'custom') {
      return customText.split('\n').map(s => s.trim().slice(0, 28)).filter(Boolean).slice(0, 12)
    }
    return PRESETS.find(p => p.id === presetId)!.options
  }, [presetId, customText])

  const slices = useMemo(() => buildSlices(options), [options])
  const dayOptions = useMemo(() => Array.from({ length: 8 }, (_, i) => addDays(today, i)), [today])

  function reset() {
    setLanded(null); setMystery(null); setAccepted(null); setMsg(null)
  }

  function choosePreset(id: string) {
    if (spinning) return
    setPresetId(id)
    reset()
  }

  function spin() {
    if (spinning || slices.length < 3) return
    reset()
    // Weighted by slice width, so the mystery sliver really is a 1% shot.
    let r = Math.random() * 360
    let target = slices[slices.length - 1]
    for (const s of slices) {
      if (r < s.size) { target = s; break }
      r -= s.size
    }
    const inner = target.mystery ? 0.3 + Math.random() * 0.4 : 0.15 + Math.random() * 0.7
    const a = target.start + target.size * inner
    const delta = ((360 - a) - (rotation % 360) + 720) % 360
    const next = rotation + 360 * (5 + Math.floor(Math.random() * 3)) + delta

    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    pending.current = target
    setSpinning(true)
    setRotation(next)
    if (reduce) finish()
    else safety.current = setTimeout(() => { if (pending.current) finish() }, 5600)
  }

  function finish() {
    if (safety.current) { clearTimeout(safety.current); safety.current = null }
    const t = pending.current
    pending.current = null
    setSpinning(false)
    if (!t) return
    setLanded(t)
    if (t.mystery) {
      setMystery(MYSTERY_ADVENTURES[Math.floor(Math.random() * MYSTERY_ADVENTURES.length)])
    }
  }

  async function acceptMystery() {
    if (!mystery) return
    setBusy(true)
    setMsg(null)
    try {
      const r = await fetch('/api/adventure/quest', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ adventureId: mystery.id, plannedFor: date }),
      })
      const data = await r.json()
      if (!r.ok) { setMsg(data.error || 'Could not accept the mystery.'); return }
      setAccepted(date)
      window.dispatchEvent(new CustomEvent<QuestDTO>('adv-quest-added', { detail: data.quest }))
    } catch {
      setMsg('Network error — try again.')
    } finally {
      setBusy(false)
    }
  }

  const SIZE = 320
  const C = SIZE / 2
  const R = 140
  const labelPx = options.length <= 6 ? 13 : options.length <= 9 ? 11 : 9
  const maxChars = options.length <= 6 ? 14 : options.length <= 9 ? 12 : 10
  const mysteryMeta = RARITY_META.legendary

  return (
    <div id="adv-wheel" className="rp-card" style={{ padding: 20, borderRadius: 16, scrollMarginTop: 70 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 6, flexWrap: 'wrap' }}>
        <span style={{ fontSize: 20 }}>🎡</span>
        <h2 style={{ ...HEAD, fontSize: 10, color: 'var(--text-1)', margin: 0, flex: 1 }}>Spin the Wheel</h2>
      </div>
      <p className="body-text" style={{ fontSize: 12, color: 'var(--text-3)', margin: '0 0 14px', lineHeight: 1.6 }}>
        Can&apos;t decide the small stuff? Let the wheel choose. Watch the tiny gold sliver — one spin in a hundred lands on a Mystery Destination.
      </p>

      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 14 }}>
        {PRESETS.map(p => {
          const on = p.id === presetId
          return (
            <button
              key={p.id}
              type="button"
              onClick={() => choosePreset(p.id)}
              disabled={spinning}
              className="body-text"
              style={{
                fontSize: 12, padding: '6px 12px', borderRadius: 999, cursor: spinning ? 'default' : 'pointer',
                border: `1px solid ${on ? 'var(--gold)' : 'var(--border)'}`,
                background: on ? 'rgba(200,155,60,0.15)' : 'transparent',
                color: on ? 'var(--gold)' : 'var(--text-2)',
              }}
            >
              {p.icon} {p.label}
            </button>
          )
        })}
      </div>

      {presetId === 'custom' && (
        <label style={{ display: 'block', marginBottom: 14 }}>
          <span style={{ ...HEAD, fontSize: 6, color: 'var(--text-3)' }}>ONE OPTION PER LINE (2–12)</span>
          <textarea
            className="osrs-input body-text"
            rows={5}
            value={customText}
            disabled={spinning}
            onChange={e => {
              setCustomText(e.target.value)
              reset()
              try { localStorage.setItem('adv-wheel-custom', e.target.value) } catch {}
            }}
            style={{ width: '100%', marginTop: 4, fontSize: 13 }}
          />
        </label>
      )}

      {slices.length < 3 ? (
        <p className="body-text" style={{ fontSize: 12, color: '#d9a441' }}>Add at least two options to spin.</p>
      ) : (
        <div style={{ display: 'flex', gap: 24, flexWrap: 'wrap', alignItems: 'center', justifyContent: 'center' }}>
          {/* Wheel */}
          <div style={{ position: 'relative', width: SIZE, maxWidth: '100%', aspectRatio: '1 / 1', flexShrink: 0 }}>
            <svg
              viewBox={`0 0 ${SIZE} ${SIZE}`}
              role="img"
              aria-label={`Wheel with ${options.length} options and a one percent mystery sliver`}
              onTransitionEnd={() => { if (spinning) finish() }}
              style={{
                position: 'absolute', inset: 0, width: '100%', height: '100%',
                transform: `rotate(${rotation}deg)`,
                transition: spinning ? 'transform 5s cubic-bezier(0.12, 0.62, 0.08, 1)' : 'none',
              }}
            >
              <circle cx={C} cy={C} r={R + 6} fill="#1a1612" stroke="#c89b3c" strokeWidth="3" />
              {slices.map((s, i) => {
                const mid = s.start + s.size / 2
                if (s.mystery) {
                  const [mx, my] = pt(C, C, R + 17, mid)
                  return (
                    <g key={i}>
                      <path d={wedge(C, C, R, s.start, s.start + s.size)} fill={s.color.bg} stroke="#fff3b0" strokeWidth="0.6" />
                      <text x={mx} y={my} textAnchor="middle" dominantBaseline="central" fontSize="13" fill="#f8e27a">✦</text>
                    </g>
                  )
                }
                const shown = s.label.length > maxChars ? `${s.label.slice(0, maxChars - 1)}…` : s.label
                return (
                  <g key={i}>
                    <path d={wedge(C, C, R, s.start, s.start + s.size)} fill={s.color.bg} stroke="#14110d" strokeWidth="1.5" />
                    <text
                      transform={`rotate(${mid - 90} ${C} ${C})`}
                      x={C + R - 10} y={C} textAnchor="end" dominantBaseline="central"
                      fontSize={labelPx} fontWeight={700} fill={s.color.fg}
                      style={{ fontFamily: 'Inter, sans-serif' }}
                    >
                      {shown}
                    </text>
                  </g>
                )
              })}
              <circle cx={C} cy={C} r="20" fill="#1a1612" stroke="#c89b3c" strokeWidth="3" />
            </svg>
            {/* Pointer */}
            <svg viewBox={`0 0 ${SIZE} ${SIZE}`} aria-hidden style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', pointerEvents: 'none' }}>
              <polygon points={`${C - 11},4 ${C + 11},4 ${C},34`} fill="#c89b3c" stroke="#14110d" strokeWidth="2" />
            </svg>
          </div>

          {/* Controls + result */}
          <div style={{ flex: '1 1 240px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 12 }}>
            <button
              className="osrs-btn"
              onClick={spin}
              disabled={spinning}
              style={{ alignSelf: 'flex-start', opacity: spinning ? 0.6 : 1 }}
            >
              {spinning ? 'Spinning…' : landed ? '🎡 Spin again' : '🎡 Spin'}
            </button>

            <div role="status" aria-live="polite">
              {landed && !landed.mystery && (
                <div style={{ padding: 14, borderRadius: 12, border: `2px solid ${landed.color.bg}`, background: 'rgba(0,0,0,0.25)' }}>
                  <div style={{ ...HEAD, fontSize: 7, color: 'var(--text-3)', marginBottom: 8 }}>THE WHEEL SAYS</div>
                  <div style={{ ...HEAD, fontSize: 12, color: 'var(--text-1)', lineHeight: 1.6 }}>{landed.label}</div>
                </div>
              )}

              {landed?.mystery && mystery && (
                <div style={{
                  padding: 14, borderRadius: 12, border: `2px solid ${mysteryMeta.color}`,
                  background: `linear-gradient(135deg, #2a1d0c, #14101f)`,
                  boxShadow: `0 0 28px ${mysteryMeta.glow}`,
                }}>
                  <div style={{ ...HEAD, fontSize: 8, color: mysteryMeta.color, lineHeight: 1.7 }}>
                    ✨ MYSTERY DESTINATION ✨
                  </div>
                  <div className="body-text" style={{ fontSize: 11, color: '#b9a77a', margin: '4px 0 8px' }}>
                    A 1-in-100 spin. Nobody knows where this goes until you say yes.
                  </div>

                  {!accepted ? (
                    <>
                      <p className="body-text" style={{ fontSize: 13, color: '#f3e7c8', fontStyle: 'italic', lineHeight: 1.6, margin: '0 0 12px' }}>
                        &ldquo;{mystery.mystery!.hint}&rdquo;
                      </p>
                      {isLoggedIn ? (
                        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
                          <select
                            className="osrs-input body-text"
                            aria-label="Day for the mystery quest"
                            value={date}
                            onChange={e => setDate(e.target.value)}
                            style={{ fontSize: 12, padding: '6px 8px' }}
                          >
                            {dayOptions.map(d => <option key={d} value={d}>{prettyDate(d, today)}</option>)}
                          </select>
                          <button className="osrs-btn" onClick={acceptMystery} disabled={busy}>
                            🗝 Accept the mystery
                          </button>
                        </div>
                      ) : (
                        <Link href="/login" className="osrs-btn" style={{ textDecoration: 'none' }}>Log in to accept</Link>
                      )}
                    </>
                  ) : (
                    <div>
                      <div style={{ ...HEAD, fontSize: 9, color: '#fff7e0', lineHeight: 1.7, marginBottom: 6 }}>
                        {mystery.emoji} {mystery.title}
                      </div>
                      <p className="body-text" style={{ fontSize: 13, color: '#e0d2ae', lineHeight: 1.6, margin: '0 0 6px' }}>{mystery.desc}</p>
                      {mystery.note && (
                        <p className="body-text" style={{ fontSize: 11, color: '#d9a441', margin: '0 0 6px' }}>⚠ {mystery.note}</p>
                      )}
                      <p className="body-text" style={{ fontSize: 12, color: '#f0c860', margin: 0 }}>
                        Quest added for {prettyDate(accepted, today)} — your pack list ({packFor(mystery, accepted).main.length + packFor(mystery, accepted).extra.length} items) is waiting under My Quests.
                      </p>
                    </div>
                  )}
                  {msg && <p className="body-text" style={{ fontSize: 12, color: '#e07a6a', margin: '8px 0 0' }}>{msg}</p>}
                </div>
              )}
            </div>

            <p className="body-text" style={{ fontSize: 10, color: 'var(--text-3)', margin: 0 }}>
              ✦ = Mystery Destination · {Math.round(MYSTERY_ODDS * 100)}% of the wheel
            </p>
          </div>
        </div>
      )}
    </div>
  )
}
