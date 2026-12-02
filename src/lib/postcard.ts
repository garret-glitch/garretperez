// Postcard for a completed adventure. Pure canvas drawing (no DOM), so it can be rendered in the
// browser for the user and in Node (@napi-rs/canvas) to eyeball the layout.
//   front: the quest photo with a big "Greetings from ..." caption
//   back:  handwritten note, stamp + postmark, address lines

export const POSTCARD_W = 1200
export const POSTCARD_H = 800

export interface PostcardData {
  title: string
  emoji: string
  rarityLabel: string
  rarityColor: string
  /** "Dec 1, 2026" */
  dateText: string
  /** "DEC 1 2026" for the postmark */
  dateShort: string
  username: string
  xp: number
  streak: number
  tasks: string[]
  desc: string
}

export interface PostcardPhoto { img: CanvasImageSource; w: number; h: number }

type Ctx = CanvasRenderingContext2D

const HEAD = "'Press Start 2P', monospace"
const BODY = "Inter, 'Segoe UI', system-ui, sans-serif"
const HAND = "'Segoe Script', 'Brush Script MT', 'Comic Sans MS', cursive"

function rr(ctx: Ctx, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath()
  ctx.moveTo(x + r, y)
  ctx.arcTo(x + w, y, x + w, y + h, r)
  ctx.arcTo(x + w, y + h, x, y + h, r)
  ctx.arcTo(x, y + h, x, y, r)
  ctx.arcTo(x, y, x + w, y, r)
  ctx.closePath()
}

/** Greedy word-wrap. */
function wrap(ctx: Ctx, text: string, maxW: number): string[] {
  const words = text.split(/\s+/).filter(Boolean)
  const lines: string[] = []
  let cur = ''
  for (const w of words) {
    const t = cur ? `${cur} ${w}` : w
    if (ctx.measureText(t).width <= maxW || !cur) cur = t
    else { lines.push(cur); cur = w }
  }
  if (cur) lines.push(cur)
  return lines
}

/** Largest font size (<= max) at which `text` wraps into <= maxLines lines of width maxW. */
function fitLines(ctx: Ctx, text: string, font: (px: number) => string, maxPx: number, minPx: number, maxW: number, maxLines: number) {
  for (let px = maxPx; px >= minPx; px -= 2) {
    ctx.font = font(px)
    const lines = wrap(ctx, text, maxW)
    if (lines.length <= maxLines && lines.every(l => ctx.measureText(l).width <= maxW)) return { px, lines }
  }
  ctx.font = font(minPx)
  return { px: minPx, lines: wrap(ctx, text, maxW).slice(0, maxLines) }
}

function coverImage(ctx: Ctx, p: PostcardPhoto, x: number, y: number, w: number, h: number) {
  const s = Math.max(w / p.w, h / p.h)
  const dw = p.w * s
  const dh = p.h * s
  ctx.drawImage(p.img, x + (w - dw) / 2, y + (h - dh) / 2, dw, dh)
}

function paper(ctx: Ctx) {
  const g = ctx.createLinearGradient(0, 0, POSTCARD_W, POSTCARD_H)
  g.addColorStop(0, '#f6edd6')
  g.addColorStop(1, '#eadcb9')
  ctx.fillStyle = g
  ctx.fillRect(0, 0, POSTCARD_W, POSTCARD_H)
}

