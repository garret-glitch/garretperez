'use client'

// Two small surprises for the Adventure page:
//  • a tiny pixel critter that wanders across the bottom of the screen now and then — catch it for XP
//  • hidden easter eggs (keyboard sequences + a couple of time/count based ones), tracked in localStorage
import { useCallback, useEffect, useRef, useState } from 'react'


// ── Pixel critters (10×10) ───────────────────────────────────────────────────────────────
interface Sprite { name: string; rows: string[]; palette: Record<string, string> }
const SPRITES: Sprite[] = [
  {
    name: 'Slime',
    palette: { d: '#2e7d32', g: '#66bb6a', k: '#1b1b1b', w: '#ffffff' },
    rows: [
      '..........',
      '...dddd...',
      '..dggggd..',
      '.dggggggd.',
      '.dgkgkggd.',
      '.dggggggd.',
      'dggwggwggd',
      'dggggggggd',
      '.dddddddd.',
      '..........',
    ],
  },
  {
    name: 'Mushroom',
    palette: { d: '#4e2a1e', r: '#d84a3a', w: '#fff3e0', s: '#e8cfa0', k: '#1b1b1b' },
    rows: [
      '...dddd...',
      '..drrrrd..',
      '.drwrrwrd.',
      '.drrrrrrd.',
      '..dddddd..',
      '...dskd...',
      '...dssd...',
      '...dksd...',
      '..dddddd..',
      '..........',
    ],
  },
  {
    name: 'Marshmallow',
    palette: { d: '#9c8f80', w: '#fffaf0', k: '#2a2018', p: '#f4a6b0' },
    rows: [
      '..........',
      '.dddddddd.',
      '.dwwwwwwd.',
      '.dwkwwkwd.',
      '.dwwwwwwd.',
      '.dwpwwpwd.',
      '.dwwwwwwd.',
      '.dddddddd.',
      '..d....d..',
      '..........',
    ],
  },
]

function SpriteCanvas({ sprite, size }: { sprite: Sprite; size: number }) {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const c = ref.current
    const ctx = c?.getContext('2d')
    if (!c || !ctx) return
    ctx.clearRect(0, 0, 10, 10)
    sprite.rows.forEach((row, y) => {
      for (let x = 0; x < row.length; x++) {
        const col = sprite.palette[row[x]]
        if (col) { ctx.fillStyle = col; ctx.fillRect(x, y, 1, 1) }
      }
    })
  }, [sprite])
  return <canvas ref={ref} width={10} height={10} aria-hidden style={{ width: size, height: size, imageRendering: 'pixelated', display: 'block' }} />
}

// ── Easter eggs ─────────────────────────────────────────────────────────────────────────
const SECRETS = ['konami', 'smores', 'bigfoot', 'nat20', 'owl', 'whisperer'] as const
type SecretId = (typeof SECRETS)[number]
const KONAMI = ['arrowup', 'arrowup', 'arrowdown', 'arrowdown', 'arrowleft', 'arrowright', 'arrowleft', 'arrowright', 'b', 'a']
const WORDS: Record<string, SecretId> = { smores: 'smores', bigfoot: 'bigfoot', nat20: 'nat20' }

const SECRET_COPY: Record<SecretId, { fx: 'camp' | 'smores' | 'feet' | 'gold' | 'owl' | 'stars'; msg: string }> = {
  konami: { fx: 'camp', msg: '🎮 Konami code! The whole campsite cheers.' },
  smores: { fx: 'smores', msg: "🍫 S'mores time. Two marshmallows, no judgement." },
  bigfoot: { fx: 'feet', msg: '🦶 Something big just walked through camp…' },
  nat20: { fx: 'gold', msg: "🎲 Natural 20! …just kidding. The dice don't take bribes." },
  owl: { fx: 'owl', msg: '🦉 Night owl! The best adventures start after dark.' },
  whisperer: { fx: 'stars', msg: '🧙 Critter Whisperer — five critters caught. They trust you now.' },
}
const FX_EMOJI: Record<string, string[]> = {
  camp: ['🏕️', '⭐', '🔥', '🌲'],
  smores: ['🍫', '🔥', '🍪', '✨'],
  feet: ['🦶'],
  gold: ['🎲', '✨', '⭐'],
  owl: ['🦉', '🌙', '⭐'],
  stars: ['⭐', '✨', '🌟'],
}

