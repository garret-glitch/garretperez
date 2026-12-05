// Boss Hunter app icon: a horned boss skull with burning eyes over a crossed sword + arrow.
// Drawn in the 108-unit adaptive-icon grid (safe zone = centre 66 units).
// usage (needs @napi-rs/canvas: npm i --no-save @napi-rs/canvas):
//   node icon.mjs preview | node icon.mjs export android/app/src/main/res | node icon.mjs store store/icon-512.png
// minSdk 26: the adaptive icon (mipmap-anydpi/ic_launcher.xml) is always used, so only its layers are exported.
import { createCanvas } from '@napi-rs/canvas'
import { writeFileSync, mkdirSync } from 'node:fs'

function bg(ctx) {
  const g = ctx.createRadialGradient(54, 50, 0, 54, 54, 78)
  g.addColorStop(0, '#4a1a3c'); g.addColorStop(0.42, '#22102e'); g.addColorStop(1, '#07040d')
  ctx.fillStyle = g; ctx.fillRect(0, 0, 108, 108)
  // ember glow rising from below
  const e = ctx.createRadialGradient(54, 96, 0, 54, 96, 46)
  e.addColorStop(0, 'rgba(255,110,30,0.38)'); e.addColorStop(1, 'rgba(255,110,30,0)')
  ctx.fillStyle = e; ctx.fillRect(0, 0, 108, 108)
  // drifting embers (fixed seed)
  let s = 7; const r = () => (s = (s * 16807) % 2147483647) / 2147483647
  for (let i = 0; i < 26; i++) {
    const x = 8 + r() * 92, y = 30 + r() * 74, rad = 0.35 + r() * 0.8
    ctx.fillStyle = `rgba(255,${150 + Math.floor(r() * 80)},70,${0.25 + r() * 0.45})`
    ctx.beginPath(); ctx.arc(x, y, rad, 0, Math.PI * 2); ctx.fill()
  }
}

function weapons(ctx, mono) {
  const ink = mono ? '#fff' : null
  // ── sword: bottom-left → top-right ──
  ctx.save(); ctx.translate(54, 54); ctx.rotate(Math.PI / 4)
  // blade (points up = toward top-right after rotation)
  ctx.beginPath(); ctx.moveTo(-3.6, 12); ctx.lineTo(-3.6, -31); ctx.lineTo(0, -40); ctx.lineTo(3.6, -31); ctx.lineTo(3.6, 12); ctx.closePath()
  if (ink) ctx.fillStyle = ink
  else { const b = ctx.createLinearGradient(-3, 0, 3, 0); b.addColorStop(0, '#8c97a8'); b.addColorStop(0.5, '#f4f7fb'); b.addColorStop(1, '#6d7788'); ctx.fillStyle = b }
  ctx.fill()
  if (!mono) { ctx.strokeStyle = '#1b1410'; ctx.lineWidth = 1.1; ctx.stroke(); ctx.strokeStyle = 'rgba(60,70,90,0.55)'; ctx.lineWidth = 0.7; ctx.beginPath(); ctx.moveTo(0, -33); ctx.lineTo(0, 10); ctx.stroke() }
  // crossguard, grip, pommel
  ctx.fillStyle = ink ?? '#e2b44c'; ctx.beginPath(); ctx.roundRect(-9, 11.5, 18, 3.6, 1.6); ctx.fill(); if (!mono) { ctx.strokeStyle = '#1b1410'; ctx.lineWidth = 1; ctx.stroke() }
  ctx.fillStyle = ink ?? '#3a2412'; ctx.fillRect(-1.8, 15, 3.6, 9); if (!mono) { ctx.strokeStyle = '#1b1410'; ctx.lineWidth = 0.9; ctx.strokeRect(-1.8, 15, 3.6, 9) }
  ctx.fillStyle = ink ?? '#e2b44c'; ctx.beginPath(); ctx.arc(0, 26.5, 2.9, 0, Math.PI * 2); ctx.fill(); if (!mono) { ctx.strokeStyle = '#1b1410'; ctx.lineWidth = 1; ctx.stroke() }
  ctx.restore()
  // ── arrow: bottom-right → top-left ──
  ctx.save(); ctx.translate(54, 54); ctx.rotate(-Math.PI / 4)
  ctx.strokeStyle = ink ?? '#1b1410'; ctx.lineWidth = mono ? 2.4 : 3.4; ctx.beginPath(); ctx.moveTo(0, 30); ctx.lineTo(0, -31); ctx.stroke()
  if (!mono) { ctx.strokeStyle = '#c8924a'; ctx.lineWidth = 1.7; ctx.beginPath(); ctx.moveTo(0, 30); ctx.lineTo(0, -31); ctx.stroke() }
  // head
  ctx.beginPath(); ctx.moveTo(0, -42); ctx.lineTo(5.4, -30); ctx.lineTo(0, -32.5); ctx.lineTo(-5.4, -30); ctx.closePath()
  ctx.fillStyle = ink ?? '#dfe6ef'; ctx.fill(); if (!mono) { ctx.strokeStyle = '#1b1410'; ctx.lineWidth = 1; ctx.stroke() }
  // fletching
  for (const sx of [-1, 1]) {
    ctx.beginPath(); ctx.moveTo(0, 21); ctx.lineTo(sx * 4.8, 25); ctx.lineTo(sx * 4.8, 33); ctx.lineTo(0, 29.5); ctx.closePath()
    ctx.fillStyle = ink ?? '#c0392b'; ctx.fill(); if (!mono) { ctx.strokeStyle = '#1b1410'; ctx.lineWidth = 0.9; ctx.stroke() }
  }
  ctx.restore()
}

