// Adventure Camp scene — pure Canvas 2D drawing, no DOM or asset dependencies, so it can be
// rendered to a PNG in Node for visual checks. Logical size is 800x340; callers scale the context.

export const CAMP_W = 800
export const CAMP_H = 340
const HORIZON = 212
/** The bottom of the scene is cropped by this many logical px (empty grass) so the hero can be shorter. */
export const CAMP_CROP_BOTTOM = 48

export type HitId = 'map' | 'quests' | 'log' | 'fire'

export interface CampHit {
  id: HitId
  label: string
  x: number
  y: number
  w: number
  h: number
  /** Clickable (vs. hover-only). */
  action: boolean
}

export const CAMP_HITS: CampHit[] = [
  { id: 'map',    label: 'WORLD MAP',    x: 50,  y: 198, w: 130, h: 66, action: true },
  { id: 'quests', label: 'QUEST BOARD',  x: 200, y: 146, w: 80,  h: 118, action: true },
  { id: 'fire',   label: 'CAMPFIRE',     x: 452, y: 196, w: 96,  h: 70,  action: false },
  { id: 'log',    label: 'ADVENTURE LOG', x: 684, y: 196, w: 78,  h: 68,  action: true },
]

export interface CampWeather {
  kind: 'clear' | 'cloudy' | 'fog' | 'rain' | 'storm' | 'snow'
  /** 0..1 */
  cloud: number
  /** 0..1 precipitation strength */
  intensity: number
  tempF?: number
}

export interface CampState {
  /** Seconds, drives all animation. */
  t: number
  /** 0 = deep night … 1 = full day. */
  light: number
  /** 0..1 sunrise/sunset glow strength. */
  warm: number
  /** Sun progress 0..1 across the day arc, or null at night. */
  sunT: number | null
  moonIllum: number
  moonWaxing: boolean
  month: number
  /** Current real weather. Omit for clear skies. */
  weather?: CampWeather
  streak: number
  hover: HitId | null
  /** Overrides the fire hover text, e.g. "3-DAY STREAK". */
  fireLabel?: string
  /** Label font size in logical px (raise on small screens). Default 7. */
  labelPx?: number
  /** Extra sky (logical px) to draw above the scene so it can fill a taller box. */
  extraTop?: number
  /** Draw the always-on object labels (turn off on small screens; hover labels still show). */
  showLabels?: boolean
}

// ── helpers ─────────────────────────────────────────────────────────────────
function rng(seed: number) {
  return () => {
    seed |= 0; seed = (seed + 0x6d2b79f5) | 0
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}
const hexToRgb = (h: string) => {
  const n = parseInt(h.slice(1), 16)
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255]
}
function mix(a: string, b: string, t: number): string {
  const x = hexToRgb(a), y = hexToRgb(b)
  const k = Math.max(0, Math.min(1, t))
  return `rgb(${Math.round(x[0] + (y[0] - x[0]) * k)},${Math.round(x[1] + (y[1] - x[1]) * k)},${Math.round(x[2] + (y[2] - x[2]) * k)})`
}
const clamp01 = (n: number) => Math.max(0, Math.min(1, n))
function mixHex(a: string, b: string, t: number): string {
  const x = hexToRgb(a), y = hexToRgb(b)
  const k = clamp01(t)
  const h = (i: number) => Math.round(x[i] + (y[i] - x[i]) * k).toString(16).padStart(2, '0')
  return `#${h(0)}${h(1)}${h(2)}`
}

