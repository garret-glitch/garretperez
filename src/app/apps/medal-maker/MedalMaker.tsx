'use client'

import { useEffect, useRef, useState } from 'react'

// ---------- geometry (mm) ----------
const S = 10 // render px per mm
const DOWN = 3 // STL grid = 0.3 mm per cell
const COIN_R = 50
const COIN_D = 100
const BASE_H = 2.0
const RAISE_H = 2.6
const LOOP_OUTER = 10
const LOOP_INNER = 4.5
const LOOP_OVERLAP = 5
const RIM_OUTER = COIN_R - 1.2
const RIM_INNER = COIN_R - 4.4
const ARC_R = 40
const MARGIN = 1
const W_MM = COIN_D + 2 * MARGIN
const H_MM = COIN_D + (2 * LOOP_OUTER - LOOP_OVERLAP) + 2 * MARGIN
const W = Math.round(W_MM * S)
const H = Math.round(H_MM * S)
const CX = W_MM / 2
const LOOP_CY = MARGIN + LOOP_OUTER
const COIN_CY = LOOP_CY + LOOP_OUTER - LOOP_OVERLAP + COIN_R

const MONTHS = ['JANUARY', 'FEBRUARY', 'MARCH', 'APRIL', 'MAY', 'JUNE', 'JULY', 'AUGUST', 'SEPTEMBER', 'OCTOBER', 'NOVEMBER', 'DECEMBER']

const mm = (v: number) => v * S
type Ctx = CanvasRenderingContext2D

// ---------- drawing helpers ----------
function disk(ctx: Ctx, x: number, y: number, r: number) {
  ctx.beginPath()
  ctx.arc(mm(x), mm(y), mm(r), 0, Math.PI * 2)
  ctx.fill()
}
function annulus(ctx: Ctx, x: number, y: number, ro: number, ri: number) {
  ctx.beginPath()
  ctx.arc(mm(x), mm(y), mm(ro), 0, Math.PI * 2)
  ctx.arc(mm(x), mm(y), mm(ri), 0, Math.PI * 2, true)
  ctx.fill('evenodd')
}
function arcText(ctx: Ctx, text: string, cxm: number, cym: number, r: number, centerDeg: number, fontPx: number, inward: boolean) {
  ctx.font = 'bold ' + fontPx + 'px Arial, sans-serif'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  const rp = mm(r)
  const track = 0.6
  const chars = Array.from(text)
  const angs = chars.map((ch) => (ctx.measureText(ch).width / rp) * 180 / Math.PI + track)
  const total = angs.reduce((a, b) => a + b, 0)
  let a = inward ? centerDeg - total / 2 : centerDeg + total / 2
  const dir = inward ? 1 : -1
  for (let i = 0; i < chars.length; i++) {
    const mid = a + (dir * angs[i]) / 2
    const rad = (mid * Math.PI) / 180
    const x = mm(cxm) + rp * Math.cos(rad)
    const y = mm(cym) - rp * Math.sin(rad)
    ctx.save()
    ctx.translate(x, y)
    ctx.rotate(inward ? (-(mid + 90) * Math.PI) / 180 : (-(mid - 90) * Math.PI) / 180)
    ctx.fillText(chars[i], 0, 0)
    ctx.restore()
    a += dir * angs[i]
  }
}
function fittedArcPx(ctx: Ctx, text: string, r: number, maxDeg: number, startMm: number, minMm: number) {
  const rp = mm(r)
  const track = 0.6
  let size = startMm
  while (size > minMm) {
    ctx.font = 'bold ' + mm(size) + 'px Arial, sans-serif'
    const total = Array.from(text).reduce((a, ch) => a + (ctx.measureText(ch).width / rp) * 180 / Math.PI + track, 0)
    if (total <= maxDeg) return size
    size -= 0.25
  }
  return minMm
}
function fittedPx(ctx: Ctx, text: string, family: string, maxWmm: number, startMm: number, minMm: number) {
  let size = startMm
  while (size > minMm) {
    ctx.font = 'bold ' + mm(size) + 'px ' + family
    if (ctx.measureText(text).width <= mm(maxWmm)) return size
    size -= 0.25
  }
  return minMm
}
function centerText(ctx: Ctx, text: string, family: string, sizeMm: number, cyMm: number) {
  ctx.font = 'bold ' + mm(sizeMm) + 'px ' + family
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText(text, mm(CX), mm(cyMm))
}
function star(ctx: Ctx, xm: number, ym: number, R: number, tiltDeg: number) {
  ctx.save()
  ctx.translate(mm(xm), mm(ym))
  ctx.rotate((tiltDeg * Math.PI) / 180)
  ctx.beginPath()
  for (let i = 0; i < 10; i++) {
    const rad = i % 2 === 0 ? R : R * 0.42
    const ang = -Math.PI / 2 + (i * Math.PI) / 5
    const x = mm(rad * Math.cos(ang))
    const y = mm(rad * Math.sin(ang))
    if (i) ctx.lineTo(x, y)
    else ctx.moveTo(x, y)
  }
  ctx.closePath()
  ctx.fill()
  ctx.restore()
}

