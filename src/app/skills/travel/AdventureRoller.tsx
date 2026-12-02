'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import Link from 'next/link'
import {
  ADVENTURE_BY_ID, RARITY_META, VIBE_LABELS, registerCommunityAdventures,
  type Adventure, type Rarity, type Vibe,
} from '@/lib/adventures'
import {
  DEFAULT_FILTERS, computeStreak, rollAdventure,
  type RollFilters, type RollResult, type TimeChoice,
} from '@/lib/adventure-roll'
import { buildIcs, timingFor } from '@/lib/adventure-time'
import { addDays, centralDateStr, fmtTime, moonInfo, prettyDate, sunInfo } from '@/lib/sun'
import type { QuestDTO } from '@/lib/adventure-quest'
import PackList from './PackList'
import PostcardModal, { type PostcardInfo } from './PostcardModal'
import {
  disableOffline, enableOffline, loadSnapshot, offlineEnabled, offlineSupported, saveSnapshot,
} from './offline'

const MAX_ROLLS = 4 // 1 roll + 3 rerolls per day
const HEAD: React.CSSProperties = { fontFamily: "'Press Start 2P', monospace" }

interface Props {
  today: string
  isLoggedIn: boolean
  initialQuests: QuestDTO[]
  username?: string
  /** Admins (and super admins) can roll as often as they like. */
  unlimitedRolls?: boolean
  /** Approved member-submitted adventures (merged into the dice pool). */
  communityAdventures?: Adventure[]
}

function RarityBadge({ rarity }: { rarity: Rarity | string }) {
  const m = RARITY_META[rarity as Rarity] ?? RARITY_META.common
  return (
    <span style={{
      ...HEAD, fontSize: 7, color: m.color, border: `1px solid ${m.color}`,
      padding: '3px 6px', borderRadius: 4, background: m.glow, whiteSpace: 'nowrap',
    }}>
      {m.label.toUpperCase()}
    </span>
  )
}

function Dice({ n, rolling, color, size = 84 }: { n: number | null; rolling: boolean; color: string; size?: number }) {
  return (
    <div style={{ width: size, height: size, flexShrink: 0 }} data-rolling={rolling ? '1' : undefined}>
      <svg viewBox="0 0 100 100" width={size} height={size} aria-label={n ? `D20 rolled ${n}` : 'D20'}>
        <polygon points="50,4 91,27 91,73 50,96 9,73 9,27" fill="#1a1a28" stroke={color} strokeWidth="3" />
        <polygon points="50,18 78,62 22,62" fill="none" stroke={color} strokeWidth="1.5" opacity="0.55" />
        <line x1="50" y1="4" x2="50" y2="18" stroke={color} strokeWidth="1.5" opacity="0.55" />
        <line x1="91" y1="27" x2="78" y2="62" stroke={color} strokeWidth="1.5" opacity="0.55" />
        <line x1="9" y1="27" x2="22" y2="62" stroke={color} strokeWidth="1.5" opacity="0.55" />
        <line x1="50" y1="96" x2="22" y2="62" stroke={color} strokeWidth="1.5" opacity="0.55" />
        <line x1="50" y1="96" x2="78" y2="62" stroke={color} strokeWidth="1.5" opacity="0.55" />
        <text x="50" y="58" textAnchor="middle" fontSize={n && n >= 10 ? 22 : 26} fill={color}
          style={{ fontFamily: "'Press Start 2P', monospace" }}>
          {n ?? '?'}
        </text>
      </svg>
    </div>
  )
}

