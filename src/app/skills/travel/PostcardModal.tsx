'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import { RARITY_META, type Adventure, type Rarity } from '@/lib/adventures'
import { drawPostcard, POSTCARD_H, POSTCARD_W, type PostcardData, type PostcardPhoto } from '@/lib/postcard'

const HEAD: React.CSSProperties = { fontFamily: "'Press Start 2P', monospace" }
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

export interface PostcardInfo {
  adv: Adventure
  rarity: string
  /** YYYY-MM-DD the quest was completed (Central). */
  day: string
  xp: number
  streak: number
  /** A data URL (just completed) or the owner-only photo endpoint. */
  photoSrc: string | null
}

function loadImage(src: string): Promise<PostcardPhoto | null> {
  return new Promise(resolve => {
    const img = new Image()
    img.onload = () => resolve({ img, w: img.naturalWidth, h: img.naturalHeight })
    img.onerror = () => resolve(null)
    img.src = src
  })
}

export default function PostcardModal({
  info, username, onClose,
}: { info: PostcardInfo; username: string; onClose: () => void }) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const [side, setSide] = useState<'front' | 'back'>('front')
  const [photo, setPhoto] = useState<PostcardPhoto | null>(null)
  const [ready, setReady] = useState(false)
  const [note, setNote] = useState<string | null>(null)

  const data = useMemo<PostcardData>(() => {
    const [y, m, d] = info.day.split('-').map(Number)
    const meta = RARITY_META[info.rarity as Rarity] ?? RARITY_META.common
    return {
      title: info.adv.title,
      emoji: info.adv.emoji,
      rarityLabel: meta.label,
      rarityColor: meta.color,
      dateText: `${MONTHS[m - 1]} ${d}, ${y}`,
      dateShort: `${MONTHS[m - 1].toUpperCase()} ${d} ${y}`,
      username,
      xp: info.xp,
      streak: info.streak,
      tasks: info.adv.tasks ?? [],
      desc: info.adv.desc,
    }
  }, [info, username])

  // Load the photo and the pixel font once, then draw.
  useEffect(() => {
    let live = true
    ;(async () => {
      try { await document.fonts.load("22px 'Press Start 2P'") } catch {}
      try { await document.fonts.load('600 24px Inter') } catch {}
      const p = info.photoSrc ? await loadImage(info.photoSrc) : null
      if (!live) return
      setPhoto(p)
      setReady(true)
    })()
    return () => { live = false }
  }, [info.photoSrc])

  useEffect(() => {
    if (!ready || !canvasRef.current) return
    const ctx = canvasRef.current.getContext('2d')
    if (ctx) drawPostcard(ctx, side, data, photo)
  }, [ready, side, data, photo])

  // Esc to close + stop the page behind from scrolling.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    document.addEventListener('keydown', onKey)
    const prev = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => { document.removeEventListener('keydown', onKey); document.body.style.overflow = prev }
  }, [onClose])

  function toBlob(): Promise<Blob | null> {
    return new Promise(resolve => canvasRef.current ? canvasRef.current.toBlob(b => resolve(b), 'image/png') : resolve(null))
  }

  async function download() {
    const blob = await toBlob()
    if (!blob) { setNote('Could not save the image.'); return }
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `postcard-${info.adv.id}-${side}.png`
    document.body.appendChild(a)
    a.click()
    a.remove()
    setTimeout(() => URL.revokeObjectURL(url), 2000)
  }

  async function share() {
    const blob = await toBlob()
    if (!blob) return
    const file = new File([blob], `postcard-${info.adv.id}.png`, { type: 'image/png' })
    const nav = navigator as Navigator & { canShare?: (d: ShareData) => boolean }
    try {
      if (nav.canShare?.({ files: [file] })) {
        await navigator.share({ files: [file], title: `Greetings from ${info.adv.title}` })
      } else {
        await download()
        setNote('Sharing is not available here, so the postcard was saved instead.')
      }
    } catch { /* cancelled */ }
  }

  const canShare = typeof navigator !== 'undefined' && 'share' in navigator

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Postcard from ${info.adv.title}`}
      onMouseDown={e => { if (e.target === e.currentTarget) onClose() }}
      style={{
        position: 'fixed', inset: 0, zIndex: 1000, background: 'rgba(5,4,10,0.82)',
        display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16, overflowY: 'auto',
      }}
    >
      <div style={{ width: '100%', maxWidth: 820, display: 'flex', flexDirection: 'column', gap: 12 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <span style={{ ...HEAD, fontSize: 10, color: 'var(--gold)', flex: 1, lineHeight: 1.6 }}>✉ Your postcard</span>
          <button className="osrs-btn" onClick={onClose} aria-label="Close postcard"
            style={{ background: 'transparent', border: '1px solid var(--border)', color: 'var(--text-2)' }}>
            ✕ Close
          </button>
        </div>

        <div style={{ position: 'relative', width: '100%', aspectRatio: `${POSTCARD_W} / ${POSTCARD_H}`, borderRadius: 10, overflow: 'hidden', boxShadow: '0 12px 48px rgba(0,0,0,0.6)', background: '#f1e6c8' }}>
          <canvas
            ref={canvasRef}
            width={POSTCARD_W}
            height={POSTCARD_H}
            aria-label={side === 'front' ? 'Front of the postcard' : 'Back of the postcard'}
            style={{ width: '100%', height: '100%', display: 'block' }}
          />
          {!ready && (
            <div className="body-text" style={{ position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#6b5a33', fontSize: 14 }}>
              Printing your postcard…
            </div>
          )}
        </div>

        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button className="osrs-btn" onClick={() => setSide(s => (s === 'front' ? 'back' : 'front'))}>
            🔄 Flip to {side === 'front' ? 'back' : 'front'}
          </button>
          <button className="osrs-btn" onClick={download} disabled={!ready}>⬇ Download</button>
          {canShare && (
            <button className="osrs-btn" onClick={share} disabled={!ready}
              style={{ background: 'transparent', border: '1px solid var(--border)', color: 'var(--text-2)' }}>
              📤 Share
            </button>
          )}
        </div>
        {note && <p className="body-text" role="status" style={{ fontSize: 12, color: 'var(--gold)', margin: 0 }}>{note}</p>}
      </div>
    </div>
  )
}