// ── Front ─────────────────────────────────────────────────────────────────────
function drawFront(ctx: Ctx, d: PostcardData, photo: PostcardPhoto | null) {
  paper(ctx)
  const X = 44, Y = 44, W = POSTCARD_W - 88, H = POSTCARD_H - 88

  ctx.save()
  rr(ctx, X, Y, W, H, 8)
  ctx.clip()
  if (photo) {
    coverImage(ctx, photo, X, Y, W, H)
  } else {
    const g = ctx.createLinearGradient(0, Y, 0, Y + H)
    g.addColorStop(0, '#2a1b4d'); g.addColorStop(0.55, '#c0563d'); g.addColorStop(1, '#f2a948')
    ctx.fillStyle = g
    ctx.fillRect(X, Y, W, H)
  }
  // Warm vintage tint + vignette
  ctx.fillStyle = 'rgba(255,190,110,0.10)'
  ctx.fillRect(X, Y, W, H)
  const v = ctx.createRadialGradient(X + W / 2, Y + H / 2, H * 0.35, X + W / 2, Y + H / 2, H * 0.95)
  v.addColorStop(0, 'rgba(0,0,0,0)')
  v.addColorStop(1, 'rgba(0,0,0,0.42)')
  ctx.fillStyle = v
  ctx.fillRect(X, Y, W, H)
  // Caption gradient
  const cg = ctx.createLinearGradient(0, Y + H * 0.45, 0, Y + H)
  cg.addColorStop(0, 'rgba(10,8,20,0)')
  cg.addColorStop(1, 'rgba(10,8,20,0.82)')
  ctx.fillStyle = cg
  ctx.fillRect(X, Y + H * 0.45, W, H * 0.55)
  ctx.restore()

  // Frame line
  ctx.strokeStyle = 'rgba(80,55,20,0.55)'
  ctx.lineWidth = 3
  rr(ctx, X, Y, W, H, 8)
  ctx.stroke()

  // Top-left tag
  ctx.font = `14px ${HEAD}`
  const tag = '★ ADVENTURE LOG ★'
  const tw = ctx.measureText(tag).width
  ctx.fillStyle = 'rgba(10,8,20,0.7)'
  rr(ctx, X + 24, Y + 24, tw + 36, 40, 8)
  ctx.fill()
  ctx.fillStyle = '#f0d898'
  ctx.textBaseline = 'middle'
  ctx.textAlign = 'left'
  ctx.fillText(tag, X + 42, Y + 45)

  // Emoji badge, top-right
  const bx = X + W - 96, by = Y + 96
  ctx.beginPath()
  ctx.arc(bx, by, 66, 0, Math.PI * 2)
  ctx.fillStyle = 'rgba(10,8,20,0.72)'
  ctx.fill()
  ctx.lineWidth = 6
  ctx.strokeStyle = d.rarityColor
  ctx.stroke()
  ctx.font = `62px ${BODY}`
  ctx.fillStyle = '#fff'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText(d.emoji, bx, by + 4)

  // "Greetings from" + title
  ctx.textAlign = 'left'
  ctx.textBaseline = 'alphabetic'
  const left = X + 44
  const maxW = W - 88
  ctx.lineJoin = 'round'

  // Title is anchored to the bottom; "GREETINGS FROM" sits above however tall the title turns out
  // (the pixel font is much wider than a fallback font, so never use fixed offsets).
  const fit = fitLines(ctx, d.title.toUpperCase(), px => `${px}px ${HEAD}`, 54, 24, maxW, 2)
  const lh = fit.px * 1.4
  const lastBase = Y + H - 112
  const firstBase = lastBase - (fit.lines.length - 1) * lh
  fit.lines.forEach((ln, i) => {
    const y = firstBase + i * lh
    ctx.font = `${fit.px}px ${HEAD}`
    ctx.lineWidth = 12
    ctx.strokeStyle = 'rgba(15,10,30,0.92)'
    ctx.strokeText(ln, left, y)
    ctx.fillStyle = '#fff7e0'
    ctx.fillText(ln, left, y)
  })

  const greetBase = firstBase - fit.px - 22
  ctx.font = `22px ${HEAD}`
  ctx.lineWidth = 8
  ctx.strokeStyle = 'rgba(15,10,30,0.9)'
  ctx.strokeText('GREETINGS FROM', left, greetBase)
  ctx.fillStyle = '#ffe08a'
  ctx.fillText('GREETINGS FROM', left, greetBase)

  // Rarity underline + date / explorer line
  ctx.fillStyle = d.rarityColor
  ctx.fillRect(left, Y + H - 78, 150, 6)
  ctx.font = `600 24px ${BODY}`
  ctx.fillStyle = '#f3e7c8'
  ctx.fillText(`${d.dateText}  ·  ${d.username}  ·  ${d.rarityLabel}`, left, Y + H - 40)
}

