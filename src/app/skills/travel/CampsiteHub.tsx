'use client'

import {
  createContext, useContext, useEffect, useMemo, useRef, useState,
} from 'react'
import {
  CAMP_HITS, CAMP_H, CAMP_W, CAMP_CROP_BOTTOM, drawCamp, skyState,
  type CampHit, type CampWeather, type HitId,
} from '@/lib/camp-scene'
import { moonInfo, sunInfo } from '@/lib/sun'

/** Where each clickable object takes you on the page. */
const TARGETS: Partial<Record<HitId, string[]>> = {
  map: ['adv-map'],
  quests: ['adv-quests', 'adv-roller'],
  log: ['adv-log'],
}

interface CampCtx {
  today: string
  streak: number
  weather: CampWeather | null
  reduce: boolean
  go: (id: HitId) => void
}
const Ctx = createContext<CampCtx | null>(null)

/** Shared state for the camp canvas (hero background) and its quick links (inside the hero). */
export function CampProvider({
  today, streak: initialStreak, children,
}: { today: string; streak: number; children: React.ReactNode }) {
  const [streak, setStreak] = useState(initialStreak)
  const [weather, setWeather] = useState<CampWeather | null>(null)
  const [reduce, setReduce] = useState(false)

  useEffect(() => {
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)')
    setReduce(mq.matches)
    const on = () => setReduce(mq.matches)
    mq.addEventListener('change', on)
    return () => mq.removeEventListener('change', on)
  }, [])

  // Real weather (cached server-side for 10 min). Falls back to clear skies if it can't load.
  useEffect(() => {
    let alive = true
    const load = () =>
      fetch('/api/weather')
        .then(r => (r.ok ? r.json() : null))
        .then(w => { if (alive && w && typeof w.kind === 'string') setWeather(w) })
        .catch(() => {})
    load()
    const id = setInterval(load, 10 * 60 * 1000)
    return () => { alive = false; clearInterval(id) }
  }, [])

  // The roller announces the streak whenever it changes (e.g. right after you finish a quest).
  useEffect(() => {
    const on = (e: Event) => setStreak(Number((e as CustomEvent).detail) || 0)
    window.addEventListener('adv-streak', on)
    return () => window.removeEventListener('adv-streak', on)
  }, [])

  const value = useMemo<CampCtx>(() => ({
    today, streak, weather, reduce,
    go: (id: HitId) => {
      for (const el of (TARGETS[id] ?? []).map(i => document.getElementById(i))) {
        if (el) {
          el.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'start' })
          return
        }
      }
    },
  }), [today, streak, weather, reduce])

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>
}

function useCamp() {
  const c = useContext(Ctx)
  if (!c) throw new Error('Camp components must be inside <CampProvider>')
  return c
}

/**
 * The animated camp, drawn behind the hero content. Fills its (absolutely positioned) parent;
 * the scene is anchored to the bottom and extra sky is drawn above it when the hero is taller.
 */
