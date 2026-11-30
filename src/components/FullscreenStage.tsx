'use client'
import React, { useCallback, useEffect, useRef, useState } from 'react'

type Props = {
  children: React.ReactNode | ((fs: boolean) => React.ReactNode)
  /** 'fit'   — children is just the play area: it is sized to the largest box of `aspect` that fits the screen.
   *  'scale' — children is a card (header + play area): laid out at `baseWidth`, then scaled to fit. */
  mode?: 'fit' | 'scale'
  aspect?: number          // fit: width / height of the children
  maxWidth?: number        // fit: cap on the fitted width
  baseWidth?: number       // scale: the layout width the children are designed for
  /** Rendered only while fullscreen, pinned to the screen (unscaled) — e.g. a D-pad. */
  controls?: React.ReactNode
  /** On touch devices, go fullscreen the first time the player taps a button (e.g. Play). */
  autoEnterOnTouch?: boolean
  /** Only auto-enter when the tapped button's label passes this test (default: any button). */
  autoEnterWhen?: (label: string) => boolean
}

type FsDoc = Document & { webkitFullscreenElement?: Element; webkitExitFullscreen?: () => void }
type FsEl = HTMLDivElement & { webkitRequestFullscreen?: () => Promise<void> }

/**
 * Fullscreen for canvas games on every device. Uses the native Fullscreen API where it exists and a
 * fixed full-viewport overlay where it doesn't (iPhone Safari), so the play area gets the whole screen.
 */