// ── Back ──────────────────────────────────────────────────────────────────────
function perforatedStamp(ctx: Ctx, x: number, y: number, w: number, h: number, d: PostcardData) {
  // Paper with perforated edge
  ctx.fillStyle = '#fdf7e6'
  ctx.fillRect(x, y, w, h)
  ctx.fillStyle = '#eadcb9' // background colour punches the holes
  const step = 14
  for (let i = 0; i <= w; i += step) {
    ctx.beginPath(); ctx.arc(x + i, y, 5, 0, Math.PI * 2); ctx.fill()
    ctx.beginPath(); ctx.arc(x + i, y + h, 5, 0, Math.PI * 2); ctx.fill()
  }
  for (let j = 0; j <= h; j += step) {
    ctx.beginPath(); ctx.arc(x, y + j, 5, 0, Math.PI * 2); ctx.fill()
    ctx.beginPath(); ctx.arc(x + w, y + j, 5, 0, Math.PI * 2); ctx.fill()
  }
  // Art
  const ix = x + 14, iy = y + 14, iw = w - 28, ih = h - 28
  const g = ctx.createLinearGradient(0, iy, 0, iy + ih)
  g.addColorStop(0, '#20143f')
  g.addColorStop(0.6, d.rarityColor)
  g.addColorStop(1, '#f2a948')
  ctx.fillStyle = g
  ctx.fillRect(ix, iy, iw, ih)
  ctx.strokeStyle = 'rgba(255,255,255,0.6)'
  ctx.lineWidth = 2
  ctx.strokeRect(ix + 5, iy + 5, iw - 10, ih - 10)
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.font = `64px ${BODY}`
  ctx.fillStyle = '#fff'
  ctx.fillText(d.emoji, x + w / 2, y + h / 2 - 14)
  ctx.font = `10px ${HEAD}`
  ctx.fillStyle = '#fff7e0'
  ctx.fillText('ADVENTURE', x + w / 2, iy + ih - 40)
  ctx.font = `13px ${HEAD}`
  ctx.fillText(`${d.xp} XP`, x + w / 2, iy + ih - 18)
}

function postmark(ctx: Ctx, cx: number, cy: number, d: PostcardData) {
  ctx.save()
  ctx.translate(cx, cy)
  ctx.rotate(-0.2)
  ctx.strokeStyle = 'rgba(40,30,60,0.62)'
  ctx.fillStyle = 'rgba(40,30,60,0.68)'
  ctx.lineWidth = 4
  ctx.beginPath(); ctx.arc(0, 0, 82, 0, Math.PI * 2); ctx.stroke()
  ctx.lineWidth = 2
  ctx.beginPath(); ctx.arc(0, 0, 68, 0, Math.PI * 2); ctx.stroke()
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.font = `700 15px ${BODY}`
  ctx.fillText('PEARLAND  TX', 0, -26)
  ctx.font = `700 20px ${BODY}`
  ctx.fillText(d.dateShort, 0, 4)
  ctx.font = `700 13px ${BODY}`
  ctx.fillText('★ COMPLETED ★', 0, 32)
  ctx.restore()
  // Cancellation waves
  ctx.save()
  ctx.strokeStyle = 'rgba(40,30,60,0.5)'
  ctx.lineWidth = 3
  for (let k = 0; k < 4; k++) {
    ctx.beginPath()
    const y0 = cy - 36 + k * 24
    for (let x = cx + 70; x <= cx + 250; x += 4) {
      const y = y0 + Math.sin((x - cx) / 9 + k) * 6
      if (x === cx + 70) ctx.moveTo(x, y)
      else ctx.lineTo(x, y)
    }
    ctx.stroke()
  }
  ctx.restore()
}