function makeCanvas() {
  const c = document.createElement('canvas')
  c.width = W
  c.height = H
  return c
}

// ---------- STL export ----------
function buildHeightmap(baseC: HTMLCanvasElement, detC: HTMLCanvasElement) {
  const bA = baseC.getContext('2d')!.getImageData(0, 0, W, H).data
  const dA = detC.getContext('2d')!.getImageData(0, 0, W, H).data
  const gw = Math.floor(W / DOWN)
  const gh = Math.floor(H / DOWN)
  const hm = new Float32Array(gw * gh)
  const half = (DOWN * DOWN) / 2
  for (let gy = 0; gy < gh; gy++) {
    for (let gx = 0; gx < gw; gx++) {
      let sb = 0
      let sd = 0
      for (let yy = 0; yy < DOWN; yy++) {
        let row = ((gy * DOWN + yy) * W + gx * DOWN) * 4 + 3
        for (let xx = 0; xx < DOWN; xx++) {
          if (bA[row] > 127) sb++
          if (dA[row] > 127) sd++
          row += 4
        }
      }
      if (sb > half) hm[gy * gw + gx] = sd > half ? RAISE_H : BASE_H
    }
  }
  return { hm, gw, gh }
}

function makeSTL(baseC: HTMLCanvasElement, detC: HTMLCanvasElement) {
  const { hm, gw, gh } = buildHeightmap(baseC, detC)
  const g = DOWN / S
  const hAt = (x: number, y: number) => (x < 0 || y < 0 || x >= gw || y >= gh ? 0 : hm[y * gw + x])

  let nSolid = 0
  let nWalls = 0
  for (let y = 0; y < gh; y++)
    for (let x = 0; x < gw; x++) {
      if (hAt(x, y) > 0) nSolid++
      if (hAt(x, y) !== hAt(x - 1, y)) nWalls++
      if (hAt(x, y) !== hAt(x, y - 1)) nWalls++
    }
  for (let y = 0; y < gh; y++) if (hAt(gw - 1, y) > 0) nWalls++
  for (let x = 0; x < gw; x++) if (hAt(x, gh - 1) > 0) nWalls++

  const nt = nSolid * 4 + nWalls * 2
  const buf = new ArrayBuffer(84 + nt * 50)
  const dv = new DataView(buf)
  dv.setUint32(80, nt, true)
  let off = 84
  const ox = (gw * g) / 2
  const oy = (gh * g) / 2
  function tri(ax: number, ay: number, az: number, bx: number, by: number, bz: number, cx2: number, cy2: number, cz: number) {
    off += 12
    dv.setFloat32(off, ax - ox, true); dv.setFloat32(off + 4, ay - oy, true); dv.setFloat32(off + 8, az, true); off += 12
    dv.setFloat32(off, bx - ox, true); dv.setFloat32(off + 4, by - oy, true); dv.setFloat32(off + 8, bz, true); off += 12
    dv.setFloat32(off, cx2 - ox, true); dv.setFloat32(off + 4, cy2 - oy, true); dv.setFloat32(off + 8, cz, true); off += 12
    off += 2
  }
  for (let y = 0; y < gh; y++) {
    for (let x = 0; x < gw; x++) {
      const z = hAt(x, y)
      const x0 = x * g, x1 = (x + 1) * g, y0 = (gh - y) * g, y1 = (gh - y - 1) * g
      if (z > 0) {
        tri(x0, y1, z, x1, y1, z, x1, y0, z)
        tri(x0, y1, z, x1, y0, z, x0, y0, z)
        tri(x0, y1, 0, x1, y0, 0, x1, y1, 0)
        tri(x0, y1, 0, x0, y0, 0, x1, y0, 0)
      }
      const zl = hAt(x - 1, y)
      if (z !== zl) {
        const lo = Math.min(z, zl), hi = Math.max(z, zl)
        tri(x0, y0, lo, x0, y1, lo, x0, y1, hi)
        tri(x0, y0, lo, x0, y1, hi, x0, y0, hi)
      }
      const zt = hAt(x, y - 1)
      if (z !== zt) {
        const lo = Math.min(z, zt), hi = Math.max(z, zt)
        tri(x0, y0, lo, x1, y0, lo, x1, y0, hi)
        tri(x0, y0, lo, x1, y0, hi, x0, y0, hi)
      }
    }
  }
  for (let y = 0; y < gh; y++) {
    const z = hAt(gw - 1, y)
    if (z > 0) {
      const x1 = gw * g, y0 = (gh - y) * g, y1 = (gh - y - 1) * g
      tri(x1, y0, 0, x1, y1, 0, x1, y1, z)
      tri(x1, y0, 0, x1, y1, z, x1, y0, z)
    }
  }
  for (let x = 0; x < gw; x++) {
    const z = hAt(x, gh - 1)
    if (z > 0) {
      const y1 = 0, x0 = x * g, x1 = (x + 1) * g
      tri(x0, y1, 0, x1, y1, 0, x1, y1, z)
      tri(x0, y1, 0, x1, y1, z, x0, y1, z)
    }
  }
  return buf
}