export default function FullscreenStage({
  children, mode = 'fit', aspect = 1.5, maxWidth = 1400, baseWidth = 560, controls, autoEnterOnTouch = true, autoEnterWhen,
}: Props) {
  const wrapRef = useRef<HTMLDivElement>(null)
  const innerRef = useRef<HTMLDivElement>(null)
  const [native, setNative] = useState(false)
  const [pseudo, setPseudo] = useState(false)
  const [vp, setVp] = useState({ w: 0, h: 0 })
  const [innerH, setInnerH] = useState(0)
  const [isTouch, setIsTouch] = useState(false)
  const userExited = useRef(false)
  const fs = native || pseudo

  useEffect(() => {
    setIsTouch(window.matchMedia?.('(pointer: coarse)').matches || navigator.maxTouchPoints > 0)
  }, [])

  // track native fullscreen state
  useEffect(() => {
    const onChange = () => {
      const d = document as FsDoc
      setNative((d.fullscreenElement ?? d.webkitFullscreenElement) === wrapRef.current)
    }
    document.addEventListener('fullscreenchange', onChange)
    document.addEventListener('webkitfullscreenchange', onChange)
    return () => {
      document.removeEventListener('fullscreenchange', onChange)
      document.removeEventListener('webkitfullscreenchange', onChange)
    }
  }, [])

  // measure the visible viewport while fullscreen
  useEffect(() => {
    if (!fs) return
    const measure = () => {
      const vv = window.visualViewport
      setVp({ w: vv?.width ?? window.innerWidth, h: vv?.height ?? window.innerHeight })
    }
    measure()
    window.addEventListener('resize', measure)
    window.addEventListener('orientationchange', measure)
    window.visualViewport?.addEventListener('resize', measure)
    return () => {
      window.removeEventListener('resize', measure)
      window.removeEventListener('orientationchange', measure)
      window.visualViewport?.removeEventListener('resize', measure)
    }
  }, [fs])

  // scale mode: remember the children's natural (unscaled) height
  useEffect(() => {
    const el = innerRef.current
    if (!el || mode !== 'scale') return
    const ro = new ResizeObserver(() => setInnerH(el.offsetHeight))
    ro.observe(el)
    setInnerH(el.offsetHeight)
    return () => ro.disconnect()
  }, [mode, fs])

  // lock page scroll behind the CSS-fullscreen overlay
  useEffect(() => {
    if (!fs) return
    const prev = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => { document.body.style.overflow = prev }
  }, [fs])

  const exit = useCallback((byUser = true) => {
    if (byUser) userExited.current = true
    const d = document as FsDoc
    if (d.fullscreenElement || d.webkitFullscreenElement) {
      try { Promise.resolve(d.exitFullscreen?.() ?? d.webkitExitFullscreen?.()).catch(() => {}) } catch {}
    }
    setPseudo(false)
    try { window.screen.orientation?.unlock?.() } catch {}
  }, [])

  const enter = useCallback(() => {
    const el = wrapRef.current as FsEl | null
    if (!el) return
    const req = el.requestFullscreen?.bind(el) ?? el.webkitRequestFullscreen?.bind(el)
    if (!req) { setPseudo(true); return }
    try {
      Promise.resolve(req())
        .then(() => { try { (window.screen.orientation as any)?.lock?.('landscape')?.catch?.(() => {}) } catch {} })
        .catch(() => setPseudo(true))
    } catch { setPseudo(true) }
  }, [])

  // leave fullscreen when the player navigates away
  useEffect(() => () => { exit(false) }, [exit])

  // Escape closes the CSS-fullscreen overlay (native fullscreen handles Esc itself)
  useEffect(() => {
    if (!pseudo) return
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') exit() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [pseudo, exit])

  const body = typeof children === 'function' ? children(fs) : children

  // ── sizing while fullscreen ──
  let innerStyle: React.CSSProperties = {}
  if (fs && vp.w > 0) {
    if (mode === 'fit') {
      const w = Math.floor(Math.min(vp.w, vp.h * aspect, maxWidth))
      innerStyle = { width: w, flexShrink: 0 }
    } else {
      const s = Math.min(vp.w / baseWidth, innerH > 0 ? vp.h / innerH : 1, 3)
      innerStyle = { width: baseWidth, flexShrink: 0, transform: `scale(${s})`, transformOrigin: 'center center' }
    }
  }
  const portrait = fs && vp.h > vp.w
  const wantsLandscape = mode === 'fit' ? aspect > 1.2 : true

  return (
    <div
      ref={wrapRef}
      onClickCapture={e => {
        if (!autoEnterOnTouch || fs || userExited.current || !isTouch) return
        const btn = (e.target as HTMLElement).closest?.('button')
        if (btn && !btn.hasAttribute('data-fs-toggle') && (!autoEnterWhen || autoEnterWhen(btn.textContent ?? ''))) enter()
      }}
      style={fs
        ? { position: 'fixed', inset: 0, zIndex: 9999, background: '#000', overflow: 'hidden',
            display: 'flex', alignItems: 'center', justifyContent: 'center', overscrollBehavior: 'contain' }
        : { position: 'relative', width: '100%' }}
    >
      {!fs && (
        <div style={{ display: 'flex', justifyContent: 'flex-end', marginBottom: 6 }}>
          <button
            data-fs-toggle
            onClick={() => { userExited.current = false; enter() }}
            aria-label="Play fullscreen"
            style={{
              background: 'rgba(14,14,26,0.9)', border: '1px solid #2a2820', color: '#c89b3c',
              borderRadius: 6, padding: '8px 12px', fontSize: 9, fontFamily: '"Press Start 2P", monospace',
              cursor: 'pointer', touchAction: 'manipulation', minHeight: 36,
            }}
          >
            ⛶ Fullscreen
          </button>
        </div>
      )}

      <div ref={innerRef} style={innerStyle}>{body}</div>

      {fs && (
        <>
          <button
            data-fs-toggle
            onClick={() => exit()}
            aria-label="Exit fullscreen"
            style={{
              position: 'absolute', top: 'max(8px, env(safe-area-inset-top))', right: 'max(8px, env(safe-area-inset-right))', zIndex: 20,
              width: 40, height: 40, borderRadius: 8, padding: 0, fontSize: 18, lineHeight: 1,
              background: 'rgba(8,8,20,0.75)', border: '1px solid rgba(200,155,60,0.55)', color: '#C89B3C',
              cursor: 'pointer', touchAction: 'manipulation',
            }}
          >
            ✕
          </button>
          {portrait && isTouch && wantsLandscape && (
            <div aria-live="polite" style={{
              position: 'absolute', top: 'max(14px, env(safe-area-inset-top))', left: '50%', transform: 'translateX(-50%)',
              zIndex: 20, padding: '6px 12px', borderRadius: 999, pointerEvents: 'none', whiteSpace: 'nowrap',
              background: 'rgba(8,8,20,0.85)', border: '1px solid rgba(200,155,60,0.55)', color: '#C89B3C',
              fontSize: 9, fontFamily: '"Press Start 2P", monospace',
            }}>
              ↻ Rotate for a bigger view
            </div>
          )}
          {controls}
        </>
      )}
    </div>
  )
}
