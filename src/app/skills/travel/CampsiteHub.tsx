'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import {
  CAMP_HITS, CAMP_H, CAMP_W, drawCamp, skyState,
  type CampHit, type HitId,
} from '@/lib/camp-scene'
import { moonInfo, sunInfo } from '@/lib/sun'

type SkyMode = 'auto' | 'day' | 'night'
const HEAD: React.CSSProperties = { fontFamily: "'Press Start 2P', monospace" }

/** Where each clickable object takes you on the page. */
const TARGETS: Partial<Record<HitId, string[]>> = {
  map: ['adv-map'],
  quests: ['adv-quests', 'adv-roller'],
  roll: ['adv-roller'],
  log: ['adv-log'],
}

interface Props {
  today: string
  streak: number
}

export default function CampsiteHub({ today, streak: initialStreak }: Props) {
  const [streak, setStreak] = useState(initialStreak)
  const wrapRef = useRef<HTMLDivElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const hoverRef = useRef<HitId | null>(null)
  const modeRef = useRef<SkyMode>('auto')
  const [mode, setMode] = useState<SkyMode>('auto')
  const [reduce, setReduce] = useState(false)

  const info = useMemo(() => {
    const sun = sunInfo(today)
    const moon = moonInfo(today)
    return { sun, moon, month: Number(today.split('-')[1]) }
  }, [today])

  useEffect(() => { modeRef.current = mode }, [mode])

  // The roller announces the streak whenever it changes (e.g. right after you finish a quest).
  useEffect(() => {
    const on = (e: Event) => setStreak(Number((e as CustomEvent).detail) || 0)
    window.addEventListener('adv-streak', on)
    return () => window.removeEventListener('adv-streak', on)
  }, [])

  useEffect(() => {
    const canvas = canvasRef.current
    const wrap = wrapRef.current
    if (!canvas || !wrap) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return

    const mq = window.matchMedia('(prefers-reduced-motion: reduce)')
    setReduce(mq.matches)

    let width = 0
    let raf = 0
    let visible = true
    let last = 0
    const start = performance.now()

    const resize = () => {
      const w = Math.max(280, Math.floor(wrap.clientWidth))
      const dpr = Math.min(2, window.devicePixelRatio || 1)
      width = w
      canvas.width = Math.round(w * dpr)
      canvas.height = Math.round((w * CAMP_H) / CAMP_W * dpr)
      canvas.style.height = `${(w * CAMP_H) / CAMP_W}px`
    }

    const paint = (now: number) => {
      const scale = canvas.width / CAMP_W
      const compact = width < 560
      const sky = skyState(Date.now(), info.sun.sunrise.getTime(), info.sun.sunset.getTime(), modeRef.current)
      ctx.setTransform(scale, 0, 0, scale, 0, 0)
      drawCamp(ctx, {
        t: mq.matches ? 4 : (now - start) / 1000,
        light: sky.light,
        warm: sky.warm,
        sunT: sky.sunT,
        moonIllum: info.moon.illumination,
        moonWaxing: info.moon.phase < 0.5,
        month: info.month,
        streak,
        hover: hoverRef.current,
        fireLabel: streak > 0 ? `${streak}-DAY STREAK` : 'FINISH A QUEST TO STOKE IT',
        labelPx: compact ? 15 : 7,
        showLabels: !compact,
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
    ro.observe(wrap)
    const io = new IntersectionObserver(([e]) => { visible = e.isIntersecting }, { threshold: 0 })
    io.observe(canvas)

    if (mq.matches) paint(performance.now())
    else raf = requestAnimationFrame(loop)

    // Reduced motion draws one still frame, so repaint on any change.
    const repaint = () => { if (mq.matches) paint(performance.now()) }
    const onMq = () => { setReduce(mq.matches); if (mq.matches) cancelAnimationFrame(raf); else raf = requestAnimationFrame(loop); repaint() }
    mq.addEventListener('change', onMq)
    ;(canvas as any).__repaint = repaint

    return () => {
      cancelAnimationFrame(raf)
      ro.disconnect()
      io.disconnect()
      mq.removeEventListener('change', onMq)
    }
  }, [info, streak])

  // Repaint the still frame when the sky mode changes (reduced motion only).
  useEffect(() => { (canvasRef.current as any)?.__repaint?.() }, [mode])

  const hitAt = (e: React.PointerEvent<HTMLCanvasElement>): CampHit | null => {
    const r = e.currentTarget.getBoundingClientRect()
    const x = ((e.clientX - r.left) / r.width) * CAMP_W
    const y = ((e.clientY - r.top) / r.height) * CAMP_H
    for (let i = CAMP_HITS.length - 1; i >= 0; i--) {
      const h = CAMP_HITS[i]
      if (x >= h.x && x <= h.x + h.w && y >= h.y && y <= h.y + h.h) return h
    }
    return null
  }

  const go = (id: HitId) => {
    if (id === 'sky') {
      setMode(m => (m === 'auto' ? 'day' : m === 'day' ? 'night' : 'auto'))
      return
    }
    const ids = TARGETS[id]
    if (!ids) return
    for (const el of ids.map(i => document.getElementById(i))) {
      if (el) {
        el.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'start' })
        return
      }
    }
  }

  const modeLabel = mode === 'auto' ? 'Sky: Auto' : mode === 'day' ? 'Sky: Day' : 'Sky: Night'

  return (
    <div className="rp-card" style={{ padding: 0, borderRadius: 16, overflow: 'hidden' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '14px 18px 10px', flexWrap: 'wrap' }}>
        <span style={{ fontSize: 20 }}>⛺</span>
        <h2 style={{ ...HEAD, fontSize: 10, color: 'var(--text-1)', margin: 0, flex: 1 }}>Adventure Camp</h2>
        <span className="body-text" style={{ fontSize: 11, color: 'var(--text-3)' }}>
          Tap an object to get started
        </span>
      </div>

      <div ref={wrapRef} style={{ width: '100%', lineHeight: 0 }}>
        <canvas
          ref={canvasRef}
          role="img"
          aria-label="An illustrated campsite with a map table, a quest signpost, a lantern, a tent, a campfire, a D20 on a log and a journal on a stump. Use the buttons below to navigate."
          style={{ width: '100%', display: 'block', touchAction: 'manipulation' }}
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
      </div>

      {/* Always-available buttons: keyboard, screen readers, and small screens */}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, padding: '12px 18px 16px' }}>
        <HubButton onClick={() => go('map')}>🗺 World Map</HubButton>
        <HubButton onClick={() => go('quests')}>📜 My Quests</HubButton>
        <HubButton onClick={() => go('roll')}>🎲 Roll for Adventure</HubButton>
        <HubButton onClick={() => go('log')}>📖 Adventure Log</HubButton>
        <HubButton onClick={() => go('sky')}>🌗 {modeLabel}</HubButton>
      </div>
    </div>
  )
}

function HubButton({ onClick, children }: { onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="body-text"
      style={{
        fontSize: 12, color: 'var(--text-2)', background: 'rgba(0,0,0,0.25)',
        border: '1px solid var(--border)', borderRadius: 8, padding: '7px 12px', cursor: 'pointer',
      }}
    >
      {children}
    </button>
  )
}