// ---------- component ----------
export default function MedalMaker() {
  const [title, setTitle] = useState('Team Member')
  const [name, setName] = useState('Alex Johnson')
  const [month, setMonth] = useState('JULY')
  const [org, setOrg] = useState('Your Company')
  const [year, setYear] = useState('2026')
  const [fitNote, setFitNote] = useState('')
  const [status, setStatus] = useState('')
  const [busy, setBusy] = useState(false)

  const previewRef = useRef<HTMLCanvasElement>(null)
  const baseRef = useRef<HTMLCanvasElement | null>(null)
  const detRef = useRef<HTMLCanvasElement | null>(null)

  function render() {
    const prev = previewRef.current
    if (!prev) return
    if (!baseRef.current) baseRef.current = makeCanvas()
    if (!detRef.current) detRef.current = makeCanvas()
    const baseC = baseRef.current
    const detC = detRef.current

    const t = title.toUpperCase().trim() || 'TEAM MEMBER'
    const n = name.toUpperCase().trim()
    const o = org.toUpperCase().trim()
    const y = year || '2026'

    const b = baseC.getContext('2d')!
    b.clearRect(0, 0, W, H)
    b.fillStyle = '#fff'
    disk(b, CX, COIN_CY, COIN_R)
    disk(b, CX, LOOP_CY, LOOP_OUTER)
    b.globalCompositeOperation = 'destination-out'
    disk(b, CX, LOOP_CY, LOOP_INNER)
    b.globalCompositeOperation = 'source-over'

    const d = detC.getContext('2d')!
    d.clearRect(0, 0, W, H)
    d.fillStyle = '#fff'
    annulus(d, CX, COIN_CY, RIM_OUTER, RIM_INNER)
    annulus(d, CX, LOOP_CY, LOOP_OUTER - 1.0, LOOP_INNER + 1.0)
    const titleSize = fittedArcPx(d, t, ARC_R, 160, 8.2, 4.5)
    arcText(d, t, CX, COIN_CY, ARC_R, 90, mm(titleSize), false)
    arcText(d, 'OF THE MONTH', CX, COIN_CY, ARC_R, 270, mm(8.2), true)
    star(d, CX - 6.0, COIN_CY - 29.5, 4.2, -12)
    star(d, CX, COIN_CY - 30.5, 5.0, 0)
    star(d, CX + 6.0, COIN_CY - 29.5, 4.2, 12)

    const serif = 'Georgia, "Times New Roman", serif'
    const cond = '"Arial Narrow", Arial, sans-serif'
    const monthSize = fittedPx(d, month, serif, 62, 17, 8)
    centerText(d, month, serif, monthSize, COIN_CY - 14)

    if (n) {
      const ns = fittedPx(d, n, cond, 72, 12, 6)
      centerText(d, n, cond, ns, COIN_CY + 3)
      setFitNote('Name prints at ' + ns.toFixed(1) + ' mm tall')
    } else {
      setFitNote('Enter a name to place it on the medal')
    }

    const footer = (o ? o + ' • ' : '') + y
    const fs = fittedPx(d, footer, 'Arial, sans-serif', 62, 6, 3.5)
    centerText(d, footer, 'Arial, sans-serif', fs, COIN_CY + 17.5)

    // preview composite
    const p = prev.getContext('2d')!
    p.clearRect(0, 0, W, H)
    p.save()
    p.drawImage(baseC, 0, 0)
    p.globalCompositeOperation = 'source-in'
    p.fillStyle = '#2D2D3C'
    p.fillRect(0, 0, W, H)
    p.restore()
    const tmp = makeCanvas()
    const tc = tmp.getContext('2d')!
    tc.drawImage(detC, 0, 0)
    tc.globalCompositeOperation = 'source-in'
    tc.fillStyle = '#D8AF45'
    tc.fillRect(0, 0, W, H)
    tc.globalCompositeOperation = 'destination-in'
    tc.drawImage(baseC, 0, 0)
    p.drawImage(tmp, 0, 0)
  }

  useEffect(() => {
    const id = setTimeout(render, 120)
    return () => clearTimeout(id)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [title, name, month, org, year])

  function download() {
    setBusy(true)
    setStatus('Building STL…')
    setTimeout(() => {
      try {
        render()
        const buf = makeSTL(baseRef.current!, detRef.current!)
        const fname =
          ((org.trim() ? org.trim() + '_' : '') + 'MEDAL_' + month + '_' + year + '_' + (name.toUpperCase().trim() || 'medal')).replace(/[^A-Z0-9_]+/gi, '_') + '.stl'
        const blob = new Blob([buf], { type: 'model/stl' })
        const a = document.createElement('a')
        a.href = URL.createObjectURL(blob)
        a.download = fname
        a.click()
        URL.revokeObjectURL(a.href)
        setStatus('Saved ' + fname)
      } catch {
        setStatus('Something went wrong building the STL — try again.')
      } finally {
        setBusy(false)
      }
    }, 30)
  }

  const labelStyle: React.CSSProperties = {
    display: 'block', fontSize: 11, color: 'var(--text-3)', letterSpacing: '0.06em',
    textTransform: 'uppercase', margin: '14px 0 6px', fontWeight: 600,
  }

  return (
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 300px), 1fr))', gap: 24, alignItems: 'start' }}>
      <div className="rp-card" style={{ padding: 22, minWidth: 0 }}>
        <h2 style={{ fontFamily: "'Press Start 2P', monospace", fontSize: 10, color: 'var(--gold)', marginBottom: 6 }}>
          This month&apos;s winner
        </h2>

        <label htmlFor="mm-title" style={labelStyle} className="body-text">Job title</label>
        <input id="mm-title" className="osrs-input body-text" value={title} maxLength={34} autoComplete="off" onChange={(e) => setTitle(e.target.value)} style={{ width: '100%' }} />

        <label htmlFor="mm-name" style={labelStyle} className="body-text">Winner&apos;s name</label>
        <input id="mm-name" className="osrs-input body-text" value={name} maxLength={30} autoComplete="off" onChange={(e) => setName(e.target.value)} style={{ width: '100%' }} />
        <div className="body-text" style={{ fontSize: 12, color: 'var(--text-3)', marginTop: 6 }}>{fitNote}</div>

        <label htmlFor="mm-month" style={labelStyle} className="body-text">Month</label>
        <select id="mm-month" className="osrs-input body-text" value={month} onChange={(e) => setMonth(e.target.value)} style={{ width: '100%' }}>
          {MONTHS.map((m) => <option key={m}>{m}</option>)}
        </select>

        <label htmlFor="mm-org" style={labelStyle} className="body-text">Organization (bottom line)</label>
        <input id="mm-org" className="osrs-input body-text" value={org} maxLength={20} autoComplete="off" onChange={(e) => setOrg(e.target.value)} style={{ width: '100%' }} />

        <label htmlFor="mm-year" style={labelStyle} className="body-text">Year</label>
        <input id="mm-year" type="number" min={2020} max={2099} className="osrs-input body-text" value={year} onChange={(e) => setYear(e.target.value)} style={{ width: '100%' }} />

        <button className="osrs-btn" onClick={download} disabled={busy} style={{ width: '100%', marginTop: 22, padding: '14px 10px', fontSize: 10, opacity: busy ? 0.6 : 1 }}>
          Download STL
        </button>
        <div className="body-text" style={{ fontSize: 13, color: 'var(--gold)', minHeight: 18, marginTop: 8 }}>{status}</div>

        <div className="body-text" style={{ marginTop: 18, paddingTop: 16, borderTop: '1px solid var(--border)', fontSize: 13, color: 'var(--text-2)', lineHeight: 1.65 }}>
          <strong style={{ color: 'var(--text-1)' }}>Print settings</strong><br />
          100&thinsp;mm medal &middot; flat side down &middot; no supports<br />
          0.2&thinsp;mm layers &middot; 13 layers total (base 2.0&thinsp;mm, relief +0.6&thinsp;mm)<br />
          <strong style={{ color: 'var(--text-1)' }}>Swap filament at layer 11</strong> for two-tone
        </div>
      </div>

      <div className="rp-card" style={{ padding: 22, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 12, minWidth: 0 }}>
        <canvas
          ref={previewRef}
          width={W}
          height={H}
          aria-label="Medal preview"
          style={{ width: '100%', maxWidth: 440, height: 'auto', filter: 'drop-shadow(0 14px 26px rgba(0,0,0,.45))' }}
        />
        <div className="body-text" style={{ fontSize: 12, color: 'var(--text-3)' }}>Two-tone print preview &mdash; updates as you type</div>
      </div>
    </div>
  )
}