function Select<T extends string>({
  label, value, onChange, options,
}: { label: string; value: T; onChange: (v: T) => void; options: Array<[T, string]> }) {
  return (
    <label style={{ display: 'flex', flexDirection: 'column', gap: 4, minWidth: 110, flex: '1 1 110px' }}>
      <span style={{ ...HEAD, fontSize: 6, color: 'var(--text-3)' }}>{label}</span>
      <select
        className="osrs-input body-text"
        value={value}
        onChange={e => onChange(e.target.value as T)}
        style={{ fontSize: 12, padding: '6px 8px' }}
      >
        {options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
      </select>
    </label>
  )
}

function MultiSelect<T extends string>({
  label, anyLabel, options, selected, onChange,
}: {
  label: string
  anyLabel: string
  options: Array<[T, string]>
  selected: T[]
  onChange: (v: T[]) => void
}) {
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false) }
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false) }
    document.addEventListener('mousedown', onDown)
    document.addEventListener('keydown', onKey)
    return () => { document.removeEventListener('mousedown', onDown); document.removeEventListener('keydown', onKey) }
  }, [open])

  const text =
    selected.length === 0
      ? anyLabel
      : selected.length <= 2
        ? options.filter(([v]) => selected.includes(v)).map(([, l]) => l).join(', ')
        : `${selected.length} selected`

  return (
    <div ref={ref} style={{ display: 'flex', flexDirection: 'column', gap: 4, minWidth: 110, flex: '1 1 110px', position: 'relative' }}>
      <span style={{ ...HEAD, fontSize: 6, color: 'var(--text-3)' }}>{label}</span>
      <button
        type="button"
        className="osrs-input body-text"
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => setOpen(o => !o)}
        style={{
          fontSize: 12, padding: '6px 8px', textAlign: 'left', cursor: 'pointer',
          display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6,
        }}
      >
        <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{text}</span>
        <span aria-hidden style={{ fontSize: 9, opacity: 0.7 }}>▾</span>
      </button>
      {open && (
        <div
          role="listbox"
          aria-multiselectable
          style={{
            position: 'absolute', top: '100%', left: 0, minWidth: '100%', zIndex: 30, marginTop: 2,
            background: 'var(--bg-elevated, #1a1a28)', border: '1px solid var(--border)', borderRadius: 8,
            padding: 6, boxShadow: '0 8px 24px rgba(0,0,0,0.5)', display: 'flex', flexDirection: 'column', gap: 2,
          }}
        >
          {options.map(([v, l]) => {
            const on = selected.includes(v)
            return (
              <label
                key={v}
                role="option"
                aria-selected={on}
                className="body-text"
                style={{
                  fontSize: 12, color: on ? 'var(--gold)' : 'var(--text-2)', padding: '5px 8px', borderRadius: 6,
                  display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer', whiteSpace: 'nowrap',
                  background: on ? 'rgba(200,155,60,0.1)' : 'transparent',
                }}
              >
                <input
                  type="checkbox"
                  checked={on}
                  onChange={() => onChange(on ? selected.filter(x => x !== v) : [...selected, v])}
                />
                {l}
              </label>
            )
          })}
          {selected.length > 0 && (
            <button
              type="button"
              className="body-text"
              onClick={() => onChange([])}
              style={{ fontSize: 11, color: 'var(--text-3)', background: 'none', border: 'none', cursor: 'pointer', padding: '5px 8px', textAlign: 'left' }}
            >
              Clear ({anyLabel.toLowerCase()})
            </button>
          )}
        </div>
      )}
    </div>
  )
}

function TimingLines({ adv, date }: { adv: Adventure; date: string }) {
  const t = useMemo(() => timingFor(adv, date), [adv, date])
  if (!t.lines.length) return null
  return (
    <div style={{ marginTop: 8, padding: '8px 10px', background: 'rgba(200,155,60,0.07)', borderRadius: 8, border: '1px solid rgba(200,155,60,0.2)' }}>
      {t.lines.map((l, i) => (
        <div key={i} className="body-text" style={{ fontSize: 12, color: 'var(--text-1)', lineHeight: 1.6 }}>{l}</div>
      ))}
    </div>
  )
}

/** Downscale + re-encode to a small JPEG data URL (~100-150 KB). */
function compressPhoto(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file)
    const img = new Image()
    img.onload = () => {
      const MAX = 1000
      const scale = Math.min(1, MAX / Math.max(img.width, img.height))
      const canvas = document.createElement('canvas')
      canvas.width = Math.round(img.width * scale)
      canvas.height = Math.round(img.height * scale)
      canvas.getContext('2d')!.drawImage(img, 0, 0, canvas.width, canvas.height)
      URL.revokeObjectURL(url)
      let q = 0.72
      let out = canvas.toDataURL('image/jpeg', q)
      while (out.length > 600_000 && q > 0.35) { q -= 0.1; out = canvas.toDataURL('image/jpeg', q) }
      resolve(out)
    }
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('Could not read that image.')) }
    img.src = url
  })
}