export function CampCanvas() {
  const { today, streak, weather, reduce, go } = useCamp()
  const boxRef = useRef<HTMLDivElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const hoverRef = useRef<HitId | null>(null)
  const weatherRef = useRef<CampWeather | null>(null)
  const geomRef = useRef({ scale: 1, extra: 0 })

  const info = useMemo(() => ({
    sun: sunInfo(today),
    moon: moonInfo(today),
    month: Number(today.split('-')[1]),
  }), [today])

  useEffect(() => { weatherRef.current = weather }, [weather])

  useEffect(() => {
    const canvas = canvasRef.current
    const box = boxRef.current
    if (!canvas || !box) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return

    let cssW = 0
    let raf = 0
    let visible = true
    let last = 0
    const start = performance.now()

    const resize = () => {
      cssW = Math.max(280, Math.floor(box.clientWidth))
      const cssH = Math.max(120, Math.floor(box.clientHeight))
      const dpr = Math.min(2, window.devicePixelRatio || 1)
      canvas.width = Math.round(cssW * dpr)
      canvas.height = Math.round(cssH * dpr)
      const scale = (cssW / CAMP_W) * dpr
      // Scene is bottom-anchored: extra > 0 means more sky above it, < 0 means the top is cropped.
      geomRef.current = { scale, extra: canvas.height / scale - (CAMP_H - CAMP_CROP_BOTTOM) }
    }

    const paint = (now: number) => {
      const { scale, extra } = geomRef.current
      const compact = cssW < 560
      const sky = skyState(Date.now(), info.sun.sunrise.getTime(), info.sun.sunset.getTime(), 'auto')
      ctx.setTransform(scale, 0, 0, scale, 0, extra * scale)
      drawCamp(ctx, {
        t: reduce ? 4 : (now - start) / 1000,
        light: sky.light,
        warm: sky.warm,
        sunT: sky.sunT,
        moonIllum: info.moon.illumination,
        moonWaxing: info.moon.phase < 0.5,
        month: info.month,
        weather: weatherRef.current ?? undefined,
        streak,
        hover: hoverRef.current,
        fireLabel: streak > 0 ? `${streak}-DAY STREAK` : 'FINISH A QUEST TO STOKE IT',
        labelPx: compact ? 15 : 7,
        showLabels: !compact,
        extraTop: extra,
      })
    }

    const loop = (now: number) => {
      raf = requestAnimationFrame(loop)
      if (!visible || document.hidden) return
      if (now - last < 33) return // ~30 fps
      last = now
      paint(now)
    }

    resize()
    const ro = new ResizeObserver(() => { resize(); paint(performance.now()) })
    ro.observe(box)
    const io = new IntersectionObserver(([e]) => { visible = e.isIntersecting }, { threshold: 0 })
    io.observe(canvas)

    if (reduce) paint(performance.now())
    else raf = requestAnimationFrame(loop)

    // Reduced motion draws one still frame, so repaint on any change.
    ;(canvas as any).__repaint = () => { if (reduce) paint(performance.now()) }
    if (reduce) (canvas as any).__repaint()

    return () => {
      cancelAnimationFrame(raf)
      ro.disconnect()
      io.disconnect()
    }
  }, [info, streak, reduce, weather])

  const hitAt = (e: React.PointerEvent<HTMLCanvasElement>): CampHit | null => {
    const r = e.currentTarget.getBoundingClientRect()
    const { scale, extra } = geomRef.current
    const dpr = e.currentTarget.width / r.width
    const x = ((e.clientX - r.left) * dpr) / scale
    const y = ((e.clientY - r.top) * dpr) / scale - extra
    for (let i = CAMP_HITS.length - 1; i >= 0; i--) {
      const h = CAMP_HITS[i]
      if (x >= h.x && x <= h.x + h.w && y >= h.y && y <= h.y + h.h) return h
    }
    return null
  }

  return (
    <div ref={boxRef} style={{ position: 'absolute', inset: 0, zIndex: 0 }}>
      <canvas
        ref={canvasRef}
        role="img"
        aria-label="An illustrated campsite with a map table, a quest signpost, a lantern, a tent, a campfire and a journal on a stump. Use the quick links to navigate."
        style={{ width: '100%', height: '100%', display: 'block', touchAction: 'manipulation' }}
        onPointerMove={e => {
          const h = hitAt(e)
          const id = h ? h.id : null
          if (hoverRef.current !== id) {
            hoverRef.current = id
            e.currentTarget.style.cursor = h?.action ? 'pointer' : 'default'
            ;(e.currentTarget as any).__repaint?.()
          }
        }}
        onPointerLeave={e => { hoverRef.current = null; (e.currentTarget as any).__repaint?.() }}
        onClick={e => {
          const h = hitAt(e as unknown as React.PointerEvent<HTMLCanvasElement>)
          if (h?.action) go(h.id)
        }}
      />
      {/* Readability scrim for the hero text that sits over the sky. Never blocks the scene. */}
      <div
        aria-hidden
        style={{
          position: 'absolute', inset: 0, pointerEvents: 'none',
          background: 'linear-gradient(180deg, rgba(13,11,8,0.82) 0%, rgba(13,11,8,0.6) 38%, rgba(13,11,8,0) 66%)',
        }}
      />
    </div>
  )
}

/** Small always-available links (keyboard / screen reader / small-screen friendly). Lives inside the hero. */
export function CampLinks() {
  const { go } = useCamp()
  return (
    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 10 }}>
      <LinkBtn onClick={() => go('map')}>🗺 World Map</LinkBtn>
      <LinkBtn onClick={() => go('quests')}>📜 My Quests</LinkBtn>
      <LinkBtn onClick={() => go('log')}>📖 Adventure Log</LinkBtn>
    </div>
  )
}

function LinkBtn({ onClick, children }: { onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="body-text"
      style={{
        fontSize: 11, color: 'var(--text-2)', background: 'rgba(13,11,8,0.55)',
        border: '1px solid rgba(200,155,60,0.3)', borderRadius: 6, padding: '5px 10px', cursor: 'pointer',
      }}
    >
      {children}
    </button>
  )
}