function drawBack(ctx: Ctx, d: PostcardData) {
  paper(ctx)
  // Inner border
  ctx.strokeStyle = 'rgba(120,95,50,0.55)'
  ctx.lineWidth = 3
  rr(ctx, 26, 26, POSTCARD_W - 52, POSTCARD_H - 52, 10)
  ctx.stroke()

  // Centre divider (dashed)
  ctx.setLineDash([10, 9])
  ctx.strokeStyle = 'rgba(120,95,50,0.6)'
  ctx.lineWidth = 3
  ctx.beginPath(); ctx.moveTo(640, 70); ctx.lineTo(640, POSTCARD_H - 70); ctx.stroke()
  ctx.setLineDash([])

  // Left: note on ruled lines
  const L = 76, R = 600
  ctx.font = `14px ${HEAD}`
  ctx.fillStyle = 'rgba(120,95,50,0.9)'
  ctx.textAlign = 'left'
  ctx.textBaseline = 'alphabetic'
  ctx.fillText('ADVENTURE LOG', L, 92)

  ctx.strokeStyle = 'rgba(70,95,150,0.22)'
  ctx.lineWidth = 2
  const LH = 48
  for (let y = 150; y < POSTCARD_H - 80; y += LH) {
    ctx.beginPath(); ctx.moveTo(L, y + 10); ctx.lineTo(R, y + 10); ctx.stroke()
  }

  ctx.fillStyle = '#2b2a4a'
  let y = 150
  const line = (text: string, px = 32) => {
    ctx.font = `${px}px ${HAND}`
    for (const ln of wrap(ctx, text, R - L)) {
      ctx.fillText(ln, L, y)
      y += LH
    }
  }
  line('Dear future me,')
  line(`Today I finished`)
  const t = fitLines(ctx, `${d.title}.`, px => `${px}px ${HAND}`, 36, 24, R - L, 2)
  ctx.font = `${t.px}px ${HAND}`
  ctx.fillStyle = '#7a3b12'
  for (const ln of t.lines) { ctx.fillText(ln, L, y); y += LH }
  ctx.fillStyle = '#2b2a4a'
  for (const task of d.tasks.slice(0, 3)) {
    if (y > POSTCARD_H - 220) break
    line(`✓ ${task}`, 28)
  }
  if (y < POSTCARD_H - 230) line(`It was ${d.rarityLabel.toLowerCase()}. Worth it.`, 30)
  ctx.font = `30px ${HAND}`
  ctx.fillText(d.streak > 1 ? `${d.streak}-day streak and counting!` : 'More soon!', L, Math.max(y, POSTCARD_H - 150))
  const sign = `— ${d.username}`
  const signFit = fitLines(ctx, sign, px => `${px}px ${HAND}`, 30, 18, R - L, 1)
  ctx.font = `${signFit.px}px ${HAND}`
  ctx.fillText(sign, Math.max(L, Math.min(L + 220, R - ctx.measureText(sign).width)), Math.max(y, POSTCARD_H - 150) + LH)

  // Right: stamp, postmark, address
  perforatedStamp(ctx, 930, 70, 190, 230, d)
  postmark(ctx, 862, 160, d)

  ctx.strokeStyle = 'rgba(70,60,40,0.55)'
  ctx.lineWidth = 2
  const AX = 690, AR = 1130
  ctx.fillStyle = '#2b2a4a'
  ctx.font = `34px ${HAND}`
  ctx.textAlign = 'left'
  ;[
    `Future ${d.username}`,
    'Somewhere out there',
    'garretperez.com',
  ].forEach((txt, i) => {
    const ly = 470 + i * 70
    ctx.beginPath(); ctx.moveTo(AX, ly + 12); ctx.lineTo(AR, ly + 12); ctx.stroke()
    const fit = fitLines(ctx, txt, px => `${px}px ${HAND}`, 34, 18, AR - AX - 16, 1)
    ctx.font = `${fit.px}px ${HAND}`
    ctx.fillText(fit.lines[0] ?? txt, AX + 8, ly)
  })

  // Rarity seal
  ctx.font = `13px ${HEAD}`
  ctx.fillStyle = d.rarityColor
  ctx.textAlign = 'right'
  ctx.fillText(`★ ${d.rarityLabel.toUpperCase()} ★`, AR, POSTCARD_H - 76)
}

export function drawPostcard(ctx: Ctx, side: 'front' | 'back', d: PostcardData, photo: PostcardPhoto | null) {
  ctx.save()
  ctx.clearRect(0, 0, POSTCARD_W, POSTCARD_H)
  if (side === 'front') drawFront(ctx, d, photo)
  else drawBack(ctx, d)
  ctx.restore()
}