function downloadIcs(adv: Adventure, date: string, id: string) {
  const ics = buildIcs(adv, date, id, window.location.href)
  const blob = new Blob([ics], { type: 'text/calendar;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = `${adv.id}-${date}.ics`
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 2000)
}

export default function AdventureRoller({ today: todayProp, isLoggedIn, initialQuests, username = 'Adventurer', unlimitedRolls = false, communityAdventures = [] }: Props) {
  // Idempotent: swaps the approved community adventures into the shared pool before anything reads it.
  useMemo(() => registerCommunityAdventures(communityAdventures), [communityAdventures])
  // The server's "today" can be stale when an offline-saved copy of the page is opened days later.
  const [today, setToday] = useState(todayProp)
  const [mounted, setMounted] = useState(false)
  const [filters, setFilters] = useState<RollFilters>(() => DEFAULT_FILTERS(todayProp))
  const [rollsUsed, setRollsUsed] = useState(0)
  const [rolling, setRolling] = useState(false)
  const [diceNum, setDiceNum] = useState<number | null>(null)
  const [result, setResult] = useState<(RollResult & { date: string }) | null>(null)
  const [quests, setQuests] = useState<QuestDTO[]>(initialQuests)
  const [busy, setBusy] = useState<string | null>(null)
  const [msg, setMsg] = useState<string | null>(null)
  const [photos, setPhotos] = useState<Record<string, string>>({})
  const [postcard, setPostcard] = useState<PostcardInfo | null>(null)
  const [online, setOnline] = useState(true)
  const [offlineOn, setOfflineOn] = useState(false)
  const [offlineBusy, setOfflineBusy] = useState(false)
  const [canOffline, setCanOffline] = useState(false)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const storeKey = `adv-rolls-${today}`

  useEffect(() => {
    setMounted(true)
    try { setRollsUsed(Number(localStorage.getItem(storeKey)) || 0) } catch {}
    return () => { if (timer.current) clearTimeout(timer.current) }
  }, [storeKey])

  // Real "today" (matters for an old offline-saved copy of the page).
  useEffect(() => {
    const real = centralDateStr()
    if (real !== todayProp) {
      setToday(real)
      setFilters(f => (f.date === todayProp ? { ...f, date: real } : f))
    }
  }, [todayProp])

  // Online / offline awareness + offline-mode setup.
  useEffect(() => {
    setOnline(navigator.onLine)
    const up = () => setOnline(true)
    const down = () => setOnline(false)
    window.addEventListener('online', up)
    window.addEventListener('offline', down)
    setCanOffline(offlineSupported())
    if (!isLoggedIn) {
      // Never leave someone else's saved quests on a shared device.
      void disableOffline()
    } else if (offlineEnabled()) {
      setOfflineOn(true)
      if (!navigator.onLine) {
        const snap = loadSnapshot()
        if (snap) setQuests(snap.quests)
      }
    }
    return () => { window.removeEventListener('online', up); window.removeEventListener('offline', down) }
  }, [isLoggedIn])

  // Keep the offline snapshot current.
  useEffect(() => {
    if (offlineOn && isLoggedIn) saveSnapshot(quests)
  }, [quests, offlineOn, isLoggedIn])

  // Quests accepted elsewhere on the page (the wheel's mystery destination).
  useEffect(() => {
    const onAdded = (e: Event) => {
      const q = (e as CustomEvent<QuestDTO>).detail
      if (q) setQuests(list => (list.some(x => x.id === q.id) ? list : [q, ...list]))
    }
    window.addEventListener('adv-quest-added', onAdded)
    return () => window.removeEventListener('adv-quest-added', onAdded)
  }, [])

  const dayOptions = useMemo(
    () => Array.from({ length: 8 }, (_, i) => addDays(today, i)),
    [today],
  )

  const strip = useMemo(() => {
    if (!mounted) return null
    const s = sunInfo(today)
    return { sun: s, moon: moonInfo(today) }
  }, [mounted, today])

  const rollsLeft = unlimitedRolls ? Infinity : Math.max(0, MAX_ROLLS - rollsUsed)
  const set = <K extends keyof RollFilters>(k: K, v: RollFilters[K]) =>
    setFilters(f => ({ ...f, [k]: v }))

  function roll() {
    if (rolling || rollsLeft === 0) return
    const date = filters.date
    const res = rollAdventure(filters)
    const used = rollsUsed + 1
    setRollsUsed(used)
    try { localStorage.setItem(storeKey, String(used)) } catch {}
    setResult(null)
    setMsg(null)

    const reduce = typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches
    if (reduce) {
      setDiceNum(res.d20)
      setResult({ ...res, date })
      return
    }
    setRolling(true)
    let i = 0
    const steps = 15
    const tick = () => {
      i++
      if (i < steps) {
        setDiceNum(Math.floor(Math.random() * 20) + 1)
        timer.current = setTimeout(tick, 45 + i * 14)
      } else {
        setDiceNum(res.d20)
        setRolling(false)
        setResult({ ...res, date })
      }
    }
    tick()
  }

  async function accept() {
    if (!result?.adventure) return
    if (!navigator.onLine) { setMsg("You're offline — connect to accept a quest."); return }
    setBusy('accept')
    setMsg(null)
    try {
      const r = await fetch('/api/adventure/quest', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ adventureId: result.adventure.id, plannedFor: result.date }),
      })
      const data = await r.json()
      if (!r.ok) { setMsg(data.error || 'Could not accept the quest.'); return }
      setQuests(q => q.some(x => x.id === data.quest.id) ? q : [data.quest, ...q])
      setResult(null)
      setDiceNum(null)
      setMsg(data.duplicate ? 'That quest is already on your list.' : 'Quest accepted — find it under My Quests below.')
    } catch {
      setMsg('Network error — try again.')
    } finally {
      setBusy(null)
    }
  }

  async function patchQuest(id: string, body: object) {
    if (!navigator.onLine) { setMsg("You're offline — ticking tasks and completing quests need a connection."); return }
    setBusy(id)
    setMsg(null)
    try {
      const r = await fetch(`/api/adventure/quest/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })
      const data = await r.json()
      if (!r.ok) { setMsg(data.error || 'Something went wrong.'); return }
      setQuests(q => q.map(x => x.id === id ? data.quest : x))
      if ((body as any).complete) {
        const finished = data.quest as QuestDTO
        const advDone = ADVENTURE_BY_ID[finished.adventureId]
        if (advDone) {
          const days = quests.filter(x => x.id !== id && x.status === 'COMPLETED').map(x => x.completedDay).filter(Boolean) as string[]
          if (finished.completedDay) days.push(finished.completedDay)
          setPostcard({
            adv: advDone,
            rarity: finished.rarity,
            day: finished.completedDay ?? today,
            xp: finished.xpAwarded,
            streak: computeStreak(days, today),
            photoSrc: photos[id] ?? null,
          })
        }
        setPhotos(p => { const n = { ...p }; delete n[id]; return n })
        setMsg(
          data.xpAwarded
            ? `Quest complete! +${data.xpAwarded} Adventure XP`
            : data.xpNote || 'Quest complete!',
        )
      }
    } catch {
      setMsg('Network error — try again.')
    } finally {
      setBusy(null)
    }
  }

  async function pickPhoto(id: string, file: File | undefined) {
    if (!file) return
    if (!file.type.startsWith('image/')) { setMsg('Please choose an image file.'); return }
    try {
      const data = await compressPhoto(file)
      setPhotos(p => ({ ...p, [id]: data }))
      setMsg(null)
    } catch (e: any) {
      setMsg(e?.message || 'Could not read that image.')
    }
  }

  async function cancelQuest(id: string) {
    if (!navigator.onLine) { setMsg("You're offline — connect to remove a quest."); return }
    if (!window.confirm('Remove this quest?')) return
    setBusy(id)
    try {
      const r = await fetch(`/api/adventure/quest/${id}`, { method: 'DELETE' })
      if (r.ok) setQuests(q => q.filter(x => x.id !== id))
      else setMsg((await r.json()).error || 'Could not remove it.')
    } finally {
      setBusy(null)
    }
  }

  async function toggleOffline() {
    setOfflineBusy(true)
    setMsg(null)
    try {
      if (offlineOn) {
        await disableOffline()
        setOfflineOn(false)
        setMsg('Offline mode off — saved copies were deleted from this device.')
      } else {
        if (!navigator.onLine) { setMsg('Connect to the internet once to turn offline mode on.'); return }
        const ok = await enableOffline(quests)
        if (ok) {
          setOfflineOn(true)
          setMsg('Saved! Your trips, pack lists and the dice now work with no signal.')
        } else {
          setMsg('Could not save for offline on this browser.')
        }
      }
    } finally {
      setOfflineBusy(false)
    }
  }

  const planned = quests.filter(q => q.status === 'PLANNED').sort((a, b) => a.plannedFor.localeCompare(b.plannedFor))
  const done = quests.filter(q => q.status === 'COMPLETED')
  const streak = computeStreak(done.map(q => q.completedDay).filter(Boolean) as string[], today)
  useEffect(() => {
    window.dispatchEvent(new CustomEvent('adv-streak', { detail: streak }))
  }, [streak])
  const adv = result?.adventure ?? null
  const rarityMeta = result?.rarity ? RARITY_META[result.rarity] : RARITY_META.common
  const crit = result?.d20 === 20 ? '#ffd24a' : result?.d20 === 1 ? '#e0513f' : null
  const diceColor = rolling ? '#c89b3c' : crit ?? (result?.rarity ? rarityMeta.color : '#c89b3c')
  const landedNow = !rolling && !!result
  const sparkCount = result?.d20 === 20 ? 32 : 18
  const sparks = Array.from({ length: sparkCount }, (_, i) => {
    const ang = (i / sparkCount) * Math.PI * 2 + (i % 2) * 0.18
    const dist = 62 + (i % 4) * 11
    return { dx: Math.round(Math.cos(ang) * dist), dy: Math.round(Math.sin(ang) * dist), delay: (i % 5) * 0.02 }
  })

  return (
    <div id="adv-roller" className="rp-card" style={{ padding: 20, borderRadius: 16, scrollMarginTop: 70 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 12, flexWrap: 'wrap' }}>
        <span style={{ fontSize: 20 }}>🎲</span>
        <h2 style={{ ...HEAD, fontSize: 10, color: 'var(--text-1)', margin: 0, flex: 1 }}>Roll for Adventure</h2>
        {streak > 0 && (
          <span className="body-text" style={{ fontSize: 12, color: 'var(--gold)' }}>🔥 {streak}-day streak</span>
        )}
      </div>

      {!online && (
        <div role="status" className="body-text" style={{
          fontSize: 12, color: '#f0d898', background: 'rgba(200,155,60,0.12)', border: '1px solid rgba(200,155,60,0.35)',
          borderRadius: 8, padding: '8px 12px', marginBottom: 12, lineHeight: 1.5,
        }}>
          📴 No signal. {offlineOn ? 'Your saved trips and pack lists are below. ' : ''}Rolling the dice still works — accepting and completing quests need a connection.
        </div>
      )}

      {/* ROLL: the one thing to do. Big die + big button. */}
      <div className="roller-cta">
        <button
          type="button"
          className="dice-stage"
          onClick={roll}
          disabled={rolling || rollsLeft === 0 || !mounted}
          aria-label={rolling ? 'Rolling the D20' : 'Roll the D20'}
          style={{ ['--c' as string]: diceColor } as React.CSSProperties}
        >
          <span className="dice-floor" aria-hidden />
          {rolling && Array.from({ length: 8 }, (_, i) => <span key={i} className="die-mote" style={{ left: `${12 + i * 11}%`, animationDelay: `${i * 0.17}s` }} aria-hidden />)}
          <span className={`die ${rolling ? 'die-throw' : landedNow ? (result?.d20 === 1 ? 'die-land die-fail' : 'die-land') : 'die-idle'}`}>
            <Dice n={diceNum} rolling={rolling} color={diceColor} size={112} />
          </span>
          {landedNow && (
            <span key={rollsUsed} aria-hidden>
              <span className="die-flash" />
              <span className="die-ring" />
              <span className="die-ring" style={{ animationDelay: '0.12s' }} />
              {result?.d20 === 20 && <span className="die-ring" style={{ animationDelay: '0.26s' }} />}
              {sparks.map((p, i) => (
                <span key={i} className="die-spark" style={{ ['--dx' as string]: `${p.dx}px`, ['--dy' as string]: `${p.dy}px`, animationDelay: `${p.delay}s` } as React.CSSProperties} />
              ))}
            </span>
          )}
          {landedNow && result?.d20 === 20 && <span className="die-banner" style={{ color: '#ffd24a' }}>NATURAL 20!</span>}
          {landedNow && result?.d20 === 1 && <span className="die-banner" style={{ color: '#e0513f' }}>NATURAL 1...</span>}
        </button>
        <div className="roller-cta-text">
          <div style={{ ...HEAD, fontSize: 11, color: 'var(--gold)', lineHeight: 1.7 }}>
            {rolling ? 'THE DIE IS CAST...' : result ? 'ROLL AGAIN?' : 'ROLL THE DICE'}
          </div>
          <p className="body-text" style={{ fontSize: 13, color: 'var(--text-2)', margin: '6px 0 12px', lineHeight: 1.55 }}>
            {result ? 'Not feeling it? Reroll for a different adventure.' : 'Tap the die. It picks a real thing to do near Pearland that fits your filters below.'}
          </p>
          <button className="osrs-btn roller-big-btn" onClick={roll} disabled={rolling || rollsLeft === 0 || !mounted}
            style={{ opacity: rolling || rollsLeft === 0 ? 0.55 : 1 }}>
            {rolling ? '🎲 Rolling…' : rollsUsed === 0 ? '🎲 ROLL THE DICE' : '🎲 REROLL'}
          </button>
          <div className="body-text" style={{ fontSize: 11.5, color: 'var(--text-3)', marginTop: 8 }}>
            {unlimitedRolls ? '∞ Unlimited rolls (admin)' : rollsLeft === 0 ? 'No rolls left today. Come back tomorrow.' : `${rollsLeft} ${rollsLeft === 1 ? 'roll' : 'rolls'} left today`}
          </div>
        </div>
      </div>

      {/* Today strip */}
      {strip && (
        <div className="body-text" style={{
          display: 'flex', gap: 14, flexWrap: 'wrap', fontSize: 12, color: 'var(--text-2)',
          padding: '8px 12px', background: 'rgba(0,0,0,0.25)', borderRadius: 8, marginBottom: 14,
        }}>
          <span>🌅 Sunrise {fmtTime(strip.sun.sunrise)}</span>
          <span>🌇 Sunset {fmtTime(strip.sun.sunset)}</span>
          <span>{strip.moon.emoji} {strip.moon.name}</span>
          <span style={{ color: 'var(--text-3)' }}>Pearland, TX · today</span>
        </div>
      )}

      {/* Filters */}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, marginBottom: 12 }}>
        <Select label="WHEN" value={filters.date} onChange={v => set('date', v)}
          options={dayOptions.map(d => [d, prettyDate(d, today)] as [string, string])} />
        <MultiSelect label="TIME" anyLabel="Any length"
          options={[['quick', 'Quick (under 1 hr)'], ['half', 'Half day'], ['full', 'Full day']] as Array<[TimeChoice, string]>}
          selected={filters.time} onChange={v => set('time', v)} />
        <Select label="BUDGET" value={filters.budget} onChange={v => set('budget', v)}
          options={[['any', 'Any budget'], ['free', 'Free only'], ['$', '$ or less'], ['$$', '$$ or less']]} />
        <MultiSelect label="VIBE" anyLabel="Any vibe"
          options={(Object.keys(VIBE_LABELS) as Vibe[]).map(v => [v, VIBE_LABELS[v]] as [Vibe, string])}
          selected={filters.vibe} onChange={v => set('vibe', v)} />
        <Select label="WHO" value={filters.who} onChange={v => set('who', v)}
          options={[['any', 'Anyone'], ['date', 'Date night'], ['kid', 'With the kids']]} />
      </div>

      <div style={{ display: 'flex', alignItems: 'center', gap: 14, flexWrap: 'wrap', marginBottom: 6 }}>
        <label className="body-text roller-rain" style={{ fontSize: 12, color: 'var(--text-2)', display: 'flex', alignItems: 'center', gap: 6, cursor: 'pointer' }}>
          <input type="checkbox" checked={filters.rainy} onChange={e => set('rainy', e.target.checked)} />
          🌧 Raining — indoor only
        </label>
      </div>

      {/* Dice + result */}
      {result && (
        <div className="adv-reveal" style={{
          marginTop: 14, padding: 16, borderRadius: 12,
          border: `2px solid ${diceColor}`,
          background: `linear-gradient(135deg, ${rarityMeta.glow}, rgba(19,19,28,0.9))`,
          boxShadow: result ? `0 0 24px ${rarityMeta.glow}` : 'none',
          display: 'flex', gap: 16, flexWrap: 'wrap', alignItems: 'flex-start',
        }}>
          <div style={{ flex: '1 1 240px', minWidth: 0 }}>
            {result && !adv && (
              <p className="body-text" style={{ fontSize: 13, color: 'var(--text-2)', margin: 0 }}>
                Nothing fits those filters for that day. Try loosening the budget, time or vibe — or pick another day.
              </p>
            )}
            {result && adv && (
              <>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginBottom: 6 }}>
                  <RarityBadge rarity={result.rarity!} />
                  <span className="body-text" style={{ fontSize: 11, color: 'var(--text-3)' }}>
                    You rolled {result.d20}
                    {result.d20 === 20 && ' — natural 20!'}
                    {result.d20 === 1 && ' — natural 1... cursed!'}
                  </span>
                </div>
                <h3 style={{ ...HEAD, fontSize: 10, color: 'var(--text-1)', margin: '0 0 8px', lineHeight: 1.7 }}>
                  {adv.emoji} {adv.title}
                </h3>
                <p className="body-text" style={{ fontSize: 13, color: 'var(--text-2)', margin: '0 0 8px', lineHeight: 1.6 }}>{adv.desc}</p>
                {adv.community && (
                  <div className="body-text" style={{ fontSize: 11, color: 'var(--gold)', margin: '0 0 8px' }}>💡 Suggested by {adv.community.by}</div>
                )}
                <div className="body-text" style={{ fontSize: 11, color: 'var(--text-3)', display: 'flex', gap: 12, flexWrap: 'wrap' }}>
                  <span>⏱ {adv.minutes >= 90 ? `${Math.round(adv.minutes / 60)} hr` : `${adv.minutes} min`}</span>
                  <span>💲 {adv.cost === 'free' ? 'Free' : adv.cost}</span>
                  {adv.driveMin && <span>🚗 ~{adv.driveMin} min from Pearland</span>}
                  <span>📅 {prettyDate(result.date, today)}</span>
                </div>
                {adv.tasks && (
                  <ul className="body-text" style={{ fontSize: 12, color: 'var(--text-2)', margin: '8px 0 0', paddingLeft: 18 }}>
                    {adv.tasks.map((t, i) => <li key={i}>{t}</li>)}
                  </ul>
                )}
                <TimingLines adv={adv} date={result.date} />
                <PackList adv={adv} date={result.date} />
                {adv.note && (
                  <p className="body-text" style={{ fontSize: 11, color: '#d9a441', margin: '8px 0 0' }}>⚠ {adv.note}</p>
                )}
                {(result.fellBack || result.relaxed.length > 0) && (
                  <p className="body-text" style={{ fontSize: 11, color: 'var(--text-3)', margin: '8px 0 0' }}>
                    {result.relaxed.length > 0 && `Nothing matched every filter, so I loosened: ${result.relaxed.join(', ')}. `}
                    {result.fellBack && 'No quests of the rolled rarity were available for that day.'}
                  </p>
                )}
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 12 }}>
                  {isLoggedIn ? (
                    <button className="osrs-btn" onClick={accept} disabled={busy === 'accept'}>⚔ Accept quest</button>
                  ) : (
                    <Link href="/login" className="osrs-btn" style={{ textDecoration: 'none' }}>Log in to accept</Link>
                  )}
                  <button className="osrs-btn" onClick={() => downloadIcs(adv, result.date, `preview-${adv.id}`)}
                    style={{ background: 'transparent', border: '1px solid var(--border)', color: 'var(--text-2)' }}>
                    📅 Add to calendar
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {msg && (
        <p className="body-text" role="status" style={{ fontSize: 12, color: 'var(--gold)', margin: '12px 0 0' }}>{msg}</p>
      )}

      {/* My quests */}
      {isLoggedIn && (planned.length > 0 || done.length > 0) && (
        <div id="adv-quests" style={{ marginTop: 22, borderTop: '1px solid var(--border-dim)', paddingTop: 16, scrollMarginTop: 70 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', margin: '0 0 12px' }}>
            <h3 style={{ ...HEAD, fontSize: 9, color: 'var(--text-1)', margin: 0, flex: 1 }}>📜 My Quests</h3>
            {canOffline && (
              <button
                type="button"
                className="body-text"
                onClick={toggleOffline}
                disabled={offlineBusy}
                aria-pressed={offlineOn}
                title="Save your trips, pack lists and this page on this device for bad signal"
                style={{
                  fontSize: 11, padding: '5px 10px', borderRadius: 999, cursor: offlineBusy ? 'default' : 'pointer',
                  border: `1px solid ${offlineOn ? 'var(--gold)' : 'var(--border)'}`,
                  background: offlineOn ? 'rgba(200,155,60,0.15)' : 'transparent',
                  color: offlineOn ? 'var(--gold)' : 'var(--text-2)',
                }}
              >
                📴 Offline mode: {offlineBusy ? '…' : offlineOn ? 'On' : 'Off'}
              </button>
            )}
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            {planned.map(q => {
              const a = ADVENTURE_BY_ID[q.adventureId]
              if (!a) return null
              const isToday = q.plannedFor === today
              const missed = q.plannedFor < today
              const allTasks = !a.tasks || q.tasksDone.length >= a.tasks.length
              return (
                <div key={q.id} style={{
                  padding: 12, borderRadius: 10, border: '1px solid var(--border)', background: 'rgba(0,0,0,0.2)',
                  opacity: missed ? 0.65 : 1,
                }}>
                  <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', marginBottom: 4 }}>
                    <span style={{ ...HEAD, fontSize: 8, color: 'var(--text-1)', lineHeight: 1.6 }}>{a.emoji} {a.title}</span>
                    <RarityBadge rarity={q.rarity} />
                    <span className="body-text" style={{ fontSize: 11, color: missed ? '#c0504a' : 'var(--gold)' }}>
                      {missed ? 'Missed' : prettyDate(q.plannedFor, today)}
                    </span>
                  </div>
                  {!missed && <TimingLines adv={a} date={q.plannedFor} />}
                  {a.tasks && !missed && (
                    <div style={{ marginTop: 8, display: 'flex', flexDirection: 'column', gap: 4 }}>
                      {a.tasks.map((t, i) => (
                        <label key={i} className="body-text" style={{
                          fontSize: 12, color: isToday ? 'var(--text-1)' : 'var(--text-3)',
                          display: 'flex', gap: 8, alignItems: 'center',
                        }}>
                          <input
                            type="checkbox"
                            checked={q.tasksDone.includes(i)}
                            disabled={!isToday || busy === q.id}
                            onChange={e => {
                              const next = e.target.checked ? [...q.tasksDone, i] : q.tasksDone.filter(n => n !== i)
                              patchQuest(q.id, { tasksDone: next })
                            }}
                          />
                          {t}
                        </label>
                      ))}
                      {!isToday && (
                        <span className="body-text" style={{ fontSize: 10, color: 'var(--text-3)' }}>
                          Checklist unlocks on the day.
                        </span>
                      )}
                    </div>
                  )}
                  {!missed && <PackList adv={a} date={q.plannedFor} storageKey={`adv-pack-${q.id}`} defaultOpen={isToday} />}
                  {isToday && (
                    <div style={{ marginTop: 10, display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                      {photos[q.id] ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img src={photos[q.id]} alt="Your quest photo" style={{ width: 64, height: 64, objectFit: 'cover', borderRadius: 8, border: '1px solid var(--border)' }} />
                      ) : null}
                      <label className="osrs-btn" style={{ cursor: 'pointer', background: 'transparent', border: '1px solid var(--border)', color: 'var(--text-2)' }}>
                        📸 {photos[q.id] ? 'Change photo' : 'Add photo'}
                        <input type="file" accept="image/*" style={{ display: 'none' }}
                          onChange={e => { pickPhoto(q.id, e.target.files?.[0]); e.target.value = '' }} />
                      </label>
                      {!photos[q.id] && (
                        <span className="body-text" style={{ fontSize: 11, color: 'var(--text-3)' }}>
                          A photo is needed to complete the quest.
                        </span>
                      )}
                    </div>
                  )}
                  <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 10 }}>
                    {isToday && (
                      <button className="osrs-btn" disabled={!allTasks || !photos[q.id] || busy === q.id}
                        onClick={() => patchQuest(q.id, { complete: true, photo: photos[q.id] })}
                        style={{ opacity: allTasks && photos[q.id] ? 1 : 0.5 }}>
                        ✔ Complete
                      </button>
                    )}
                    {!missed && (
                      <button className="osrs-btn" onClick={() => downloadIcs(a, q.plannedFor, q.id)}
                        style={{ background: 'transparent', border: '1px solid var(--border)', color: 'var(--text-2)' }}>
                        📅 Calendar
                      </button>
                    )}
                    <button className="osrs-btn" onClick={() => cancelQuest(q.id)} disabled={busy === q.id}
                      style={{ background: 'transparent', border: '1px solid var(--border)', color: 'var(--text-3)' }}>
                      {missed ? 'Remove' : 'Cancel'}
                    </button>
                  </div>
                  {!isToday && !missed && (
                    <p className="body-text" style={{ fontSize: 10, color: 'var(--text-3)', margin: '8px 0 0' }}>
                      You can complete this on the day it is planned for.
                    </p>
                  )}
                </div>
              )
            })}
          </div>

          {done.length > 0 && (
            <div style={{ marginTop: 14 }}>
              <div style={{ ...HEAD, fontSize: 7, color: 'var(--text-3)', marginBottom: 8 }}>
                COMPLETED · {done.length}
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                {done.slice(0, 6).map(q => {
                  const a = ADVENTURE_BY_ID[q.adventureId]
                  if (!a) return null
                  return (
                    <div key={q.id} className="body-text" style={{ fontSize: 12, color: 'var(--text-2)', display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
                      {q.hasPhoto && (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img src={`/api/adventure/quest/${q.id}/photo`} alt="" loading="lazy"
                          style={{ width: 40, height: 40, objectFit: 'cover', borderRadius: 6, border: '1px solid var(--border)' }} />
                      )}
                      <span>✅ {a.emoji} {a.title}</span>
                      <span style={{ color: 'var(--text-3)' }}>{q.completedDay && prettyDate(q.completedDay, today)}</span>
                      {q.xpAwarded > 0 && <span style={{ color: 'var(--gold)' }}>+{q.xpAwarded} XP</span>}
                      <button
                        type="button"
                        className="body-text"
                        onClick={() => setPostcard({
                          adv: a, rarity: q.rarity, day: q.completedDay ?? today, xp: q.xpAwarded, streak,
                          photoSrc: q.hasPhoto ? `/api/adventure/quest/${q.id}/photo` : null,
                        })}
                        style={{ fontSize: 11, color: 'var(--gold)', background: 'none', border: '1px solid var(--border)', borderRadius: 999, padding: '2px 10px', cursor: 'pointer' }}
                      >
                        ✉ Postcard
                      </button>
                    </div>
                  )
                })}
              </div>
            </div>
          )}
        </div>
      )}

      {postcard && <PostcardModal info={postcard} username={username} onClose={() => setPostcard(null)} />}
    </div>
  )
}