// Static, seeded layout so the scene is identical every frame.
const R = rng(20260601)
const STARS = Array.from({ length: 80 }, () => ({
  x: R() * CAMP_W, y: R() * (HORIZON - 40), r: R() < 0.12 ? 1.6 : 0.9, p: R() * 6.28,
}))
const FAR = Array.from({ length: 22 }, (_, i) => ({ x: i * 40, h: 60 + R() * 55 }))
const NEAR = Array.from({ length: 17 }, (_, i) => ({ x: i * 52, h: 28 + R() * 42 }))
const CLOUDS = [
  { x: 60, y: 46, s: 1.0, v: 4 }, { x: 560, y: 36, s: 1.2, v: 5 },
  { x: 320, y: 78, s: 0.75, v: 3 }, { x: 740, y: 92, s: 0.6, v: 2.5 },
  { x: 180, y: 110, s: 1.1, v: 3.5 }, { x: 450, y: 118, s: 0.9, v: 4.5 },
  { x: 650, y: 66, s: 1.3, v: 3 }, { x: 10, y: 84, s: 0.8, v: 5 },
]
const RAIN = Array.from({ length: 170 }, () => ({ x: R() * (CAMP_W + 60), y: R() * 400, v: 340 + R() * 200, l: 9 + R() * 9 }))
const FIREFLIES = Array.from({ length: 18 }, () => ({
  x: 40 + R() * 720, y: 150 + R() * 110, a: 6 + R() * 14, p: R() * 6.28, sp: 0.4 + R() * 0.7,
}))
const FLAKES = Array.from({ length: 70 }, () => ({ x: R() * CAMP_W, y: R() * CAMP_H, v: 14 + R() * 22, d: R() * 6.28, r: 1 + R() * 1.6 }))
const TREES = [
  { x: 14, s: 1.45 }, { x: 78, s: 1.0 }, { x: 128, s: 0.8 },
  { x: 640, s: 0.8 }, { x: 716, s: 1.05 }, { x: 786, s: 1.5 },
]

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath()
  ctx.moveTo(x + r, y)
  ctx.lineTo(x + w - r, y)
  ctx.quadraticCurveTo(x + w, y, x + w, y + r)
  ctx.lineTo(x + w, y + h - r)
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h)
  ctx.lineTo(x + r, y + h)
  ctx.quadraticCurveTo(x, y + h, x, y + h - r)
  ctx.lineTo(x, y + r)
  ctx.quadraticCurveTo(x, y, x + r, y)
  ctx.closePath()
}

// ── time of day ──────────────────────────────────────────────────────────────
/** Derive light/warm/sun progress from the clock and today's sunrise/sunset. */
export function skyState(
  now: number, sunrise: number, sunset: number, mode: 'auto' | 'day' | 'night',
): { light: number; warm: number; sunT: number | null } {
  const min = 60000
  let light: number
  if (now < sunrise - 45 * min) light = 0
  else if (now < sunrise + 30 * min) light = (now - (sunrise - 45 * min)) / (75 * min)
  else if (now < sunset - 30 * min) light = 1
  else if (now < sunset + 60 * min) light = 1 - (now - (sunset - 30 * min)) / (90 * min)
  else light = 0
  let sunT: number | null = now >= sunrise && now <= sunset ? (now - sunrise) / (sunset - sunrise) : null
  if (mode === 'day') { light = 1; if (sunT === null) sunT = 0.45 }
  if (mode === 'night') { light = 0; sunT = null }
  const warm = light > 0 && light < 1 ? clamp01(1 - Math.abs(light - 0.5) * 2) : 0
  return { light: clamp01(light), warm, sunT }
}