const LS_SECRETS = 'adv-secrets'
const LS_CAUGHT = 'adv-critters-caught'

function readFound(): SecretId[] {
  try {
    const v = JSON.parse(localStorage.getItem(LS_SECRETS) || '[]')
    return Array.isArray(v) ? v.filter((x: any) => SECRETS.includes(x)) : []
  } catch { return [] }
}

function isTyping(t: EventTarget | null) {
  const el = t as HTMLElement | null
  if (!el || !el.tagName) return false
  return el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable
}

interface Crit { id: number; sprite: Sprite; dir: 1 | -1; bottom: number; dur: number; edge: number }
interface FxItem { k: number; e: string; left: number; delay: number; dur: number; size: number }

export default function AdventureSecrets({ isLoggedIn }: { isLoggedIn: boolean }) {
  const [found, setFound] = useState<SecretId[]>([])
  const [crit, setCrit] = useState<Crit | null>(null)
  const [caught, setCaught] = useState<string | null>(null)
  const [toast, setToast] = useState<string | null>(null)
  const [fx, setFx] = useState<{ kind: string; items: FxItem[] } | null>(null)
  const [reduce, setReduce] = useState(false)
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const fxTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const foundRef = useRef<SecretId[]>([])
  const critId = useRef(0)

  const say = useCallback((msg: string, ms = 4500) => {
    setToast(msg)
    if (toastTimer.current) clearTimeout(toastTimer.current)
    toastTimer.current = setTimeout(() => setToast(null), ms)
  }, [])

  const burst = useCallback((kind: string) => {
    if (reduce) return
    const pool = FX_EMOJI[kind] ?? FX_EMOJI.stars
    const n = kind === 'feet' ? 10 : 26
    const items: FxItem[] = Array.from({ length: n }, (_, i) => ({
      k: i,
      e: pool[i % pool.length],
      left: kind === 'feet' ? 4 + i * 9 : Math.random() * 96,
      delay: kind === 'feet' ? i * 0.22 : Math.random() * 1.4,
      dur: kind === 'feet' ? 1.6 : 2.4 + Math.random() * 1.8,
      size: 18 + Math.random() * 18,
    }))
    setFx({ kind, items })
    if (fxTimer.current) clearTimeout(fxTimer.current)
    fxTimer.current = setTimeout(() => setFx(null), kind === 'feet' ? 4200 : 5200)
  }, [reduce])

  const discover = useCallback((id: SecretId) => {
    const copy = SECRET_COPY[id]
    const isNew = !foundRef.current.includes(id)
    if (isNew) {
      foundRef.current = [...foundRef.current, id]
      setFound(foundRef.current)
      try { localStorage.setItem(LS_SECRETS, JSON.stringify(foundRef.current)) } catch {}
    }
    burst(copy.fx)
    say(isNew ? `${copy.msg}  (Secret ${foundRef.current.length}/${SECRETS.length})` : copy.msg, 5200)
  }, [burst, say])

  // Setup: restore found secrets, reduced-motion, night owl.
  useEffect(() => {
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)')
    setReduce(mq.matches)
    const on = () => setReduce(mq.matches)
    mq.addEventListener('change', on)

    foundRef.current = readFound()
    setFound(foundRef.current)

    // 12 AM – 4:59 AM Central
    const hour = Number(new Intl.DateTimeFormat('en-US', { timeZone: 'America/Chicago', hour: 'numeric', hour12: false }).format(new Date()))
    if (hour >= 0 && hour < 5) {
      const t = setTimeout(() => discover('owl'), 1800)
      return () => { clearTimeout(t); mq.removeEventListener('change', on) }
    }
    return () => mq.removeEventListener('change', on)
  }, [discover])

  // Keyboard secrets.
  useEffect(() => {
    let keys: string[] = []
    let letters = ''
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey || isTyping(e.target)) return
      const k = e.key.toLowerCase()
      keys = [...keys, k].slice(-KONAMI.length)
      if (keys.length === KONAMI.length && keys.every((x, i) => x === KONAMI[i])) { keys = []; discover('konami') }
      if (k.length === 1) {
        letters = (letters + k).slice(-12)
        for (const w of Object.keys(WORDS)) {
          if (letters.endsWith(w)) { letters = ''; discover(WORDS[w]); break }
        }
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [discover])

  // Critter scheduler. It is meant to be a rare treat and must never get in the way:
  //  • desktop only (no phones/tablets/touch), never with reduced motion
  //  • stays inside the main content column (never over the sidebar mini-game)
  //  • skips the moment if a dialog is open, the user is typing, or the tab is hidden
  //  • roughly a 1-in-16 chance every couple of minutes, at most 2 per visit
  useEffect(() => {
    if (reduce) return
    let timer: ReturnType<typeof setTimeout>
    let spawned = 0
    const roomy = () => window.matchMedia('(min-width: 900px) and (hover: hover) and (pointer: fine)').matches
    const clear = () => {
      if (document.hidden) return false
      if (document.querySelector('[role="dialog"], [aria-modal="true"]')) return false
      if (isTyping(document.activeElement)) return false
      return true
    }
    const schedule = (first: boolean) => {
      const ms = first ? 180000 + Math.random() * 180000 : 120000 + Math.random() * 120000
      timer = setTimeout(() => {
        if (spawned < 2 && roomy() && clear() && Math.random() < 0.06) {
          const main = document.getElementById('main-content')
          const edge = Math.max(0, Math.round(main?.getBoundingClientRect().left ?? 0))
          spawned++
          setCrit({
            id: ++critId.current,
            sprite: SPRITES[Math.floor(Math.random() * SPRITES.length)],
            dir: Math.random() < 0.5 ? 1 : -1,
            bottom: 8 + Math.floor(Math.random() * 20),
            dur: 16 + Math.random() * 8,
            edge,
          })
        }
        if (spawned < 2) schedule(false)
      }, ms)
    }
    schedule(true)
    return () => clearTimeout(timer)
  }, [reduce])

  // If a dialog opens or the tab hides while it is out, send it home.
  useEffect(() => {
    if (!crit) return
    const t = setInterval(() => {
      if (document.hidden || document.querySelector('[role="dialog"], [aria-modal="true"]')) setCrit(null)
    }, 1000)
    return () => clearInterval(t)
  }, [crit])

  const catchIt = async () => {
    const c = crit
    if (!c) return
    setCrit(null)
    let n = 0
    try {
      n = (Number(localStorage.getItem(LS_CAUGHT)) || 0) + 1
      localStorage.setItem(LS_CAUGHT, String(n))
    } catch {}
    let msg = `${c.sprite.name} caught!`
    if (!isLoggedIn) {
      msg += ' Log in and it will pay you in XP next time.'
    } else {
      try {
        const r = await fetch('/api/adventure/creature', { method: 'POST' })
        const d = await r.json().catch(() => ({}))
        if (d.awarded) msg += ` +${d.amount} XP (Adventure)`
        else if (d.reason === 'daily_limit') msg += ' It has had enough fun for today — more tomorrow.'
        else if (d.reason === 'superadmin') msg += ' (Super admins earn no XP.)'
      } catch { /* offline: the catch still counts as a catch */ }
    }
    setCaught(msg)
    say(msg, 4200)
    if (n >= 5 && !foundRef.current.includes('whisperer')) setTimeout(() => discover('whisperer'), 900)
  }

  return (
    <>
      <style>{`
        @keyframes adv-crit-ltr { from { left: -70px } to { left: 100% } }
        @keyframes adv-crit-rtl { from { left: 100% } to { left: -70px } }
        @keyframes adv-crit-hop { 0%, 100% { transform: translateY(0) } 50% { transform: translateY(-7px) } }
        @keyframes adv-fall { from { transform: translateY(-12vh) rotate(0deg); opacity: 1 } to { transform: translateY(112vh) rotate(260deg); opacity: 0.9 } }
        @keyframes adv-feet { 0% { opacity: 0; transform: translateY(6px) } 20% { opacity: 1 } 100% { opacity: 0; transform: translateY(-6px) } }
        @keyframes adv-toast-in { from { opacity: 0; transform: translate(-50%, 8px) } to { opacity: 1; transform: translate(-50%, 0) } }
      `}</style>

      {/* Wandering critter — clipped to the main column so it never covers the sidebar */}
      {crit && (
        <div
          aria-hidden={false}
          style={{ position: 'fixed', left: crit.edge, right: 0, bottom: crit.bottom, height: 60, zIndex: 40, overflow: 'hidden', pointerEvents: 'none' }}
        >
          <div
            key={crit.id}
            onAnimationEnd={e => { if (e.target === e.currentTarget) setCrit(null) }}
            style={{
              position: 'absolute', bottom: 0, left: 0,
              animation: `${crit.dir === 1 ? 'adv-crit-ltr' : 'adv-crit-rtl'} ${crit.dur}s linear forwards`,
            }}
          >
            <button
              type="button"
              onClick={catchIt}
              aria-label={`A tiny ${crit.sprite.name.toLowerCase()} is wandering by — catch it for XP`}
              style={{ pointerEvents: 'auto', background: 'none', border: 'none', padding: 8, cursor: 'pointer' }}
            >
              <div style={{ transform: crit.dir === 1 ? undefined : 'scaleX(-1)' }}>
                <div style={{ animation: 'adv-crit-hop 0.55s ease-in-out infinite' }}>
                  <SpriteCanvas sprite={crit.sprite} size={40} />
                </div>
              </div>
            </button>
          </div>
        </div>
      )}

      {/* Easter-egg effects */}
      {fx && (
        <div aria-hidden style={{ position: 'fixed', inset: 0, zIndex: 70, pointerEvents: 'none', overflow: 'hidden' }}>
          {fx.items.map(it => (
            <span
              key={it.k}
              style={{
                position: 'absolute', left: `${it.left}%`, fontSize: it.size,
                ...(fx.kind === 'feet'
                  ? { bottom: 70 + (it.k % 2) * 26, opacity: 0, animation: `adv-feet ${it.dur}s ${it.delay}s ease-out forwards`, transform: it.k % 2 ? 'scaleX(-1)' : undefined }
                  : { top: 0, animation: `adv-fall ${it.dur}s ${it.delay}s linear forwards` }),
              }}
            >
              {it.e}
            </span>
          ))}
        </div>
      )}

      {toast && (
        <div
          role="status"
          className="body-text"
          style={{
            position: 'fixed', left: '50%', bottom: 86, transform: 'translateX(-50%)', zIndex: 80,
            maxWidth: 'min(92vw, 460px)', padding: '10px 16px', borderRadius: 10,
            background: 'linear-gradient(135deg, #2a1d0c, #14101f)', color: '#f4ead2',
            border: '1px solid rgba(200,155,60,0.6)', fontSize: 13, lineHeight: 1.5, textAlign: 'center',
            boxShadow: '0 6px 24px rgba(0,0,0,0.45)', animation: 'adv-toast-in 0.25s ease-out',
          }}
        >
          {toast}
        </div>
      )}

      {/* Secrets counter */}
      <div style={{ textAlign: 'center', padding: '4px 0 2px' }}>
        <span
          title="No hints. (Okay, one: some of them are typed.)"
          className="body-text"
          style={{ fontSize: 11, color: 'var(--text-3)', cursor: 'help' }}
        >
          🔎 Secrets found: {found.length}/{SECRETS.length}
          {found.length === SECRETS.length ? ' — you found them all!' : ' — keep poking around'}
        </span>
        {caught && <span className="sr-only" aria-live="polite">{caught}</span>}
      </div>
    </>
  )
}