function skullPath(ctx) {
  ctx.beginPath()
  ctx.moveTo(54, 33)
  ctx.bezierCurveTo(66, 33, 73, 41, 73, 51)          // cranium right
  ctx.bezierCurveTo(73, 57, 70.5, 60.5, 68, 62.5)     // cheek right
  ctx.lineTo(67, 69); ctx.lineTo(62, 73.5)            // jaw right
  ctx.lineTo(46, 73.5); ctx.lineTo(41, 69)            // chin
  ctx.lineTo(40, 62.5)
  ctx.bezierCurveTo(37.5, 60.5, 35, 57, 35, 51)       // cheek left
  ctx.bezierCurveTo(35, 41, 42, 33, 54, 33)           // cranium left
  ctx.closePath()
}
function hornPath(ctx, s) {
  // s = 1 right horn, -1 left horn (mirrored around x = 54)
  const X = x => 54 + s * (x - 54)
  ctx.beginPath()
  ctx.moveTo(X(66.5), 39)
  ctx.bezierCurveTo(X(73), 34, X(73), 24, X(67.5), 15.5)   // outer sweep up to the tip
  ctx.bezierCurveTo(X(68.5), 24, X(66), 30, X(60), 34.2)  // inner curve back down
  ctx.closePath()
}

function skull(ctx, mono) {
  const ink = mono ? '#fff' : null
  // horns
  for (const s of [-1, 1]) {
    hornPath(ctx, s)
    if (ink) ctx.fillStyle = ink
    else { const h = ctx.createLinearGradient(54 + s * 8, 40, 54 + s * 14, 15); h.addColorStop(0, '#6b4a1c'); h.addColorStop(0.55, '#e9c46a'); h.addColorStop(1, '#fff1c4'); ctx.fillStyle = h }
    ctx.fill(); if (!mono) { ctx.strokeStyle = '#1b1006'; ctx.lineWidth = 1.4; ctx.lineJoin = 'round'; ctx.stroke() }
  }
  // drop shadow + skull
  if (!mono) { ctx.save(); ctx.shadowColor = 'rgba(0,0,0,0.75)'; ctx.shadowBlur = 5; ctx.shadowOffsetY = 1.5; skullPath(ctx); ctx.fillStyle = '#000'; ctx.fill(); ctx.restore() }
  skullPath(ctx)
  if (ink) ctx.fillStyle = ink
  else { const sg = ctx.createLinearGradient(54, 33, 54, 74); sg.addColorStop(0, '#ffe39a'); sg.addColorStop(0.45, '#d9a640'); sg.addColorStop(1, '#8b5f16'); ctx.fillStyle = sg }
  ctx.fill(); if (!mono) { ctx.strokeStyle = '#1b1006'; ctx.lineWidth = 1.6; ctx.lineJoin = 'round'; ctx.stroke() }
  // brow ridge highlight
  if (!mono) { ctx.strokeStyle = 'rgba(255,248,210,0.55)'; ctx.lineWidth = 1.1; ctx.beginPath(); ctx.moveTo(42, 41); ctx.quadraticCurveTo(54, 35.5, 66, 41); ctx.stroke() }
  // angry eye sockets (cut out in mono)
  const sock = s => { const X = x => 54 + s * (x - 54); ctx.beginPath(); ctx.moveTo(X(57), 51.5); ctx.lineTo(X(67.5), 46.5); ctx.lineTo(X(66.5), 55.5); ctx.lineTo(X(59), 56.5); ctx.closePath() }
  ctx.save(); if (mono) ctx.globalCompositeOperation = 'destination-out'
  for (const s of [-1, 1]) { sock(s); ctx.fillStyle = mono ? '#000' : '#14060a'; ctx.fill() }
  // nose
  ctx.beginPath(); ctx.moveTo(54, 57.5); ctx.lineTo(56.2, 62); ctx.lineTo(51.8, 62); ctx.closePath(); ctx.fillStyle = mono ? '#000' : '#14060a'; ctx.fill()
  // mouth slit + fangs
  ctx.fillStyle = mono ? '#000' : '#14060a'; ctx.beginPath(); ctx.roundRect(44.5, 65.2, 19, 3.6, 1.2); ctx.fill()
  ctx.restore()
  if (!mono) {
    ctx.fillStyle = '#fff6dc'
    for (const x of [47, 52.2, 57.4]) { ctx.beginPath(); ctx.moveTo(x, 65.2); ctx.lineTo(x + 3.6, 65.2); ctx.lineTo(x + 1.8, 69.6); ctx.closePath(); ctx.fill() }
    // burning eyes
    for (const s of [-1, 1]) {
      const ex = 54 + s * 8.6, ey = 52.4
      const gl = ctx.createRadialGradient(ex, ey, 0, ex, ey, 7.5); gl.addColorStop(0, 'rgba(255,90,40,0.95)'); gl.addColorStop(0.45, 'rgba(255,40,20,0.45)'); gl.addColorStop(1, 'rgba(255,30,10,0)')
      ctx.fillStyle = gl; ctx.beginPath(); ctx.arc(ex, ey, 7.5, 0, Math.PI * 2); ctx.fill()
      ctx.fillStyle = '#fff3c8'; ctx.beginPath(); ctx.ellipse(ex, ey, 1.9, 1.3, -s * 0.35, 0, Math.PI * 2); ctx.fill()
    }
  }
}