// ── drawing ──────────────────────────────────────────────────────────────────
export function drawCamp(ctx: CanvasRenderingContext2D, s: CampState) {
  const { t, light } = s
  const dark = 1 - light
  const wx = s.weather ?? { kind: 'clear' as const, cloud: 0, intensity: 0 }
  const winter = wx.kind === 'snow' // snowy ground/trees only when it is actually snowing
  const wet = wx.kind === 'rain' || wx.kind === 'storm'
  const cloud = clamp01(wx.cloud)
  const october = s.month === 10
  const hover = s.hover
  const fscale = 1 + Math.min(s.streak, 10) * 0.07
  const extra = Math.max(0, s.extraTop ?? 0)

  ctx.save()
  ctx.clearRect(0, -extra, CAMP_W, CAMP_H + extra)

  // sky
  const sky = ctx.createLinearGradient(0, -extra, 0, HORIZON + 10)
  sky.addColorStop(0, mix('#05071a', '#3d86d6', light))
  sky.addColorStop(1, mix('#1b2145', '#bfe3f7', light))
  ctx.fillStyle = sky
  ctx.fillRect(0, -extra, CAMP_W, HORIZON + 10 + extra)
  if (s.warm > 0) {
    const g = ctx.createLinearGradient(0, HORIZON - 150, 0, HORIZON + 10)
    g.addColorStop(0, `rgba(160,70,150,${s.warm * 0.25})`)
    g.addColorStop(1, `rgba(255,140,60,${s.warm * 0.6})`)
    ctx.fillStyle = g
    ctx.fillRect(0, HORIZON - 150, CAMP_W, 160)
  }

  // stars
  if (dark > 0.05) {
    for (const st of STARS) {
      const a = Math.pow(dark, 1.3) * (0.55 + 0.45 * Math.sin(t * 1.3 + st.p)) * (1 - cloud * 0.9)
      ctx.fillStyle = `rgba(255,250,230,${a})`
      const sy = -extra + st.y * ((HORIZON - 40 + extra) / (HORIZON - 40))
      ctx.fillRect(st.x, sy, st.r, st.r)
    }
  }

  // sun
  if (s.sunT !== null && light > 0.05) {
    ctx.save()
    ctx.globalAlpha = 1 - cloud * 0.85
    const x = 60 + s.sunT * 680
    const y = HORIZON - 12 - Math.sin(s.sunT * Math.PI) * 150
    const glow = ctx.createRadialGradient(x, y, 4, x, y, 70)
    glow.addColorStop(0, `rgba(255,220,140,${0.5 * light})`)
    glow.addColorStop(1, 'rgba(255,220,140,0)')
    ctx.fillStyle = glow
    ctx.fillRect(x - 70, y - 70, 140, 140)
    ctx.fillStyle = mix('#ffb060', '#fff2c8', light)
    ctx.beginPath(); ctx.arc(x, y, 16, 0, Math.PI * 2); ctx.fill()
    ctx.restore()
  }

  // moon
  if (light < 0.85) {
    const cx = 690, cy = 62, r = 15
    ctx.save()
    ctx.globalAlpha = clamp01(1 - light * 1.2) * (1 - cloud * 0.7)
    const mg = ctx.createRadialGradient(cx, cy, r, cx, cy, r * 3)
    mg.addColorStop(0, 'rgba(220,230,255,0.25)')
    mg.addColorStop(1, 'rgba(220,230,255,0)')
    ctx.fillStyle = mg
    ctx.fillRect(cx - r * 3, cy - r * 3, r * 6, r * 6)
    ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.clip()
    ctx.fillStyle = '#e9edf7'
    ctx.fillRect(cx - r, cy - r, r * 2, r * 2)
    const shift = s.moonIllum * 2 * r
    ctx.fillStyle = 'rgba(14,18,40,0.93)'
    ctx.beginPath()
    ctx.arc(s.moonWaxing ? cx - shift : cx + shift, cy, r, 0, Math.PI * 2)
    ctx.fill()
    ctx.restore()
  }

  // clouds
  const grayT = clamp01(cloud * 0.8 + (wet ? 0.25 : 0))
  const cloudCol = mix(mixHex('#2a3052', '#ffffff', light), '#7d8591', grayT * 0.7)
  const cloudCount = 2 + Math.round(cloud * 6)
  for (let ci = 0; ci < cloudCount; ci++) {
    const c = { ...CLOUDS[ci], s: CLOUDS[ci].s * (1 + cloud * 0.45) }
    const x = ((c.x + t * c.v) % (CAMP_W + 200)) - 100
    ctx.globalAlpha = (0.12 + 0.5 * light) * (0.75 + 0.25 * cloud)
    ctx.fillStyle = cloudCol
    for (const [dx, dy, rx, ry] of [[0, 0, 34, 11], [-22, 4, 22, 9], [24, 3, 26, 9], [4, -7, 20, 9]] as const) {
      ctx.beginPath(); ctx.ellipse(x + dx * c.s, c.y + dy * c.s, rx * c.s, ry * c.s, 0, 0, Math.PI * 2); ctx.fill()
    }
  }
  ctx.globalAlpha = 1
  if (grayT > 0.02) {
    ctx.fillStyle = `rgba(96,104,118,${grayT * 0.5 * (0.35 + 0.65 * light)})`
    ctx.fillRect(0, -extra, CAMP_W, HORIZON + 10 + extra)
  }

  // mountains
  ctx.fillStyle = mix('#1a2147', '#7b93bd', light)
  ctx.beginPath(); ctx.moveTo(0, HORIZON)
  FAR.forEach(p => ctx.lineTo(p.x, HORIZON - p.h))
  ctx.lineTo(CAMP_W, HORIZON); ctx.closePath(); ctx.fill()
  if (winter) {
    ctx.fillStyle = `rgba(235,242,255,${0.35 + 0.3 * light})`
    FAR.forEach(p => { if (p.h > 95) { ctx.beginPath(); ctx.moveTo(p.x - 12, HORIZON - p.h + 16); ctx.lineTo(p.x, HORIZON - p.h); ctx.lineTo(p.x + 12, HORIZON - p.h + 16); ctx.closePath(); ctx.fill() } })
  }
  ctx.fillStyle = mix('#0f1d33', '#4c7a58', light)
  ctx.beginPath(); ctx.moveTo(0, HORIZON)
  NEAR.forEach(p => ctx.lineTo(p.x, HORIZON - p.h))
  ctx.lineTo(CAMP_W, HORIZON); ctx.closePath(); ctx.fill()

  // ground
  const gr = ctx.createLinearGradient(0, HORIZON, 0, CAMP_H)
  gr.addColorStop(0, mix('#0e2216', '#3f7a3a', light))
  gr.addColorStop(1, mix('#07120b', '#2a5a2a', light))
  ctx.fillStyle = gr
  ctx.fillRect(0, HORIZON, CAMP_W, CAMP_H - HORIZON)
  ctx.fillStyle = mix('#2a1f14', '#9b7a50', light)
  ctx.globalAlpha = 0.55
  ctx.beginPath(); ctx.ellipse(500, 270, 250, 38, 0, 0, Math.PI * 2); ctx.fill()
  ctx.globalAlpha = 1
  if (winter) {
    ctx.fillStyle = `rgba(232,240,255,${0.38 + 0.25 * light})`
    ctx.fillRect(0, HORIZON, CAMP_W, CAMP_H - HORIZON)
  }

  // pines
  for (const tr of TREES) {
    const base = HORIZON + 48
    const sc = tr.s
    ctx.fillStyle = mix('#1a120c', '#5b3d22', light)
    ctx.fillRect(tr.x - 4 * sc, base - 20 * sc, 8 * sc, 22 * sc)
    for (let i = 0; i < 4; i++) {
      const w = (34 - i * 6) * sc, y = base - 14 * sc - i * 24 * sc
      ctx.fillStyle = mix('#0a1d10', '#2b6a30', light - i * 0.05)
      ctx.beginPath(); ctx.moveTo(tr.x - w, y); ctx.lineTo(tr.x, y - 34 * sc); ctx.lineTo(tr.x + w, y); ctx.closePath(); ctx.fill()
      if (winter) {
        ctx.fillStyle = `rgba(240,246,255,${0.55 + 0.3 * light})`
        ctx.beginPath(); ctx.moveTo(tr.x - w * 0.55, y - 12 * sc); ctx.lineTo(tr.x, y - 34 * sc); ctx.lineTo(tr.x + w * 0.55, y - 12 * sc); ctx.closePath(); ctx.fill()
      }
    }
  }

  // ── objects ──
  const outline = (id: HitId, draw: () => void) => {
    if (hover === id) {
      ctx.save(); ctx.shadowColor = '#c89b3c'; ctx.shadowBlur = 14; draw(); ctx.restore()
    }
  }

  // map table
  {
    ctx.fillStyle = mix('#2a1a0e', '#5a3a1e', light)
    ctx.fillRect(66, 236, 7, 26); ctx.fillRect(158, 236, 7, 26)
    ctx.fillStyle = mix('#3a2412', '#7a5230', light)
    roundRect(ctx, 54, 224, 128, 14, 3); ctx.fill()
    ctx.fillStyle = mix('#8a7a54', '#efdca8', light)
    ctx.beginPath(); ctx.moveTo(72, 224); ctx.lineTo(168, 224); ctx.lineTo(160, 212); ctx.lineTo(80, 212); ctx.closePath(); ctx.fill()
    ctx.strokeStyle = mix('#5a3a1e', '#8a4a2a', light); ctx.lineWidth = 1.4; ctx.setLineDash([3, 3])
    ctx.beginPath(); ctx.moveTo(88, 220); ctx.quadraticCurveTo(110, 212, 126, 219); ctx.quadraticCurveTo(142, 224, 150, 215); ctx.stroke()
    ctx.setLineDash([])
    ctx.strokeStyle = '#b3322a'; ctx.lineWidth = 2
    ctx.beginPath(); ctx.moveTo(147, 213); ctx.lineTo(154, 220); ctx.moveTo(154, 213); ctx.lineTo(147, 220); ctx.stroke()
    // mug
    ctx.fillStyle = mix('#3a2a2a', '#c7b79a', light)
    ctx.fillRect(164, 214, 8, 9)
    outline('map', () => { ctx.strokeStyle = '#c89b3c'; ctx.lineWidth = 2; roundRect(ctx, 50, 206, 134, 58, 6); ctx.stroke() })
  }

  // signpost
  {
    ctx.fillStyle = mix('#2a1a0e', '#6a4424', light)
    ctx.fillRect(236, 152, 8, 112)
    const plank = (x: number, y: number, w: number, h: number, pointRight: boolean, col: string) => {
      ctx.fillStyle = col
      ctx.beginPath()
      if (pointRight) { ctx.moveTo(x, y); ctx.lineTo(x + w - 9, y); ctx.lineTo(x + w, y + h / 2); ctx.lineTo(x + w - 9, y + h); ctx.lineTo(x, y + h) }
      else { ctx.moveTo(x + w, y); ctx.lineTo(x + 9, y); ctx.lineTo(x, y + h / 2); ctx.lineTo(x + 9, y + h); ctx.lineTo(x + w, y + h) }
      ctx.closePath(); ctx.fill()
    }
    plank(204, 160, 72, 20, true, mix('#3a2412', '#9a6a3a', light))
    plank(212, 186, 56, 17, false, mix('#33200f', '#84582f', light))
    ctx.fillStyle = mix('#8a7a54', '#2a1608', light * 0.9 + 0.1)
    ctx.font = "6px 'Press Start 2P', monospace"; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'
    ctx.fillStyle = '#e8d9a8'; ctx.fillText('QUESTS', 236, 171)
    ctx.fillStyle = '#d6c690'; ctx.fillText('TRAIL', 240, 195)
    outline('quests', () => { ctx.strokeStyle = '#c89b3c'; ctx.lineWidth = 2; roundRect(ctx, 200, 152, 80, 112, 6); ctx.stroke() })
  }

  // lantern pole
  const lanternLit = light < 0.6
  {
    ctx.fillStyle = mix('#241810', '#5a3c22', light)
    ctx.fillRect(320, 142, 5, 122)
    ctx.fillRect(310, 142, 18, 4)
    ctx.strokeStyle = mix('#241810', '#3a2a1a', light); ctx.lineWidth = 1
    ctx.beginPath(); ctx.moveTo(312, 146); ctx.lineTo(312, 152); ctx.stroke()
    ctx.fillStyle = lanternLit ? '#ffd47a' : mix('#6a5a3a', '#c8b078', light)
    ctx.fillRect(306, 152, 13, 18)
    ctx.strokeStyle = '#2a1a0c'; ctx.lineWidth = 1.5; ctx.strokeRect(306, 152, 13, 18)
    ctx.fillStyle = '#2a1a0c'; ctx.fillRect(304, 149, 17, 4); ctx.fillRect(305, 170, 15, 3)
  }

  // tent
  {
    ctx.fillStyle = mix('#2a1a2a', '#a8483f', light)
    ctx.beginPath(); ctx.moveTo(346, 252); ctx.lineTo(400, 164); ctx.lineTo(454, 252); ctx.closePath(); ctx.fill()
    ctx.fillStyle = mix('#1e1220', '#8a3a33', light)
    ctx.beginPath(); ctx.moveTo(400, 164); ctx.lineTo(454, 252); ctx.lineTo(428, 252); ctx.closePath(); ctx.fill()
    ctx.fillStyle = mix('#0a0710', '#2a1410', 1 - dark * 0.6)
    ctx.beginPath(); ctx.moveTo(400, 178); ctx.lineTo(380, 252); ctx.lineTo(420, 252); ctx.closePath(); ctx.fill()
    ctx.strokeStyle = mix('#18101a', '#5a2420', light); ctx.lineWidth = 1.5
    ctx.beginPath(); ctx.moveTo(400, 164); ctx.lineTo(400, 150); ctx.stroke()
    ctx.fillStyle = '#c89b3c'
    ctx.beginPath(); ctx.moveTo(400, 150); ctx.lineTo(412, 154); ctx.lineTo(400, 158); ctx.closePath(); ctx.fill()
  }

  // log seat with a tin mug
  {
    ctx.fillStyle = mix('#2a1a0e', '#6a4424', light)
    roundRect(ctx, 566, 246, 86, 17, 7); ctx.fill()
    ctx.fillStyle = mix('#3a2412', '#8a5c30', light)
    ctx.beginPath(); ctx.ellipse(566, 254.5, 5, 8.5, 0, 0, Math.PI * 2); ctx.fill()
    ctx.fillStyle = mix('#3a3a44', '#b8bcc8', light * 0.7 + 0.3)
    ctx.fillRect(610, 236, 9, 10)
    ctx.strokeStyle = mix('#3a3a44', '#b8bcc8', light * 0.7 + 0.3); ctx.lineWidth = 1.5
    ctx.beginPath(); ctx.arc(620, 241, 3.5, -Math.PI / 2, Math.PI / 2); ctx.stroke()
  }

  // stump + journal
  {
    ctx.fillStyle = mix('#241810', '#5b3d22', light)
    ctx.fillRect(702, 240, 42, 24)
    ctx.fillStyle = mix('#3a2412', '#8a5c30', light)
    ctx.beginPath(); ctx.ellipse(723, 240, 22, 7, 0, 0, Math.PI * 2); ctx.fill()
    ctx.strokeStyle = mix('#241810', '#6a4424', light); ctx.lineWidth = 1
    ctx.beginPath(); ctx.ellipse(723, 240, 13, 4, 0, 0, Math.PI * 2); ctx.stroke()
    const page = mix('#8a8266', '#f1e6c4', light)
    ctx.fillStyle = page
    ctx.beginPath(); ctx.moveTo(723, 238); ctx.lineTo(700, 232); ctx.lineTo(702, 218); ctx.lineTo(723, 223); ctx.closePath(); ctx.fill()
    ctx.beginPath(); ctx.moveTo(723, 238); ctx.lineTo(746, 232); ctx.lineTo(744, 218); ctx.lineTo(723, 223); ctx.closePath(); ctx.fill()
    ctx.strokeStyle = mix('#4a4030', '#8a7a5a', light); ctx.lineWidth = 1
    for (let i = 0; i < 3; i++) {
      ctx.beginPath(); ctx.moveTo(706, 224 + i * 3); ctx.lineTo(719, 227 + i * 3); ctx.moveTo(740, 224 + i * 3); ctx.lineTo(727, 227 + i * 3); ctx.stroke()
    }
    ctx.strokeStyle = mix('#2a2a3a', '#d8d8e8', light); ctx.lineWidth = 1.5
    ctx.beginPath(); ctx.moveTo(747, 232); ctx.lineTo(758, 208); ctx.stroke()
    outline('log', () => { ctx.strokeStyle = '#c89b3c'; ctx.lineWidth = 2; roundRect(ctx, 686, 202, 76, 62, 6); ctx.stroke() })
  }

  // pumpkin (October)
  if (october) {
    ctx.fillStyle = mix('#7a3a0e', '#e8731a', light * 0.7 + 0.3)
    ctx.beginPath(); ctx.ellipse(190, 255, 13, 10, 0, 0, Math.PI * 2); ctx.fill()
    ctx.fillStyle = '#3a5a1e'; ctx.fillRect(188, 243, 4, 5)
  }

  // ── night tint (lights are drawn after this so they stay bright) ──
  if (dark > 0.02) {
    ctx.fillStyle = `rgba(4,7,26,${dark * 0.4})`
    ctx.fillRect(0, -extra, CAMP_W, CAMP_H + extra)
  }

  // lantern glow
  if (lanternLit) {
    const a = clamp01((0.6 - light) / 0.4) * (0.85 + 0.15 * Math.sin(t * 7))
    const lg = ctx.createRadialGradient(312, 162, 2, 312, 162, 60)
    lg.addColorStop(0, `rgba(255,205,110,${0.55 * a})`); lg.addColorStop(1, 'rgba(255,205,110,0)')
    ctx.fillStyle = lg; ctx.fillRect(250, 100, 124, 124)
    ctx.fillStyle = `rgba(255,214,130,${a})`; ctx.fillRect(307, 153, 11, 16)
  }
  // pumpkin glow
  if (october) {
    const a = clamp01(dark * 1.4)
    ctx.fillStyle = `rgba(255,200,60,${a})`
    ctx.beginPath(); ctx.moveTo(184, 252); ctx.lineTo(188, 247); ctx.lineTo(191, 252); ctx.closePath(); ctx.fill()
    ctx.beginPath(); ctx.moveTo(192, 252); ctx.lineTo(196, 247); ctx.lineTo(199, 252); ctx.closePath(); ctx.fill()
    ctx.fillRect(185, 256, 14, 2)
    ctx.fillStyle = mix('#2a1608', '#2a1608', 1)
    if (a < 0.2) { ctx.fillStyle = 'rgba(30,14,4,0.75)'; ctx.fillRect(185, 256, 14, 2) }
  }
  // tent glow
  if (dark > 0.15) {
    const a = clamp01(dark * 1.2)
    const tg = ctx.createLinearGradient(0, 178, 0, 252)
    tg.addColorStop(0, `rgba(255,170,70,${0.55 * a})`); tg.addColorStop(1, `rgba(255,120,40,${0.8 * a})`)
    ctx.fillStyle = tg
    ctx.beginPath(); ctx.moveTo(400, 180); ctx.lineTo(383, 252); ctx.lineTo(417, 252); ctx.closePath(); ctx.fill()
  }

  // ── campfire ──
  const fx = 500, fy = 258
  {
    const gl = 150 * fscale * (0.8 + 0.2 * light)
    ctx.save()
    ctx.globalCompositeOperation = 'lighter'
    const fg = ctx.createRadialGradient(fx, fy - 18, 4, fx, fy - 18, gl)
    const ga = (0.12 + 0.42 * dark) * (0.9 + 0.1 * Math.sin(t * 11))
    fg.addColorStop(0, `rgba(255,150,60,${ga})`); fg.addColorStop(1, 'rgba(255,150,60,0)')
    ctx.fillStyle = fg
    ctx.fillRect(fx - gl, fy - 18 - gl, gl * 2, gl * 2)
    ctx.restore()

    // stones
    ctx.fillStyle = mix('#2a2a30', '#8a8a90', light * 0.8 + 0.2)
    for (let i = 0; i < 9; i++) {
      const a = (i / 9) * Math.PI * 2
      ctx.beginPath(); ctx.ellipse(fx + Math.cos(a) * 30, fy + 2 + Math.sin(a) * 9, 5.5, 4, 0, 0, Math.PI * 2); ctx.fill()
    }
    // logs
    ctx.fillStyle = mix('#2a1a0e', '#5a3a1e', light * 0.5 + 0.5)
    ctx.save(); ctx.translate(fx, fy); ctx.rotate(0.35)
    roundRect(ctx, -26, -4, 52, 8, 4); ctx.fill(); ctx.restore()
    ctx.save(); ctx.translate(fx, fy); ctx.rotate(-0.35)
    roundRect(ctx, -26, -4, 52, 8, 4); ctx.fill(); ctx.restore()

    const flame = (h: number, w: number, col: string, ph: number) => {
      const hh = h * fscale * (1 + 0.09 * Math.sin(t * 9 + ph))
      const sway = 4 * Math.sin(t * 5 + ph * 2)
      ctx.fillStyle = col
      ctx.beginPath()
      ctx.moveTo(fx - w, fy - 2)
      ctx.quadraticCurveTo(fx - w * 1.1, fy - hh * 0.5, fx + sway, fy - hh)
      ctx.quadraticCurveTo(fx + w * 1.1, fy - hh * 0.5, fx + w, fy - 2)
      ctx.closePath(); ctx.fill()
    }
    flame(66, 20, '#e8501e', 0)
    flame(50, 14, '#ff9a2e', 1.3)
    flame(32, 8.5, '#ffe27a', 2.6)

    // embers
    for (let i = 0; i < 7; i++) {
      const ph = (t * 0.55 + i / 7) % 1
      ctx.fillStyle = `rgba(255,${150 + i * 12},60,${(1 - ph) * 0.9})`
      ctx.fillRect(fx + Math.sin(ph * 7 + i * 2) * 16 * (0.4 + ph), fy - 30 - ph * 70 * fscale, 1.8, 1.8)
    }
    // smoke
    for (let i = 0; i < 8; i++) {
      const ph = (t * 0.2 + i / 8) % 1
      ctx.fillStyle = `rgba(150,150,160,${(1 - ph) * 0.2 * (0.4 + 0.6 * light)})`
      ctx.beginPath()
      ctx.arc(fx + Math.sin(ph * 5 + i) * 8 + ph * 22, fy - 70 * fscale - ph * 80, 4 + ph * 14, 0, Math.PI * 2)
      ctx.fill()
    }
    if (hover === 'fire') {
      ctx.save(); ctx.shadowColor = '#c89b3c'; ctx.shadowBlur = 12
      ctx.strokeStyle = '#c89b3c'; ctx.lineWidth = 2; roundRect(ctx, 458, 190, 84, 76, 6); ctx.stroke(); ctx.restore()
    }
  }

  // fireflies
  if (!winter && !wet && wx.kind !== 'fog' && (wx.tempF ?? 75) > 55 && dark > 0.25) {
    for (const f of FIREFLIES) {
      const x = f.x + Math.sin(t * f.sp + f.p) * f.a
      const y = f.y + Math.cos(t * f.sp * 0.8 + f.p) * f.a * 0.6
      const a = clamp01((dark - 0.25) / 0.5) * (0.35 + 0.65 * Math.max(0, Math.sin(t * 2.2 + f.p * 3)))
      const g = ctx.createRadialGradient(x, y, 0, x, y, 8)
      g.addColorStop(0, `rgba(210,255,120,${a})`); g.addColorStop(1, 'rgba(210,255,120,0)')
      ctx.fillStyle = g; ctx.fillRect(x - 8, y - 8, 16, 16)
    }
  }

  // snow
  if (winter) {
    ctx.fillStyle = 'rgba(255,255,255,0.85)'
    for (const f of FLAKES) {
      const y = (f.y + t * f.v) % CAMP_H
      const x = f.x + Math.sin(t * 0.9 + f.d) * 10
      ctx.beginPath(); ctx.arc(x, y, f.r, 0, Math.PI * 2); ctx.fill()
    }
  }

  // rain / storm
  if (wet) {
    const n = Math.round(50 + wx.intensity * 120)
    ctx.strokeStyle = `rgba(190,205,230,${0.28 + 0.3 * light})`
    ctx.lineWidth = 1
    ctx.beginPath()
    for (let i = 0; i < n; i++) {
      const d = RAIN[i]
      const y = ((d.y + t * d.v) % (CAMP_H + extra + 20)) - extra
      const x = (d.x - (t * d.v * 0.18) % (CAMP_W + 60) + CAMP_W + 60) % (CAMP_W + 60) - 20
      ctx.moveTo(x, y); ctx.lineTo(x - d.l * 0.18, y + d.l)
    }
    ctx.stroke()
    ctx.fillStyle = 'rgba(20,30,50,0.12)'
    ctx.fillRect(0, HORIZON, CAMP_W, CAMP_H - HORIZON)
  }
  if (wx.kind === 'storm') {
    const cyc = t % 6.5
    const k = Math.floor(t / 6.5)
    let flash = 0
    if (cyc < 0.1) flash = 0.5
    else if (cyc < 0.22) flash = 0.12
    else if (cyc < 0.32) flash = 0.38 * (1 - (cyc - 0.22) / 0.1)
    if (flash > 0) {
      ctx.fillStyle = `rgba(235,240,255,${flash})`
      ctx.fillRect(0, -extra, CAMP_W, CAMP_H + extra)
      ctx.strokeStyle = `rgba(255,255,255,${Math.min(1, flash * 2.2)})`
      ctx.lineWidth = 2
      let bx = 110 + ((k * 137) % 560)
      let by = -extra
      ctx.beginPath(); ctx.moveTo(bx, by)
      while (by < HORIZON - 30) {
        by += 22 + ((k * 7 + Math.floor(by)) % 14)
        bx += ((Math.floor(by) * 13 + k * 29) % 31) - 15
        ctx.lineTo(bx, by)
      }
      ctx.stroke()
    }
  }
  if (wx.kind === 'fog') {
    const fg = ctx.createLinearGradient(0, HORIZON - 120, 0, CAMP_H)
    fg.addColorStop(0, 'rgba(200,205,215,0)')
    fg.addColorStop(0.45, `rgba(200,205,215,${0.3 + 0.2 * light})`)
    fg.addColorStop(1, `rgba(200,205,215,${0.12})`)
    ctx.fillStyle = fg
    ctx.fillRect(0, HORIZON - 120, CAMP_W, CAMP_H - HORIZON + 120)
    ctx.fillStyle = `rgba(190,196,208,${0.18 + 0.12 * light})`
    ctx.fillRect(0, -extra, CAMP_W, HORIZON + extra)
  }

  // ── labels ──
  const lp = s.labelPx ?? 7
  ctx.font = `${lp}px 'Press Start 2P', monospace`
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle'
  for (const h of CAMP_HITS) {
    const isHover = hover === h.id
    if (!isHover && (!h.action || s.showLabels === false)) continue
    const text = h.id === 'fire' && s.fireLabel ? s.fireLabel : h.label
    const cx = h.x + h.w / 2
    const cy = Math.max(lp + 7, h.y - lp - 5 - (isHover ? 3 : 0))
    const w = ctx.measureText(text).width + lp * 2
    ctx.globalAlpha = isHover ? 1 : 0.7
    ctx.fillStyle = 'rgba(13,13,20,0.82)'
    roundRect(ctx, cx - w / 2, cy - lp * 1.3, w, lp * 2.6, 5); ctx.fill()
    ctx.strokeStyle = isHover ? '#c89b3c' : 'rgba(96,88,72,0.8)'; ctx.lineWidth = 1; ctx.stroke()
    ctx.fillStyle = isHover ? '#c89b3c' : '#a09880'
    ctx.fillText(text, cx, cy + 0.5)
  }
  ctx.globalAlpha = 1
  ctx.restore()
}