function layer(size, kind) {
  const c = createCanvas(size, size), ctx = c.getContext('2d')
  ctx.scale(size / 108, size / 108)
  if (kind === 'bg') bg(ctx)
  else if (kind === 'fg') { weapons(ctx, false); skull(ctx, false) }
  else if (kind === 'mono') { weapons(ctx, true); skull(ctx, true) }
  else if (kind === 'full') { bg(ctx); weapons(ctx, false); skull(ctx, false) }
  return c
}
// legacy square/round icons: the full art cropped to the visible 72-unit middle, masked
function legacy(size, round) {
  const c = createCanvas(size, size), ctx = c.getContext('2d')
  ctx.beginPath()
  if (round) ctx.arc(size / 2, size / 2, size / 2, 0, Math.PI * 2)
  else ctx.roundRect(0, 0, size, size, size * 0.18)
  ctx.clip()
  const crop = 76, k = size / crop
  ctx.scale(k, k); ctx.translate(-(108 - crop) / 2, -(108 - crop) / 2)
  bg(ctx); weapons(ctx, false); skull(ctx, false)
  return c
}

const mode = process.argv[2]
if (mode === 'preview') {
  // launcher-style previews: circle, squircle, teardrop-ish rounded square, + small sizes
  const P = createCanvas(1240, 420), pc = P.getContext('2d')
  pc.fillStyle = '#e9ecef'; pc.fillRect(0, 0, 620, 420); pc.fillStyle = '#1f2430'; pc.fillRect(620, 0, 620, 420)
  const full = layer(432, 'full')
  const masks = [
    (x, y, s) => { pc.beginPath(); pc.arc(x + s / 2, y + s / 2, s / 2, 0, Math.PI * 2) },
    (x, y, s) => { pc.beginPath(); pc.roundRect(x, y, s, s, s * 0.3) },
  ]
  let x = 30
  for (const half of [0, 620]) {
    for (const m of masks) {
      const s = 170, vis = s * 108 / 72
      pc.save(); m(half + x, 30, s); pc.clip(); pc.drawImage(full, half + x - (vis - s) / 2, 30 - (vis - s) / 2, vis, vis); pc.restore()
      x += 200
    }
    // tiny sizes (48 / 36 px) to check readability
    for (const [i, s] of [[0, 72], [1, 48], [2, 36]]) { pc.save(); masks[0](half + 30 + i * 100, 260, s); pc.clip(); const vis = s * 108 / 72; pc.drawImage(full, half + 30 + i * 100 - (vis - s) / 2, 260 - (vis - s) / 2, vis, vis); pc.restore() }
    x = 30
  }
  pc.drawImage(layer(108, 'mono'), 1100, 260)
  writeFileSync('icon-preview.png', P.toBuffer('image/png'))
  writeFileSync('icon-512.png', legacy(512, false).toBuffer('image/png'))
  console.log('wrote icon-preview.png')
} else if (mode === 'export') {
  const res = process.argv[3]
  const dens = { mdpi: 1, hdpi: 1.5, xhdpi: 2, xxhdpi: 3, xxxhdpi: 4 }
  for (const [d, k] of Object.entries(dens)) {
    const dir = `${res}/mipmap-${d}`; mkdirSync(dir, { recursive: true })
    writeFileSync(`${dir}/ic_launcher_foreground.png`, layer(Math.round(108 * k), 'fg').toBuffer('image/png'))
    writeFileSync(`${dir}/ic_launcher_background.png`, layer(Math.round(108 * k), 'bg').toBuffer('image/png'))
    writeFileSync(`${dir}/ic_launcher_monochrome.png`, layer(Math.round(108 * k), 'mono').toBuffer('image/png'))
  }
  console.log('exported to', res)
} else if (mode === 'store') {
  writeFileSync(process.argv[3], legacy(512, false).toBuffer('image/png')); console.log('store icon', process.argv[3])
}
