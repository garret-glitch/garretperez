'use client'
import { useEffect, useRef, useState, useCallback, type ReactNode, type CSSProperties } from 'react'

/* ═══ HOST — the website page and the standalone Android app both mount this component ═══ */
export interface BossHunterHost {
  /** start with every weapon + armour unlocked (site admins) */
  isAdmin?: boolean
  /** super-admin invincibility */
  godOn?: boolean
  /** optional extra control rendered in the in-game top bar (e.g. the site's God Mode switch) */
  godToggle?: ReactNode
  /** show the online fastest-kill boards and submit runs to them */
  online?: boolean
  /** prefix for API calls ('' on the website, the site origin inside the app) */
  apiBase?: string
  /** running inside the native app (already fullscreen + landscape) */
  inApp?: boolean
  /** the signed-in account (website session or app sign-in); null = guest */
  account?: { username: string } | null
  /** app sign-in token, sent as a Bearer header (the website uses its session cookie instead) */
  authToken?: string | null
  /** host-owned sign-in control, shown on the title screen */
  accountSlot?: ReactNode
}

/* ═══ SAVE — progress lives on the device (localStorage); guest times never go online ═══ */
interface BhSave { v: 1; era: number; gear: string[]; best: Record<string, number>; story?: number; minion?: boolean; survivors?: number; tut?: boolean; king?: boolean }
const SAVE_KEY = 'bh-save'
// best times only count within one balance era: bump this when boss HP / damage changes so old (easier) times reset.
// Gear is kept across eras.  era 2 = +20% boss HP (2026-12-05)
const BEST_ERA = 3
// Inside the Android app a native bridge keeps a synchronous copy (survives the app being swiped away
// before the WebView flushes localStorage); on the website it is absent.
type NativeStore = { load(): string | null; save(json: string): void }
const nativeStore = (): NativeStore | undefined =>
  typeof window === 'undefined' ? undefined : (window as Window & { BHNative?: NativeStore }).BHNative
function loadSave(): BhSave {
  try {
    const d = JSON.parse(nativeStore()?.load() || localStorage.getItem(SAVE_KEY) || 'null')
    if (d && d.v === 1 && Array.isArray(d.gear)) return { v: 1, era: BEST_ERA, gear: d.gear.filter((x: unknown) => typeof x === 'string'), best: d.era === BEST_ERA && d.best && typeof d.best === 'object' ? d.best : {},
      story: typeof d.story === 'number' ? Math.max(0, Math.min(8, Math.floor(d.story))) : 0, minion: d.minion === true, survivors: typeof d.survivors === 'number' ? d.survivors : 0, tut: d.tut === true, king: d.king === true }
  } catch {}
  return { v: 1, era: BEST_ERA, gear: [], best: {} }
}
function writeSave(s: BhSave) {
  const json = JSON.stringify(s)
  try { localStorage.setItem(SAVE_KEY, json) } catch {}
  try { nativeStore()?.save(json) } catch {}
}

/* ═══ CONSTANTS ═══ */
// CH is fixed; CW (the visible arena width) widens to match the screen so wide phones aren't letterboxed.
let CW = 960
const CH = 600
// the arena: 2400×1500, except the Dragon's courtyard (set by mkState)
let WW = 2400, WH = 1500
const CW_MIN = 960, CW_MAX = 1400
/** set by the component each frame: touch layout for the canvas HUD (on-screen buttons replace the slots) */
let TOUCH_HUD = false
/** set from the settings panel: screen shake on/off */
let SHAKE_ON = true
function fitArenaWidth(vw: number, vh: number) {
  if (!(vw > 0 && vh > 0)) return CW
  CW = Math.round(clamp(CH * (vw / vh), CW_MIN, CW_MAX))
  return CW
}
const IFRAME_DUR = 0.45, DODGE_DUR = 0.30, DODGE_CD = 1.4, CHAIN_HIT_RESET = 3.0

/* ═══ MATH ═══ */
interface V2 { x: number; y: number }
const v = (x: number, y: number): V2 => ({ x, y })
const dist = (a: V2, b: V2) => Math.hypot(a.x - b.x, a.y - b.y)
const norm = (d: V2): V2 => { const m = Math.hypot(d.x, d.y) || 1; return v(d.x / m, d.y / m) }
const clamp = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, n))
const rnd = (a: number, b: number) => a + Math.random() * (b - a)
const rndI = (a: number, b: number) => Math.floor(rnd(a, b + 0.99))
const hexA = (hex: string, a: number) => { const h = hex.replace('#', ''); return `rgba(${parseInt(h.slice(0, 2), 16)},${parseInt(h.slice(2, 4), 16)},${parseInt(h.slice(4, 6), 16)},${a})` }

/* ═══ SOUND — synthesized Web Audio SFX (no asset files) ═══ */
const Sfx = (() => {
  let ctx: AudioContext | null = null
  let master: GainNode | null = null
  let sfxBus: GainNode | null = null, musicBus: GainNode | null = null
  const vols = { master: 1, music: 0.8, sfx: 1 }
  let muted = false
  const last: Record<string, number> = {}
  const VOL = 0.32
  function ensure(): AudioContext | null {
    if (typeof window === 'undefined') return null
    if (!ctx) {
      const AC = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
      if (!AC) return null
      ctx = new AC()
      master = ctx.createGain(); master.gain.value = muted ? 0 : VOL * vols.master; master.connect(ctx.destination)
      sfxBus = ctx.createGain(); sfxBus.gain.value = vols.sfx; sfxBus.connect(master)
      musicBus = ctx.createGain(); musicBus.gain.value = vols.music; musicBus.connect(master)
    }
    return ctx
  }
  function resume() { const c = ensure(); if (c && c.state === 'suspended') void c.resume() }
  function suspend() { if (ctx && ctx.state === 'running') void ctx.suspend() }
  function setMuted(m: boolean) { muted = m; if (master) master.gain.value = m ? 0 : VOL * vols.master }
  function setVolumes(m: number, mu: number, fx: number) {
    vols.master = m; vols.music = mu; vols.sfx = fx
    if (master) master.gain.value = muted ? 0 : VOL * m
    if (musicBus) musicBus.gain.value = mu
    if (sfxBus) sfxBus.gain.value = fx
  }
  function isMuted() { return muted }
  // returns the context if a sound may play (honours mute + per-key throttle)
  function ok(key?: string, ms?: number): AudioContext | null {
    const c = ensure(); if (!c || !master || muted) return null
    if (key && ms) { const now = c.currentTime * 1000; if (last[key] && now - last[key] < ms) return null; last[key] = now }
    return c
  }
  function blip(c: AudioContext, freq: number, dur: number, type: OscillatorType, vol: number, slideTo?: number, delay = 0) {
    const t = c.currentTime + delay
    const o = c.createOscillator(); o.type = type; o.frequency.setValueAtTime(freq, t)
    if (slideTo) o.frequency.exponentialRampToValueAtTime(Math.max(1, slideTo), t + dur)
    const g = c.createGain()
    g.gain.setValueAtTime(0.0001, t)
    g.gain.exponentialRampToValueAtTime(vol, t + Math.min(0.012, dur * 0.25))
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur)
    o.connect(g); g.connect(sfxBus!); o.start(t); o.stop(t + dur + 0.03)
  }
  function noise(c: AudioContext, dur: number, vol: number, filt: BiquadFilterType, freq: number, q = 1, slideTo?: number, delay = 0) {
    const t = c.currentTime + delay
    const n = Math.max(1, Math.floor(c.sampleRate * dur))
    const buf = c.createBuffer(1, n, c.sampleRate)
    const d = buf.getChannelData(0); for (let i = 0; i < n; i++) d[i] = Math.random() * 2 - 1
    const src = c.createBufferSource(); src.buffer = buf
    const f = c.createBiquadFilter(); f.type = filt; f.frequency.setValueAtTime(freq, t); f.Q.value = q
    if (slideTo) f.frequency.exponentialRampToValueAtTime(Math.max(20, slideTo), t + dur)
    const g = c.createGain(); g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.0001, t + dur)
    src.connect(f); f.connect(g); g.connect(sfxBus!); src.start(t); src.stop(t + dur)
  }

  /* ═══ MUSIC — procedural chiptune tracks, scheduled on the AudioContext clock ═══ */
  let musicGain: GainNode | null = null
  let musicTimer: ReturnType<typeof setInterval> | null = null
  let curTrack = '', mstep = 0, nextTime = 0
  function mnote(c: AudioContext, freq: number, time: number, dur: number, type: OscillatorType, vol: number, dest: AudioNode) {
    const o = c.createOscillator(); o.type = type; o.frequency.setValueAtTime(freq, time)
    const g = c.createGain(); g.gain.setValueAtTime(0.0001, time); g.gain.exponentialRampToValueAtTime(vol, time + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, time + dur)
    o.connect(g); g.connect(dest); o.start(time); o.stop(time + dur + 0.04)
  }
  function mkick(c: AudioContext, time: number, dest: AudioNode, vol: number) {
    const o = c.createOscillator(); o.type = 'sine'; o.frequency.setValueAtTime(140, time); o.frequency.exponentialRampToValueAtTime(46, time + 0.11)
    const g = c.createGain(); g.gain.setValueAtTime(vol, time); g.gain.exponentialRampToValueAtTime(0.001, time + 0.16)
    o.connect(g); g.connect(dest); o.start(time); o.stop(time + 0.18)
  }
  function mhat(c: AudioContext, time: number, dest: AudioNode, vol: number) {
    const n = Math.max(1, Math.floor(c.sampleRate * 0.04)); const buf = c.createBuffer(1, n, c.sampleRate)
    const d = buf.getChannelData(0); for (let i = 0; i < n; i++) d[i] = Math.random() * 2 - 1
    const src = c.createBufferSource(); src.buffer = buf; const f = c.createBiquadFilter(); f.type = 'highpass'; f.frequency.value = 7000
    const g = c.createGain(); g.gain.setValueAtTime(vol, time); g.gain.exponentialRampToValueAtTime(0.001, time + 0.04)
    src.connect(f); f.connect(g); g.connect(dest); src.start(time); src.stop(time + 0.06)
  }
  function msnare(c: AudioContext, time: number, dest: AudioNode, vol: number) {
    const n = Math.max(1, Math.floor(c.sampleRate * 0.09)); const buf = c.createBuffer(1, n, c.sampleRate)
    const d = buf.getChannelData(0); for (let i = 0; i < n; i++) d[i] = Math.random() * 2 - 1
    const src = c.createBufferSource(); src.buffer = buf; const f = c.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = 1900; f.Q.value = 0.8
    const g = c.createGain(); g.gain.setValueAtTime(vol, time); g.gain.exponentialRampToValueAtTime(0.001, time + 0.09)
    src.connect(f); f.connect(g); g.connect(dest); src.start(time); src.stop(time + 0.1)
    const o = c.createOscillator(); o.type = 'triangle'; o.frequency.setValueAtTime(190, time)
    const og = c.createGain(); og.gain.setValueAtTime(vol * 0.5, time); og.gain.exponentialRampToValueAtTime(0.001, time + 0.06)
    o.connect(og); og.connect(dest); o.start(time); o.stop(time + 0.08)
  }
  const D2=73.42, E2=82.41, F2=87.31, G2=98, A2=110, Bb2=116.54, B2=123.47, C3=130.81, D3=146.83, E3=164.81, G3=196, A3=220, Bb3=233.08, B3=246.94, C4=261.63, Cs4=277.18, D4=293.66, E4=329.63, F4=349.23, G4=392, A4=440, As4=466.16, B4=493.88, C5=523.25, Cs5=554.37, D5=587.33, E5=659.25, F5=698.46, Fs5=739.99, G5=783.99, A5=880
  type Voice = { steps: (number | null)[]; type: OscillatorType; vol: number; dur: number }
  type Trk = { stepDur: number; len: number; voices: Voice[]; kick: number[]; hat: number[]; snare?: number[] }
  const TRACKS: Record<string, Trk> = (() => {
    const T: Record<string, Trk> = {}
    // generic battle-band builder: section roots + per-section arp, 8 steps/section
    const band = (bpm: number, roots: number[], arps: number[][], o?: { bt?: OscillatorType; lt?: OscillatorType; lv?: number; heavy?: boolean; mel?: (number | null)[][]; melType?: OscillatorType; melVol?: number; melDur?: number; snare?: boolean }): Trk => {
      const len = roots.length * 8
      const bass: (number | null)[] = [], lead: (number | null)[] = [], pad: (number | null)[] = [], mel: (number | null)[] = [], kick: number[] = [], hat: number[] = [], snare: number[] = []
      for (let s = 0; s < len; s++) { const sec = Math.floor(s / 8), b = s % 8, ar = arps[sec]
        bass.push(b % 2 === 0 ? roots[sec] : (b === 5 ? roots[sec] : null)); lead.push(ar[b % ar.length]); pad.push(b === 0 ? roots[sec] * 2 : null)
        mel.push(o?.mel ? (o.mel[sec]?.[b] ?? null) : null)
        kick.push(o?.heavy ? ((b % 2 === 0) ? 1 : 0) : ((b === 0 || b === 4) ? 1 : 0)); hat.push(b % 2 === 1 ? 1 : 0); snare.push((b === 2 || b === 6) ? 1 : 0) }
      const voices: Voice[] = [{ steps: bass, type: o?.bt ?? 'sawtooth', vol: 0.26, dur: 0.2 }, { steps: lead, type: o?.lt ?? 'square', vol: o?.lv ?? 0.12, dur: 0.17 }, { steps: pad, type: 'triangle', vol: 0.1, dur: 1.7 }]
      if (o?.mel) voices.push({ steps: mel, type: o.melType ?? 'square', vol: o.melVol ?? 0.14, dur: o.melDur ?? 0.34 })
      return { stepDur: 60 / bpm / 2, len, voices, kick, hat, snare: o?.snare ? snare : undefined }
    }
    T.battle = band(144, [A2, F2, C3, G2], [[A4, C5, E5, C5], [F4, A4, C5, A4], [C5, E5, G5, E5], [G4, B3, D5, B3]])

    // ════ SPIDER — "Lair of the Weaver": eerie crawling D-minor, haunting lead ════
    const spiderRoots = [D2, Bb2, G2, A2, D2, Bb2, A2, A2]
    const spiderArp = [[D4, F4, A4, F4], [Bb3, D4, F4, D4], [G3, Bb3, D4, Bb3], [A3, Cs4, E4, Cs4], [D4, F4, A4, F4], [Bb3, D4, F4, D4], [A3, Cs4, E4, Cs4], [A3, E4, Cs4, E4]]
    const spiderMel: (number | null)[][] = [
      [D5, null, F5, null, E5, null, D5, null], [C5, null, D5, null, As4, null, null, null],
      [As4, null, D5, null, C5, null, As4, null], [A4, null, C5, null, B4, null, Cs5, null],
      [F5, null, E5, null, F5, null, A5, null], [G5, null, F5, null, E5, null, D5, null],
      [Cs5, null, E5, null, A4, null, Cs5, null], [A4, null, Cs5, null, E5, null, A5, null]]
    T.battle_spider = band(124, spiderRoots, spiderArp, { lt: 'triangle', lv: 0.12, mel: spiderMel, melType: 'sine', melVol: 0.12, melDur: 0.42 })
    T.battle_spider_rage = band(148, spiderRoots, spiderArp, { lt: 'sawtooth', lv: 0.15, heavy: true, snare: true, mel: spiderMel, melType: 'triangle', melVol: 0.16, melDur: 0.3 })

    // ════ DRAKE — "Molten Wyrm": heavy pounding A-minor, brass-menace lead ════
    const drakeRoots = [A2, A2, F2, G2, A2, A2, E2, E2]
    const drakeArp = [[A4, C5, E5, C5], [A4, E5, C5, E5], [F4, A4, C5, A4], [G4, B3, D5, B3], [A4, C5, E5, C5], [A4, E5, C5, E5], [E4, G4, B4, G4], [E4, B4, G4, B4]]
    const drakeMel: (number | null)[][] = [
      [A4, null, A4, C5, null, A4, null, E4], [A4, null, C5, null, E5, null, C5, null],
      [F4, null, A4, null, C5, null, A4, null], [G4, null, B4, null, D5, null, G4, null],
      [A4, C5, E5, null, A5, null, E5, null], [A5, null, G5, null, E5, null, C5, null],
      [E4, null, G4, null, B4, null, E5, null], [E5, null, D5, null, C5, null, B4, null]]
    T.battle_drake = band(130, drakeRoots, drakeArp, { bt: 'sawtooth', heavy: true, mel: drakeMel, melType: 'square', melVol: 0.13, melDur: 0.3 })
    T.battle_drake_rage = band(152, drakeRoots, drakeArp, { bt: 'sawtooth', heavy: true, snare: true, mel: drakeMel, melType: 'sawtooth', melVol: 0.16, melDur: 0.26 })

    // ════ GRIFFIN — "Tempest's Wing": fast electric E-minor, soaring lead ════
    const griffinRoots = [E3, C3, G2, D3, E3, A2, B2, B2]
    const griffinArp = [[E5, G5, B4, G5], [C5, E5, G5, E5], [G4, B4, D5, B4], [D5, Fs5, A4, Fs5], [E5, G5, B4, G5], [A4, C5, E5, C5], [B4, D5, Fs5, D5], [B4, Fs5, D5, Fs5]]
    const griffinMel: (number | null)[][] = [
      [E5, G5, B4, null, E5, null, G5, null], [C5, E5, G5, null, C5, null, E5, null],
      [G4, B4, D5, null, G5, null, D5, null], [D5, Fs5, A5, null, Fs5, null, D5, null],
      [E5, null, G5, B4, null, E5, null, B4], [A4, C5, E5, null, A5, null, E5, null],
      [B4, D5, Fs5, null, B4, null, Fs5, null], [Fs5, null, E5, null, D5, null, B4, null]]
    T.battle_griffin = band(156, griffinRoots, griffinArp, { lt: 'square', lv: 0.13, mel: griffinMel, melType: 'square', melVol: 0.12, melDur: 0.22 })
    T.battle_griffin_rage = band(178, griffinRoots, griffinArp, { lt: 'square', lv: 0.15, heavy: true, snare: true, mel: griffinMel, melType: 'square', melVol: 0.15, melDur: 0.2 })

    // ════ FROST WYRM — "Glacial Hymn": cold, vast D-minor with a crystalline bell lead ════
    const wyrmRoots = [D2, A2, Bb2, F2, D2, A2, G2, A2]
    const wyrmArp = [[D4, A4, F4, A4], [A3, E4, Cs4, E4], [Bb3, F4, D4, F4], [F4, C5, A4, C5], [D4, A4, F4, A4], [A3, E4, Cs4, E4], [G3, D4, Bb3, D4], [A3, E4, Cs4, E4]]
    const wyrmMel: (number | null)[][] = [
      [D5, null, A4, null, F5, null, E5, null], [E5, null, Cs5, null, A4, null, null, null],
      [F5, null, D5, null, As4, null, D5, null], [A5, null, F5, null, C5, null, A4, null],
      [D5, null, F5, null, A5, null, F5, null], [E5, null, A5, null, Cs5, null, E5, null],
      [D5, null, As4, null, G4, null, As4, null], [Cs5, null, E5, null, A4, null, Cs5, null]]
    T.battle_wyrm = band(122, wyrmRoots, wyrmArp, { lt: 'sine', lv: 0.11, mel: wyrmMel, melType: 'triangle', melVol: 0.13, melDur: 0.5 })
    T.battle_wyrm_rage = band(150, wyrmRoots, wyrmArp, { bt: 'sawtooth', lt: 'triangle', lv: 0.14, heavy: true, snare: true, mel: wyrmMel, melType: 'square', melVol: 0.16, melDur: 0.3 })

    // ════ FAULTBREAKER — "Quarry Titan": slow, crushing G-minor, every downbeat a footfall ════
    const golemRoots = [G2, G2, Bb2, F2, G2, G2, D2, D2]
    const golemArp = [[G3, D4, Bb3, D4], [G3, Bb3, D4, Bb3], [Bb3, F4, D4, F4], [A3, C4, F4, C4], [G3, D4, Bb3, D4], [G3, Bb3, D4, G4], [A3, D4, F4, D4], [A3, Cs4, E4, Cs4]]
    const golemMel: (number | null)[][] = [
      [G4, null, null, G4, As4, null, A4, null], [G4, null, F4, null, D4, null, null, null],
      [As4, null, null, As4, D5, null, C5, null], [A4, null, F4, null, C5, null, null, null],
      [G4, null, D5, null, As4, null, G4, null], [D5, null, C5, null, As4, null, A4, null],
      [A4, null, F4, null, D4, null, F4, null], [E4, null, A4, null, Cs5, null, E5, null]]
    T.battle_golem = band(112, golemRoots, golemArp, { bt: 'sawtooth', lt: 'triangle', lv: 0.11, heavy: true, mel: golemMel, melType: 'sawtooth', melVol: 0.12, melDur: 0.44 })
    T.battle_golem_rage = band(138, golemRoots, golemArp, { bt: 'sawtooth', lt: 'square', lv: 0.13, heavy: true, snare: true, mel: golemMel, melType: 'square', melVol: 0.16, melDur: 0.3 })

    // ════ HOLLOW WARDEN — "Gate of Hollows": grim marching D-minor, a tolling bell lead ════
    const wardenRoots = [D2, D2, Bb2, A2, D2, F2, G2, A2]
    const wardenArp = [[D4, F4, A4, F4], [D4, A4, F4, D5], [Bb3, D4, F4, D4], [A3, Cs4, E4, Cs4], [D4, F4, A4, D5], [F4, A4, C5, A4], [G3, Bb3, D4, G4], [A3, Cs4, E4, A4]]
    const wardenMel: (number | null)[][] = [
      [D5, null, null, null, A4, null, D5, null], [F5, null, E5, null, D5, null, null, null],
      [As4, null, null, null, F4, null, As4, null], [A4, null, Cs5, null, E5, null, null, null],
      [D5, null, F5, null, A5, null, F5, null], [E5, null, D5, null, C5, null, A4, null],
      [As4, null, A4, null, G4, null, As4, null], [A4, null, null, Cs5, E5, null, A5, null]]
    T.battle_warden = band(118, wardenRoots, wardenArp, { bt: 'sawtooth', lt: 'triangle', lv: 0.1, heavy: true, mel: wardenMel, melType: 'triangle', melVol: 0.15, melDur: 0.6 })
    T.battle_warden_rage = band(146, wardenRoots, wardenArp, { bt: 'sawtooth', lt: 'square', lv: 0.13, heavy: true, snare: true, mel: wardenMel, melType: 'sawtooth', melVol: 0.15, melDur: 0.34 })

    // ════ HOLLOW KING — "The Sealed Court": a regal E-minor march with a brassy saw lead ════
    const Fs4 = Fs5 / 2, B5 = B4 * 2
    const kingRoots = [E2, E2, C3, A2, E2, G2, A2, B2]
    const kingArp = [[E4, G4, B4, G4], [E4, B4, G4, E5], [C4, E4, G4, E4], [A3, C4, E4, A4], [E4, G4, B4, E5], [G4, B4, D5, B4], [A3, C4, E4, C5], [B3, D4, Fs4, B4]]
    const kingMel: (number | null)[][] = [
      [E5, null, null, null, B4, null, E5, null], [G5, null, Fs5, null, E5, null, null, null],
      [C5, null, null, null, G4, null, C5, null], [A4, null, C5, null, E5, null, null, null],
      [E5, null, G5, null, B5, null, G5, null], [D5, null, B4, null, G4, null, B4, null],
      [C5, null, E5, null, A4, null, C5, null], [B4, null, null, Fs5, D5, null, B4, null]]
    T.battle_king = band(108, kingRoots, kingArp, { bt: 'sawtooth', lt: 'triangle', lv: 0.11, heavy: true, mel: kingMel, melType: 'sawtooth', melVol: 0.13, melDur: 0.52 })
    T.battle_king_rage = band(140, kingRoots, kingArp, { bt: 'sawtooth', lt: 'square', lv: 0.13, heavy: true, snare: true, mel: kingMel, melType: 'square', melVol: 0.15, melDur: 0.3 })
    // ════ THE HUNTER — your own title theme turned against you: Am–F–C–G at a sprint ════
    const huntRoots = [A2, F2, C3, G2, A2, F2, E2, E2]
    const huntArp = [[A4, C5, E5, C5], [F4, A4, C5, A4], [C5, E5, G5, E5], [G4, B4, D5, B4], [A4, E5, C5, E5], [F4, C5, A4, C5], [E4, G4, B4, E5], [E4, B4, E5, B4]]
    const huntMel: (number | null)[][] = [
      [A4, null, null, null, C5, null, B4, null], [A4, null, null, null, G4, null, A4, null],
      [C5, null, null, null, E5, null, D5, null], [B4, null, G4, null, D5, null, B4, null],
      [A5, null, E5, null, C5, null, E5, null], [F5, null, E5, null, C5, null, A4, null],
      [B4, null, E5, null, G5, null, E5, null], [E5, null, B4, null, E5, null, null, null]]
    T.battle_hunter = band(150, huntRoots, huntArp, { bt: 'sawtooth', lt: 'square', lv: 0.12, heavy: true, snare: true, mel: huntMel, melType: 'triangle', melVol: 0.16, melDur: 0.3 })
    // ════ THE ELDER DRAGON — "The First Hunt": a vast heroic D-minor, the hunter's theme before it had a name ════
    const drRoots = [D2, D2, Bb2, C3, D2, F2, G2, A2]
    const drArp = [[D4, A4, F4, A4], [D4, F4, A4, D5], [Bb3, F4, D4, F4], [C4, G4, E4, G4], [D4, A4, F4, D5], [F4, A4, C5, A4], [G3, D4, Bb3, D4], [A3, E4, Cs4, E4]]
    const drMel: (number | null)[][] = [
      [D5, null, null, A4, D5, null, F5, null], [E5, null, D5, null, A4, null, null, null],
      [As4, null, null, F4, As4, null, D5, null], [C5, null, As4, null, G4, null, null, null],
      [D5, null, F5, null, A5, null, G5, F5], [E5, null, F5, null, C5, null, A4, null],
      [As4, null, D5, null, G5, null, F5, null], [E5, null, Cs5, null, A4, null, null, null]]
    T.battle_dragon = band(124, drRoots, drArp, { bt: 'sawtooth', lt: 'triangle', lv: 0.11, heavy: true, mel: drMel, melType: 'sawtooth', melVol: 0.13, melDur: 0.46 })
    T.battle_dragon_rage = band(146, drRoots, drArp, { bt: 'sawtooth', lt: 'square', lv: 0.13, heavy: true, snare: true, mel: drMel, melType: 'square', melVol: 0.15, melDur: 0.3 })
    T.battle_dragon_final = band(164, drRoots, drArp, { bt: 'sawtooth', lt: 'sawtooth', lv: 0.12, heavy: true, snare: true, mel: drMel, melType: 'sawtooth', melVol: 0.16, melDur: 0.24 })
    T.battle_hunter_rage = band(166, huntRoots, huntArp, { bt: 'sawtooth', lt: 'square', lv: 0.13, heavy: true, snare: true, mel: huntMel, melType: 'sawtooth', melVol: 0.16, melDur: 0.24 })

    // FINAL PHASE — frantic, double-time, full kit
    const finalMel: (number | null)[][] = [[A4, C5, E5, A5, null, E5, null, C5], [A5, null, E5, null, C5, null, A4, null], [F4, A4, C5, F5, null, C5, null, A4], [E4, G4, B4, E5, null, B4, null, G4]]
    T.battle_final = band(172, [A2, A2, F2, E2], [[A4, C5, E5, A5], [A4, E5, C5, A5], [F4, A4, C5, F5], [E4, G4, B4, E5]], { heavy: true, lv: 0.14, snare: true, mel: finalMel, melType: 'sawtooth', melVol: 0.16, melDur: 0.22 })
    // PREP — anticipatory pre-fight loop on the hunt-select screen
    T.prep = band(104, [A2, F2, D3, E3], [[A4, E5, C5, E5], [F4, C5, A4, C5], [D4, A4, F4, A4], [E4, B4, G4, B4]], { lt: 'sine', lv: 0.1 })
    // MENU — "Hunter's Rest": warm cinematic minor title theme (Am–F–C–G), melodic hook over a shimmer arp
    { const roots = [A2, F2, C3, G2]
      const arps = [[A4, C5, E5, C5], [F4, A4, C5, A4], [C5, E5, G5, E5], [G4, B4, D5, B4]]
      const melo: (number | null)[][] = [
        [A4, null, null, null, C5, null, B4, null],
        [A4, null, null, null, G4, null, A4, null],
        [C5, null, null, null, E5, null, D5, null],
        [B4, null, null, null, D5, null, G4, B4]]
      const len = 32
      const bass: (number | null)[] = [], pad: (number | null)[] = [], arp: (number | null)[] = [], lead: (number | null)[] = []
      for (let s = 0; s < len; s++) { const sec = Math.floor(s / 8), b = s % 8
        bass.push((b === 0 || b === 4) ? roots[sec] : null)
        pad.push(b === 0 ? roots[sec] * 2 : null)
        arp.push(b % 2 === 1 ? arps[sec][((b - 1) / 2) % 4] : null)   // soft shimmer on the offbeats
        lead.push(melo[sec][b]) }
      T.menu = { stepDur: 60 / 82 / 2, len, voices: [
        { steps: pad, type: 'sawtooth', vol: 0.05, dur: 3.4 },
        { steps: bass, type: 'triangle', vol: 0.2, dur: 1.6 },
        { steps: arp, type: 'sine', vol: 0.07, dur: 0.5 },
        { steps: lead, type: 'triangle', vol: 0.14, dur: 1.1 },
      ], kick: new Array(len).fill(0), hat: new Array(len).fill(0) } }
    // VICTORY — "Triumph": bright C-major fanfare, heroic rising hook + full kit
    const victoryArps = [[C5, E5, G5, E5], [B4, D5, G5, D5], [A4, C5, E5, C5], [F4, A4, C5, A4]]
    const victoryMel: (number | null)[][] = [
      [G4, null, C5, null, E5, null, G5, null],
      [D5, null, B4, null, D5, null, G5, null],
      [E5, null, C5, null, A4, null, C5, null],
      [F5, null, E5, null, D5, null, G5, null]]
    T.victory = band(128, [C3, G2, A2, F2], victoryArps, { lt: 'square', lv: 0.12, snare: true, mel: victoryMel, melType: 'square', melVol: 0.16, melDur: 0.28 })
    // DEFEAT — "Fallen Hunter": slow cinematic lament (Am–F–Dm–E), mournful sighing lead over a drone
    { const roots = [A2, F2, D3, E2]
      const chord = [[C4, E4], [A3, C4], [D4, A3], [B3, E4]]
      const melo: (number | null)[][] = [
        [E5, null, D5, null, C5, null, B4, null],
        [A4, null, null, null, C5, null, A4, null],
        [D5, null, C5, null, A4, null, F4, null],
        [E4, null, G4, null, B4, null, E4, null]]
      const len = 32
      const pad: (number | null)[] = [], bass: (number | null)[] = [], harm: (number | null)[] = [], lead: (number | null)[] = []
      for (let s = 0; s < len; s++) { const sec = Math.floor(s / 8), b = s % 8
        pad.push(b === 0 ? roots[sec] * 2 : null)
        bass.push(b === 0 ? roots[sec] : null)
        harm.push(b === 0 ? chord[sec][0] : b === 4 ? chord[sec][1] : null)   // slow tolling inner harmony
        lead.push(melo[sec][b]) }
      T.defeat = { stepDur: 60 / 66 / 2, len, voices: [
        { steps: pad, type: 'sawtooth', vol: 0.05, dur: 3.8 },
        { steps: bass, type: 'triangle', vol: 0.18, dur: 3.4 },
        { steps: harm, type: 'sine', vol: 0.07, dur: 1.8 },
        { steps: lead, type: 'sine', vol: 0.12, dur: 1.2 },
      ], kick: new Array(len).fill(0), hat: new Array(len).fill(0) } }
    // LAMENT — "The Hero's Rest": the title theme, slow and bare, for the Hunter who didn't come home
    { const roots = [A2, F2, C3, G2, A2, F2, E2, A2]
      const melo: (number | null)[][] = [
        [A4, null, null, null, C5, null, B4, null], [A4, null, null, null, G4, null, null, null],
        [C5, null, null, null, E5, null, D5, null], [B4, null, null, null, G4, null, null, null],
        [A4, null, null, null, C5, null, B4, null], [A4, null, G4, null, F4, null, null, null],
        [E4, null, null, null, G4, null, B4, null], [A4, null, null, null, null, null, null, null]]
      const len = 64
      const pad: (number | null)[] = [], bass: (number | null)[] = [], lead: (number | null)[] = []
      for (let s = 0; s < len; s++) { const sec = Math.floor(s / 8), b = s % 8
        pad.push(b === 0 ? roots[sec] * 2 : null); bass.push(b === 0 ? roots[sec] : null); lead.push(melo[sec][b]) }
      T.lament = { stepDur: 60 / 56 / 2, len, voices: [
        { steps: pad, type: 'sawtooth', vol: 0.04, dur: 4.2 },
        { steps: bass, type: 'triangle', vol: 0.16, dur: 4.0 },
        { steps: lead, type: 'sine', vol: 0.13, dur: 1.6 },
      ], kick: new Array(len).fill(0), hat: new Array(len).fill(0) } }
    return T
  })()
  function playStep(tr: Trk, s: number, time: number) {
    if (!musicGain || !ctx) return
    for (const v of tr.voices) { const f = v.steps[s]; if (f) mnote(ctx, f, time, v.dur, v.type, v.vol, musicGain) }
    if (tr.kick[s]) mkick(ctx, time, musicGain, 0.55); if (tr.hat[s]) mhat(ctx, time, musicGain, 0.16)
    if (tr.snare && tr.snare[s]) msnare(ctx, time, musicGain, 0.28)
  }
  function schedule() {
    const c = ctx; if (!c || !musicGain || !curTrack) return
    if (c.state !== 'running') { nextTime = c.currentTime; return }
    const tr = TRACKS[curTrack]; if (!tr) return
    while (nextTime < c.currentTime + 0.12) { playStep(tr, mstep % tr.len, nextTime); nextTime += tr.stepDur; mstep++ }
  }
  function playMusic(name: string) {
    const c = ensure(); if (!c || !master) return
    if (curTrack === name) return
    curTrack = name; mstep = 0; nextTime = c.currentTime
    if (!musicGain) { musicGain = c.createGain(); musicGain.gain.value = 0; musicGain.connect(musicBus!) }
    const now = c.currentTime
    musicGain.gain.cancelScheduledValues(now); musicGain.gain.setValueAtTime(Math.max(0.0001, musicGain.gain.value), now); musicGain.gain.linearRampToValueAtTime(1.25, now + 0.8)
    if (!musicTimer) musicTimer = setInterval(schedule, 25)
  }
  function stopMusic() {
    curTrack = ''
    if (musicTimer) { clearInterval(musicTimer); musicTimer = null }
    if (musicGain && ctx) { const now = ctx.currentTime; musicGain.gain.cancelScheduledValues(now); musicGain.gain.setValueAtTime(Math.max(0.0001, musicGain.gain.value), now); musicGain.gain.linearRampToValueAtTime(0.0001, now + 0.5) }
  }

  return {
    resume, suspend, setMuted, isMuted, setVolumes, playMusic, stopMusic,
    uiClick() { const c = ok('ui', 30); if (!c) return; blip(c, 660, 0.06, 'square', 0.12, 880) },
    heartbeat() { const c = ok('hb', 680); if (!c) return; blip(c, 72, 0.12, 'sine', 0.3, 54); blip(c, 64, 0.14, 'sine', 0.26, 48, 0.17) },
    swing() { const c = ok('swing', 60); if (!c) return; noise(c, 0.14, 0.5, 'bandpass', 1400, 0.8, 600); blip(c, 220, 0.1, 'triangle', 0.18, 120) },
    shot() { const c = ok('shot', 45); if (!c) return; blip(c, 900, 0.12, 'triangle', 0.22, 260); noise(c, 0.05, 0.3, 'highpass', 2200) },
    cast() { const c = ok('cast', 50); if (!c) return; blip(c, 420, 0.18, 'sine', 0.2, 760); blip(c, 630, 0.18, 'sine', 0.12, 1140) },
    bossHit() { const c = ok('bhit', 35); if (!c) return; blip(c, 180, 0.09, 'square', 0.18, 90); noise(c, 0.05, 0.25, 'lowpass', 900) },
    crit() { const c = ok('crit', 55); if (!c) return; blip(c, 520, 0.14, 'square', 0.24, 1000); blip(c, 880, 0.12, 'sawtooth', 0.16, 1500, 0.02); noise(c, 0.08, 0.3, 'highpass', 3000) },
    hurt() { const c = ok('hurt', 70); if (!c) return; blip(c, 150, 0.22, 'sawtooth', 0.3, 70); noise(c, 0.12, 0.35, 'lowpass', 700, 1, 200) },
    dodge() { const c = ok('dodge', 80); if (!c) return; noise(c, 0.22, 0.4, 'bandpass', 700, 1.2, 2400) },
    warn() { const c = ok('warn', 90); if (!c) return; blip(c, 700, 0.1, 'square', 0.15); blip(c, 700, 0.1, 'square', 0.13, undefined, 0.12) },
    warnBig() { const c = ok('warnB', 90); if (!c) return; blip(c, 340, 0.2, 'sawtooth', 0.22, 300); blip(c, 250, 0.26, 'sawtooth', 0.2, 210, 0.16); noise(c, 0.3, 0.12, 'lowpass', 500, 1, 220, 0.05) },
    dragonRoar() { const c = ok('droar', 700); if (!c) return; blip(c, 110, 1.3, 'sawtooth', 0.34, 45); blip(c, 165, 1.1, 'sawtooth', 0.22, 60, 0.05); blip(c, 55, 1.5, 'square', 0.2, 30); noise(c, 1.3, 0.36, 'lowpass', 900, 0.7, 150); noise(c, 0.6, 0.2, 'bandpass', 1800, 1.2, 500, 0.1) },
    stomp() { const c = ok('dstomp', 140); if (!c) return; blip(c, 70, 0.34, 'sine', 0.34, 32); noise(c, 0.24, 0.28, 'lowpass', 380, 1, 90) },
    roar() { const c = ok('roar', 200); if (!c) return; blip(c, 140, 0.6, 'sawtooth', 0.3, 60); blip(c, 90, 0.7, 'square', 0.18, 48); noise(c, 0.6, 0.25, 'lowpass', 600, 0.7, 180) },
    death() { const c = ok('death', 200); if (!c) return; blip(c, 240, 0.9, 'sawtooth', 0.32, 40); blip(c, 120, 1.0, 'square', 0.22, 30); noise(c, 0.9, 0.3, 'lowpass', 800, 1, 80) },
    tooClose() { const c = ok('tc', 480); if (!c) return; blip(c, 320, 0.06, 'square', 0.1, 200) },
    summon() { const c = ok('summon', 120); if (!c) return; blip(c, 300, 0.3, 'sawtooth', 0.18, 520); blip(c, 200, 0.34, 'square', 0.14, 360, 0.04); noise(c, 0.25, 0.16, 'bandpass', 1200, 1.4, 600) },
    minionDeath() { const c = ok('mdeath', 40); if (!c) return; blip(c, 380, 0.12, 'square', 0.16, 120); noise(c, 0.08, 0.2, 'highpass', 1800) },
    phaseShift() { const c = ok('phase', 200); if (!c) return; blip(c, 160, 0.7, 'sawtooth', 0.32, 70); blip(c, 320, 0.5, 'square', 0.18, 540, 0.05); noise(c, 0.6, 0.28, 'lowpass', 900, 0.8, 200) },
    gust() { const c = ok('gust', 110); if (!c) return; noise(c, 0.32, 0.3, 'bandpass', 900, 0.7, 2600); blip(c, 600, 0.18, 'sine', 0.08, 1200) },
    playerDeath() { const c = ok('pdeath', 500); if (!c) return; blip(c, 220, 1.3, 'sawtooth', 0.34, 28); blip(c, 95, 1.5, 'square', 0.22, 22, 0.06); noise(c, 1.1, 0.3, 'lowpass', 480, 1, 60); blip(c, 70, 0.5, 'sine', 0.32, 48); blip(c, 70, 0.5, 'sine', 0.3, 48, 0.6) },
    fireCast() { const c = ok('fcast', 50); if (!c) return; blip(c, 200, 0.22, 'sawtooth', 0.14, 560); noise(c, 0.22, 0.2, 'bandpass', 1500, 0.7, 3400) },
    firebolt() { const c = ok('fbolt', 45); if (!c) return; blip(c, 520, 0.14, 'sawtooth', 0.18, 200); noise(c, 0.12, 0.2, 'bandpass', 1900, 0.7, 600) },
    fireball() { const c = ok('fball', 70); if (!c) return; blip(c, 300, 0.32, 'sawtooth', 0.24, 90); blip(c, 150, 0.36, 'square', 0.16, 70, 0.04); noise(c, 0.3, 0.3, 'lowpass', 1300, 0.8, 380) },
    explosion() { const c = ok('expl', 55); if (!c) return; blip(c, 120, 0.4, 'sawtooth', 0.3, 38); noise(c, 0.35, 0.34, 'lowpass', 950, 1, 130); blip(c, 70, 0.5, 'sine', 0.22, 30, 0.02) },
    meteorCast() { const c = ok('mcast', 200); if (!c) return; blip(c, 90, 0.7, 'sawtooth', 0.2, 230); noise(c, 0.7, 0.16, 'bandpass', 700, 0.6, 1700) },
    meteorImpact() { const c = ok('mimp', 150); if (!c) return; blip(c, 150, 0.8, 'sawtooth', 0.34, 28); blip(c, 60, 1.0, 'square', 0.26, 22, 0.04); noise(c, 0.8, 0.4, 'lowpass', 820, 1, 80) },
    ability() { const c = ok('abil', 40); if (!c) return; blip(c, 520, 0.2, 'sine', 0.2, 980); blip(c, 780, 0.2, 'triangle', 0.12, 1400) },
    victory() { const c = ok('vic', 300); if (!c) return;[523, 659, 784, 1047].forEach((f, i) => blip(c, f, 0.22, 'triangle', 0.22, undefined, i * 0.12)) },
    loot() { const c = ok('loot', 120); if (!c) return; blip(c, 880, 0.1, 'triangle', 0.18, 1320); blip(c, 1320, 0.12, 'sine', 0.14, undefined, 0.08) },
    // ── ability-specific SFX ──
    slam() { const c = ok('slam', 60); if (!c) return; blip(c, 90, 0.34, 'sawtooth', 0.3, 40); noise(c, 0.3, 0.34, 'lowpass', 800, 1, 120); blip(c, 60, 0.4, 'sine', 0.22, 30, 0.02) },
    rage() { const c = ok('rage', 200); if (!c) return; blip(c, 110, 0.5, 'sawtooth', 0.28, 330); blip(c, 165, 0.5, 'square', 0.16, 495, 0.05); noise(c, 0.4, 0.16, 'bandpass', 700, 0.7, 1800) },
    charge() { const c = ok('charge', 80); if (!c) return; noise(c, 0.3, 0.32, 'bandpass', 600, 0.8, 2600); blip(c, 180, 0.26, 'sawtooth', 0.16, 420) },
    chargeHit() { const c = ok('chit', 60); if (!c) return; blip(c, 120, 0.3, 'square', 0.3, 50); noise(c, 0.22, 0.34, 'lowpass', 1100, 1, 200); blip(c, 70, 0.34, 'sine', 0.2, 36, 0.02) },
    whirl() { const c = ok('whirl', 150); if (!c) return; noise(c, 0.28, 0.22, 'bandpass', 1200, 1.1, 520) },
    powerShot() { const c = ok('pshot', 80); if (!c) return; blip(c, 700, 0.16, 'sawtooth', 0.26, 180); blip(c, 1200, 0.14, 'square', 0.14, 400, 0.02); noise(c, 0.1, 0.3, 'highpass', 2600) },
    trapSet() { const c = ok('tset', 90); if (!c) return; blip(c, 420, 0.07, 'square', 0.16, 240); blip(c, 300, 0.06, 'square', 0.12, 180, 0.05) },
    trapSnap() { const c = ok('tsnap', 80); if (!c) return; blip(c, 600, 0.06, 'square', 0.2, 160); noise(c, 0.14, 0.26, 'bandpass', 1400, 1.4, 500); blip(c, 220, 0.2, 'sawtooth', 0.14, 500, 0.04) },
    rainArrows() { const c = ok('rain', 150); if (!c) return; noise(c, 0.5, 0.24, 'bandpass', 1600, 0.6, 700); for (let i = 0; i < 4; i++) blip(c, 900, 0.08, 'triangle', 0.1, 300, i * 0.08) },
    arcaneBolt() { const c = ok('abolt', 50); if (!c) return; blip(c, 700, 0.2, 'sine', 0.2, 1500); blip(c, 1050, 0.2, 'triangle', 0.12, 2100, 0.02); noise(c, 0.1, 0.14, 'highpass', 3000) },
    shieldUp() { const c = ok('shup', 120); if (!c) return; blip(c, 300, 0.4, 'sine', 0.18, 760); blip(c, 600, 0.5, 'triangle', 0.1, 900); blip(c, 900, 0.3, 'sine', 0.08, 1200, 0.06) },
    shieldHit() { const c = ok('shit', 50); if (!c) return; blip(c, 1200, 0.1, 'sine', 0.18, 700); blip(c, 1800, 0.08, 'triangle', 0.1, 1100) },
    blink() { const c = ok('blink', 60); if (!c) return; blip(c, 1200, 0.12, 'sine', 0.16, 300); blip(c, 300, 0.12, 'sine', 0.14, 1200, 0.02); noise(c, 0.1, 0.16, 'bandpass', 2000, 1.5, 600) },
    // ── elemental / ambient SFX ──
    thunder() { const c = ok('thndr', 70); if (!c) return; noise(c, 0.3, 0.32, 'lowpass', 1200, 0.8, 200); blip(c, 200, 0.18, 'sawtooth', 0.2, 1400); blip(c, 80, 0.4, 'sine', 0.2, 40, 0.04) },
    zap() { const c = ok('zap', 40); if (!c) return; blip(c, 1400, 0.07, 'sawtooth', 0.16, 600); noise(c, 0.05, 0.18, 'highpass', 4000) },
    webShot() { const c = ok('webs', 50); if (!c) return; blip(c, 360, 0.12, 'triangle', 0.14, 140); noise(c, 0.1, 0.18, 'bandpass', 1100, 1.2, 400) },
    poisonHit() { const c = ok('pois', 220); if (!c) return; blip(c, 180, 0.18, 'sine', 0.12, 110); noise(c, 0.2, 0.1, 'bandpass', 600, 1.6, 300) },
    lavaBubble() { const c = ok('lava', 300); if (!c) return; blip(c, 90, 0.22, 'sine', 0.14, 150); noise(c, 0.16, 0.07, 'lowpass', 500, 1, 200) },
    wingFlap() { const c = ok('wing', 200); if (!c) return; noise(c, 0.22, 0.2, 'lowpass', 700, 0.8, 300); blip(c, 140, 0.16, 'sine', 0.09, 90) },
    emberSizzle() { const c = ok('ember', 90); if (!c) return; noise(c, 0.2, 0.18, 'bandpass', 2400, 0.8, 800) },
    // ── UI / progression ──
    unlock() { const c = ok('unlock', 200); if (!c) return;[523, 659, 784, 1047].forEach((f, i) => blip(c, f, 0.14, 'triangle', 0.16, undefined, i * 0.07)) },
    uiHover() { const c = ok('hover', 50); if (!c) return; blip(c, 520, 0.04, 'sine', 0.07, 700) },
  }
})()

/* ═══ TYPES ═══ */
type WeaponId = 'sword' | 'bow' | 'staff' | 'hollow'
type BossId = 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8
// bosses on the hunt-select carousel (7 = the Hunter: only ever met at the end of the Hollow King hunt)
const HUNT_COUNT = 7
const BOSS_TRACK = ['spider', 'drake', 'griffin', 'wyrm', 'golem', 'warden', 'king', 'hunter', 'dragon'] as const
// the carousel of quarries (7 = the Hunter is never picked; 8 = the Dragon, the Prologue)
const PICK: BossId[] = [0, 1, 2, 3, 4, 5, 6, 8]
type GearId = 'spider_fang' | 'venom_bow' | 'web_amulet' | 'drake_sword' | 'fire_staff' | 'ember_armor' | 'thunder_blade' | 'storm_bow' | 'feather_boots' | 'wyrm_scale' | 'stone_heart' | 'warden_aegis' | 'dragon_tooth' | 'dragon_armor' | 'quarry_stalker' | 'warden_staff' | 'warden_robes' | 'king_mace' | 'hollow_crown' | 'ninja_katana'

interface WeaponDef {
  id: WeaponId; name: string; icon: string; color: string
  element: 'lightning' | 'fire' | 'arcane'
  dmg: number; range: number; atkCd: number
  desc: string; abilities: AbilityDef[]
}
interface AbilityDef { key: string; name: string; desc: string; cd: number; icon: string }
interface BossDef {
  id: BossId; name: string; color: string; icon: string
  element: 'poison' | 'fire' | 'lightning' | 'ice' | 'earth' | 'spirit' | 'royal' | 'dragon'; lore: string
  hp: number; size: number; enrageAt: number
  rewards: GearId[]; arenaType: ArenaType
}
type ArenaType = 'spider' | 'drake' | 'griffin' | 'wyrm' | 'golem' | 'warden' | 'king' | 'dragon'
// bosses that demand a melee AND a ranged weapon (swapped mid-fight)
const isDualBoss = (id: number) => id === 3 || id === 4 || id === 5
// the Dragon demands all three: a blade, a bow and a staff
const isTriBoss = (id: number) => id === 8
// which kind of weapon a hit came from (set around projectile / sky-arrow hits; else the active slot decides)
let HIT_KIND: DKind | null = null
let HIT_AT: V2 | null = null            // where on the Dragon's body the current hit landed
interface GearDef { id: GearId; name: string; icon: string; desc: string }
interface Projectile {
  id: number; pos: V2; vel: V2; dmg: number; radius: number
  fromBoss: boolean; life: number; color: string
  aoe?: number; poison?: boolean; isWeb?: boolean
  isPowerShot?: boolean; isFireball?: boolean; isLightning?: boolean; isFeather?: boolean; isVenom?: boolean; isArrow?: boolean; isArcane?: boolean; isFirebolt?: boolean; isIce?: boolean; isRock?: boolean
  trail?: V2[]
  dk?: DKind        // the Dragon: which weapon loosed it
}
interface BossAttack { type: string; telegraphTime: number; elapsed: number; active: boolean; data: AttackData }
interface AttackData {
  lanes?: { o: V2; a: number }[]; len?: number   // Boulder Roll lanes
  targetPos?: V2; angle?: number; coneAngle?: number; coneRange?: number; radius?: number
  projSpeed?: number; dmg?: number; count?: number; duration?: number; elapsed?: number; strikeIndex?: number; traveled?: number
  targets?: V2[]   // Golem: queued landing spots for boulder barrage / avalanche
}
interface DamageNumber { id: number; pos: V2; val: number; life: number; maxLife: number; isPlayer: boolean; crit?: boolean; vx?: number; text?: string }
interface Particle { id: number; pos: V2; vel: V2; life: number; maxLife: number; color: string; size: number }
interface SlowTrap { id: number; pos: V2; life: number; fromPlayer: boolean; col?: string; zone?: 'poison' | 'fire' | 'lightning' | null; dmg?: number }
interface HazardZone { id: number; pos: V2; radius: number; type: 'poison' | 'fire' | 'lightning' | 'web' | 'ice' | 'quake' | 'soul'; dps: number; life: number; maxLife: number }
interface AttackFlash { angle: number; timer: number; maxTimer: number; type: 'slash' | 'slam' | 'shot' | 'magic' | 'shadow' | 'power_shot' | 'greatslash'; color: string }
// Transient ability visual-effects layer (shockwaves, novas, muzzle stars, cast runes)
interface Fx { id: number; type: 'shock' | 'nova' | 'star' | 'rune'; pos: V2; timer: number; maxTimer: number; color: string; radius: number; rot: number }
interface SkyArrow { id: number; targetPos: V2; warnTimer: number; hit: boolean; dmg: number; kind?: 'arrow' | 'meteor' | 'lantern'; col?: string; zone?: 'poison' | 'fire' | 'lightning' | null; hostile?: boolean }
interface EnvObject { type: 'rock' | 'bone' | 'skull' | 'web' | 'ruin' | 'crystal' | 'nest' | 'claw'; pos: V2; size: number; angle: number; variant: number }
// Golem boulders: solid obstacles — block the hunter and every projectile (his and yours)
interface Boulder { id: number; pos: V2; r: number; life: number; maxLife: number; land: number; seed: number }
// Golem fight state: exposed core windows + the split-quarry chasm (axis 'x' = vertical chasm at x = at)
interface GolemState {
  coreOpen: boolean; coreTimer: number; coreDmg: number; coreTarget: number; coreCycle: number
  split: 0 | 1 | 2; crackT: number; axis: 'x' | 'y'; at: number; half: number
  bossSide: number; pSide: number; grab: number
  weak: boolean   // after the split his core stays exposed for good: bows and staves hit it hard
  pVel: V2; lastP: V2; stepT: number
}
// a rock in the air: its landing ring warns first, then it hits
interface FallRock { pos: V2; t: number; maxT: number; r: number; dmg: number; boulder: boolean; seed: number }
// a boulder rolling down a lane (Boulder Roll): hurts on touch, shatters on walls and cover stones
interface RollRock { pos: V2; vel: V2; r: number; dmg: number; hit: boolean; spin: number; seed: number; life: number }
interface Minion {
  id: number; pos: V2; vel: V2; hp: number; maxHp: number; hitFlash: number; atkCd: number; legPhase: number; spawnAnim: number
  // Hollow Warden minions (absent = spiderling)
  kind?: WMinionKind; face?: number; swing?: number; open?: number; fireT?: number; aimT?: number; immCd?: number
  any?: boolean     // the King's guard: any weapon hurts them (his hunt is single-weapon)
  flee?: number     // called home: running for the gate
  drake?: boolean   // the Dragon's whelps
  c?: CloneAi       // the Warden's echo
}
// the Warden's echo: a ghost of himself that fights with his own axe — only ranged attacks and magic can hurt it
interface CloneAi { st: 'move' | 'tele' | 'rec'; t: number; tele: number; type: string; ang: number; tp: V2; cd: number; swing: number; swingK: 0 | 1 | 2; side: number }
// Hollow Warden (the King's court too): Sky Sentries take ranged damage only, Iron Guards melee only; the Warden's echo is ranged only
type WMinionKind = 'sentry' | 'guard' | 'clone'
interface WardenState {
  shield: boolean; stage: 'wave' | 'window' | 'reform'; wave: number; stageT: number
  queue: { kind: WMinionKind; at: number }[]; spawnClock: number
  mortars: { pos: V2; t: number; r: number }[]
  echoes: { t: number; o: V2; a: number; len: number; dmg: number }[]   // the thrown axe, coming back down its lane
  swing: number; swingK: 0 | 1 | 2   // axe swing animation: overhead / backhand sweep / full spin
}
// a hollowling — one of the little minions. The Hollow King keeps them; the Hunter hunts them.
interface Kin { id: number; pos: V2; hp: number; face: number; t: number; state: 'hide' | 'run' | 'safe' | 'held' | 'cower'; spd: number; home: V2; hitFlash: number; wp: number }
interface KingState {
  musters: number; musterT: number; fallback: number; resolve: number
  mortars: { pos: V2; t: number; r: number }[]
  stage: 'fight' | 'rush' | 'shield'; shieldKin: number; shieldT: number; shieldCd: number; floorOn: boolean
  rubbleCd: number; callT: number
}
// the Hunter (the hero you came in as) — every number below is read from the loadout you brought
interface MirrorState {
  wpn: WeaponDef; gear: GearId[]; wid: string
  cds: number[]; atkT: number; rage: number; whirl: number; shield: number; swing: number; swingA: number
  dashT: number; dashV: V2; face: number; walk: number; moving: boolean
  flash: AttackFlash | null; mage: number; trail: Array<{ pos: V2; a: number }>
  survivors: number; lost: number; spawned: number; toSpawn: number; spawnT: number
  prey: number; preyT: number; farT: number; hits: number; poisonP: number
  kingTime: number; retries: number; stuckT: number; lastPos: V2; lastP: V2; wp: V2 | null
  speech: { text: string; t: number } | null
  pl: PlayerState            // the Hunter's body, drawn with the hero renderer
  swingT: number; tf: number // melee wind-up; gear tier damage factor
}
interface Buddy { id: number; pos: V2; t: number; bite: number; face: number }
interface CutState { t: number; step: number; kin: V2; skip: boolean; wpn: WeaponDef; gear: GearId[]; kingTime: number }
interface GS {
  phase: 'playing' | 'dying' | 'player_dying' | 'victory' | 'defeat' | 'cutscene'
  bid: BossId                // the boss this state is fighting (the Hollow King hunt swaps in the Hunter mid-run)
  kin: Kin[]; nextKinId: number
  king: KingState | null     // Hollow King only
  mirror: MirrorState | null // the Hunter only
  buddies: Buddy[]           // Hollowling W: Pile On!
  burrow: { t: number; dir: V2 } | null   // Hollowling E: Burrow
  bigKing: number            // Hollowling R: Little Big King
  cut: CutState | null       // the Hollow King → Hunter cutscene
  forceKnock: number         // the King's blows send you flying even through knockback-immune plate
  player: PlayerState; boss: BossState
  projectiles: Projectile[]; bossAttack: BossAttack | null; nextAttackTimer: number
  damageNums: DamageNumber[]; particles: Particle[]; slowTraps: SlowTrap[]; zones: HazardZone[]
  attackFlash: AttackFlash | null; screenShake: number; bossDeathAnim: number; playerDeathAnim: number
  meleeHit: { timer: number; maxTimer: number; dmg: number; reach: number; arc: number; angle: number; hit: boolean; proc: boolean } | null
  lavaParticles: Particle[]; skyArrows: SkyArrow[]; envObjects: EnvObject[]
  nextProjId: number; nextDmgId: number; nextPartId: number; nextTrapId: number; nextZoneId: number
  gtime: number; bossEnraged: boolean; poisonTimer: number; playerDmgFlash: number; tooCloseFlash: number; hpBarFlash: number
  chainHits: number; chainResetTimer: number
  rageActive: boolean; rageTimer: number
  bullChargeDash: { active: boolean; vel: V2; timer: number }
  whirlwindActive: boolean; whirlwindTimer: number
  camX: number; camY: number
  webProcAnim: { timer: number; pos: V2 } | null
  bossFlightAngle: number; bossFlightSpeed: number
  bossFlightRadius: number; bossFlightCenter: V2
  griffinState: { mode: number; timer: number; dive: V2; shotT: number }
  bossFleeTimer: number
  tailWhipCd: number
  snakeTrail: Array<{x: number; y: number}>
  minions: Minion[]; nextMinionId: number
  bossDesperate: boolean; phaseBanner: { text: string; sub: string; timer: number } | null
  sigTimer: number
  mageCircle: number
  bossDmgTakenMult: number   // <1 hardens the boss (Spider stage-3 carapace)
  fx: Fx[]                   // transient ability effects
  manaShieldTimer: number    // staff W — glowing dome around the player while active
  god: boolean   // super-admin God Mode — player takes no damage
  hitstop: number            // brief simulation freeze on heavy impacts (game feel)
  bossHpDisplay: number      // lagging "chip damage" ghost of the boss HP bar
  playerHpDisplay: number    // lagging "chip damage" ghost of the player HP bar
  combo: number; comboTimer: number; maxCombo: number; totalHits: number   // hit-chain combo meter
  introTimer: number         // cinematic boss-intro overlay countdown
  comboQueue: string[]       // queued follow-up attacks for multi-hit boss combos
  dmgGate: 'both' | 'melee' | 'ranged'   // Frost Wyrm: which damage type can hurt the boss right now
  wyrmFlying: boolean        // Frost Wyrm aerial (ranged-only) vs grounded (melee-only) stance
  wyrmPhaseTimer: number     // minimum time to hold a stance before it can swap
  wyrmStagger: number        // damage dealt in the current stance; fills to force a stance swap
  wyrmStaggerMax: number     // stance-swap damage threshold (you MUST hurt it in this stance to flip it)
  wyrmWing: number           // 0 = wings folded (grounded/melee) → 1 = wings spread (airborne/ranged)
  zoom: number               // camera zoom (<1 = zoomed out for a grander scale, e.g. the Frost Wyrm)
  playerScale: number        // render scale of the hunter (smaller vs a colossal boss)
  immuneFxCd: number         // throttle for "IMMUNE" deflect feedback
  activeSlot: number         // dual-weapon loadout: 0 = melee, 1 = ranged (set by the component each frame)
  altWeapon: { name: string; color: string; melee: boolean } | null   // the stowed weapon, for the HUD swap indicator
  boulders: Boulder[]; nextBoulderId: number
  rocks: FallRock[]; rolls: RollRock[]
  golem: GolemState | null   // Faultbreaker only
  warden: WardenState | null // Hollow Warden only
  dragon: DragonState | null // the Dragon only
}
interface PlayerState {
  pos: V2; vel: V2; targetPos: V2 | null
  hp: number; maxHp: number; atkTimer: number
  iframeTimer: number; dodgeTimer: number; dodgeCd: number; dodgeVel: V2; dodgeTrail: V2[]
  hitFlash: number; abilityCds: number[]; abilityReadyFlash: number[]; slowTimer: number; knockbackVel: V2
  featherCharges: number; featherRecharge: number[]
  webTrapPlaced: boolean; dodgeChargeMode: boolean; facing: number
  gearHitCount: number; webProcCd: number
  shadowDashTrail: Array<{ pos: V2; a: number }>
  walkPhase: number; moving: boolean
}
interface BossState {
  pos: V2; hp: number; maxHp: number; stunTimer: number; slowTimer: number
  reflectDmg: number; angle: number; legPhase: number; spinePulse: number; lightningPhase: number; hitFlash: number
}

/* ═══ WEAPON DEFINITIONS ═══ */
const WEAPON_DEFS: WeaponDef[] = [
  {
    id: 'sword', name: 'Starter Sword', icon: '⚔️', color: '#E74C3C', element: 'fire',
    dmg: 48, range: 100, atkCd: 0.66,
    desc: 'Aggressive melee fighter. Close the distance and unleash devastating slams, rages, and charges.',
    abilities: [
      { key: 'Q', name: 'Ground Slam', desc: 'Shockwave — 130 dmg AOE, 130px radius', cd: 6, icon: 'slam' },
      { key: 'W', name: 'Rage', desc: '+60% damage for 8s', cd: 18, icon: 'rage' },
      { key: 'E', name: 'Bull Charge', desc: 'Rush toward cursor — 150 dmg on boss impact', cd: 9, icon: 'charge' },
      { key: 'R', name: 'Whirlwind', desc: 'Spin 3s — 70 dmg/s within 100px', cd: 25, icon: 'whirl' },
    ],
  },
  {
    id: 'bow', name: 'Starter Bow', icon: '🏹', color: '#2ECC71', element: 'lightning',
    dmg: 35, range: 480, atkCd: 0.46,
    desc: 'Precision long-range archer. Rain death from afar with power shots, traps, and sky arrows.',
    abilities: [
      { key: 'Q', name: 'Power Shot', desc: 'Massive gold arrow — 120 dmg, stuns boss 0.6s', cd: 5, icon: 'powershot' },
      { key: 'W', name: 'Trap', desc: 'Snap trap at cursor — 130 dmg + 3s slow on trigger', cd: 10, icon: 'trap' },
      { key: 'E', name: 'Shadow Dash', desc: 'Dash in move direction with full invulnerability', cd: 7, icon: 'dash' },
      { key: 'R', name: 'Rain of Arrows', desc: '3 sky arrows — 80 dmg each at cursor', cd: 20, icon: 'rain' },
    ],
  },
  {
    id: 'staff', name: 'Starter Staff', icon: '🔮', color: '#9B59B6', element: 'arcane',
    dmg: 36, range: 540, atkCd: 0.62,
    desc: 'Arcane artillery. Longest range in the game with rapid, hard-hitting bolts and devastating spells. Master positioning to dominate.',
    abilities: [
      { key: 'Q', name: 'Arcane Bolt', desc: 'Fast arcane missile — 185 dmg toward cursor', cd: 5, icon: 'bolt' },
      { key: 'W', name: 'Mana Shield', desc: '2.5s bubble — blocks ALL incoming damage', cd: 14, icon: 'shield' },
      { key: 'E', name: 'Arcane Surge', desc: 'Blink toward cursor and erupt — 175 dmg nova on arrival', cd: 8, icon: 'surge' },
      { key: 'R', name: 'Meteor', desc: 'Giant meteor — 430 dmg in 110px AOE at cursor', cd: 22, icon: 'meteor' },
    ],
  },
  {
    id: 'hollow', name: 'Hollowling', icon: '🏮', color: '#ffcf6b', element: 'arcane',
    dmg: 30, range: 300, atkCd: 0.32,
    desc: 'One of the little ones. No gear — claws up close, a lantern-ember sling at range, and tricks no hunter has.',
    abilities: [
      { key: 'Q', name: 'Lantern Toss', desc: 'Hurl your lantern — bursts in spirit fire, 170 dmg in 110px', cd: 4, icon: 'lantern' },
      { key: 'W', name: 'Pile On!', desc: 'Five friends swarm your target for 5s', cd: 14, icon: 'pile' },
      { key: 'E', name: 'Burrow', desc: 'Dig under, untouchable — erupt beneath the cursor, 140 dmg + stun', cd: 7, icon: 'burrow' },
      { key: 'R', name: 'Little Big King', desc: 'Wear the crown for 7s — huge, tough, x2.2 damage', cd: 30, icon: 'crown' },
    ],
  },
]
const HOLLOW_WPN = WEAPON_DEFS.find(w => w.id === 'hollow')!

/* ═══ BOSS DEFINITIONS ═══ */
const BOSS_DEFS: BossDef[] = [
  {
    id: 0, name: 'Spider Queen', color: '#8E44AD', icon: '🕷️', element: 'poison',
    lore: 'Ancient arachnid empress of the deep caverns. Her venom melts armor. Her webs trap the bravest hunters.',
    hp: 6190, size: 90, enrageAt: 0.40,
    rewards: ['spider_fang', 'venom_bow', 'web_amulet'], arenaType: 'spider',
  },
  {
    id: 1, name: 'Lava Drake', color: '#E67E22', icon: '🐉', element: 'fire',
    lore: 'Born in the molten core. Ancient and enormous. Her fire melts stone. Her claws split mountains.',
    hp: 10080, size: 115, enrageAt: 0.38,
    rewards: ['drake_sword', 'fire_staff', 'ember_armor'], arenaType: 'drake',
  },
  {
    id: 2, name: 'Storm Griffin', color: '#F1C40F', icon: '🦅', element: 'lightning',
    lore: 'Skyborn predator. Commands the storms. Every wingbeat calls lightning from dark thunderheads.',
    hp: 12240, size: 100, enrageAt: 0.30,
    rewards: ['thunder_blade', 'storm_bow', 'feather_boots'], arenaType: 'griffin',
  },
  {
    id: 3, name: 'Frost Wyrm', color: '#7fd4ff', icon: '🐲', element: 'ice',
    lore: 'An eternal frost-dragon of the frozen peaks. Grounded, its scales turn every arrow; aloft, no blade can reach it. Strike when it shows its weakness.',
    hp: 8400, size: 150, enrageAt: 0.42,
    rewards: ['wyrm_scale'], arenaType: 'wyrm',
  },
  {
    id: 4, name: 'Faultbreaker', color: '#d9a05a', icon: '🗿', element: 'earth',
    lore: 'The Rock Golem of the Split Quarry. Arrows chip his stone hide; blades crack it. At his heart burns a core that only opens when he braces to break the world.',
    hp: 14400, size: 120, enrageAt: 0.60,
    rewards: ['stone_heart', 'quarry_stalker', 'ninja_katana'], arenaType: 'golem',
  },
  {
    id: 5, name: 'The Hollow Warden', color: '#a58bff', icon: '🛡️', element: 'spirit',
    lore: 'An empty suit of gate-armour that still keeps the Broken Gate. When he forms his ward he splits off an echo of himself — blades pass through it, only bows and spells can bring it down. Break the ward and he kneels, open to the axe.',
    hp: 9000, size: 92, enrageAt: 0.60,
    rewards: ['warden_aegis', 'warden_staff', 'warden_robes'], arenaType: 'warden',
  },
  {
    id: 6, name: 'The Hollow King', color: '#e0b860', icon: '👑', element: 'royal',
    lore: 'He guards the last sealed gate. Every minion you have cut down came from behind it. He knocks hunters across his court, breaks their cover, and calls his own back home.',
    hp: 15600, size: 104, enrageAt: 0.55,
    rewards: ['king_mace', 'hollow_crown'], arenaType: 'king',
  },
  {
    id: 7, name: 'The Hunter', color: '#e8dcc0', icon: '🗡️', element: 'royal',
    lore: 'The hero you built. Your weapon, your armour, your abilities.',
    hp: 6000, size: 20, enrageAt: 0.5,
    rewards: [], arenaType: 'king',
  },
  {
    id: 8, name: 'The Elder Dragon', color: '#ff6a2a', icon: '🐉', element: 'dragon',
    lore: 'The oldest tale they tell: the Elder Dragon of the sky-fortress, and the Hunter who went up to meet it alone. The bow for its wings, the blade for its legs, the staff for its runes.',
    hp: 60000, size: 200, enrageAt: 0,   // the Elder Dragon: four acts, ~10 minutes
    rewards: ['dragon_tooth', 'dragon_armor'], arenaType: 'dragon',
  },
]

/* ═══ GEAR DEFINITIONS ═══ */
const GEAR_DEFS: Record<GearId, GearDef> = {
  spider_fang:   { id: 'spider_fang',   name: 'Spider Fang Daggers', icon: '🗡️', desc: 'Dual daggers — attack ~50% faster (Spider-tier upgrade)' },
  venom_bow:     { id: 'venom_bow',     name: 'Venom Bow',           icon: '🏹', desc: '+12% damage and arrows inflict 32 dmg/s poison for 5s (Spider-tier upgrade)' },
  web_amulet:    { id: 'web_amulet',    name: 'Web Armour',          icon: '🕸️', desc: 'Webbed plating — reduces incoming damage by 22%, plus 10% chance on hit to web-stun the boss 1.5s' },
  drake_sword:   { id: 'drake_sword',   name: 'Drake Greatsword',    icon: '⚔️', desc: '+75% damage, 15% chance to stun boss on hit (Drake-tier upgrade)' },
  fire_staff:    { id: 'fire_staff',    name: 'Fire Staff',          icon: '🔥', desc: 'Casts 20% faster. Basics become splashing firebolts (+140% dmg, scorch the ground). Q hurls a Fireball — 120px AOE, 270 dmg (Drake-tier upgrade)' },
  ember_armor:   { id: 'ember_armor',   name: 'Ember Armour',        icon: '🛡️', desc: 'Heavy ember plate — reduces all incoming damage by 45% and grants +30 max HP' },
  thunder_blade: { id: 'thunder_blade', name: 'Thunder Blade',       icon: '⚡', desc: 'Every 3rd hit calls a lightning strike (+150 bonus dmg) (Griffin-tier upgrade)' },
  storm_bow:     { id: 'storm_bow',     name: 'Storm Bow',           icon: '🌩️', desc: '+100% damage; arrows are lightning bolts — 50 dmg AOE on impact (Griffin-tier upgrade)' },
  feather_boots: { id: 'feather_boots', name: 'Feather Armour',      icon: '🪶', desc: 'Feather-light — +22% move speed. No damage reduction.' },
  warden_aegis:  { id: 'warden_aegis',  name: "Warden's Aegis",     icon: '🛡️', desc: 'Gate-warden plate — reduces all incoming damage by 50%, grants +50 max HP and makes you immune to knockback and slows (Warden-tier upgrade)' },
  stone_heart:   { id: 'stone_heart',   name: 'Stoneheart Plate',    icon: '🗿', desc: 'Golem-forged HEAVY plate — reduces all incoming damage by 50%, grants +50 max HP and makes you immune to knockback. It is heavy: you move 20% slower (Golem-tier upgrade)' },
  ninja_katana:  { id: 'ninja_katana',  name: 'Shadow Katana',       icon: '🗡️', desc: 'A long ninja blade from the quarry — enormous reach, +40% damage and a swift draw (Golem-tier upgrade)' },
  quarry_stalker:{ id: 'quarry_stalker',name: 'Quarry Stalker Leathers', icon: '🥾', desc: 'Light ranged armour cut from the quarry — +30% damage with bows and spells, 25% less damage taken, +10% move speed (Golem-tier upgrade)' },
  warden_staff:  { id: 'warden_staff',  name: "Warden's Staff",      icon: '🔱', desc: 'The gate-keeper\'s own staff — spirit bolts hit +130% harder, splash on impact, abilities hit 30% harder and recharge 30% faster, and the staff channels 15% faster (Warden-tier upgrade)' },
  warden_robes:  { id: 'warden_robes',  name: "Warden's Spirit Robes", icon: '🧙', desc: 'Mage robes woven from gate-light — abilities recharge 35% faster, +20% damage with bows and spells, 15% less damage taken, +20 max HP (Warden-tier upgrade)' },
  king_mace:     { id: 'king_mace',     name: "The King's Mace",     icon: '🔨', desc: 'The Hollow King\'s mace — slow, crushing blows for +110% damage in a wide arc, 12% chance to stagger the boss (King-tier upgrade)' },
  hollow_crown:  { id: 'hollow_crown',  name: 'Hollow Crown',        icon: '👑', desc: '"I thought you and the king died." Wearing it makes you a GHOST — you take no damage and can fight any boss, but nothing you do while ghostly sets a high score, best time or leaderboard rank.' },
  dragon_tooth:  { id: 'dragon_tooth',  name: 'Dragon Tooth Dagger', icon: '🦷', desc: 'A fang of the Elder Dragon — +25% damage, and every 4th hit bursts in dragonfire (+120 dmg) (Dragon-tier upgrade)' },
  dragon_armor:  { id: 'dragon_armor',  name: 'Dragonscale Armour',  icon: '🐉', desc: 'Obsidian dragon scale with a living ember heart — reduces incoming damage by 30%, +25 max HP, and burning ground cannot touch you' },
  wyrm_scale:    { id: 'wyrm_scale',    name: 'Wyrm Scale Armour',   icon: '❄️', desc: 'Frost-forged dragon plate — reduces all incoming damage by 40% and makes you immune to slows (Wyrm-tier upgrade)' },
}
const GEAR_CATEGORY: Record<GearId, 'attack' | 'defense'> = {
  spider_fang: 'attack', venom_bow: 'attack', web_amulet: 'defense',
  drake_sword: 'attack', fire_staff: 'attack', ember_armor: 'defense',
  thunder_blade: 'attack', storm_bow: 'attack', feather_boots: 'defense',
  wyrm_scale: 'defense', stone_heart: 'defense', warden_aegis: 'defense',
  dragon_tooth: 'attack', dragon_armor: 'defense',
  quarry_stalker: 'defense', warden_staff: 'attack', warden_robes: 'defense', king_mace: 'attack', hollow_crown: 'defense', ninja_katana: 'attack',
}

/* ═══ WEAPON SELECT (base weapons + unlocked weapon rewards) ═══ */
interface LoadoutWeapon { id: string; base: WeaponId; gear: GearId | null; unlock: GearId | null; name: string; icon: string; color: string; sub: string }
const LOADOUT_WEAPONS: LoadoutWeapon[] = [
  { id: 'sword',         base: 'sword', gear: null,            unlock: null,            name: 'Starter Sword',       icon: '⚔️', color: '#E74C3C', sub: 'Melee • balanced' },
  { id: 'bow',           base: 'bow',   gear: null,            unlock: null,            name: 'Starter Bow',         icon: '🏹', color: '#2ECC71', sub: 'Ranged • precise' },
  { id: 'staff',         base: 'staff', gear: null,            unlock: null,            name: 'Starter Staff',       icon: '🔮', color: '#9B59B6', sub: 'Ranged • arcane' },
  { id: 'spider_fang',   base: 'sword', gear: 'spider_fang',   unlock: 'spider_fang',   name: 'Spider Fang Daggers', icon: '🗡️', color: '#8E44AD', sub: 'Melee • +40% attack speed' },
  { id: 'venom_bow',     base: 'bow',   gear: 'venom_bow',     unlock: 'venom_bow',     name: 'Venom Bow',           icon: '🏹', color: '#8E44AD', sub: 'Ranged • poison DoT' },
  { id: 'drake_sword',   base: 'sword', gear: 'drake_sword',   unlock: 'drake_sword',   name: 'Drake Greatsword',    icon: '⚔️', color: '#E67E22', sub: 'Melee • +35% dmg, stun' },
  { id: 'fire_staff',    base: 'staff', gear: 'fire_staff',    unlock: 'fire_staff',    name: 'Fire Staff',          icon: '🔥', color: '#E67E22', sub: 'Ranged • splash firebolts + fireball Q' },
  { id: 'thunder_blade', base: 'sword', gear: 'thunder_blade', unlock: 'thunder_blade', name: 'Thunder Blade',       icon: '⚡', color: '#F1C40F', sub: 'Melee • lightning every 3rd hit' },
  { id: 'dragon_tooth',  base: 'sword', gear: 'dragon_tooth',  unlock: 'dragon_tooth',  name: 'Dragon Tooth Dagger', icon: '🦷', color: '#ff6a2a', sub: 'Melee • dragonfire every 4th hit' },
  { id: 'ninja_katana',  base: 'sword', gear: 'ninja_katana',  unlock: 'ninja_katana',  name: 'Shadow Katana',       icon: '🗡️', color: '#c7d0e0', sub: 'Melee • very long reach, swift' },
  { id: 'warden_staff',  base: 'staff', gear: 'warden_staff',  unlock: 'warden_staff',  name: "Warden's Staff",      icon: '🔱', color: '#7fe8ff', sub: 'Ranged • spirit bolts, splash' },
  { id: 'king_mace',     base: 'sword', gear: 'king_mace',     unlock: 'king_mace',     name: "The King's Mace",     icon: '🔨', color: '#e0b860', sub: 'Melee • slow, crushing, staggers' },
  { id: 'storm_bow',     base: 'bow',   gear: 'storm_bow',     unlock: 'storm_bow',     name: 'Storm Bow',           icon: '🌩️', color: '#F1C40F', sub: 'Ranged • AOE lightning bolts' },
]
// PIECE_2_START

/* ═══ THE FINAL HUNT — the King's court after his fall ═══ */
// walls run across the court; stones sit 82px apart (a 30px gap: the hollowling slips through, the Hunter can't)
// and each wall has wide breaches the Hunter has to walk round to.
const MW = [
  { y: 600, breach: [[520, 680], [1720, 1880]] },
  { y: 1010, breach: [[1120, 1280]] },
]
const MIRROR_EXIT = { x: 1200, y: 150 }
function mirrorStones(): Boulder[] {
  const out: Boulder[] = []
  let id = 1
  for (const w of MW) {
    for (let x = 150; x <= 2250; x += 82) {
      if (w.breach.some(([a, b2]) => x > a - 26 && x < b2 + 26)) continue
      out.push({ id: id++, pos: v(x, w.y + ((x * 7) % 3) * 4 - 4), r: 26, life: 1e9, maxLife: 1e9, land: 0, seed: x * 0.37 })
    }
  }
  for (const [fx, fy] of [[0.3, 0.27], [0.7, 0.27], [0.18, 0.55], [0.82, 0.55], [0.4, 0.82], [0.6, 0.82]]) out.push({ id: id++, pos: v(WW * fx, WH * fy), r: 44, life: 1e9, maxLife: 1e9, land: 0, seed: fx * 31 })
  return out
}
// small gaps between wall stones (for hollowlings) + wide breaches (for the Hunter)
// a wall is a solid line across the whole courtyard except its breaches (the stone gaps are for little ones)
function mirrorWall(prev: V2, pos: V2, rad: number) {
  for (const w of MW) {
    if (w.breach.some(([a, b2]) => pos.x > a + rad * 0.5 && pos.x < b2 - rad * 0.5)) continue
    const side = Math.sign(prev.y - w.y) || 1, lim = 26 + rad
    if (Math.abs(pos.y - w.y) < lim || Math.sign(pos.y - w.y) !== side) pos.y = w.y + side * lim
  }
}
function wallGaps(wi: number, big: boolean): number[] {
  const w = MW[wi]
  if (big) return w.breach.map(([a, b2]) => (a + b2) / 2)
  const xs: number[] = []
  for (let x = 150; x + 82 <= 2250; x += 82) { const mid = x + 41; if (!w.breach.some(([a, b2]) => mid > a - 30 && mid < b2 + 30)) xs.push(mid) }
  return [...xs, ...w.breach.map(([a, b2]) => (a + b2) / 2)]
}
// where to head next on the way from `from` to `to`: the nearest gap in the first wall between them
function wallWaypoint(from: V2, to: V2, big: boolean): V2 {
  const walls = MW.map((w, i) => ({ y: w.y, i })).filter(w => (from.y - w.y) * (to.y - w.y) < 0)
  if (!walls.length) return to
  walls.sort((a, b2) => Math.abs(from.y - a.y) - Math.abs(from.y - b2.y))
  const w = walls[0], xs = wallGaps(w.i, big)
  const tx = from.x + (to.x - from.x) * clamp((w.y - from.y) / ((to.y - from.y) || 1), 0, 1)
  let bx = xs[0]; for (const x of xs) if (Math.abs(x - tx) + Math.abs(x - from.x) * 0.5 < Math.abs(bx - tx) + Math.abs(bx - from.x) * 0.5) bx = x
  const side = from.y < w.y ? -1 : 1
  // line up just before the gap, then go through it
  if (Math.abs(from.x - bx) > 14 && Math.abs(from.y - w.y) > 30) return v(bx, w.y + side * 34)
  return v(bx, w.y - side * 60)
}

/* ═══ INITIAL STATE ═══ */
function generateEnvObjects(bossId: BossId): EnvObject[] {
  const objs: EnvObject[] = []
  const typesByBoss: Array<EnvObject['type'][]> = [
    ['bone','skull','web','rock','nest','claw'],
    ['rock','crystal','bone','ruin'],
    ['rock','ruin','bone','claw'],
    ['crystal','rock','ruin','crystal'],
    ['rock','ruin','rock','bone','rock'],
    ['ruin','bone','ruin','rock','ruin'],
    ['ruin','skull','ruin','bone','ruin'],
    ['ruin','bone','ruin','ruin'],
    ['ruin','rock','skull','bone','ruin'],
  ]
  const types = typesByBoss[bossId]
  for (let i = 0; i < 50; i++) {
    const seed = i * 137 + bossId * 1013
    const angle = (seed % 628) / 100
    const radius = 320 + (seed % 650)
    const cx = WW / 2 + Math.cos(angle) * radius + (seed % 200 - 100)
    const cy = WH / 2 + Math.sin(angle) * radius + ((seed * 7) % 200 - 100)
    const pos = v(clamp(cx, 120, WW - 120), clamp(cy, 120, WH - 120))
    if (dist(pos, v(WW / 2, 350)) < 220) continue
    if (dist(pos, v(WW / 2, WH - 250)) < 180) continue
    objs.push({ type: types[i % types.length], pos, size: 18 + (seed % 38), angle: (seed % 314) / 100, variant: i % 3 })
  }
  return objs
}

function mkState(wpn: WeaponDef, boss: BossDef, gear: GearId[]): GS {
  void gear
  WW = boss.id === 8 ? D_W : 2400; WH = boss.id === 8 ? D_HT : 1500
  const featherMode = false   // armours no longer grant dash charges; all dodges share one cooldown
  const sx = WW / 2, sy = WH - 250
  // weapon-path durability: melee tankiest, bow balanced, magic glass cannon
  let baseHp = wpn.id === 'sword' ? 180 : wpn.id === 'staff' ? 150 : 150
  if (gear.includes('ember_armor')) baseHp += 30   // ember plate also grants bonus HP (buff)
  if (gear.includes('stone_heart')) baseHp += 50   // stoneheart plate
  if (gear.includes('warden_robes')) baseHp += 20  // spirit robes
  if (gear.includes('warden_aegis')) baseHp += 50  // warden's aegis — the toughest armour
  if (gear.includes('dragon_armor')) baseHp += 25  // dragonscale
  if (wpn.id === 'hollow') baseHp = 170            // the hollowling: small, quick, no armour
  return {
    phase: 'playing',
    bid: boss.id,
    kin: boss.id === 6 ? [[0.16, 0.3], [0.84, 0.3], [0.1, 0.78], [0.9, 0.78], [0.5, 0.88]].map(([fx, fy], i) => ({ id: i + 1, pos: v(WW * fx, WH * fy), hp: 30, face: 0, t: i * 1.7, state: 'hide' as const, spd: 150, home: v(WW * fx, WH * fy), hitFlash: 0, wp: 0 })) : [],
    nextKinId: 20,
    king: boss.id === 6 ? { musters: 0, musterT: 9, fallback: 0, resolve: 0, mortars: [], stage: 'fight', shieldKin: -1, shieldT: 0, shieldCd: 0, floorOn: false, rubbleCd: 0, callT: 0 } : null,
    mirror: null, buddies: [], burrow: null, bigKing: 0, cut: null, forceKnock: 0,
    player: {
      pos: v(sx, sy), vel: v(0, 0), targetPos: null,
      hp: baseHp, maxHp: baseHp, atkTimer: 0,
      iframeTimer: 0, dodgeTimer: 0, dodgeCd: 0, dodgeVel: v(0, 0), dodgeTrail: [],
      hitFlash: 0, abilityCds: [0, 0, 0, 0], abilityReadyFlash: [0, 0, 0, 0], slowTimer: 0, knockbackVel: v(0, 0),
      featherCharges: featherMode ? 3 : 1, featherRecharge: featherMode ? [0, 0, 0] : [0],
      webTrapPlaced: false, dodgeChargeMode: featherMode, facing: -Math.PI / 2,
      gearHitCount: 0, webProcCd: 0, shadowDashTrail: [],
      walkPhase: 0, moving: false,
    },
    boss: {
      pos: v(WW / 2, 350), hp: boss.hp, maxHp: boss.hp,
      stunTimer: 0, slowTimer: 0, reflectDmg: 0,
      angle: Math.PI / 2, legPhase: 0, spinePulse: 0, lightningPhase: 0, hitFlash: 0,
    },
    projectiles: [], bossAttack: null, nextAttackTimer: 3.5,
    damageNums: [], particles: [], slowTraps: [], zones: [],
    attackFlash: null, screenShake: 0, bossDeathAnim: 0, playerDeathAnim: 0, meleeHit: null,
    lavaParticles: [], skyArrows: [], envObjects: generateEnvObjects(boss.id),
    nextProjId: 0, nextDmgId: 0, nextPartId: 0, nextTrapId: 0, nextZoneId: 0,
    gtime: 0, bossEnraged: false, poisonTimer: 0, playerDmgFlash: 0, tooCloseFlash: 0, hpBarFlash: 0,
    chainHits: 0, chainResetTimer: 0,
    rageActive: false, rageTimer: 0,
    bullChargeDash: { active: false, vel: v(0, 0), timer: 0 },
    whirlwindActive: false, whirlwindTimer: 0,
    camX: clamp(sx - CW / 2, 0, WW - CW), camY: clamp(sy - CH / 2, 0, WH - CH),
    webProcAnim: null,
    bossFlightAngle: boss.id === 1 ? Math.PI * 0.75 : boss.id === 2 ? Math.PI * 0.25 : 0,
    bossFlightSpeed: boss.id === 2 ? 0.52 : 0,
    bossFlightRadius: boss.id === 2 ? 240 : 0,
    bossFlightCenter: v(WW / 2, WH / 2 - 80),
    bossFleeTimer: 0,
    tailWhipCd: 0,
    snakeTrail: [],
    minions: [], nextMinionId: 0,
    bossDesperate: false, phaseBanner: null,
    sigTimer: 0,
    mageCircle: 0,
    bossDmgTakenMult: 1,
    fx: [],
    manaShieldTimer: 0,
    god: false,
    hitstop: 0,
    bossHpDisplay: boss.hp, playerHpDisplay: baseHp,
    combo: 0, comboTimer: 0, maxCombo: 0, totalHits: 0,
    introTimer: 2.6,
    comboQueue: [],
    dmgGate: boss.id === 3 ? 'melee' : 'both',   // Wyrm opens grounded (melee-only); others always take all damage
    wyrmFlying: false, wyrmPhaseTimer: 2.5, wyrmStagger: 0, wyrmStaggerMax: boss.id === 3 ? boss.hp * 0.15 : 0, wyrmWing: 0,
    zoom: boss.id === 3 ? 0.78 : boss.id === 4 ? 0.82 : boss.id === 6 ? 0.86 : boss.id === 8 ? 0.47 : 1.0, playerScale: boss.id === 3 ? 0.82 : boss.id === 4 ? 0.86 : boss.id === 6 ? 0.92 : boss.id === 8 ? 1.4 : 1.0, immuneFxCd: 0,
    activeSlot: 0, altWeapon: null,
    // the Broken Gate's fallen stones: permanent cover (block movement + all projectiles)
    boulders: boss.id === 5 ? [[0.3, 0.46], [0.7, 0.46], [0.42, 0.68], [0.58, 0.68]].map(([fx, fy], i) => ({ id: i + 1, pos: v(WW * fx, WH * fy), r: 50, life: 1e9, maxLife: 1e9, land: 0, seed: i * 3.7 + 1 }))
      : boss.id === 6 ? [[0.22, 0.42], [0.78, 0.42], [0.36, 0.62], [0.64, 0.62], [0.2, 0.8], [0.8, 0.8]].map(([fx, fy], i) => ({ id: i + 1, pos: v(WW * fx, WH * fy), r: 48, life: 1e9, maxLife: 1e9, land: 0, seed: i * 2.9 + 4 }))
      : boss.id === 7 ? mirrorStones() : boss.id === 8 ? dragonTowers() : [],
    nextBoulderId: 10,
    rocks: [], rolls: [],
    golem: boss.id === 4 ? {
      coreOpen: false, coreTimer: 0, coreDmg: 0, coreTarget: 0, coreCycle: 0,
      split: 0, crackT: 0, axis: 'x', at: WW / 2, half: 90,
      bossSide: -1, pSide: 1, grab: 0, weak: false,
      pVel: v(0, 0), lastP: v(sx, sy), stepT: 0,
    } : null,
    dragon: boss.id === 8 ? mkDragon() : null,
    warden: boss.id === 5 ? { shield: true, stage: 'reform', wave: 0, stageT: 2.6, queue: [], spawnClock: 0, mortars: [], echoes: [], swing: 0, swingK: 0 } : null,
    griffinState: { mode: 0, timer: 3.0, dive: v(1, 0), shotT: 0 },
  }
}

/* ═══ HELPERS ═══ */
let _pid = 0
const MAX_PARTICLES = 850   // hard cap — keeps frame cost bounded during phase-3 bursts
function spawnParticles(g: GS, pos: V2, count: number, color: string, speed = 120, life = 0.5) {
  count = Math.min(count, MAX_PARTICLES - g.particles.length)
  for (let i = 0; i < count; i++) {
    const a = Math.random() * Math.PI * 2, spd = rnd(speed * 0.4, speed)
    g.particles.push({ id: ++_pid, pos: { ...pos }, vel: v(Math.cos(a) * spd, Math.sin(a) * spd), life, maxLife: life, color, size: rnd(2, 5.5) })
  }
  g.nextPartId = _pid
}

function dealDmgToPlayer(g: GS, dmg: number, wpn: WeaponDef, gear: GearId[], knockDir?: V2) {
  const p = g.player
  if (g.god) return // God Mode — invincible
  if (g.manaShieldTimer > 0) { Sfx.shieldHit(); return } // Mana Shield — blocks ALL damage while up
  if (p.iframeTimer > 0 || g.burrow) return
  let fd = dmg
  if (g.rageActive) fd = Math.round(fd * 1.2)
  if (g.king) fd = Math.round(fd * (1 + 0.08 * g.king.resolve))   // every guard that made it home hardens the King
  if (g.bigKing > 0) fd = Math.round(fd * 0.5)                      // Little Big King: crowned and sturdy
  // weapon-path defense: melee tanky, bow neutral, magic glass cannon (takes extra)
  if (wpn.id === 'sword') fd = Math.round(fd * 0.80)
  else if (wpn.id === 'staff') fd = Math.round(fd * 1.05)
  if (gear.includes('ember_armor')) fd = Math.round(fd * 0.55)       // heavy ember plate — best mitigation (buffed)
  else if (gear.includes('warden_aegis')) fd = Math.round(fd * 0.50) // warden plate — the heaviest mitigation
  else if (gear.includes('stone_heart')) fd = Math.round(fd * 0.50)  // golem plate — heavy mitigation (+HP, no knockback, but slow)
  else if (gear.includes('quarry_stalker')) fd = Math.round(fd * 0.75) // quarry leathers — light and quick
  else if (gear.includes('warden_robes')) fd = Math.round(fd * 0.85)   // spirit robes
  else if (gear.includes('wyrm_scale')) fd = Math.round(fd * 0.60)   // frost dragon plate — heavy mitigation
  else if (gear.includes('dragon_armor')) fd = Math.round(fd * 0.70) // dragonscale — it was never about the defence
  else if (gear.includes('web_amulet')) fd = Math.round(fd * 0.78)   // webbing — light mitigation
  // feather: NO damage reduction — its perk is pure speed
  p.hp = Math.max(0, p.hp - fd)
  p.hitFlash = 0.45; p.iframeTimer = 0.5
  g.playerDmgFlash = 0.9
  g.hpBarFlash = 0.6   // flashes the player HP bar so the hit is unmistakable
  if (knockDir && wpn.id !== 'sword' && !gear.includes('stone_heart') && !gear.includes('warden_aegis') && g.bigKing <= 0) p.knockbackVel = v(knockDir.x * 160, knockDir.y * 160)
  spawnParticles(g, p.pos, 16, '#FF4444', 160)
  Sfx.hurt(); if (gear.includes('ember_armor')) Sfx.emberSizzle()
  g.screenShake = Math.max(g.screenShake, 0.5)
  g.hitstop = Math.max(g.hitstop, fd >= 22 ? 0.07 : 0.035)   // a beat of freeze sells every hit
  g.combo = 0   // taking a hit breaks the player's offensive chain
  g.damageNums.push({ id: ++g.nextDmgId, pos: { x: p.pos.x + rnd(-20, 20), y: p.pos.y - 20 }, val: Math.round(fd), life: 1.2, maxLife: 1.2, isPlayer: true, vx: rnd(-14, 14) })
  if (p.hp <= 0) killPlayer(g)
}

function spawnZone(g: GS, pos: V2, type: HazardZone['type'], radius: number, dps: number, life: number) {
  g.zones.push({ id: ++g.nextZoneId, pos: { ...pos }, radius, type, dps, life, maxLife: life })
}

function spawnFx(g: GS, type: Fx['type'], pos: V2, color: string, radius: number, dur: number, rot = 0) {
  g.fx.push({ id: ++g.nextZoneId, type, pos: { ...pos }, timer: dur, maxTimer: dur, color, radius, rot })
}

function explodeFireball(g: GS, pos: V2) {
  spawnZone(g, { ...pos }, 'fire', 66, 13, 2.2)
  spawnParticles(g, pos, 18, '#FF5500', 230); spawnParticles(g, pos, 8, '#FFCC33', 150)
  g.screenShake = Math.max(g.screenShake, 0.35)
}

function killPlayer(g: GS) {
  if (g.phase !== 'playing') return
  g.phase = 'player_dying'
  g.playerDeathAnim = 2.6
  g.bossAttack = null
  g.screenShake = 1.4
  g.hitstop = Math.max(g.hitstop, 0.22)   // a heavy slow-mo beat the instant you fall
  spawnParticles(g, g.player.pos, 46, '#E74C3C', 380, 1.3)
  spawnParticles(g, g.player.pos, 20, '#FFFFFF', 480, 0.9)
  spawnParticles(g, g.player.pos, 14, '#8B0000', 200, 1.6)
  // a bursting death shockwave + soul flash
  spawnFx(g, 'shock', { ...g.player.pos }, '#E74C3C', 150, 0.55)
  spawnFx(g, 'nova', { ...g.player.pos }, '#FFD0D0', 90, 0.4)
  Sfx.playerDeath(); Sfx.roar()
}

// the Frost Wyrm deflects the wrong damage type for its current stance — show feedback, deal nothing
function bossImmune(g: GS, src: 'melee' | 'ranged') {
  const b = g.boss
  b.hitFlash = Math.max(b.hitFlash, 0.05)
  if (g.immuneFxCd > 0) return
  g.immuneFxCd = 0.5
  const col = g.warden ? '#b9a6ff' : g.golem ? '#ffb347' : g.dmgGate === 'melee' ? '#7fd4ff' : '#cfe9ff'
  spawnParticles(g, b.pos, 7, col, 130)
  spawnFx(g, 'nova', { ...b.pos }, col, 36, 0.22)
  g.damageNums.push({ id: ++g.nextDmgId, pos: { x: b.pos.x + rnd(-20, 20), y: b.pos.y - 54 }, val: 0, life: 0.9, maxLife: 0.9, isPlayer: false, vx: rnd(-12, 12), text: g.warden ? 'WARDED!' : g.golem ? 'SHOOT THE CORE!' : src === 'melee' ? 'TOO HIGH!' : 'IMMUNE' })
  Sfx.shieldHit()
}

function dealDmgToBoss(g: GS, baseDmg: number, gear: GearId[], src: 'melee' | 'ranged' = 'ranged') {
  const b = g.boss, p = g.player
  let dkind: DKind = src === 'melee' ? 'melee' : 'ranged'
  if (g.dragon) {
    // the weapon decides: the blade, the bow or the staff (projectiles carry the kind they were loosed with)
    dkind = HIT_KIND ?? (['melee', 'ranged', 'magic'] as DKind[])[g.activeSlot] ?? dkind
    if (HIT_AT) { g.dragon.hitAt = { ...HIT_AT }; g.dragon.hitT = 0.25 }
    const through = dragonGate(g, dkind, baseDmg)
    if (through <= 0) return
    baseDmg = through
  }
  if (g.warden?.shield) { bossImmune(g, src); return }   // the ward holds while its minions stand
  // Frost Wyrm damage-type gate: grounded = melee only, airborne = ranged/mage only
  if (g.dmgGate === 'melee' && src !== 'melee') { bossImmune(g, src); return }
  if (g.dmgGate === 'ranged' && src !== 'ranged') { bossImmune(g, src); return }
  if (g.mirror && g.mirror.shield > 0) { bossImmune(g, src); return }   // the Hunter's own Mana Shield
  if (g.king?.floorOn && b.hp <= b.maxHp * KING_FLOOR + 0.5) {
    // the Hollow King will not fall... not yet
    b.hitFlash = Math.max(b.hitFlash, 0.05)
    if (g.immuneFxCd <= 0) { g.immuneFxCd = 0.6; spawnParticles(g, b.pos, 8, '#ffd98a', 140); g.damageNums.push({ id: ++g.nextDmgId, pos: { x: b.pos.x + rnd(-20, 20), y: b.pos.y - 70 }, val: 0, life: 0.9, maxLife: 0.9, isPlayer: false, vx: rnd(-10, 10), text: 'UNBROKEN' }) }
    return
  }
  let dmg = baseDmg
  let crit = false
  if (g.bigKing > 0) dmg *= 1.8            // Hollowling: Little Big King
  if (src === 'ranged') { if (gear.includes('quarry_stalker')) dmg *= 1.3; if (gear.includes('warden_robes')) dmg *= 1.2 }
  if (gear.includes('warden_staff')) dmg *= 1.3   // spirit-charged: abilities hit harder too
  if (gear.includes('king_mace') && Math.random() < 0.12) b.stunTimer = Math.max(b.stunTimer, 1.2)
  if (g.mirror) g.mirror.farT = 3.2         // you hurt him: the Hunter turns on you
  // drake_sword's damage bonus lives in the basic-hit multiplier now; here it only stuns
  if (gear.includes('drake_sword') && Math.random() < 0.15) b.stunTimer = Math.max(b.stunTimer, 1.5)
  if (g.rageActive) dmg = Math.round(dmg * 1.6)
  if (gear.includes('thunder_blade')) {
    p.gearHitCount++
    g.chainResetTimer = CHAIN_HIT_RESET
    if (p.gearHitCount % 3 === 0) {
      dmg += 150
      spawnParticles(g, b.pos, 14, '#F1C40F', 260)
      g.screenShake = Math.max(g.screenShake, 0.45)
      Sfx.crit(); crit = true
    }
  }
  if (gear.includes('dragon_tooth')) {
    // the Dragon Tooth: every 4th hit bursts in dragonfire
    p.gearHitCount++
    if (p.gearHitCount % 4 === 0) {
      dmg += 120
      const fp = g.dragon ? dragonHitPos(g, dkind) : b.pos
      spawnParticles(g, fp, 18, '#ff6a1a', 260); spawnParticles(g, fp, 8, '#ffe0a0', 180)
      spawnFx(g, 'nova', { ...fp }, '#ff8a3a', 46, 0.26)
      g.screenShake = Math.max(g.screenShake, 0.35); Sfx.fireCast(); crit = true
    }
  }
  if (gear.includes('web_amulet') && p.webProcCd <= 0 && Math.random() < 0.10) {
    b.stunTimer = Math.max(b.stunTimer, 1.5)
    p.webProcCd = 4.0
    g.webProcAnim = { timer: 0.9, pos: { ...b.pos } }
    spawnParticles(g, b.pos, 18, '#8E44AD', 160)
  }
  if (gear.includes('venom_bow') && g.poisonTimer <= 0) g.poisonTimer = 5.0
  // Faultbreaker: arrows/spells chip his stone hide, but tear into the exposed core
  if (g.warden && src === 'melee') dmg = dmg * 1.4   // staggered: the blade bites deeper than the bow while the ward is down
  if (g.golem && src === 'ranged') dmg = dmg * (g.golem.coreOpen || g.golem.weak ? 1.5 : 0.6)
  dmg = Math.round(dmg * g.bossDmgTakenMult)
  if (baseDmg >= 110) crit = true   // heavy ability strikes register as crits
  b.hp = Math.max(0, b.hp - dmg)
  if (g.king?.floorOn) b.hp = Math.max(b.hp, Math.round(b.maxHp * KING_FLOOR))
  if (g.dragon) { b.hp = Math.max(b.hp, D_FLOOR[g.dragon.act]); p.hp = Math.min(p.maxHp, p.hp + D_LEECH) }   // each act ends at its own line; every blow that lands steals a little life back
  if (g.golem?.coreOpen) g.golem.coreDmg += dmg
  if (g.dmgGate !== 'both') g.wyrmStagger += dmg   // Wyrm: hurting it in this stance forces it to swap
  b.hitFlash = crit ? 0.18 : 0.12
  Sfx.bossHit()
  // ── combo meter: every connected hit extends the chain ──
  g.combo++; g.comboTimer = 2.0; g.totalHits++
  if (g.combo > g.maxCombo) g.maxCombo = g.combo
  // ── damage number (crits pop bigger + gold) ──
  const np = g.dragon ? dragonHitPos(g, dkind) : b.pos
  g.damageNums.push({ id: ++g.nextDmgId, pos: { x: np.x + rnd(-26, 26), y: np.y - 46 }, val: Math.round(dmg), life: crit ? 1.2 : 0.95, maxLife: crit ? 1.2 : 0.95, isPlayer: false, crit, vx: rnd(-16, 16) })
  // ── impact spark at the contact edge, facing away from the player ──
  const hitDir = norm(v(np.x - p.pos.x, np.y - p.pos.y))
  const hitPos = v(np.x - hitDir.x * 26, np.y - hitDir.y * 26)
  spawnFx(g, 'star', hitPos, crit ? '#FFE08A' : '#FFFFFF', crit ? 34 : 18, crit ? 0.30 : 0.18, Math.atan2(hitDir.y, hitDir.x))
  spawnParticles(g, hitPos, crit ? 8 : 4, crit ? '#FFD24A' : '#FFFFFF', crit ? 150 : 90)
  if (crit) { spawnFx(g, 'nova', hitPos, '#FFD24A', 40, 0.24); g.hitstop = Math.max(g.hitstop, 0.055); g.screenShake = Math.max(g.screenShake, 0.3) }
}

const MINION_CAP = 7
function spawnSpiderlings(g: GS, count: number) {
  const b = g.boss
  for (let i = 0; i < count; i++) {
    if (g.minions.length >= MINION_CAP) break
    const a = rnd(0, Math.PI * 2), d = rnd(30, 70)
    g.minions.push({
      id: ++g.nextMinionId,
      pos: v(clamp(b.pos.x + Math.cos(a) * d, 40, WW - 40), clamp(b.pos.y + Math.sin(a) * d, 40, WH - 40)),
      vel: v(0, 0), hp: 55, maxHp: 55, hitFlash: 0, atkCd: rnd(0.3, 0.9), legPhase: rnd(0, 6.28), spawnAnim: 0.45,
    })
    spawnParticles(g, g.minions[g.minions.length - 1].pos, 8, '#8E44AD', 130, 0.5)
  }
  Sfx.summon()
}
function fireFeatherVolley(g: GS, count: number, speed: number, dmg: number, phaseOffset: number) {
  const b = g.boss
  for (let i = 0; i < count; i++) {
    const a = phaseOffset + (i / count) * Math.PI * 2
    g.projectiles.push({ id: ++g.nextProjId, pos: { ...b.pos }, vel: v(Math.cos(a) * speed, Math.sin(a) * speed), dmg, radius: 8, fromBoss: true, life: 4.0, color: '#cfe9ff', isFeather: true, trail: [] })
  }
  spawnParticles(g, b.pos, 10, '#9fc0ff', 150, 0.4)
  Sfx.gust()
}
// can this damage source hurt this minion?  (spiderlings take anything)
function minionHurtBy(m: Minion, src: 'melee' | 'ranged' | 'any') {
  if (src === 'any' || !m.kind || m.any) return true
  return m.kind === 'sentry' || m.kind === 'clone' ? src === 'ranged' : src === 'melee'
}
const minionRad = (m: Minion) => m.kind === 'clone' ? 44 : m.kind === 'guard' ? 24 : 16
function dealDmgToMinion(g: GS, m: Minion, dmg: number, src: 'melee' | 'ranged' | 'any' = 'any') {
  if (!minionHurtBy(m, src)) {
    m.hitFlash = Math.max(m.hitFlash, 0.04)
    if ((m.immCd ?? 0) <= 0) {
      m.immCd = 0.55
      g.damageNums.push({ id: ++g.nextDmgId, pos: { x: m.pos.x + rnd(-8, 8), y: m.pos.y - 30 }, val: 0, life: 0.8, maxLife: 0.8, isPlayer: false, vx: rnd(-8, 8), text: m.kind === 'sentry' ? 'OUT OF REACH' : m.kind === 'clone' ? 'IT PASSES THROUGH' : 'SHIELD BLOCK' })
      spawnParticles(g, m.pos, 5, m.kind === 'sentry' || m.kind === 'clone' ? '#9fe0ff' : '#c9ccd6', 110); Sfx.shieldHit()
    }
    return
  }
  if (m.kind === 'guard' && (m.open ?? 0) > 0) dmg = Math.round(dmg * 1.6)   // shield lowered after its swing
  m.hp = Math.max(0, m.hp - dmg); m.hitFlash = 0.12
  Sfx.bossHit()
  g.damageNums.push({ id: ++g.nextDmgId, pos: { x: m.pos.x + rnd(-10, 10), y: m.pos.y - 16 }, val: Math.round(dmg), life: 0.8, maxLife: 0.8, isPlayer: false, vx: rnd(-10, 10) })
  if (m.hp <= 0 && m.flee) g.damageNums.push({ id: ++g.nextDmgId, pos: { x: m.pos.x, y: m.pos.y - 34 }, val: 0, life: 1.1, maxLife: 1.1, isPlayer: false, vx: 0, text: 'DENIED!' })
  if (m.hp <= 0) {
    const dc = m.kind === 'sentry' || m.kind === 'clone' ? '#9fe0ff' : m.kind === 'guard' ? '#c9ccd6' : '#8E44AD'
    spawnParticles(g, m.pos, m.kind === 'clone' ? 46 : m.kind ? 24 : 14, dc, m.kind === 'clone' ? 300 : 200, 0.7); if (m.kind) spawnFx(g, 'nova', { ...m.pos }, dc, 50, 0.3)
    Sfx.minionDeath()
  }
}

/* ═══ FAULTBREAKER — the Rock Golem ═══ */
const GOLEM_BOULDER_CAP = 8
function golemCrumble(g: GS, bo: Boulder) {
  spawnParticles(g, bo.pos, 14, '#8a7050', 170, 0.7); spawnParticles(g, bo.pos, 6, '#c9a878', 110, 0.5)
}
// is this point over the open chasm?
function golemInChasm(g: GS, pos: V2, pad = 0): boolean {
  const gm = g.golem; if (!gm || gm.split !== 2) return false
  return Math.abs((gm.axis === 'x' ? pos.x : pos.y) - gm.at) < gm.half + pad
}
function golemOpenCore(g: GS, dur: number, frac: number) {
  const gm = g.golem!; gm.coreOpen = true; gm.coreTimer = dur; gm.coreDmg = 0; gm.coreTarget = g.boss.maxHp * frac
  g.dmgGate = 'ranged'
  g.bossAttack = null; g.comboQueue = []; g.nextAttackTimer = Math.max(g.nextAttackTimer, 0.9)
  spawnParticles(g, g.boss.pos, 34, '#ffb347', 300); spawnFx(g, 'nova', { ...g.boss.pos }, '#ffd27a', 120, 0.45)
  g.screenShake = Math.max(g.screenShake, 0.7); Sfx.roar()
  g.phaseBanner = { text: 'THE CORE IS EXPOSED', sub: `Ranged only — shoot the glowing core! (${TOUCH_HUD ? 'SWAP' : 'TAB'})`, timer: 2.8 }
}
function golemCloseCore(g: GS, cracked: boolean) {
  const gm = g.golem!; gm.coreOpen = false; g.dmgGate = 'both'; gm.coreCycle = 20
  if (cracked) {
    // you broke it open — he staggers, wide open to blades
    g.boss.stunTimer = Math.max(g.boss.stunTimer, 2.6); g.bossAttack = null; g.comboQueue = []
    spawnParticles(g, g.boss.pos, 40, '#ffd27a', 360); spawnFx(g, 'shock', { ...g.boss.pos }, '#ffb347', 180, 0.5)
    g.hitstop = Math.max(g.hitstop, 0.09); g.screenShake = Math.max(g.screenShake, 0.9); Sfx.explosion()
    g.phaseBanner = { text: 'CORE CRACKED!', sub: 'He staggers — close in and strike!', timer: 2.2 }
  } else {
    g.phaseBanner = { text: 'THE CORE SEALS', sub: 'Stone hide returns — blades hit hardest', timer: 2.0 }
  }
}
// how far behind his rim the golem stands once the quarry is split: the hunter has to come right to the lip to reach him
const GOLEM_STANDOFF = 166
const golemHold = (gm: GolemState) => gm.half + BOSS_DEFS[4].size + GOLEM_STANDOFF
// phase 3: he grabs the quarry floor; a crack widens between him and the hunter, then the ground gives way for good — no bridge, no way across
function golemStartSplit(g: GS) {
  const gm = g.golem!, b = g.boss, p = g.player
  if (gm.coreOpen) { gm.coreOpen = false; g.dmgGate = 'both' }
  gm.axis = Math.abs(p.pos.x - b.pos.x) >= Math.abs(p.pos.y - b.pos.y) ? 'x' : 'y'
  const ax = gm.axis === 'x', span = ax ? WW : WH
  const bc = ax ? b.pos.x : b.pos.y, pc = ax ? p.pos.x : p.pos.y
  const mid = (bc + pc) / 2, hold = golemHold(gm), bs = bc >= mid ? 1 : -1
  // the crack sits between them, but never so close to a wall that he has no room to stand back
  const lo = Math.max(span * 0.3, bs < 0 ? 90 + hold : 0), hi = Math.min(span * 0.7, bs > 0 ? span - 90 - hold : span)
  gm.at = lo <= hi ? clamp(mid, lo, hi) : span / 2
  gm.bossSide = bc >= gm.at ? 1 : -1
  gm.split = 1; gm.crackT = 2.6; gm.grab = 2.6
  g.bossAttack = null; g.comboQueue = []; g.nextAttackTimer = 3.4
  g.screenShake = Math.max(g.screenShake, 0.8); Sfx.roar()
}
function golemFinishSplit(g: GS, wpn: WeaponDef, gear: GearId[]) {
  const gm = g.golem!, p = g.player, ax = gm.axis === 'x'
  gm.split = 2; gm.weak = true; g.dmgGate = 'ranged'
  gm.pSide = -gm.bossSide   // the hunter's half is always the far one
  const off = (ax ? p.pos.x : p.pos.y) - gm.at
  if (Math.abs(off) < gm.half + 14 || Math.sign(off) === gm.bossSide) {
    // the floor drops out from under the hunter (or they were on his side of the line) — thrown clear onto the near lip
    dealDmgToPlayer(g, 30, wpn, gear)
    const edge = gm.at + gm.pSide * (gm.half + 16)
    if (ax) p.pos.x = edge; else p.pos.y = edge
    spawnFx(g, 'shock', { ...p.pos }, '#ffb347', 90, 0.4)
  }
  g.boulders = g.boulders.filter(bo => { if (golemInChasm(g, bo.pos, bo.r + 50)) { golemCrumble(g, bo); return false } return true })
  const other = ax ? WH : WW
  for (let i = 0; i <= 24; i++) {
    const a2 = (i / 24) * other, pos = ax ? v(gm.at + rnd(-gm.half, gm.half), a2) : v(a2, gm.at + rnd(-gm.half, gm.half))
    spawnParticles(g, pos, 5, i % 2 ? '#8a7050' : '#3a2c1c', 220, 0.9)
  }
  g.screenShake = Math.max(g.screenShake, 1.3); g.hitstop = Math.max(g.hitstop, 0.12); Sfx.explosion(); Sfx.slam()
}
// world position on the hunter's half: u along the lip, d deep into their side
function golemLip(g: GS, u: number, d: number): V2 {
  const gm = g.golem!, c = gm.at + gm.pSide * (gm.half + d)
  return gm.axis === 'x' ? v(c, u) : v(u, c)
}
// a point that fell in the chasm is moved onto the hunter's side
function golemToSide(g: GS, pos: V2, pad = 34): V2 {
  const gm = g.golem!; if (gm.split !== 2 || !golemInChasm(g, pos, pad)) return pos
  const c = gm.at + gm.pSide * (gm.half + pad + 20)
  return gm.axis === 'x' ? v(c, pos.y) : v(pos.x, c)
}
// rocks that fall one after another, each with its own warning ring
function golemSkyRocks(g: GS, n: number, around: V2, spread: number, dmg: number, t0 = 0.8, stagger = 0.1, r = 50) {
  for (let i = 0; i < n; i++) {
    const tp = v(clamp(around.x + rnd(-spread, spread), 70, WW - 70), clamp(around.y + rnd(-spread, spread), 70, WH - 70))
    if (g.golem?.split === 2) { if (golemInChasm(g, tp, r)) continue }
    g.rocks.push({ pos: tp, t: t0 + i * stagger, maxT: t0 + i * stagger, r, dmg, boulder: false, seed: Math.random() * 1000 })
  }
}
// one rock of a Rockslide: aimed where you are going, where you stand, or near you
function golemHailRock(g: GS, d: AttackData) {
  const p = g.player, pv = g.golem?.pVel ?? v(0, 0), k = Math.random()
  const base = k < 0.45 ? v(p.pos.x + pv.x * 0.75, p.pos.y + pv.y * 0.75) : k < 0.72 ? { ...p.pos } : v(p.pos.x + rnd(-240, 240), p.pos.y + rnd(-240, 240))
  const tp = v(clamp(base.x + rnd(-38, 38), 60, WW - 60), clamp(base.y + rnd(-38, 38), 60, WH - 60))
  if (g.golem?.split === 2 && golemInChasm(g, tp, 24)) return
  const t = 0.8
  g.rocks.push({ pos: tp, t, maxT: t, r: 52, dmg: d.dmg ?? 18, boulder: false, seed: Math.random() * 1000 })
}
// a falling rock lands: hurts whoever is under it; boulders then stay as cover / walls
function golemRockImpact(g: GS, pos: V2, r: number, dmg: number, boulder: boolean, wpn: WeaponDef, gear: GearId[]) {
  const p = g.player
  if (dist(p.pos, pos) <= r) {
    const kd = norm(v(p.pos.x - pos.x, p.pos.y - pos.y))
    dealDmgToPlayer(g, dmg, wpn, gear, kd)
    if (!gear.includes('stone_heart')) p.knockbackVel = v(kd.x * 260, kd.y * 260)
  }
  spawnParticles(g, pos, 18, '#8a7050', 240, 0.8); spawnParticles(g, pos, 8, '#d9b98a', 150, 0.5)
  spawnFx(g, 'shock', { ...pos }, '#c9a878', r * 1.1, 0.4)
  g.screenShake = Math.max(g.screenShake, boulder ? 0.55 : 0.4); Sfx.slam()
  if (boulder && !golemInChasm(g, pos, 100) &&   // keep a walkable lane along the rim
      dist(pos, g.boss.pos) > BOSS_DEFS[4].size + 50) {
    while (g.boulders.length >= GOLEM_BOULDER_CAP) golemCrumble(g, g.boulders.shift()!)
    const bo: Boulder = { id: ++g.nextBoulderId, pos: { ...pos }, r: rnd(40, 50), life: 24, maxLife: 24, land: 0.35, seed: Math.random() * 1000 }
    g.boulders.push(bo)
    // it lands on the hunter: they're shoved out from under it
    const d = dist(p.pos, bo.pos), m = bo.r + 14
    if (d < m) { const n = d > 0.01 ? norm(v(p.pos.x - bo.pos.x, p.pos.y - bo.pos.y)) : v(1, 0); p.pos.x = clamp(bo.pos.x + n.x * m, 20, WW - 20); p.pos.y = clamp(bo.pos.y + n.y * m, 20, WH - 20) }
    // ...and never shoved into an older boulder: that one crumbles
    g.boulders = g.boulders.filter(o => { if (o !== bo && dist(p.pos, o.pos) < o.r + 12) { golemCrumble(g, o); return false } return true })
  }
}
function golemMode(g: GS): 'core' | 'across' | 'normal' {
  const gm = g.golem!
  if (gm.coreOpen) return 'core'
  if (gm.split === 2 && gm.pSide !== gm.bossSide) return 'across'
  return 'normal'
}
// heavy, deliberate walker: plants his feet to wind up, braces while the core is open
function golemMove(g: GS, dt: number) {
  const gm = g.golem!, b = g.boss, p = g.player, sz = BOSS_DEFS[4].size
  if (b.stunTimer > 0 || gm.coreOpen || gm.grab > 0) return
  if (g.bossAttack?.type === 'golem_charge' && g.bossAttack.active) return
  let speed = (g.bossDesperate ? 138 : g.bossEnraged ? 118 : 96) * (b.slowTimer > 0 ? 0.4 : 1)
  if (g.bossAttack && !g.bossAttack.active) speed *= 0.25
  const d2p = dist(b.pos, p.pos)
  if (d2p > sz + 60) {
    const dir = norm(v(p.pos.x - b.pos.x, p.pos.y - b.pos.y)), step = speed * dt
    b.pos.x = clamp(b.pos.x + dir.x * step, 90, WW - 90); b.pos.y = clamp(b.pos.y + dir.y * step, 90, WH - 90)
    gm.stepT += step
    if (gm.stepT > 95) {   // every heavy footfall shakes the quarry
      gm.stepT = 0; g.screenShake = Math.max(g.screenShake, 0.16)
      spawnParticles(g, v(b.pos.x + rnd(-sz * 0.4, sz * 0.4), b.pos.y + rnd(-sz * 0.4, sz * 0.4)), 5, '#8a7050', 90, 0.6)
    }
  }
}
// per-frame world rules: core windows, the split, boulders as obstacles, the chasm
function golemWorld(g: GS, dt: number, wpn: WeaponDef, gear: GearId[]) {
  const gm = g.golem; if (!gm) return
  const p = g.player, b = g.boss, sz = BOSS_DEFS[4].size
  if (dt > 0) {
    const k = Math.min(1, dt * 6)
    gm.pVel.x += (clamp((p.pos.x - gm.lastP.x) / dt, -420, 420) - gm.pVel.x) * k
    gm.pVel.y += (clamp((p.pos.y - gm.lastP.y) / dt, -420, 420) - gm.pVel.y) * k
  }
  gm.lastP = { ...p.pos }
  gm.grab = Math.max(0, gm.grab - dt)
  if (gm.coreOpen) {
    gm.coreTimer -= dt
    if (gm.coreDmg >= gm.coreTarget) golemCloseCore(g, true)
    else if (gm.coreTimer <= 0) golemCloseCore(g, false)
  }
  if (g.phase !== 'playing') { g.rocks = []; g.rolls = [] }
  // rocks coming down
  g.rocks = g.rocks.filter(rk => {
    rk.t -= dt
    if (rk.t > 0) return true
    golemRockImpact(g, rk.pos, rk.r, rk.dmg, rk.boulder, wpn, gear)
    return false
  })
  // boulders rolling down their lanes
  g.rolls = g.rolls.filter(rl => {
    rl.pos.x += rl.vel.x * dt; rl.pos.y += rl.vel.y * dt; rl.spin += dt * 5; rl.life -= dt
    if (Math.random() < dt * 40) spawnParticles(g, v(rl.pos.x + rnd(-rl.r, rl.r) * 0.6, rl.pos.y + rnd(-rl.r, rl.r) * 0.6), 1, '#8a7050', 80, 0.5)
    if (!rl.hit && p.iframeTimer <= 0 && dist(p.pos, rl.pos) < rl.r + 14) {
      rl.hit = true
      const kd = norm(v(p.pos.x - rl.pos.x, p.pos.y - rl.pos.y))
      dealDmgToPlayer(g, rl.dmg, wpn, gear, kd)
      if (!gear.includes('stone_heart')) p.knockbackVel = v(kd.x * 300, kd.y * 300)
      g.screenShake = Math.max(g.screenShake, 0.6)
    }
    // a cover stone in its way: both shatter — stand behind one and it takes the hit for you
    const hitBo = g.boulders.find(bo => bo.id < 900 && dist(bo.pos, rl.pos) < bo.r + rl.r * 0.8)
    const wall = rl.pos.x < 24 || rl.pos.x > WW - 24 || rl.pos.y < 24 || rl.pos.y > WH - 24
    if (hitBo || wall || rl.life <= 0) {
      if (hitBo) { golemCrumble(g, hitBo); g.boulders = g.boulders.filter(o => o !== hitBo) }
      spawnParticles(g, rl.pos, 22, '#8a7050', 260, 0.8); spawnParticles(g, rl.pos, 8, '#d9b98a', 160, 0.5)
      spawnFx(g, 'shock', { ...rl.pos }, '#c9a878', rl.r * 1.4, 0.35); g.screenShake = Math.max(g.screenShake, 0.3); Sfx.slam()
      return false
    }
    return true
  })
  if (gm.split === 1) {
    // he backs off to his side of the line as the crack widens
    const ax0 = gm.axis === 'x', hold = golemHold(gm), tgt = gm.at + gm.bossSide * hold, cur = ax0 ? b.pos.x : b.pos.y
    if ((tgt - cur) * gm.bossSide > 0) { const st = Math.min(Math.abs(tgt - cur), 170 * dt) * gm.bossSide; if (ax0) b.pos.x += st; else b.pos.y += st }
    gm.crackT -= dt
    const ax = gm.axis === 'x', other = ax ? WH : WW
    if (Math.random() < dt * 30) { const a2 = rnd(0, other); spawnParticles(g, ax ? v(gm.at + rnd(-8, 8), a2) : v(a2, gm.at + rnd(-8, 8)), 3, '#8a7050', 120, 0.6) }
    if (Math.random() < dt * 4) g.screenShake = Math.max(g.screenShake, 0.35)
    if (gm.crackT <= 0) golemFinishSplit(g, wpn, gear)
  }
  // boulders: settle, crumble with age, and get smashed when the golem walks into them
  g.boulders = g.boulders.filter(bo => {
    bo.life -= dt; bo.land = Math.max(0, bo.land - dt)
    if (bo.life <= 0 || dist(b.pos, bo.pos) < sz * 0.8 + bo.r) { golemCrumble(g, bo); return false }
    return true
  })
  // the hunter can't walk through a boulder
  for (let pass = 0; pass < 2; pass++) for (const bo of g.boulders) {
    const d = dist(p.pos, bo.pos), m = bo.r + 14
    if (d < m) { const n = d > 0.01 ? norm(v(p.pos.x - bo.pos.x, p.pos.y - bo.pos.y)) : v(1, 0); p.pos.x = clamp(bo.pos.x + n.x * m, 20, WW - 20); p.pos.y = clamp(bo.pos.y + n.y * m, 20, WH - 20) }
  }
  // boxed in by a ring of boulders: whatever the hunter is still wedged into crumbles (never a trap)
  g.boulders = g.boulders.filter(bo => { if (dist(p.pos, bo.pos) < bo.r + 12) { golemCrumble(g, bo); return false } return true })
  if (gm.split !== 2) return
  // ── the chasm: no bridge, no leaping, no blinking — the hunter stays on their half ──
  const ax = gm.axis === 'x', edge = gm.half + 14
  const off = (ax ? p.pos.x : p.pos.y) - gm.at
  if (off * gm.pSide < edge) { const c = gm.at + gm.pSide * edge; if (ax) p.pos.x = c; else p.pos.y = c }
  // he holds his own side of the quarry, standing well back from the lip
  const bc2 = ax ? b.pos.x : b.pos.y, minOff = golemHold(gm)
  if ((bc2 - gm.at) * gm.bossSide < minOff) {
    const tgt = gm.at + gm.bossSide * minOff   // hard stop at the rim (walks and charges alike)
    if (ax) b.pos.x = tgt; else b.pos.y = tgt
    if (g.bossAttack?.type === 'golem_charge' && g.bossAttack.active) g.bossAttack.data.traveled = 1e9   // charge ends at the edge
  }
}

/* ═══ THE HOLLOW WARDEN ═══ */
const WARDEN_GATE = { x: WW / 2, y: 190 }
function wardenLiving(g: GS) { return g.minions.filter(m => m.kind && m.hp > 0) }
// which weapon the hunter needs right now (null = either / nothing to fight)
function wardenNeed(g: GS, activeMelee: boolean): 'melee' | 'ranged' | null {
  const w = g.warden; if (!w || !w.shield) return null
  const live = wardenLiving(g); if (!live.length) return null
  if (live.some(m => minionHurtBy(m, activeMelee ? 'melee' : 'ranged'))) return null
  return activeMelee ? 'ranged' : 'melee'
}
// how many echoes he splits into: one to start; two at once in his last stand (raise these if the ward phase feels too easy)
const WARDEN_ECHOES = { normal: 1, enraged: 1, desperate: 2 }
function wardenStartWave(g: GS) {
  const w = g.warden!; w.wave++; w.stage = 'wave'; w.shield = true
  const n = w.wave, count = g.bossDesperate ? WARDEN_ECHOES.desperate : g.bossEnraged ? WARDEN_ECHOES.enraged : WARDEN_ECHOES.normal
  w.queue = Array.from({ length: count }, (_, i) => ({ kind: 'clone' as WMinionKind, at: 0.5 + i * 0.35 })); w.spawnClock = 0
  const swapKey = TOUCH_HUD ? 'SWAP' : 'TAB'
  g.phaseBanner = n === 1 ? { text: 'THE WARDEN SPLITS — AN ECHO OF HIMSELF', sub: 'Blades pass straight through it — shoot or cast it down (' + swapKey + ')', timer: 3.2 }
    : count > 1 ? { text: 'TWO ECHOES', sub: 'Both must fall — only bows and spells hurt them (' + swapKey + ')', timer: 2.6 }
    : { text: 'ANOTHER ECHO', sub: 'Ranged and magic only — bring it down to break the ward (' + swapKey + ')', timer: 2.4 }
  Sfx.summon()
}
function wardenSpawn(g: GS, kind: WMinionKind) {
  const w = g.warden!, b = g.boss
  if (kind === 'clone') {
    const twins = w.queue.length + wardenLiving(g).length + 1
    const sc = Math.min(1.5, 1 + Math.max(0, w.wave - 2) * 0.1) * (g.bossDesperate ? 1.12 : 1) * (twins > 1 ? 0.8 : 1)
    const hp = Math.round(1100 * sc), side = wardenLiving(g).length % 2 ? 1 : -1
    const pos = v(clamp(b.pos.x + side * 130, 80, WW - 80), clamp(b.pos.y + 110, 80, WH - 80))
    const m: Minion = { id: ++g.nextMinionId, pos, vel: v(0, 0), hp, maxHp: hp, hitFlash: 0, atkCd: 0, legPhase: rnd(0, 6.28), spawnAnim: 0.9,
      kind: 'clone', face: Math.PI / 2, swing: 0, open: 0, fireT: 0, aimT: 0, immCd: 0,
      c: { st: 'move', t: 0, tele: 1, type: '', ang: 0, tp: v(0, 0), cd: 2.2 + wardenLiving(g).length * 0.9, swing: 0, swingK: 0, side } }
    pushOutOfStones(g, m.pos, 40); g.minions.push(m)
    spawnParticles(g, b.pos, 26, '#9fe8ff', 230, 0.7); spawnParticles(g, pos, 20, '#9fe8ff', 190, 0.6)
    spawnFx(g, 'nova', { ...b.pos }, '#9fe8ff', 90, 0.4); spawnFx(g, 'shock', { ...pos }, '#9fe8ff', 70, 0.4); Sfx.summon()
    return
  }
  const sc = Math.min(1.5, 1 + Math.max(0, w.wave - 3) * 0.08) * (g.bossDesperate ? 1.15 : 1)
  const hp = Math.round((kind === 'guard' ? 480 : 240) * sc)
  const pos = v(clamp(WARDEN_GATE.x + rnd(-170, 170), 80, WW - 80), WARDEN_GATE.y + rnd(30, 80))
  g.minions.push({ id: ++g.nextMinionId, pos, vel: v(0, 0), hp, maxHp: hp, hitFlash: 0, atkCd: rnd(1.0, 1.8), legPhase: rnd(0, 6.28), spawnAnim: 0.6,
    kind, face: Math.PI / 2, swing: 0, open: 0, fireT: rnd(1.4, 2.4), aimT: 0, immCd: 0 })
  spawnParticles(g, pos, 18, kind === 'sentry' ? '#9fe0ff' : '#b9a6ff', 180, 0.6); spawnFx(g, 'nova', { ...pos }, '#a58bff', 46, 0.35)
}
// pillars block movement: push a body (radius rad) out of every stone
function pushOutOfStones(g: GS, pos: V2, rad: number) {
  for (let pass = 0; pass < 2; pass++) for (const bo of g.boulders) {
    const d = dist(pos, bo.pos), m = bo.r + rad
    if (d < m) { const n = d > 0.01 ? norm(v(pos.x - bo.pos.x, pos.y - bo.pos.y)) : v(1, 0); pos.x = clamp(bo.pos.x + n.x * m, 20, WW - 20); pos.y = clamp(bo.pos.y + n.y * m, 20, WH - 20) }
  }
}
// is the straight line a→b blocked by a stone?
function stoneBlocks(g: GS, a: V2, b: V2) {
  const dx = b.x - a.x, dy = b.y - a.y, L2 = dx * dx + dy * dy || 1
  return g.boulders.some(bo => { const t = clamp(((bo.pos.x - a.x) * dx + (bo.pos.y - a.y) * dy) / L2, 0, 1); return dist(bo.pos, v(a.x + dx * t, a.y + dy * t)) < bo.r - 4 })
}
// ── THE WARDEN'S ECHO ── a ghost of him with his own axe: it stalks you at mid range, telegraphs, then strikes
const CLONE_TELE: Record<string, number> = { chop: 0.95, whirl: 1.0, leap: 1.15, throw: 1.1, lance: 1.0 }
function wardenCloneTick(g: GS, m: Minion, dt: number, wpn: WeaponDef, gear: GearId[]) {
  const p = g.player, c = m.c!, rage = g.bossDesperate ? 1.25 : g.bossEnraged ? 1.12 : 1
  c.swing = Math.max(0, c.swing - dt); m.legPhase += dt * 4
  const toP = v(p.pos.x - m.pos.x, p.pos.y - m.pos.y), dP = Math.hypot(toP.x, toP.y) || 1, face = Math.atan2(toP.y, toP.x)
  const step = (dir: V2, spd: number) => { const l = Math.hypot(dir.x, dir.y) || 1; m.pos.x = clamp(m.pos.x + dir.x / l * spd * dt, 60, WW - 60); m.pos.y = clamp(m.pos.y + dir.y / l * spd * dt, 60, WH - 60) }
  // the twins keep apart
  for (const o of g.minions) { if (o === m || o.hp <= 0 || o.kind !== 'clone') continue; const dd = dist(m.pos, o.pos); if (dd < 150 && dd > 0.01) step(v(m.pos.x - o.pos.x, m.pos.y - o.pos.y), 60) }
  if (c.st === 'tele') {
    c.t += dt; m.face = c.type === 'whirl' || c.type === 'leap' ? face : c.ang
    if (c.type !== 'whirl' && c.type !== 'leap') step(toP, 16)
    if (c.t >= c.tele) { wardenCloneStrike(g, m, wpn, gear); c.st = 'rec'; c.t = 0 }
  } else if (c.st === 'rec') {
    c.t += dt; m.face = face
    if (c.t >= 0.6) { c.st = 'move'; c.t = 0; c.cd = rnd(1.5, 2.4) / rage }
  } else {
    m.face = face; c.cd -= dt
    // hold a mid-range ring around you, circling; close in when far, give ground when crowded
    const tang = v(-toP.y * c.side, toP.x * c.side)
    if (dP > 360) step(v(toP.x + tang.x * 0.25, toP.y + tang.y * 0.25), 120 * rage)
    else if (dP < 190) step(v(-toP.x * 0.6 + tang.x, -toP.y * 0.6 + tang.y), 112 * rage)
    else step(tang, 96 * rage)
    if (Math.random() < dt * 0.25) c.side = -c.side
    const busy = g.minions.some(o => o !== m && o.hp > 0 && o.kind === 'clone' && o.c && o.c.st === 'tele')
    if (c.cd <= 0 && !busy) {
      const r = Math.random()
      const type = dP < 240 ? (r < 0.5 ? 'chop' : 'whirl') : dP < 460 ? (r < 0.34 ? 'leap' : r < 0.68 ? 'throw' : 'lance') : (r < 0.4 ? 'throw' : r < 0.75 ? 'lance' : 'leap')
      c.st = 'tele'; c.t = 0; c.type = type; c.tele = CLONE_TELE[type]; c.ang = face
      c.tp = type === 'leap' ? v(clamp(p.pos.x, 90, WW - 90), clamp(p.pos.y, 90, WH - 90)) : { ...m.pos }
      Sfx.warn()
    }
  }
  pushOutOfStones(g, m.pos, 40)
}
function wardenCloneStrike(g: GS, m: Minion, wpn: WeaponDef, gear: GearId[]) {
  const p = g.player, c = m.c!, w = g.warden!, des = g.bossDesperate, toPl = norm(v(p.pos.x - m.pos.x, p.pos.y - m.pos.y))
  const dir = v(Math.cos(c.ang), Math.sin(c.ang))
  const lane = (len: number, hw: number, dmg: number) => {
    const rel = v(p.pos.x - m.pos.x, p.pos.y - m.pos.y), along = rel.x * dir.x + rel.y * dir.y, perp = Math.abs(-rel.x * dir.y + rel.y * dir.x)
    if (along > 0 && along < len && perp < hw) dealDmgToPlayer(g, dmg, wpn, gear, v(-dir.y, dir.x))
    for (let dd = 40; dd <= len; dd += 45) spawnParticles(g, v(m.pos.x + dir.x * dd, m.pos.y + dir.y * dd), 2, dd % 90 ? '#9fe8ff' : '#ffffff', 120, 0.5)
  }
  if (c.type === 'chop') {
    c.swing = 0.35; c.swingK = 0
    const half = 0.54, range = 285
    if (dist(p.pos, m.pos) <= range + 14) { let df = Math.abs(Math.atan2(p.pos.y - m.pos.y, p.pos.x - m.pos.x) - c.ang); while (df > Math.PI) df = Math.abs(df - Math.PI * 2); if (df <= half) dealDmgToPlayer(g, des ? 32 : 28, wpn, gear, toPl) }
    for (let k = 0; k < 14; k++) { const a = c.ang + rnd(-half, half), dd = rnd(50, range); spawnParticles(g, v(m.pos.x + Math.cos(a) * dd, m.pos.y + Math.sin(a) * dd), 1, '#9fe8ff', 90, 0.5) }
    g.screenShake = Math.max(g.screenShake, 0.45); Sfx.slam()
  } else if (c.type === 'whirl') {
    c.swing = 0.45; c.swingK = 2
    const r = 190
    if (dist(p.pos, m.pos) <= r) { dealDmgToPlayer(g, des ? 28 : 24, wpn, gear, toPl); if (!gear.includes('stone_heart') && !gear.includes('warden_aegis')) p.knockbackVel = v(toPl.x * 340, toPl.y * 340) }
    for (let k = 0; k < 18; k++) { const a = k / 18 * Math.PI * 2; spawnParticles(g, v(m.pos.x + Math.cos(a) * r * rnd(0.5, 1), m.pos.y + Math.sin(a) * r * rnd(0.5, 1)), 1, '#9fe8ff', 130, 0.5) }
    spawnFx(g, 'shock', { ...m.pos }, '#9fe8ff', r, 0.45); g.screenShake = Math.max(g.screenShake, 0.55); Sfx.slam()
  } else if (c.type === 'leap') {
    c.swing = 0.35; c.swingK = 0
    const from = { ...m.pos }
    for (let k = 1; k <= 7; k++) spawnParticles(g, v(from.x + (c.tp.x - from.x) * k / 7, from.y + (c.tp.y - from.y) * k / 7), 2, '#9fe8ff', 100, 0.45)
    m.pos.x = c.tp.x; m.pos.y = c.tp.y; pushOutOfStones(g, m.pos, 40)
    if (dist(p.pos, m.pos) <= 125) { dealDmgToPlayer(g, des ? 34 : 30, wpn, gear, toPl); if (!gear.includes('stone_heart') && !gear.includes('warden_aegis')) p.knockbackVel = v(toPl.x * 300, toPl.y * 300) }
    spawnParticles(g, m.pos, 22, '#9a98ac', 260); spawnFx(g, 'shock', { ...m.pos }, '#9fe8ff', 125, 0.45); g.screenShake = Math.max(g.screenShake, 0.7); Sfx.slam()
  } else if (c.type === 'throw') {
    c.swing = 0.35; c.swingK = 0
    lane(640, 40, des ? 26 : 22)
    w.echoes.push({ t: 0.9, o: { ...m.pos }, a: c.ang, len: 640, dmg: des ? 20 : 16 })
    g.screenShake = Math.max(g.screenShake, 0.3); Sfx.zap()
  } else {   // lance
    c.swing = 0.3; c.swingK = 0
    lane(880, 42, des ? 28 : 24)
    g.screenShake = Math.max(g.screenShake, 0.35); Sfx.zap()
  }
}
function wardenMinionTick(g: GS, m: Minion, dt: number, wpn: WeaponDef, gear: GearId[]) {
  const p = g.player
  m.immCd = Math.max(0, (m.immCd ?? 0) - dt)
  if (m.spawnAnim > 0) return
  if (m.kind === 'clone') { wardenCloneTick(g, m, dt, wpn, gear); return }
  if (m.flee) {
    // called home by the King: sprint for the gate, no fighting
    const d = v(KING_GATE.x - m.pos.x, KING_GATE.y - m.pos.y), dl = Math.hypot(d.x, d.y), sp = m.kind === 'sentry' ? 150 : 128
    if (dl > 1) { const st = Math.min(dl, sp * dt); m.pos.x += d.x / dl * st; m.pos.y += d.y / dl * st }
    m.face = Math.atan2(d.y, d.x); m.legPhase += dt * 8; m.swing = 0; m.aimT = 0
    pushOutOfStones(g, m.pos, m.kind === 'guard' ? 22 : 16)
    if (dl < 46) { m.hp = 0; kingEscaped(g, m) }
    return
  }
  const sep = () => { let sx = 0, sy = 0
    for (const o of g.minions) { if (o === m || o.hp <= 0) continue; const dd = dist(m.pos, o.pos); if (dd < 60 && dd > 0.01) { sx += (m.pos.x - o.pos.x) / dd; sy += (m.pos.y - o.pos.y) / dd } }
    return v(sx, sy) }
  const moveTo = (tg: V2, spd: number) => {
    const s2 = sep(), d = v(tg.x - m.pos.x, tg.y - m.pos.y), dl = Math.hypot(d.x, d.y)
    if (dl < 6 && Math.hypot(s2.x, s2.y) < 0.01) return
    const mx = (dl > 0.01 ? d.x / dl : 0) + s2.x * 0.6, my = (dl > 0.01 ? d.y / dl : 0) + s2.y * 0.6, ml = Math.hypot(mx, my) || 1
    const step = Math.min(spd * dt, Math.max(dl, 30))
    m.pos.x = clamp(m.pos.x + mx / ml * step, 40, WW - 40); m.pos.y = clamp(m.pos.y + my / ml * step, 40, WH - 40)
  }
  if (m.kind === 'sentry') {
    // ── SKY SENTRY: hovers out of reach — behind a guard when it can — and fires aimed volleys ──
    m.legPhase += dt * 3
    const guard = g.minions.filter(o => o.kind === 'guard' && o.hp > 0).sort((a, b) => dist(a.pos, p.pos) - dist(b.pos, p.pos))[0]
    let tg: V2
    if (guard) { const d = norm(v(guard.pos.x - p.pos.x, guard.pos.y - p.pos.y)); tg = v(guard.pos.x + d.x * 170 - d.y * Math.sin(g.gtime * 0.7 + m.id) * 90, guard.pos.y + d.y * 170 + d.x * Math.sin(g.gtime * 0.7 + m.id) * 90) }
    else { const a = Math.atan2(m.pos.y - p.pos.y, m.pos.x - p.pos.x) + 0.45 * dt * (m.id % 2 ? 1 : -1); tg = v(p.pos.x + Math.cos(a) * 320, p.pos.y + Math.sin(a) * 320) }
    tg = v(clamp(tg.x, 70, WW - 70), clamp(tg.y, 70, WH - 70))
    const dP = dist(m.pos, p.pos)
    if (dP < 200) { const away = norm(v(m.pos.x - p.pos.x, m.pos.y - p.pos.y)); tg = v(clamp(m.pos.x + away.x * 160, 70, WW - 70), clamp(m.pos.y + away.y * 160, 70, WH - 70)) }
    moveTo(tg, dP < 200 ? 160 : g.bossDesperate ? 125 : 105)
    m.face = Math.atan2(p.pos.y - m.pos.y, p.pos.x - m.pos.x)
    if ((m.aimT ?? 0) > 0) {
      m.aimT = (m.aimT ?? 0) - dt
      if ((m.aimT ?? 0) <= 0) {
        if (stoneBlocks(g, m.pos, p.pos)) {
          // you're behind cover: it lobs a flushing mortar onto your spot
          ;(g.warden ?? g.king)!.mortars.push({ pos: { ...p.pos }, t: 1.0, r: 78 })
          spawnParticles(g, m.pos, 8, '#9fe0ff', 140); Sfx.cast()
        } else {
          const a0 = m.face ?? 0
          for (let i = -1; i <= 1; i++) { const a = a0 + i * 0.13
            g.projectiles.push({ id: ++g.nextProjId, pos: { ...m.pos }, vel: v(Math.cos(a) * 390, Math.sin(a) * 390), dmg: g.bossDesperate ? 13 : 11, radius: 7, fromBoss: true, life: 3.2, color: '#9fe0ff', isArcane: true }) }
          spawnParticles(g, m.pos, 6, '#9fe0ff', 120); Sfx.shot()
        }
      }
    } else {
      m.fireT = (m.fireT ?? 2) - dt
      if ((m.fireT ?? 0) <= 0) { m.aimT = 0.7; m.fireT = g.bossDesperate ? 2.1 : g.bossEnraged ? 2.4 : 2.8 }
    }
  } else {
    // ── IRON GUARD: shield up, steps into your line of fire, then commits to a heavy swing that leaves it open ──
    m.legPhase += dt * 5
    if ((m.swing ?? 0) > 0) {
      m.swing = (m.swing ?? 0) - dt
      if ((m.swing ?? 0) <= 0) {
        const a0 = m.face ?? 0
        if (dist(p.pos, m.pos) <= 138) {
          let df = Math.abs(Math.atan2(p.pos.y - m.pos.y, p.pos.x - m.pos.x) - a0); while (df > Math.PI) df = Math.abs(df - Math.PI * 2)
          if (df <= 1.0) { const kd = norm(v(p.pos.x - m.pos.x, p.pos.y - m.pos.y)); dealDmgToPlayer(g, g.bossDesperate ? 30 : 26, wpn, gear, kd) }
        }
        m.open = 1.7
        const fp = v(m.pos.x + Math.cos(a0) * 80, m.pos.y + Math.sin(a0) * 80)
        spawnFx(g, 'shock', fp, '#c9ccd6', 90, 0.35); spawnParticles(g, fp, 10, '#c9ccd6', 160); g.screenShake = Math.max(g.screenShake, 0.4); Sfx.slam()
      }
    } else if ((m.open ?? 0) > 0) {
      m.open = Math.max(0, (m.open ?? 0) - dt)   // shield lowered — punish it
    } else {
      m.atkCd = Math.max(0, m.atkCd - dt)
      const sentry = g.minions.filter(o => o.kind === 'sentry' && o.hp > 0).sort((a, b) => dist(a.pos, p.pos) - dist(b.pos, p.pos))[0]
      const aim = sentry ? sentry.pos : g.boss.pos
      const dl = norm(v(aim.x - p.pos.x, aim.y - p.pos.y))
      const tg = v(p.pos.x + dl.x * 92, p.pos.y + dl.y * 92)   // block the shot line from the hunter to its allies
      moveTo(tg, g.bossDesperate ? 118 : g.bossEnraged ? 105 : 92)
      m.face = Math.atan2(p.pos.y - m.pos.y, p.pos.x - m.pos.x)
      if (dist(m.pos, p.pos) < 112 && m.atkCd <= 0) { m.swing = 0.85; m.atkCd = 2.4; Sfx.warn() }
    }
  }
  pushOutOfStones(g, m.pos, m.kind === 'guard' ? 22 : 16)
}
function wardenWorld(g: GS, dt: number, wpn: WeaponDef, gear: GearId[]) {
  const w = g.warden; if (!w) return
  const p = g.player, b = g.boss
  pushOutOfStones(g, p.pos, 14)
  w.swing = Math.max(0, w.swing - dt)
  // the thrown axe returns down its lane
  w.echoes = w.echoes.filter(e => {
    e.t -= dt
    if (e.t > 0) return true
    const dir = v(Math.cos(e.a), Math.sin(e.a)), rel = v(p.pos.x - e.o.x, p.pos.y - e.o.y)
    const along = rel.x * dir.x + rel.y * dir.y, perp = Math.abs(-rel.x * dir.y + rel.y * dir.x)
    if (along > 0 && along < e.len && perp < 46) dealDmgToPlayer(g, e.dmg, wpn, gear, v(-dir.y, dir.x))
    for (let dd = 30; dd <= e.len; dd += 40) spawnParticles(g, v(e.o.x + dir.x * dd, e.o.y + dir.y * dd), 2, dd % 80 ? '#b9a6ff' : '#ffffff', 120, 0.5)
    g.screenShake = Math.max(g.screenShake, 0.35); Sfx.zap()
    return false
  })
  // mortars
  w.mortars = w.mortars.filter(mo => {
    mo.t -= dt
    if (mo.t > 0) return true
    if (dist(p.pos, mo.pos) < mo.r) dealDmgToPlayer(g, g.bossDesperate ? 20 : 17, wpn, gear, norm(v(p.pos.x - mo.pos.x, p.pos.y - mo.pos.y)))
    spawnParticles(g, mo.pos, 16, '#9fe0ff', 200); spawnFx(g, 'shock', { ...mo.pos }, '#9fe0ff', mo.r, 0.35); Sfx.explosion()
    return false
  })
  if (g.phase !== 'playing') return
  if (w.stage === 'wave') {
    w.spawnClock += dt
    while (w.queue.length && w.queue[0].at <= w.spawnClock) wardenSpawn(g, w.queue.shift()!.kind)
    if (!w.queue.length && !wardenLiving(g).length) {
      {
        // ── the echo fell: the ward shatters ──
        w.shield = false; w.stage = 'window'; w.stageT = g.bossDesperate ? 9 : g.bossEnraged ? 10.5 : 12
        b.stunTimer = Math.max(b.stunTimer, 1.8); g.bossAttack = null; g.comboQueue = []; g.nextAttackTimer = Math.max(g.nextAttackTimer, 2.2)
        spawnParticles(g, b.pos, 50, '#b9a6ff', 380); spawnFx(g, 'shock', { ...b.pos }, '#b9a6ff', 200, 0.55); spawnFx(g, 'nova', { ...b.pos }, '#ffffff', 90, 0.3)
        g.hitstop = Math.max(g.hitstop, 0.1); g.screenShake = Math.max(g.screenShake, 1.0); Sfx.explosion(); Sfx.roar()
        g.phaseBanner = { text: 'THE WARD SHATTERS', sub: 'Strike the Warden — blades hit hardest while he is staggered!', timer: 2.4 }
      }
    }
  } else if (w.stage === 'window') {
    w.stageT -= dt
    if (w.stageT <= 0) {
      w.shield = true; w.stage = 'reform'; w.stageT = g.bossDesperate ? 1.0 : 1.6
      spawnParticles(g, b.pos, 30, '#a58bff', 260); spawnFx(g, 'nova', { ...b.pos }, '#a58bff', 130, 0.45); Sfx.shieldHit()
      g.phaseBanner = { text: 'THE WARD REFORMS', sub: 'He splits again', timer: 1.8 }
    }
  } else {
    w.stageT -= dt
    if (w.stageT <= 0) wardenStartWave(g)
  }
}
// heavy armoured stride: holds the gate while warded, hunts you when the ward is down
function wardenMove(g: GS, dt: number) {
  const w = g.warden!, b = g.boss, p = g.player, sz = BOSS_DEFS[5].size
  if (b.stunTimer > 0) return
  let tg: V2, spd: number
  if (w.shield) { tg = v(WW / 2 + Math.sin(g.gtime * 0.35) * 300, 360); spd = 90 }
  else { const d = dist(b.pos, p.pos); tg = d > sz + 50 ? p.pos : b.pos; spd = g.bossDesperate ? 112 : 94 }
  if (g.bossAttack && !g.bossAttack.active) spd *= 0.3
  if (b.slowTimer > 0) spd *= 0.4
  const d = v(tg.x - b.pos.x, tg.y - b.pos.y), dl = Math.hypot(d.x, d.y)
  if (dl > 4) { const st = Math.min(spd * dt, dl); b.pos.x = clamp(b.pos.x + d.x / dl * st, 90, WW - 90); b.pos.y = clamp(b.pos.y + d.y / dl * st, 90, WH - 90) }
  b.legPhase += dl > 4 ? dt * 4 : 0
  pushOutOfStones(g, b.pos, sz * 0.7)
}

/* ═══ THE HOLLOW KING (boss 6) ═══ */
const KING_GATE = { x: WW / 2, y: 175 }
const KING_FLOOR = 0.08   // his last stand: he cannot drop below this until he shields a little one
function kingKin(g: GS, id: number) { return g.kin.find(k => k.id === id) }
// the blows that send you across his court — they go straight through knockback-proof plate
function kingLaunch(g: GS, dir: V2, power: number) {
  if (g.god || g.bigKing > 0) return
  g.player.knockbackVel = v(dir.x * power, dir.y * power); g.forceKnock = 0.75
}
// the stone you are hiding behind (it sits on the line between him and you)
function coverBoulder(g: GS): Boulder | null {
  const a = g.boss.pos, p = g.player.pos, dx = p.x - a.x, dy = p.y - a.y, L2 = dx * dx + dy * dy || 1
  let best: Boulder | null = null, bd = 1e9
  for (const bo of g.boulders) {
    const t = clamp(((bo.pos.x - a.x) * dx + (bo.pos.y - a.y) * dy) / L2, 0, 1)
    if (t > 0.15 && dist(bo.pos, v(a.x + dx * t, a.y + dy * t)) < bo.r + 18) { const d = dist(bo.pos, p); if (d < bd) { bd = d; best = bo } }
  }
  return best && bd < 260 ? best : null
}
function kingMuster(g: GS) {
  const k = g.king!; k.musters++
  const gc = g.bossEnraged ? 2 : 1, sc = g.bossDesperate ? 2 : 1
  const list: WMinionKind[] = [...Array(gc).fill('guard'), ...Array(sc).fill('sentry')]
  list.forEach((kind, i) => {
    const hp = Math.round((kind === 'guard' ? 400 : 200) * (1 + Math.min(0.5, (k.musters - 1) * 0.07)))
    const pos = v(clamp(KING_GATE.x + (i - (list.length - 1) / 2) * 120, 80, WW - 80), KING_GATE.y + rnd(50, 90))
    g.minions.push({ id: ++g.nextMinionId, pos, vel: v(0, 0), hp, maxHp: hp, hitFlash: 0, atkCd: rnd(1.0, 1.8), legPhase: rnd(0, 6.28), spawnAnim: 0.6 + i * 0.25,
      kind, face: Math.PI / 2, swing: 0, open: 0, fireT: rnd(1.6, 2.6), aimT: 0, immCd: 0, any: true })
    spawnParticles(g, pos, 16, '#ffd98a', 170, 0.6); spawnFx(g, 'nova', { ...pos }, '#e0b860', 44, 0.35)
  })
  k.callT = 14
  g.phaseBanner = k.musters === 1
    ? { text: 'THE KING MUSTERS HIS GUARD', sub: 'Iron Guards and Sky Sentries — any weapon cuts them down', timer: 2.6 }
    : { text: 'TO ARMS!', sub: 'His guard pours from the sealed gate', timer: 1.8 }
  Sfx.summon()
}
function kingFallBack(g: GS) {
  const live = g.minions.filter(m => m.kind && m.hp > 0 && !m.flee)
  if (!live.length) return
  live.forEach(m => { m.flee = 1; m.swing = 0; m.aimT = 0; m.open = 0 })
  g.phaseBanner = { text: 'FALL BACK!', sub: 'He calls his own home — every one that reaches the gate heals and hardens him', timer: 2.6 }
  spawnFx(g, 'shock', { ...g.boss.pos }, '#ffd98a', 160, 0.5); Sfx.roar()
}
function kingEscaped(g: GS, m: Minion) {
  const k = g.king; if (!k) return
  const b = g.boss
  k.resolve = Math.min(5, k.resolve + 1)
  b.hp = Math.min(b.maxHp, b.hp + b.maxHp * 0.018); g.bossHpDisplay = Math.max(g.bossHpDisplay, b.hp)
  spawnParticles(g, m.pos, 18, '#ffd98a', 160); spawnFx(g, 'nova', { ...KING_GATE }, '#ffd98a', 70, 0.4)
  g.damageNums.push({ id: ++g.nextDmgId, pos: { x: b.pos.x, y: b.pos.y - 80 }, val: 0, life: 1.2, maxLife: 1.2, isPlayer: false, vx: 0, text: 'RESOLVE +1' })
  Sfx.shieldHit()
}
// the little ones of his court: they peek out from behind the pillars and stay out of the fight
function kinIdle(g: GS, kn: Kin, dt: number) {
  kn.t += dt; kn.hitFlash = Math.max(0, kn.hitFlash - dt)
  const k = g.king, b = g.boss, p = g.player
  const go = (tg: V2, spd: number) => { const d = v(tg.x - kn.pos.x, tg.y - kn.pos.y), dl = Math.hypot(d.x, d.y); if (dl > 2) { const st = Math.min(dl, spd * dt); kn.pos.x += d.x / dl * st; kn.pos.y += d.y / dl * st; kn.face = Math.atan2(d.y, d.x) } return dl }
  if (kn.state === 'hide') { kn.pos.x = kn.home.x + Math.sin(kn.t * 0.9) * 10; kn.pos.y = kn.home.y + Math.sin(kn.t * 1.7) * 4; kn.face = Math.atan2(b.pos.y - kn.pos.y, b.pos.x - kn.pos.x) }
  else if (kn.state === 'run' && k) { go(v((p.pos.x + b.pos.x) / 2, (p.pos.y + b.pos.y) / 2), 118) }
  else if (kn.state === 'cower') { if (go(kn.home, 150) < 4) kn.state = 'hide' }
}
function kingWorld(g: GS, dt: number, wpn: WeaponDef, gear: GearId[]) {
  const k = g.king; if (!k) return
  const p = g.player, b = g.boss
  if (!g.burrow) pushOutOfStones(g, p.pos, wpn.id === 'hollow' ? (g.bigKing > 0 ? 20 : 10) : 14)
  // sent flying into a pillar: a wall slam
  if (g.forceKnock > 0) {
    g.forceKnock = Math.max(0, g.forceKnock - dt)
    const kv = Math.hypot(p.knockbackVel.x, p.knockbackVel.y)
    if (kv > 220) for (const bo of g.boulders) if (dist(p.pos, bo.pos) < bo.r + 20) {
      p.knockbackVel = v(0, 0); g.forceKnock = 0
      p.iframeTimer = 0; dealDmgToPlayer(g, 14, wpn, gear); p.slowTimer = Math.max(p.slowTimer, 1.1)
      spawnFx(g, 'shock', { ...p.pos }, '#ffd98a', 70, 0.35); spawnParticles(g, p.pos, 14, '#c9b28a', 200)
      g.damageNums.push({ id: ++g.nextDmgId, pos: { x: p.pos.x, y: p.pos.y - 40 }, val: 0, life: 1.0, maxLife: 1.0, isPlayer: true, vx: 0, text: 'SLAMMED!' })
      g.screenShake = Math.max(g.screenShake, 0.9); Sfx.slam()
      break
    }
  }
  // sentry mortars
  k.mortars = k.mortars.filter(mo => {
    mo.t -= dt
    if (mo.t > 0) return true
    if (dist(p.pos, mo.pos) < mo.r) dealDmgToPlayer(g, 17, wpn, gear, norm(v(p.pos.x - mo.pos.x, p.pos.y - mo.pos.y)))
    spawnParticles(g, mo.pos, 16, '#9fe0ff', 200); spawnFx(g, 'shock', { ...mo.pos }, '#9fe0ff', mo.r, 0.35); Sfx.explosion()
    return false
  })
  // rubble from his slams is temporary cover
  g.boulders = g.boulders.filter(bo => { if (bo.land > 0) bo.land = Math.max(0, bo.land - dt); if (bo.life < 1e8) bo.life -= dt; return bo.life > 0 })
  for (const kn of g.kin) kinIdle(g, kn, dt)
  if (g.phase !== 'playing') return
  if (k.floorOn) b.hp = Math.max(b.hp, Math.round(b.maxHp * KING_FLOOR))
  k.shieldCd = Math.max(0, k.shieldCd - dt)
  if (k.stage === 'fight') {
    k.musterT -= dt
    if (k.musterT <= 0) { kingMuster(g); k.musterT = g.bossDesperate ? 21 : g.bossEnraged ? 24 : 28 }
    if (k.callT > 0) { k.callT -= dt; if (k.callT <= 0) kingFallBack(g) }
    // ── the last stand: worn down to the floor, a little one wanders out ──
    if (k.floorOn && k.shieldCd <= 0 && b.hp <= b.maxHp * KING_FLOOR + 1 && g.kin.length) {
      const mid = v((p.pos.x + b.pos.x) / 2, (p.pos.y + b.pos.y) / 2)
      const kn = [...g.kin].sort((a, c) => dist(a.pos, mid) - dist(c.pos, mid))[0]
      kn.state = 'run'; k.shieldKin = kn.id; k.stage = 'rush'; k.shieldT = 2.6
      kingFallBack(g)
      g.bossAttack = null; g.comboQueue = []; g.nextAttackTimer = 1e9
      g.phaseBanner = { text: 'A LITTLE ONE WANDERS OUT', sub: 'It stumbles into your line of fire...', timer: 2.4 }
    }
  } else if (k.stage === 'rush') {
    k.shieldT -= dt
    const kn = kingKin(g, k.shieldKin)
    if (!kn || k.shieldT <= 0 || dist(kn.pos, v((p.pos.x + b.pos.x) / 2, (p.pos.y + b.pos.y) / 2)) < 26) {
      // he throws himself over it — and drops his guard
      k.stage = 'shield'; k.shieldT = 6.5; k.floorOn = false
      if (kn) kn.state = 'held'
      b.stunTimer = 6.5; g.bossDmgTakenMult = 3
      g.hitstop = Math.max(g.hitstop, 0.14); g.screenShake = Math.max(g.screenShake, 0.8)
      spawnFx(g, 'shock', { ...b.pos }, '#ffd98a', 140, 0.5); Sfx.shieldHit(); Sfx.roar()
      g.phaseBanner = { text: 'HE SHIELDS THE LITTLE ONE', sub: 'His guard is down — STRIKE NOW!', timer: 2.6 }
    }
  } else {
    k.shieldT -= dt
    if (k.shieldT <= 0) {
      // the moment passes: he rises, the little one scurries home
      k.stage = 'fight'; k.floorOn = true; k.shieldCd = 14; g.bossDmgTakenMult = 0.85; b.stunTimer = 0; g.nextAttackTimer = 0.8
      const kn = kingKin(g, k.shieldKin); if (kn) kn.state = 'cower'
      spawnFx(g, 'shock', { ...b.pos }, '#ffd98a', 200, 0.5); Sfx.roar()
      g.phaseBanner = { text: 'HE RISES AGAIN', sub: 'Wear him down — the little one will stumble out again', timer: 2.2 }
    }
  }
}
// a heavy, deliberate stride; in his last stand he throws himself over the little one
function kingMove(g: GS, dt: number) {
  const k = g.king!, b = g.boss, p = g.player, sz = BOSS_DEFS[6].size
  if (k.stage === 'shield') {
    const kn = kingKin(g, k.shieldKin)
    if (kn) {
      const side = norm(v(p.pos.x - kn.pos.x, p.pos.y - kn.pos.y)), tg = v(kn.pos.x + side.x * sz * 0.5, kn.pos.y + side.y * sz * 0.5)
      const d = v(tg.x - b.pos.x, tg.y - b.pos.y), dl = Math.hypot(d.x, d.y)
      if (dl > 2) { const st = Math.min(dl, 520 * dt); b.pos.x += d.x / dl * st; b.pos.y += d.y / dl * st }
      b.angle = Math.atan2(kn.pos.y - b.pos.y, kn.pos.x - b.pos.x)
    }
    return
  }
  if (b.stunTimer > 0 || k.stage === 'rush') return
  const d0 = dist(b.pos, p.pos)
  let spd = g.bossDesperate ? 122 : g.bossEnraged ? 110 : 98
  if (g.bossAttack && !g.bossAttack.active) spd *= 0.3
  if (b.slowTimer > 0) spd *= 0.4
  if (d0 > sz + 60) {
    const d = v(p.pos.x - b.pos.x, p.pos.y - b.pos.y), dl = Math.hypot(d.x, d.y), st = Math.min(spd * dt, dl)
    b.pos.x = clamp(b.pos.x + d.x / dl * st, 90, WW - 90); b.pos.y = clamp(b.pos.y + d.y / dl * st, 90, WH - 90)
    b.legPhase += dt * 3
  }
  pushOutOfStones(g, b.pos, sz * 0.62)
}
function kingPick(g: GS): string {
  const p = g.player, b = g.boss, d = dist(p.pos, b.pos)
  if (coverBoulder(g) && Math.random() < 0.65) return 'rampart_break'
  if (g.comboQueue.length) return g.comboQueue.shift()!
  const pool = d < 300 ? ['king_blow', 'king_blow', 'crown_slam', 'royal_lance', 'scepter_rain'] : ['royal_lance', 'scepter_rain', 'king_charge', 'royal_lance', 'crown_slam']
  if (g.bossEnraged) pool.push('scepter_rain', 'king_charge', d < 300 ? 'king_blow' : 'royal_lance')
  if (g.bossDesperate) pool.push('crown_slam', 'scepter_rain', 'king_blow')
  const next = pool[rndI(0, pool.length - 1)]
  if (Math.random() < (g.bossDesperate ? 0.6 : g.bossEnraged ? 0.45 : 0.28)) {
    const combos = [['king_blow', 'royal_lance'], ['crown_slam', 'scepter_rain'], ['king_charge', 'king_blow'], ['royal_lance', 'royal_lance'], ['scepter_rain', 'king_blow']]
    const c = combos[rndI(0, combos.length - 1)]; for (let i = 1; i < c.length; i++) g.comboQueue.push(c[i]); return c[0]
  }
  return next
}

/* ═══ THE TWIST — from the little one's eyes ═══ */
function startCutscene(g: GS, wpn: WeaponDef, gear: GearId[]) {
  const k = g.king!, kn = kingKin(g, k.shieldKin) ?? g.kin[0]
  g.phase = 'cutscene'; g.bossAttack = null; g.comboQueue = []
  g.minions = []; g.projectiles = []; g.zones = []; g.skyArrows = []; g.slowTraps = []; g.meleeHit = null
  g.whirlwindActive = false; g.bullChargeDash.active = false; g.rageActive = false; g.manaShieldTimer = 0
  g.player.targetPos = null; g.player.knockbackVel = v(0, 0); g.player.dodgeTimer = 0
  k.stage = 'shield'; k.floorOn = false
  if (kn) kn.state = 'held'
  g.cut = { t: 0, step: 0, kin: kn ? { ...kn.pos } : { ...g.boss.pos }, skip: false, wpn, gear, kingTime: g.gtime }
  g.hitstop = 0; g.screenShake = 1.2
  spawnParticles(g, g.boss.pos, 60, '#ffd98a', 380); spawnParticles(g, g.boss.pos, 24, '#FFFFFF', 480)
  Sfx.death()
}
const CUT_END = 19
function cutTick(g: GS, dt: number) {
  const c = g.cut!, p = g.player, b = g.boss
  c.t += dt
  g.screenShake = Math.max(0, g.screenShake - dt * 1.5)
  g.fx = g.fx.filter(f => { f.timer -= dt; return f.timer > 0 })
  g.particles = g.particles.filter(pt => { pt.life -= dt; pt.pos.x += pt.vel.x * dt; pt.pos.y += pt.vel.y * dt; pt.vel.x *= Math.pow(0.15, dt); pt.vel.y *= Math.pow(0.15, dt); return pt.life > 0 })
  g.damageNums = []; g.phaseBanner = null
  if (g.attackFlash) { g.attackFlash.timer -= dt; if (g.attackFlash.timer <= 0) g.attackFlash = null }
  for (const kn of g.kin) { kn.t += dt; if (kn.state === 'hide') { kn.pos.x = kn.home.x + Math.sin(kn.t * 0.9) * 6; kn.pos.y = kn.home.y + Math.sin(kn.t * 1.7) * 3 } }
  // the camera drops to the little one's eye line: low and close
  // ...but always wide enough to keep both the little one and the Hunter in frame (inside the letterbox)
  const fit = Math.min(CW * 0.8 / (Math.abs(c.kin.x - p.pos.x) + 140), CH * 0.58 / (Math.abs(c.kin.y - p.pos.y) + 140))
  const zt = c.t < 1.0 ? 1.0 : clamp(fit, 0.9, 1.45)
  g.zoom += (zt - g.zoom) * Math.min(1, dt * 1.8)
  const focus = v((c.kin.x + p.pos.x) / 2 * 0.8 + b.pos.x * 0.2, (c.kin.y + p.pos.y) / 2 * 0.8 + b.pos.y * 0.2)
  const vw = CW / g.zoom, vh = CH / g.zoom
  g.camX += (clamp(focus.x - vw / 2, 0, Math.max(0, WW - vw)) - g.camX) * Math.min(1, dt * 2.4)
  g.camY += (clamp(focus.y - vh / 2, 0, Math.max(0, WH - vh)) - g.camY) * Math.min(1, dt * 2.4)
  // the Hunter walks to the body and pulls the weapon free
  if (c.t > 8.6 && c.t < 10.6) {
    const stand = v(b.pos.x + Math.cos(Math.atan2(p.pos.y - b.pos.y, p.pos.x - b.pos.x)) * (BOSS_DEFS[6].size + 26), b.pos.y + Math.sin(Math.atan2(p.pos.y - b.pos.y, p.pos.x - b.pos.x)) * (BOSS_DEFS[6].size + 26))
    const d = v(stand.x - p.pos.x, stand.y - p.pos.y), dl = Math.hypot(d.x, d.y)
    if (dl > 3) { const st = Math.min(dl, 95 * dt); p.pos.x += d.x / dl * st; p.pos.y += d.y / dl * st; p.moving = true; p.walkPhase += dt * 10 } else p.moving = false
    p.facing = Math.atan2(b.pos.y - p.pos.y, b.pos.x - p.pos.x)
  } else p.moving = false
  if (c.t >= 10.6 && c.step < 1) {
    c.step = 1
    g.attackFlash = { angle: p.facing + Math.PI, timer: 0.45, maxTimer: 0.45, type: 'slash', color: '#ffffff' }
    spawnParticles(g, b.pos, 18, '#ffd98a', 160); Sfx.swing()
  }
  if (c.t > 11 && c.t < 15.6) p.facing += (-Math.PI / 2 - p.facing) * Math.min(1, dt * 3)            // looks past the body to the gate
  if (c.t >= 15.6) { const tf = Math.atan2(c.kin.y - p.pos.y, c.kin.x - p.pos.x); p.facing += (tf - p.facing) * Math.min(1, dt * 4) }   // ...then turns to you
  if (c.t >= 16.2 && c.step < 2) { c.step = 2; Sfx.warnBig() }
  if (c.t >= CUT_END || c.skip) startMirror(g)
}

/* ═══ THE HUNTER (boss 7) — the hero you brought, turned on the little ones ═══ */
// gear tier → how hard the Hunter hits (same order as the hero's own weapon tiers)
function mirrorTier(gear: GearId[]) {
  return gear.includes('drake_sword') ? 1.25 : (gear.includes('thunder_blade') || gear.includes('storm_bow') || gear.includes('fire_staff')) ? 1.15 : (gear.includes('venom_bow') || gear.includes('spider_fang')) ? 1.08 : 1
}
function mirrorHp(wpn: WeaponDef, gear: GearId[]) {
  const arm = gear.includes('warden_aegis') ? 1.4 : gear.includes('stone_heart') ? 1.35 : gear.includes('ember_armor') ? 1.3 : gear.includes('wyrm_scale') ? 1.3 : gear.includes('web_amulet') ? 1.12 : 1
  return Math.round(6000 * (wpn.id === 'sword' ? 1.2 : wpn.id === 'staff' ? 0.88 : 1) * arm * mirrorTier(gear) / 50) * 50
}
function mirrorDmg(g: GS, base: number) {
  const m = g.mirror!
  return Math.round(base * m.tf * (m.rage > 0 ? 1.4 : 1) * (g.bossDesperate ? 1.15 : 1))
}
function mirrorRanged(m: MirrorState) { return m.wpn.id !== 'sword' && !m.gear.includes('spider_fang') }
function mirrorTheme(m: MirrorState) { return weaponTheme(m.wid) }
function mirrorSay(g: GS, text: string) { if (g.mirror && (!g.mirror.speech || g.mirror.speech.t < 0.6)) g.mirror.speech = { text, t: 2.4 } }
function killKin(g: GS, kn: Kin) {
  if (kn.hp <= 0) return
  kn.hp = 0
  spawnParticles(g, kn.pos, 18, '#ffcf6b', 160, 0.8); spawnParticles(g, kn.pos, 8, '#3a3048', 100, 1.0)
  if (g.mirror) { g.mirror.lost++; if (Math.random() < 0.5) mirrorSay(g, ['I\u2019m sorry.', 'It has to be done.', 'For the villages.'][rndI(0, 2)]) }
  g.damageNums.push({ id: ++g.nextDmgId, pos: { x: kn.pos.x, y: kn.pos.y - 26 }, val: 0, life: 1.2, maxLife: 1.2, isPlayer: true, vx: 0, text: 'LOST' })
  Sfx.minionDeath()
}
function hurtKinAt(g: GS, pos: V2, r: number) { if (!g.mirror) return; for (const kn of g.kin) if (kn.hp > 0 && kn.state === 'run' && dist(kn.pos, pos) < r + 8) killKin(g, kn) }
function startMirror(g: GS) {
  const c = g.cut!
  Object.assign(g, mkState(HOLLOW_WPN, BOSS_DEFS[7], []))
  const hp = mirrorHp(c.wpn, c.gear), body = mkState(c.wpn, BOSS_DEFS[7], c.gear).player
  g.boss.hp = hp; g.boss.maxHp = hp; g.bossHpDisplay = hp
  g.boss.pos = v(WW / 2, 800); g.player.pos = v(WW / 2, 1330)
  g.mirror = {
    wpn: c.wpn, gear: c.gear, wid: getWeaponId(c.wpn, c.gear),
    cds: [3, 6, 4, 10], atkT: 1.5, rage: 0, whirl: 0, shield: 0, swing: 0, swingA: 0,
    dashT: 0, dashV: v(0, 0), face: Math.PI / 2, walk: 0, moving: false, flash: null, mage: 0, trail: [],
    survivors: 0, lost: 0, spawned: 0, toSpawn: 10, spawnT: 1.2,
    prey: -1, preyT: 4, farT: 0, hits: 0, poisonP: 0,
    kingTime: c.kingTime, retries: 0, stuckT: 0, lastPos: v(WW / 2, 800), lastP: v(WW / 2, 1330), wp: null,
    speech: { text: 'It has to end here. All of it.', t: 3.0 },
    pl: body, swingT: 0, tf: mirrorTier(c.gear),
  }
  g.cut = null
  g.introTimer = 2.6
  g.phaseBanner = { text: 'GET THEM TO THE GATE', sub: 'You are small — slip through gaps the Hunter cannot. Hurt him and he hunts you instead.', timer: 3.4 }
}
// you fell: the little one gets back up (the Hunter does not win this story)
function mirrorRetry(g: GS) {
  const m = g.mirror!, p = g.player, b = g.boss
  m.retries++; g.phase = 'playing'
  p.hp = p.maxHp; g.playerHpDisplay = p.hp; p.pos = v(WW / 2, 1340); p.targetPos = null; p.knockbackVel = v(0, 0); p.iframeTimer = 2.2; p.slowTimer = 0
  b.hp = Math.min(b.maxHp, b.hp + b.maxHp * 0.15); g.bossHpDisplay = b.hp
  b.pos = v(WW / 2, 760); m.dashT = 0; m.rage = 0; m.shield = 0; m.whirl = 0; m.lastPos = { ...b.pos }; m.lastP = { ...p.pos }
  g.projectiles = []; g.bossAttack = null; g.comboQueue = []; g.nextAttackTimer = 2.2; g.zones = []; g.slowTraps = []; g.skyArrows = []
  g.burrow = null; g.bigKing = 0; g.buddies = []
  g.phaseBanner = { text: 'GET UP, LITTLE ONE', sub: 'The others still need you', timer: 2.6 }
}
function mirrorKinTick(g: GS, dt: number) {
  const m = g.mirror!, b = g.boss
  m.spawnT -= dt
  if (m.spawnT <= 0 && m.spawned < m.toSpawn && g.phase === 'playing') {
    const n = Math.min(m.toSpawn - m.spawned, m.spawned < 2 ? 1 : rndI(1, 2))
    for (let i = 0; i < n; i++) {
      let x = rnd(260, WW - 260); if (Math.abs(x - b.pos.x) < 300) x = x < WW / 2 ? x - 300 : x + 300
      const pos = v(clamp(x, 200, WW - 200), rnd(1250, 1400))
      g.kin.push({ id: g.nextKinId++, pos, hp: 30, face: -Math.PI / 2, t: rnd(0, 5), state: 'run', spd: rnd(84, 100), home: { ...pos }, hitFlash: 0, wp: 0 })
      spawnParticles(g, pos, 10, '#ffcf6b', 110, 0.5)
    }
    m.spawned += n; m.spawnT = rnd(6.5, 8.5)
    if (m.spawned === n) g.phaseBanner = { text: 'A LITTLE ONE RUNS FOR THE GATE', sub: 'Keep the Hunter off it', timer: 2.0 }
  }
  for (const kn of g.kin) {
    kn.t += dt; kn.hitFlash = Math.max(0, kn.hitFlash - dt)
    if (kn.state !== 'run' || kn.hp <= 0) continue
    const near = dist(kn.pos, b.pos) < 220
    const tg = wallWaypoint(kn.pos, MIRROR_EXIT, false)
    const d = v(tg.x - kn.pos.x, tg.y - kn.pos.y), dl = Math.hypot(d.x, d.y)
    if (dl > 1) { const st = Math.min(dl, kn.spd * (near ? 1.45 : 1) * dt); kn.pos.x += d.x / dl * st; kn.pos.y += d.y / dl * st; kn.face = Math.atan2(d.y, d.x) }
    pushOutOfStones(g, kn.pos, 8)
    if (dist(kn.pos, MIRROR_EXIT) < 64) {
      kn.state = 'safe'; m.survivors++
      spawnParticles(g, kn.pos, 16, '#9be37a', 140); spawnFx(g, 'nova', { ...kn.pos }, '#9be37a', 40, 0.35)
      g.damageNums.push({ id: ++g.nextDmgId, pos: { x: kn.pos.x, y: kn.pos.y - 26 }, val: 0, life: 1.4, maxLife: 1.4, isPlayer: false, vx: 0, text: 'SAFE!' })
      Sfx.loot()
    }
  }
  g.kin = g.kin.filter(kn => kn.hp > 0 && kn.state !== 'safe')
}
// the Hunter's brain: pick a target, keep its range, pathfind round the walls, swing/shoot
function mirrorTick(g: GS, dt: number) {
  const m = g.mirror!, b = g.boss, p = g.player
  for (let i = 0; i < 4; i++) m.cds[i] = Math.max(0, m.cds[i] - dt * (g.bossEnraged ? 1.2 : 1))
  m.atkT -= dt; m.rage = Math.max(0, m.rage - dt); m.shield = Math.max(0, m.shield - dt); m.farT = Math.max(0, m.farT - dt)
  m.preyT -= dt; m.mage = Math.max(0, m.mage - dt)
  if (m.flash) { m.flash.timer -= dt; if (m.flash.timer <= 0) m.flash = null }
  if (m.speech) { m.speech.t -= dt; if (m.speech.t <= 0) m.speech = null }
  m.trail = m.trail.filter(tr => { tr.a -= dt * 3; return tr.a > 0 })
  mirrorKinTick(g, dt)
  if (g.phase !== 'playing') return
  // melee wind-up resolves
  if (m.swingT > 0) {
    m.swingT -= dt
    if (m.swingT <= 0) {
      const reach = m.wid === 'greatsword' ? 120 : m.wid === 'dagger' ? 64 : 88, arc = m.wid === 'greatsword' ? 1.1 : 0.85
      const inArc = (pos: V2) => { if (dist(b.pos, pos) > reach) return false; let df = Math.abs(Math.atan2(pos.y - b.pos.y, pos.x - b.pos.x) - m.swingA); while (df > Math.PI) df = Math.abs(df - Math.PI * 2); return df <= arc }
      if (inArc(p.pos)) { dealDmgToPlayer(g, mirrorDmg(g, 13), HOLLOW_WPN, [], norm(v(p.pos.x - b.pos.x, p.pos.y - b.pos.y))); mirrorOnHit(g) }
      for (const kn of g.kin) if (kn.state === 'run' && inArc(kn.pos)) killKin(g, kn)
      m.flash = { angle: m.swingA, timer: 0.26, maxTimer: 0.26, type: m.wid === 'greatsword' ? 'greatslash' : 'slash', color: mirrorTheme(m).main }
      Sfx.swing()
    }
  }
  if (b.stunTimer > 0) { m.moving = false; pushOutOfStones(g, b.pos, 18); return }   // shoved while stunned: never into a stone
  // Shadow Dash / dodge roll in progress
  if (m.dashT > 0) {
    m.dashT -= dt; b.pos.x = clamp(b.pos.x + m.dashV.x * dt, 40, WW - 40); b.pos.y = clamp(b.pos.y + m.dashV.y * dt, 40, WH - 40)
    m.trail.push({ pos: { ...b.pos }, a: 0.7 }); pushOutOfStones(g, b.pos, 18); m.moving = true; m.walk += dt * 20
    return
  }
  const atk = g.bossAttack
  // whom to hunt: you (if you've hurt him lately) or one of the runners
  if (m.preyT <= 0) {
    m.preyT = rnd(4.5, 7)
    const runners = g.kin.filter(k => k.state === 'run').sort((a, c) => dist(a.pos, b.pos) - dist(c.pos, b.pos))
    m.prey = runners.length && m.farT <= 0 && Math.random() < 0.6 && dist(runners[0].pos, b.pos) < 900 ? runners[0].id : -1
    if (m.prey >= 0) mirrorSay(g, ['Don\u2019t run. Please.', 'I can\u2019t let you go.', 'There\u2019s one.'][rndI(0, 2)])
  }
  let prey = m.prey >= 0 ? g.kin.find(k => k.id === m.prey && k.state === 'run') : undefined
  if (!prey) m.prey = -1
  if (m.farT > 1.2) prey = undefined
  const tgt = prey ? prey.pos : p.pos
  const ranged = mirrorRanged(m), d = dist(b.pos, tgt)
  let spd = 150 * (m.gear.includes('feather_boots') ? 1.22 : 1) * (m.rage > 0 ? 1.25 : 1) * (m.wpn.id === 'staff' ? 1.08 : 1) * (b.slowTimer > 0 ? 0.45 : 1)
  if (atk && !atk.active) spd *= 0.35
  if (atk && atk.active && atk.type === 'm_whirl') spd = 0
  const want = ranged ? (prey ? 210 : 300) : 30
  let goal: V2 = b.pos
  const sight = !stoneBlocks(g, b.pos, tgt)
  if (d > want + 40 || !sight) goal = tgt
  else if (ranged && d < want - 90) { const aw = norm(v(b.pos.x - tgt.x, b.pos.y - tgt.y)); goal = v(clamp(b.pos.x + aw.x * 120, 60, WW - 60), clamp(b.pos.y + aw.y * 120, 60, WH - 60)) }
  else if (ranged) { const tp = norm(v(tgt.x - b.pos.x, tgt.y - b.pos.y)), sg = Math.sin(g.gtime * 0.6) > 0 ? 1 : -1; goal = v(b.pos.x - tp.y * sg * 80, b.pos.y + tp.x * sg * 80) }
  if (m.wp && m.stuckT > 0) { goal = m.wp; m.stuckT -= dt; if (m.stuckT <= 0) m.wp = null }
  const wp = wallWaypoint(b.pos, goal, true)
  const dv = v(wp.x - b.pos.x, wp.y - b.pos.y), dl = Math.hypot(dv.x, dv.y)
  const before = { ...b.pos }
  if (dl > 3 && spd > 0) { const st = Math.min(dl, spd * dt); b.pos.x = clamp(b.pos.x + dv.x / dl * st, 40, WW - 40); b.pos.y = clamp(b.pos.y + dv.y / dl * st, 40, WH - 40) }
  pushOutOfStones(g, b.pos, 18)
  const moved = dist(before, b.pos)
  m.moving = moved > 0.5; if (m.moving) m.walk += dt * 14
  // wedged on a stone: sidestep for a moment
  if (dl > 20 && spd > 0 && moved < spd * dt * 0.25 && !m.wp) { m.wp = v(clamp(b.pos.x + rnd(-200, 200), 80, WW - 80), clamp(b.pos.y + rnd(-90, 90), 80, WH - 80)); m.stuckT = 0.8 }
  m.face = Math.atan2(tgt.y - b.pos.y, tgt.x - b.pos.x)
  // a quick roll away when you get on top of him (feather boots: often)
  if (!atk && dist(b.pos, p.pos) < 70 && Math.random() < dt * (m.gear.includes('feather_boots') ? 1.6 : 0.6)) {
    const aw = norm(v(b.pos.x - p.pos.x, b.pos.y - p.pos.y)); m.dashT = 0.3; m.dashV = v(aw.x * 520, aw.y * 520); Sfx.dodge(); return
  }
  // basic attacks
  if (!atk && m.atkT <= 0 && m.swingT <= 0) {
    const cd = m.wpn.atkCd * (m.gear.includes('spider_fang') ? 0.66 : 1) * (m.gear.includes('fire_staff') ? 0.8 : 1) * (m.rage > 0 ? 0.75 : 1) * 1.7
    if (ranged && d <= 560 && sight) {
      m.atkT = cd
      const th = mirrorTheme(m), dir = norm(v(tgt.x - b.pos.x, tgt.y - b.pos.y)), sp = m.wpn.id === 'staff' ? 430 : 470
      const fire = m.gear.includes('fire_staff')
      g.projectiles.push({ id: ++g.nextProjId, pos: { ...b.pos }, vel: v(dir.x * sp, dir.y * sp), dmg: mirrorDmg(g, m.wpn.id === 'staff' ? 11 : 9), radius: m.wpn.id === 'staff' ? 8 : 6, fromBoss: true, life: 3.0, color: th.main,
        isArcane: m.wpn.id === 'staff' && !fire, isFireball: fire, isLightning: m.gear.includes('storm_bow'), trail: [] })
      m.flash = { angle: Math.atan2(dir.y, dir.x), timer: 0.22, maxTimer: 0.22, type: 'shot', color: th.main }
      if (m.wpn.id === 'staff') { m.mage = 0.4; Sfx.cast() } else Sfx.shot()
    } else if (!ranged && d <= (m.wid === 'greatsword' ? 125 : m.wid === 'dagger' ? 72 : 95)) {
      m.atkT = cd; m.swingT = 0.3; m.swingA = m.face
    }
  }
}
// gear effects riding on the Hunter's hits
function mirrorOnHit(g: GS) {
  const m = g.mirror!, p = g.player
  m.hits++
  if (m.gear.includes('thunder_blade') && m.hits % 3 === 0) { p.iframeTimer = 0; dealDmgToPlayer(g, mirrorDmg(g, 12), HOLLOW_WPN, []); spawnParticles(g, p.pos, 14, '#F1C40F', 220); Sfx.zap() }
  if (m.gear.includes('drake_sword') && Math.random() < 0.18) p.slowTimer = Math.max(p.slowTimer, 1.2)
  if (m.gear.includes('venom_bow')) spawnZone(g, { ...p.pos }, 'poison', 44, 8, 2.4)
  if (m.gear.includes('web_amulet') && Math.random() < 0.12) p.slowTimer = Math.max(p.slowTimer, 1.6)
}
// which of YOUR abilities the Hunter throws at you next ('' = a self-buff, or nothing ready)
function mirrorPick(g: GS): string {
  const m = g.mirror!, b = g.boss, p = g.player, d = dist(b.pos, p.pos), id = m.wpn.id
  if (m.swingT > 0 || m.dashT > 0) return ''
  const ready = (i: number) => m.cds[i] <= 0
  const use = (i: number, t: string) => { m.cds[i] = m.wpn.abilities[i].cd * (g.bossDesperate ? 0.75 : 1); return t }
  const los = !stoneBlocks(g, b.pos, p.pos)
  if (id === 'bow') {
    if (ready(2) && d < 150) { use(2, ''); const aw = norm(v(b.pos.x - p.pos.x, b.pos.y - p.pos.y)); m.dashT = 0.38; m.dashV = v(aw.x * 760, aw.y * 760); Sfx.dodge(); return '' }
    if (ready(3) && d < 650 && Math.random() < 0.6) return use(3, 'm_rain')
    if (ready(0) && los && d < 720) return use(0, 'm_power')
    if (ready(1) && d < 520) { use(1, ''); mirrorTraps(g); return '' }
  } else if (id === 'sword') {
    if (ready(1) && d < 420 && m.rage <= 0) { use(1, ''); m.rage = 8; mirrorSay(g, 'RAAAH!'); spawnFx(g, 'nova', { ...b.pos }, '#ff5544', 60, 0.4); Sfx.roar(); return '' }
    if (ready(0) && d < 170) return use(0, 'm_slam')
    if (ready(2) && d > 140 && d < 470 && los) return use(2, 'm_charge')
    if (ready(3) && d < 240) return use(3, 'm_whirl')
  } else {
    if (ready(1) && m.farT > 0 && b.hp < b.maxHp * 0.8) { use(1, ''); m.shield = 2.5; Sfx.cast(); return '' }
    if (ready(3) && d < 720) return use(3, 'm_meteor')
    if (ready(2) && d < 420) return use(2, 'm_surge')
    if (ready(0) && los && d < 660) return use(0, 'm_bolt')
  }
  return ''
}
function mirrorTraps(g: GS) {
  const m = g.mirror!, p = g.player, th = mirrorTheme(m)
  const dir = p.targetPos && dist(p.targetPos, p.pos) > 10 ? norm(v(p.targetPos.x - p.pos.x, p.targetPos.y - p.pos.y)) : norm(v(p.pos.x - g.boss.pos.x, p.pos.y - g.boss.pos.y))
  for (let i = 0; i < 3; i++) {
    const pos = v(clamp(p.pos.x + dir.x * (90 + i * 70) + rnd(-50, 50), 40, WW - 40), clamp(p.pos.y + dir.y * (90 + i * 70) + rnd(-50, 50), 40, WH - 40))
    g.slowTraps.push({ id: ++g.nextTrapId, pos, life: 16, fromPlayer: false, col: th.main, zone: null, dmg: mirrorDmg(g, 14) })
    spawnParticles(g, pos, 6, th.main, 90)
  }
  mirrorSay(g, 'Forgive me.'); Sfx.trapSet()
}

/* ═══ THE DRAGON — Prologue: the first hunt. Four acts; the bow, the blade and the staff each get their turn ═══ */
type DKind = 'melee' | 'ranged' | 'magic'
const DK_SLOT: Record<DKind, number> = { melee: 0, ranged: 1, magic: 2 }
const DK_COL: Record<DKind, string> = { melee: '#ff7a52', ranged: '#5fe0ff', magic: '#c58bff' }
const DK_NAME: Record<DKind, string> = { melee: 'SWORD', ranged: 'BOW', magic: 'STAFF' }
const D_FLOOR = [0, 51000, 36000, 21000, 0]   // the HP each act ends at (index = act)
const D_H = 340                                 // world px from the ground shadow up to the dragon at full height (× DS)
const DS = 1.55                                 // the Elder Dragon's scale: it should dwarf everything — body, reach and shadow all grow with it
const D_BR = 920                                // its fire breath reaches this far
const D_W = 3600, D_HT = 2400                   // the courtyard (the biggest arena in the game)
const D_C = { x: 1800, y: 1200 }
const D_DMG = 1            // ONE knob for how hard every dragon attack hits (all damage below is already 'massive')
const D_ACT_HEAL = 0.5     // the breather between acts restores this much of your health
const D_TAKEN = 0.5        // how much of each blow its mountain of hide lets through — keeps the fight long now that every hit on its body counts
const D_LEECH = 0.35       // health regained per landed hit — long fight, no potions
const dd = (n: number) => Math.round(n * D_DMG)
const ssm = (x: number) => x * x * (3 - 2 * x)
const D_ACTS = ['', 'ACT I — THE SHADOW', 'ACT II — THE GROUND WAR', 'ACT III — THE BURNING SKY', 'ACT IV — THE LAST STAND']
const D_STANCES: DKind[] = ['melee', 'magic', 'ranged']
interface DBomb { pos: V2; t: number; max: number; r: number; dmg: number }
interface DAtk { type: string; t: number; tele: number; dur: number; a: number; from: V2; to: V2; hit: boolean; n: number; sweep: number; trav: number; sp: number }
interface DSet { kind: 'crash' | 'rise' | 'land'; t: number; dur: number; from: V2; to: V2; a0: number; hit: boolean; fall: number }
// a smooth flight path (a banked curve with a speed ramp): the dragon rides it, so it never lurches or jumps
interface DPath { pts: V2[]; cum: number[]; len: number; t: number; T: number; v0: number; ve: number }
interface DragonState {
  act: number; actT: number; set: DSet | null
  gp: V2; alt: number; altT: number; heading: number
  mode: 'fly' | 'walk' | 'down' | 'stuck'; modeT: number
  orbitA: number; orbitDir: number
  wing: [number, number]
  stagger: number; staggerMax: number; breaks: number
  ward: number; wardMax: number; shatter: number
  open: number; openMax: number
  stance: DKind; stanceI: number; stanceT: number
  floorR: number; floorTo: number; floorT: number
  sector: { a: number; t: number; burn: number } | null; sectorT: number
  atk: DAtk | null; atkCd: number
  bombs: DBomb[]
  flap: number; walk: number; stepT: number; jaw: number; dip: number; neck: number
  memory: number; whelpT: number; hintT: number
  scorch: { pos: V2; r: number }[]
  lastSide: number
  spd: number; path: DPath | null; air: boolean; orbitT: number
  punish: number                   // after a big attack it is open: hits count more
  hitAt: V2 | null; hitT: number   // where the last hit visibly landed
}
function mkDragon(): DragonState {
  return {
    act: 1, actT: 0, set: null,
    gp: v(D_C.x - 1500, D_C.y + 200), alt: 1, altT: 1, heading: 0,
    mode: 'fly', modeT: 0, orbitA: Math.PI * 0.85, orbitDir: -1,
    wing: [0, 0], stagger: 0, staggerMax: 1700, breaks: 0,
    ward: 0, wardMax: 0, shatter: 0, open: 0, openMax: 1,
    stance: 'melee', stanceI: 0, stanceT: 11,
    floorR: 1500, floorTo: 1500, floorT: 1e9,
    sector: null, sectorT: 1e9,
    atk: null, atkCd: 9.6, bombs: [],   // the opening ~10s: it circles, roars and is named before the first attack
    flap: 0, walk: 0, stepT: 0, jaw: 0, dip: 0, neck: 0,
    memory: 1, whelpT: 1e9, hintT: 0, scorch: [], lastSide: 1,
    spd: 380, path: null, air: true, orbitT: 14, punish: 0, hitAt: null, hitT: 0,
  }
}
// the ruined towers of the courtyard: cover from the fire (they never fall — except into the abyss)
function dragonTowers(): Boulder[] {
  const out: Boulder[] = []
  const spots = [[-0.62, -0.5], [0.62, -0.5], [-0.86, 0.18], [0.86, 0.18], [-0.38, 0.62], [0.38, 0.62], [0, -0.78]]
  spots.forEach(([fx, fy], i) => out.push({ id: 900 + i, pos: v(D_C.x + fx * 1150, D_C.y + fy * 900), r: 80, life: 1e9, maxLife: 1e9, land: 0, seed: i * 2.7 + 1 }))
  return out
}

/* ── smooth flight: paths, cruising, and a body made of many circles ── */
// plan a flight the way a real flyer would have to fly it: it can only turn so tight (radius R), so every path is a banked arc, never a kink.
// hEnd = the heading it must arrive with (null = don't care). The speed ramps v0 → whatever the length demands, within tMin..tMax seconds.
function dragonPathMake(from: V2, h0: number, to: V2, hEnd: number | null, v0: number, vRun: number, tMin: number, tMax: number, R = 450, trim = 0, via: V2 | null = null): DPath {
  const step = 14, lead = R * 2.0     // (it lines up with the lane this far before it starts — enough room to straighten out of any turn)
  const pts: V2[] = [{ ...from }], cum: number[] = [0]
  let pos = { ...from }, h = h0
  const goals: V2[] = []
  if (hEnd !== null) goals.push(v(to.x - Math.cos(hEnd) * lead, to.y - Math.sin(hEnd) * lead))
  goals.push(to)
  if (via) goals.unshift(via)
  // a goal inside our own turning circle can't be reached head-on: fly straight a while first
  const trapped = (q: V2) => { for (const sd of [-1, 1]) { const c = v(pos.x + Math.cos(h + sd * Math.PI / 2) * R, pos.y + Math.sin(h + sd * Math.PI / 2) * R); if (dist(q, c) < R * 0.98) return true } return false }
  let gi = 0, stageN = 0, fixes = 0
  const untrap = () => { if (fixes < 3 && trapped(goals[gi])) { fixes++; goals.splice(gi, 0, v(pos.x + Math.cos(h) * R * 2.3, pos.y + Math.sin(h) * R * 2.3)) } }
  untrap()
  for (let i = 0; i < 900 && gi < goals.length; i++) {
    const tg = goals[gi], last = gi === goals.length - 1
    stageN++
    // (a waypoint it keeps missing is accepted from further and further out, so it can never orbit one forever)
    if (dist(pos, tg) < (last ? step * 1.2 + stageN * 0.35 : 70 + stageN * 0.9)) { gi++; stageN = 0; if (gi < goals.length) untrap(); continue }
    let df = Math.atan2(tg.y - pos.y, tg.x - pos.x) - h; while (df > Math.PI) df -= Math.PI * 2; while (df < -Math.PI) df += Math.PI * 2
    h += clamp(df, -step / R, step / R)
    pos = v(pos.x + Math.cos(h) * step, pos.y + Math.sin(h) * step)
    pts.push({ ...pos }); cum.push(cum[cum.length - 1] + step)
  }
  if (dist(pts[pts.length - 1], to) > 0.5) { pts.push({ ...to }); cum.push(cum[cum.length - 1] + dist(pts[pts.length - 2], to)) }
  if (trim > 0) {   // stop short of the goal: the last stretch is flown by the caller, dead straight
    const keep = Math.max(150, cum[cum.length - 1] - trim)
    let k = 1; while (k < cum.length - 1 && cum[k] < keep) k++
    pts.length = k + 1; cum.length = k + 1
  }
  const len = cum[cum.length - 1]
  let T = clamp(2 * len / (v0 + vRun), tMin, tMax)
  const ve = clamp(2 * len / T - v0, 380, 1500)
  T = Math.max(0.4, 2 * len / (v0 + ve))
  return { pts, cum, len, t: 0, T, v0, ve }
}
// ride the path: speed ramps from where it was to where it must be, heading follows the curve
function dragonPathStep(dr: DragonState, dt: number): boolean {
  const P = dr.path!; P.t = Math.min(P.T, P.t + dt)
  const s = clamp(P.v0 * P.t + (P.ve - P.v0) * P.t * P.t / (2 * P.T), 0, P.len)
  let i = 1; while (i < P.cum.length - 1 && P.cum[i] < s) i++
  const a = P.pts[i - 1], b = P.pts[i], seg = P.cum[i] - P.cum[i - 1], f = seg > 0.001 ? (s - P.cum[i - 1]) / seg : 0
  dr.gp = v(a.x + (b.x - a.x) * f, a.y + (b.y - a.y) * f)
  if (dist(a, b) > 0.01) dr.heading = Math.atan2(b.y - a.y, b.x - a.x)
  dr.spd = P.v0 + (P.ve - P.v0) * P.t / P.T
  return P.t >= P.T
}
// free flight: it has a heading and a speed like a real flyer — it turns in wide banked arcs (out past the walls and back), and never slides sideways
function dragonCruise(dr: DragonState, dt: number, tgt: V2, speed: number, turn: number) {
  const want = Math.atan2(tgt.y - dr.gp.y, tgt.x - dr.gp.x)
  let df = want - dr.heading; while (df > Math.PI) df -= Math.PI * 2; while (df < -Math.PI) df += Math.PI * 2
  const far = Math.max(0, -dr.gp.x, dr.gp.x - D_W, -dr.gp.y, dr.gp.y - D_HT)
  dr.heading = turnTo(dr.heading, want, turn * (1 + clamp((far - 500) / 800, 0, 0.5)) * dt)
  const sp = speed * (Math.abs(df) > 1.2 ? 0.78 : 1)
  const dv = sp - dr.spd
  dr.spd += dv > 0 ? Math.min(dv, 240 * dt) : Math.max(dv, -(dr.spd > sp + 200 ? 1500 : 280) * dt)
  dr.gp.x += Math.cos(dr.heading) * dr.spd * dt; dr.gp.y += Math.sin(dr.heading) * dr.spd * dt
}
interface DCirc { pos: V2; r: number }
// its whole body as circles — head, neck, barrel, wings, legs and every length of tail. A hit that visibly touches ANY of it counts.
function dragonCircles(g: GS): DCirc[] {
  const dr = g.dragon!, pt = dragonPts(g), S = pt.S, flying = dr.alt > 0.12
  const hx = 330 - dr.dip * 20, hy = dr.neck * 40, out: DCirc[] = []
  const C = (x: number, y: number, r: number) => { out.push({ pos: pt.at(x, y), r: r * S }) }
  C(60, 0, 112); C(-70, 0, 118); C(-185, 0, 96)                 // the great barrel of the body
  C(185, hy * 0.2, 54); C(255, hy * 0.5, 50)                     // the neck
  C(hx, hy, 74); C(hx + 88, hy, 48)                              // skull and snout
  for (const [x, r] of [[-245, 48], [-340, 43], [-435, 37], [-530, 32], [-625, 28], [-715, 30]]) C(x, 0, r)   // the tail, down to its spade
  const sp = flying ? 1 : 0.3
  for (const sd of [-1, 1]) {
    C(-60, sd * 230 * sp, 110 * (0.45 + 0.55 * sp))
    if (sp > 0.5) { C(-140, sd * 370, 118); C(-210, sd * 480, 92); C(-60, sd * 420, 66); C(-260, sd * 540, 84); C(-330, sd * 400, 96); C(-110, sd * 540, 56) }   // the spread wing
    if (!flying) { C(150, sd * 150, 46); C(-112, sd * 168, 48) }                            // the legs
  }
  return out
}
function dragonSurf(g: GS, pos: V2): { d: number; c: DCirc } {
  const cs = dragonCircles(g); let best = cs[0], bd = Infinity
  for (const c of cs) { const d = dist(pos, c.pos) - c.r; if (d < bd) { bd = d; best = c } }
  return { d: bd, c: best }
}
// the spot on a body circle that faces the attacker (where the hit shows)
function dragonImpact(c: DCirc, from: V2): V2 {
  const n = norm(v(from.x - c.pos.x, from.y - c.pos.y))
  return v(c.pos.x + n.x * c.r * 0.85, c.pos.y + n.y * c.r * 0.85)
}
function dragonHeal(g: GS, frac: number) {
  const p = g.player, got = Math.round(Math.min(p.maxHp - p.hp, p.maxHp * frac))
  if (got <= 0) return
  p.hp += got
  g.damageNums.push({ id: ++g.nextDmgId, pos: { x: p.pos.x, y: p.pos.y - 40 }, val: 0, life: 1.6, maxLife: 1.6, isPlayer: false, vx: 0, text: `+${got} HP` })
  spawnParticles(g, p.pos, 18, '#7dff9a', 160, 0.8)
}

/* ── where its parts are, in the world ── */
function dragonPts(g: GS) {
  const dr = g.dragon!, h = dr.heading, f = v(Math.cos(h), Math.sin(h)), r = v(-Math.sin(h), Math.cos(h))
  const S = DS * (1 + dr.alt * 0.16), lift = dr.alt * D_H * DS
  const at = (x: number, y: number, up = true) => v(dr.gp.x + (f.x * x + r.x * y) * S, dr.gp.y + (f.y * x + r.y * y) * S - (up ? lift : 0))
  const hx = 330 - dr.dip * 20
  return { f, r, S, lift, at, chest: at(40, 0), head: at(hx, dr.neck * 40), headG: at(hx, dr.neck * 40, false), mouth: at(hx + 118, dr.neck * 40), mouthG: at(hx + 118, dr.neck * 40, false), wingL: at(-60, -330), wingR: at(-60, 330), hips: at(-150, 0, false), legFL: at(110, -120, false), legFR: at(110, 120, false) }
}
// the point the hunter aims at (and the hit circle): the chest in the air, the head when it is down, the body on the ground
function dragonFocus(g: GS) {
  const dr = g.dragon!, b = g.boss, pt = dragonPts(g)
  const fp = dr.act === 2 && dr.mode === 'down' ? pt.headG : dr.alt > 0.15 ? pt.chest : pt.at(40, 0, false)
  b.pos.x = fp.x; b.pos.y = fp.y; b.angle = dr.heading
}
function dragonHitPos(g: GS, kind: DKind): V2 {
  const dr = g.dragon!, p = g.player, pt = dragonPts(g)
  if (dr.hitAt && dr.hitT > 0) return dr.hitAt     // wherever the blow visibly landed
  if (dr.act === 1 && kind === 'ranged') return dist(p.pos, pt.wingL) < dist(p.pos, pt.wingR) ? pt.wingL : pt.wingR
  if (dr.ward > 0 && kind === 'magic') return dr.act === 2 ? pt.headG : pt.chest
  if (kind === 'melee' && dr.alt < 0.2) {
    const c = [pt.legFL, pt.legFR, pt.hips, dr.mode === 'down' ? pt.headG : pt.at(40, 0, false)]
    let best = c[0]; for (const q of c) if (dist(q, p.pos) < dist(best, p.pos)) best = q
    return best
  }
  return pt.chest
}

/* ── which weapon hurts it right now ── */
function dragonNeed(g: GS): DKind | null {
  const dr = g.dragon!
  if (dr.set) return null
  if (dr.act === 1) return 'ranged'
  if (dr.act === 2) return dr.mode === 'down' ? (dr.ward > 0 ? 'magic' : 'melee') : 'melee'
  if (dr.act === 3) return dr.mode === 'stuck' ? 'melee' : dr.open > 0 ? 'ranged' : 'magic'
  if (dr.stance === 'magic' && dr.ward <= 0) return null
  return dr.stance
}
function dragonMult(g: GS, kind: DKind): number {
  const dr = g.dragon!
  if (dr.set) return 0
  if (kind === 'melee' && dr.alt > 0.2) return 0      // a blade can only touch what is on the ground
  // anything that visibly lands does something; the right weapon for the moment does far more
  if (dr.act === 1) return kind === 'ranged' ? 1 : kind === 'magic' ? 0.85 : 0
  if (dr.act === 2) {
    if (dr.mode === 'down') return dr.ward > 0 ? (kind === 'magic' ? 1 : 0.3) : kind === 'melee' ? 3.0 : kind === 'magic' ? 1.3 : 1.0
    return kind === 'melee' ? 1.0 : 0.5
  }
  if (dr.act === 3) {
    if (dr.mode === 'stuck') return kind === 'melee' ? 1.6 : 0.7
    if (dr.open > 0) return kind === 'ranged' ? 2.2 : kind === 'magic' ? 1.0 : 0
    return kind === 'magic' ? 1 : 0.45
  }
  if (dr.stance === 'magic') return dr.ward > 0 ? (kind === 'magic' ? 1 : 0.3) : 1.5
  return kind === dr.stance ? 1.3 : 0.5
}
function dragonBlockText(g: GS, kind: DKind): string {
  const dr = g.dragon!, need = dragonNeed(g)
  if (dr.set) return '...'
  if (kind === 'melee' && dr.alt > 0.2) return 'TOO HIGH!'
  if (need === 'magic') return 'WARDED — STAFF!'
  if (need === 'ranged') return dr.act === 3 ? 'SHOOT THE HEART!' : 'OUT OF REACH — BOW!'
  if (need === 'melee') return dr.act === 2 ? 'BREAK ITS LEGS — SWORD!' : 'SCALES TOO THICK — SWORD!'
  return 'DEFLECTED'
}
function dragonImmune(g: GS, kind: DKind) {
  const dr = g.dragon!, b = g.boss
  b.hitFlash = Math.max(b.hitFlash, 0.04); dr.hintT = 1.8
  if (g.immuneFxCd > 0) return
  g.immuneFxCd = 0.45
  const need = dragonNeed(g), col = DK_COL[need ?? kind]
  const at = dragonHitPos(g, kind)
  spawnParticles(g, at, 6, col, 120)
  g.damageNums.push({ id: ++g.nextDmgId, pos: { x: at.x + rnd(-20, 20), y: at.y - 60 }, val: 0, life: 1.0, maxLife: 1.0, isPlayer: false, vx: rnd(-10, 10), text: dragonBlockText(g, kind) })
  Sfx.shieldHit()
}
// the damage that gets through (0 = turned aside); also feeds the wings, the stagger and the runes
function dragonGate(g: GS, kind: DKind, dmg: number): number {
  const dr = g.dragon!, m = dragonMult(g, kind)
  if (m <= 0) { dragonImmune(g, kind); return 0 }
  const wardFight = dr.ward > 0 && kind === 'magic'
  if (wardFight) { dragonWardHit(g, dmg); return dmg * 0.35 }
  if (dr.act === 1) {
    const pt = dragonPts(g), ref = HIT_AT ?? g.player.pos, side = dist(ref, pt.wingL) < dist(ref, pt.wingR) ? 0 : 1
    const s = dr.wing[side] >= 4500 ? 1 - side : side
    dr.wing[s] = Math.min(4500, dr.wing[s] + dmg)
  }
  if (dr.act === 2 && dr.mode !== 'down' && kind === 'melee') { dr.stagger += dmg; if (dr.stagger >= dr.staggerMax) dragonDown(g) }
  return dmg * m * (dr.punish > 0 ? 1.5 : 1) * D_TAKEN      // right after a big attack it is open: hit it now
}
// damage-over-time paths (poison, whirlwind) go through the same rules
function dragonDot(g: GS, kind: DKind, amt: number) {
  const dr = g.dragon!, b = g.boss, m = dragonMult(g, kind)
  if (m <= 0) return
  if (dr.ward > 0 && kind === 'magic') { dragonWardHit(g, amt); return }
  if (dr.act === 2 && dr.mode !== 'down' && kind === 'melee') { dr.stagger += amt; if (dr.stagger >= dr.staggerMax) dragonDown(g) }
  b.hp = Math.max(D_FLOOR[dr.act], b.hp - amt * m * D_TAKEN)
  b.hitFlash = Math.max(b.hitFlash, 0.05)
}
function dragonWardHit(g: GS, dmg: number) {
  const dr = g.dragon!
  const before = Math.ceil(dr.ward / dr.wardMax * 3)
  dr.ward = Math.max(0, dr.ward - dmg)
  const after = Math.ceil(dr.ward / dr.wardMax * 3)
  const pt = dragonPts(g), c = dr.act === 2 ? pt.headG : pt.chest
  if (after < before && dr.ward > 0) {
    // one rune shatters
    dr.shatter = 0.5
    spawnParticles(g, c, 26, '#c58bff', 300, 0.7); spawnFx(g, 'nova', { ...c }, '#e6ccff', 90, 0.35)
    g.screenShake = Math.max(g.screenShake, 0.45); Sfx.crit()
  }
  if (dr.ward <= 0) dragonWardBreak(g)
}
function dragonWardBreak(g: GS) {
  const dr = g.dragon!, pt = dragonPts(g), c = dr.act === 2 ? pt.headG : pt.chest
  dr.ward = 0; dr.shatter = 0.8
  if (dr.act === 2) { dr.open = Math.max(dr.modeT, 9); dr.modeT = dr.open; dr.openMax = dr.open }
  else if (dr.act === 3) { dr.open = 10; dr.openMax = 10; dr.modeT = Math.max(dr.modeT, 10) }
  else { dr.open = Math.max(dr.stanceT, 6); dr.stanceT = dr.open; dr.openMax = dr.open }
  spawnParticles(g, c, 60, '#c58bff', 420, 0.9); spawnParticles(g, c, 30, '#ffffff', 300, 0.5)
  spawnFx(g, 'shock', { ...c }, '#c58bff', 260, 0.6); spawnFx(g, 'nova', { ...c }, '#ffffff', 140, 0.4)
  g.screenShake = Math.max(g.screenShake, 1.0); g.hitstop = Math.max(g.hitstop, 0.12)
  g.phaseBanner = { text: dr.act === 2 ? 'THE WARD BREAKS' : dr.act === 3 ? 'THE HEART IS OPEN' : 'THE WARD BREAKS', sub: dr.act === 2 ? 'Strike the head — SWORD!' : dr.act === 3 ? 'Shoot the heart — BOW!' : 'Hit it with everything!', timer: 2.2 }
  Sfx.phaseShift(); Sfx.dragonRoar()
}
function dragonDown(g: GS) {
  const dr = g.dragon!
  dr.mode = 'down'; dr.modeT = 15; dr.stagger = 0; dr.atk = null
  dr.ward = dr.wardMax = 1000; dr.open = 0
  dr.breaks++
  const pt = dragonPts(g)
  spawnParticles(g, pt.hips, 40, '#8a6a50', 320, 0.9); spawnFx(g, 'shock', { ...pt.hips }, '#ffb347', 300, 0.6)
  g.screenShake = Math.max(g.screenShake, 1.3); g.hitstop = Math.max(g.hitstop, 0.14)
  g.phaseBanner = { text: 'IT FALLS!', sub: 'Runes guard its head — break them with the STAFF', timer: 2.4 }
  Sfx.slam(); Sfx.dragonRoar()
}

/* ── the three set pieces: the crash (I→II), the rise (II→III), the last landing (III→IV) ── */
function startDragonSet(g: GS) {
  const dr = g.dragon!, p = g.player
  dr.atk = null; dr.bombs = []; dr.open = 0; dr.ward = 0; dr.path = null; dr.punish = 0
  g.minions = g.minions.filter(m => !m.drake)
  if (dr.act === 1) {
    // its wings tear: it falls out of the sky
    const away = norm(v(D_C.x - p.pos.x, D_C.y - p.pos.y))
    let to = v(D_C.x + away.x * 120, D_C.y + away.y * 120)
    if (dist(to, p.pos) < 520) to = v(p.pos.x + away.x * 520, p.pos.y + away.y * 520)
    to.x = clamp(to.x, 500, D_W - 500); to.y = clamp(to.y, 450, D_HT - 450)
    const P = dragonPathMake(dr.gp, dr.heading, to, null, dr.spd, 760, 1.9, 3.2, 380); dr.path = P
    dr.set = { kind: 'crash', t: 0, dur: P.T + 1.7, fall: P.T, from: { ...dr.gp }, to, a0: dr.alt, hit: false }
    g.phaseBanner = { text: 'ITS WINGS TEAR', sub: 'It is falling!', timer: 2.0 }
    Sfx.dragonRoar()
  } else if (dr.act === 2) {
    dr.mode = 'walk'
    dr.set = { kind: 'rise', t: 0, dur: 3.2, fall: 0.9, from: { ...dr.gp }, to: { ...dr.gp }, a0: 0, hit: false }
    Sfx.dragonRoar()
  } else {
    const lt = v(D_C.x, D_C.y - 60), P = dragonPathMake(dr.gp, dr.heading, lt, null, dr.spd, 700, 1.9, 3.0, 380); dr.path = P
    dr.set = { kind: 'land', t: 0, dur: P.T + 1.6, fall: P.T, from: { ...dr.gp }, to: lt, a0: dr.alt, hit: false }
    g.phaseBanner = { text: 'IT CANNOT STAY UP', sub: 'The heart is failing — it comes down for good', timer: 2.2 }
    Sfx.dragonRoar()
  }
}
function dragonShock(g: GS, at: V2, r: number, dmg: number, push: number, wpn: WeaponDef, gear: GearId[]) {
  const p = g.player
  spawnFx(g, 'shock', { ...at }, '#ffb347', r, 0.7); spawnFx(g, 'shock', { ...at }, '#ff5a2a', r * 0.6, 0.5); spawnFx(g, 'nova', { ...at }, '#fff0c0', r * 0.3, 0.35)
  spawnParticles(g, at, 60, '#8a6a50', 520, 1.1); spawnParticles(g, at, 30, '#ff8a3a', 420, 0.8)
  g.screenShake = Math.max(g.screenShake, 2.0); g.hitstop = Math.max(g.hitstop, 0.2)
  Sfx.explosion(); Sfx.slam()
  if (dmg > 0 && dist(p.pos, at) < r && p.iframeTimer <= 0 && !g.god) {
    const d = norm(v(p.pos.x - at.x, p.pos.y - at.y))
    dealDmgToPlayer(g, dmg, wpn, gear, d)
    if (!gear.includes('stone_heart') && !gear.includes('warden_aegis')) p.knockbackVel = v(d.x * push, d.y * push)
  }
  if (g.dragon && g.dragon.scorch.length < 40) g.dragon.scorch.push({ pos: { ...at }, r: r * 0.45 })
}
function dragonSetTick(g: GS, dt: number, wpn: WeaponDef, gear: GearId[]) {
  const dr = g.dragon!, s = dr.set!, p = g.player
  s.t += dt
  if (s.kind === 'crash') {
    if (dr.path && !s.hit) { dragonPathStep(dr, dt); dr.heading += Math.sin(s.t * 5) * 0.22 }
    const u = clamp(s.t / s.fall, 0, 1)
    dr.alt = s.a0 * (1 - u * u)
    dr.flap += dt * 9
    if (Math.random() < 0.6) spawnParticles(g, dragonPts(g).chest, 2, '#ff6a1a', 120, 0.6)
    if (!s.hit && s.t >= s.fall) { s.hit = true; dr.path = null; dragonShock(g, dr.gp, 775, dd(85), 720, wpn, gear); dr.jaw = 1.6 }
    if (s.t > s.fall + 0.3) dr.jaw = Math.max(dr.jaw, 1)
    if (s.t >= s.dur) {
      dr.set = null; dr.act = 2; dr.actT = 0; dr.mode = 'walk'; dr.alt = 0; dr.air = false; dr.atkCd = 1.6; dr.stagger = 0
      dragonHeal(g, D_ACT_HEAL)
      g.phaseBanner = { text: D_ACTS[2], sub: 'Its wings are torn — it fights on the ground. The SWORD hits hardest', timer: 3.2 }
    }
  } else if (s.kind === 'rise') {
    if (s.t < 0.9) dr.jaw = 1
    if (!s.hit && s.t >= 0.9) { s.hit = true; dragonShock(g, dr.gp, 650, dd(70), 620, wpn, gear) }
    const u = clamp((s.t - 0.9) / 1.9, 0, 1)
    dr.alt = 0.6 * (u * u * (3 - 2 * u)); dr.flap += dt * 8
    if (s.t >= s.dur) {
      dr.set = null; dr.act = 3; dr.actT = 0; dr.mode = 'fly'; dr.altT = 0.6; dr.atkCd = 2.4; dr.air = true; dr.spd = 160
      dr.ward = dr.wardMax = 1350; dr.open = 0; dr.sectorT = 9; dr.whelpT = 7
      dr.orbitA = Math.atan2(dr.gp.y - p.pos.y, dr.gp.x - p.pos.x)
      g.bossEnraged = true
      dragonHeal(g, D_ACT_HEAL)
      g.phaseBanner = { text: D_ACTS[3], sub: 'It is airborne again. Break the runes on its heart with the STAFF — then shoot the heart', timer: 3.6 }
    }
  } else {
    if (dr.path && !s.hit) dragonPathStep(dr, dt)
    const u = clamp(s.t / s.fall, 0, 1)
    dr.alt = s.a0 * (1 - u * u); dr.flap += dt * 7
    if (!s.hit && s.t >= s.fall) { s.hit = true; dr.path = null; dragonShock(g, dr.gp, 750, dd(90), 700, wpn, gear); dr.jaw = 1.4 }
    if (s.t >= s.dur) {
      dr.set = null; dr.act = 4; dr.actT = 0; dr.mode = 'walk'; dr.alt = 0; dr.altT = 0; dr.air = false; dr.atkCd = 1.2
      dr.stanceI = 0; dr.stance = 'melee'; dr.stanceT = 11; dr.floorR = 1500; dr.floorTo = 1500; dr.floorT = 12; dr.whelpT = 14
      g.bossDesperate = true
      dragonHeal(g, D_ACT_HEAL)
      g.phaseBanner = { text: D_ACTS[4], sub: 'It will never fly again. Answer every stance — SWORD, STAFF, BOW', timer: 3.6 }
    }
  }
}

/* ── its attacks ── */
function dragonStartAtk(g: GS, type: string) {
  const dr = g.dragon!, p = g.player
  const toP = Math.atan2(p.pos.y - dr.gp.y, p.pos.x - dr.gp.x)
  const a: DAtk = { type, t: 0, tele: 1, dur: 0, a: dr.heading, from: { ...dr.gp }, to: { ...p.pos }, hit: false, n: 0, sweep: 1, trav: 0, sp: 0 }
  switch (type) {
    case 'strafe': {
      // the approach is a turn-limited pursuit to where you stand now — so it is always something the dragon can really fly — and its last
      // stretch, dead straight through that spot, is the lane. Lock it: move, and it misses.
      const vRun = dr.act === 3 ? 1250 : 1050, tMin = dr.act === 3 ? 1.7 : 2.0
      let P = dragonPathMake(dr.gp, dr.heading, p.pos, null, dr.spd, vRun, tMin, 3.4, 450, 520)
      // too close to build up speed? swing away first, then come back at you
      if (P.len < 1300) { const sd = Math.random() < 0.5 ? -1 : 1, vh = dr.heading + sd * 0.7; P = dragonPathMake(dr.gp, dr.heading, p.pos, null, dr.spd, vRun, tMin, 3.4, 450, 520, v(dr.gp.x + Math.cos(vh) * 1000, dr.gp.y + Math.sin(vh) * 1000)) }
      const f0 = P.pts[P.pts.length - 1]
      let d0 = norm(v(p.pos.x - f0.x, p.pos.y - f0.y)); if (dist(p.pos, f0) < 1) d0 = v(Math.cos(dr.heading), Math.sin(dr.heading))
      const inside = (q: V2) => q.x > -350 && q.x < D_W + 350 && q.y > -350 && q.y < D_HT + 350
      let len2 = 1000
      while (len2 > 300 && !inside(v(p.pos.x + d0.x * len2, p.pos.y + d0.y * len2))) len2 -= 40
      a.from = { ...f0 }; a.to = v(p.pos.x + d0.x * len2, p.pos.y + d0.y * len2); a.a = Math.atan2(d0.y, d0.x)
      dr.path = P; a.tele = P.T; a.sp = P.ve; a.dur = dist(a.from, a.to) / a.sp
      Sfx.warnBig(); break
    }
    case 'volley': a.tele = 0.8; a.n = dr.act === 3 ? 8 : dr.act === 4 ? 5 : 6; a.dur = 1.2; Sfx.warn(); break
    case 'gust': a.tele = 1.05; a.dur = 0.4; Sfx.warn(); break
    case 'claw': a.tele = dr.act === 4 ? 0.72 : 0.85; a.a = dr.heading; Sfx.warn(); break
    case 'bite': a.tele = dr.act === 4 ? 0.8 : 0.95; a.a = dr.heading; a.dur = 0.32; Sfx.warn(); break
    case 'tail': a.tele = 0.95; a.a = dr.heading + Math.PI; Sfx.warn(); break
    case 'breath': {
      a.tele = 1.15; a.dur = dr.act === 4 ? 2.8 : 2.3
      let dd2 = toP - dr.heading; while (dd2 > Math.PI) dd2 -= Math.PI * 2; while (dd2 < -Math.PI) dd2 += Math.PI * 2
      a.sweep = dd2 >= 0 ? 1 : -1
      a.a = toP - a.sweep * (dr.act === 4 ? 0.95 : 0.75)
      Sfx.warnBig(); break
    }
    case 'roar': a.tele = 0.95; Sfx.warnBig(); break
    case 'stomp': a.tele = 0.8; Sfx.warn(); break
    case 'dive': {
      // it climbs, banks, and plunges onto the spot it marked
      a.to = { ...p.pos }; a.n = dr.alt
      const P = dragonPathMake(dr.gp, dr.heading, a.to, null, dr.spd, 820, 1.8, 2.6, 400); dr.path = P
      a.tele = P.T; Sfx.warnBig(); break
    }
  }
  dr.atk = a
}
function dragonPick(g: GS): string {
  const dr = g.dragon!, p = g.player
  const w = (list: [string, number][]) => { const tot = list.reduce((s, x) => s + x[1], 0); let r = Math.random() * tot; for (const [k, n] of list) { r -= n; if (r <= 0) return k } return list[0][0] }
  if (dr.act === 1) return w([['strafe', 3], ['volley', 2.2], ['gust', 1.4]])
  if (dr.act === 3) return w([['strafe', 2], ['volley', 2.4], ['dive', 2.2]])
  // on the ground: read where the hunter stands
  const pt = dragonPts(g), d = dist(p.pos, dr.gp)
  let rel = Math.atan2(p.pos.y - dr.gp.y, p.pos.x - dr.gp.x) - dr.heading
  while (rel > Math.PI) rel -= Math.PI * 2; while (rel < -Math.PI) rel += Math.PI * 2
  const behind = Math.abs(rel) > Math.PI * 0.62, front = Math.abs(rel) < 0.8
  if (dr.act === 4 && dr.stance === 'ranged') return w([['volley', 2], ['gust', 1.5], ['breath', 2]])
  if (behind && d < 520 * DS) return w([['tail', 4], ['stomp', 1.4], ['roar', 0.6]])
  if (front && dist(p.pos, pt.headG) < 300 * DS) return w([['claw', 3], ['bite', 2.5], ['stomp', 1]])
  if (d < 360 * DS) return w([['stomp', 3], ['claw', 1.5], ['roar', 1]])
  return w([['breath', 3], ['roar', 1.1], ['bite', 1.2], ...(dr.act === 4 ? [['volley', 1.4] as [string, number]] : [])])
}
function dragonHitCone(p: V2, o: V2, a: number, half: number, range: number) {
  if (dist(p, o) > range) return false
  let da = Math.atan2(p.y - o.y, p.x - o.x) - a
  while (da > Math.PI) da -= Math.PI * 2; while (da < -Math.PI) da += Math.PI * 2
  return Math.abs(da) <= half
}
function dragonAtkTick(g: GS, dt: number, wpn: WeaponDef, gear: GearId[]) {
  const dr = g.dragon!, a = dr.atk!, p = g.player
  a.t += dt
  const pt = dragonPts(g), live = a.t >= a.tele, u = a.dur > 0 ? clamp((a.t - a.tele) / a.dur, 0, 1) : 1
  // every blow: big damage. knock = the blow shoves you (only deliberate, telegraphed attacks do)
  const hurt = (dmg: number, from: V2, push: number, knock = true) => {
    if (p.iframeTimer > 0) return
    const d = norm(v(p.pos.x - from.x, p.pos.y - from.y))
    dealDmgToPlayer(g, dd(dmg), wpn, gear, knock ? d : undefined)
    if (push > 0 && !gear.includes('stone_heart') && !gear.includes('warden_aegis')) p.knockbackVel = v(d.x * push, d.y * push)
  }
  // when an attack ends it is OPEN for a moment — your chance to hit back — and the next one follows quickly
  const done = (open = true) => { dr.atk = null; if (open) dr.punish = Math.max(dr.punish, 1.7); dr.atkCd = dr.act === 4 ? rnd(0.55, 1.1) : dr.act === 2 ? rnd(0.8, 1.4) : rnd(1.0, 1.7) }
  switch (a.type) {
    case 'strafe': {
      if (!live) {
        if (dr.path) dragonPathStep(dr, dt)
        dr.altT = 0.72
      } else {
        dr.path = null
        const before = a.trav
        const np = v(a.from.x + (a.to.x - a.from.x) * u, a.from.y + (a.to.y - a.from.y) * u)
        a.trav = dist(a.from, np); dr.gp = np; dr.heading = turnTo(dr.heading, a.a, 4 * dt); dr.spd = a.sp; dr.jaw = 1
        if (Math.floor(a.trav / 75) > Math.floor(before / 75) && np.x > 40 && np.x < D_W - 40 && np.y > 40 && np.y < D_HT - 40) {
          spawnZone(g, v(np.x + rnd(-30, 30), np.y + rnd(-30, 30)), 'fire', 72, 26, 5.5)
          spawnParticles(g, np, 10, ['#ff6a1a', '#ffd24a', '#ff3000'][rndI(0, 2)], 200, 0.6)
        }
        // flying over you does not shove you — but the lane it burns down is deadly
        if (!a.hit && dist(p.pos, np) < 120 * DS) { a.hit = true; hurt(dr.act === 3 ? 78 : 70, np, 0, false) }
        if (Math.random() < 0.3) Sfx.fireCast()
        if (u >= 1) { dr.altT = 1; done() }
      }
      break
    }
    case 'volley': {
      dr.jaw = live ? 1 : a.t / a.tele
      if (live) {
        const want = Math.floor(u * a.n + 0.001)
        while (a.hit === false && dr.bombs.length < 40 && a.trav < want) {
          const i = a.trav, tgt = i === 0 ? { ...p.pos } : v(clamp(p.pos.x + rnd(-300, 300), 60, D_W - 60), clamp(p.pos.y + rnd(-260, 260), 60, D_HT - 60))
          dr.bombs.push({ pos: tgt, t: 1.35, max: 1.35, r: 105, dmg: dd(dr.act === 1 ? 54 : 60) })
          spawnParticles(g, pt.mouth, 8, '#ffb347', 200, 0.5); Sfx.fireball()
          a.trav++
        }
        if (u >= 1) done()
      }
      break
    }
    case 'gust': {
      if (!live) { dr.altT = dr.act === 4 ? 0.3 : 0.74; dr.flap += dt * 4 }
      else if (!a.hit) {
        a.hit = true
        const o = dr.gp, d = dist(p.pos, o)
        if (d < 860 && !stoneBlocks(g, o, p.pos) && p.iframeTimer <= 0) {
          const dir = norm(v(p.pos.x - o.x, p.pos.y - o.y))
          dealDmgToPlayer(g, dd(26), wpn, gear, dir)
          if (!gear.includes('stone_heart') && !gear.includes('warden_aegis')) p.knockbackVel = v(dir.x * 760, dir.y * 760)
        }
        for (let i = 0; i < 40; i++) { const an = rnd(0, Math.PI * 2), rr = rnd(100, 700); spawnParticles(g, v(o.x + Math.cos(an) * rr, o.y + Math.sin(an) * rr), 1, '#a89878', 420, 0.8) }
        spawnFx(g, 'shock', { ...o }, '#d8c8a8', 860, 0.6); g.screenShake = Math.max(g.screenShake, 0.9)
        Sfx.gust(); Sfx.wingFlap()
      } else if (u >= 1) { dr.altT = dr.act === 4 ? (dr.stance === 'ranged' ? 0.5 : 0) : 1; done() }
      break
    }
    case 'claw': {
      if (live && !a.hit) {
        a.hit = true
        const o = pt.at(120, 0, false)
        if (dragonHitCone(p.pos, o, a.a, 0.8, 330 * DS)) hurt(78, o, 420)
        spawnFx(g, 'shock', o, '#ff8a5a', 300 * DS, 0.35); g.screenShake = Math.max(g.screenShake, 0.6); Sfx.slam()
        for (let k = 0; k < 3; k++) spawnParticles(g, v(o.x + Math.cos(a.a + (k - 1) * 0.4) * 240 * DS, o.y + Math.sin(a.a + (k - 1) * 0.4) * 240 * DS), 6, '#ffd0a0', 160, 0.4)
      }
      if (a.t >= a.tele + 0.25) { done(); if (dr.act === 4 && Math.random() < 0.45) { dr.atkCd = 0.2; dr.punish = 0 } }
      break
    }
    case 'bite': {
      if (live) {
        const st = Math.min(1, u) * 210 * DS, prev = a.trav
        a.trav = st
        dr.gp.x += Math.cos(a.a) * (st - prev); dr.gp.y += Math.sin(a.a) * (st - prev)
        dr.jaw = 1.2
        if (!a.hit && dist(p.pos, dragonPts(g).headG) < 130 * DS) { a.hit = true; hurt(92, dragonPts(g).headG, 300) }
        if (u >= 1) { spawnFx(g, 'nova', dragonPts(g).headG, '#ffffff', 70, 0.25); Sfx.chargeHit(); done() }
      }
      break
    }
    case 'tail': {
      if (live && !a.hit) {
        a.hit = true
        const o = pt.hips
        if (dragonHitCone(p.pos, o, a.a, 1.35, 520 * DS)) hurt(66, o, 560)
        spawnFx(g, 'shock', o, '#e8b070', 480 * DS, 0.4); g.screenShake = Math.max(g.screenShake, 0.7); Sfx.gust()
      }
      if (a.t >= a.tele + 0.35) done()
      break
    }
    case 'breath': {
      dr.jaw = live ? 1.3 : clamp(a.t / a.tele, 0, 1)
      if (!live) { dr.heading = turnTo(dr.heading, a.a, dt * 2.4) }   // the head swings round to where the fire will start
      else {
        // the jet leaves the MOUTH along the head's own heading, and the head sweeps — so the flame is exactly where it is aimed
        a.a += a.sweep * (dr.act === 4 ? 1.9 : 1.5) / a.dur * dt
        dr.heading = turnTo(dr.heading, a.a, dt * 4)
        const o = dragonPts(g).mouth, rng = D_BR, ang = dr.heading
        if (dragonHitCone(p.pos, o, ang, 0.17, rng) && !stoneBlocks(g, o, p.pos)) hurt(40, o, 0)   // a tower is cover
        for (let k = 0; k < 4; k++) { const fd = rnd(60, rng), fa = ang + rnd(-0.16, 0.16); spawnParticles(g, v(o.x + Math.cos(fa) * fd, o.y + Math.sin(fa) * fd), 1, ['#ff6600', '#ffaa00', '#ff3000', '#ffd24a'][rndI(0, 3)], 70, 0.5) }
        a.n += dt
        if (a.n > 0.22) { a.n = 0; const fd = rnd(160, rng - 40); spawnZone(g, v(o.x + Math.cos(ang) * fd, o.y + Math.sin(ang) * fd), 'fire', 64, 22, 4.5) }
        if (Math.random() < 0.15) Sfx.fireCast()
        if (u >= 1) done()
      }
      break
    }
    case 'roar': {
      dr.jaw = live ? 1.4 : a.t / a.tele
      if (live && !a.hit) {
        a.hit = true
        const o = dragonPts(g).headG
        if (dist(p.pos, o) < 980 && p.iframeTimer <= 0 && !g.god && g.manaShieldTimer <= 0) {
          dealDmgToPlayer(g, dd(24), wpn, gear)
          if (!gear.includes('wyrm_scale') && !gear.includes('warden_aegis')) p.slowTimer = Math.max(p.slowTimer, 2.6)
        }
        spawnFx(g, 'shock', o, '#ffe0a0', 980, 0.8); spawnFx(g, 'shock', o, '#ff8a3a', 620, 0.6)
        g.screenShake = Math.max(g.screenShake, 1.4); Sfx.dragonRoar()
      }
      if (a.t >= a.tele + 0.7) done()
      break
    }
    case 'stomp': {
      if (live && !a.hit) {
        a.hit = true
        if (dist(p.pos, dr.gp) < 360 * DS) hurt(68, dr.gp, 520)
        spawnFx(g, 'shock', { ...dr.gp }, '#ffb347', 360 * DS, 0.5); spawnParticles(g, dr.gp, 30, '#8a6a50', 360, 0.8)
        g.screenShake = Math.max(g.screenShake, 1.0); Sfx.slam(); Sfx.stomp()
      }
      if (a.t >= a.tele + 0.3) done()
      break
    }
    case 'dive': {
      if (!live) {
        const k = clamp(a.t / a.tele, 0, 1)
        if (dr.path) dragonPathStep(dr, dt)
        // up to the top of the sky, then down — one smooth arc, no jumps
        dr.alt = k < 0.5 ? a.n + (1.1 - a.n) * ssm(k / 0.5) : 1.1 * (1 - ssm((k - 0.5) / 0.5))
        dr.altT = dr.alt
      } else {
        dr.path = null; dr.gp = { ...a.to }; dr.alt = 0; dr.altT = 0
        dragonShock(g, a.to, 250 * DS, dd(105), 640, wpn, gear)
        for (let i = 0; i < 10; i++) { const an = i / 10 * Math.PI * 2; spawnZone(g, v(a.to.x + Math.cos(an) * 300 * DS, a.to.y + Math.sin(an) * 300 * DS), 'fire', 66, 22, 5) }
        dr.mode = 'stuck'; dr.modeT = 4.6
        g.phaseBanner = { text: 'IT IS PINNED', sub: 'Its claws are stuck in the stone — SWORD!', timer: 2.0 }
        dr.atk = null; dr.atkCd = 5.6
      }
      break
    }
    default: done()
  }
}
function turnTo(a: number, to: number, step: number) {
  let d = to - a
  while (d > Math.PI) d -= Math.PI * 2; while (d < -Math.PI) d += Math.PI * 2
  return a + clamp(d, -step, step)
}

/* ── every tick of the dragon fight ── */
function dragonWorld(g: GS, dt: number, wpn: WeaponDef, gear: GearId[]) {
  const dr = g.dragon; if (!dr || g.phase !== 'playing') return
  const p = g.player, b = g.boss
  b.stunTimer = 0; b.slowTimer = 0          // far too big to stun or slow
  pushOutOfStones(g, p.pos, 14)             // the towers are solid
  for (const m of g.minions) if (m.drake) pushOutOfStones(g, m.pos, 16)
  dr.actT += dt; dr.memory = Math.max(0, dr.memory - dt * 0.16)
  dr.neck = Math.sin(g.gtime * 0.7) * 0.4; dr.punish = Math.max(0, dr.punish - dt); dr.hitT = Math.max(0, dr.hitT - dt)
  dr.hintT = Math.max(0, dr.hintT - dt); dr.shatter = Math.max(0, dr.shatter - dt)
  dr.jaw = Math.max(0, dr.jaw - dt * 1.2)
  const beat0 = Math.floor(dr.flap / (Math.PI * 2))
  dr.flap += dt * (dr.alt > 0.05 ? 3.0 : 0.6)
  // every downbeat of those wings is felt across the courtyard
  if (dr.alt > 0.2 && !dr.set && Math.floor(dr.flap / (Math.PI * 2)) !== beat0) {
    g.screenShake = Math.max(g.screenShake, 0.22 + 0.25 * (1 - dr.alt)); Sfx.wingFlap()
    for (let i = 0; i < 10; i++) { const an = rnd(0, Math.PI * 2), rr = rnd(300, 900); spawnParticles(g, v(dr.gp.x + Math.cos(an) * rr, dr.gp.y + Math.sin(an) * rr), 1, '#8a7a60', 260, 0.7) }
  }
  // the legend's name, once the old tale has been set: a roar that shakes the court
  if (dr.act === 1 && dr.actT >= 5.6 && dr.actT - dt < 5.6) { g.screenShake = Math.max(g.screenShake, 1.8); Sfx.dragonRoar(); dr.jaw = 1.6 }
  // bombs from the sky
  dr.bombs = dr.bombs.filter(bo => {
    bo.t -= dt
    if (bo.t > 0) return true
    spawnParticles(g, bo.pos, 26, '#ff6a1a', 320, 0.8); spawnParticles(g, bo.pos, 10, '#ffd24a', 220, 0.5)
    spawnFx(g, 'shock', { ...bo.pos }, '#ff6a1a', bo.r * 1.4, 0.5); spawnFx(g, 'nova', { ...bo.pos }, '#ffd24a', bo.r * 0.8, 0.3)
    spawnZone(g, bo.pos, 'fire', 64, 15, 3.6)
    g.screenShake = Math.max(g.screenShake, 0.55); Sfx.meteorImpact()
    if (dist(p.pos, bo.pos) < bo.r + 10 && p.iframeTimer <= 0) dealDmgToPlayer(g, bo.dmg, wpn, gear, norm(v(p.pos.x - bo.pos.x, p.pos.y - bo.pos.y)))
    return false
  })
  if (dr.set) { dragonSetTick(g, dt, wpn, gear); dragonBody(g, dt); dragonFocus(g); return }
  if (dr.act < 4 && b.hp <= D_FLOOR[dr.act] + 0.5) { startDragonSet(g); dragonFocus(g); return }

  // ── movement ──
  if (dr.mode === 'fly') {
    if (!dr.atk || (dr.atk.type !== 'strafe' && dr.atk.type !== 'dive')) {
      // it flies like a flyer: a heading, a speed, and wide banked turns — it chases a point ahead on its orbit
      dr.orbitT -= dt; if (dr.orbitT <= 0) { dr.orbitDir *= -1; dr.orbitT = rnd(12, 19) }
      let tgt: V2, sp: number, turn: number
      if (dr.act === 1) {
        const C = v(D_C.x + (p.pos.x - D_C.x) * 0.4, D_C.y + 260 + (p.pos.y - D_C.y - 260) * 0.3), rx = 1000, ry = 560
        const th = Math.atan2((dr.gp.y - C.y) / ry, (dr.gp.x - C.x) / rx) + dr.orbitDir * 0.7
        tgt = v(C.x + Math.cos(th) * rx, C.y + Math.sin(th) * ry); sp = 430; turn = 1.0
      } else {
        const A = v(clamp(p.pos.x, 300, D_W - 300), clamp(p.pos.y + 100, 400, D_HT - 200)), R = 820
        const th = Math.atan2(dr.gp.y - A.y, dr.gp.x - A.x) + dr.orbitDir * 0.6
        tgt = v(A.x + Math.cos(th) * R, A.y + Math.sin(th) * R * 0.75); sp = 400; turn = 1.15
      }
      dragonCruise(dr, dt, tgt, sp, turn)
    }
    if (!dr.atk || (dr.atk.type !== 'dive')) dr.alt += ((dr.atk ? dr.altT : dr.act === 1 ? 1 : 0.6) - dr.alt) * Math.min(1, dt * 1.6)
  } else if (dr.mode === 'walk') {
    const want = Math.atan2(p.pos.y - dr.gp.y, p.pos.x - dr.gp.x)
    const busy = !!dr.atk && dr.atk.t < dr.atk.tele + 0.2 && dr.atk.type !== 'breath'
    if (dr.atk?.type !== 'breath' && (!busy || dr.atk?.type === 'volley')) dr.heading = turnTo(dr.heading, want, dt * (dr.act === 4 ? 1.35 : 1.05))
    const pt = dragonPts(g), dHead = dist(p.pos, pt.headG)
    let df = want - dr.heading; while (df > Math.PI) df -= Math.PI * 2; while (df < -Math.PI) df += Math.PI * 2
    if (!dr.atk && dHead > 260 * DS && Math.abs(df) < 0.7) {
      const sp = dr.act === 4 ? 150 : 115
      dr.gp.x += Math.cos(dr.heading) * sp * dt; dr.gp.y += Math.sin(dr.heading) * sp * dt
      dr.walk += dt * 3.2; dr.stepT -= dt
      if (dr.stepT <= 0) {
        dr.stepT = 0.55
        g.screenShake = Math.max(g.screenShake, 0.32)
        const ft = Math.sin(dr.walk) > 0 ? pt.legFL : pt.legFR
        spawnParticles(g, ft, 8, '#6a5a48', 140, 0.6); Sfx.stomp()
      }
    }
    if (dr.act === 4) dr.alt += ((dr.stance === 'ranged' ? 0.5 : 0) - dr.alt) * Math.min(1, dt * 1.5)
    else dr.alt = Math.max(0, dr.alt - dt)
  } else if (dr.mode === 'down') {
    dr.modeT -= dt; dr.alt = 0
    if (dr.ward <= 0) dr.open = Math.max(0, dr.open - dt)
    if (Math.random() < dt * 6) spawnParticles(g, dragonPts(g).headG, 1, '#c58bff', 60, 1.0)
    if (dr.modeT <= 0) { dr.mode = 'walk'; dr.ward = 0; dr.open = 0; dr.atkCd = 0.6; g.screenShake = Math.max(g.screenShake, 0.8); Sfx.dragonRoar(); dr.jaw = 1.4 }
  } else if (dr.mode === 'stuck') {
    dr.modeT -= dt; dr.alt = 0
    if (Math.random() < dt * 8) spawnParticles(g, dr.gp, 1, '#8a6a50', 90, 0.6)
    if (dr.modeT <= 0) { dr.mode = 'fly'; dr.spd = 160; dr.atkCd = 1.6; Sfx.wingFlap(); g.screenShake = Math.max(g.screenShake, 0.6) }
  }
  dr.dip += ((dr.mode === 'down' ? 1 : 0) - dr.dip) * Math.min(1, dt * 3)
  // act III: the heart window and the ward that grows back
  if (dr.act === 3 && dr.mode === 'fly' && dr.ward <= 0) {
    dr.open = Math.max(0, dr.open - dt)
    if (dr.open <= 0) { dr.ward = dr.wardMax = 1350; spawnFx(g, 'nova', dragonPts(g).chest, '#c58bff', 160, 0.5); Sfx.shieldUp() }
  }
  // act IV: stances, the floor falling away
  if (dr.act === 4) {
    dr.stanceT -= dt
    if (dr.ward <= 0 && dr.stance === 'magic') dr.open = Math.max(0, dr.open - dt)
    if (dr.stanceT <= 0) {
      dr.stanceI = (dr.stanceI + 1) % 3; dr.stance = D_STANCES[dr.stanceI]; dr.stanceT = 11; dr.open = 0
      dr.ward = dr.stance === 'magic' ? (dr.wardMax = 950) : 0
      g.phaseBanner = { text: dr.stance === 'melee' ? 'CLAW STANCE' : dr.stance === 'magic' ? 'RUNE WARD' : 'WING STANCE', sub: dr.stance === 'melee' ? 'It plants its claws — SWORD!' : dr.stance === 'magic' ? 'Runes wrap it — STAFF!' : 'It lifts on its broken wings — BOW!', timer: 1.8 }
      spawnFx(g, 'nova', { ...b.pos }, DK_COL[dr.stance], 220, 0.5); Sfx.phaseShift()
    }
    dr.floorT -= dt
    if (dr.floorT <= 3 && dr.floorTo === dr.floorR && dr.floorR > 640) dr.floorTo = Math.max(640, dr.floorR - 190)
    if (dr.floorT <= 0) {
      dr.floorR = dr.floorTo; dr.floorT = 20
      g.boulders = g.boulders.filter(bo => dist(bo.pos, D_C) + bo.r < dr.floorR)
      g.zones = g.zones.filter(z => dist(z.pos, D_C) < dr.floorR)
      g.screenShake = Math.max(g.screenShake, 1.4); Sfx.explosion(); Sfx.slam()
      for (let i = 0; i < 24; i++) { const an = i / 24 * Math.PI * 2; spawnParticles(g, v(D_C.x + Math.cos(an) * dr.floorR, D_C.y + Math.sin(an) * dr.floorR), 4, '#6a5a48', 200, 1.0) }
      if (dist(p.pos, D_C) > dr.floorR - 30 && p.iframeTimer <= 0) dealDmgToPlayer(g, 24, wpn, gear)
      g.phaseBanner = { text: 'THE FLOOR FALLS', sub: 'Stay near the centre', timer: 1.6 }
    }
    const dp = dist(p.pos, D_C)
    if (dp > dr.floorR - 24) { const n = norm(v(p.pos.x - D_C.x, p.pos.y - D_C.y)); p.pos.x = D_C.x + n.x * (dr.floorR - 24); p.pos.y = D_C.y + n.y * (dr.floorR - 24) }
    const dg = dist(dr.gp, D_C), lim = dr.floorR - 300
    if (dg > lim) { const n = norm(v(dr.gp.x - D_C.x, dr.gp.y - D_C.y)), pull = Math.min(dg - lim, 320 * dt); dr.gp.x -= n.x * pull; dr.gp.y -= n.y * pull }
  }
  // act III: a quarter of the courtyard bursts into flame
  if (dr.act === 3) {
    dr.sectorT -= dt
    if (!dr.sector && dr.sectorT <= 0) { dr.sector = { a: Math.atan2(p.pos.y - D_C.y, p.pos.x - D_C.x), t: 2.4, burn: 6 }; Sfx.warnBig() }
    if (dr.sector) {
      const sc = dr.sector
      if (sc.t > 0) sc.t -= dt
      else {
        sc.burn -= dt
        if (dragonHitCone(p.pos, D_C, sc.a, Math.PI / 4, 2400) && dist(p.pos, D_C) > 140 && !stoneBlocks(g, D_C, p.pos) && p.iframeTimer <= 0 && !g.god && g.manaShieldTimer <= 0 && !gear.includes('dragon_armor')) {
          p.hp = Math.max(0, p.hp - dd(34) * dt); p.hitFlash = Math.max(p.hitFlash, 0.06)
          if (Math.random() < dt * 3) g.damageNums.push({ id: ++g.nextDmgId, pos: { x: p.pos.x + rnd(-14, 14), y: p.pos.y - 18 }, val: 9, life: 0.7, maxLife: 0.7, isPlayer: true, vx: 0 })
          if (p.hp <= 0) killPlayer(g)
        }
        if (Math.random() < dt * 30) { const an = sc.a + rnd(-0.78, 0.78), rr = rnd(160, 1500); spawnParticles(g, v(D_C.x + Math.cos(an) * rr, D_C.y + Math.sin(an) * rr), 1, ['#ff6a1a', '#ffd24a'][rndI(0, 1)], 60, 0.7) }
        if (sc.burn <= 0) { dr.sector = null; dr.sectorT = rnd(11, 15) }
      }
    }
  }
  // whelps join from act III on
  if (dr.act >= 3) {
    dr.whelpT -= dt
    if (dr.whelpT <= 0) {
      dr.whelpT = dr.act === 4 ? 30 : 24
      const alive = g.minions.filter(m => m.drake && m.hp > 0).length
      for (let i = 0; i < Math.min(2, 4 - alive); i++) {
        const pos = dragonPts(g).chest
        g.minions.push({ id: ++g.nextMinionId, pos: v(pos.x + rnd(-60, 60), pos.y + rnd(-40, 40)), vel: v(0, 0), hp: 220, maxHp: 220, hitFlash: 0, atkCd: rnd(0.6, 1.2), legPhase: rnd(0, 6), spawnAnim: 0.45, any: true, drake: true })
      }
      Sfx.summon()
    }
  }
  // in the air or on the ground? say so, loudly, the moment it changes
  {
    const nowAir = dr.alt > (dr.air ? 0.2 : 0.4)
    if (nowAir !== dr.air) {
      dr.air = nowAir
      if (dr.actT > 6 && !(g.phaseBanner && g.phaseBanner.timer > 0)) {
        g.phaseBanner = nowAir ? { text: 'IT TAKES TO THE SKY', sub: 'Airborne — blades cannot reach it. BOW or STAFF!', timer: 1.6 } : { text: 'IT LANDS', sub: 'On the ground — now the SWORD can reach it', timer: 1.6 }
        Sfx.wingFlap()
      }
    }
  }
  // ── attacks ──
  if (dr.atk) dragonAtkTick(g, dt, wpn, gear)
  else if (dr.mode === 'fly' || dr.mode === 'walk') {
    dr.atkCd -= dt
    if (dr.atkCd <= 0) dragonStartAtk(g, dragonPick(g))
  }
  dragonBody(g, dt)
  dragonFocus(g)
}
// the hunter cannot walk through its body; its feet stay inside the courtyard
function dragonBody(g: GS, dt: number) {
  void dt
  const dr = g.dragon!, p = g.player
  if (dr.mode !== 'fly' || dr.act === 4) {
    dr.gp.x = clamp(dr.gp.x, 340, D_W - 340); dr.gp.y = clamp(dr.gp.y, 320, D_HT - 260)
  } else {
    dr.gp.x = clamp(dr.gp.x, -1700, D_W + 1700); dr.gp.y = clamp(dr.gp.y, -1500, D_HT + 1500)   // it may wheel far out past the walls, but not forever
  }
  if (dr.alt < 0.22 && !g.burrow) {
    const pt = dragonPts(g)
    const circles: [V2, number][] = [[pt.at(40, 0, false), 112 * DS], [pt.hips, 98 * DS]]
    if (dr.mode === 'down') circles.push([pt.headG, 56 * DS])
    for (const [c, r] of circles) {
      const d = dist(p.pos, c), m = r + 14
      if (d < m) { const n = d > 0.01 ? norm(v(p.pos.x - c.x, p.pos.y - c.y)) : v(1, 0); p.pos.x = clamp(c.x + n.x * m, 20, WW - 20); p.pos.y = clamp(c.y + n.y * m, 20, WH - 20) }
    }
  }
}

/* ═══ THE DRAGON — drawing ═══ */
interface DragonPose {
  t: number; flap: number; spread: number; torn: [number, number]; walk: number; jaw: number; dip: number; neck: number
  hit: boolean; heart: number; runes: number; runeAt: 'head' | 'chest' | 'body'; shatter: number; dead: number; flying: boolean
}
// a whole dragon in its own frame: +x is forward, units are world px (the body is ~1000 long, the wings ~1150 across)
function drawElderDragon(ctx: CanvasRenderingContext2D, o: DragonPose) {
  const t = o.t, live = 1 - o.dead
  const SD = o.hit ? '#3a1416' : '#1c0a0c', SM = o.hit ? '#6e2420' : '#4a1416', SL = o.hit ? '#a8503a' : '#7a2a1e'
  const BONE = '#cdbb98', BONED = '#5a4630'
  const hot = (a: number) => `rgba(255,${Math.round(120 + 80 * live)},${Math.round(30 * live)},${(a * (0.25 + 0.75 * live)).toFixed(3)})`
  const pulse = 0.5 + 0.5 * Math.sin(t * 3.1)
  // ── tail ──
  const N = 16, tp: V2[] = [], tw: number[] = []
  const sway = o.flying ? 0.6 : 1
  for (let i = 0; i <= N; i++) {
    const x = -165 - i * 31 * (1 + i * 0.012)
    const y = Math.sin(t * 1.7 - i * 0.42) * i * 2.8 * sway * live + Math.sin(o.walk * 0.5) * i * 0.8
    tp.push(v(x, y)); tw.push(52 * Math.pow(1 - i / N, 0.85) + 5)
  }
  ctx.fillStyle = SM; ctx.strokeStyle = SD; ctx.lineWidth = 4
  ctx.beginPath(); ctx.moveTo(tp[0].x, tp[0].y - tw[0])
  for (let i = 1; i <= N; i++) ctx.lineTo(tp[i].x, tp[i].y - tw[i])
  // spade blade at the tip
  const tip = tp[N], prev = tp[N - 1], ta = Math.atan2(tip.y - prev.y, tip.x - prev.x)
  const sx = (d: number, s: number) => tip.x + Math.cos(ta) * d - Math.sin(ta) * s, sy = (d: number, s: number) => tip.y + Math.sin(ta) * d + Math.cos(ta) * s
  ctx.lineTo(sx(10, -34), sy(10, -34)); ctx.lineTo(sx(64, 0), sy(64, 0)); ctx.lineTo(sx(10, 34), sy(10, 34))
  for (let i = N; i >= 0; i--) ctx.lineTo(tp[i].x, tp[i].y + tw[i])
  ctx.closePath(); ctx.fill(); ctx.stroke()
  ctx.strokeStyle = SL; ctx.lineWidth = 3; ctx.beginPath(); ctx.moveTo(tp[0].x, tp[0].y); for (let i = 1; i <= N; i++) ctx.lineTo(tp[i].x, tp[i].y); ctx.stroke()
  ctx.fillStyle = BONE
  for (let i = 1; i < N; i += 2) {
    const a = Math.atan2(tp[i + 1].y - tp[i].y, tp[i + 1].x - tp[i].x), s = 15 * (1 - i / N) + 5
    ctx.beginPath(); ctx.moveTo(tp[i].x - Math.sin(a) * s * 0.45, tp[i].y + Math.cos(a) * s * 0.45); ctx.lineTo(tp[i].x + Math.cos(a) * s * 1.5, tp[i].y + Math.sin(a) * s * 1.5); ctx.lineTo(tp[i].x + Math.sin(a) * s * 0.45, tp[i].y - Math.cos(a) * s * 0.45); ctx.closePath(); ctx.fill()
  }
  // ── legs (fore + hind) ──
  const leg = (bx: number, by: number, fx: number, fy: number, kx: number, ky: number, w: number) => {
    ctx.strokeStyle = SD; ctx.lineCap = 'round'; ctx.lineWidth = w + 6
    ctx.beginPath(); ctx.moveTo(bx, by); ctx.quadraticCurveTo(kx, ky, fx, fy); ctx.stroke()
    ctx.strokeStyle = SM; ctx.lineWidth = w
    ctx.beginPath(); ctx.moveTo(bx, by); ctx.quadraticCurveTo(kx, ky, fx, fy); ctx.stroke()
    ctx.lineCap = 'butt'
    ctx.fillStyle = SM; ctx.beginPath(); ctx.ellipse(fx, fy, w * 0.85, w * 0.7, 0, 0, Math.PI * 2); ctx.fill()
    ctx.fillStyle = BONE
    for (let k = -1; k <= 1; k++) { const cx = fx + w * 0.7, cy = fy + k * w * 0.42; ctx.beginPath(); ctx.moveTo(cx, cy - 5); ctx.lineTo(cx + 22, cy + k * 4); ctx.lineTo(cx, cy + 5); ctx.closePath(); ctx.fill() }
  }
  const splay = 1 + o.dip * 0.25
  for (const s of [-1, 1]) {
    const st = o.flying ? 0 : Math.sin(o.walk + (s > 0 ? Math.PI : 0)) * 30
    if (o.flying) leg(-150, s * 70, -235, s * 120, -190, s * 120, 30)
    else leg(-150, s * 72, -112 - st, s * 172 * splay, -100, s * 150 * splay, 34)
  }
  // ── wings ──
  for (const s of [-1, 1]) {
    const side = s < 0 ? 0 : 1, sp = o.spread, tr = o.torn[side]
    const fy = o.flying ? 0.84 + 0.16 * Math.sin(o.flap) : 1, fxs = o.flying ? Math.cos(o.flap) * 22 : 0
    const P = (ax: number, ay: number, bx: number, by: number, f = 1) => v(bx + (ax - bx) * sp + fxs * f, s * (by + (ay - by) * sp) * (f ? fy : 1))
    const sh = v(20, s * 55), el = P(-10, 240, -50, 108, 0.4), wr = P(50, 430, -20, 140, 0.7)
    const F = [P(-70, 585, -210, 160), P(-235, 525, -262, 140), P(-355, 405, -300, 116), P(-385, 255, -300, 90)]
    const root = v(-215, s * 62)
    const mid = (a: V2, b2: V2) => v((a.x + b2.x) / 2 + (wr.x - (a.x + b2.x) / 2) * 0.28, (a.y + b2.y) / 2 + (wr.y - (a.y + b2.y) / 2) * 0.28)
    // membrane
    const mg = ctx.createRadialGradient(wr.x, wr.y, 20, wr.x, wr.y, 520)
    mg.addColorStop(0, o.hit ? '#7e2a26' : '#6a1c1e'); mg.addColorStop(0.6, o.hit ? '#521a1a' : '#3e1014'); mg.addColorStop(1, o.hit ? '#32100f' : '#22080c')
    ctx.fillStyle = mg
    ctx.beginPath(); ctx.moveTo(sh.x, sh.y); ctx.lineTo(el.x, el.y); ctx.lineTo(wr.x, wr.y); ctx.lineTo(F[0].x, F[0].y)
    for (let k = 1; k < 4; k++) { const m = mid(F[k - 1], F[k]); ctx.quadraticCurveTo(m.x, m.y, F[k].x, F[k].y) }
    { const m = mid(F[3], root); ctx.quadraticCurveTo(m.x, m.y, root.x, root.y) }
    ctx.closePath(); ctx.fill()
    ctx.strokeStyle = 'rgba(0,0,0,0.55)'; ctx.lineWidth = 3; ctx.stroke()
    // burnt-through holes and a tattered edge where it has been shot
    if (tr > 0.04) {
      const holes = Math.min(6, Math.ceil(tr * 6))
      for (let k = 0; k < holes; k++) {
        const fk = F[k % 4], u = 0.42 + ((k * 0.37) % 0.4)
        const hc = v(wr.x + (fk.x - wr.x) * u + Math.sin(k * 5.1) * 30, wr.y + (fk.y - wr.y) * u + Math.cos(k * 3.3) * 22 * s)
        const hr = (14 + tr * 30 * (0.7 + ((k * 0.53) % 0.6))) * (0.35 + 0.65 * sp)
        ctx.fillStyle = 'rgba(8,4,4,0.88)'; ctx.beginPath()
        for (let j = 0; j < 11; j++) { const a = j / 11 * Math.PI * 2, rr = hr * (0.55 + 0.3 * Math.sin(j * 2.7 + k) + 0.15 * Math.sin(j * 5.3)); if (j === 0) ctx.moveTo(hc.x + Math.cos(a) * rr, hc.y + Math.sin(a) * rr * 0.75); else ctx.lineTo(hc.x + Math.cos(a) * rr, hc.y + Math.sin(a) * rr * 0.75) }
        ctx.closePath(); ctx.fill(); ctx.strokeStyle = hot(0.22 + 0.14 * pulse); ctx.lineWidth = 1.5; ctx.stroke()
      }
      if (tr > 0.5 && sp > 0.5) {
        ctx.fillStyle = 'rgba(8,4,4,0.85)'
        for (let k = 1; k < 4; k++) for (let j = 1; j <= 3; j++) {
          const q = j / 4, m = v(F[k - 1].x + (F[k].x - F[k - 1].x) * q, F[k - 1].y + (F[k].y - F[k - 1].y) * q)
          ctx.beginPath(); ctx.moveTo(m.x - 14, m.y); ctx.lineTo(m.x + (wr.x - m.x) * 0.14 * tr, m.y + (wr.y - m.y) * 0.14 * tr); ctx.lineTo(m.x + 14, m.y); ctx.closePath(); ctx.fill()
        }
      }
    }
    // finger bones
    for (let k = 0; k < 4; k++) {
      ctx.strokeStyle = SD; ctx.lineWidth = 11 - k; ctx.beginPath(); ctx.moveTo(wr.x, wr.y); ctx.lineTo(F[k].x, F[k].y); ctx.stroke()
      ctx.strokeStyle = SL; ctx.lineWidth = 4 - k * 0.6; ctx.beginPath(); ctx.moveTo(wr.x, wr.y); ctx.lineTo(F[k].x, F[k].y); ctx.stroke()
    }
    // the arm
    ctx.lineCap = 'round'; ctx.strokeStyle = SD; ctx.lineWidth = 30
    ctx.beginPath(); ctx.moveTo(sh.x, sh.y); ctx.lineTo(el.x, el.y); ctx.lineTo(wr.x, wr.y); ctx.stroke()
    ctx.strokeStyle = SM; ctx.lineWidth = 22; ctx.stroke()
    ctx.strokeStyle = SL; ctx.lineWidth = 6; ctx.beginPath(); ctx.moveTo(sh.x, sh.y); ctx.lineTo(el.x, el.y); ctx.lineTo(wr.x, wr.y); ctx.stroke()
    ctx.lineCap = 'butt'
    // the wing-claw at the wrist
    ctx.fillStyle = BONE; ctx.beginPath(); ctx.moveTo(wr.x - 8, wr.y); ctx.quadraticCurveTo(wr.x + 30, wr.y + s * 6, wr.x + 40, wr.y - s * 18); ctx.lineTo(wr.x + 6, wr.y - s * 4); ctx.closePath(); ctx.fill()
  }
  // ── fore legs ──
  for (const s of [-1, 1]) {
    const st = o.flying ? 0 : Math.sin(o.walk + (s > 0 ? 0 : Math.PI)) * 30
    if (o.flying) leg(95, s * 68, 40, s * 128, 70, s * 118, 28)
    else leg(95, s * 70, 150 + st + o.dip * 40, s * 160 * splay, 140, s * 130 * splay, 32)
  }
  // ── torso ──
  const bg = ctx.createRadialGradient(-10, 0, 10, -30, 0, 210)
  bg.addColorStop(0, o.hit ? '#8a3024' : '#6a2018'); bg.addColorStop(0.55, SM); bg.addColorStop(1, SD)
  ctx.fillStyle = bg; ctx.beginPath(); ctx.ellipse(-30, 0, 195, 104, 0, 0, Math.PI * 2); ctx.fill()
  ctx.strokeStyle = SD; ctx.lineWidth = 5; ctx.stroke()
  // scale rows
  ctx.strokeStyle = 'rgba(10,2,4,0.55)'; ctx.lineWidth = 2
  for (let x = -200; x <= 130; x += 27) for (let y = -72; y <= 72; y += 24) {
    const e = (x + 30) / 195, f = y / 104; if (e * e + f * f > 0.86) continue
    ctx.beginPath(); ctx.arc(x + (y % 48 === 0 ? 0 : 13), y, 12, Math.PI * 0.62, Math.PI * 1.38); ctx.stroke()
  }
  // molten cracks along the flanks
  ctx.save(); ctx.globalCompositeOperation = 'lighter'
  ctx.strokeStyle = hot(0.55 + 0.35 * pulse); ctx.lineWidth = 4
  const cracks = [[-150, -46, -100, -64, -60, -50, -10, -70], [-120, 50, -70, 66, -20, 52, 40, 72], [20, -40, 60, -58, 100, -44], [-40, 20, 0, 34, 50, 24]]
  for (const c of cracks) { ctx.beginPath(); ctx.moveTo(c[0], c[1]); for (let i = 2; i < c.length; i += 2) ctx.lineTo(c[i], c[i + 1]); ctx.stroke() }
  ctx.lineWidth = 1.5; ctx.strokeStyle = `rgba(255,240,180,${(0.4 + 0.3 * pulse) * live})`
  for (const c of cracks) { ctx.beginPath(); ctx.moveTo(c[0], c[1]); for (let i = 2; i < c.length; i += 2) ctx.lineTo(c[i], c[i + 1]); ctx.stroke() }
  ctx.restore()
  // the heart (act III): sealed it smoulders, opened it blazes
  if (o.heart > 0) {
    ctx.save(); ctx.globalCompositeOperation = 'lighter'
    const hr = 40 + o.heart * 70 + pulse * 10 * o.heart
    const hg = ctx.createRadialGradient(60, 0, 0, 60, 0, hr)
    hg.addColorStop(0, `rgba(255,250,220,${0.5 * o.heart + 0.2})`); hg.addColorStop(0.35, `rgba(255,170,60,${0.55 * o.heart + 0.15})`); hg.addColorStop(1, 'rgba(255,60,0,0)')
    ctx.fillStyle = hg; ctx.beginPath(); ctx.arc(60, 0, hr, 0, Math.PI * 2); ctx.fill()
    if (o.heart > 0.6) { ctx.strokeStyle = `rgba(255,230,160,${0.5 + 0.4 * pulse})`; ctx.lineWidth = 3; for (let k = 0; k < 6; k++) { const a = k / 6 * Math.PI * 2 + t * 0.6; ctx.beginPath(); ctx.moveTo(60 + Math.cos(a) * 24, Math.sin(a) * 24); ctx.lineTo(60 + Math.cos(a) * (50 + pulse * 12), Math.sin(a) * (50 + pulse * 12)); ctx.stroke() } }
    ctx.restore()
  }
  // dorsal ridge
  ctx.fillStyle = BONE; ctx.strokeStyle = BONED; ctx.lineWidth = 2
  for (let x = -200; x <= 150; x += 30) {
    const s2 = 20 + 10 * Math.sin((x + 200) / 350 * Math.PI)
    ctx.beginPath(); ctx.moveTo(x + 6, -9); ctx.lineTo(x - s2, 0); ctx.lineTo(x + 6, 9); ctx.closePath(); ctx.fill(); ctx.stroke()
  }
  // ── neck + head ──
  const hx = 330 - o.dip * 20, hy = o.neck * 40
  const nc = v(230, hy * 0.35)
  ctx.lineCap = 'round'
  ctx.strokeStyle = SD; ctx.lineWidth = 74; ctx.beginPath(); ctx.moveTo(110, 0); ctx.quadraticCurveTo(nc.x, nc.y, hx - 40, hy); ctx.stroke()
  ctx.strokeStyle = SM; ctx.lineWidth = 62; ctx.stroke()
  ctx.strokeStyle = SL; ctx.lineWidth = 8; ctx.stroke()
  ctx.lineCap = 'butt'
  ctx.fillStyle = BONE
  for (let i = 1; i <= 5; i++) {
    const u = i / 6, x = (1 - u) * (1 - u) * 110 + 2 * (1 - u) * u * nc.x + u * u * (hx - 40), y = 2 * (1 - u) * u * nc.y + u * u * hy
    ctx.beginPath(); ctx.moveTo(x + 6, y - 7); ctx.lineTo(x - 22, y); ctx.lineTo(x + 6, y + 7); ctx.closePath(); ctx.fill()
  }
  const ha = Math.atan2(hy - nc.y, hx - 40 - nc.x) * 0.6
  ctx.save(); ctx.translate(hx, hy); ctx.rotate(ha)
  // horns
  for (const s of [-1, 1]) {
    const hg2 = ctx.createLinearGradient(-20, s * 24, -170, s * 60)
    hg2.addColorStop(0, BONE); hg2.addColorStop(1, '#3a2a20')
    ctx.fillStyle = hg2
    ctx.beginPath(); ctx.moveTo(-10, s * 16); ctx.quadraticCurveTo(-90, s * 86, -175, s * 52); ctx.quadraticCurveTo(-100, s * 56, -38, s * 34); ctx.closePath(); ctx.fill()
    ctx.beginPath(); ctx.moveTo(24, s * 30); ctx.quadraticCurveTo(-10, s * 62, -62, s * 58); ctx.quadraticCurveTo(-20, s * 46, 6, s * 34); ctx.closePath(); ctx.fill()
  }
  // jaw (open: the furnace glows)
  if (o.jaw > 0.05) {
    const j = Math.min(1.4, o.jaw)
    ctx.fillStyle = SD; ctx.beginPath(); ctx.moveTo(-20, -26 - j * 6); ctx.lineTo(120 + j * 8, -16 - j * 12); ctx.lineTo(120 + j * 8, 16 + j * 12); ctx.lineTo(-20, 26 + j * 6); ctx.closePath(); ctx.fill()
    ctx.save(); ctx.globalCompositeOperation = 'lighter'
    const fg = ctx.createRadialGradient(118, 0, 0, 118, 0, 40 + j * 60)
    fg.addColorStop(0, `rgba(255,245,200,${0.85 * live})`); fg.addColorStop(0.4, `rgba(255,150,40,${0.6 * live})`); fg.addColorStop(1, 'rgba(255,60,0,0)')
    ctx.fillStyle = fg; ctx.beginPath(); ctx.arc(118, 0, 40 + j * 60, 0, Math.PI * 2); ctx.fill(); ctx.restore()
    ctx.fillStyle = '#f2ead8'
    for (let x = 58; x <= 112; x += 11) for (const s of [-1, 1]) { ctx.beginPath(); ctx.moveTo(x, s * (19 + j * 5)); ctx.lineTo(x + 5, s * (9 + j * 3)); ctx.lineTo(x + 10, s * (19 + j * 5)); ctx.closePath(); ctx.fill() }
  }
  // skull
  const sg = ctx.createLinearGradient(-50, 0, 115, 0)
  sg.addColorStop(0, SM); sg.addColorStop(1, o.hit ? '#7a2a22' : '#5a1a18')
  ctx.fillStyle = sg
  ctx.beginPath(); ctx.moveTo(-56, 0); ctx.lineTo(-40, -36); ctx.lineTo(12, -40); ctx.lineTo(62, -27); ctx.lineTo(102, -13); ctx.lineTo(116, 0); ctx.lineTo(102, 13); ctx.lineTo(62, 27); ctx.lineTo(12, 40); ctx.lineTo(-40, 36); ctx.closePath(); ctx.fill()
  ctx.strokeStyle = SD; ctx.lineWidth = 4; ctx.stroke()
  ctx.strokeStyle = 'rgba(0,0,0,0.45)'; ctx.lineWidth = 3
  ctx.beginPath(); ctx.moveTo(10, -30); ctx.lineTo(60, -18); ctx.moveTo(10, 30); ctx.lineTo(60, 18); ctx.moveTo(-30, 0); ctx.lineTo(90, 0); ctx.stroke()
  ctx.fillStyle = BONE
  for (let x = -40; x <= 30; x += 22) { ctx.beginPath(); ctx.moveTo(x + 8, -6); ctx.lineTo(x - 16, 0); ctx.lineTo(x + 8, 6); ctx.closePath(); ctx.fill() }
  ctx.fillStyle = '#0a0404'; ctx.beginPath(); ctx.ellipse(104, -7, 4, 2.5, 0.3, 0, Math.PI * 2); ctx.ellipse(104, 7, 4, 2.5, -0.3, 0, Math.PI * 2); ctx.fill()
  // eyes
  for (const s of [-1, 1]) {
    ctx.save(); ctx.translate(42, s * 25); ctx.rotate(s * 0.32)
    ctx.shadowColor = '#ffaa00'; ctx.shadowBlur = 18 * live
    ctx.fillStyle = live > 0.3 ? `rgba(255,224,102,${live})` : '#3a2a20'; ctx.beginPath(); ctx.ellipse(0, 0, 12, 5, 0, 0, Math.PI * 2); ctx.fill()
    ctx.shadowBlur = 0; ctx.fillStyle = '#1a0800'; ctx.beginPath(); ctx.ellipse(1, 0, 2, 4.4, 0, 0, Math.PI * 2); ctx.fill()
    ctx.restore()
  }
  ctx.restore()
  // ── the rune ward ──
  if (o.runes > 0 || o.shatter > 0) {
    const c = o.runeAt === 'head' ? v(hx, hy) : o.runeAt === 'chest' ? v(60, 0) : v(-30, 0), R = o.runeAt === 'head' ? 120 : o.runeAt === 'chest' ? 150 : 250
    ctx.save(); ctx.globalCompositeOperation = 'lighter'
    if (o.runes > 0) {
      ctx.strokeStyle = `rgba(197,139,255,${0.18 + 0.1 * pulse})`; ctx.lineWidth = 3; ctx.setLineDash([18, 12])
      ctx.beginPath(); ctx.arc(c.x, c.y, R, t * 0.4, t * 0.4 + Math.PI * 2); ctx.stroke(); ctx.setLineDash([])
      const dg = ctx.createRadialGradient(c.x, c.y, R * 0.3, c.x, c.y, R)
      dg.addColorStop(0, 'rgba(160,100,255,0)'); dg.addColorStop(1, `rgba(160,100,255,${0.12 + 0.06 * pulse})`)
      ctx.fillStyle = dg; ctx.beginPath(); ctx.arc(c.x, c.y, R, 0, Math.PI * 2); ctx.fill()
    }
    for (let k = 0; k < o.runes; k++) {
      const a = t * 0.8 + k * Math.PI * 2 / 3, rx = c.x + Math.cos(a) * R, ry = c.y + Math.sin(a) * R
      ctx.save(); ctx.translate(rx, ry); ctx.rotate(-t * 1.4 + k)
      ctx.shadowColor = '#c58bff'; ctx.shadowBlur = 16
      ctx.strokeStyle = `rgba(220,190,255,${0.8 + 0.2 * pulse})`; ctx.lineWidth = 3
      ctx.beginPath(); ctx.arc(0, 0, 28, 0, Math.PI * 2); ctx.stroke()
      ctx.beginPath(); for (let j = 0; j < 3; j++) { const b2 = j / 3 * Math.PI * 2 - Math.PI / 2; if (j === 0) ctx.moveTo(Math.cos(b2) * 20, Math.sin(b2) * 20); else ctx.lineTo(Math.cos(b2) * 20, Math.sin(b2) * 20) } ctx.closePath(); ctx.stroke()
      ctx.beginPath(); ctx.moveTo(-12, 0); ctx.lineTo(12, 0); ctx.moveTo(0, -12); ctx.lineTo(0, 12); ctx.stroke()
      ctx.fillStyle = 'rgba(200,160,255,0.5)'; ctx.beginPath(); ctx.arc(0, 0, 6, 0, Math.PI * 2); ctx.fill()
      ctx.restore()
      // a thread of power from the rune to the ward's heart
      ctx.strokeStyle = 'rgba(197,139,255,0.35)'; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(rx, ry); ctx.lineTo(c.x, c.y); ctx.stroke()
    }
    if (o.shatter > 0) { ctx.strokeStyle = `rgba(255,255,255,${o.shatter})`; ctx.lineWidth = 6; ctx.beginPath(); ctx.arc(c.x, c.y, R * (1.4 - o.shatter * 0.5), 0, Math.PI * 2); ctx.stroke() }
    ctx.restore()
  }
}
function dragonPose(g: GS, t: number): DragonPose {
  const dr = g.dragon!, b = g.boss
  const flying = dr.alt > 0.12 || (dr.set?.kind === 'crash' && dr.set.t < 2.1)
  const act1 = dr.act === 1 && !(dr.set && dr.set.kind === 'crash' && dr.set.t > 2.1)
  const torn: [number, number] = act1 ? [dr.wing[0] / 4500, dr.wing[1] / 4500] : [0.85, 0.85]
  const spread = act1 || dr.act === 3 || (dr.set && dr.set.kind !== 'land') ? (flying ? 1 : 0.35) : dr.act === 4 && dr.stance === 'ranged' ? 0.6 : 0.24
  const dying = g.phase === 'dying' ? clamp(1 - g.bossDeathAnim / 5.5, 0, 1) : 0
  return {
    t, flap: dr.flap, spread, torn, walk: dr.walk, jaw: dying > 0 ? 0.5 * (1 - dying) : dr.jaw, dip: Math.max(dr.dip, dying), neck: dr.neck,
    hit: b.hitFlash > 0 && Math.sin(b.hitFlash * 80) > 0, heart: dr.act === 3 ? (dr.open > 0 ? 1 : 0.3) : 0,
    runes: dr.ward > 0 ? Math.ceil(dr.ward / dr.wardMax * 3) : 0, runeAt: dr.act === 2 ? 'head' : dr.act === 3 ? 'chest' : 'body',
    shatter: dr.shatter, dead: dying, flying,
  }
}
function renderDragon(ctx: CanvasRenderingContext2D, g: GS, t: number) {
  const dr = g.dragon; if (!dr) return
  const pt = dragonPts(g), pose = dragonPose(g, t)
  // the shadow on the ground — in the air it is all you can see of where it will land
  ctx.save(); ctx.translate(dr.gp.x, dr.gp.y); ctx.rotate(dr.heading); ctx.scale(DS * (1 + dr.alt * 0.12), DS * (1 + dr.alt * 0.12))
  ctx.fillStyle = `rgba(0,0,0,${(0.42 - dr.alt * 0.18).toFixed(3)})`
  ctx.beginPath(); ctx.ellipse(-40, 0, 300, 110, 0, 0, Math.PI * 2); ctx.fill()
  ctx.beginPath(); ctx.ellipse(-470, 0, 260, 40, 0, 0, Math.PI * 2); ctx.fill()
  ctx.beginPath(); ctx.ellipse(300, 0, 110, 50, 0, 0, Math.PI * 2); ctx.fill()
  if (pose.spread > 0.4) for (const s of [-1, 1]) { ctx.beginPath(); ctx.ellipse(-120, s * 300 * pose.spread, 210, 230 * pose.spread, s * 0.25, 0, Math.PI * 2); ctx.fill() }
  ctx.restore()
  ctx.save(); ctx.translate(dr.gp.x, dr.gp.y - pt.lift); ctx.rotate(dr.heading); ctx.scale(pt.S, pt.S)
  drawElderDragon(ctx, pose)
  ctx.restore()
  renderDragonFlame(ctx, g, t)
}

// a jet of dragonfire: it leaves the lips and billows wider as it travels, a white-hot core inside a roaring orange body
function drawDragonFlame(ctx: CanvasRenderingContext2D, o: V2, ang: number, reach: number, half: number, t: number, power: number) {
  if (power <= 0.01) return
  ctx.save(); ctx.translate(o.x, o.y); ctx.rotate(ang); ctx.globalCompositeOperation = 'lighter'
  const tn = Math.tan(half)
  const hz = ctx.createLinearGradient(0, 0, reach, 0)
  hz.addColorStop(0, `rgba(255,200,90,${(0.30 * power).toFixed(3)})`); hz.addColorStop(0.5, `rgba(255,90,20,${(0.15 * power).toFixed(3)})`); hz.addColorStop(1, 'rgba(255,40,0,0)')
  ctx.fillStyle = hz; ctx.beginPath(); ctx.moveTo(0, -10); ctx.lineTo(reach, -reach * tn * 1.2); ctx.lineTo(reach, reach * tn * 1.2); ctx.lineTo(0, 10); ctx.closePath(); ctx.fill()
  const N = 46
  for (let i = 0; i < N; i++) {
    const f = ((i / N) + t * 1.7) % 1
    const d = 18 + f * reach, w = Math.sin(i * 7.31 + t * 6) * d * tn * 0.55
    const r = (20 + f * 112) * (0.8 + 0.4 * Math.sin(i * 3.7 + t * 11)) * (0.5 + 0.5 * power)
    const al = (f < 0.08 ? f / 0.08 : 1 - f) * power
    const col = f < 0.18 ? '255,248,205' : f < 0.5 ? '255,176,60' : f < 0.8 ? '255,92,24' : '120,30,10'
    const gr = ctx.createRadialGradient(d, w, 0, d, w, r)
    gr.addColorStop(0, `rgba(${col},${(0.85 * al).toFixed(3)})`); gr.addColorStop(1, `rgba(${col},0)`)
    ctx.fillStyle = gr; ctx.beginPath(); ctx.arc(d, w, r, 0, Math.PI * 2); ctx.fill()
  }
  const cl = reach * 0.6
  const cg = ctx.createLinearGradient(0, 0, cl, 0); cg.addColorStop(0, `rgba(255,255,235,${(0.95 * power).toFixed(3)})`); cg.addColorStop(1, 'rgba(255,190,70,0)')
  ctx.fillStyle = cg; ctx.beginPath(); ctx.moveTo(0, -16); ctx.quadraticCurveTo(cl * 0.5, -22 - Math.sin(t * 30) * 4, cl, 0); ctx.quadraticCurveTo(cl * 0.5, 22 + Math.sin(t * 27) * 4, 0, 16); ctx.closePath(); ctx.fill()
  ctx.restore()
}
// the dragon's fire, drawn over its body so it visibly pours from the mouth
function renderDragonFlame(ctx: CanvasRenderingContext2D, g: GS, t: number) {
  const dr = g.dragon; if (!dr) return
  const a = dr.atk; if (!a || dr.set) return
  const mo = dragonPts(g).mouth
  const glow = (r: number, al: number) => {
    ctx.save(); ctx.globalCompositeOperation = 'lighter'
    const gr = ctx.createRadialGradient(mo.x, mo.y, 0, mo.x, mo.y, r)
    gr.addColorStop(0, `rgba(255,245,200,${(0.9 * al).toFixed(3)})`); gr.addColorStop(0.45, `rgba(255,150,40,${(0.55 * al).toFixed(3)})`); gr.addColorStop(1, 'rgba(255,60,0,0)')
    ctx.fillStyle = gr; ctx.beginPath(); ctx.arc(mo.x, mo.y, r, 0, Math.PI * 2); ctx.fill(); ctx.restore()
  }
  if (a.type === 'breath') {
    if (a.t < a.tele) { const k = clamp(a.t / a.tele, 0, 1); glow(26 + 70 * k, 0.3 + 0.7 * k) }   // the furnace builds behind its teeth
    else {
      const k = clamp((a.t - a.tele) / 0.3, 0, 1), rem = a.dur - (a.t - a.tele), fade = clamp(rem / 0.3, 0, 1), pw = Math.min(k, fade)
      glow(90, pw); drawDragonFlame(ctx, mo, dr.heading, D_BR * (0.25 + 0.75 * k), 0.17, t, pw)
    }
  } else if (a.type === 'strafe' && a.t >= a.tele) { glow(70, 0.8); drawDragonFlame(ctx, mo, dr.heading, 560, 0.12, t, 0.85) }
  else if (a.type === 'volley') { glow(40 + 40 * Math.sin(t * 20), a.t < a.tele ? clamp(a.t / a.tele, 0, 1) : 0.9) }
}

/* the courtyard of the old sky-fortress */
function renderDragonArena(ctx: CanvasRenderingContext2D, g: GS, t: number) {
  const dr = g.dragon
  ctx.fillStyle = '#0b0607'; ctx.fillRect(-400, -400, WW + 800, WH + 800)
  const bg = ctx.createRadialGradient(D_C.x, D_C.y, 200, D_C.x, D_C.y, 2000)
  bg.addColorStop(0, '#2a1a16'); bg.addColorStop(0.6, '#1c1210'); bg.addColorStop(1, '#100a0a')
  ctx.fillStyle = bg; ctx.fillRect(0, 0, WW, WH)
  // flagstones
  const TS = 180
  for (let gx = 0; gx < WW / TS; gx++) for (let gy = 0; gy < WH / TS; gy++) {
    const h = Math.sin(gx * 12.9898 + gy * 78.233) * 43758.5453, r = h - Math.floor(h)
    if (r < 0.32) { ctx.fillStyle = r < 0.12 ? 'rgba(0,0,0,0.22)' : 'rgba(255,220,180,0.025)'; ctx.fillRect(gx * TS + 3, gy * TS + 3, TS - 6, TS - 6) }
  }
  ctx.strokeStyle = 'rgba(0,0,0,0.5)'; ctx.lineWidth = 4
  ctx.beginPath(); for (let x = 0; x <= WW; x += TS) { ctx.moveTo(x, 0); ctx.lineTo(x, WH) } for (let y = 0; y <= WH; y += TS) { ctx.moveTo(0, y); ctx.lineTo(WW, y) } ctx.stroke()
  // the great seal in the centre of the court
  ctx.strokeStyle = 'rgba(200,155,60,0.12)'; ctx.lineWidth = 10
  ctx.beginPath(); ctx.arc(D_C.x, D_C.y, 560, 0, Math.PI * 2); ctx.stroke()
  ctx.lineWidth = 4; ctx.beginPath(); ctx.arc(D_C.x, D_C.y, 500, 0, Math.PI * 2); ctx.stroke()
  for (let i = 0; i < 12; i++) { const a = i / 12 * Math.PI * 2; ctx.beginPath(); ctx.moveTo(D_C.x + Math.cos(a) * 500, D_C.y + Math.sin(a) * 500); ctx.lineTo(D_C.x + Math.cos(a) * 560, D_C.y + Math.sin(a) * 560); ctx.stroke() }
  // molten seams under the stone
  ctx.save(); ctx.globalCompositeOperation = 'lighter'
  ctx.strokeStyle = `rgba(255,90,20,${0.1 + 0.05 * Math.sin(t * 0.9)})`; ctx.lineWidth = 6
  const seams = [[300, 300, 700, 520, 900, 900], [3300, 400, 2900, 700, 2700, 1100], [500, 2100, 900, 1800, 1300, 1700], [3200, 2000, 2800, 1800, 2400, 1900]]
  for (const s of seams) { ctx.beginPath(); ctx.moveTo(s[0], s[1]); for (let i = 2; i < s.length; i += 2) ctx.lineTo(s[i], s[i + 1]); ctx.stroke() }
  ctx.restore()
  // scorch marks from its fire
  if (dr) for (const s of dr.scorch) {
    const sg = ctx.createRadialGradient(s.pos.x, s.pos.y, 0, s.pos.x, s.pos.y, s.r)
    sg.addColorStop(0, 'rgba(0,0,0,0.55)'); sg.addColorStop(0.7, 'rgba(20,6,4,0.3)'); sg.addColorStop(1, 'rgba(0,0,0,0)')
    ctx.fillStyle = sg; ctx.beginPath(); ctx.arc(s.pos.x, s.pos.y, s.r, 0, Math.PI * 2); ctx.fill()
  }
  // ramparts round the edge
  ctx.fillStyle = '#1e1614'; ctx.fillRect(-60, -60, WW + 120, 60); ctx.fillRect(-60, WH, WW + 120, 60); ctx.fillRect(-60, 0, 60, WH); ctx.fillRect(WW, 0, 60, WH)
  ctx.fillStyle = '#2c201c'
  for (let x = 0; x < WW; x += 90) { ctx.fillRect(x, -30, 50, 30); ctx.fillRect(x, WH, 50, 30) }
  for (let y = 0; y < WH; y += 90) { ctx.fillRect(-30, y, 30, 50); ctx.fillRect(WW, y, 30, 50) }
  // act IV: the floor falls away into the dark
  if (dr && dr.act === 4) {
    ctx.save()
    ctx.beginPath(); ctx.rect(-400, -400, WW + 800, WH + 800); ctx.arc(D_C.x, D_C.y, dr.floorR, 0, Math.PI * 2, true)
    ctx.fillStyle = '#030102'; ctx.fill('evenodd')
    const eg = ctx.createRadialGradient(D_C.x, D_C.y, dr.floorR - 10, D_C.x, D_C.y, dr.floorR + 220)
    eg.addColorStop(0, 'rgba(255,80,20,0.32)'); eg.addColorStop(1, 'rgba(255,40,0,0)')
    ctx.fillStyle = eg; ctx.beginPath(); ctx.arc(D_C.x, D_C.y, dr.floorR + 220, 0, Math.PI * 2); ctx.arc(D_C.x, D_C.y, dr.floorR, 0, Math.PI * 2, true); ctx.fill('evenodd')
    ctx.strokeStyle = '#3a2a22'; ctx.lineWidth = 14
    ctx.beginPath(); for (let i = 0; i <= 72; i++) { const a = i / 72 * Math.PI * 2, rr = dr.floorR + Math.sin(i * 7.3) * 10; if (i === 0) ctx.moveTo(D_C.x + Math.cos(a) * rr, D_C.y + Math.sin(a) * rr); else ctx.lineTo(D_C.x + Math.cos(a) * rr, D_C.y + Math.sin(a) * rr) } ctx.stroke()
    if (dr.floorTo < dr.floorR) {
      const pu = 0.5 + 0.5 * Math.sin(t * 12)
      ctx.strokeStyle = `rgba(255,70,40,${0.45 + 0.4 * pu})`; ctx.lineWidth = 8; ctx.setLineDash([30, 18])
      ctx.beginPath(); ctx.arc(D_C.x, D_C.y, dr.floorTo, 0, Math.PI * 2); ctx.stroke(); ctx.setLineDash([])
      ctx.fillStyle = `rgba(255,60,30,${0.08 + 0.08 * pu})`; ctx.beginPath(); ctx.arc(D_C.x, D_C.y, dr.floorR, 0, Math.PI * 2); ctx.arc(D_C.x, D_C.y, dr.floorTo, 0, Math.PI * 2, true); ctx.fill('evenodd')
    }
    ctx.restore()
  }
}

/* telegraphs + fire from the sky (under the dragon) */
function renderDragonFx(ctx: CanvasRenderingContext2D, g: GS, t: number) {
  const dr = g.dragon; if (!dr) return
  const pu = 0.5 + 0.5 * Math.sin(t * 14)
  // a quarter of the court bursts into flame
  if (dr.sector) {
    const sc = dr.sector, warn = sc.t > 0
    ctx.save()
    ctx.fillStyle = warn ? `rgba(255,70,30,${0.1 + 0.12 * pu})` : `rgba(255,110,30,${0.22 + 0.1 * pu})`
    ctx.beginPath(); ctx.moveTo(D_C.x, D_C.y); ctx.arc(D_C.x, D_C.y, 2600, sc.a - Math.PI / 4, sc.a + Math.PI / 4); ctx.closePath(); ctx.fill()
    ctx.strokeStyle = warn ? `rgba(255,90,40,${0.6 + 0.3 * pu})` : 'rgba(255,200,80,0.6)'; ctx.lineWidth = 8; ctx.setLineDash(warn ? [26, 16] : [])
    ctx.stroke(); ctx.setLineDash([])
    ctx.restore()
  }
  // bombs: the burning target and the fire falling onto it
  for (const bo of dr.bombs) {
    const k = 1 - bo.t / bo.max
    ctx.save()
    ctx.strokeStyle = `rgba(255,90,40,${0.5 + 0.4 * pu})`; ctx.lineWidth = 4
    ctx.beginPath(); ctx.arc(bo.pos.x, bo.pos.y, bo.r, 0, Math.PI * 2); ctx.stroke()
    ctx.fillStyle = `rgba(255,80,30,${0.08 + k * 0.22})`; ctx.beginPath(); ctx.arc(bo.pos.x, bo.pos.y, bo.r * k, 0, Math.PI * 2); ctx.fill()
    const fy = bo.pos.y - (1 - k) * 900, fx = bo.pos.x + (1 - k) * 160
    ctx.globalCompositeOperation = 'lighter'
    const fg = ctx.createRadialGradient(fx, fy, 0, fx, fy, 46)
    fg.addColorStop(0, 'rgba(255,250,210,0.95)'); fg.addColorStop(0.4, 'rgba(255,150,40,0.8)'); fg.addColorStop(1, 'rgba(255,50,0,0)')
    ctx.fillStyle = fg; ctx.beginPath(); ctx.arc(fx, fy, 46, 0, Math.PI * 2); ctx.fill()
    ctx.strokeStyle = 'rgba(255,120,30,0.5)'; ctx.lineWidth = 14; ctx.beginPath(); ctx.moveTo(fx, fy); ctx.lineTo(fx + 60, fy - 300); ctx.stroke()
    ctx.restore()
  }
  // the big set pieces land hard: show where, before it does
  if (dr.set && !dr.set.hit && (dr.set.kind !== 'rise' || dr.set.t < 0.9)) {
    const st = dr.set, kk = clamp(st.t / Math.max(0.01, st.fall), 0, 1), c = st.kind === 'rise' ? dr.gp : st.to, R = st.kind === 'crash' ? 775 : st.kind === 'land' ? 750 : 650
    ctx.save(); ctx.beginPath(); ctx.arc(c.x, c.y, R, 0, Math.PI * 2); ctx.fillStyle = `rgba(255,60,40,${(0.08 + 0.2 * kk).toFixed(3)})`; ctx.fill()
    ctx.strokeStyle = `rgba(255,90,60,${(0.55 + 0.4 * pu).toFixed(3)})`; ctx.lineWidth = 7; ctx.setLineDash([30, 18]); ctx.stroke(); ctx.setLineDash([])
    ctx.beginPath(); ctx.arc(c.x, c.y, R * (1 - kk), 0, Math.PI * 2); ctx.strokeStyle = 'rgba(255,230,180,0.8)'; ctx.lineWidth = 4; ctx.stroke(); ctx.restore()
  }
  const a = dr.atk; if (!a) return
  const pt = dragonPts(g), tele = a.t < a.tele, k = clamp(a.t / Math.max(0.01, a.tele), 0, 1)
  const warnFill = (al: number) => `rgba(255,60,40,${(al * (0.18 + 0.22 * k)).toFixed(3)})`
  const warnLine = `rgba(255,90,60,${(0.55 + 0.4 * pu).toFixed(3)})`
  ctx.save()
  const cone = (o: V2, ang: number, half: number, r: number) => { ctx.beginPath(); ctx.moveTo(o.x, o.y); ctx.arc(o.x, o.y, r, ang - half, ang + half); ctx.closePath() }
  if (a.type === 'strafe') {
    const L = dist(a.from, a.to), ang = Math.atan2(a.to.y - a.from.y, a.to.x - a.from.x)
    ctx.translate(a.from.x, a.from.y); ctx.rotate(ang)
    ctx.fillStyle = tele ? warnFill(1) : 'rgba(255,120,40,0.16)'; ctx.fillRect(0, -120 * DS, L, 240 * DS)
    ctx.strokeStyle = warnLine; ctx.lineWidth = 6; ctx.setLineDash([34, 20]); ctx.strokeRect(0, -120 * DS, L, 240 * DS); ctx.setLineDash([])
    ctx.fillStyle = `rgba(255,200,120,${0.5 + 0.4 * pu})`
    for (let x = 200; x < L; x += 260) { ctx.beginPath(); ctx.moveTo(x, -40); ctx.lineTo(x + 60, 0); ctx.lineTo(x, 40); ctx.closePath(); ctx.fill() }
  } else if (a.type === 'claw' && tele) {
    const o = pt.at(120, 0, false); cone(o, a.a, 0.8, 330 * DS); ctx.fillStyle = warnFill(1); ctx.fill(); ctx.strokeStyle = warnLine; ctx.lineWidth = 5; ctx.stroke()
  } else if (a.type === 'tail' && tele) {
    const o = pt.hips; cone(o, a.a, 1.35, 520 * DS); ctx.fillStyle = warnFill(1); ctx.fill(); ctx.strokeStyle = warnLine; ctx.lineWidth = 5; ctx.stroke()
  } else if (a.type === 'bite' && tele) {
    const o = pt.headG; ctx.translate(o.x, o.y); ctx.rotate(a.a)
    ctx.fillStyle = warnFill(1); ctx.fillRect(-40, -130 * DS, 380 * DS, 260 * DS); ctx.strokeStyle = warnLine; ctx.lineWidth = 5; ctx.strokeRect(-40, -130 * DS, 380 * DS, 260 * DS)
  } else if (a.type === 'breath') {
    const o = pt.mouth
    if (tele) {
      const a0 = a.a, a1 = a.a + a.sweep * (dr.act === 4 ? 1.9 : 1.5)
      ctx.beginPath(); ctx.moveTo(o.x, o.y); ctx.arc(o.x, o.y, D_BR, Math.min(a0, a1) - 0.2, Math.max(a0, a1) + 0.2); ctx.closePath()
      ctx.fillStyle = warnFill(0.8); ctx.fill(); ctx.strokeStyle = warnLine; ctx.lineWidth = 4; ctx.setLineDash([24, 14]); ctx.stroke(); ctx.setLineDash([])
    }
  } else if (a.type === 'roar' && tele) {
    const o = pt.headG
    ctx.strokeStyle = warnLine; ctx.lineWidth = 6; ctx.setLineDash([30, 20])
    ctx.beginPath(); ctx.arc(o.x, o.y, 980 * (0.3 + 0.7 * k), 0, Math.PI * 2); ctx.stroke(); ctx.setLineDash([])
    ctx.fillStyle = `rgba(255,220,140,${0.85 * pu})`; ctx.font = 'bold 26px "Press Start 2P", monospace'; ctx.textAlign = 'center'; ctx.fillText('DODGE!', o.x, o.y - 200)
  } else if (a.type === 'stomp' && tele) {
    ctx.beginPath(); ctx.arc(dr.gp.x, dr.gp.y, 360 * DS, 0, Math.PI * 2); ctx.fillStyle = warnFill(1); ctx.fill(); ctx.strokeStyle = warnLine; ctx.lineWidth = 5; ctx.stroke()
  } else if (a.type === 'gust' && tele) {
    ctx.strokeStyle = 'rgba(230,210,170,0.55)'; ctx.lineWidth = 5; ctx.setLineDash([22, 16])
    ctx.beginPath(); ctx.arc(dr.gp.x, dr.gp.y, 860, 0, Math.PI * 2); ctx.stroke(); ctx.setLineDash([])
    ctx.fillStyle = `rgba(230,210,170,${0.06 + 0.1 * k})`; ctx.fill()
  } else if (a.type === 'dive' && tele) {
    ctx.beginPath(); ctx.arc(a.to.x, a.to.y, 250 * DS, 0, Math.PI * 2); ctx.fillStyle = warnFill(1.2); ctx.fill()
    ctx.strokeStyle = warnLine; ctx.lineWidth = 7; ctx.stroke()
    ctx.beginPath(); ctx.arc(a.to.x, a.to.y, 250 * DS * (1 - k), 0, Math.PI * 2); ctx.strokeStyle = 'rgba(255,230,180,0.8)'; ctx.lineWidth = 4; ctx.stroke()
  }
  ctx.restore()
}
// a little drake: one of its brood
function renderWhelp(ctx: CanvasRenderingContext2D, m: Minion, t: number) {
  const hw = m.hitFlash > 0 && Math.sin(m.hitFlash * 80) > 0, sc = m.spawnAnim > 0 ? clamp(1 - m.spawnAnim / 0.45, 0.1, 1) : 1
  const face = m.face ?? 0, fl = Math.sin(t * 16 + m.id)
  ctx.save(); ctx.translate(m.pos.x, m.pos.y)
  ctx.fillStyle = 'rgba(0,0,0,0.3)'; ctx.beginPath(); ctx.ellipse(0, 26, 22, 8, 0, 0, Math.PI * 2); ctx.fill()
  ctx.translate(0, -14 + Math.sin(t * 4 + m.id) * 3); ctx.rotate(face); ctx.scale(sc * 1.25, sc * 1.25)
  ctx.fillStyle = hw ? '#fff' : '#6a1a18'
  for (const s of [-1, 1]) { ctx.beginPath(); ctx.moveTo(2, s * 4); ctx.lineTo(-8, s * (24 + fl * 6)); ctx.lineTo(-16, s * (18 + fl * 4)); ctx.lineTo(-12, s * 5); ctx.closePath(); ctx.fill() }
  ctx.fillStyle = hw ? '#fff' : '#3a0e10'; ctx.beginPath(); ctx.ellipse(-2, 0, 13, 7, 0, 0, Math.PI * 2); ctx.fill()
  ctx.strokeStyle = hw ? '#fff' : '#3a0e10'; ctx.lineWidth = 3; ctx.beginPath(); ctx.moveTo(-12, 0); ctx.quadraticCurveTo(-22, Math.sin(t * 6) * 5, -30, 0); ctx.stroke()
  ctx.fillStyle = hw ? '#fff' : '#5a1a18'; ctx.beginPath(); ctx.ellipse(12, 0, 7, 5, 0, 0, Math.PI * 2); ctx.fill()
  ctx.fillStyle = '#ffd24a'; ctx.beginPath(); ctx.arc(14, -2.6, 1.6, 0, Math.PI * 2); ctx.arc(14, 2.6, 1.6, 0, Math.PI * 2); ctx.fill()
  ctx.restore()
  if (m.hp < m.maxHp) { ctx.fillStyle = 'rgba(0,0,0,0.6)'; ctx.fillRect(m.pos.x - 16, m.pos.y - 44, 32, 4); ctx.fillStyle = '#ff6a1a'; ctx.fillRect(m.pos.x - 16, m.pos.y - 44, 32 * m.hp / m.maxHp, 4) }
}
// screen-space: the act, which weapon it needs, the ward and the openings, and the memory haze
function renderDragonHud(ctx: CanvasRenderingContext2D, g: GS, t: number) {
  const dr = g.dragon; if (!dr) return
  const need = dragonNeed(g), act = g.activeSlot === 0 ? 'melee' : g.activeSlot === 1 ? 'ranged' : 'magic'
  const cx = CW / 2, y0 = TOUCH_HUD ? 64 : 70
  ctx.save(); ctx.textAlign = 'center'
  ctx.font = '8px "Press Start 2P", monospace'; ctx.fillStyle = 'rgba(232,200,140,0.85)'; ctx.fillText(D_ACTS[dr.act], cx, y0)
  // the three weapons
  const pw = 74, gap = 8, x0 = cx - (pw * 3 + gap * 2) / 2, py = y0 + 10
  const pu = 0.5 + 0.5 * Math.sin(t * 9)
  ;(['melee', 'ranged', 'magic'] as DKind[]).forEach((k, i) => {
    const x = x0 + i * (pw + gap), isNeed = need === k || need === null, isAct = act === k
    ctx.fillStyle = isNeed ? `rgba(${k === 'melee' ? '255,122,82' : k === 'ranged' ? '95,224,255' : '197,139,255'},${need === k ? 0.22 + 0.2 * pu : 0.12})` : 'rgba(10,8,12,0.6)'
    ctx.fillRect(x, py, pw, 20)
    ctx.strokeStyle = isAct ? '#ffffff' : isNeed ? DK_COL[k] : 'rgba(90,80,70,0.6)'; ctx.lineWidth = isAct ? 2.5 : 1.5; ctx.strokeRect(x, py, pw, 20)
    ctx.fillStyle = isNeed ? DK_COL[k] : '#6a5e50'; ctx.font = '7px "Press Start 2P", monospace'
    ctx.fillText(`${TOUCH_HUD ? '' : (i + 1) + ' '}${DK_NAME[k]}`, x + pw / 2, py + 13)
  })
  // is it flying or standing? — the one thing you must always know; and when it is open to a counter-blow
  if (!dr.set) {
    const airborne = dr.air, rowW = pw * 3 + gap * 2, pillW = 150
    const pill = (x: number, label: string, col: string, rgb: string, glow: number, y = py) => {
      ctx.fillStyle = `rgba(${rgb},${(0.16 + glow * 0.2).toFixed(3)})`; ctx.fillRect(x, y, pillW, 20)
      ctx.strokeStyle = col; ctx.lineWidth = 2; ctx.strokeRect(x, y, pillW, 20)
      ctx.font = '7px "Press Start 2P", monospace'; ctx.fillStyle = col; ctx.fillText(label, x + pillW / 2, y + 13)
    }
    pill(cx - pillW / 2, airborne ? '▲ AIRBORNE' : dr.mode === 'down' ? '▼ IT IS DOWN' : '▼ ON THE GROUND', airborne ? '#7fe0ff' : '#ffa05a', airborne ? '80,200,255' : '255,150,80', pu * 0.5, py + 26)
    if (dr.punish > 0) pill(cx - rowW / 2 - 10 - pillW, '! OPEN — HIT IT !', '#9cff9c', '100,255,140', pu)
  }
  // off-screen? an arrow to where it is
  {
    const ptc = dragonPts(g), sx = (ptc.chest.x - g.camX) * g.zoom, sy = (ptc.chest.y - g.camY) * g.zoom
    if (sx < 30 || sx > CW - 30 || sy < 30 || sy > CH - 30) {
      const ang = Math.atan2(sy - CH / 2, sx - CW / 2), m = 46
      const k = Math.min((CW / 2 - m) / Math.max(0.001, Math.abs(Math.cos(ang))), (CH / 2 - m) / Math.max(0.001, Math.abs(Math.sin(ang))))
      const ax = CW / 2 + Math.cos(ang) * k, ay = CH / 2 + Math.sin(ang) * k
      ctx.save(); ctx.translate(ax, ay); ctx.rotate(ang)
      ctx.shadowColor = '#ff7a30'; ctx.shadowBlur = 14; ctx.fillStyle = `rgba(255,150,70,${(0.7 + 0.3 * pu).toFixed(3)})`
      ctx.beginPath(); ctx.moveTo(22, 0); ctx.lineTo(-10, -16); ctx.lineTo(-2, 0); ctx.lineTo(-10, 16); ctx.closePath(); ctx.fill()
      ctx.restore()
      ctx.font = '6px "Press Start 2P", monospace'; ctx.fillStyle = 'rgba(255,200,140,0.95)'
      ctx.fillText('DRAGON', clamp(ax - Math.cos(ang) * 34, 40, CW - 40), clamp(ay - Math.sin(ang) * 34 + 3, 14, CH - 6))
    }
  }
  // what to do now
  let tip = ''
  if (dr.set) tip = ''
  else if (dr.act === 1) tip = 'SHOOT THE WINGS'
  else if (dr.act === 2) tip = dr.mode === 'down' ? (dr.ward > 0 ? 'SHATTER THE RUNES' : 'STRIKE THE HEAD!') : 'BREAK ITS LEGS'
  else if (dr.act === 3) tip = dr.mode === 'stuck' ? 'IT IS PINNED — STRIKE!' : dr.open > 0 ? 'SHOOT THE HEART!' : 'BREAK THE HEART-RUNES'
  else tip = dr.stance === 'magic' ? (dr.ward > 0 ? 'RUNE WARD — STAFF' : 'OPEN — HIT IT WITH EVERYTHING') : dr.stance === 'melee' ? 'CLAW STANCE — SWORD' : 'WING STANCE — BOW'
  const wrong = need !== null && need !== act && !dr.set
  if (tip) {
    ctx.font = '7px "Press Start 2P", monospace'
    ctx.fillStyle = wrong && dr.hintT > 0 ? `rgba(255,120,100,${0.7 + 0.3 * pu})` : 'rgba(232,220,200,0.8)'
    ctx.fillText(wrong ? (TOUCH_HUD ? `${tip}  —  press SWAP` : `${tip}  —  SWAP (TAB)`) : tip, cx, py + 62)
  }
  // meters
  const bar = (frac: number, col: string, label: string, y: number) => {
    const w = 220, x = cx - w / 2
    ctx.fillStyle = 'rgba(0,0,0,0.6)'; ctx.fillRect(x, y, w, 7)
    ctx.fillStyle = col; ctx.fillRect(x, y, w * clamp(frac, 0, 1), 7)
    ctx.strokeStyle = 'rgba(255,255,255,0.25)'; ctx.lineWidth = 1; ctx.strokeRect(x, y, w, 7)
    ctx.font = '6px "Press Start 2P", monospace'; ctx.fillStyle = col; ctx.fillText(label, cx, y + 17)
  }
  let by = py + 70
  if (!dr.set) {
    if (dr.act === 2 && dr.mode !== 'down') { bar(dr.stagger / dr.staggerMax, '#ffb347', 'STAGGER', by); by += 24 }
    if (dr.ward > 0) { bar(dr.ward / dr.wardMax, '#c58bff', 'RUNE WARD', by); by += 24 }
    else if (dr.open > 0) { bar(dr.open / dr.openMax, '#ffd24a', dr.act === 3 ? 'HEART OPEN' : 'OPENING', by); by += 24 }
    if (dr.act === 4) bar(dr.stanceT / 11, DK_COL[dr.stance], 'STANCE', by)
  }
  ctx.restore()
  // the memory: an old story, told warm and faded
  if (dr.memory > 0) {
    ctx.save()
    ctx.fillStyle = `rgba(120,86,40,${(0.32 * dr.memory).toFixed(3)})`; ctx.fillRect(0, 0, CW, CH)
    const vg = ctx.createRadialGradient(CW / 2, CH / 2, CH * 0.3, CW / 2, CH / 2, CH)
    vg.addColorStop(0, 'rgba(0,0,0,0)'); vg.addColorStop(1, `rgba(40,24,8,${(0.7 * dr.memory).toFixed(3)})`)
    ctx.fillStyle = vg; ctx.fillRect(0, 0, CW, CH)
    if (dr.actT < 5.5) {
      const a = clamp(Math.min(dr.actT / 0.8, (5.5 - dr.actT) / 1.2), 0, 1)
      ctx.globalAlpha = a; ctx.textAlign = 'center'; ctx.fillStyle = '#f2e0b8'
      ctx.font = '12px "Press Start 2P", monospace'; ctx.fillText('DID ANYONE EVER TELL YOU...', CW / 2, CH * 0.36)
      ctx.font = '7px "Press Start 2P", monospace'; ctx.fillStyle = '#d8c49a'; ctx.fillText('how you became a legend?', CW / 2, CH * 0.36 + 24)
    }
    ctx.restore()
  }
  if (dr.act === 1 && dr.actT > 5.6 && dr.actT < 10.5) {
    // THE ELDER DRAGON — slammed in with the roar
    const k = dr.actT - 5.6, a = clamp(Math.min(k / 0.25, (4.9 - k) / 1.0), 0, 1), sc = 1 + Math.max(0, 0.35 - k) * 1.6
    ctx.save(); ctx.globalAlpha = a; ctx.textAlign = 'center'
    const bg = ctx.createLinearGradient(0, CH * 0.32, 0, CH * 0.6); bg.addColorStop(0, 'rgba(0,0,0,0)'); bg.addColorStop(0.5, 'rgba(10,2,0,0.62)'); bg.addColorStop(1, 'rgba(0,0,0,0)')
    ctx.fillStyle = bg; ctx.fillRect(0, CH * 0.32, CW, CH * 0.28)
    ctx.translate(CW / 2, CH * 0.45); ctx.scale(sc, sc)
    ctx.shadowColor = '#ff5a1a'; ctx.shadowBlur = 26
    ctx.font = '30px "Press Start 2P", monospace'; ctx.fillStyle = '#ffd890'; ctx.fillText('THE ELDER DRAGON', 0, 0)
    ctx.shadowBlur = 0; ctx.fillStyle = '#ff9a4a'; ctx.fillRect(-CW * 0.28, 16, CW * 0.56, 2)
    ctx.font = '9px "Press Start 2P", monospace'; ctx.fillStyle = '#e8c890'; ctx.fillText('THE OLDEST FIRE  ·  BANE OF ARMIES  ·  LORD OF THE SKY-FORTRESS', 0, 40)
    ctx.restore()
  }
}

// a ruined tower of the sky-fortress: cover from the fire
function renderTower(ctx: CanvasRenderingContext2D, bo: Boulder) {
  const r = bo.r
  ctx.save(); ctx.translate(bo.pos.x, bo.pos.y)
  ctx.fillStyle = 'rgba(0,0,0,0.45)'; ctx.beginPath(); ctx.ellipse(18, 22, r * 1.15, r * 0.7, 0.3, 0, Math.PI * 2); ctx.fill()
  // the drum of the tower
  const tg = ctx.createRadialGradient(-r * 0.3, -r * 0.4, 4, 0, 0, r * 1.1)
  tg.addColorStop(0, '#5a4a40'); tg.addColorStop(0.6, '#3a2e28'); tg.addColorStop(1, '#1e1614')
  ctx.fillStyle = tg; ctx.beginPath(); ctx.arc(0, 0, r, 0, Math.PI * 2); ctx.fill()
  ctx.strokeStyle = '#140e0c'; ctx.lineWidth = 4; ctx.stroke()
  // broken battlements round the top
  ctx.fillStyle = '#4a3c34'
  for (let i = 0; i < 10; i++) {
    const a = i / 10 * Math.PI * 2 + bo.seed, h = (Math.sin(bo.seed * 3 + i * 1.7) > -0.3) ? 1 : 0
    if (!h) continue
    ctx.save(); ctx.rotate(a); ctx.fillRect(r - 12, -8, 14, 16); ctx.restore()
  }
  // the dark inside of a hollow tower
  ctx.fillStyle = '#0e0a0a'; ctx.beginPath(); ctx.arc(0, 0, r * 0.56, 0, Math.PI * 2); ctx.fill()
  ctx.strokeStyle = 'rgba(255,120,40,0.18)'; ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(0, 0, r * 0.56, 0, Math.PI * 2); ctx.stroke()
  // scorch
  ctx.fillStyle = 'rgba(0,0,0,0.35)'; ctx.beginPath(); ctx.arc(r * 0.4 * Math.cos(bo.seed), r * 0.4 * Math.sin(bo.seed), r * 0.4, 0, Math.PI * 2); ctx.fill()
  ctx.restore()
}
/* ═══ BOSS AI ═══ */
/* ── ATTACK PACING & COMBOS — keeps the boss constantly pressuring with dodgeable, telegraphed chains ── */
const CHANNELED = new Set(['rock_hail', 'warden_charge', 'king_charge', 'm_charge', 'm_whirl', 'boulder_barrage', 'avalanche', 'golem_charge', 'thunderstorm', 'chain_lightning', 'lightning_barrage', 'lava_barrage', 'flame_wave', 'fire_breath', 'web_spiral', 'fire_sweep', 'storm_rings', 'frost_breath', 'frost_bite'])
const COMBOS: Record<number, string[][]> = {
  0: [['venom_spit', 'web_spray'], ['leg_sweep', 'venom_spit'], ['spider_charge', 'web_burst'], ['web_shot', 'web_shot', 'venom_spit'], ['summon', 'venom_geyser'], ['web_spray', 'spider_leap'], ['venom_spit', 'venom_spit', 'web_burst']],
  1: [['fireball', 'tail_slam'], ['stomp', 'fire_fan'], ['fire_line', 'fireball'], ['ember_barrage', 'lava_puddle'], ['fire_fan', 'stomp'], ['tail_swipe', 'ember_barrage'], ['fireball', 'fire_fan', 'tail_slam']],
  2: [['wind_blade', 'lightning_strike'], ['gale_ring', 'dive_bomb'], ['lightning_strike', 'wind_blade'], ['wind_buffet', 'wind_blade'], ['wind_blade', 'wind_blade', 'dive_bomb'], ['talon_dive', 'gale_ring']],
  3: [],   // Frost Wyrm gets variety from its ground/flight phase mechanic instead of combos
  5: [['axe_chop', 'axe_chop'], ['axe_chop', 'reap_sweep'], ['axe_leap', 'axe_whirl'], ['axe_quake', 'axe_chop'], ['reap_sweep', 'axe_whirl'], ['warden_cleave', 'axe_chop', 'reap_sweep']],
  6: [],
  7: [],
  4: [['rock_spray', 'fist_slam'], ['boulder_barrage', 'rock_spray'], ['fissure', 'golem_charge'], ['ground_pound', 'rock_spray'], ['fissure', 'fissure'], ['boulder_barrage', 'fissure']],
}
// gap until the next attack: snappy inside a combo, brisk between fresh attacks (scales with phase)
// Griffin gets longer gaps + fewer combos because its flight state-machine (swoops/barrage) already pressures.
function attackGap(g: GS, bossId: BossId): number {
  if (g.comboQueue.length) return rnd(0.28, 0.5)
  const phase = g.bossDesperate ? 1.95 : g.bossEnraged ? 1.5 : 1.0
  const base = bossId === 1 ? rnd(1.5, 2.45) : bossId === 2 ? rnd(2.0, 3.2) : bossId === 3 ? rnd(0.8, 1.45) : bossId === 4 ? rnd(0.9, 1.5) : bossId === 5 ? (g.warden?.shield ? rnd(2.0, 3.0) : rnd(1.0, 1.55)) : bossId === 6 ? rnd(1.05, 1.7) : bossId === 7 ? rnd(0.9, 1.5) : rnd(1.15, 2.0)
  return base / phase
}
function comboChance(g: GS, bossId: BossId): number {
  if (bossId === 5) return g.warden?.shield ? 0 : g.bossDesperate ? 0.55 : g.bossEnraged ? 0.42 : 0.3   // axe combos once the ward is down
  if (bossId === 3 || bossId >= 5) return 0
  if (g.golem && golemMode(g) !== 'normal') return 0   // braced / across the chasm: no melee combos
  const c = g.bossDesperate ? 0.72 : g.bossEnraged ? 0.5 : 0.32
  return bossId === 2 ? c * 0.3 : c
}

function selectBossAttack(bossId: BossId, enraged: boolean, desperate: boolean, d2p: number, flying = false, gmode: 'core' | 'across' | 'normal' = 'normal', warded = false): string {
  if (bossId === 5) {
    // ── HOLLOW WARDEN: support fire while warded, full assault while the ward is down ──
    const pool = warded ? ['soul_lance', 'grave_ring', 'soul_rain', 'axe_throw', 'axe_quake', 'soul_pyre', 'soul_lance']
      : d2p < 280 ? ['warden_cleave', 'axe_chop', 'axe_chop', 'axe_whirl', 'reap_sweep', 'axe_quake', 'grave_ring', 'soul_pyre']
      : ['soul_lance', 'soul_rain', 'axe_throw', 'axe_leap', 'warden_charge', 'axe_quake', 'soul_pyre', 'grave_ring']
    if (enraged) pool.push('soul_rain', 'axe_throw', warded ? 'soul_lance' : d2p < 280 ? 'axe_whirl' : 'warden_charge', ...(warded ? [] : ['axe_leap']))
    if (desperate) pool.push('grave_ring', 'soul_pyre', 'axe_throw', ...(warded ? [] : ['reap_sweep', 'axe_whirl']))
    return pool[rndI(0, pool.length - 1)]
  }
  if (bossId === 4) {
    // ── FAULTBREAKER — braced (core open) and across-the-chasm pools are all ranged pressure ──
    const pool = gmode === 'core' ? ['boulder_barrage', 'rock_hail', 'rock_spray', 'boulder_roll', 'ground_pound', 'avalanche', 'rock_spray']
      : gmode === 'across' ? ['boulder_barrage', 'rock_hail', 'boulder_roll', 'rock_spray', 'avalanche', 'lip_crush', 'fissure', 'boulder_barrage', 'rock_hail']
      : d2p < 300 ? ['fist_slam', 'ground_pound', 'fist_slam', 'rock_spray', 'boulder_barrage', 'fissure', 'boulder_roll', 'rock_hail']
      : ['boulder_barrage', 'rock_spray', 'fissure', 'golem_charge', 'rock_hail', 'boulder_roll', 'avalanche', 'boulder_barrage']
    if (enraged) pool.push('avalanche', 'rock_hail', 'boulder_barrage', gmode === 'normal' ? 'golem_charge' : 'boulder_roll')
    if (desperate) pool.push('avalanche', 'boulder_roll', 'rock_hail', gmode === 'across' ? 'lip_crush' : gmode === 'normal' ? 'ground_pound' : 'rock_spray')
    return pool[rndI(0, pool.length - 1)]
  }
  if (bossId === 3) {
    // ── FROST WYRM — different pool per stance (grounded = melee-only, airborne = ranged-only) ──
    if (flying) {
      const pool = ['ice_shards', 'frost_nova', 'icicle_rain', 'glacier_dive', 'ice_shards']
      if (enraged) pool.push('frost_nova', 'icicle_rain')
      if (desperate) pool.push('frost_nova', 'glacier_dive', 'ice_shards')
      return pool[rndI(0, pool.length - 1)]
    }
    const pool = ['frost_breath', 'frost_stomp', 'frost_bite', 'tail_frost', 'frost_bite']
    if (enraged) pool.push('frost_stomp', 'frost_breath')
    if (desperate) pool.push('frost_bite', 'frost_stomp', 'tail_frost', 'frost_breath')
    return pool[rndI(0, pool.length - 1)]
  }
  if (bossId === 0) {
    // ── SPIDER QUEEN — escalating stages ──
    const pool = d2p < 150 ? ['leg_sweep', 'venom_spit', 'web_spray', 'toxic_cloud', 'summon', 'web_wall'] : ['venom_spit', 'toxic_cloud', 'web_spray', 'web_shot', 'leg_sweep', 'summon', 'web_wall', 'spider_charge']
    if (enraged) pool.push('spider_leap', 'venom_burst', 'web_spray', 'summon', 'spider_charge', 'web_burst', 'venom_geyser', 'web_spiral')   // stage 2 unlocks burst patterns
    if (desperate) pool.push('web_burst', 'venom_geyser', 'spider_leap', 'venom_burst', 'summon', 'web_spiral')   // stage 3: the lair turns lethal
    return pool[rndI(0, pool.length - 1)]
  }
  if (bossId === 1) {
    // ── LAVA DRAKE — escalating stages ──
    const pool = d2p < 150 ? ['stomp', 'tail_swipe', 'tail_slam', 'fire_breath', 'fire_line', 'fireball'] : ['fire_breath', 'flame_wave', 'fire_line', 'stomp', 'fireball', 'tail_slam', 'lava_puddle', 'lava_barrage']
    if (enraged) pool.push('ember_barrage', 'fireball', 'lava_puddle', 'magma_geyser', 'fire_fan', 'lava_barrage', 'fire_sweep')   // stage 2 unlocks eruptions
    if (desperate) pool.push('magma_geyser', 'fire_fan', 'flame_wave', 'fireball', 'ember_barrage', 'lava_barrage', 'fire_sweep')   // stage 3: relentless fire
    return pool[rndI(0, pool.length - 1)]
  }
  // ── STORM GRIFFIN — escalating stages ──
  const pool = d2p < 160 ? ['talon_dive', 'wind_buffet', 'dive_bomb', 'lightning_strike', 'lightning_barrage'] : ['lightning_strike', 'chain_lightning', 'wind_blade', 'lightning_barrage', 'dive_bomb', 'wind_buffet', 'static_field']
  if (enraged) pool.push('thunderstorm', 'wind_blade', 'chain_lightning', 'gale_ring', 'thunder_cross', 'storm_rings')   // stage 2 unlocks storm patterns
  if (desperate) pool.push('gale_ring', 'thunder_cross', 'thunderstorm', 'lightning_barrage', 'wind_blade', 'storm_rings')   // stage 3: the full tempest
  return pool[rndI(0, pool.length - 1)]
}

function startBossAttack(g: GS, bossId: BossId, type: string) {
  const p = g.player, b = g.boss
  const angle = Math.atan2(p.pos.y - b.pos.y, p.pos.x - b.pos.x)
  const telegraphs: Record<string, number> = {
    venom_spit: 0.95, web_shot: 0.95, web_spray: 0.95, leg_sweep: 1.0, spider_leap: 1.15, toxic_cloud: 0.95, venom_burst: 1.2, summon: 1.05, web_wall: 1.15, spider_charge: 1.0, web_burst: 1.0, venom_geyser: 1.2,
    fire_breath: 1.2, stomp: 0.95, tail_swipe: 0.95, ember_barrage: 0.95, flame_wave: 1.05, lava_puddle: 0.95, fire_line: 1.5, lava_barrage: 1.0,
    fireball: 1.05, tail_slam: 1.0, magma_geyser: 1.2, fire_fan: 1.0, gale_ring: 1.05, thunder_cross: 1.35,
    lightning_strike: 1.05, talon_dive: 1.0, wind_buffet: 0.95, thunderstorm: 1.0, static_field: 0.95, chain_lightning: 1.0, lightning_barrage: 0.95,
    wind_blade: 1.0, dive_bomb: 1.05,
    web_spiral: 1.0, fire_sweep: 1.1, storm_rings: 1.0,
    soul_lance: 1.0, grave_ring: 1.05, soul_rain: 1.1, warden_cleave: 0.95,
    axe_chop: 0.95, axe_whirl: 1.0, axe_leap: 1.15, axe_throw: 1.1, axe_quake: 1.0, soul_pyre: 1.15, warden_charge: 1.1, reap_sweep: 1.05,
    boulder_barrage: 1.1, rock_hail: 1.0, boulder_roll: 1.2, lip_crush: 1.15, avalanche: 1.0, ground_pound: 1.15, fist_slam: 0.95, rock_spray: 0.95, fissure: 1.2, golem_charge: 1.1,
    king_blow: 0.95, rampart_break: 1.15, crown_slam: 1.2, royal_lance: 1.0, scepter_rain: 1.15, king_charge: 1.1,
    m_power: 0.85, m_rain: 1.2, m_slam: 0.85, m_charge: 0.8, m_whirl: 0.8, m_bolt: 0.75, m_surge: 1.0, m_meteor: 1.6,
    frost_breath: 1.2, frost_stomp: 1.1, frost_bite: 1.0, tail_frost: 1.0, ice_shards: 0.95, frost_nova: 1.1, icicle_rain: 1.15, glacier_dive: 1.2,
  }
  const data: AttackData = { targetPos: { ...p.pos }, angle, dmg: 0 }
  if (type === 'venom_spit') { data.dmg = 10; data.count = 3; data.projSpeed = 260 }
  else if (type === 'web_shot') { data.dmg = 8; data.projSpeed = 160 }
  else if (type === 'leg_sweep') { data.dmg = 20; data.coneAngle = Math.PI; data.coneRange = 160; data.angle = angle }
  else if (type === 'spider_leap') { data.dmg = 30; data.radius = 130 }
  else if (type === 'toxic_cloud') { data.dmg = 0; data.count = 3 }
  else if (type === 'venom_burst') { data.dmg = 32; data.radius = 180 }
  else if (type === 'summon') { data.count = g.bossDesperate ? 4 : 3 }
  else if (type === 'fire_breath') { data.dmg = 20; data.coneAngle = 48 * Math.PI / 180; data.coneRange = 290; data.angle = angle; data.duration = 2.2; data.elapsed = 0 }
  else if (type === 'stomp') { data.dmg = 29; data.radius = 0; data.duration = 1.2 }
  else if (type === 'tail_swipe') { data.dmg = 29; data.coneAngle = 270 * Math.PI / 180; data.coneRange = 185; data.angle = angle + Math.PI }
  else if (type === 'ember_barrage') { data.dmg = 11; data.count = 8; data.projSpeed = 345 }
  else if (type === 'flame_wave') { data.dmg = 21; data.coneAngle = 58 * Math.PI / 180; data.coneRange = 340; data.angle = angle; data.duration = 1.6; data.elapsed = 0 }
  else if (type === 'lava_puddle') { data.dmg = 0; data.count = 3 }
  else if (type === 'lightning_strike') { data.dmg = 32; data.radius = 75 }
  else if (type === 'talon_dive') { data.dmg = 35; data.angle = angle; data.projSpeed = 440 }
  else if (type === 'wind_buffet') { data.dmg = 16; data.coneAngle = 80 * Math.PI / 180; data.coneRange = 230; data.angle = angle }
  else if (type === 'thunderstorm') { data.dmg = 25; data.count = 8; data.strikeIndex = 0 }
  else if (type === 'static_field') { data.dmg = 0; data.count = 2 }
  else if (type === 'chain_lightning') { data.dmg = 22; data.count = 6; data.strikeIndex = 0 }
  else if (type === 'web_spray') { data.dmg = 9; data.count = 7; data.projSpeed = 195; data.angle = angle }
  else if (type === 'fire_line') { data.dmg = 19; data.angle = b.angle + Math.PI / 2 }
  else if (type === 'lightning_barrage') { data.dmg = 30; data.count = 8; data.strikeIndex = 0; data.elapsed = 0 }
  else if (type === 'fireball') { data.dmg = 18; data.count = g.bossEnraged ? 4 : 3; data.projSpeed = 320; data.angle = angle }
  else if (type === 'tail_slam') { data.dmg = 36; data.radius = 215; data.targetPos = { ...b.pos } }
  else if (type === 'wind_blade') { data.dmg = 12; data.count = g.bossEnraged ? 6 : 5; data.projSpeed = 330; data.angle = angle }
  else if (type === 'dive_bomb') { data.dmg = 36; data.radius = 130 }
  else if (type === 'web_wall') { data.dmg = 0; data.angle = b.angle + Math.PI / 2 }
  else if (type === 'spider_charge') { data.dmg = 26; data.angle = angle }
  else if (type === 'magma_geyser') { data.dmg = 27; data.radius = 122; data.targetPos = { ...p.pos } }
  else if (type === 'fire_fan') { data.dmg = 17; data.count = g.bossEnraged ? 9 : 6; data.projSpeed = 285; data.angle = angle }
  else if (type === 'gale_ring') { data.dmg = 12; data.count = g.bossEnraged ? 14 : 11; data.projSpeed = 250 }
  else if (type === 'thunder_cross') { data.dmg = 24; data.angle = angle }
  else if (type === 'web_burst') { data.dmg = 9; data.count = g.bossEnraged ? 14 : 11; data.projSpeed = 205 }
  else if (type === 'venom_geyser') { data.dmg = 0; data.radius = 120; data.targetPos = { ...p.pos } }
  else if (type === 'lava_barrage') { data.dmg = 22; data.count = g.bossEnraged ? 12 : 9; data.strikeIndex = 0; data.elapsed = 0 }
  // ── NEW "keep-moving" channelled patterns ──
  else if (type === 'web_spiral') { data.dmg = 9; data.duration = g.bossDesperate ? 1.8 : 1.4; data.elapsed = 0; data.strikeIndex = 0; data.angle = rnd(0, Math.PI * 2) }
  else if (type === 'fire_sweep') { const dir = Math.random() < 0.5 ? 1 : -1; data.dmg = 17; data.coneAngle = 44 * Math.PI / 180; data.coneRange = 330; data.duration = 2.2; data.elapsed = 0; data.count = dir; data.angle = angle - dir * 1.45 }
  else if (type === 'storm_rings') { data.dmg = 11; data.count = 3; data.strikeIndex = 0; data.elapsed = 0 }
  // ── FROST WYRM attacks ──
  else if (type === 'frost_breath') { data.dmg = 15; data.coneAngle = 56 * Math.PI / 180; data.coneRange = 380; data.angle = angle; data.duration = 2.2; data.elapsed = 0 }
  else if (type === 'frost_stomp') { data.dmg = 22; data.radius = 192; data.count = g.bossEnraged ? 16 : 13; data.targetPos = { ...b.pos }; data.projSpeed = 245 }
  else if (type === 'frost_bite') { data.dmg = 24; data.angle = angle }
  else if (type === 'tail_frost') { data.dmg = 25; data.coneAngle = 285 * Math.PI / 180; data.coneRange = 235; data.angle = angle + Math.PI }
  else if (type === 'ice_shards') { data.dmg = 11; data.count = g.bossEnraged ? 9 : 7; data.projSpeed = 300; data.angle = angle }
  else if (type === 'frost_nova') { data.dmg = 9; data.count = g.bossEnraged ? 18 : 14; data.projSpeed = 250 }
  else if (type === 'icicle_rain') { data.dmg = 0; data.count = g.bossEnraged ? 7 : 5 }
  else if (type === 'glacier_dive') { data.dmg = 28; data.radius = 154; data.targetPos = { ...p.pos } }
  // ── HOLLOW WARDEN attacks ──
  else if (type === 'soul_lance') { data.dmg = 30; data.angle = angle }
  else if (type === 'grave_ring') { data.dmg = 28; data.radius = 165; data.targetPos = { ...b.pos }; data.count = g.bossDesperate ? 20 : 16; data.projSpeed = 250 }
  else if (type === 'soul_rain') {
    const n = g.bossDesperate ? 7 : g.bossEnraged ? 6 : 5, ts: V2[] = [v(p.pos.x, p.pos.y)]
    for (let i = 1; i < n; i++) ts.push(v(clamp(p.pos.x + rnd(-230, 230), 60, WW - 60), clamp(p.pos.y + rnd(-230, 230), 60, WH - 60)))
    data.targets = ts; data.radius = 64; data.dmg = 22
  }
  else if (type === 'warden_cleave') { data.dmg = 40; data.coneAngle = 130 * Math.PI / 180; data.coneRange = 240; data.angle = angle }
  else if (type === 'axe_chop') { data.dmg = 38; data.coneAngle = 62 * Math.PI / 180; data.coneRange = 300; data.angle = angle }
  else if (type === 'reap_sweep') { data.dmg = 33; data.coneAngle = 210 * Math.PI / 180; data.coneRange = 270; data.angle = angle }
  else if (type === 'axe_whirl') { data.dmg = 30; data.radius = 235; data.targetPos = { ...b.pos } }
  else if (type === 'axe_leap') { data.dmg = 36; data.radius = 150; data.targetPos = v(clamp(p.pos.x, 110, WW - 110), clamp(p.pos.y, 110, WH - 110)) }
  else if (type === 'axe_throw') { data.dmg = 30; data.angle = angle; data.coneRange = 720 }
  else if (type === 'axe_quake') { data.dmg = 18; data.angle = angle; data.count = g.bossDesperate ? 7 : 5; data.projSpeed = 340 }
  else if (type === 'soul_pyre') {
    const n = g.bossDesperate ? 5 : 4, a0 = rnd(0, 6.28), ts: V2[] = [v(p.pos.x, p.pos.y)]
    for (let i = 1; i < n; i++) { const a = a0 + i / (n - 1) * Math.PI * 2; ts.push(v(clamp(p.pos.x + Math.cos(a) * 170, 70, WW - 70), clamp(p.pos.y + Math.sin(a) * 170, 70, WH - 70))) }
    data.targets = ts; data.radius = 78; data.dmg = 20
  }
  else if (type === 'warden_charge') { data.dmg = 34; data.angle = angle; data.traveled = 0 }
  // ── FAULTBREAKER attacks ──
  else if (type === 'boulder_barrage') {
    // leads the hunter: lands where you're GOING, plus walls either side of that line — and more rocks the angrier he gets
    const pv = g.golem?.pVel ?? v(0, 0), spd = Math.hypot(pv.x, pv.y)
    const lead = 0.9
    const pred = v(clamp(p.pos.x + pv.x * lead, 90, WW - 90), clamp(p.pos.y + pv.y * lead, 90, WH - 90))
    const dir = spd > 30 ? v(pv.x / spd, pv.y / spd) : norm(v(p.pos.x - b.pos.x, p.pos.y - b.pos.y)), perp = v(-dir.y, dir.x)
    const at = (x: number, y: number) => v(clamp(x, 90, WW - 90), clamp(y, 90, WH - 90))
    let all = [pred, at(pred.x + dir.x * 150, pred.y + dir.y * 150), at(pred.x + perp.x * 150, pred.y + perp.y * 150), at(pred.x - perp.x * 150, pred.y - perp.y * 150), at(p.pos.x, p.pos.y),
      at(pred.x + dir.x * 300 + perp.x * 70, pred.y + dir.y * 300 + perp.y * 70), at(pred.x - dir.x * 140 - perp.x * 290, pred.y - dir.y * 140 - perp.y * 290)]
    data.count = g.bossDesperate ? 7 : g.bossEnraged ? 5 : 4
    all = all.slice(0, data.count)
    if (g.golem?.split === 2) all = all.map(t2 => golemToSide(g, t2, 90))   // across the chasm: every rock lands on the hunter's half
    data.targets = all
    data.dmg = 30; data.radius = 72; data.strikeIndex = 0; data.elapsed = 0
  }
  else if (type === 'avalanche') {
    const n = g.bossDesperate ? 12 : g.bossEnraged ? 10 : 8, ts: V2[] = [v(p.pos.x, p.pos.y)]
    for (let i = 1; i < n; i++) ts.push(v(clamp(p.pos.x + rnd(-300, 300), 90, WW - 90), clamp(p.pos.y + rnd(-300, 300), 90, WH - 90)))
    data.targets = g.golem?.split === 2 ? ts.map(t2 => golemToSide(g, t2, 64)) : ts
    data.count = n; data.dmg = 26; data.radius = 64; data.strikeIndex = 0; data.elapsed = 0
  }
  else if (type === 'rock_hail') { data.dmg = 18; data.duration = g.golem?.split === 2 ? 4.2 : g.bossDesperate ? 3.6 : 3.0; data.strikeIndex = 0; data.elapsed = 0 }
  else if (type === 'boulder_roll') {
    // rows of boulders burst out of the floor and roll across the court: stand in a gap, or behind a stone
    const gm = g.golem, across = !!gm && gm.split === 2, n = g.bossDesperate ? 5 : g.bossEnraged ? 4 : 3
    const pv = gm?.pVel ?? v(0, 0), pred = v(clamp(p.pos.x + pv.x * 0.45, 60, WW - 60), clamp(p.pos.y + pv.y * 0.45, 60, WH - 60))
    const a0 = across ? (gm!.axis === 'x' ? (gm!.pSide > 0 ? 0 : Math.PI) : (gm!.pSide > 0 ? Math.PI / 2 : -Math.PI / 2)) : angle
    const dir = v(Math.cos(a0), Math.sin(a0)), perp = v(-dir.y, dir.x)
    const o0 = across ? golemLip(g, gm!.axis === 'x' ? pred.y : pred.x, 6) : v(b.pos.x + dir.x * 230, b.pos.y + dir.y * 230)
    const s0 = (pred.x - o0.x) * perp.x + (pred.y - o0.y) * perp.y + rnd(-50, 50), gap = 150
    const lanes: { o: V2; a: number }[] = []
    for (let i = 0; i < n; i++) { const sc = s0 + (i - (n - 1) / 2) * gap; lanes.push({ o: v(o0.x + perp.x * sc, o0.y + perp.y * sc), a: a0 }) }
    // length to the arena wall along the lane
    const ray = (o: V2) => Math.min(dir.x > 0.01 ? (WW - 24 - o.x) / dir.x : dir.x < -0.01 ? (24 - o.x) / dir.x : 1e9, dir.y > 0.01 ? (WH - 24 - o.y) / dir.y : dir.y < -0.01 ? (24 - o.y) / dir.y : 1e9)
    data.lanes = lanes.filter(ln => ln.o.x > 10 && ln.o.x < WW - 10 && ln.o.y > 10 && ln.o.y < WH - 10); data.len = Math.max(200, ...data.lanes.map(ln => ray(ln.o))); data.dmg = 34; data.angle = a0
    if (!data.lanes.length) data.lanes = [{ o: v(clamp(o0.x, 20, WW - 20), clamp(o0.y, 20, WH - 20)), a: a0 }]
  }
  else if (type === 'lip_crush') {
    // the lip near you gives way: a strip of the ground beside the chasm crumbles
    const gm = g.golem!, along = gm.axis === 'x' ? p.pos.y : p.pos.x, span = gm.axis === 'x' ? WH : WW
    data.count = clamp(along, 230, span - 230); data.coneRange = 230; data.radius = 160; data.dmg = 34
  }
  else if (type === 'ground_pound') { data.dmg = 34; data.radius = 230; data.count = g.bossDesperate ? 18 : g.bossEnraged ? 16 : 14; data.projSpeed = 260; data.targetPos = { ...b.pos } }
  else if (type === 'fist_slam') { data.dmg = 38; data.coneAngle = 110 * Math.PI / 180; data.coneRange = 255; data.angle = angle }
  else if (type === 'rock_spray') { data.dmg = 13; data.count = g.bossDesperate ? 13 : g.bossEnraged ? 11 : 9; data.projSpeed = 330; data.angle = angle }
  else if (type === 'fissure') { data.dmg = 28; data.angle = angle }
  else if (type === 'golem_charge') { data.dmg = 36; data.angle = angle; data.traveled = 0 }
  // ── HOLLOW KING ──
  else if (type === 'king_blow') { data.dmg = 34; data.coneAngle = 120 * Math.PI / 180; data.coneRange = 240; data.angle = angle }
  else if (type === 'rampart_break') {
    const bo = coverBoulder(g)
    if (bo) { data.targetPos = { ...bo.pos }; data.radius = bo.r + 85; data.count = bo.id } else { data.radius = 130; data.count = 0 }
    data.dmg = 30
  }
  else if (type === 'crown_slam') { data.dmg = 32; data.radius = 220; data.targetPos = { ...b.pos }; data.count = g.bossDesperate ? 3 : 2 }
  else if (type === 'royal_lance') { data.dmg = 28; data.angle = angle }
  else if (type === 'scepter_rain') {
    const n = g.bossDesperate ? 7 : g.bossEnraged ? 6 : 5, ts: V2[] = [v(p.pos.x, p.pos.y)]
    for (let i = 1; i < n; i++) ts.push(v(clamp(p.pos.x + rnd(-240, 240), 60, WW - 60), clamp(p.pos.y + rnd(-240, 240), 60, WH - 60)))
    data.targets = ts; data.radius = 66; data.dmg = 24
  }
  else if (type === 'king_charge') { data.dmg = 34; data.angle = angle; data.traveled = 0 }
  // ── THE HUNTER (your own abilities) ──
  else if (g.mirror && type.startsWith('m_')) {
    if (type === 'm_power') { data.angle = angle; data.dmg = mirrorDmg(g, 38) }
    else if (type === 'm_rain') { const pv = p.targetPos ? v((p.targetPos.x - p.pos.x) * 0.5, (p.targetPos.y - p.pos.y) * 0.5) : v(0, 0), ts: V2[] = [v(p.pos.x, p.pos.y), v(clamp(p.pos.x + pv.x * 0.7, 60, WW - 60), clamp(p.pos.y + pv.y * 0.7, 60, WH - 60)), v(clamp(p.pos.x + rnd(-150, 150), 60, WW - 60), clamp(p.pos.y + rnd(-150, 150), 60, WH - 60))]; data.targets = ts; data.radius = 72; data.dmg = mirrorDmg(g, 26) }
    else if (type === 'm_slam') { data.targetPos = { ...b.pos }; data.radius = 150; data.dmg = mirrorDmg(g, 30) }
    else if (type === 'm_charge') { data.angle = angle; data.traveled = 0; data.dmg = mirrorDmg(g, 30) }
    else if (type === 'm_whirl') { data.duration = 3; data.elapsed = 0; data.dmg = mirrorDmg(g, 12) }
    else if (type === 'm_bolt') { data.angle = angle; data.dmg = mirrorDmg(g, 28) }
    else if (type === 'm_surge') { data.targetPos = { ...p.pos }; data.radius = 140; data.dmg = mirrorDmg(g, 26) }
    else if (type === 'm_meteor') { data.targetPos = { ...p.pos }; data.radius = 115; data.dmg = mirrorDmg(g, 55) }
    g.mirror.face = angle
  }
  g.bossAttack = { type, telegraphTime: telegraphs[type] ?? 1.0, elapsed: 0, active: false, data }
  // ── telegraph: audio warning + charge-up burst (readability/fairness) ──
  const BIG_ATTACKS = ['spider_leap', 'venom_burst', 'fire_line', 'flame_wave', 'fire_breath', 'lava_puddle', 'lightning_barrage', 'lava_barrage', 'thunderstorm', 'meteor', 'talon_dive', 'fireball', 'tail_slam', 'dive_bomb', 'spider_charge', 'magma_geyser', 'thunder_cross', 'gale_ring', 'venom_geyser', 'web_burst', 'web_spiral', 'fire_sweep', 'storm_rings', 'frost_breath', 'frost_stomp', 'frost_bite', 'frost_nova', 'icicle_rain', 'glacier_dive', 'boulder_barrage', 'avalanche', 'ground_pound', 'fist_slam', 'fissure', 'golem_charge', 'rock_hail', 'boulder_roll', 'lip_crush', 'soul_lance', 'grave_ring', 'soul_rain', 'warden_cleave', 'axe_chop', 'axe_whirl', 'axe_leap', 'axe_throw', 'axe_quake', 'soul_pyre', 'warden_charge', 'reap_sweep']
  if (BIG_ATTACKS.includes(type)) Sfx.warnBig(); else Sfx.warn()
  const chargeCol = bossId === 0 ? '#B370E0' : bossId === 1 ? '#FF7A1A' : bossId === 4 ? '#ffb347' : bossId === 5 ? '#a58bff' : bossId === 6 ? '#ffd98a' : bossId === 7 && g.mirror ? mirrorTheme(g.mirror).main : '#5fe6ff'
  // Drake gathers its fire at the snout during the wind-up
  const chargeAt = bossId === 1
    ? v(b.pos.x + Math.cos(b.angle) * BOSS_DEFS[1].size * 0.58, b.pos.y + Math.sin(b.angle) * BOSS_DEFS[1].size * 0.58)
    : b.pos
  spawnParticles(g, chargeAt, BIG_ATTACKS.includes(type) ? 16 : 9, chargeCol, 70, (telegraphs[type] ?? 1.0) * 0.7)
}

function resolveBossAttack(g: GS, bossId: BossId, wpn: WeaponDef, gear: GearId[]) {
  const atk = g.bossAttack!, p = g.player, b = g.boss
  const type = atk.type, d = atk.data
  const toPlayer = norm(v(p.pos.x - b.pos.x, p.pos.y - b.pos.y))
  // Drake fires from its snout, not its body centre — anchor projectiles/embers at the mouth tip
  const muzzle = bossId === 1
    ? v(b.pos.x + Math.cos(b.angle) * BOSS_DEFS[1].size * 0.58, b.pos.y + Math.sin(b.angle) * BOSS_DEFS[1].size * 0.58)
    : b.pos

  if (type === 'king_blow') {
    // the King's mace: a wide, heavy blow that hurls you across his court
    const a0 = d.angle ?? 0, half = (d.coneAngle ?? 2.1) / 2, range = d.coneRange ?? 240
    if (dist(p.pos, b.pos) <= range + 14) {
      let df = Math.abs(Math.atan2(p.pos.y - b.pos.y, p.pos.x - b.pos.x) - a0); while (df > Math.PI) df = Math.abs(df - Math.PI * 2)
      if (df <= half) { const hit = p.iframeTimer <= 0 && g.manaShieldTimer <= 0; dealDmgToPlayer(g, d.dmg ?? 34, wpn, gear, toPlayer); if (hit) kingLaunch(g, toPlayer, 1050) }
    }
    for (let k = 0; k < 18; k++) { const a = a0 + rnd(-half, half), dd = rnd(60, range); spawnParticles(g, v(b.pos.x + Math.cos(a) * dd, b.pos.y + Math.sin(a) * dd), 1, k % 3 ? '#ffd98a' : '#ffffff', 100, 0.5) }
    spawnFx(g, 'shock', v(b.pos.x + Math.cos(a0) * range * 0.55, b.pos.y + Math.sin(a0) * range * 0.55), '#ffd98a', 120, 0.4)
    g.screenShake = Math.max(g.screenShake, 0.8); Sfx.slam()
  } else if (type === 'rampart_break') {
    const tp = d.targetPos ?? b.pos, r = d.radius ?? 130
    if (d.count) {
      const i = g.boulders.findIndex(bo => bo.id === d.count)
      if (i >= 0) { const bo = g.boulders[i]; g.boulders.splice(i, 1)
        spawnParticles(g, bo.pos, 36, '#8a7a66', 340); spawnParticles(g, bo.pos, 14, '#ffd98a', 220)
        g.damageNums.push({ id: ++g.nextDmgId, pos: { x: bo.pos.x, y: bo.pos.y - 40 }, val: 0, life: 1.1, maxLife: 1.1, isPlayer: true, vx: 0, text: 'COVER BROKEN' }) }
    }
    if (dist(p.pos, tp) < r) { const hit = p.iframeTimer <= 0 && g.manaShieldTimer <= 0, dir = norm(v(p.pos.x - tp.x, p.pos.y - tp.y)); dealDmgToPlayer(g, d.dmg ?? 30, wpn, gear, dir); if (hit) kingLaunch(g, dir, 700) }
    spawnFx(g, 'shock', { ...tp }, '#ffd98a', r, 0.5); g.screenShake = Math.max(g.screenShake, 0.9); Sfx.explosion(); Sfx.slam()
  } else if (type === 'crown_slam') {
    const r = d.radius ?? 220
    if (dist(p.pos, b.pos) <= r) { const hit = p.iframeTimer <= 0 && g.manaShieldTimer <= 0; dealDmgToPlayer(g, d.dmg ?? 32, wpn, gear, toPlayer); if (hit) kingLaunch(g, toPlayer, 760) }
    for (let i = 0; i < 12; i++) { const a = i / 12 * Math.PI * 2 + g.gtime
      g.projectiles.push({ id: ++g.nextProjId, pos: { ...b.pos }, vel: v(Math.cos(a) * 245, Math.sin(a) * 245), dmg: 12, radius: 9, fromBoss: true, life: 3.4, color: '#ffd98a', isRock: true }) }
    // the floor heaves up: fresh rubble to hide behind (until he breaks it)
    const rubble = g.boulders.filter(bo => bo.life < 1e8).length
    for (let i = 0; i < (d.count ?? 2) && rubble + i < 5; i++) {
      for (let tries = 0; tries < 8; tries++) {
        const a = rnd(0, Math.PI * 2), rr = rnd(300, 430), pos = v(clamp(b.pos.x + Math.cos(a) * rr, 120, WW - 120), clamp(b.pos.y + Math.sin(a) * rr, 260, WH - 100))
        if (dist(pos, p.pos) < 80 || g.boulders.some(bo => dist(bo.pos, pos) < bo.r + 60)) continue
        g.boulders.push({ id: ++g.nextMinionId + 1000, pos, r: 40, life: 30, maxLife: 30, land: 0.35, seed: rnd(0, 9) }); break
      }
    }
    spawnParticles(g, b.pos, 40, '#8a7a66', 340); spawnFx(g, 'shock', { ...b.pos }, '#ffd98a', r, 0.55)
    g.screenShake = Math.max(g.screenShake, 1.0); Sfx.slam(); Sfx.explosion()
  } else if (type === 'royal_lance') {
    const a0 = d.angle ?? 0, dir = v(Math.cos(a0), Math.sin(a0)), len = 950
    const rel = v(p.pos.x - b.pos.x, p.pos.y - b.pos.y), along = rel.x * dir.x + rel.y * dir.y, perp = Math.abs(-rel.x * dir.y + rel.y * dir.x)
    if (along > 0 && along < len && perp < 54 && !stoneBlocks(g, b.pos, p.pos)) { const hit = p.iframeTimer <= 0 && g.manaShieldTimer <= 0; dealDmgToPlayer(g, d.dmg ?? 28, wpn, gear, dir); if (hit) kingLaunch(g, dir, 520) }
    for (let dd = 40; dd <= len; dd += 45) spawnParticles(g, v(b.pos.x + dir.x * dd, b.pos.y + dir.y * dd), 2, dd % 90 ? '#ffd98a' : '#ffffff', 120, 0.5)
    g.screenShake = Math.max(g.screenShake, 0.55); Sfx.zap()
  } else if (type === 'scepter_rain') {
    const r = d.radius ?? 66
    for (const tg of d.targets ?? []) {
      if (dist(p.pos, tg) < r) dealDmgToPlayer(g, d.dmg ?? 24, wpn, gear, norm(v(p.pos.x - tg.x, p.pos.y - tg.y)))
      spawnParticles(g, tg, 12, '#ffd98a', 180); spawnFx(g, 'shock', { ...tg }, '#ffd98a', r, 0.35)
    }
    g.screenShake = Math.max(g.screenShake, 0.5); Sfx.zap()
  } else if (g.mirror && type.startsWith('m_')) {
    // ── the Hunter fires YOUR abilities at you ──
    const m = g.mirror, th = mirrorTheme(m)
    if (type === 'm_power') {
      const a0 = d.angle ?? 0
      g.projectiles.push({ id: ++g.nextProjId, pos: { ...b.pos }, vel: v(Math.cos(a0) * 900, Math.sin(a0) * 900), dmg: d.dmg ?? 38, radius: 11, fromBoss: true, life: 2.0, color: th.main, isPowerShot: true, trail: [] })
      m.flash = { angle: a0, timer: 0.4, maxTimer: 0.4, type: 'power_shot', color: th.main }
      spawnFx(g, 'star', { ...b.pos }, th.main, 30, 0.26, a0); g.screenShake = Math.max(g.screenShake, 0.3); Sfx.powerShot()
    } else if (type === 'm_rain') {
      const r = d.radius ?? 72
      for (const tg of d.targets ?? []) {
        if (dist(p.pos, tg) < r) { dealDmgToPlayer(g, d.dmg ?? 26, wpn, gear, norm(v(p.pos.x - tg.x, p.pos.y - tg.y))); mirrorOnHit(g) }
        hurtKinAt(g, tg, r); spawnParticles(g, tg, 18, th.main, 240, 0.6); spawnFx(g, 'shock', { ...tg }, th.main, r, 0.35)
        if (th.zone) spawnZone(g, { ...tg }, th.zone, 46, 8, 1.6)
      }
      g.screenShake = Math.max(g.screenShake, 0.45); Sfx.rainArrows()
    } else if (type === 'm_slam') {
      const r = d.radius ?? 150
      if (dist(p.pos, b.pos) < r) { dealDmgToPlayer(g, d.dmg ?? 30, wpn, gear, toPlayer); mirrorOnHit(g) }
      hurtKinAt(g, b.pos, r); spawnParticles(g, b.pos, 30, th.particle, 300); spawnFx(g, 'shock', { ...b.pos }, th.main, r, 0.5)
      m.flash = { angle: m.face, timer: 0.3, maxTimer: 0.3, type: 'slam', color: th.main }
      g.screenShake = Math.max(g.screenShake, 0.8); Sfx.slam()
    } else if (type === 'm_bolt') {
      const a0 = d.angle ?? 0, fire = m.gear.includes('fire_staff')
      g.projectiles.push({ id: ++g.nextProjId, pos: { ...b.pos }, vel: v(Math.cos(a0) * 540, Math.sin(a0) * 540), dmg: d.dmg ?? 28, radius: fire ? 14 : 11, fromBoss: true, life: 2.6, color: th.main, isArcane: !fire, isFireball: fire, trail: [] })
      m.mage = 0.6; spawnFx(g, 'rune', { ...b.pos }, th.main, 34, 0.4); Sfx.cast()
    } else if (type === 'm_surge') {
      // Arcane Surge: blink onto the marked spot and detonate
      const tp = d.targetPos ?? p.pos, r = d.radius ?? 140
      spawnParticles(g, b.pos, 18, th.main, 200)
      b.pos.x = clamp(tp.x, 40, WW - 40); b.pos.y = clamp(tp.y, 40, WH - 40); pushOutOfStones(g, b.pos, 18)
      if (dist(p.pos, tp) < r) { dealDmgToPlayer(g, d.dmg ?? 26, wpn, gear, norm(v(p.pos.x - tp.x, p.pos.y - tp.y))); mirrorOnHit(g) }
      hurtKinAt(g, tp, r); spawnFx(g, 'nova', { ...tp }, th.main, r, 0.45); spawnParticles(g, tp, 26, th.accent, 280)
      g.screenShake = Math.max(g.screenShake, 0.6); Sfx.blink()
    } else if (type === 'm_meteor') {
      const tp = d.targetPos ?? p.pos, r = d.radius ?? 115
      if (dist(p.pos, tp) < r) { dealDmgToPlayer(g, d.dmg ?? 55, wpn, gear, norm(v(p.pos.x - tp.x, p.pos.y - tp.y))); mirrorOnHit(g) }
      hurtKinAt(g, tp, r); spawnZone(g, tp, 'fire', 80, 14, 2.8)
      spawnParticles(g, tp, 34, '#FF4500', 360, 0.9); spawnParticles(g, tp, 16, '#FFD24A', 230)
      spawnFx(g, 'shock', { ...tp }, '#FF6A1A', 150, 0.55); g.screenShake = Math.max(g.screenShake, 1.0); Sfx.meteorImpact()
    }
  } else if (type === 'soul_lance') {
    // Warden: a spectral lance hurled down a lane
    const a0 = d.angle ?? 0, dir = v(Math.cos(a0), Math.sin(a0)), len = 950
    const rel = v(p.pos.x - b.pos.x, p.pos.y - b.pos.y), along = rel.x * dir.x + rel.y * dir.y, perp = Math.abs(-rel.x * dir.y + rel.y * dir.x)
    if (along > 0 && along < len && perp < 54) dealDmgToPlayer(g, d.dmg ?? 30, wpn, gear, v(-dir.y, dir.x))
    for (let dd = 40; dd <= len; dd += 45) spawnParticles(g, v(b.pos.x + dir.x * dd, b.pos.y + dir.y * dd), 2, dd % 90 ? '#b9a6ff' : '#ffffff', 120, 0.5)
    g.screenShake = Math.max(g.screenShake, 0.55); Sfx.zap()
  } else if (type === 'grave_ring') {
    const r = d.radius ?? 165
    if (dist(p.pos, b.pos) <= r) dealDmgToPlayer(g, d.dmg ?? 28, wpn, gear, toPlayer)
    const count = d.count ?? 16
    for (let i = 0; i < count; i++) { const a = i / count * Math.PI * 2 + g.gtime
      g.projectiles.push({ id: ++g.nextProjId, pos: { ...b.pos }, vel: v(Math.cos(a) * (d.projSpeed ?? 250), Math.sin(a) * (d.projSpeed ?? 250)), dmg: 12, radius: 8, fromBoss: true, life: 4.0, color: '#b9a6ff', isArcane: true }) }
    spawnParticles(g, b.pos, 30, '#b9a6ff', 300); spawnFx(g, 'shock', { ...b.pos }, '#b9a6ff', r, 0.5); g.screenShake = Math.max(g.screenShake, 0.7); Sfx.explosion()
  } else if (type === 'soul_rain') {
    const r = d.radius ?? 64
    for (const tg of d.targets ?? []) {
      if (dist(p.pos, tg) < r) dealDmgToPlayer(g, d.dmg ?? 22, wpn, gear, norm(v(p.pos.x - tg.x, p.pos.y - tg.y)))
      spawnParticles(g, tg, 12, '#b9a6ff', 180); spawnFx(g, 'shock', { ...tg }, '#b9a6ff', r, 0.35)
    }
    g.screenShake = Math.max(g.screenShake, 0.5); Sfx.zap()
  } else if (type === 'warden_cleave' || type === 'axe_chop' || type === 'reap_sweep') {
    if (g.warden) { g.warden.swing = 0.35; g.warden.swingK = type === 'reap_sweep' ? 1 : 0 }
    const a0 = d.angle ?? 0, half = (d.coneAngle ?? 2.2) / 2, range = d.coneRange ?? 240
    if (dist(p.pos, b.pos) <= range + 14) {
      let df = Math.abs(Math.atan2(p.pos.y - b.pos.y, p.pos.x - b.pos.x) - a0); while (df > Math.PI) df = Math.abs(df - Math.PI * 2)
      if (df <= half) dealDmgToPlayer(g, d.dmg ?? 40, wpn, gear, toPlayer)
    }
    for (let k = 0; k < 16; k++) { const a = a0 + rnd(-half, half), dd = rnd(60, range); spawnParticles(g, v(b.pos.x + Math.cos(a) * dd, b.pos.y + Math.sin(a) * dd), 1, '#b9a6ff', 90, 0.5) }
    if (type === 'reap_sweep') for (const sd of [-1, 1]) {   // the backhand flings two soul-cuts off the edges of the arc
      const a = a0 + sd * half * 0.9
      g.projectiles.push({ id: ++g.nextProjId, pos: { ...b.pos }, vel: v(Math.cos(a) * 330, Math.sin(a) * 330), dmg: 14, radius: 9, fromBoss: true, life: 3.0, color: '#b9a6ff', isArcane: true })
    }
    g.screenShake = Math.max(g.screenShake, type === 'warden_cleave' ? 0.6 : 0.7); Sfx.slam()
  } else if (type === 'axe_whirl') {
    // a full spin of the halberd: everything close is struck and thrown back
    if (g.warden) { g.warden.swing = 0.45; g.warden.swingK = 2 }
    const c = d.targetPos ?? b.pos, r = d.radius ?? 235
    if (dist(p.pos, c) <= r) { dealDmgToPlayer(g, d.dmg ?? 34, wpn, gear, toPlayer); if (!gear.includes('stone_heart') && !gear.includes('warden_aegis')) p.knockbackVel = v(toPlayer.x * 380, toPlayer.y * 380) }
    for (let k = 0; k < 22; k++) { const a = k / 22 * Math.PI * 2, dd = r * rnd(0.5, 1); spawnParticles(g, v(c.x + Math.cos(a) * dd, c.y + Math.sin(a) * dd), 1, '#b9a6ff', 140, 0.5) }
    spawnFx(g, 'shock', { ...c }, '#b9a6ff', r, 0.5); g.screenShake = Math.max(g.screenShake, 0.8); Sfx.slam()
  } else if (type === 'axe_leap') {
    // he vaults across the court and lands where you stood
    if (g.warden) { g.warden.swing = 0.35; g.warden.swingK = 0 }
    const tp = d.targetPos ?? p.pos, r = d.radius ?? 150, from = { ...b.pos }
    for (let k = 1; k <= 8; k++) spawnParticles(g, v(from.x + (tp.x - from.x) * k / 8, from.y + (tp.y - from.y) * k / 8), 2, '#b9a6ff', 100, 0.45)
    b.pos.x = tp.x; b.pos.y = tp.y; pushOutOfStones(g, b.pos, BOSS_DEFS[5].size * 0.7)
    if (dist(p.pos, b.pos) <= r) { dealDmgToPlayer(g, d.dmg ?? 42, wpn, gear, toPlayer); if (!gear.includes('stone_heart') && !gear.includes('warden_aegis')) p.knockbackVel = v(toPlayer.x * 340, toPlayer.y * 340) }
    spawnParticles(g, b.pos, 30, '#9a98ac', 300); spawnFx(g, 'shock', { ...b.pos }, '#b9a6ff', r, 0.5); g.screenShake = Math.max(g.screenShake, 1.0); Sfx.slam(); Sfx.explosion()
  } else if (type === 'axe_throw') {
    // the axe is hurled down a lane — and comes back the same way
    if (g.warden) { g.warden.swing = 0.35; g.warden.swingK = 0 }
    const a0 = d.angle ?? 0, dir = v(Math.cos(a0), Math.sin(a0)), len = d.coneRange ?? 720
    const rel = v(p.pos.x - b.pos.x, p.pos.y - b.pos.y), along = rel.x * dir.x + rel.y * dir.y, perp = Math.abs(-rel.x * dir.y + rel.y * dir.x)
    if (along > 0 && along < len && perp < 46) dealDmgToPlayer(g, d.dmg ?? 30, wpn, gear, v(-dir.y, dir.x))
    for (let dd = 40; dd <= len; dd += 40) spawnParticles(g, v(b.pos.x + dir.x * dd, b.pos.y + dir.y * dd), 2, dd % 80 ? '#b9a6ff' : '#ffffff', 120, 0.5)
    if (g.warden) g.warden.echoes.push({ t: 0.9, o: { ...b.pos }, a: a0, len, dmg: Math.round((d.dmg ?? 30) * 0.75) })
    g.screenShake = Math.max(g.screenShake, 0.45); Sfx.zap()
  } else if (type === 'axe_quake') {
    // the axe driven into the flagstones — a fan of spirit-force tears across the floor
    if (g.warden) { g.warden.swing = 0.35; g.warden.swingK = 0 }
    const a0 = d.angle ?? 0, n = d.count ?? 5
    for (let i = 0; i < n; i++) { const a = a0 + (i - (n - 1) / 2) * 0.3
      g.projectiles.push({ id: ++g.nextProjId, pos: { ...b.pos }, vel: v(Math.cos(a) * (d.projSpeed ?? 340), Math.sin(a) * (d.projSpeed ?? 340)), dmg: d.dmg ?? 18, radius: 10, fromBoss: true, life: 3.2, color: '#b9a6ff', isArcane: true }) }
    spawnParticles(g, b.pos, 22, '#9a98ac', 260); spawnFx(g, 'shock', { ...b.pos }, '#b9a6ff', 120, 0.4); g.screenShake = Math.max(g.screenShake, 0.7); Sfx.slam()
  } else if (type === 'soul_pyre') {
    // spirit-fire erupts in a ring around you and burns on
    const r = d.radius ?? 78
    for (const tg of d.targets ?? []) {
      if (dist(p.pos, tg) < r) dealDmgToPlayer(g, d.dmg ?? 20, wpn, gear, norm(v(p.pos.x - tg.x, p.pos.y - tg.y)))
      spawnZone(g, tg, 'soul', r, 10, 5); spawnParticles(g, tg, 14, '#b9a6ff', 190); spawnFx(g, 'shock', { ...tg }, '#b9a6ff', r, 0.4)
    }
    g.screenShake = Math.max(g.screenShake, 0.5); Sfx.explosion()
  } else if (type === 'boulder_roll') {
    for (const ln of d.lanes ?? []) {
      const dir = v(Math.cos(ln.a), Math.sin(ln.a))
      g.rolls.push({ pos: { ...ln.o }, vel: v(dir.x * 410, dir.y * 410), r: 40, dmg: d.dmg ?? 34, hit: false, spin: rnd(0, 6), seed: Math.random() * 1000, life: (d.len ?? 1500) / 410 + 0.4 })
      spawnParticles(g, ln.o, 16, '#8a7050', 230, 0.7); spawnFx(g, 'shock', { ...ln.o }, '#c9a878', 70, 0.35)
    }
    g.screenShake = Math.max(g.screenShake, 0.8); Sfx.slam(); Sfx.explosion()
  } else if (type === 'lip_crush') {
    const gm = g.golem!, c = d.count ?? 0, L = d.coneRange ?? 230, D = d.radius ?? 160
    const ax = gm.axis === 'x', along = ax ? p.pos.y : p.pos.x, depth = (ax ? p.pos.x - gm.at : p.pos.y - gm.at) * gm.pSide - gm.half
    if (Math.abs(along - c) < L && depth < D) {
      const kd = v(ax ? gm.pSide : 0, ax ? 0 : gm.pSide)
      dealDmgToPlayer(g, d.dmg ?? 34, wpn, gear, kd)
      if (!gear.includes('stone_heart')) p.knockbackVel = v(kd.x * 360, kd.y * 360)
    }
    for (let i = 0; i < 5; i++) { const u = c - L + (i + 0.5) * (2 * L / 5); spawnZone(g, golemLip(g, u, D * 0.5), 'quake', 62, 15, 4.0) }
    for (let i = 0; i < 26; i++) spawnParticles(g, golemLip(g, c + rnd(-L, L), rnd(0, D)), 2, i % 3 ? '#8a7050' : '#3a2c1c', 220, 0.8)
    spawnFx(g, 'shock', golemLip(g, c, D * 0.5), '#ffb347', 150, 0.45); g.screenShake = Math.max(g.screenShake, 0.9); Sfx.explosion(); Sfx.slam()
  } else if (type === 'ground_pound') {
    // Golem: both fists into the ground — a crushing ring, flying rubble, cracked earth
    const r = d.radius ?? 230
    if (dist(p.pos, b.pos) <= r) { dealDmgToPlayer(g, d.dmg ?? 34, wpn, gear, toPlayer); if (!gear.includes('stone_heart')) p.knockbackVel = v(toPlayer.x * 320, toPlayer.y * 320) }
    const count = d.count ?? 12
    for (let i = 0; i < count; i++) { const a = i / count * Math.PI * 2 + g.gtime
      g.projectiles.push({ id: ++g.nextProjId, pos: { ...b.pos }, vel: v(Math.cos(a) * (d.projSpeed ?? 260), Math.sin(a) * (d.projSpeed ?? 260)), dmg: 14, radius: 10, fromBoss: true, life: 3.4, color: '#a88a64', isRock: true }) }
    for (let i = 0; i < 8; i++) { const a = i / 8 * Math.PI * 2; spawnZone(g, v(clamp(b.pos.x + Math.cos(a) * r * 0.78, 80, WW - 80), clamp(b.pos.y + Math.sin(a) * r * 0.78, 80, WH - 80)), 'quake', 50, 14, 1.8) }
    golemSkyRocks(g, g.bossDesperate ? 9 : g.bossEnraged ? 8 : 6, b.pos, 430, 18, 0.9, 0.14)   // the quarry ceiling comes down behind the shockwave
    spawnParticles(g, b.pos, 40, '#8a7050', 340); spawnParticles(g, b.pos, 16, '#d9b98a', 220)
    spawnFx(g, 'shock', { ...b.pos }, '#c9a878', r, 0.55); g.screenShake = Math.max(g.screenShake, 0.95); Sfx.slam(); Sfx.explosion()
  } else if (type === 'fist_slam') {
    const a0 = d.angle ?? 0, half = (d.coneAngle ?? 1.9) / 2, range = d.coneRange ?? 255
    if (dist(p.pos, b.pos) <= range + 14) {
      let df = Math.abs(Math.atan2(p.pos.y - b.pos.y, p.pos.x - b.pos.x) - a0); while (df > Math.PI) df = Math.abs(df - Math.PI * 2)
      if (df <= half) { dealDmgToPlayer(g, d.dmg ?? 38, wpn, gear, toPlayer); if (!gear.includes('stone_heart')) p.knockbackVel = v(toPlayer.x * 300, toPlayer.y * 300) }
    }
    for (let k = 0; k < 18; k++) { const a = a0 + rnd(-half, half), dd = rnd(60, range); spawnParticles(g, v(b.pos.x + Math.cos(a) * dd, b.pos.y + Math.sin(a) * dd), 1, ['#8a7050', '#c9a878', '#5a4630'][rndI(0, 2)], 90, 0.6) }
    for (const da of [-0.34, 0, 0.34]) g.projectiles.push({ id: ++g.nextProjId, pos: { ...b.pos }, vel: v(Math.cos(a0 + da) * 320, Math.sin(a0 + da) * 320), dmg: 12, radius: 10, fromBoss: true, life: 3.2, color: '#a88a64', isRock: true })   // shards fly off the blow
    golemSkyRocks(g, 2, v(p.pos.x + (g.golem?.pVel.x ?? 0) * 0.5, p.pos.y + (g.golem?.pVel.y ?? 0) * 0.5), 60, 16, 0.85, 0.3, 46)
    const fp = v(b.pos.x + Math.cos(a0) * range * 0.6, b.pos.y + Math.sin(a0) * range * 0.6)
    spawnFx(g, 'shock', fp, '#c9a878', 110, 0.4); g.screenShake = Math.max(g.screenShake, 0.75); Sfx.slam()
  } else if (type === 'rock_spray') {
    const count = d.count ?? 7, baseA = d.angle ?? Math.atan2(p.pos.y - b.pos.y, p.pos.x - b.pos.x)
    for (let i = 0; i < count; i++) { const a = baseA + (i - (count - 1) / 2) * 0.22, sp = (d.projSpeed ?? 330) * (i % 2 ? 0.78 : 1)   // alternate fast and slow rocks so the volley arrives in two waves
      g.projectiles.push({ id: ++g.nextProjId, pos: { ...b.pos }, vel: v(Math.cos(a) * sp, Math.sin(a) * sp), dmg: d.dmg ?? 13, radius: i % 2 ? 12 : 10, fromBoss: true, life: 4.4, color: '#a88a64', isRock: true }) }
    spawnParticles(g, b.pos, 14, '#8a7050', 200); Sfx.shot()
  } else if (type === 'fissure') {
    // a rift tears through the ground toward the hunter and keeps grinding for a moment
    const a0 = d.angle ?? 0, dir = v(Math.cos(a0), Math.sin(a0)), len = 950
    const rel = v(p.pos.x - b.pos.x, p.pos.y - b.pos.y), along = rel.x * dir.x + rel.y * dir.y, perp = Math.abs(-rel.x * dir.y + rel.y * dir.x)
    if (along > 0 && along < len && perp < 54) dealDmgToPlayer(g, d.dmg ?? 28, wpn, gear, v(-dir.y, dir.x))
    for (let dd = 60; dd <= len; dd += 50) {
      const zx = b.pos.x + dir.x * dd, zy = b.pos.y + dir.y * dd
      if (zx < 40 || zx > WW - 40 || zy < 40 || zy > WH - 40) break
      spawnZone(g, v(zx, zy), 'quake', 44, 20, 2.4)
      if ((dd / 50) % 2 === 0) spawnParticles(g, v(zx, zy), 5, '#8a7050', 150, 0.6)
    }
    for (let i = 0; i < 5; i++) { const dd = 220 + i * 150, px = -dir.y, py = dir.x, sd = (i % 2 ? 1 : -1) * rnd(50, 110)   // rocks heave up out of the rift
      const tp = v(clamp(b.pos.x + dir.x * dd + px * sd, 70, WW - 70), clamp(b.pos.y + dir.y * dd + py * sd, 70, WH - 70)); if (g.golem?.split === 2 && golemInChasm(g, tp, 40)) continue
      g.rocks.push({ pos: tp, t: 0.7 + i * 0.16, maxT: 0.7 + i * 0.16, r: 48, dmg: 18, boulder: false, seed: Math.random() * 1000 }) }
    g.screenShake = Math.max(g.screenShake, 0.75); Sfx.explosion()
  } else if (type === 'venom_spit' || type === 'ember_barrage' || type === 'ice_shards') {
    const count = d.count ?? 3
    const baseAngle = Math.atan2(p.pos.y - muzzle.y, p.pos.x - muzzle.x)
    const ice = type === 'ice_shards'
    for (let i = 0; i < count; i++) {
      const spread = (i - (count - 1) / 2) * 0.28
      const a = baseAngle + spread
      const color = type === 'venom_spit' ? '#8E44AD' : ice ? '#9fe8ff' : '#E67E22'
      g.projectiles.push({ id: ++g.nextProjId, pos: { ...muzzle }, vel: v(Math.cos(a) * (d.projSpeed ?? 250), Math.sin(a) * (d.projSpeed ?? 250)), dmg: d.dmg ?? 22, radius: ice ? 11 : 9, fromBoss: true, life: 5.0, color, isIce: ice, trail: ice ? [] : undefined })
    }
    if (type === 'ember_barrage') spawnParticles(g, muzzle, 14, '#FF7700', 150)
    if (ice) { spawnParticles(g, b.pos, 16, '#cfe9ff', 200); spawnParticles(g, b.pos, 8, '#FFFFFF', 130, 0.4); Sfx.shot() }
  } else if (type === 'frost_nova') {
    // Frost Wyrm: a sweeping double-ring blizzard of icicles — thread the shifting gaps
    const count = d.count ?? 14, sp = d.projSpeed ?? 250, off = g.gtime
    for (let i = 0; i < count; i++) { const a = off + i / count * Math.PI * 2
      g.projectiles.push({ id: ++g.nextProjId, pos: { ...b.pos }, vel: v(Math.cos(a) * sp, Math.sin(a) * sp), dmg: d.dmg ?? 10, radius: 10, fromBoss: true, life: 5.0, color: '#9fe8ff', isIce: true, trail: [] }) }
    const inner = Math.round(count * 0.65)
    for (let i = 0; i < inner; i++) { const a = off + Math.PI / count + i / inner * Math.PI * 2
      g.projectiles.push({ id: ++g.nextProjId, pos: { ...b.pos }, vel: v(Math.cos(a) * sp * 0.62, Math.sin(a) * sp * 0.62), dmg: d.dmg ?? 10, radius: 9, fromBoss: true, life: 5.0, color: '#bfe9f7', isIce: true, trail: [] }) }
    spawnParticles(g, b.pos, 30, '#cfe9ff', 260); spawnParticles(g, b.pos, 16, '#FFFFFF', 170)
    spawnFx(g, 'shock', { ...b.pos }, '#7fd4ff', 130, 0.4); g.screenShake = Math.max(g.screenShake, 0.5); Sfx.shot()
  } else if (type === 'frost_stomp') {
    // Frost Wyrm: a huge frost shockwave that flings a ring of ice shards + freezes the rim
    const r = d.radius ?? 210
    if (dist(p.pos, b.pos) <= r) { dealDmgToPlayer(g, d.dmg ?? 24, wpn, gear, toPlayer); p.slowTimer = Math.max(p.slowTimer, 2.2) }
    const count = d.count ?? 13
    for (let i = 0; i < count; i++) { const a = i / count * Math.PI * 2 + g.gtime
      g.projectiles.push({ id: ++g.nextProjId, pos: { ...b.pos }, vel: v(Math.cos(a) * (d.projSpeed ?? 245), Math.sin(a) * (d.projSpeed ?? 245)), dmg: Math.round((d.dmg ?? 24) * 0.5), radius: 9, fromBoss: true, life: 4.2, color: '#9fe8ff', isIce: true, trail: [] }) }
    // a ring of frozen ground at the shockwave's edge (cosmetic + slow)
    for (let i = 0; i < 8; i++) { const a = i / 8 * Math.PI * 2; spawnZone(g, v(clamp(b.pos.x + Math.cos(a) * r * 0.8, 80, WW - 80), clamp(b.pos.y + Math.sin(a) * r * 0.8, 80, WH - 80)), 'ice', 56, 0, 2.0) }
    spawnParticles(g, b.pos, 44, '#cfe9ff', 340); spawnParticles(g, b.pos, 18, '#FFFFFF', 220)
    spawnFx(g, 'shock', { ...b.pos }, '#7fd4ff', r, 0.55); spawnFx(g, 'nova', { ...b.pos }, '#e8f7ff', r * 0.5, 0.3); g.screenShake = Math.max(g.screenShake, 0.85); Sfx.slam()
  } else if (type === 'icicle_rain') {
    // Frost Wyrm: a heavy scatter of crashing ice patches around the player — keep moving
    for (let i = 0; i < (d.count ?? 5); i++) {
      const tx = clamp(p.pos.x + rnd(-260, 260), 90, WW - 90), ty = clamp(p.pos.y + rnd(-260, 260), 90, WH - 90)
      spawnZone(g, v(tx, ty), 'ice', 76, 13, 4.0)
      spawnParticles(g, v(tx, ty), 18, '#9fe8ff', 240, 0.8); spawnParticles(g, v(tx, ty), 8, '#FFFFFF', 150, 0.5)
      spawnFx(g, 'star', v(tx, ty), '#cfeeff', 34, 0.3, rnd(0, 6.28))
    }
    g.screenShake = Math.max(g.screenShake, 0.5); Sfx.slam()
  } else if (type === 'web_shot') {
    g.projectiles.push({ id: ++g.nextProjId, pos: { ...b.pos }, vel: v(toPlayer.x * (d.projSpeed ?? 160), toPlayer.y * (d.projSpeed ?? 160)), dmg: d.dmg ?? 16, radius: 11, fromBoss: true, life: 6.0, color: '#8E44AD' })
    Sfx.webShot()
  } else if (type === 'fireball') {
    // Drake: slow aimed fireballs that explode into a lingering fire pool on impact
    const count = d.count ?? 2, baseA = d.angle ?? Math.atan2(p.pos.y - muzzle.y, p.pos.x - muzzle.x)
    for (let i = 0; i < count; i++) {
      const a = baseA + (i - (count - 1) / 2) * 0.16
      g.projectiles.push({ id: ++g.nextProjId, pos: { ...muzzle }, vel: v(Math.cos(a) * (d.projSpeed ?? 235), Math.sin(a) * (d.projSpeed ?? 235)), dmg: d.dmg ?? 22, radius: 14, fromBoss: true, life: 3.2, color: '#FF6600', isFireball: true, aoe: 70, trail: [] })
    }
    spawnParticles(g, muzzle, 12, '#FF7700', 150)
  } else if (type === 'wind_blade') {
    // Griffin: a fan of fast crescent wind blades — sidestep the gaps
    const count = d.count ?? 5, baseA = d.angle ?? Math.atan2(p.pos.y - b.pos.y, p.pos.x - b.pos.x)
    for (let i = 0; i < count; i++) {
      const a = baseA + (i - (count - 1) / 2) * 0.20
      g.projectiles.push({ id: ++g.nextProjId, pos: { ...b.pos }, vel: v(Math.cos(a) * (d.projSpeed ?? 330), Math.sin(a) * (d.projSpeed ?? 330)), dmg: d.dmg ?? 16, radius: 9, fromBoss: true, life: 4.0, color: '#bfe4ff', isFeather: true, trail: [] })
    }
    Sfx.gust()
  } else if (type === 'tail_slam') {
    // Drake: heavy radial slam around her body — knockback + scattered embers
    const r = d.radius ?? 200
    if (dist(p.pos, b.pos) <= r) { dealDmgToPlayer(g, d.dmg ?? 34, wpn, gear, toPlayer); p.knockbackVel = v(toPlayer.x * 300, toPlayer.y * 300) }
    for (let i = 0; i < 6; i++) { const a = i / 6 * Math.PI * 2; spawnZone(g, v(clamp(b.pos.x + Math.cos(a) * r * 0.7, 80, WW - 80), clamp(b.pos.y + Math.sin(a) * r * 0.7, 80, WH - 80)), 'fire', 50, 12, 2.5) }
    spawnParticles(g, b.pos, 30, '#FF6600', 320); g.screenShake = Math.max(g.screenShake, 0.8)
  } else if (type === 'dive_bomb' || type === 'glacier_dive') {
    // a targeted crashing strike — walk out of the marked zone
    const target = d.targetPos!, r = d.radius ?? 130, ice = type === 'glacier_dive'
    if (dist(p.pos, target) <= r) { dealDmgToPlayer(g, d.dmg ?? 36, wpn, gear, norm(v(p.pos.x - target.x, p.pos.y - target.y))); if (ice) p.slowTimer = Math.max(p.slowTimer, 2.4) }
    spawnParticles(g, target, ice ? 40 : 26, ice ? '#9fe8ff' : '#5fe6ff', ice ? 340 : 280)
    if (ice) {
      spawnParticles(g, target, 16, '#FFFFFF', 220); spawnZone(g, { ...target }, 'ice', 96, 12, 3.2)
      // a ring of ice shards bursts out from the impact
      for (let i = 0; i < 10; i++) { const a = i / 10 * Math.PI * 2; g.projectiles.push({ id: ++g.nextProjId, pos: { ...target }, vel: v(Math.cos(a) * 230, Math.sin(a) * 230), dmg: Math.round((d.dmg ?? 30) * 0.4), radius: 9, fromBoss: true, life: 3.4, color: '#9fe8ff', isIce: true, trail: [] }) }
      spawnFx(g, 'shock', { ...target }, '#7fd4ff', r, 0.55); spawnFx(g, 'nova', { ...target }, '#e8f7ff', r * 0.6, 0.32)
    }
    g.screenShake = Math.max(g.screenShake, ice ? 0.8 : 0.55); Sfx.slam()
  } else if (type === 'magma_geyser') {
    // Drake: a ring of lava geysers erupts around the player — sprint to the centre or out of the band
    const target = d.targetPos!, r = d.radius ?? 122
    for (let i = 0; i < 11; i++) { const a = i / 11 * Math.PI * 2, zx = clamp(target.x + Math.cos(a) * r, 80, WW - 80), zy = clamp(target.y + Math.sin(a) * r, 80, WH - 80)
      spawnZone(g, v(zx, zy), 'fire', 50, 16, 2.6); spawnParticles(g, v(zx, zy), 9, '#FF6600', 220, 0.8) }
    g.screenShake = Math.max(g.screenShake, 0.6); Sfx.explosion()
  } else if (type === 'fire_fan') {
    // Drake: a wide sweeping fan of slow exploding fireballs
    const count = d.count ?? 5, baseA = d.angle ?? Math.atan2(p.pos.y - muzzle.y, p.pos.x - muzzle.x)
    for (let i = 0; i < count; i++) { const a = baseA + (i - (count - 1) / 2) * 0.27
      g.projectiles.push({ id: ++g.nextProjId, pos: { ...muzzle }, vel: v(Math.cos(a) * (d.projSpeed ?? 215), Math.sin(a) * (d.projSpeed ?? 215)), dmg: d.dmg ?? 22, radius: 13, fromBoss: true, life: 3.4, color: '#FF6600', isFireball: true, aoe: 60, trail: [] }) }
    spawnParticles(g, muzzle, 14, '#FF7700', 170); Sfx.fireball()
  } else if (type === 'gale_ring') {
    // Griffin: a full-circle burst of wind blades — thread the gaps
    fireFeatherVolley(g, d.count ?? 11, d.projSpeed ?? 250, d.dmg ?? 16, g.gtime)
    fireFeatherVolley(g, Math.round((d.count ?? 11) / 2), (d.projSpeed ?? 250) * 0.7, d.dmg ?? 16, g.gtime + 0.3)   // inner slower ring
    g.screenShake = Math.max(g.screenShake, 0.45)
  } else if (type === 'thunder_cross') {
    // Griffin: a crackling cross of lightning carves the arena
    const a0 = d.angle ?? 0
    for (const la of [a0, a0 + Math.PI / 2]) for (let i = 0; i < 14; i++) { const t2 = (i / 13) * 2 - 1
      const zx = clamp(b.pos.x + Math.cos(la) * 760 * t2, 80, WW - 80), zy = clamp(b.pos.y + Math.sin(la) * 760 * t2, 80, WH - 80)
      spawnZone(g, v(zx, zy), 'lightning', 52, 18, 3.0); if (i % 3 === 0) spawnParticles(g, v(zx, zy), 4, '#00EEFF', 150, 0.5) }
    g.screenShake = Math.max(g.screenShake, 0.7); Sfx.explosion()
  } else if (type === 'web_burst') {
    // Spider: a full-circle spray of sticky web bolts — thread the gaps or get rooted
    const count = d.count ?? 11, sp = d.projSpeed ?? 205, off = g.gtime
    for (let i = 0; i < count; i++) { const a = off + i / count * Math.PI * 2
      g.projectiles.push({ id: ++g.nextProjId, pos: { ...b.pos }, vel: v(Math.cos(a) * sp, Math.sin(a) * sp), dmg: d.dmg ?? 12, radius: 11, fromBoss: true, life: 5.0, color: '#8E44AD', isWeb: true }) }
    spawnParticles(g, b.pos, 16, '#8E44AD', 170); g.screenShake = Math.max(g.screenShake, 0.4); Sfx.summon()
  } else if (type === 'venom_geyser') {
    // Spider: a ring of venom geysers erupts around the player — flee to the centre or out of the band
    const target = d.targetPos!, r = d.radius ?? 120
    for (let i = 0; i < 11; i++) { const a = i / 11 * Math.PI * 2, zx = clamp(target.x + Math.cos(a) * r, 80, WW - 80), zy = clamp(target.y + Math.sin(a) * r, 80, WH - 80)
      spawnZone(g, v(zx, zy), 'poison', 50, 13, 3.0); spawnParticles(g, v(zx, zy), 9, '#8E44AD', 200, 0.8) }
    g.screenShake = Math.max(g.screenShake, 0.55)
  } else if (type === 'web_wall') {
    // Spider: weaves a wall of sticky web across the arena — slows and chips on contact
    const lineAngle = d.angle ?? 0, lineLen = 760, lineCount = 16
    for (let i = 0; i < lineCount; i++) {
      const t2 = (i / (lineCount - 1)) * 2 - 1
      const zx = clamp(b.pos.x + Math.cos(lineAngle) * lineLen * t2, 80, WW - 80)
      const zy = clamp(b.pos.y + Math.sin(lineAngle) * lineLen * t2, 80, WH - 80)
      spawnZone(g, v(zx, zy), 'web', 50, 8, 4.5)
      if (i % 3 === 0) spawnParticles(g, v(zx, zy), 4, '#8E44AD', 90, 0.6)
    }
  } else if (type === 'spider_charge' || type === 'frost_bite') {
    // a fast lunge along a lane — sidestep out of the path
    const ice = type === 'frost_bite'
    const a = d.angle ?? 0, dirL = v(Math.cos(a), Math.sin(a)), lunge = ice ? 340 : 300, sz = BOSS_DEFS[bossId].size
    const rel = v(p.pos.x - b.pos.x, p.pos.y - b.pos.y)
    const along = rel.x * dirL.x + rel.y * dirL.y
    const perpSigned = -rel.x * dirL.y + rel.y * dirL.x
    if (along > -30 && along < lunge + sz && Math.abs(perpSigned) < sz + 26) {
      const sgn = perpSigned >= 0 ? 1 : -1
      const pushDir = norm(v(-dirL.y * sgn, dirL.x * sgn))
      dealDmgToPlayer(g, d.dmg ?? 30, wpn, gear, pushDir)
      if (wpn.id !== 'sword') p.knockbackVel = v(pushDir.x * 280, pushDir.y * 280)
    }
    const startX = b.pos.x, startY = b.pos.y
    b.pos.x = clamp(b.pos.x + dirL.x * lunge, 90, WW - 90); b.pos.y = clamp(b.pos.y + dirL.y * lunge, 90, WH - 90)
    if (ice) {
      for (let k = 1; k <= 5; k++) { const px = clamp(startX + dirL.x * lunge * (k / 5), 80, WW - 80), py = clamp(startY + dirL.y * lunge * (k / 5), 80, WH - 80)
        spawnZone(g, v(px, py), 'ice', 56, 0, 2.0); spawnParticles(g, v(px, py), 6, '#9fe8ff', 160, 0.5) }   // freezing wake (cosmetic)
      spawnParticles(g, b.pos, 30, '#cfe9ff', 300); spawnParticles(g, b.pos, 12, '#FFFFFF', 200); spawnFx(g, 'shock', { ...b.pos }, '#7fd4ff', 120, 0.45); Sfx.slam()
    } else spawnParticles(g, b.pos, 18, '#8E44AD', 240)
    g.screenShake = Math.max(g.screenShake, ice ? 0.6 : 0.5)
  } else if (type === 'leg_sweep' || type === 'tail_swipe' || type === 'wind_buffet' || type === 'tail_frost') {
    const angle = d.angle ?? 0, halfCone = (d.coneAngle ?? Math.PI) / 2, range = d.coneRange ?? 150
    if (dist(p.pos, b.pos) <= range) {
      const pAngle = Math.atan2(p.pos.y - b.pos.y, p.pos.x - b.pos.x)
      let diff = Math.abs(pAngle - angle); while (diff > Math.PI) diff = Math.abs(diff - Math.PI * 2)
      if (diff <= halfCone) {
        dealDmgToPlayer(g, d.dmg ?? 22, wpn, gear, type === 'wind_buffet' ? toPlayer : undefined)
        if (type === 'wind_buffet' && wpn.id !== 'sword') p.knockbackVel = v(toPlayer.x * 240, toPlayer.y * 240)
        if (type === 'tail_frost') p.slowTimer = Math.max(p.slowTimer, 1.8)
      }
    }
    // tail_frost: a wide arc of ice spray + scattered shards across the swept cone
    if (type === 'tail_frost') {
      for (let k = 0; k < 22; k++) { const a = angle + rnd(-halfCone, halfCone), dd2 = rnd(40, range)
        spawnParticles(g, v(b.pos.x + Math.cos(a) * dd2, b.pos.y + Math.sin(a) * dd2), 1, ['#9fe8ff', '#cfe9ff', '#FFFFFF'][rndI(0, 2)], 70, 0.5) }
      for (let i = 0; i < 5; i++) { const a = angle + (i / 4 - 0.5) * halfCone * 1.6
        g.projectiles.push({ id: ++g.nextProjId, pos: { ...b.pos }, vel: v(Math.cos(a) * 240, Math.sin(a) * 240), dmg: Math.round((d.dmg ?? 26) * 0.45), radius: 9, fromBoss: true, life: 3.2, color: '#9fe8ff', isIce: true, trail: [] }) }
      spawnFx(g, 'shock', { ...b.pos }, '#7fd4ff', range * 0.7, 0.4); g.screenShake = Math.max(g.screenShake, 0.5); Sfx.slam()
    }
  } else if (type === 'toxic_cloud') {
    for (let i = 0; i < (d.count ?? 3); i++) {
      const tx = clamp(b.pos.x + rnd(-300, 300), 100, WW - 100), ty = clamp(b.pos.y + rnd(-250, 250), 100, WH - 100)
      spawnZone(g, v(tx, ty), 'poison', 65, 12, 6.0)
      spawnParticles(g, v(tx, ty), 12, '#8E44AD', 90, 0.9)
    }
  } else if (type === 'summon') {
    spawnSpiderlings(g, d.count ?? 3)
    g.screenShake = Math.max(g.screenShake, 0.3)
  } else if (type === 'venom_burst') {
    const r = d.radius ?? 180
    if (dist(p.pos, b.pos) <= r) { dealDmgToPlayer(g, d.dmg ?? 38, wpn, gear, toPlayer); p.slowTimer = 2.5 }
    spawnParticles(g, b.pos, 35, '#8E44AD', 300); g.screenShake = Math.max(g.screenShake, 0.8)
  } else if (type === 'lava_puddle') {
    for (let i = 0; i < (d.count ?? 3); i++) {
      const tx = clamp(p.pos.x + rnd(-200, 200), 100, WW - 100), ty = clamp(p.pos.y + rnd(-200, 200), 100, WH - 100)
      spawnZone(g, v(tx, ty), 'fire', 75, 16, 5.5)
      spawnParticles(g, v(tx, ty), 16, '#FF4500', 110, 0.65)
    }
    g.screenShake = Math.max(g.screenShake, 0.35)
  } else if (type === 'static_field') {
    for (let i = 0; i < (d.count ?? 2); i++) {
      const off = v(rnd(-90, 90), rnd(-90, 90))
      spawnZone(g, v(p.pos.x + off.x, p.pos.y + off.y), 'lightning', 60, 18, 4.0)
      spawnParticles(g, v(p.pos.x + off.x, p.pos.y + off.y), 14, '#F1C40F', 170)
    }
  } else if (type === 'spider_leap' || type === 'lightning_strike') {
    const target = d.targetPos!, r = d.radius ?? 120
    if (dist(p.pos, target) <= r) dealDmgToPlayer(g, d.dmg ?? 32, wpn, gear, norm(v(p.pos.x - target.x, p.pos.y - target.y)))
    spawnParticles(g, target, 24, bossId === 0 ? '#8E44AD' : '#F1C40F', 220)
    g.screenShake = Math.max(g.screenShake, 0.6)
    if (bossId === 0) b.pos = { x: clamp(target.x, 90, WW - 90), y: clamp(target.y, 90, WH - 90) }
  } else if (type === 'stomp') {
    if (dist(p.pos, b.pos) <= 155) dealDmgToPlayer(g, d.dmg ?? 28, wpn, gear, toPlayer)
    g.screenShake = Math.max(g.screenShake, 0.7); spawnParticles(g, b.pos, 28, '#E67E22', 260)
  } else if (type === 'talon_dive') {
    const target = { ...d.targetPos! }
    b.pos = { x: clamp(target.x, 90, WW - 90), y: clamp(target.y, 90, WH - 90) }
    if (dist(p.pos, b.pos) < 90) dealDmgToPlayer(g, d.dmg ?? 35, wpn, gear, toPlayer)
    spawnParticles(g, b.pos, 18, '#F1C40F', 220); g.screenShake = Math.max(g.screenShake, 0.45)
  } else if (type === 'web_spray') {
    const count = d.count ?? 7, baseAngle = Math.atan2(p.pos.y - b.pos.y, p.pos.x - b.pos.x)
    for (let i = 0; i < count; i++) {
      const a = baseAngle + (i - (count - 1) / 2) * 0.38
      g.projectiles.push({ id: ++g.nextProjId, pos: { ...b.pos }, vel: v(Math.cos(a) * (d.projSpeed ?? 195), Math.sin(a) * (d.projSpeed ?? 195)), dmg: d.dmg ?? 12, radius: 12, fromBoss: true, life: 5.5, color: '#8E44AD', isWeb: true })
    }
    spawnParticles(g, b.pos, 14, '#8E44AD', 160); Sfx.webShot()
  } else if (type === 'fire_line') {
    const lineAngle = d.angle ?? 0, lineLen = 820
    const lineCount = 18
    for (let i = 0; i < lineCount; i++) {
      const t2 = (i / (lineCount - 1)) * 2 - 1
      const zx = clamp(b.pos.x + Math.cos(lineAngle) * lineLen * t2, 80, WW - 80)
      const zy = clamp(b.pos.y + Math.sin(lineAngle) * lineLen * t2, 80, WH - 80)
      spawnZone(g, v(zx, zy), 'fire', 52, d.dmg ?? 22, 3.5)
      if (i % 3 === 0) spawnParticles(g, v(zx, zy), 5, '#FF4500', 110, 0.55)
    }
    g.screenShake = Math.max(g.screenShake, 0.75)
  }
}

/* ═══ TICK ═══ */
function tick(g: GS, dt: number, wpn: WeaponDef, bossId: BossId, gear: GearId[], mousePos: V2, keys: Set<string>, abilityTarget: V2, pendingAbility: number | null) {
  void keys; void mousePos
  if (g.phase === 'cutscene') { cutTick(g, dt); return }
  if (g.phase !== 'playing' && g.phase !== 'dying' && g.phase !== 'player_dying') return
  const p = g.player, b = g.boss, bossDef = BOSS_DEFS[bossId]
  const wTheme = weaponTheme(getWeaponId(wpn, gear))

  if (g.phase === 'player_dying') {
    g.gtime += dt; g.playerDeathAnim -= dt; g.screenShake = Math.max(0, g.screenShake - dt * 0.8)
    // rising soul embers drifting up from the fallen hunter
    if (Math.random() < dt * 24) {
      const ox = rnd(-22, 22)
      spawnParticles(g, v(p.pos.x + ox, p.pos.y + rnd(-10, 10)), 1, ['#E74C3C', '#8B0000', '#FFFFFF', '#C0392B'][rndI(0, 3)], rnd(20, 90), rnd(0.8, 1.8))
    }
    g.particles = g.particles.filter(pt => { pt.life -= dt; pt.pos.x += pt.vel.x * dt; pt.pos.y += pt.vel.y * dt - 16 * dt; pt.vel.x *= Math.pow(0.2, dt); pt.vel.y *= Math.pow(0.2, dt); return pt.life > 0 })
    g.damageNums = g.damageNums.filter(d2 => { d2.life -= dt; d2.pos.y -= 30 * dt; d2.pos.x += (d2.vx ?? 0) * dt; if (d2.vx) d2.vx *= Math.pow(0.05, dt); return d2.life > 0 })
    if (g.playerDeathAnim <= 0) { if (g.mirror) mirrorRetry(g); else g.phase = 'defeat' }
    return
  }

  if (g.phase === 'dying') {
    g.gtime += dt; g.bossDeathAnim -= dt; g.screenShake = Math.max(0, g.screenShake - dt * 1.5)
    const intensity = 1 - Math.max(0, g.bossDeathAnim / 3.0)
    if (Math.random() < dt * (20 + intensity * 50)) {
      const ox = rnd(-110, 110), oy = rnd(-110, 110)
      const colors = ['#F1C40F', '#FFFFFF', bossDef.color, '#FF4500']
      spawnParticles(g, v(b.pos.x + ox, b.pos.y + oy), rndI(10, 20), colors[rndI(0, colors.length - 1)], rnd(200, 500), rnd(0.4, 1.6))
    }
    if (Math.random() < dt * 5) g.screenShake = Math.max(g.screenShake, rnd(0.5, 1.2))
    if (g.dragon) {
      // the Elder Dragon comes down for the last time
      const dr = g.dragon; dr.atk = null; dr.bombs = []; dr.sector = null
      dr.alt = Math.max(0, dr.alt - dt * 0.7); dr.flap += dt * 2; dr.memory = Math.max(0, dr.memory - dt)
      if (dr.alt <= 0 && dr.stepT > -50 && g.bossDeathAnim < 4.6) { dr.stepT = -99; dragonShock(g, dr.gp, 420, 0, 0, HOLLOW_WPN, []); Sfx.dragonRoar() }
      dragonFocus(g)
    }
    g.particles = g.particles.filter(pt => { pt.life -= dt; pt.pos.x += pt.vel.x * dt; pt.pos.y += pt.vel.y * dt; pt.vel.x *= Math.pow(0.15, dt); pt.vel.y *= Math.pow(0.15, dt); return pt.life > 0 })
    g.damageNums = g.damageNums.filter(d2 => { d2.life -= dt; d2.pos.y -= 30 * dt; d2.pos.x += (d2.vx ?? 0) * dt; if (d2.vx) d2.vx *= Math.pow(0.05, dt); return d2.life > 0 })
    if (g.bossDeathAnim <= 0) g.phase = 'victory'
    return
  }

  g.gtime += dt

  // Camera smooth follow
  if (g.dragon) {
    // the Dragon: the camera pulls wide while it flies, and leans toward it so you see what is coming
    const dr = g.dragon, zt = dr.set ? 0.44 : dr.mode === 'fly' ? 0.47 : 0.55
    g.zoom += (zt - g.zoom) * Math.min(1, dt * 0.9)
  }
  const viewW = CW / g.zoom, viewH = CH / g.zoom   // zoom < 1 shows more of the arena
  const lean = !g.dragon ? 0 : g.dragon.act === 1 && g.dragon.actT < 10 ? 0.85 : g.dragon.set ? 0.55 : g.dragon.mode === 'fly' ? 0.42 : 0.34   // the opening: the camera turns to look at it
  const fcx = g.dragon ? p.pos.x + clamp(g.dragon.gp.x - p.pos.x, -1100, 1100) * lean : p.pos.x
  const fcy = g.dragon ? p.pos.y + clamp(g.dragon.gp.y - g.dragon.alt * D_H - p.pos.y, -900, 900) * lean : p.pos.y
  const tcx = clamp(fcx - viewW / 2, 0, Math.max(0, WW - viewW)), tcy = clamp(fcy - viewH / 2, 0, Math.max(0, WH - viewH))
  g.camX += (tcx - g.camX) * Math.min(1, dt * 8)
  g.camY += (tcy - g.camY) * Math.min(1, dt * 8)

  // Timers
  p.atkTimer = Math.max(0, p.atkTimer - dt); p.iframeTimer = Math.max(0, p.iframeTimer - dt)
  p.dodgeCd = Math.max(0, p.dodgeCd - dt); p.hitFlash = Math.max(0, p.hitFlash - dt)
  p.slowTimer = Math.max(0, p.slowTimer - dt); p.webProcCd = Math.max(0, p.webProcCd - dt)
  if (gear.includes('wyrm_scale') || gear.includes('warden_aegis')) p.slowTimer = 0   // frost plate — immune to slows
  if (p.slowTimer > 0 && Math.random() < dt * 14) g.particles.push({ id: ++_pid, pos: v(p.pos.x + rnd(-14, 14), p.pos.y + rnd(-12, 8)), vel: v(rnd(-8, 8), rnd(-28, -8)), life: rnd(0.5, 1.0), maxLife: 1.0, color: '#bfe9f7', size: rnd(1.4, 2.8) })
  b.stunTimer = Math.max(0, b.stunTimer - dt); b.slowTimer = Math.max(0, b.slowTimer - dt)
  b.hitFlash = Math.max(0, b.hitFlash - dt)
  b.legPhase += dt * (b.stunTimer > 0 ? 0.5 : g.bossEnraged ? 3.8 : 2.4)
  b.spinePulse += dt * 2.2; b.lightningPhase += dt * 4.5
  g.screenShake = Math.max(0, g.screenShake - dt * 3); g.nextAttackTimer = Math.max(0, g.nextAttackTimer - dt)
  g.playerDmgFlash = Math.max(0, g.playerDmgFlash - dt * 2.8)
  g.hpBarFlash = Math.max(0, g.hpBarFlash - dt * 2.2)
  g.tooCloseFlash = Math.max(0, g.tooCloseFlash - dt * 2.0)
  g.mageCircle = Math.max(0, g.mageCircle - dt)
  g.manaShieldTimer = Math.max(0, g.manaShieldTimer - dt)
  g.immuneFxCd = Math.max(0, g.immuneFxCd - dt)
  if (bossId === 3) g.wyrmWing += ((g.wyrmFlying ? 1 : 0) - g.wyrmWing) * Math.min(1, dt * 3.2)   // unfurl/fold wings on stance change
  g.fx = g.fx.filter(f => { f.timer -= dt; return f.timer > 0 })
  if (p.hp > 0 && p.hp / p.maxHp < 0.25) Sfx.heartbeat()   // critical-HP heartbeat (throttled)
  if (g.rageTimer > 0) { g.rageTimer = Math.max(0, g.rageTimer - dt); if (g.rageTimer <= 0) g.rageActive = false }
  if (g.poisonTimer > 0) { g.poisonTimer = Math.max(0, g.poisonTimer - dt); if (g.dragon) dragonDot(g, 'ranged', 32 * dt); else if (g.dmgGate !== 'melee' && !g.warden?.shield) b.hp = Math.max(0, b.hp - 32 * dt) }
  if (g.chainResetTimer > 0) { g.chainResetTimer = Math.max(0, g.chainResetTimer - dt); if (g.chainResetTimer <= 0) g.chainHits = 0 }
  if (g.bossFleeTimer > 0) g.bossFleeTimer = Math.max(0, g.bossFleeTimer - dt)
  if (g.webProcAnim) { g.webProcAnim.timer -= dt; if (g.webProcAnim.timer <= 0) g.webProcAnim = null }
  for (let i = 0; i < p.abilityCds.length; i++) {
    const was = p.abilityCds[i]
    p.abilityCds[i] = Math.max(0, was - dt * (gear.includes('warden_robes') ? 1.35 : gear.includes('warden_staff') ? 1.3 : 1))
    if (was > 0 && p.abilityCds[i] <= 0) { p.abilityReadyFlash[i] = 0.55; Sfx.uiClick() }   // ability ready feedback
    p.abilityReadyFlash[i] = Math.max(0, p.abilityReadyFlash[i] - dt)
  }
  // combo meter decay — let the chain lapse if you stop connecting hits
  if (g.comboTimer > 0) { g.comboTimer = Math.max(0, g.comboTimer - dt); if (g.comboTimer <= 0) g.combo = 0 }
  // chip-damage bars ease toward the true values for that satisfying delayed drain
  g.bossHpDisplay += (b.hp - g.bossHpDisplay) * Math.min(1, dt * 3.2)
  if (b.hp > g.bossHpDisplay) g.bossHpDisplay = b.hp
  g.playerHpDisplay += (p.hp - g.playerHpDisplay) * Math.min(1, dt * 3.2)
  if (p.hp > g.playerHpDisplay) g.playerHpDisplay = p.hp
  if (g.introTimer > 0) g.introTimer = Math.max(0, g.introTimer - dt)

  // Shadow dash trail fade
  p.shadowDashTrail = p.shadowDashTrail.filter(t => { t.a -= dt * 3; return t.a > 0 })

  // Sky arrows
  g.skyArrows = g.skyArrows.filter(arrow => {
    if (arrow.hit) return false
    arrow.warnTimer -= dt
    if (arrow.warnTimer <= 0 && arrow.kind === 'lantern') {
      const r = 110
      if (g.dragon ? dragonSurf(g, arrow.targetPos).d < r : dist(b.pos, arrow.targetPos) < bossDef.size + r) { HIT_AT = g.dragon ? { ...arrow.targetPos } : null; dealDmgToBoss(g, arrow.dmg, gear, 'ranged'); HIT_AT = null }
      g.minions.forEach(m => { if (m.hp > 0 && dist(m.pos, arrow.targetPos) < r) dealDmgToMinion(g, m, arrow.dmg, 'any') })
      spawnParticles(g, arrow.targetPos, 30, '#ffcf6b', 300, 0.7); spawnParticles(g, arrow.targetPos, 12, '#ffffff', 200, 0.4)
      spawnFx(g, 'shock', { ...arrow.targetPos }, '#ffcf6b', r, 0.45); spawnFx(g, 'nova', { ...arrow.targetPos }, '#fff2c0', 60, 0.3)
      g.screenShake = Math.max(g.screenShake, 0.45); Sfx.explosion()
      arrow.hit = true; return false
    }
    if (arrow.warnTimer <= 0) {
      HIT_KIND = arrow.kind === 'meteor' ? 'magic' : 'ranged'
      if (g.dragon ? dragonSurf(g, arrow.targetPos).d < 60 : dist(b.pos, arrow.targetPos) < bossDef.size + 60) { HIT_AT = g.dragon ? { ...arrow.targetPos } : null; dealDmgToBoss(g, arrow.dmg, gear); HIT_AT = null }
      HIT_KIND = null
      g.minions.forEach(m => { if (m.hp > 0 && dist(m.pos, arrow.targetPos) < 80) dealDmgToMinion(g, m, arrow.dmg, 'ranged') })
      if (arrow.kind === 'meteor') {
        // huge fiery impact — shockwave, scattered lava, burning crater
        spawnParticles(g, arrow.targetPos, 34, '#FF4500', 360, 0.9); spawnParticles(g, arrow.targetPos, 16, '#FFD24A', 230)
        spawnParticles(g, arrow.targetPos, 10, '#5a4a44', 90, 1.5)   // smoke
        for (let i = 0; i < 12; i++) { const a = i / 12 * Math.PI * 2; spawnParticles(g, v(arrow.targetPos.x + Math.cos(a) * 50, arrow.targetPos.y + Math.sin(a) * 50), 2, '#FF6A1A', 240, 0.7) }
        spawnZone(g, arrow.targetPos, 'fire', 78, 16, 2.8)
        spawnFx(g, 'shock', arrow.targetPos, '#FF6A1A', 150, 0.55); spawnFx(g, 'nova', arrow.targetPos, '#FFD24A', 110, 0.35)
        g.screenShake = Math.max(g.screenShake, 1.0); Sfx.meteorImpact()
      } else {
        const ac = arrow.col ?? '#F1C40F'
        spawnParticles(g, arrow.targetPos, 20, ac, 260, 0.75); g.screenShake = Math.max(g.screenShake, 0.4)
        spawnFx(g, 'shock', arrow.targetPos, ac, 80, 0.4); spawnFx(g, 'star', arrow.targetPos, ac, 30, 0.3)
        if (arrow.zone) spawnZone(g, { ...arrow.targetPos }, arrow.zone, 50, 0, 1.4)
      }
      arrow.hit = true; return false
    }
    return true
  })

  // Feather boots recharge
  if (p.dodgeChargeMode) {
    for (let i = 0; i < p.featherRecharge.length; i++) {
      if (p.featherCharges < 3 && p.featherRecharge[i] > 0) {
        p.featherRecharge[i] = Math.max(0, p.featherRecharge[i] - dt)
        if (p.featherRecharge[i] <= 0 && p.featherCharges < 3) p.featherCharges++
      }
    }
  }

  // Dodge roll
  if (p.dodgeTimer > 0) {
    p.dodgeTimer = Math.max(0, p.dodgeTimer - dt)
    p.pos.x += p.dodgeVel.x * dt; p.pos.y += p.dodgeVel.y * dt
    p.pos.x = clamp(p.pos.x, 20, WW - 20); p.pos.y = clamp(p.pos.y, 20, WH - 20)
    p.iframeTimer = Math.max(p.iframeTimer, p.dodgeTimer)
    p.dodgeTrail.push({ ...p.pos }); if (p.dodgeTrail.length > 6) p.dodgeTrail.shift()
  } else { p.dodgeTrail = []; p.webTrapPlaced = false }

  // Bull charge
  if (g.bullChargeDash.active) {
    g.bullChargeDash.timer = Math.max(0, g.bullChargeDash.timer - dt)
    p.pos.x += g.bullChargeDash.vel.x * dt; p.pos.y += g.bullChargeDash.vel.y * dt
    p.pos.x = clamp(p.pos.x, 20, WW - 20); p.pos.y = clamp(p.pos.y, 20, WH - 20)
    p.iframeTimer = Math.max(p.iframeTimer, g.bullChargeDash.timer)
    spawnParticles(g, p.pos, 2, wTheme.particle, 70, 0.3)   // themed charge trail (fire / venom / spark)
    if (g.dragon ? dragonSurf(g, p.pos).d < 22 : dist(p.pos, b.pos) < bossDef.size + 22) {
      dealDmgToBoss(g, 150, gear, 'melee'); g.screenShake = Math.max(g.screenShake, 0.6)
      themedBurst(g, b.pos, wTheme, 150, true)
      Sfx.chargeHit(); famSfx(wTheme, 'impact')
      g.bullChargeDash.active = false
    }
    if (g.bullChargeDash.timer <= 0) g.bullChargeDash.active = false
  }

  // Whirlwind
  if (g.whirlwindActive) {
    g.whirlwindTimer -= dt; p.iframeTimer = Math.max(p.iframeTimer, 0.1)
    Sfx.whirl()   // looping swish (throttled internally)
    if (g.whirlwindTimer <= 0) { g.whirlwindActive = false }
    else { spawnParticles(g, p.pos, 1, wTheme.accent, 150, 0.3)   // themed vortex motes
      if ((g.dragon ? dragonSurf(g, p.pos).d < 110 : dist(p.pos, b.pos) < 110 + bossDef.size) && g.dmgGate !== 'ranged' && !g.warden?.shield) {
        const wd = 70 * dt * g.bossDmgTakenMult * (g.rageActive ? 1.6 : 1)
        if (g.dragon) dragonDot(g, 'melee', wd)
        else { b.hp = Math.max(0, b.hp - wd); if (g.dmgGate !== 'both') g.wyrmStagger += wd }
        b.hitFlash = Math.max(b.hitFlash, 0.06); spawnParticles(g, b.pos, 2, wTheme.particle, 100)
      }
      g.minions.forEach(m => { if (m.hp > 0 && minionHurtBy(m, 'melee') && dist(p.pos, m.pos) < 110) { m.hp = Math.max(0, m.hp - 90 * dt); if (m.hp <= 0) { spawnParticles(g, m.pos, 12, '#8E44AD', 170); Sfx.minionDeath() } } }) }
  }

  // Player movement
  const speedMult = (p.slowTimer > 0 ? 0.45 : 1) * (wpn.id === 'staff' ? 1.15 : 1) * (gear.includes('feather_boots') ? 1.22 : 1) * (gear.includes('stone_heart') ? 0.8 : 1) * (gear.includes('quarry_stalker') ? 1.1 : 1) * (wpn.id === 'hollow' ? (g.bigKing > 0 ? 1.05 : 1.24) : 1)   // mages kite a bit; feather armour = pure speed
  const speed = 170 * speedMult
  p.moving = false
  if (!p.dodgeTimer && !g.bullChargeDash.active && !g.whirlwindActive && !g.burrow && p.targetPos) {
    const d2t = dist(p.pos, p.targetPos)
    if (d2t > 4) {
      const dir = norm(v(p.targetPos.x - p.pos.x, p.targetPos.y - p.pos.y))
      const ms = speed * dt
      p.pos.x = clamp(p.pos.x + dir.x * Math.min(ms, d2t), 20, WW - 20)
      p.pos.y = clamp(p.pos.y + dir.y * Math.min(ms, d2t), 20, WH - 20)
      p.moving = true; p.walkPhase += dt * 14
    } else { p.targetPos = null }
  }
  if (p.dodgeTimer > 0 || g.bullChargeDash.active) { p.moving = true; p.walkPhase += dt * 20 }

  // Knockback (stoneheart plate shrugs it off)
  if ((gear.includes('stone_heart') || gear.includes('warden_aegis')) && g.forceKnock <= 0) p.knockbackVel = v(0, 0)
  if (Math.hypot(p.knockbackVel.x, p.knockbackVel.y) > 1) {
    p.pos.x = clamp(p.pos.x + p.knockbackVel.x * dt, 20, WW - 20)
    p.pos.y = clamp(p.pos.y + p.knockbackVel.y * dt, 20, WH - 20)
    p.knockbackVel.x *= Math.pow(0.04, dt); p.knockbackVel.y *= Math.pow(0.04, dt)
  }

  // Boss collision push
  const minBd = bossDef.size + 20
  if (!g.dragon && dist(p.pos, b.pos) < minBd) {   // (the Dragon never shoves you just by flying over — only its solid body, when grounded, blocks you)
    const push = norm(v(p.pos.x - b.pos.x, p.pos.y - b.pos.y))
    p.pos.x = clamp(b.pos.x + push.x * minBd, 20, WW - 20); p.pos.y = clamp(b.pos.y + push.y * minBd, 20, WH - 20)
  }

  // Facing
  if (p.targetPos) p.facing = Math.atan2(p.targetPos.y - p.pos.y, p.targetPos.x - p.pos.x)
  else p.facing = Math.atan2(b.pos.y - p.pos.y, b.pos.x - p.pos.x)

  // Auto-attack — weapon rules: ranged needs spacing, melee reach varies by weapon
  const dsurf = g.dragon ? dragonSurf(g, p.pos) : null          // the Dragon is a whole shape: aim at the part of it nearest you
  const dToBoss = dsurf ? Math.max(0, dsurf.d) + bossDef.size : dist(p.pos, b.pos)
  const wid = getWeaponId(wpn, gear)
  let isRangedAtk = wpn.id !== 'sword' && wpn.id !== 'hollow' && !gear.includes('spider_fang')
  const hollow = wpn.id === 'hollow'
  // melee reach per weapon: dagger short, sword balanced, greatsword long+wide, thunder mid
  const meleeReach = hollow ? (g.bigKing > 0 ? 110 : 74) : wid === 'dagger' ? 70 : wid === 'dragon_tooth' ? 84 : wid === 'mace' ? 112 : wid === 'katana' ? 158 : wid === 'greatsword' ? 160 : wid === 'thunder_sword' ? 108 : 100
  const meleeArc = hollow ? 1.9 : wid === 'greatsword' ? 2.0 : wid === 'dagger' ? 1.2 : wid === 'dragon_tooth' ? 1.5 : wid === 'mace' ? 1.9 : wid === 'katana' ? 1.25 : 1.6   // swing cone half-width *2
  let weaponReach = isRangedAtk ? wpn.range : meleeReach
  // target the nearest threat: boss by default, or a closer spiderling if one is swarming
  let tgtMinion: Minion | null = null, tgtDist = g.warden?.shield ? Infinity : dToBoss
  for (const m of g.minions) { if (m.hp <= 0 || !minionHurtBy(m, hollow ? (dist(p.pos, m.pos) < meleeReach + 20 ? 'melee' : 'ranged') : isRangedAtk ? 'ranged' : 'melee')) continue; const dm = dist(p.pos, m.pos); if (dm < tgtDist) { tgtDist = dm; tgtMinion = m } }
  const tgtPos = tgtMinion ? tgtMinion.pos : dsurf ? dsurf.c.pos : b.pos
  const tgtSize = tgtMinion ? minionRad(tgtMinion) : bossDef.size
  if (hollow) { isRangedAtk = tgtDist > meleeReach + tgtSize; weaponReach = isRangedAtk ? wpn.range : meleeReach }
  const atkRange = weaponReach + tgtSize
  // ranged weapons cannot fire at point-blank — must keep a gap beyond the boss body (not vs small minions)
  const minRange = (isRangedAtk && !tgtMinion && !hollow) ? bossDef.size + (g.dragon ? 0 : 72) : 0
  let atkCd = wpn.atkCd
  if (gear.includes('spider_fang')) atkCd *= 0.66   // Spider Fang — fast dual daggers
  if (gear.includes('dragon_tooth')) atkCd *= 1.0  // Dragon Tooth — a fang, quick as a bite
  if (gear.includes('fire_staff')) atkCd *= 0.80    // Fire Staff channels flame faster than the arcane staff
  if (gear.includes('warden_staff')) atkCd *= 0.85
  if (gear.includes('ninja_katana')) atkCd *= 0.8
  if (gear.includes('king_mace')) atkCd *= 1.3      // the King's Mace: slow and crushing
  // ── weapon-tier basic-damage multiplier (the backbone of progression: Starter < Spider < Drake < Griffin) ──
  // Starter = base weapon dmg (1.0). Each upgrade weapon scales its basic hit by its tier multiplier.
  // (fire_staff scales via its firebolt boltDmg below; spider_fang scales via attack speed above.)
  const gearDmgMult = gear.includes('king_mace') ? 2.1
    : gear.includes('ninja_katana') ? 1.4
    : gear.includes('dragon_tooth') ? 1.25
    : gear.includes('drake_sword') ? 1.75
    : gear.includes('thunder_blade') ? 1.0
    : gear.includes('storm_bow') ? 2.0
    : gear.includes('venom_bow') ? 1.12
    : 1.0
  const basicDmg = Math.round(wpn.dmg * gearDmgMult)
  const flashColor = gear.includes('fire_staff') ? '#FF4500' : gear.includes('venom_bow') ? '#8E44AD' : gear.includes('storm_bow') ? '#7DFFB0' : wpn.color
  if (p.atkTimer <= 0 && !p.dodgeTimer && !g.bullChargeDash.active && !g.burrow) {
    if (isRangedAtk && !tgtMinion && dToBoss < minRange && dToBoss <= atkRange) {
      // too close to fire — flash a warning and nudge a soft "miss" click
      g.tooCloseFlash = 0.55; Sfx.tooClose(); p.atkTimer = 0.18
    } else if (tgtDist <= atkRange && tgtDist >= minRange) {
      p.atkTimer = atkCd
      const atkAngle = Math.atan2(tgtPos.y - p.pos.y, tgtPos.x - p.pos.x)
      const flashType = hollow ? (isRangedAtk ? 'shot' : 'slash') : wid === 'greatsword' ? 'greatslash' : (wid === 'dagger' || wid === 'dragon_tooth' || wid === 'sword' || wid === 'thunder_sword' || wid === 'mace' || wid === 'katana') ? 'slash' : isRangedAtk ? 'shot' : 'slam'
      const flashDur = wid === 'greatsword' ? 0.34 : wid === 'sword' ? 0.28 : wid === 'mace' ? 0.36 : wid === 'thunder_sword' ? 0.24 : 0.22
      g.attackFlash = { angle: atkAngle, timer: flashDur, maxTimer: flashDur, type: flashType, color: flashColor }
      if (gear.includes('venom_bow') && g.poisonTimer <= 0) g.poisonTimer = 5.0
      if (isRangedAtk && hollow) {
        // lantern-ember sling
        const dir = v(Math.cos(atkAngle), Math.sin(atkAngle))
        g.projectiles.push({ id: ++g.nextProjId, pos: { ...p.pos }, vel: v(dir.x * 470, dir.y * 470), dmg: Math.round(basicDmg * 0.75), radius: g.bigKing > 0 ? 9 : 6, fromBoss: false, life: 2.2, color: '#ffcf6b', isArcane: true })
        Sfx.shot()
      } else if (isRangedAtk) {
        const dir = v(Math.cos(atkAngle), Math.sin(atkAngle))
        const isStorm = gear.includes('storm_bow')
        const isVenom = gear.includes('venom_bow')
        const isFireStaff = gear.includes('fire_staff')
        const isFirebolt = isFireStaff
        const isArcane = wpn.id === 'staff' && !isFireStaff
        const projColor = isFireStaff ? '#FF6A1A' : gear.includes('warden_staff') ? '#7fe8ff' : wpn.id === 'staff' ? '#9B59B6' : isVenom ? '#9B59B6' : isStorm ? '#7DFFB0' : '#27AE60'
        const isArrow = wpn.id === 'bow' && !isStorm && !isVenom
        const projSpeed = wpn.id === 'staff' ? (isFireStaff ? 500 : 420) : 440
        // Fire Staff bolts hit harder, fly faster and burst with a splash (vs the plain arcane bolt)
        const boltDmg = isFirebolt ? Math.round(basicDmg * 2.4) : gear.includes('warden_staff') ? Math.round(basicDmg * 2.3) : basicDmg
        g.projectiles.push({ id: ++g.nextProjId, pos: { ...p.pos }, vel: v(dir.x * projSpeed, dir.y * projSpeed), dmg: boltDmg, radius: isFirebolt ? 8.5 : isArcane ? 8 : 6, fromBoss: false, life: 4.0, color: projColor, aoe: isStorm ? 40 : isFirebolt ? 52 : gear.includes('warden_staff') ? 36 : undefined, isLightning: isStorm, isVenom, isArrow, isArcane, isFirebolt, trail: [] })
        if (wpn.id === 'staff') g.mageCircle = Math.max(g.mageCircle, 0.4)
        if (isFireStaff) Sfx.firebolt(); else if (wpn.id === 'staff') Sfx.cast(); else Sfx.shot()
      } else {
        // melee: damage is deferred — it only lands when the blade sweeps through the target (see meleeHit)
        g.meleeHit = { timer: flashDur, maxTimer: flashDur, dmg: basicDmg, reach: meleeReach, arc: meleeArc, angle: atkAngle, hit: false, proc: gear.includes('thunder_blade') && (p.gearHitCount % 3) === 2 }
        Sfx.swing()
      }
    }
  }

  // Melee contact — damage lands only when the swinging blade actually touches the target
  if (g.meleeHit) {
    const mh = g.meleeHit
    mh.timer = Math.max(0, mh.timer - dt)
    const sp = 1 - mh.timer / mh.maxTimer
    if (!mh.hit && sp >= 0.28 && sp <= 0.74) {
      const reaches = (pos: V2, size: number) => {
        if (dist(p.pos, pos) > mh.reach + size) return false
        let da = Math.abs(Math.atan2(pos.y - p.pos.y, pos.x - p.pos.x) - mh.angle)
        while (da > Math.PI) da = Math.abs(da - Math.PI * 2)
        return da <= mh.arc / 2
      }
      let landed = false
      const dHit = g.dragon ? dragonCircles(g).filter(c => reaches(c.pos, c.r)).sort((x, y) => dist(x.pos, p.pos) - dist(y.pos, p.pos))[0] : null
      if (g.dragon ? !!dHit : reaches(b.pos, bossDef.size)) {
        if (dHit) HIT_AT = dragonImpact(dHit, p.pos)
        dealDmgToBoss(g, mh.dmg, gear, 'melee'); HIT_AT = null
        spawnParticles(g, v(p.pos.x + Math.cos(mh.angle) * mh.reach * 0.6, p.pos.y + Math.sin(mh.angle) * mh.reach * 0.6), 6, '#FFFFFF', 110)
        landed = true
      }
      for (const m of g.minions) { if (m.hp > 0 && reaches(m.pos, minionRad(m))) { dealDmgToMinion(g, m, mh.dmg, 'melee'); landed = true } }
      if (landed) mh.hit = true
    }
    if (mh.timer <= 0) g.meleeHit = null
  }

  // Ability activation
  if (pendingAbility !== null && pendingAbility >= 0 && pendingAbility < 4) {
    const idx = pendingAbility, abDef = wpn.abilities[idx]
    if (p.abilityCds[idx] <= 0) { p.abilityCds[idx] = abDef.cd; activateAbility(g, idx, wpn, gear, abilityTarget, bossId) }
  }

  // Boss movement
  if (g.bossFlightSpeed > 0 && b.stunTimer <= 0) {
    // ── STORM GRIFFIN — aerial predator: orbit, telegraphed swoop dives, and a hovering lightning barrage ──
    const gs = g.griffinState
    // orbit centre drifts slowly toward the player (loose, so it keeps its distance)
    const trackRate = Math.min(1, dt * 1.1)
    g.bossFlightCenter.x += (p.pos.x - g.bossFlightCenter.x) * trackRate
    g.bossFlightCenter.y += (p.pos.y - g.bossFlightCenter.y) * trackRate
    g.bossFlightCenter.x = clamp(g.bossFlightCenter.x, 150, WW - 150)
    g.bossFlightCenter.y = clamp(g.bossFlightCenter.y, 130, WH - 130)
    gs.timer -= dt
    if (gs.mode === 2) {
      // SWOOP DIVE — a committed dash along the PRE-LOCKED line (just step off it)
      const spd = g.bossEnraged ? 520 : 440
      b.pos.x = clamp(b.pos.x + gs.dive.x * spd * dt, 80, WW - 80)
      b.pos.y = clamp(b.pos.y + gs.dive.y * spd * dt, 80, WH - 80)
      if (dist(b.pos, p.pos) < bossDef.size + 14 && p.iframeTimer <= 0) { dealDmgToPlayer(g, g.bossEnraged ? 15 : 11, wpn, gear, gs.dive); spawnParticles(g, p.pos, 12, '#5fe6ff', 240) }
      if (gs.timer <= 0) { gs.mode = 0; gs.timer = rnd(3.4, 5.0) / (g.bossDesperate ? 1.4 : g.bossEnraged ? 1.2 : 1.0); g.bossFlightAngle = Math.atan2(b.pos.y - g.bossFlightCenter.y, b.pos.x - g.bossFlightCenter.x) }
    } else if (gs.mode === 1) {
      // WIND-UP — the dive line is LOCKED on entry; griffin just rises/pulls back so you can read & sidestep it
      const away = norm(v(b.pos.x - p.pos.x, b.pos.y - p.pos.y))
      b.pos.x = clamp(b.pos.x + away.x * 60 * dt, 80, WW - 80)
      b.pos.y = clamp(b.pos.y + away.y * 60 * dt - 32 * dt, 80, WH - 80)
      if (gs.timer <= 0) { gs.mode = 2; gs.timer = g.bossEnraged ? 0.72 : 0.85; Sfx.gust(); Sfx.wingFlap(); g.screenShake = Math.max(g.screenShake, 0.22) }
    } else if (gs.mode === 3) {
      // HOVER & BARRAGE — nearly stationary, rains aimed lightning bolts at the player
      const toC = v(g.bossFlightCenter.x - b.pos.x, g.bossFlightCenter.y - b.pos.y)
      b.pos.x = clamp(b.pos.x + toC.x * 0.5 * dt, 80, WW - 80)
      b.pos.y = clamp(b.pos.y + toC.y * 0.5 * dt + Math.sin(g.gtime * 2.4) * 10 * dt, 80, WH - 80)
      gs.shotT -= dt
      if (gs.shotT <= 0) {
        gs.shotT = g.bossEnraged ? 0.5 : 0.62
        const dir = norm(v(p.pos.x - b.pos.x, p.pos.y - b.pos.y))
        g.projectiles.push({ id: ++g.nextProjId, pos: { ...b.pos }, vel: v(dir.x * 330, dir.y * 330), dmg: g.bossEnraged ? 11 : 8, radius: 8, fromBoss: true, life: 4.0, color: '#00EEFF', isLightning: true, trail: [] })
        spawnParticles(g, b.pos, 6, '#7DFFB0', 150); Sfx.shot()
      }
      if (gs.timer <= 0) { gs.mode = 0; gs.timer = rnd(3.4, 5.0) / (g.bossDesperate ? 1.4 : g.bossEnraged ? 1.2 : 1.0); g.bossFlightAngle = Math.atan2(b.pos.y - g.bossFlightCenter.y, b.pos.x - g.bossFlightCenter.x) }
    } else {
      // DYNAMIC ORBIT — gentle breathing radius, mild speed variation, occasional direction flips + vertical bob
      const dir = Math.sin(g.gtime * 0.4) >= 0 ? 1 : -1
      const breathe = 1 + 0.28 * Math.sin(g.gtime * 0.8)
      const spd = g.bossFlightSpeed * (g.bossEnraged ? 1.2 : 0.9) * (b.slowTimer > 0 ? 0.3 : 1.0) * (1 + 0.25 * Math.sin(g.gtime * 1.1))
      g.bossFlightAngle += spd * dir * dt
      const r = g.bossFlightRadius * breathe, fc = g.bossFlightCenter
      b.pos.x = clamp(fc.x + Math.cos(g.bossFlightAngle) * r, 80, WW - 80)
      b.pos.y = clamp(fc.y + Math.sin(g.bossFlightAngle) * r * 0.6 + Math.sin(g.gtime * 2.4) * 14, 80, WH - 80)
      if (gs.timer <= 0) {
        if (Math.random() < 0.5) {   // ── hover & barrage ──
          gs.mode = 3; gs.timer = g.bossEnraged ? 3.4 : 2.8; gs.shotT = 0.45
          spawnParticles(g, b.pos, 16, '#00EEFF', 200); Sfx.warn()
        } else {                      // ── swoop dive: lock the line NOW ──
          gs.mode = 1; gs.timer = g.bossEnraged ? 0.85 : 1.05
          gs.dive = norm(v(p.pos.x - b.pos.x, p.pos.y - b.pos.y))
        }
      }
    }
  } else if (bossId === 1 && b.stunTimer <= 0) {
    // Drake: snake locomotion — head slithers toward player with sinusoidal lateral weave
    const snakeSpeed = (g.bossEnraged ? 215 : 166) * (b.slowTimer > 0 ? 0.28 : 1.0)
    const toP = norm(v(p.pos.x - b.pos.x, p.pos.y - b.pos.y))
    const perp = v(-toP.y, toP.x)
    const wiggle = Math.sin(g.gtime * 1.85) * 0.5
    const mdx = toP.x + perp.x * wiggle, mdy = toP.y + perp.y * wiggle
    const mlen = Math.sqrt(mdx*mdx + mdy*mdy) || 1
    b.pos.x = clamp(b.pos.x + (mdx/mlen) * snakeSpeed * dt, 90, WW - 90)
    b.pos.y = clamp(b.pos.y + (mdy/mlen) * snakeSpeed * dt, 90, WH - 90)
    // Smoothly rotate head angle toward actual movement direction
    const tgtAng = Math.atan2(mdy/mlen, mdx/mlen)
    let dAng = (tgtAng - b.angle) % (Math.PI * 2)
    if (dAng > Math.PI) dAng -= Math.PI * 2
    if (dAng < -Math.PI) dAng += Math.PI * 2
    b.angle += dAng * Math.min(1, dt * 8)
    // Append head position to trail for body-follows-head movement
    const tl = g.snakeTrail
    if (tl.length === 0 || dist(b.pos, tl[tl.length-1]) >= 8) {
      tl.push({x: b.pos.x, y: b.pos.y})
      if (tl.length > 400) tl.shift()
    }
  } else if (bossId === 0) {
    // Spider: stalk player at preferred range — chase when far, back away when too close, strafe in between
    const bossSpeed = (g.bossEnraged ? 155 : 105) * (b.slowTimer > 0 ? 0.4 : 1)
    const d2p = dist(b.pos, p.pos)
    const PREF_MIN = 150, PREF_MAX = 270
    if (b.stunTimer <= 0) {
      if (d2p > PREF_MAX) {
        // Chase at full speed
        const dir = norm(v(p.pos.x - b.pos.x, p.pos.y - b.pos.y))
        b.pos.x = clamp(b.pos.x + dir.x * bossSpeed * dt, 90, WW - 90)
        b.pos.y = clamp(b.pos.y + dir.y * bossSpeed * dt, 90, WH - 90)
      } else if (d2p < PREF_MIN) {
        // Back away smoothly (no teleport)
        const away = norm(v(b.pos.x - p.pos.x, b.pos.y - p.pos.y))
        b.pos.x = clamp(b.pos.x + away.x * bossSpeed * dt, 90, WW - 90)
        b.pos.y = clamp(b.pos.y + away.y * bossSpeed * dt, 90, WH - 90)
      } else {
        // In preferred range: strafe laterally around player (direction toggles via gtime)
        const toPlayer = norm(v(p.pos.x - b.pos.x, p.pos.y - b.pos.y))
        const strafeSign = Math.sin(g.gtime * 0.75) >= 0 ? 1 : -1
        const strafe = v(-toPlayer.y * strafeSign, toPlayer.x * strafeSign)
        b.pos.x = clamp(b.pos.x + strafe.x * bossSpeed * 0.65 * dt, 90, WW - 90)
        b.pos.y = clamp(b.pos.y + strafe.y * bossSpeed * 0.65 * dt, 90, WH - 90)
      }
    }
  } else if (bossId === 3 && b.stunTimer <= 0) {
    // ── FROST WYRM — alternates grounded (melee-only) and airborne (ranged-only) stances ──
    {
      // stance only swaps once you've hurt it ENOUGH in the current stance — so you must wield both.
      // (the gate holds even through the desperate phase — magic never hurts it while grounded)
      g.wyrmPhaseTimer -= dt   // minimum hold time, prevents instant whiplash on burst
      if (g.wyrmStagger >= g.wyrmStaggerMax && g.wyrmPhaseTimer <= 0) {
        g.wyrmFlying = !g.wyrmFlying
        g.dmgGate = g.wyrmFlying ? 'ranged' : 'melee'
        g.wyrmStagger = 0; g.wyrmPhaseTimer = g.bossDesperate ? 1.8 : 2.5   // swaps faster when frenzied
        g.bossAttack = null; g.comboQueue = []; g.nextAttackTimer = 0.5
        g.screenShake = Math.max(g.screenShake, 0.6); Sfx.roar()
        g.phaseBanner = g.wyrmFlying
          ? { text: 'THE WYRM TAKES FLIGHT', sub: `Switch to ranged (${TOUCH_HUD ? 'SWAP' : 'TAB'}) — only spells & arrows reach it now!`, timer: 2.6 }
          : { text: 'THE WYRM LANDS', sub: `Switch to melee (${TOUCH_HUD ? 'SWAP' : 'TAB'}) — close in and strike!`, timer: 2.6 }
        spawnParticles(g, b.pos, 30, '#cfe9ff', 320)
      }
    }
    const speed = (g.bossEnraged ? 170 : 125) * (b.slowTimer > 0 ? 0.4 : 1)
    if (g.wyrmFlying) {
      // aerial: roam wide sweeping arcs around the arena rather than diving straight at the hunter
      g.bossFlightAngle += (g.bossEnraged ? 0.62 : 0.42) * dt
      // the orbit centre drifts between the hunter and the arena heart, wandering slowly so it never just sits on you
      const cx2 = clamp(p.pos.x * 0.6 + WW / 2 * 0.4 + Math.cos(g.gtime * 0.16) * WW * 0.12, 340, WW - 340)
      const cy2 = clamp(p.pos.y * 0.6 + WH / 2 * 0.4 + Math.sin(g.gtime * 0.21) * WH * 0.12, 280, WH - 280)
      const r = 320 + Math.sin(g.gtime * 0.5) * 55
      const tx = cx2 + Math.cos(g.bossFlightAngle) * r, ty = cy2 + Math.sin(g.bossFlightAngle) * r * 0.7
      b.pos.x = clamp(b.pos.x + (tx - b.pos.x) * Math.min(1, dt * 1.1), 80, WW - 80)
      b.pos.y = clamp(b.pos.y + (ty - b.pos.y) * Math.min(1, dt * 1.1), 80, WH - 80)
    } else {
      // grounded: it doesn't hound you — it circles and keeps a loose distance, so YOU must close in to land melee
      const d2p = dist(b.pos, p.pos)
      const toP = norm(v(p.pos.x - b.pos.x, p.pos.y - b.pos.y))
      const strafeSign = Math.sin(g.gtime * 0.45) >= 0 ? 1 : -1
      let mvx = -toP.y * strafeSign * 0.9, mvy = toP.x * strafeSign * 0.9     // circle the hunter
      if (d2p > 380) { mvx += toP.x * 0.7; mvy += toP.y * 0.7 }               // amble back only if it has drifted far off
      else if (d2p < 150) { mvx -= toP.x * 1.2; mvy -= toP.y * 1.2 }          // ease away when the hunter presses in
      const ml = Math.hypot(mvx, mvy) || 1, gspeed = speed * 0.62            // well under the hunter's pace, so it's catchable
      b.pos.x = clamp(b.pos.x + mvx / ml * gspeed * dt, 90, WW - 90)
      b.pos.y = clamp(b.pos.y + mvy / ml * gspeed * dt, 90, WH - 90)
    }
  }
  else if (bossId === 4) golemMove(g, dt)
  else if (bossId === 5) wardenMove(g, dt)
  else if (bossId === 6) kingMove(g, dt)
  else if (bossId === 7) mirrorTick(g, dt)
  else if (bossId === 8) dragonWorld(g, dt, wpn, gear)
  if ((bossId === 4 || bossId === 5 || bossId === 6) && (g.bossAttack?.type === 'golem_charge' || g.bossAttack?.type === 'king_charge' || g.bossAttack?.type === 'warden_charge') && g.bossAttack.active) b.angle = g.bossAttack.data.angle ?? b.angle
  else if (bossId === 7 && g.mirror) b.angle = g.mirror.face
  else if (!(bossId === 6 && g.king?.stage === 'shield') && bossId !== 1 && bossId !== 8) b.angle = Math.atan2(p.pos.y - b.pos.y, p.pos.x - b.pos.x)
  golemWorld(g, dt, wpn, gear)
  wardenWorld(g, dt, wpn, gear)
  kingWorld(g, dt, wpn, gear)
  if (g.mirror) {
    const m = g.mirror
    mirrorWall(m.lastPos, b.pos, 18); m.lastPos = { ...b.pos }
    if (!g.burrow) { pushOutOfStones(g, p.pos, g.bigKing > 0 ? 20 : 9); if (g.bigKing > 0) mirrorWall(m.lastP, p.pos, 20) }
    m.lastP = { ...p.pos }
  }
  hollowWorld(g, dt, gear)
  if (g.attackFlash) { g.attackFlash.timer = Math.max(0, g.attackFlash.timer - dt); if (g.attackFlash.timer <= 0) g.attackFlash = null }
  if (g.phaseBanner) { g.phaseBanner.timer -= dt; if (g.phaseBanner.timer <= 0) g.phaseBanner = null }

  // ── Spiderling minions: swarm the player, separate from each other, contact-damage ──
  if (g.minions.length) {
    const mspeed = (g.bossDesperate ? 152 : g.bossEnraged ? 132 : 110)
    g.minions = g.minions.filter(m => {
      if (m.hp <= 0) return false
      if (m.spawnAnim > 0) m.spawnAnim = Math.max(0, m.spawnAnim - dt)
      m.hitFlash = Math.max(0, m.hitFlash - dt)
      if (m.kind) { wardenMinionTick(g, m, dt, wpn, gear); return true }
      m.atkCd = Math.max(0, m.atkCd - dt); m.legPhase += dt * 9
      const toP = norm(v(p.pos.x - m.pos.x, p.pos.y - m.pos.y))
      let sx = 0, sy = 0
      for (const o of g.minions) { if (o === m) continue; const dd = dist(m.pos, o.pos); if (dd < 28 && dd > 0.01) { sx += (m.pos.x - o.pos.x) / dd; sy += (m.pos.y - o.pos.y) / dd } }
      const mvx = toP.x + sx * 0.5, mvy = toP.y + sy * 0.5, ml = Math.hypot(mvx, mvy) || 1
      if (m.spawnAnim <= 0) {
        m.pos.x = clamp(m.pos.x + (mvx / ml) * mspeed * dt, 20, WW - 20)
        m.pos.y = clamp(m.pos.y + (mvy / ml) * mspeed * dt, 20, WH - 20)
      }
      if (dist(m.pos, p.pos) < 26 && m.atkCd <= 0 && p.iframeTimer <= 0) {
        dealDmgToPlayer(g, g.bossEnraged ? 10 : 8, wpn, gear, toP); m.atkCd = 1.1; spawnParticles(g, m.pos, 5, '#8E44AD', 120)
      }
      return true
    })
  }

  // Hazard zones
  g.zones = g.zones.filter(zone => {
    zone.life -= dt; if (zone.life <= 0) return false
    if (dist(p.pos, zone.pos) < zone.radius + 14) {
      if (zone.type === 'web' || zone.type === 'ice') p.slowTimer = Math.max(p.slowTimer, 1.8)
      if (p.iframeTimer <= 0 && zone.dps > 0 && !g.god && g.manaShieldTimer <= 0 && !(zone.type === 'fire' && gear.includes('dragon_armor'))) {
        const tick2 = zone.dps * dt; p.hp = Math.max(0, p.hp - tick2); p.hitFlash = Math.max(p.hitFlash, 0.06)
        // a steady wisp of status particles rising off the hunter, themed to the hazard
        const zc = zone.type === 'poison' ? '#3BE07A' : zone.type === 'fire' ? '#FF6A1A' : zone.type === 'lightning' ? '#7fe9ff' : zone.type === 'ice' ? '#bfe9f7' : zone.type === 'quake' ? '#ffb347' : '#b06be0'
        if (Math.random() < dt * 24) g.particles.push({ id: ++_pid, pos: v(p.pos.x + rnd(-12, 12), p.pos.y + rnd(-6, 10)), vel: v(rnd(-12, 12), rnd(-52, -26)), life: rnd(0.5, 0.95), maxLife: 0.95, color: zc, size: rnd(1.6, 3.2) })
        // chip numbers for every hazard type (not just poison) so all DOT reads clearly
        if (Math.random() < dt * 3) g.damageNums.push({ id: ++g.nextDmgId, pos: { x: p.pos.x + rnd(-14, 14), y: p.pos.y - 18 }, val: Math.max(1, Math.round(zone.dps * 0.34)), life: 0.7, maxLife: 0.7, isPlayer: true, vx: rnd(-8, 8) })
        if (p.hp <= 0) killPlayer(g)
      }
    }
    return true
  })

  // Slow traps
  g.slowTraps = g.slowTraps.filter(trap => {
    trap.life -= dt; if (trap.life <= 0) return false
    if (!trap.fromPlayer && trap.dmg && dist(p.pos, trap.pos) < 26 && !g.burrow) {
      // the Hunter's trap snaps shut
      p.slowTimer = Math.max(p.slowTimer, 2.2); dealDmgToPlayer(g, trap.dmg, wpn, gear)
      spawnParticles(g, trap.pos, 12, trap.col ?? '#F1C40F', 140); spawnFx(g, 'shock', { ...trap.pos }, trap.col ?? '#F1C40F', 50, 0.35); Sfx.trapSet()
      return false
    }
    if (!trap.fromPlayer && dist(p.pos, trap.pos) < 30) p.slowTimer = 3.0
    if (trap.fromPlayer && dist(b.pos, trap.pos) < bossDef.size + 18) { b.slowTimer = 3.0; spawnParticles(g, trap.pos, 12, trap.col ?? '#8E44AD', 130); spawnFx(g, 'shock', { ...trap.pos }, trap.col ?? '#8E44AD', 70, 0.4); if (trap.zone) spawnZone(g, { ...trap.pos }, trap.zone, 42, 0, 1.4); Sfx.trapSnap(); famSfx(wTheme, 'impact'); return false }
    return true
  })

  // Projectiles
  g.projectiles = g.projectiles.filter(proj => {
    if (g.dragon && !proj.fromBoss && !proj.dk) proj.dk = (['melee', 'ranged', 'magic'] as DKind[])[g.activeSlot] ?? 'ranged'
    HIT_KIND = proj.dk ?? null
    proj.life -= dt
    if (proj.life <= 0) { if (proj.fromBoss && proj.isFireball) explodeFireball(g, proj.pos); return false }
    if (proj.trail) { proj.trail.push({ ...proj.pos }); if (proj.trail.length > 8) proj.trail.shift() }
    proj.pos.x += proj.vel.x * dt; proj.pos.y += proj.vel.y * dt
    if (proj.pos.x < 0 || proj.pos.x > WW || proj.pos.y < 0 || proj.pos.y > WH) { if (proj.fromBoss && proj.isFireball) explodeFireball(g, proj.pos); return false }
    if (g.boulders.length && g.boulders.some(bo => bo.land < 0.15 && dist(proj.pos, bo.pos) < bo.r + proj.radius * 0.6)) {
      spawnParticles(g, proj.pos, 6, '#a88a64', 120, 0.4)   // smacks into a boulder
      if (proj.fromBoss && proj.isFireball) explodeFireball(g, proj.pos)
      return false
    }
    if (proj.fromBoss && g.mirror && g.kin.length) {
      const kh = g.kin.find(k => k.state === 'run' && dist(k.pos, proj.pos) < proj.radius + 9)
      if (kh) { killKin(g, kh); if (proj.isFireball) explodeFireball(g, proj.pos); return false }
    }
    if (proj.fromBoss && p.iframeTimer <= 0 && !g.burrow && dist(proj.pos, p.pos) < proj.radius + (wpn.id === 'hollow' && g.bigKing <= 0 ? 10 : 14)) {
      if (g.bossAttack?.type === 'web_shot' || proj.isWeb) p.slowTimer = Math.max(p.slowTimer, 3.0)
      if (proj.isIce) p.slowTimer = Math.max(p.slowTimer, 1.6)
      dealDmgToPlayer(g, proj.dmg, wpn, gear, norm(v(p.pos.x - proj.pos.x, p.pos.y - proj.pos.y)))
      if (g.mirror) { mirrorOnHit(g); if (proj.isLightning) spawnParticles(g, proj.pos, 10, '#7DFFB0', 160) }
      if (proj.isFireball) explodeFireball(g, proj.pos)
      spawnParticles(g, proj.pos, 9, proj.color, 130); return false
    }
    if (!proj.fromBoss && g.minions.length) {
      const mHit = g.minions.find(m => m.hp > 0 && dist(proj.pos, m.pos) < proj.radius + (m.kind === 'clone' ? 46 : m.kind === 'guard' ? 26 : 16))
      if (mHit) {
        dealDmgToMinion(g, mHit, proj.dmg, 'ranged')
        if ((proj.aoe && proj.isLightning) || (proj.isFireball && proj.aoe) || (proj.isFirebolt && proj.aoe)) g.minions.forEach(m2 => { if (m2 !== mHit && m2.hp > 0 && dist(m2.pos, proj.pos) < (proj.aoe ?? 0)) dealDmgToMinion(g, m2, 30, 'ranged') })
        spawnParticles(g, proj.pos, 6, proj.color, 110); return false
      }
    }
    if (!proj.fromBoss && (g.dragon ? dragonSurf(g, proj.pos).d < proj.radius : dist(proj.pos, b.pos) < proj.radius + bossDef.size)) {
      HIT_AT = g.dragon ? { ...proj.pos } : null
      dealDmgToBoss(g, proj.dmg, gear)
      if (proj.isPowerShot) { b.stunTimer = Math.max(b.stunTimer, 0.7); themedBurst(g, proj.pos, wTheme, 90, false); g.screenShake = Math.max(g.screenShake, 0.5); if (wTheme.fam === 'spider' && g.poisonTimer <= 0) g.poisonTimer = 5.0 }
      if (proj.aoe && proj.isLightning) { spawnParticles(g, proj.pos, 14, '#7DFFB0', 180); g.screenShake = Math.max(g.screenShake, 0.22); Sfx.zap(); if ((g.dragon ? dragonSurf(g, proj.pos).d : dist(b.pos, proj.pos)) < proj.aoe) dealDmgToBoss(g, 50, gear) }
      if (proj.isFireball && proj.aoe) {
        // big explosion + smoke + burning ground
        spawnParticles(g, proj.pos, 26, '#FF4500', 300); spawnParticles(g, proj.pos, 14, '#FFD24A', 190); spawnParticles(g, proj.pos, 7, '#FFF7C0', 120, 0.4)
        spawnParticles(g, proj.pos, 8, '#5a4a44', 70, 1.3)   // smoke
        spawnZone(g, proj.pos, 'fire', 58, 14, 2.4)          // burning ground
        g.screenShake = Math.max(g.screenShake, 0.55); Sfx.explosion()
        if ((g.dragon ? dragonSurf(g, proj.pos).d : dist(b.pos, proj.pos)) < proj.aoe) dealDmgToBoss(g, 80, gear)
      } else if (proj.isFirebolt) {
        // firebolt bursts into embers, splashes nearby foes, and scorches the ground (Fire Staff)
        spawnParticles(g, proj.pos, 16, '#FF6A1A', 220); spawnParticles(g, proj.pos, 8, '#FFD24A', 150); spawnParticles(g, proj.pos, 4, '#FFF7C0', 100, 0.35)
        spawnZone(g, proj.pos, 'fire', 54, 16, 2.4)   // scorched ground keeps burning whatever stands here
        if (proj.aoe) g.minions.forEach(m2 => { if (m2.hp > 0 && dist(m2.pos, proj.pos) < proj.aoe!) dealDmgToMinion(g, m2, Math.round(proj.dmg * 0.6), 'ranged') })
        g.screenShake = Math.max(g.screenShake, 0.22); Sfx.firebolt()
      } else {
        spawnParticles(g, proj.pos, 6, proj.color, 100)
      }
      return false
    }
    return true
  })
  HIT_KIND = null; HIT_AT = null

  // Boss attack logic (own scope: a channelled attack's early `return` ends only this block, not the frame)
  ;(() => {
  if (g.bossAttack) {
    const atk = g.bossAttack; atk.elapsed += dt
    if ((atk.type === 'thunderstorm' || atk.type === 'chain_lightning' || atk.type === 'lightning_barrage') && atk.active) {
      const d2 = atk.data; d2.elapsed = (d2.elapsed ?? 0) + dt
      const interval = atk.type === 'lightning_barrage' ? 0.18 : 0.4
      const newIdx = Math.floor((d2.elapsed ?? 0) / interval)
      if (newIdx > (d2.strikeIndex ?? 0) && newIdx <= (d2.count ?? 7)) {
        d2.strikeIndex = newIdx
        // lightning_barrage aims tightly at player — must keep moving to dodge
        const spread = atk.type === 'lightning_barrage' ? 55 : 220
        const hitR = atk.type === 'lightning_barrage' ? 70 : 65
        const tx = p.pos.x + rnd(-spread, spread), ty = p.pos.y + rnd(-spread, spread)
        if (dist(p.pos, v(tx, ty)) < hitR) dealDmgToPlayer(g, d2.dmg ?? 25, wpn, gear, norm(v(p.pos.x - tx, p.pos.y - ty)))
        const lColor = atk.type === 'lightning_barrage' ? '#00EEFF' : '#F1C40F'
        spawnParticles(g, v(tx, ty), atk.type === 'lightning_barrage' ? 22 : 18, lColor, 240); g.screenShake = Math.max(g.screenShake, 0.35)
        if (atk.type === 'lightning_barrage') { spawnParticles(g, v(tx, ty), 8, '#FFFFFF', 160); g.screenShake = Math.max(g.screenShake, 0.5) }
      }
      if ((d2.elapsed ?? 0) >= ((d2.count ?? 7) * interval + 0.25)) { g.bossAttack = null; g.nextAttackTimer = attackGap(g, bossId) }
      return
    }
    if (atk.type === 'lava_barrage' && atk.active) {
      // Drake: a chain of magma eruptions that re-target the player every beat — must keep moving + leaves a lava trail
      const d2 = atk.data; d2.elapsed = (d2.elapsed ?? 0) + dt
      const interval = g.bossEnraged ? 0.2 : 0.24
      const newIdx = Math.floor((d2.elapsed ?? 0) / interval)
      if (newIdx > (d2.strikeIndex ?? 0) && newIdx <= (d2.count ?? 8)) {
        d2.strikeIndex = newIdx
        const tx = clamp(p.pos.x + rnd(-44, 44), 80, WW - 80), ty = clamp(p.pos.y + rnd(-44, 44), 80, WH - 80)
        spawnZone(g, v(tx, ty), 'fire', 56, 16, 1.7)
        if (dist(p.pos, v(tx, ty)) < 62) dealDmgToPlayer(g, d2.dmg ?? 20, wpn, gear, norm(v(p.pos.x - tx, p.pos.y - ty)))
        spawnParticles(g, v(tx, ty), 14, '#FF6600', 230); g.screenShake = Math.max(g.screenShake, 0.4); Sfx.explosion()
      }
      if ((d2.elapsed ?? 0) >= ((d2.count ?? 8) * interval + 0.3)) { g.bossAttack = null; g.nextAttackTimer = attackGap(g, bossId) }
      return
    }
    if (atk.type === 'flame_wave' && atk.active) {
      atk.data.elapsed = (atk.data.elapsed ?? 0) + dt
      const a2 = atk.data.angle ?? 0, hc = (atk.data.coneAngle ?? 0.5) / 2, rng = atk.data.coneRange ?? 320
      const pa = Math.atan2(p.pos.y - b.pos.y, p.pos.x - b.pos.x)
      let df = Math.abs(pa - a2); while (df > Math.PI) df = Math.abs(df - Math.PI * 2)
      if (df <= hc && dist(p.pos, b.pos) < rng) dealDmgToPlayer(g, (atk.data.dmg ?? 20) * dt * 2.5, wpn, gear)
      // visible roaring flame fan — erupts from the snout
      { const mz = BOSS_DEFS[1].size * 0.55, mx = b.pos.x + Math.cos(a2) * mz, my = b.pos.y + Math.sin(a2) * mz
        for (let k = 0; k < 5; k++) { const fa = a2 + rnd(-hc, hc), fd = rnd(0, rng); spawnParticles(g, v(mx + Math.cos(fa) * fd, my + Math.sin(fa) * fd), 1, ['#FF6600', '#FFAA00', '#FF3000'][rndI(0, 2)], 50, 0.4) } }
      if ((atk.data.elapsed ?? 0) >= (atk.data.duration ?? 1.6)) { g.bossAttack = null; g.nextAttackTimer = attackGap(g, bossId) }
      return
    }
    if (atk.type === 'fire_breath' && atk.active) {
      atk.data.elapsed = (atk.data.elapsed ?? 0) + dt
      const a3 = atk.data.angle ?? 0, hc2 = (atk.data.coneAngle ?? 0.4) / 2, rng2 = atk.data.coneRange ?? 260
      const pa2 = Math.atan2(p.pos.y - b.pos.y, p.pos.x - b.pos.x)
      let df2 = Math.abs(pa2 - a3); while (df2 > Math.PI) df2 = Math.abs(df2 - Math.PI * 2)
      if (df2 <= hc2 && dist(p.pos, b.pos) < rng2) dealDmgToPlayer(g, (atk.data.dmg ?? 18) * dt * 1.5, wpn, gear)
      // breath jet pouring from the maw
      { const mz = BOSS_DEFS[1].size * 0.55, mx = b.pos.x + Math.cos(a3) * mz, my = b.pos.y + Math.sin(a3) * mz
        for (let k = 0; k < 6; k++) { const fa = a3 + rnd(-hc2, hc2), fd = rnd(0, rng2); spawnParticles(g, v(mx + Math.cos(fa) * fd, my + Math.sin(fa) * fd), 1, ['#FF6600', '#FFAA00', '#FF3000', '#FFD24A'][rndI(0, 3)], 50, 0.4) } }
      if ((atk.data.elapsed ?? 0) >= (atk.data.duration ?? 2.2)) { g.bossAttack = null; g.nextAttackTimer = attackGap(g, bossId) }
      return
    }
    if (atk.type === 'frost_breath' && atk.active) {
      // Frost Wyrm: a freezing breath cone that chills and leaves ice underfoot
      const d2 = atk.data; d2.elapsed = (d2.elapsed ?? 0) + dt
      const a3 = d2.angle ?? 0, hc2 = (d2.coneAngle ?? 0.5) / 2, rng2 = d2.coneRange ?? 300
      const pa2 = Math.atan2(p.pos.y - b.pos.y, p.pos.x - b.pos.x)
      let df2 = Math.abs(pa2 - a3); while (df2 > Math.PI) df2 = Math.abs(df2 - Math.PI * 2)
      if (df2 <= hc2 && dist(p.pos, b.pos) < rng2) { dealDmgToPlayer(g, (d2.dmg ?? 18) * dt * 1.5, wpn, gear); p.slowTimer = Math.max(p.slowTimer, 1.4) }
      for (let k = 0; k < 8; k++) { const fa = a3 + rnd(-hc2, hc2), fd = rnd(40, rng2); spawnParticles(g, v(b.pos.x + Math.cos(fa) * fd, b.pos.y + Math.sin(fa) * fd), 1, ['#9fe8ff', '#cfe9ff', '#e8f7ff', '#FFFFFF'][rndI(0, 3)], 80, 0.5) }
      if (rndI(0, 5) === 0) { const fa = a3 + rnd(-hc2, hc2), fd = rnd(80, rng2); spawnZone(g, v(b.pos.x + Math.cos(fa) * fd, b.pos.y + Math.sin(fa) * fd), 'ice', 60, 10, 2.4) }
      if ((d2.elapsed ?? 0) >= (d2.duration ?? 2.0)) { g.bossAttack = null; g.nextAttackTimer = attackGap(g, bossId) }
      return
    }
    if (atk.type === 'rock_hail' && atk.active) {
      // Golem: he heaves slabs into the sky — they rain down around you, each with its own ring
      const d2 = atk.data; d2.elapsed = (d2.elapsed ?? 0) + dt
      const gap = g.bossDesperate ? 0.1 : g.bossEnraged ? 0.12 : 0.15, total = d2.duration ?? 3
      while ((d2.strikeIndex ?? 0) * gap <= (d2.elapsed ?? 0) && (d2.strikeIndex ?? 0) * gap < total) { d2.strikeIndex = (d2.strikeIndex ?? 0) + 1; golemHailRock(g, d2) }
      if (Math.random() < dt * 14) { spawnParticles(g, v(b.pos.x + rnd(-40, 40), b.pos.y + rnd(-40, 40)), 2, '#8a7050', 160, 0.6) }
      if ((d2.elapsed ?? 0) >= total + 0.85) { g.bossAttack = null; g.nextAttackTimer = attackGap(g, bossId) }
      return
    }
    if ((atk.type === 'boulder_barrage' || atk.type === 'avalanche') && atk.active) {
      // Golem: the rocks land one after another (later ones had longer to read)
      const d2 = atk.data, ts = d2.targets ?? []; d2.elapsed = (d2.elapsed ?? 0) + dt
      const interval = atk.type === 'avalanche' ? 0.15 : 0.22
      while ((d2.strikeIndex ?? 0) < ts.length && (d2.elapsed ?? 0) >= (d2.strikeIndex ?? 0) * interval) {
        golemRockImpact(g, ts[d2.strikeIndex ?? 0], d2.radius ?? 70, d2.dmg ?? 28, atk.type === 'boulder_barrage', wpn, gear)
        d2.strikeIndex = (d2.strikeIndex ?? 0) + 1
      }
      if ((d2.elapsed ?? 0) >= ts.length * interval + 0.25) { g.bossAttack = null; g.nextAttackTimer = attackGap(g, bossId) }
      return
    }
    if ((atk.type === 'golem_charge' || atk.type === 'king_charge' || atk.type === 'm_charge' || atk.type === 'warden_charge') && atk.active) {
      // Golem: a thundering shoulder charge down the locked lane — smashes boulders in its path
      // (the Hollow King and the Hunter's Bull Charge ride the same lane)
      const d2 = atk.data, a = d2.angle ?? 0, dir = v(Math.cos(a), Math.sin(a))
      const total = atk.type === 'm_charge' ? 380 : atk.type === 'king_charge' ? 470 : atk.type === 'warden_charge' ? 520 : 440, step = Math.max(0, Math.min(950 * dt, total - (d2.traveled ?? 0)))
      d2.traveled = (d2.traveled ?? 0) + step
      const bMin = bossId === 7 ? 40 : 90
      b.pos.x = clamp(b.pos.x + dir.x * step, bMin, WW - bMin); b.pos.y = clamp(b.pos.y + dir.y * step, bMin, WH - bMin)
      if (bossId === 5) { pushOutOfStones(g, b.pos, BOSS_DEFS[5].size * 0.7); if (g.warden) { g.warden.swing = 0.12; g.warden.swingK = 0 } }
      if (bossId === 7) { pushOutOfStones(g, b.pos, 18); hurtKinAt(g, b.pos, 30); if (g.mirror) g.mirror.trail.push({ pos: { ...b.pos }, a: 0.6 }) }
      if (Math.random() < 0.5) spawnParticles(g, b.pos, 3, bossId === 5 ? '#b9a6ff' : bossId === 4 ? '#8a7050' : bossId === 6 ? '#ffd98a' : '#e8dcc0', 140, 0.5)
      if (p.iframeTimer <= 0 && dist(p.pos, b.pos) < BOSS_DEFS[bossId].size + 20) {
        const pd = norm(v(p.pos.x - b.pos.x, p.pos.y - b.pos.y)); dealDmgToPlayer(g, d2.dmg ?? 36, wpn, gear, pd)
        if (bossId === 6) kingLaunch(g, pd, 800)
        else if (bossId === 7) { mirrorOnHit(g); if (g.bigKing <= 0) p.knockbackVel = v(pd.x * 300, pd.y * 300) }
        else if (!gear.includes('stone_heart')) p.knockbackVel = v(pd.x * 340, pd.y * 340)
      }
      if ((d2.traveled ?? 0) >= total) {
        spawnParticles(g, b.pos, 30, '#8a7050', 300); spawnFx(g, 'shock', { ...b.pos }, '#c9a878', 150, 0.45); g.screenShake = Math.max(g.screenShake, 0.7); Sfx.slam()
        if (bossId === 4) golemSkyRocks(g, 5, p.pos, 170, 18, 0.85, 0.12)   // the quarry shakes loose over you
        g.bossAttack = null; g.nextAttackTimer = attackGap(g, bossId)
      }
      return
    }
    if (atk.type === 'm_whirl' && atk.active && g.mirror) {
      // the Hunter's Whirlwind: a spinning blade-storm that walks you down
      const d2 = atk.data, m = g.mirror; d2.elapsed = (d2.elapsed ?? 0) + dt; m.whirl = Math.max(0, (d2.duration ?? 3) - (d2.elapsed ?? 0))
      const dv = v(p.pos.x - b.pos.x, p.pos.y - b.pos.y), dl = Math.hypot(dv.x, dv.y)
      if (dl > 4) { const st = Math.min(dl, 125 * dt); b.pos.x = clamp(b.pos.x + dv.x / dl * st, 40, WW - 40); b.pos.y = clamp(b.pos.y + dv.y / dl * st, 40, WH - 40) }
      pushOutOfStones(g, b.pos, 18)
      if (dl < 105) { const hit = p.iframeTimer <= 0; dealDmgToPlayer(g, d2.dmg ?? 12, wpn, gear, norm(dv)); if (hit && p.iframeTimer > 0) mirrorOnHit(g) }
      hurtKinAt(g, b.pos, 105)
      if (Math.random() < 0.6) spawnParticles(g, b.pos, 2, mirrorTheme(m).accent, 160, 0.3)
      Sfx.whirl()
      if ((d2.elapsed ?? 0) >= (d2.duration ?? 3)) { m.whirl = 0; g.bossAttack = null; g.nextAttackTimer = attackGap(g, bossId) }
      return
    }
    if (atk.type === 'frost_bite' && atk.active) {
      // Frost Wyrm: a fast but SMOOTH lunge along the locked lane (glides, never teleports)
      const d2 = atk.data, a = d2.angle ?? 0, dir = v(Math.cos(a), Math.sin(a))
      const total = 340, step = Math.min(1000 * dt, total - (d2.traveled ?? 0))
      const before = d2.traveled ?? 0; d2.traveled = before + step
      b.pos.x = clamp(b.pos.x + dir.x * step, 90, WW - 90); b.pos.y = clamp(b.pos.y + dir.y * step, 90, WH - 90)
      // freezing ice wake dropped along the path
      if (Math.floor(d2.traveled / 70) > Math.floor(before / 70)) { spawnZone(g, { ...b.pos }, 'ice', 56, 0, 2.0); spawnParticles(g, b.pos, 6, '#9fe8ff', 160, 0.5) }
      // contact damage as it barrels through you
      if (p.iframeTimer <= 0 && dist(p.pos, b.pos) < BOSS_DEFS[bossId].size + 20) {
        const pd = norm(v(p.pos.x - b.pos.x, p.pos.y - b.pos.y)); dealDmgToPlayer(g, d2.dmg ?? 24, wpn, gear, pd)
        if (wpn.id !== 'sword') p.knockbackVel = v(pd.x * 280, pd.y * 280)
      }
      if ((d2.traveled ?? 0) >= total) {
        spawnParticles(g, b.pos, 30, '#cfe9ff', 300); spawnParticles(g, b.pos, 12, '#FFFFFF', 200); spawnFx(g, 'shock', { ...b.pos }, '#7fd4ff', 120, 0.45); Sfx.slam()
        g.bossAttack = null; g.nextAttackTimer = attackGap(g, bossId)
      }
      return
    }
    if (atk.type === 'web_spiral' && atk.active) {
      // Spider: a spinning pinwheel of web bolts — circle the boss to stay in the gaps
      const d2 = atk.data; d2.elapsed = (d2.elapsed ?? 0) + dt
      const idx = Math.floor((d2.elapsed ?? 0) / 0.09)
      if (idx > (d2.strikeIndex ?? 0)) {
        d2.strikeIndex = idx
        const base = (d2.angle ?? 0) + (d2.elapsed ?? 0) * 5.4
        for (const off of [0, Math.PI * 2 / 3, Math.PI * 4 / 3]) {
          const a = base + off
          g.projectiles.push({ id: ++g.nextProjId, pos: { ...b.pos }, vel: v(Math.cos(a) * 205, Math.sin(a) * 205), dmg: d2.dmg ?? 9, radius: 9, fromBoss: true, life: 3.0, color: '#8E44AD', isWeb: true })
        }
        Sfx.webShot()
      }
      if ((d2.elapsed ?? 0) >= (d2.duration ?? 1.4)) { g.bossAttack = null; g.nextAttackTimer = attackGap(g, bossId) }
      return
    }
    if (atk.type === 'fire_sweep' && atk.active) {
      // Drake: a flamethrower cone that sweeps the arena — run around behind it
      const d2 = atk.data; d2.elapsed = (d2.elapsed ?? 0) + dt
      d2.angle = (d2.angle ?? 0) + (d2.count ?? 1) * 1.45 * dt
      const a = d2.angle ?? 0, hc = (d2.coneAngle ?? 0.77) / 2, rng = d2.coneRange ?? 330
      const pa = Math.atan2(p.pos.y - b.pos.y, p.pos.x - b.pos.x)
      let df = Math.abs(pa - a); while (df > Math.PI) df = Math.abs(df - Math.PI * 2)
      if (df <= hc && dist(p.pos, b.pos) < rng) dealDmgToPlayer(g, (d2.dmg ?? 17) * dt * 2.4, wpn, gear)
      // flamethrower jet sweeping from the snout
      { const mz = BOSS_DEFS[1].size * 0.55, mx = b.pos.x + Math.cos(a) * mz, my = b.pos.y + Math.sin(a) * mz
        for (let k = 0; k < 6; k++) { const fa = a + rnd(-hc, hc), fd = rnd(0, rng); spawnParticles(g, v(mx + Math.cos(fa) * fd, my + Math.sin(fa) * fd), 1, ['#FF6600', '#FFAA00', '#FF3000', '#FFD24A'][rndI(0, 3)], 60, 0.45) } }
      if (rndI(0, 30) === 0) Sfx.fireCast()
      if ((d2.elapsed ?? 0) >= (d2.duration ?? 2.2)) { g.bossAttack = null; g.nextAttackTimer = attackGap(g, bossId) }
      return
    }
    if (atk.type === 'storm_rings' && atk.active) {
      // Griffin: expanding rings of lightning with shifting gaps — weave outward
      const d2 = atk.data; d2.elapsed = (d2.elapsed ?? 0) + dt
      const interval = 0.55, total = d2.count ?? 3
      const idx = Math.floor((d2.elapsed ?? 0) / interval)
      if (idx > (d2.strikeIndex ?? 0) && idx <= total) {
        d2.strikeIndex = idx
        const n = 10, off = idx * 0.3
        for (let i = 0; i < n; i++) { const a = off + i / n * Math.PI * 2; g.projectiles.push({ id: ++g.nextProjId, pos: { ...b.pos }, vel: v(Math.cos(a) * 235, Math.sin(a) * 235), dmg: d2.dmg ?? 10, radius: 8, fromBoss: true, life: 3.2, color: '#00EEFF', isLightning: true, trail: [] }) }
        spawnParticles(g, b.pos, 12, '#7DFFB0', 180); g.screenShake = Math.max(g.screenShake, 0.3); Sfx.thunder()
      }
      if ((d2.elapsed ?? 0) >= (total * interval + 0.3)) { g.bossAttack = null; g.nextAttackTimer = attackGap(g, bossId) }
      return
    }
    if (!atk.active && atk.elapsed >= atk.telegraphTime) {
      atk.active = true
      if (!CHANNELED.has(atk.type)) {
        resolveBossAttack(g, bossId, wpn, gear); g.bossAttack = null; g.nextAttackTimer = attackGap(g, bossId)
      }
    }
  } else if (bossId === 8) {
    // the Dragon runs its own attacks (dragonWorld)
  } else if (bossId === 7) {
    if (g.nextAttackTimer <= 0 && b.stunTimer <= 0 && g.mirror && g.mirror.dashT <= 0) {
      const mp = mirrorPick(g)
      if (mp) startBossAttack(g, 7, mp); else g.nextAttackTimer = 0.3
    }
  } else if (bossId === 6) {
    if (g.nextAttackTimer <= 0 && b.stunTimer <= 0 && g.king?.stage === 'fight') startBossAttack(g, 6, kingPick(g))
  } else if (g.nextAttackTimer <= 0 && b.stunTimer <= 0 && !(bossId === 2 && g.griffinState.mode === 3) && !(g.golem && g.golem.split === 1)) {
    let next: string
    if (g.comboQueue.length) next = g.comboQueue.shift()!
    else {
      next = selectBossAttack(bossId, g.bossEnraged, g.bossDesperate, dist(p.pos, b.pos), g.wyrmFlying, g.golem ? golemMode(g) : 'normal', !!g.warden?.shield)
      // chain a fresh (non-channelled) attack into a telegraphed multi-hit combo
      if (!CHANNELED.has(next) && COMBOS[bossId].length && Math.random() < comboChance(g, bossId)) {
        const tpl = COMBOS[bossId][rndI(0, COMBOS[bossId].length - 1)]
        next = tpl[0]
        for (let i = 1; i < tpl.length; i++) g.comboQueue.push(tpl[i])
      }
    }
    startBossAttack(g, bossId, next)
  }
  })()

  const hpFrac = b.hp / b.maxHp
  // ── PHASE 2 — Enrage ──
  if (bossId !== 8 && !g.bossEnraged && hpFrac <= bossDef.enrageAt) {
    g.bossEnraged = true; g.screenShake = 0.95; g.hitstop = Math.max(g.hitstop, 0.08); spawnParticles(g, b.pos, 40, '#FF4444', 360)
    Sfx.roar()
    const p2Sub = bossId === 0 ? 'Venom floods the lair' : bossId === 1 ? 'The molten core ignites' : bossId === 3 ? 'The blizzard rises' : bossId === 4 ? `He braces — only ranged attacks reach the core! (${TOUCH_HUD ? 'SWAP' : 'TAB'})` : bossId === 5 ? 'Heavier waves pour through the gate' : bossId === 6 ? 'His crown blazes — the blows come faster' : bossId === 7 ? 'The Hunter stops holding back' : 'The storm answers her call'
    if (bossId === 4) golemOpenCore(g, 15, 0.10)
    g.phaseBanner = { text: bossId === 4 ? 'PHASE 2 — CORE EXPOSED' : 'PHASE 2 — ENRAGED', sub: p2Sub, timer: 2.8 }
  }
  // ── PHASE 3 — Desperate (final stand at low HP) ──
  if (bossId !== 8 && !g.bossDesperate && hpFrac <= (bossId === 4 ? 0.30 : bossDef.enrageAt * 0.45)) {
    g.bossDesperate = true; g.bossEnraged = true
    g.bossAttack = null            // cancel any wind-up
    g.comboQueue = []              // fresh start for the final stand
    g.nextAttackTimer = 0.6        // attack again quickly
    g.screenShake = 1.4; g.hitstop = Math.max(g.hitstop, 0.10)
    spawnParticles(g, b.pos, 60, '#FFFFFF', 480); spawnParticles(g, b.pos, 40, bossDef.color, 420)
    Sfx.phaseShift()
    // shockwave nova — punishes anyone hugging the boss at the transition
    const novaR = bossDef.size + 150
    if (dist(p.pos, b.pos) < novaR && p.iframeTimer <= 0) dealDmgToPlayer(g, 26, wpn, gear, norm(v(p.pos.x - b.pos.x, p.pos.y - b.pos.y)))
    const p3Sub = bossId === 0 ? 'She calls her brood!' : bossId === 1 ? 'The arena turns to magma!' : bossId === 3 ? 'It frenzies — keep matching its stance!' : bossId === 4 ? 'He tears the quarry in two — no way across: dodge the rockfall, get to the edge, shoot his core!' : bossId === 5 ? 'The ward reforms faster — and he fights through every wave!' : bossId === 6 ? 'He will not fall while the little ones need him' : bossId === 7 ? 'Cornered — every ability, all at once' : 'A storm of blades takes wing!'
    g.phaseBanner = { text: 'PHASE 3 — DESPERATE', sub: p3Sub, timer: 3.0 }
    // ── signature phase-3 openers ──
    if (bossId === 0) {
      g.bossDmgTakenMult = 0.55             // Spider hardens her carapace — far tankier in her final stand
      spawnSpiderlings(g, 4)               // Spider: flood the arena with brood
    } else if (bossId === 1) {
      // Drake: eruption — a ring of lava erupts around her, then a molten wake follows (see below)
      for (let i = 0; i < 10; i++) {
        const a = i / 10 * Math.PI * 2, rr = bossDef.size + 92
        spawnZone(g, v(clamp(b.pos.x + Math.cos(a) * rr, 80, WW - 80), clamp(b.pos.y + Math.sin(a) * rr, 80, WH - 80)), 'fire', 60, 14, 4.5)
        spawnParticles(g, v(b.pos.x + Math.cos(a) * rr, b.pos.y + Math.sin(a) * rr), 8, '#FF6600', 130, 0.6)
      }
      g.sigTimer = 0.36
    } else if (bossId === 6) {
      // Hollow King: the floor — he cannot be finished until he shields a little one (see kingWorld)
      g.bossDmgTakenMult = 0.85; if (g.king) g.king.floorOn = true
      g.sigTimer = 1e9
    } else if (bossId === 7) {
      g.sigTimer = 1e9
    } else if (bossId === 5) {
      // Hollow Warden: harder armour in his last stand; windows shorten (see wardenWorld)
      g.bossDmgTakenMult = 0.85
      g.sigTimer = 1e9
    } else if (bossId === 4) {
      // Faultbreaker: grabs the floor and splits the quarry; the chasm stays for the rest of the fight
      g.bossDmgTakenMult = 0.8
      golemStartSplit(g)
    } else if (bossId === 3) {
      // Frost Wyrm: enters a frenzy but KEEPS its stance discipline — lands in melee stance and swaps faster from here
      g.bossDmgTakenMult = 0.6              // final stand: hardened scales — ~1.67x effective HP for the last stage
      g.wyrmFlying = false; g.dmgGate = 'melee'; g.wyrmStagger = 0; g.wyrmPhaseTimer = 1.6
      for (let i = 0; i < 12; i++) { const a = i / 12 * Math.PI * 2, rr = bossDef.size + 90
        spawnZone(g, v(clamp(b.pos.x + Math.cos(a) * rr, 80, WW - 80), clamp(b.pos.y + Math.sin(a) * rr, 80, WH - 80)), 'ice', 56, 12, 4.0)
        spawnParticles(g, v(b.pos.x + Math.cos(a) * rr, b.pos.y + Math.sin(a) * rr), 8, '#9fe8ff', 150, 0.6) }
      g.sigTimer = 0.5
    } else {
      // Griffin: takes wing and looses a feather storm; flies faster and more erratically
      fireFeatherVolley(g, 14, 240, 13, g.gtime)
      g.bossFlightSpeed *= 1.32
      g.sigTimer = 1.2
    }
  }

  // ── Phase-3 signature mechanics (ongoing): drake molten wake / griffin feather storm ──
  if (g.bossDesperate && b.stunTimer <= 0 && g.phase === 'playing') {
    g.sigTimer -= dt
    if (g.sigTimer <= 0) {
      if (bossId === 1) {
        // Drake leaves a trail of fire under her body as she slithers — area denial that evolves
        spawnZone(g, { x: b.pos.x, y: b.pos.y }, 'fire', 56, 14, 3.0)
        spawnParticles(g, b.pos, 4, '#FF7700', 90, 0.5)
        g.sigTimer = 0.36
      } else if (bossId === 2) {
        // Griffin rains radial feather volleys — keep moving to thread the gaps
        fireFeatherVolley(g, g.bossEnraged ? 12 : 10, 250, 12, g.gtime * 1.3)
        g.sigTimer = 1.5
      } else {
        g.sigTimer = 1.0
      }
    }
  }

  // Boss death
  if (b.hp <= 0 && g.phase === 'playing' && bossId === 6 && wpn.id !== 'hollow') startCutscene(g, wpn, gear)
  if (b.hp <= 0 && g.phase === 'playing') {
    if (g.mirror) for (const kn of g.kin) if (kn.state === 'run') g.mirror.survivors++   // everyone still running makes it out
    g.phase = 'dying'; g.bossDeathAnim = bossId === 8 ? 5.5 : 3.0; g.bossAttack = null; g.screenShake = 1.5; g.hitstop = 0.16; g.minions = []
    spawnParticles(g, b.pos, 90, '#F1C40F', 400); spawnParticles(g, b.pos, 45, bossDef.color, 320); spawnParticles(g, b.pos, 22, '#FFFFFF', 550)
    Sfx.death()
  }

  // Decay
  g.damageNums = g.damageNums.filter(d2 => { d2.life -= dt; d2.pos.y -= 30 * dt; d2.pos.x += (d2.vx ?? 0) * dt; if (d2.vx) d2.vx *= Math.pow(0.05, dt); return d2.life > 0 })
  g.particles = g.particles.filter(pt => { pt.life -= dt; pt.pos.x += pt.vel.x * dt; pt.pos.y += pt.vel.y * dt; pt.vel.x *= Math.pow(0.15, dt); pt.vel.y *= Math.pow(0.15, dt); return pt.life > 0 })
  if (g.particles.length > MAX_PARTICLES) g.particles.splice(0, g.particles.length - MAX_PARTICLES)
  if (bossId === 1) {
    const spawnRate = g.bossEnraged ? 26 : 16
    if (Math.random() < dt * spawnRate) {
      const side = Math.random() > 0.5 ? 1 : -1
      const cols = ['#FF6600','#FF4500','#E67E22','#FFAA00','#FF2200','#FF7700']
      g.lavaParticles.push({ id: ++g.nextPartId, pos: v(b.pos.x + rnd(-bossDef.size*0.9, bossDef.size*0.9), b.pos.y + rnd(-bossDef.size*0.3, bossDef.size*0.55)), vel: v(rnd(-28, 28) + side * rnd(8, 36), rnd(-95, -28)), life: rnd(0.5, 1.5), maxLife: 1.5, color: cols[Math.floor(Math.random()*cols.length)], size: rnd(2.5, 7) })
      Sfx.lavaBubble()   // ambient molten blub (throttled internally)
    }
    g.lavaParticles = g.lavaParticles.filter(pt => { pt.life -= dt; pt.pos.x += pt.vel.x * dt; pt.pos.y += pt.vel.y * dt; return pt.life > 0 })
    // Tail whip — player takes damage if they touch the tail tip
    if (g.tailWhipCd > 0) { g.tailWhipCd -= dt } else if (p.iframeTimer <= 0) {
      // Walk the trail backward from head to find the tail tip position
      const tl2 = g.snakeTrail
      const BODY_LEN = bossDef.size * 3.5  // total snake body length in px
      let tailX = b.pos.x, tailY = b.pos.y
      if (tl2.length > 0) {
        let walked = 0, wpx2 = b.pos.x, wpy2 = b.pos.y
        for (let ti2 = tl2.length - 1; ti2 >= 0; ti2--) {
          const dx2 = tl2[ti2].x - wpx2, dy2 = tl2[ti2].y - wpy2
          const d2 = Math.sqrt(dx2*dx2 + dy2*dy2)
          if (walked + d2 >= BODY_LEN) {
            const fr3 = (BODY_LEN - walked) / d2
            tailX = wpx2 + dx2*fr3; tailY = wpy2 + dy2*fr3; break
          }
          walked += d2; wpx2 = tl2[ti2].x; wpy2 = tl2[ti2].y
          if (ti2 === 0) { tailX = tl2[0].x; tailY = tl2[0].y }
        }
      }
      if (dist(p.pos, v(tailX, tailY)) < 50) {
        dealDmgToPlayer(g, 10, wpn, gear, norm(v(p.pos.x - tailX, p.pos.y - tailY)))
        g.tailWhipCd = 1.1
        spawnParticles(g, v(tailX, tailY), 6, '#FF6600', 110)
      }
    }
  }
}

/* ═══ WEAPON FAMILY THEMING — drives ability colours, particles, lingering FX & layered SFX per loadout ═══ */
type WFam = 'starter' | 'spider' | 'drake' | 'griffin'
interface WTheme { fam: WFam; main: string; accent: string; particle: string; zone: 'poison' | 'fire' | 'lightning' | null }
function weaponTheme(wid: string): WTheme {
  switch (wid) {
    case 'dragon_tooth':  return { fam: 'drake',   main: '#ff5a1a', accent: '#ffe0a0', particle: '#ff7a2a', zone: 'fire' }
    case 'dagger':        return { fam: 'spider',  main: '#8E44AD', accent: '#9ACD00', particle: '#A569BD', zone: 'poison' }
    case 'venom_bow':     return { fam: 'spider',  main: '#8E44AD', accent: '#9ACD00', particle: '#7FBA00', zone: 'poison' }
    case 'greatsword':    return { fam: 'drake',   main: '#E67E22', accent: '#FFD24A', particle: '#FF6600', zone: 'fire' }
    case 'fire_staff':    return { fam: 'drake',   main: '#FF4500', accent: '#FFB02A', particle: '#FF6A1A', zone: 'fire' }
    case 'thunder_sword': return { fam: 'griffin', main: '#F1C40F', accent: '#FFFFFF', particle: '#FFF080', zone: 'lightning' }
    case 'storm_bow':     return { fam: 'griffin', main: '#5fe0ff', accent: '#FFFFFF', particle: '#7DFFB0', zone: 'lightning' }
    case 'bow':           return { fam: 'starter', main: '#2ECC71', accent: '#A9DFBF', particle: '#27AE60', zone: null }
    case 'staff':         return { fam: 'starter', main: '#9B59B6', accent: '#CE9EE8', particle: '#9B59B6', zone: null }
    default:              return { fam: 'starter', main: '#E74C3C', accent: '#FFD24A', particle: '#E74C3C', zone: null }
  }
}
// layered family-flavour sound on top of an ability's base SFX (starters stay clean & simple)
function famSfx(th: WTheme, kind: 'cast' | 'impact' | 'whoosh') {
  if (th.fam === 'spider') { if (kind === 'impact') Sfx.poisonHit(); else if (kind === 'cast') Sfx.webShot(); else Sfx.gust() }
  else if (th.fam === 'drake') { if (kind === 'impact') Sfx.explosion(); else if (kind === 'cast') Sfx.fireCast(); else Sfx.emberSizzle() }
  else if (th.fam === 'griffin') { if (kind === 'impact') Sfx.thunder(); else if (kind === 'cast') Sfx.zap(); else Sfx.gust() }
}
// themed ability impact — shockwave/nova/particles in the family palette + a lingering COSMETIC (dps 0) pool
function themedBurst(g: GS, pos: V2, th: WTheme, radius: number, big: boolean) {
  spawnFx(g, 'shock', { ...pos }, th.main, radius, big ? 0.55 : 0.42)
  spawnFx(g, 'nova', { ...pos }, th.accent, radius * 0.55, 0.3)
  if (th.fam === 'griffin') spawnFx(g, 'star', { ...pos }, th.accent, radius * 0.5, 0.3, 0.6)
  spawnParticles(g, pos, big ? 22 : 13, th.particle, big ? 280 : 200)
  spawnParticles(g, pos, big ? 9 : 5, th.accent, big ? 180 : 130, 0.4)
  if (th.zone) spawnZone(g, { ...pos }, th.zone, radius * 0.5, 0, big ? 1.6 : 1.1)
}

/* ═══ ABILITIES ═══ */
/* ═══ THE HOLLOWLING — a little one with no gear and a few tricks ═══ */
function hollowAbility(g: GS, idx: number, tgt: V2) {
  const p = g.player
  const reach = (max: number) => { const d = dist(p.pos, tgt); return d > max ? v(p.pos.x + (tgt.x - p.pos.x) / d * max, p.pos.y + (tgt.y - p.pos.y) / d * max) : { ...tgt } }
  if (idx === 0) {
    // Lantern Toss: lob the lantern — it bursts in spirit fire
    const to = reach(440)
    g.skyArrows.push({ id: ++g.nextProjId, targetPos: to, warnTimer: 0.5, hit: false, dmg: 170, kind: 'lantern', col: '#ffcf6b' })
    g.attackFlash = { angle: Math.atan2(to.y - p.pos.y, to.x - p.pos.x), timer: 0.3, maxTimer: 0.3, type: 'shot', color: '#ffcf6b' }
    spawnParticles(g, p.pos, 8, '#ffcf6b', 120); Sfx.cast()
  } else if (idx === 1) {
    // Pile On!: the others come running
    for (let i = 0; i < 5; i++) { const a = i / 5 * Math.PI * 2; g.buddies.push({ id: ++g.nextProjId, pos: v(p.pos.x + Math.cos(a) * 26, p.pos.y + Math.sin(a) * 26), t: 5, bite: rnd(0, 0.4), face: a }) }
    spawnParticles(g, p.pos, 16, '#ffcf6b', 150); spawnFx(g, 'nova', { ...p.pos }, '#ffcf6b', 50, 0.35); Sfx.summon()
  } else if (idx === 2) {
    // Burrow: dig under (untouchable), erupt beneath the target
    g.burrow = { t: 0.55, dir: reach(380) }
    p.targetPos = null; p.iframeTimer = Math.max(p.iframeTimer, 0.7)
    spawnParticles(g, p.pos, 18, '#6e5a44', 160, 0.6); Sfx.dodge()
  } else {
    // Little Big King: the crown fits, for a while
    g.bigKing = 7
    spawnFx(g, 'nova', { ...p.pos }, '#ffd98a', 90, 0.45); spawnFx(g, 'shock', { ...p.pos }, '#ffd98a', 130, 0.5); spawnParticles(g, p.pos, 30, '#ffd98a', 240)
    g.damageNums.push({ id: ++g.nextDmgId, pos: { x: p.pos.x, y: p.pos.y - 50 }, val: 0, life: 1.4, maxLife: 1.4, isPlayer: false, vx: 0, text: 'LONG LIVE THE KING' })
    g.screenShake = Math.max(g.screenShake, 0.5); Sfx.roar()
  }
}
function hollowWorld(g: GS, dt: number, gear: GearId[]) {
  const p = g.player, b = g.boss, bd = BOSS_DEFS[g.bid]
  if (g.bigKing > 0) { g.bigKing = Math.max(0, g.bigKing - dt); if (g.bigKing <= 0) { spawnParticles(g, p.pos, 16, '#ffd98a', 160); spawnFx(g, 'nova', { ...p.pos }, '#ffd98a', 40, 0.3) } }
  if (g.burrow) {
    const bu = g.burrow; bu.t -= dt
    const d = v(bu.dir.x - p.pos.x, bu.dir.y - p.pos.y), dl = Math.hypot(d.x, d.y)
    if (dl > 1) { const st = Math.min(dl, Math.max(260, dl / Math.max(bu.t, 0.05)) * dt); p.pos.x = clamp(p.pos.x + d.x / dl * st, 20, WW - 20); p.pos.y = clamp(p.pos.y + d.y / dl * st, 20, WH - 20); p.facing = Math.atan2(d.y, d.x) }
    p.iframeTimer = Math.max(p.iframeTimer, 0.15); p.moving = true
    if (Math.random() < 0.7) spawnParticles(g, p.pos, 2, ['#6e5a44', '#8a7050', '#3f3226'][rndI(0, 2)], 90, 0.5)
    if (bu.t <= 0) {
      g.burrow = null
      pushOutOfStones(g, p.pos, g.bigKing > 0 ? 20 : 10)   // never erupt inside a stone
      if (dist(b.pos, p.pos) < bd.size + 100) { dealDmgToBoss(g, 140, gear, 'melee'); b.stunTimer = Math.max(b.stunTimer, g.mirror ? 0.6 : 0.9) }
      for (const m of g.minions) if (m.hp > 0 && dist(m.pos, p.pos) < 100) dealDmgToMinion(g, m, 140, 'any')
      spawnParticles(g, p.pos, 30, '#8a7050', 280); spawnParticles(g, p.pos, 10, '#ffcf6b', 200)
      spawnFx(g, 'shock', { ...p.pos }, '#c9a878', 100, 0.4); g.screenShake = Math.max(g.screenShake, 0.6); Sfx.slam()
    }
  }
  if (!g.buddies.length) return
  g.buddies = g.buddies.filter(bu => {
    bu.t -= dt
    if (bu.t <= 0 || g.phase !== 'playing') { spawnParticles(g, bu.pos, 6, '#ffcf6b', 80, 0.4); return false }
    let tg = b.pos, tsz = bd.size
    let md = 260
    for (const m of g.minions) { if (m.hp <= 0) continue; const dm = dist(bu.pos, m.pos); if (dm < md) { md = dm; tg = m.pos; tsz = m.kind === 'clone' ? 40 : m.kind === 'guard' ? 22 : 14 } }
    const d = v(tg.x - bu.pos.x, tg.y - bu.pos.y), dl = Math.hypot(d.x, d.y)
    bu.face = Math.atan2(d.y, d.x)
    const jit = Math.sin(g.gtime * 9 + bu.id) * 0.5
    if (dl > tsz + 10) { bu.pos.x += (d.x / dl - d.y / dl * jit) * 260 * dt; bu.pos.y += (d.y / dl + d.x / dl * jit) * 260 * dt }
    else {
      bu.bite -= dt
      if (bu.bite <= 0) {
        bu.bite = 0.45
        const m = g.minions.find(mm => mm.hp > 0 && mm.pos === tg)
        if (m) dealDmgToMinion(g, m, 12, 'any'); else dealDmgToBoss(g, 12, gear, 'melee')
        spawnParticles(g, v(tg.x + rnd(-10, 10), tg.y + rnd(-10, 10)), 3, '#ffcf6b', 90, 0.3)
      }
    }
    return true
  })
}

function activateAbility(g: GS, idx: number, wpn: WeaponDef, gear: GearId[], abilityTarget: V2, bossId: BossId) {
  const p = g.player, b = g.boss
  const th = weaponTheme(getWeaponId(wpn, gear))
  if (wpn.id === 'sword') Sfx.swing(); else if (wpn.id === 'bow') Sfx.shot()
  if (wpn.id === 'staff') g.mageCircle = Math.max(g.mageCircle, 0.6)
  if (wpn.id === 'hollow') { hollowAbility(g, idx, abilityTarget); void th; void b; void bossId; return }

  if (idx === 0 && gear.includes('fire_staff')) {
    const dir = norm(v(abilityTarget.x - p.pos.x, abilityTarget.y - p.pos.y))
    g.projectiles.push({ id: ++g.nextProjId, pos: { ...p.pos }, vel: v(dir.x * 420, dir.y * 420), dmg: 270, radius: 16, fromBoss: false, life: 4.0, color: '#FF4500', aoe: 120, isFireball: true, trail: [] })
    spawnParticles(g, p.pos, 18, '#FF6A1A', 200); spawnParticles(g, p.pos, 8, '#FFF7C0', 130, 0.35)
    spawnFx(g, 'rune', p.pos, '#FF6A1A', 40, 0.5); spawnFx(g, 'star', p.pos, '#FFD24A', 26, 0.26, Math.atan2(dir.y, dir.x))
    Sfx.fireCast(); Sfx.fireball()
    return
  }

  if (wpn.id === 'bow') {
    if (idx === 0) { // Power Shot
      const dir = norm(v(abilityTarget.x - p.pos.x, abilityTarget.y - p.pos.y))
      const ps = gear.includes('storm_bow') ? '#5fe0ff' : gear.includes('venom_bow') ? '#9B59B6' : '#F1C40F'
      g.projectiles.push({ id: ++g.nextProjId, pos: { ...p.pos }, vel: v(dir.x * 560, dir.y * 560), dmg: 120, radius: 14, fromBoss: false, life: 4.0, color: ps, isPowerShot: true, trail: [] })
      spawnParticles(g, p.pos, 18, ps, 200)
      const psA = Math.atan2((abilityTarget.y - p.pos.y), (abilityTarget.x - p.pos.x))
      g.attackFlash = { angle: psA, timer: 0.4, maxTimer: 0.4, type: 'power_shot', color: ps }
      spawnFx(g, 'star', p.pos, ps, 30, 0.26, psA); g.screenShake = Math.max(g.screenShake, 0.22)
      Sfx.powerShot(); famSfx(th, 'cast')
    } else if (idx === 1) { // Trap
      g.slowTraps.push({ id: ++g.nextTrapId, pos: { ...abilityTarget }, life: 20.0, fromPlayer: true, col: th.main, zone: th.zone })
      if (g.dragon ? dragonSurf(g, abilityTarget).d < 22 : dist(b.pos, abilityTarget) < BOSS_DEFS[bossId].size + 22) { dealDmgToBoss(g, 130, gear); b.slowTimer = 3.0 }
      spawnParticles(g, abilityTarget, 10, th.particle, 90, 0.65)
      spawnFx(g, 'rune', { ...abilityTarget }, th.main, 26, 0.5)
      Sfx.trapSet(); famSfx(th, 'cast')
    } else if (idx === 2) { // Shadow Dash
      const dir = p.targetPos ? norm(v(p.targetPos.x - p.pos.x, p.targetPos.y - p.pos.y)) : norm(v(p.pos.x - b.pos.x, p.pos.y - b.pos.y))
      p.dodgeTimer = 0.38; p.dodgeVel = v(dir.x * 540, dir.y * 540); p.iframeTimer = 0.38
      for (let i = 0; i < 6; i++) p.shadowDashTrail.push({ pos: { ...p.pos }, a: 0.7 - i * 0.08 })
      spawnParticles(g, p.pos, 12, th.particle, 130, 0.4)
      spawnFx(g, 'nova', p.pos, th.main, 42, 0.3)
      Sfx.dodge(); famSfx(th, 'whoosh')
      g.attackFlash = { angle: Math.atan2(dir.y, dir.x), timer: 0.25, maxTimer: 0.25, type: 'shadow', color: th.main }
    } else if (idx === 3) { // Rain of Arrows
      for (let i = 0; i < 3; i++) {
        const perp = Math.atan2(b.pos.y - p.pos.y, b.pos.x - p.pos.x) + Math.PI / 2
        const tx = clamp(abilityTarget.x + Math.cos(perp) * (i - 1) * 100, 50, WW - 50)
        const ty = clamp(abilityTarget.y + Math.sin(perp) * (i - 1) * 100, 50, WH - 50)
        g.skyArrows.push({ id: ++g.nextProjId, targetPos: v(tx, ty), warnTimer: 1.2 + i * 0.25, hit: false, dmg: 80, col: th.main, zone: th.zone })
      }
      spawnParticles(g, p.pos, 10, th.particle, 120, 0.4)
      spawnFx(g, 'rune', p.pos, th.main, 34, 0.5); spawnFx(g, 'star', p.pos, th.accent, 26, 0.28)
      Sfx.rainArrows(); famSfx(th, 'cast')
    }
  } else if (wpn.id === 'sword') {
    if (idx === 0) { // Ground Slam
      if (g.dragon ? dragonSurf(g, p.pos).d < 140 : dist(p.pos, b.pos) < 140 + BOSS_DEFS[bossId].size) { dealDmgToBoss(g, 130, gear, 'melee'); g.screenShake = Math.max(g.screenShake, 0.7) }
      g.minions.forEach(m => { if (m.hp > 0 && dist(p.pos, m.pos) < 140) dealDmgToMinion(g, m, 130, 'melee') })
      themedBurst(g, p.pos, th, 150, true)
      Sfx.slam(); famSfx(th, 'impact')
    } else if (idx === 1) { // Rage
      g.rageActive = true; g.rageTimer = 8.0; spawnParticles(g, p.pos, 22, th.particle, 190)
      spawnFx(g, 'nova', p.pos, th.accent, 62, 0.4); spawnFx(g, 'shock', p.pos, th.main, 72, 0.45)
      Sfx.rage(); famSfx(th, 'cast')
    } else if (idx === 2) { // Bull Charge
      const dir = norm(v(abilityTarget.x - p.pos.x, abilityTarget.y - p.pos.y))
      g.bullChargeDash = { active: true, vel: v(dir.x * 640, dir.y * 640), timer: 0.4 }; p.iframeTimer = 0.4
      spawnFx(g, 'star', p.pos, th.main, 32, 0.28, Math.atan2(dir.y, dir.x)); spawnParticles(g, p.pos, 12, th.particle, 150)
      Sfx.charge(); famSfx(th, 'whoosh')
    } else if (idx === 3) { // Whirlwind
      g.whirlwindActive = true; g.whirlwindTimer = 3.0; spawnParticles(g, p.pos, 22, th.particle, 190)
      spawnFx(g, 'shock', p.pos, th.main, 120, 0.42)
      Sfx.whirl(); famSfx(th, 'whoosh')
    }
  } else { // staff
    if (idx === 0) { // Arcane Bolt
      const dir = norm(v(abilityTarget.x - p.pos.x, abilityTarget.y - p.pos.y))
      g.projectiles.push({ id: ++g.nextProjId, pos: { ...p.pos }, vel: v(dir.x * 600, dir.y * 600), dmg: 185, radius: 13, fromBoss: false, life: 4.0, color: '#9B59B6', isArcane: true, trail: [] })
      spawnParticles(g, p.pos, 14, '#9B59B6', 180); Sfx.arcaneBolt()
      spawnFx(g, 'rune', p.pos, '#9B59B6', 34, 0.45); spawnFx(g, 'star', p.pos, '#CE9EE8', 24, 0.24, Math.atan2(dir.y, dir.x))
      g.attackFlash = { angle: Math.atan2(dir.y, dir.x), timer: 0.35, maxTimer: 0.35, type: 'magic', color: '#9B59B6' }
    } else if (idx === 1) { // Mana Shield — blocks ALL incoming damage for its duration
      g.manaShieldTimer = 2.5
      p.iframeTimer = Math.max(p.iframeTimer, 2.5)
      spawnParticles(g, p.pos, 22, th.particle, 150); spawnFx(g, 'rune', p.pos, th.main, 30, 0.5); Sfx.shieldUp()
      if (th.fam === 'drake') Sfx.fireCast()
      g.screenShake = Math.max(g.screenShake, 0.12)
    } else if (idx === 2) { // Arcane Surge — blink toward cursor and erupt in a nova on arrival
      const dir = norm(v(abilityTarget.x - p.pos.x, abilityTarget.y - p.pos.y))
      const fire = gear.includes('fire_staff'), col = fire ? '#FF6A1A' : '#9B59B6'
      const blinkDist = Math.min(dist(p.pos, abilityTarget), 300)
      const origin = { ...p.pos }
      spawnFx(g, 'nova', origin, col, 48, 0.3); spawnParticles(g, origin, 12, col, 200); Sfx.blink()   // implosion at the departure point
      for (let i = 0; i < 6; i++) p.shadowDashTrail.push({ pos: { ...p.pos }, a: 0.7 - i * 0.1 })
      p.pos.x = clamp(p.pos.x + dir.x * blinkDist, 20, WW - 20)
      p.pos.y = clamp(p.pos.y + dir.y * blinkDist, 20, WH - 20)
      p.iframeTimer = Math.max(p.iframeTimer, 0.4)
      const novaR = 130, novaDmg = 175
      if (g.dragon ? dragonSurf(g, p.pos).d < novaR : dist(b.pos, p.pos) < novaR + BOSS_DEFS[bossId].size) dealDmgToBoss(g, novaDmg, gear)
      g.minions.forEach(m => { if (m.hp > 0 && dist(m.pos, p.pos) < novaR) { dealDmgToMinion(g, m, novaDmg, 'ranged'); const kd = norm(v(m.pos.x - p.pos.x, m.pos.y - p.pos.y)); m.pos.x += kd.x * 42; m.pos.y += kd.y * 42 } })
      spawnParticles(g, p.pos, 30, col, 340); spawnParticles(g, p.pos, 14, '#FFFFFF', 210)
      spawnFx(g, 'shock', p.pos, col, novaR, 0.5); spawnFx(g, 'nova', p.pos, fire ? '#FFD24A' : '#CE9EE8', 95, 0.32)
      if (fire) { spawnParticles(g, p.pos, 10, '#FFD24A', 170); spawnZone(g, p.pos, 'fire', 72, 12, 1.8); Sfx.fireCast(); Sfx.explosion() } else { Sfx.ability() }
      g.screenShake = Math.max(g.screenShake, 0.5); g.mageCircle = Math.max(g.mageCircle, 0.5)
      g.attackFlash = { angle: Math.atan2(dir.y, dir.x), timer: 0.3, maxTimer: 0.3, type: 'shadow', color: col }
    } else if (idx === 3) { // Meteor
      g.skyArrows.push({ id: ++g.nextProjId, targetPos: { ...abilityTarget }, warnTimer: 1.2, hit: false, dmg: 430, kind: 'meteor' })
      spawnParticles(g, p.pos, 12, gear.includes('fire_staff') ? '#FF6A1A' : '#9B59B6', 130, 0.5)
      spawnFx(g, 'rune', p.pos, gear.includes('fire_staff') ? '#FF6A1A' : '#9B59B6', 42, 0.6); Sfx.meteorCast()
    }
  }
}
// PIECE_3_START

/* ═══ RENDERERS ═══ */
function rrect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath()
  ctx.moveTo(x+r,y); ctx.lineTo(x+w-r,y); ctx.quadraticCurveTo(x+w,y,x+w,y+r)
  ctx.lineTo(x+w,y+h-r); ctx.quadraticCurveTo(x+w,y+h,x+w-r,y+h)
  ctx.lineTo(x+r,y+h); ctx.quadraticCurveTo(x,y+h,x,y+h-r)
  ctx.lineTo(x,y+r); ctx.quadraticCurveTo(x,y,x+r,y)
  ctx.closePath()
}

// irregular rock outline (path only — caller fills/strokes); deterministic per seed
function rockPoly(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, n: number, seed: number) {
  ctx.beginPath()
  for (let i = 0; i < n; i++) {
    const a = i / n * Math.PI * 2 + seed * 0.37, rr = r * (0.8 + 0.2 * Math.sin(i * 2.7 + seed))
    if (i === 0) ctx.moveTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr); else ctx.lineTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr)
  }
  ctx.closePath()
}
// the Split Quarry chasm: a widening crack (phase 3 wind-up), then an open abyss — no crossing
function renderChasm(ctx: CanvasRenderingContext2D, g: GS, t: number) {
  const gm = g.golem; if (!gm || gm.split === 0) return
  const ax = gm.axis === 'x', other = ax ? WH : WW
  const P = (c: number, a: number): [number, number] => ax ? [c, a] : [a, c]
  const jit = (a: number, k: number) => Math.sin(a * 0.045 + k) * 9 + Math.sin(a * 0.11 + k * 2) * 5
  const L = gm.at - gm.half, R = gm.at + gm.half
  ctx.save()
  if (gm.split === 1) {
    const prog = clamp(1 - gm.crackT / 2.6, 0, 1), pl = 0.5 + 0.5 * Math.sin(t * 10)
    // the strip of floor that is about to give way
    ctx.fillStyle = `rgba(0,0,0,${0.12 + 0.25 * prog})`
    if (ax) ctx.fillRect(L, 0, R - L, WH); else ctx.fillRect(0, L, WW, R - L)
    ctx.strokeStyle = `rgba(255,179,71,${0.35 + 0.45 * pl})`; ctx.lineWidth = 3; ctx.setLineDash([18, 12])
    for (const e of [L, R]) { ctx.beginPath(); const [x0, y0] = P(e, 0), [x1, y1] = P(e, other); ctx.moveTo(x0, y0); ctx.lineTo(x1, y1); ctx.stroke() }
    ctx.setLineDash([])
    // the widening crack
    ctx.shadowColor = '#ff8a1a'; ctx.shadowBlur = 18; ctx.strokeStyle = '#ffb347'; ctx.lineWidth = 2 + prog * 12
    ctx.beginPath(); for (let a = 0; a <= other; a += 40) { const [x, y] = P(gm.at + jit(a, 2) * (0.6 + prog), a); if (a === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y) } ctx.stroke()
    ctx.shadowBlur = 0; ctx.strokeStyle = '#120a04'; ctx.lineWidth = prog * 7
    ctx.beginPath(); for (let a = 0; a <= other; a += 40) { const [x, y] = P(gm.at + jit(a, 2) * (0.6 + prog), a); if (a === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y) } ctx.stroke()
    ctx.restore(); return
  }
  // ── open abyss ──
  const gr = ax ? ctx.createLinearGradient(L - 10, 0, R + 10, 0) : ctx.createLinearGradient(0, L - 10, 0, R + 10)
  gr.addColorStop(0, '#2a1d10'); gr.addColorStop(0.16, '#0b0704'); gr.addColorStop(0.5, '#020101'); gr.addColorStop(0.84, '#0b0704'); gr.addColorStop(1, '#2a1d10')
  ctx.fillStyle = gr; ctx.beginPath()
  for (let a = 0; a <= other; a += 30) { const [x, y] = P(L + jit(a, 1), a); if (a === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y) }
  for (let a = other; a >= 0; a -= 30) { const [x, y] = P(R + jit(a, 4), a); ctx.lineTo(x, y) }
  ctx.closePath(); ctx.fill()
  // a faint molten glow far below
  ctx.globalAlpha = 0.22 + 0.08 * Math.sin(t * 1.3); ctx.strokeStyle = '#ff7a1a'; ctx.lineWidth = 8; ctx.shadowColor = '#ff6a00'; ctx.shadowBlur = 24
  ctx.beginPath(); { const [x0, y0] = P(gm.at, 0), [x1, y1] = P(gm.at, other); ctx.moveTo(x0, y0); ctx.lineTo(x1, y1) } ctx.stroke()
  ctx.globalAlpha = 1; ctx.shadowBlur = 0
  // lit rims
  ctx.strokeStyle = 'rgba(217,160,90,0.55)'; ctx.lineWidth = 3
  for (const [e, k] of [[L, 1], [R, 4]] as const) { ctx.beginPath(); for (let a = 0; a <= other; a += 30) { const [x, y] = P(e + jit(a, k), a); if (a === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y) } ctx.stroke() }
  ctx.restore()
}
function renderBoulders(ctx: CanvasRenderingContext2D, g: GS) {
  for (const bo of g.boulders) {
    if (bo.id >= 900) { renderTower(ctx, bo); continue }
    const fall = bo.land / 0.35, fade = Math.min(1, bo.life / 1.2)
    ctx.save(); ctx.globalAlpha = fade; ctx.translate(bo.pos.x, bo.pos.y)
    ctx.fillStyle = 'rgba(0,0,0,0.4)'; ctx.beginPath(); ctx.ellipse(6, 9, bo.r * 1.05 * (1 - fall * 0.3), bo.r * 0.8 * (1 - fall * 0.3), 0, 0, Math.PI * 2); ctx.fill()
    ctx.translate(0, -fall * 34); const sc = 1 + fall * 0.3; ctx.scale(sc, sc)
    const gr = ctx.createRadialGradient(-bo.r * 0.35, -bo.r * 0.4, 2, 0, 0, bo.r * 1.1)
    if (g.warden) { gr.addColorStop(0, '#7d7690'); gr.addColorStop(0.55, '#4b4560'); gr.addColorStop(1, '#262233') }
    else if (g.king || g.mirror || g.bid >= 6) { gr.addColorStop(0, '#b8ae9e'); gr.addColorStop(0.55, '#77705f'); gr.addColorStop(1, '#3a352c') }
    else { gr.addColorStop(0, '#a08a68'); gr.addColorStop(0.55, '#6e5a44'); gr.addColorStop(1, '#3f3226') }
    if (bo.life > 1e8 && (g.king || g.bid >= 6) && bo.r > 30) {
      // a fluted marble column with a gold capital
      ctx.fillStyle = gr; ctx.beginPath(); ctx.arc(0, 0, bo.r, 0, Math.PI * 2); ctx.fill(); ctx.strokeStyle = '#c89b3c'; ctx.lineWidth = 3; ctx.stroke()
      ctx.strokeStyle = 'rgba(40,34,26,0.45)'; ctx.lineWidth = 1.5; for (let i = 0; i < 12; i++) { const a = i / 12 * Math.PI * 2; ctx.beginPath(); ctx.moveTo(Math.cos(a) * bo.r * 0.45, Math.sin(a) * bo.r * 0.45); ctx.lineTo(Math.cos(a) * bo.r * 0.92, Math.sin(a) * bo.r * 0.92); ctx.stroke() }
      ctx.fillStyle = '#5a5044'; ctx.beginPath(); ctx.arc(0, 0, bo.r * 0.4, 0, Math.PI * 2); ctx.fill(); ctx.strokeStyle = 'rgba(200,155,60,0.6)'; ctx.lineWidth = 2; ctx.stroke()
      ctx.restore(); continue
    }
    if (bo.life > 1e8 && g.bid === 7 && bo.r <= 30) {
      // a cut block of the broken gate wall
      ctx.rotate(bo.seed); ctx.fillStyle = gr; rrect(ctx, -bo.r, -bo.r * 0.9, bo.r * 2, bo.r * 1.8, 5); ctx.fill(); ctx.strokeStyle = '#2a2420'; ctx.lineWidth = 2.5; ctx.stroke()
      ctx.strokeStyle = 'rgba(30,24,18,0.5)'; ctx.lineWidth = 1.2; ctx.beginPath(); ctx.moveTo(-bo.r * 0.6, -bo.r * 0.2); ctx.lineTo(bo.r * 0.2, bo.r * 0.1); ctx.lineTo(bo.r * 0.5, bo.r * 0.6); ctx.stroke()
      ctx.restore(); continue
    }
    rockPoly(ctx, 0, 0, bo.r, 9, bo.seed); ctx.fillStyle = gr; ctx.fill(); ctx.strokeStyle = '#2a2018'; ctx.lineWidth = 2.5; ctx.stroke()
    // facets + strata
    ctx.strokeStyle = 'rgba(40,30,20,0.55)'; ctx.lineWidth = 1.4
    for (let i = 0; i < 3; i++) { const a = bo.seed + i * 2.1; ctx.beginPath(); ctx.moveTo(Math.cos(a) * bo.r * 0.15, Math.sin(a) * bo.r * 0.15); ctx.lineTo(Math.cos(a + 0.4) * bo.r * 0.75, Math.sin(a + 0.4) * bo.r * 0.75); ctx.stroke() }
    // crumbling when old
    if (bo.life < 4) { ctx.strokeStyle = 'rgba(20,14,8,0.8)'; ctx.lineWidth = 1.6; for (let i = 0; i < 4; i++) { const a = bo.seed * 1.3 + i * 1.6; ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(Math.cos(a) * bo.r * 0.9, Math.sin(a) * bo.r * 0.9); ctx.stroke() } }
    ctx.fillStyle = 'rgba(255,230,190,0.16)'; ctx.beginPath(); ctx.ellipse(-bo.r * 0.3, -bo.r * 0.35, bo.r * 0.35, bo.r * 0.2, -0.5, 0, Math.PI * 2); ctx.fill()
    ctx.restore()
  }
}
// rocks still in the air during a barrage / avalanche (the telegraph is over, these are the remaining drops)
function renderGolemChannel(ctx: CanvasRenderingContext2D, g: GS, t: number) {
  // rocks in the air: a warning ring, a shadow that swells, and the rock itself dropping in
  for (const rk of g.rocks) {
    const k = clamp(1 - rk.t / rk.maxT, 0, 1)
    ctx.save()
    ctx.fillStyle = `rgba(217,160,90,${0.08 + 0.14 * k})`; ctx.beginPath(); ctx.arc(rk.pos.x, rk.pos.y, rk.r, 0, Math.PI * 2); ctx.fill()
    ctx.strokeStyle = `rgba(255,200,120,${0.45 + 0.4 * Math.sin(t * 16 + rk.seed)})`; ctx.lineWidth = 2.5; ctx.beginPath(); ctx.arc(rk.pos.x, rk.pos.y, rk.r, 0, Math.PI * 2); ctx.stroke()
    ctx.fillStyle = 'rgba(0,0,0,0.42)'; ctx.beginPath(); ctx.arc(rk.pos.x, rk.pos.y, rk.r * (0.2 + 0.7 * k), 0, Math.PI * 2); ctx.fill()
    const fy = rk.pos.y - (1 - k) * (1 - k) * 260, rr = rk.r * (0.34 + 0.2 * k)
    ctx.translate(rk.pos.x, fy); ctx.rotate(rk.seed + t * 3)
    rockPoly(ctx, 0, 0, rr, 7, rk.seed); ctx.fillStyle = '#8d7658'; ctx.fill(); ctx.strokeStyle = '#2e241a'; ctx.lineWidth = 2; ctx.stroke()
    ctx.fillStyle = 'rgba(255,230,190,0.25)'; ctx.beginPath(); ctx.arc(-rr * 0.3, -rr * 0.3, rr * 0.35, 0, Math.PI * 2); ctx.fill()
    ctx.restore()
  }
  // boulders rolling down their lanes
  for (const rl of g.rolls) {
    ctx.save(); ctx.translate(rl.pos.x, rl.pos.y)
    ctx.fillStyle = 'rgba(0,0,0,0.4)'; ctx.beginPath(); ctx.ellipse(8, 10, rl.r * 1.05, rl.r * 0.8, 0, 0, Math.PI * 2); ctx.fill()
    ctx.rotate(rl.spin)
    const gr = ctx.createRadialGradient(-rl.r * 0.35, -rl.r * 0.4, 2, 0, 0, rl.r * 1.1); gr.addColorStop(0, '#b59a74'); gr.addColorStop(0.55, '#7a6448'); gr.addColorStop(1, '#3f3226')
    rockPoly(ctx, 0, 0, rl.r, 9, rl.seed); ctx.fillStyle = gr; ctx.fill(); ctx.strokeStyle = '#2a2018'; ctx.lineWidth = 3; ctx.stroke()
    ctx.strokeStyle = 'rgba(40,30,20,0.6)'; ctx.lineWidth = 1.6
    for (let i = 0; i < 3; i++) { const a = rl.seed + i * 2.1; ctx.beginPath(); ctx.moveTo(Math.cos(a) * rl.r * 0.15, Math.sin(a) * rl.r * 0.15); ctx.lineTo(Math.cos(a + 0.4) * rl.r * 0.8, Math.sin(a + 0.4) * rl.r * 0.8); ctx.stroke() }
    ctx.restore()
  }
  const atk = g.bossAttack; if (!atk || !atk.active || (atk.type !== 'boulder_barrage' && atk.type !== 'avalanche')) return
  const d = atk.data, ts = d.targets ?? [], interval = atk.type === 'avalanche' ? 0.15 : 0.22, r = d.radius ?? 70
  ctx.save()
  for (let i = d.strikeIndex ?? 0; i < ts.length; i++) {
    const left = clamp((i * interval - (d.elapsed ?? 0)) / 0.5, 0, 1), tg = ts[i]
    ctx.fillStyle = `rgba(217,160,90,${0.22 + 0.2 * (1 - left)})`; ctx.beginPath(); ctx.arc(tg.x, tg.y, r, 0, Math.PI * 2); ctx.fill()
    ctx.strokeStyle = `rgba(255,200,120,${0.7 + 0.3 * Math.sin(t * 20)})`; ctx.lineWidth = 3; ctx.beginPath(); ctx.arc(tg.x, tg.y, r, 0, Math.PI * 2); ctx.stroke()
    ctx.fillStyle = 'rgba(0,0,0,0.45)'; ctx.beginPath(); ctx.arc(tg.x, tg.y, r * (0.35 + 0.5 * (1 - left)), 0, Math.PI * 2); ctx.fill()
  }
  ctx.restore()
}

function renderArena(ctx: CanvasRenderingContext2D, arenaType: ArenaType, t: number, g: GS) {
  if (arenaType === 'dragon') { renderDragonArena(ctx, g, t); return }
  ctx.save()
  if (arenaType === 'spider') {
    const bg = ctx.createLinearGradient(0, 0, WW, WH)
    bg.addColorStop(0, '#060210'); bg.addColorStop(1, '#0d0420')
    ctx.fillStyle = bg; ctx.fillRect(0, 0, WW, WH)
    ctx.strokeStyle = 'rgba(130,80,190,0.07)'; ctx.lineWidth = 1
    const cx = WW/2, cy = WH/2
    for (let r2 = 80; r2 < 1200; r2 += 80) { ctx.beginPath(); ctx.arc(cx, cy, r2, 0, Math.PI*2); ctx.stroke() }
    for (let a = 0; a < Math.PI*2; a += 0.25) {
      ctx.beginPath(); ctx.moveTo(cx, cy)
      ctx.lineTo(cx + Math.cos(a)*1300, cy + Math.sin(a)*1300); ctx.stroke()
    }
    const grd = ctx.createRadialGradient(cx,cy,0,cx,cy,600)
    grd.addColorStop(0,'rgba(80,20,140,0.12)'); grd.addColorStop(1,'rgba(0,0,0,0)')
    ctx.fillStyle = grd; ctx.fillRect(0,0,WW,WH)
  } else if (arenaType === 'drake') {
    const bg = ctx.createLinearGradient(0,0,0,WH)
    bg.addColorStop(0,'#1a0600'); bg.addColorStop(0.5,'#2a0e00'); bg.addColorStop(1,'#1a0600')
    ctx.fillStyle = bg; ctx.fillRect(0,0,WW,WH)
    ctx.strokeStyle = `rgba(255,90,0,${0.08 + 0.04*Math.sin(t*0.8)})`; ctx.lineWidth = 4
    const cracks: number[][] = [[300,WH,450,WH*0.5,380,WH*0.2],[WW-280,WH,WW-420,WH*0.55,WW-350,WH*0.3],[WW*0.4,WH,WW*0.45,WH*0.6],[WW*0.7,WH,WW*0.65,WH*0.65]]
    cracks.forEach(pts => {
      if (pts.length < 4) return
      ctx.beginPath(); ctx.moveTo(pts[0],pts[1])
      for (let i=2;i<pts.length;i+=2) ctx.lineTo(pts[i],pts[i+1]); ctx.stroke()
    })
    const glow2 = ctx.createRadialGradient(WW/2,WH,0,WW/2,WH,600)
    glow2.addColorStop(0,'rgba(255,80,0,0.15)'); glow2.addColorStop(1,'rgba(0,0,0,0)')
    ctx.fillStyle = glow2; ctx.fillRect(0,0,WW,WH)
    g.lavaParticles.forEach(pt => {
      const a2 = pt.life/pt.maxLife; ctx.save(); ctx.globalAlpha = a2 * 0.90
      ctx.shadowColor = pt.color; ctx.shadowBlur = 9
      ctx.fillStyle = pt.color; ctx.beginPath(); ctx.arc(pt.pos.x, pt.pos.y, pt.size * (0.65 + a2 * 0.35), 0, Math.PI*2); ctx.fill(); ctx.restore()
    })
  } else if (arenaType === 'griffin') {
    const bg = ctx.createLinearGradient(0,0,0,WH)
    bg.addColorStop(0,'#05090f'); bg.addColorStop(1,'#0e1528')
    ctx.fillStyle = bg; ctx.fillRect(0,0,WW,WH)
    ctx.strokeStyle = 'rgba(160,190,255,0.05)'; ctx.lineWidth = 14
    for (let i=0;i<8;i++) {
      ctx.beginPath(); ctx.moveTo(-120,60+i*130)
      ctx.bezierCurveTo(WW*0.3,40+i*130,WW*0.65,85+i*130,WW+120,60+i*130); ctx.stroke()
    }
    const glow3 = ctx.createRadialGradient(WW/2,WH/2,0,WW/2,WH/2,700)
    glow3.addColorStop(0,'rgba(80,120,255,0.06)'); glow3.addColorStop(1,'rgba(0,0,0,0)')
    ctx.fillStyle = glow3; ctx.fillRect(0,0,WW,WH)
  } else if (arenaType === 'golem') {
    // ── THE SPLIT QUARRY — sun-baked quarry floor, cut terraces, drill rows, gravel ──
    const bg = ctx.createLinearGradient(0, 0, 0, WH)
    bg.addColorStop(0, '#2b2218'); bg.addColorStop(0.5, '#34291c'); bg.addColorStop(1, '#231b12')
    ctx.fillStyle = bg; ctx.fillRect(0, 0, WW, WH)
    // terrace ledges (cut strata) running across the quarry
    for (let i = 0; i < 9; i++) {
      const y0 = 90 + i * 165
      ctx.strokeStyle = 'rgba(16,11,6,0.55)'; ctx.lineWidth = 4
      ctx.beginPath(); for (let x = 0; x <= WW; x += 80) { const y = y0 + Math.sin(x * 0.0035 + i * 1.7) * 18; if (x === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y) } ctx.stroke()
      ctx.strokeStyle = 'rgba(230,190,130,0.07)'; ctx.lineWidth = 2
      ctx.beginPath(); for (let x = 0; x <= WW; x += 80) { const y = y0 + 5 + Math.sin(x * 0.0035 + i * 1.7) * 18; if (x === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y) } ctx.stroke()
    }
    // quarried block outlines + drill-hole rows
    ctx.strokeStyle = 'rgba(14,10,6,0.35)'; ctx.lineWidth = 2
    for (let i = 0; i < 26; i++) { const sd = i * 263, x = (sd * 7) % (WW - 200) + 60, y = (sd * 13) % (WH - 160) + 50, w = 70 + sd % 90, h = 40 + (sd >> 2) % 50; ctx.strokeRect(x, y, w, h) }
    ctx.fillStyle = 'rgba(10,7,4,0.5)'
    for (let i = 0; i < 18; i++) { const sd = i * 397, x0 = (sd * 11) % (WW - 300) + 80, y0 = (sd * 5) % (WH - 120) + 60
      for (let k = 0; k < 7; k++) { ctx.beginPath(); ctx.arc(x0 + k * 14, y0, 2.4, 0, Math.PI * 2); ctx.fill() } }
    // gravel + sun-dust
    for (let i = 0; i < 160; i++) { const sd = i * 151, x = (sd * 7) % WW, y = (sd * 17) % WH, r = 1 + sd % 3
      ctx.fillStyle = i % 3 ? 'rgba(160,130,90,0.22)' : 'rgba(30,22,14,0.5)'; ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill() }
    const glow5 = ctx.createRadialGradient(WW / 2, WH / 2, 0, WW / 2, WH / 2, 900)
    glow5.addColorStop(0, `rgba(255,190,110,${0.07 + 0.02 * Math.sin(t * 0.6)})`); glow5.addColorStop(1, 'rgba(0,0,0,0)')
    ctx.fillStyle = glow5; ctx.fillRect(0, 0, WW, WH)
    // quarry walls darken the edges
    const edge = 90
    for (const [x, y, w, h, x0, y0, x1, y1] of [[0, 0, WW, edge, 0, 0, 0, edge], [0, WH - edge, WW, edge, 0, WH, 0, WH - edge], [0, 0, edge, WH, 0, 0, edge, 0], [WW - edge, 0, edge, WH, WW, 0, WW - edge, 0]] as const) {
      const eg = ctx.createLinearGradient(x0, y0, x1, y1); eg.addColorStop(0, 'rgba(8,5,2,0.75)'); eg.addColorStop(1, 'rgba(8,5,2,0)')
      ctx.fillStyle = eg; ctx.fillRect(x, y, w, h)
    }
    renderChasm(ctx, g, t)
  } else if (arenaType === 'warden') {
    // ── THE BROKEN GATE — moonlit flagstone courtyard before a shattered gatehouse ──
    const bg = ctx.createLinearGradient(0, 0, 0, WH)
    bg.addColorStop(0, '#16131f'); bg.addColorStop(0.45, '#221d2c'); bg.addColorStop(1, '#18151f')
    ctx.fillStyle = bg; ctx.fillRect(0, 0, WW, WH)
    // flagstones
    ctx.strokeStyle = 'rgba(8,6,14,0.6)'; ctx.lineWidth = 2
    for (let row = 0; row * 90 < WH; row++) {
      const y0 = row * 90; ctx.beginPath(); ctx.moveTo(0, y0); ctx.lineTo(WW, y0); ctx.stroke()
      for (let x = (row % 2) * 70; x < WW; x += 140) { ctx.beginPath(); ctx.moveTo(x, y0); ctx.lineTo(x, y0 + 90); ctx.stroke() }
    }
    for (let i = 0; i < 70; i++) { const hx = Math.sin(i * 12.9898) * 43758.5453, hy = Math.sin(i * 78.233) * 12345.678
      const x = Math.floor((hx - Math.floor(hx)) * WW / 70) * 70, y = Math.floor((hy - Math.floor(hy)) * WH / 90) * 90
      ctx.fillStyle = i % 2 ? 'rgba(165,139,255,0.05)' : 'rgba(0,0,0,0.22)'; ctx.fillRect(x, y, 140, 90) }
    // moss + cracks
    ctx.strokeStyle = 'rgba(0,0,0,0.45)'; ctx.lineWidth = 1.5
    for (let i = 0; i < 30; i++) { const sd = i * 311, x = (sd * 11) % WW, y = (sd * 7) % WH
      ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + 20 + sd % 30, y + 10 - sd % 20); ctx.lineTo(x + 34, y + 26); ctx.stroke() }
    // the shattered gatehouse along the top wall
    const gx = WW / 2
    ctx.fillStyle = '#0c0a12'; ctx.fillRect(0, 0, WW, 120)
    ctx.fillStyle = '#2a2536'
    for (let x = 0; x < WW; x += 64) { if (Math.abs(x + 32 - gx) < 190) continue; const h = 104 + ((x * 7) % 3) * 8; ctx.fillRect(x + 2, 0, 60, h); ctx.fillStyle = '#332d42'; ctx.fillRect(x + 2, h - 14, 60, 14); ctx.fillStyle = '#2a2536' }
    // two broken towers flanking the gate mouth
    for (const sd of [-1, 1]) {
      const tx = gx + sd * 230
      ctx.fillStyle = '#3a3448'; ctx.beginPath(); ctx.moveTo(tx - 60, 0); ctx.lineTo(tx + 60, 0); ctx.lineTo(tx + 60, 150); ctx.lineTo(tx + 20, 170); ctx.lineTo(tx - 30, 152); ctx.lineTo(tx - 60, 164); ctx.closePath(); ctx.fill()
      ctx.strokeStyle = 'rgba(0,0,0,0.5)'; ctx.lineWidth = 2; for (let y = 30; y < 150; y += 30) { ctx.beginPath(); ctx.moveTo(tx - 60, y); ctx.lineTo(tx + 60, y); ctx.stroke() }
      // torch
      const fl = 0.6 + 0.4 * Math.sin(t * 9 + sd)
      const tg = ctx.createRadialGradient(tx, 176, 0, tx, 176, 110); tg.addColorStop(0, 'rgba(165,139,255,' + (0.32 * fl).toFixed(3) + ')'); tg.addColorStop(1, 'rgba(165,139,255,0)')
      ctx.fillStyle = tg; ctx.beginPath(); ctx.arc(tx, 176, 110, 0, Math.PI * 2); ctx.fill()
      ctx.fillStyle = '#d9ccff'; ctx.beginPath(); ctx.ellipse(tx, 172, 5, 9 * fl, 0, 0, Math.PI * 2); ctx.fill()
    }
    // the gate mouth: a dark void with a slow spectral swirl (minions emerge here)
    const vg = ctx.createRadialGradient(gx, 110, 10, gx, 110, 190)
    vg.addColorStop(0, 'rgba(185,166,255,' + (0.28 + 0.1 * Math.sin(t * 1.7)).toFixed(3) + ')'); vg.addColorStop(0.5, 'rgba(60,40,110,0.35)'); vg.addColorStop(1, 'rgba(0,0,0,0)')
    ctx.fillStyle = vg; ctx.beginPath(); ctx.arc(gx, 110, 190, 0, Math.PI * 2); ctx.fill()
    ctx.strokeStyle = 'rgba(185,166,255,0.25)'; ctx.lineWidth = 2
    for (let i = 0; i < 3; i++) { ctx.beginPath(); ctx.arc(gx, 120, 50 + i * 34, t * (0.6 + i * 0.2) + i, t * (0.6 + i * 0.2) + i + 2.2); ctx.stroke() }
  } else if (arenaType === 'king') {
    // ── THE SEALED GATE — the King's court: dark marble, a crimson processional, the last gate ──
    const bg = ctx.createLinearGradient(0, 0, 0, WH)
    bg.addColorStop(0, '#120c10'); bg.addColorStop(0.5, '#1d1519'); bg.addColorStop(1, '#140e12')
    ctx.fillStyle = bg; ctx.fillRect(0, 0, WW, WH)
    // great marble slabs with gold seams
    for (let row = 0; row * 120 < WH; row++) for (let col = 0; col * 120 < WW; col++) {
      const h = Math.sin(row * 12.9898 + col * 78.233) * 43758.5453, f = h - Math.floor(h)
      ctx.fillStyle = (row + col) % 2 ? 'rgba(255,240,220,' + (0.018 + f * 0.02).toFixed(3) + ')' : 'rgba(0,0,0,' + (0.12 + f * 0.1).toFixed(3) + ')'
      ctx.fillRect(col * 120, row * 120, 120, 120)
    }
    ctx.strokeStyle = 'rgba(200,155,60,0.10)'; ctx.lineWidth = 2
    for (let y = 0; y < WH; y += 120) { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(WW, y); ctx.stroke() }
    for (let x = 0; x < WW; x += 120) { ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, WH); ctx.stroke() }
    // the processional carpet from the gate
    const cx0 = WW / 2
    const crp = ctx.createLinearGradient(cx0 - 120, 0, cx0 + 120, 0); crp.addColorStop(0, '#3a0c18'); crp.addColorStop(0.5, '#5a1426'); crp.addColorStop(1, '#3a0c18')
    ctx.fillStyle = crp; ctx.fillRect(cx0 - 120, 140, 240, WH - 140)
    ctx.strokeStyle = '#a67c2e'; ctx.lineWidth = 4; ctx.beginPath(); ctx.moveTo(cx0 - 108, 140); ctx.lineTo(cx0 - 108, WH); ctx.moveTo(cx0 + 108, 140); ctx.lineTo(cx0 + 108, WH); ctx.stroke()
    ctx.fillStyle = 'rgba(200,155,60,0.25)'; for (let y = 220; y < WH; y += 160) { ctx.beginPath(); ctx.moveTo(cx0, y - 22); ctx.lineTo(cx0 + 18, y); ctx.lineTo(cx0, y + 22); ctx.lineTo(cx0 - 18, y); ctx.closePath(); ctx.fill() }
    // the top wall with crimson banners
    ctx.fillStyle = '#0c080b'; ctx.fillRect(0, 0, WW, 130)
    ctx.fillStyle = '#2a2026'
    for (let x = 0; x < WW; x += 64) { if (Math.abs(x + 32 - cx0) < 200) continue; const hh = 112 + ((x * 7) % 3) * 6; ctx.fillRect(x + 2, 0, 60, hh); ctx.fillStyle = '#382a30'; ctx.fillRect(x + 2, hh - 14, 60, 14); ctx.fillStyle = '#2a2026' }
    for (const bx of [cx0 - 560, cx0 - 340, cx0 + 340, cx0 + 560, 260, WW - 260]) {
      const sw = Math.sin(t * 1.3 + bx) * 3
      ctx.fillStyle = '#5a1426'; ctx.beginPath(); ctx.moveTo(bx - 34, 20); ctx.lineTo(bx + 34, 20); ctx.lineTo(bx + 34 + sw, 150); ctx.lineTo(bx + sw, 128); ctx.lineTo(bx - 34 + sw, 150); ctx.closePath(); ctx.fill()
      ctx.strokeStyle = '#c89b3c'; ctx.lineWidth = 2; ctx.stroke()
      ctx.fillStyle = '#e0b860'; ctx.beginPath(); ctx.moveTo(bx - 14, 74); ctx.lineTo(bx - 14, 60); ctx.lineTo(bx - 7, 67); ctx.lineTo(bx, 56); ctx.lineTo(bx + 7, 67); ctx.lineTo(bx + 14, 60); ctx.lineTo(bx + 14, 74); ctx.closePath(); ctx.fill()
    }
    // braziers
    for (const sd of [-1, 1]) {
      const tx = cx0 + sd * 250, fl = 0.6 + 0.4 * Math.sin(t * 9 + sd)
      const tg = ctx.createRadialGradient(tx, 176, 0, tx, 176, 130); tg.addColorStop(0, 'rgba(255,200,110,' + (0.3 * fl).toFixed(3) + ')'); tg.addColorStop(1, 'rgba(255,200,110,0)')
      ctx.fillStyle = tg; ctx.beginPath(); ctx.arc(tx, 176, 130, 0, Math.PI * 2); ctx.fill()
      ctx.fillStyle = '#3a2c20'; ctx.beginPath(); ctx.arc(tx, 178, 16, 0, Math.PI * 2); ctx.fill()
      ctx.fillStyle = '#ffd98a'; ctx.beginPath(); ctx.ellipse(tx, 172, 7, 12 * fl, 0, 0, Math.PI * 2); ctx.fill()
    }
    // THE GATE — sealed with a ring of gold light; opens behind the fallen King
    const open = g.mirror ? 1 : g.cut ? clamp((g.cut.t - 11) / 2.6, 0, 1) : 0
    const gw = 290, gt = 4, gb = 150
    const lg = ctx.createRadialGradient(cx0, 90, 10, cx0, 90, 260); lg.addColorStop(0, 'rgba(255,236,190,' + (0.05 + open * 0.55).toFixed(3) + ')'); lg.addColorStop(1, 'rgba(255,236,190,0)')
    ctx.fillStyle = '#05030a'; ctx.fillRect(cx0 - gw / 2, gt, gw, gb - gt)
    if (open > 0) { ctx.fillStyle = lg; ctx.beginPath(); ctx.arc(cx0, 90, 260, 0, Math.PI * 2); ctx.fill()
      ctx.fillStyle = 'rgba(255,240,200,' + (0.25 + 0.35 * open).toFixed(3) + ')'; ctx.fillRect(cx0 - gw / 2 * open, gt, gw * open, gb - gt) }
    for (const sd of [-1, 1]) {
      const dw = gw / 2 * (1 - open * 0.82), dx = sd < 0 ? cx0 - gw / 2 : cx0 + gw / 2 - dw
      const dg = ctx.createLinearGradient(dx, 0, dx + dw, 0); dg.addColorStop(0, '#4a3218'); dg.addColorStop(1, '#2a1a0c')
      ctx.fillStyle = dg; ctx.fillRect(dx, gt, dw, gb - gt)
      ctx.strokeStyle = '#a67c2e'; ctx.lineWidth = 3; ctx.strokeRect(dx + 3, gt + 3, dw - 6, gb - gt - 6)
      ctx.fillStyle = '#c89b3c'; for (let y = gt + 24; y < gb - 10; y += 30) for (let x = dx + 14; x < dx + dw - 8; x += 30) { ctx.beginPath(); ctx.arc(x, y, 2.4, 0, Math.PI * 2); ctx.fill() }
    }
    if (open < 1) {
      const pu = 0.6 + 0.4 * Math.sin(t * 2.2), al = (1 - open) * pu
      ctx.strokeStyle = 'rgba(255,217,138,' + al.toFixed(3) + ')'; ctx.lineWidth = 4; ctx.shadowColor = '#ffd98a'; ctx.shadowBlur = 18
      ctx.beginPath(); ctx.arc(cx0, 78, 46, 0, Math.PI * 2); ctx.stroke()
      ctx.beginPath(); for (let i = 0; i < 6; i++) { const a = -Math.PI / 2 + i / 6 * Math.PI * 2 + t * 0.2; ctx.moveTo(cx0 + Math.cos(a) * 46, 78 + Math.sin(a) * 46); ctx.lineTo(cx0 + Math.cos(a) * 22, 78 + Math.sin(a) * 22) } ctx.stroke()
      ctx.shadowBlur = 0
    }
    ctx.strokeStyle = '#382a30'; ctx.lineWidth = 14; ctx.beginPath(); ctx.moveTo(cx0 - gw / 2 - 8, gb + 4); ctx.lineTo(cx0 - gw / 2 - 8, 0); ctx.moveTo(cx0 + gw / 2 + 8, gb + 4); ctx.lineTo(cx0 + gw / 2 + 8, 0); ctx.stroke()
    if (g.mirror) {
      // the shelter: little ones who make it through are safe
      const pu = 0.5 + 0.5 * Math.sin(t * 3)
      ctx.strokeStyle = 'rgba(155,227,122,' + (0.35 + 0.3 * pu).toFixed(3) + ')'; ctx.lineWidth = 3; ctx.setLineDash([12, 8])
      ctx.beginPath(); ctx.arc(MIRROR_EXIT.x, MIRROR_EXIT.y, 64, 0, Math.PI * 2); ctx.stroke(); ctx.setLineDash([])
      ctx.fillStyle = 'rgba(155,227,122,0.8)'; ctx.font = '9px "Press Start 2P", monospace'; ctx.textAlign = 'center'; ctx.fillText('SHELTER', MIRROR_EXIT.x, MIRROR_EXIT.y + 88); ctx.textAlign = 'left'
      // the fallen King lies where he fell
      ctx.save(); ctx.translate(WW / 2 + 330, 380); ctx.rotate(2.6); drawKingFigure(ctx, BOSS_DEFS[6].size, t, { pose: 'dead', enraged: false, desperate: false, hit: false, swing: 0, leg: 0, resolve: 0 }); ctx.restore()
    }
  } else {
    // ── FROZEN PEAK — pale icy cavern with frost cracks and a cold glow ──
    const bg = ctx.createLinearGradient(0,0,WW,WH)
    bg.addColorStop(0,'#071420'); bg.addColorStop(0.5,'#0a2030'); bg.addColorStop(1,'#06121c')
    ctx.fillStyle = bg; ctx.fillRect(0,0,WW,WH)
    // frost cracks radiating across the ice
    ctx.strokeStyle = `rgba(150,220,255,${0.06+0.03*Math.sin(t*0.7)})`; ctx.lineWidth = 2
    const cx = WW/2, cy = WH/2
    for (let i=0;i<14;i++){ const a=i/14*Math.PI*2 + i*0.3
      ctx.beginPath(); ctx.moveTo(cx,cy)
      let x=cx, y=cy
      for (let s=0;s<5;s++){ const seg=(120+s*120); x=cx+Math.cos(a+Math.sin(s*1.7)*0.2)*seg; y=cy+Math.sin(a+Math.sin(s*1.7)*0.2)*seg; ctx.lineTo(x,y) }
      ctx.stroke() }
    // scattered snow glints
    ctx.fillStyle = 'rgba(200,235,255,0.5)'
    for (let i=0;i<70;i++){ const seed=i*149; const x=(seed*7)%WW, y=(seed*13)%WH, r=0.6+(seed%3); ctx.beginPath(); ctx.arc(x,y,r,0,Math.PI*2); ctx.fill() }
    const glow4 = ctx.createRadialGradient(cx,cy,0,cx,cy,700)
    glow4.addColorStop(0,'rgba(120,210,255,0.08)'); glow4.addColorStop(1,'rgba(0,0,0,0)')
    ctx.fillStyle = glow4; ctx.fillRect(0,0,WW,WH)
  }
  void t
  ctx.restore()
}

function renderEnvObjects(ctx: CanvasRenderingContext2D, g: GS, arenaType: ArenaType, t: number) {
  for (const obj of g.envObjects) {
    ctx.save(); ctx.translate(obj.pos.x, obj.pos.y); ctx.rotate(obj.angle)
    if (obj.type === 'rock') {
      ctx.fillStyle = arenaType==='drake' ? '#3a2010' : arenaType==='griffin' ? '#4a5060' : arenaType==='wyrm' ? '#2b4a5e' : arenaType==='golem' ? '#4a3b2b' : arenaType==='warden' ? '#3a3448' : '#2a1a3a'
      ctx.shadowColor = 'rgba(0,0,0,0.6)'; ctx.shadowBlur = 6
      ctx.beginPath()
      const sides = 5+obj.variant
      for (let i=0;i<sides;i++) { const a=i/sides*Math.PI*2, r2=obj.size*(0.7+0.3*Math.sin(a*2.3+obj.variant)); if(i===0) ctx.moveTo(Math.cos(a)*r2,Math.sin(a)*r2); else ctx.lineTo(Math.cos(a)*r2,Math.sin(a)*r2) }
      ctx.closePath(); ctx.fill()
      ctx.shadowBlur = 0; ctx.strokeStyle = 'rgba(255,255,255,0.06)'; ctx.lineWidth = 1; ctx.stroke()
    } else if (obj.type === 'bone') {
      ctx.strokeStyle = 'rgba(200,190,165,0.55)'; ctx.lineWidth = 3
      ctx.beginPath(); ctx.moveTo(-obj.size*0.5,0); ctx.lineTo(obj.size*0.5,0); ctx.stroke()
      ctx.fillStyle = 'rgba(200,190,165,0.5)'
      ctx.beginPath(); ctx.arc(-obj.size*0.5,0,5,0,Math.PI*2); ctx.fill()
      ctx.beginPath(); ctx.arc(obj.size*0.5,0,5,0,Math.PI*2); ctx.fill()
    } else if (obj.type === 'skull') {
      ctx.fillStyle = 'rgba(185,175,155,0.5)'; ctx.beginPath(); ctx.arc(0,0,obj.size*0.5,0,Math.PI*2); ctx.fill()
      ctx.fillStyle = '#060210'
      ctx.beginPath(); ctx.arc(-obj.size*0.14,-obj.size*0.04,obj.size*0.1,0,Math.PI*2); ctx.fill()
      ctx.beginPath(); ctx.arc(obj.size*0.14,-obj.size*0.04,obj.size*0.1,0,Math.PI*2); ctx.fill()
    } else if (obj.type === 'web') {
      const alpha = 0.18 + 0.08*Math.sin(t*1.8+obj.variant*1.4)
      ctx.strokeStyle = `rgba(170,150,210,${alpha})`; ctx.lineWidth = 0.8
      for (let i=0;i<8;i++) { const a=i/8*Math.PI*2; ctx.beginPath(); ctx.moveTo(0,0); ctx.lineTo(Math.cos(a)*obj.size,Math.sin(a)*obj.size); ctx.stroke() }
      for (let ring=1;ring<=4;ring++) { const r2=ring/4*obj.size; ctx.beginPath(); for (let i=0;i<8;i++) { const a=i/8*Math.PI*2; if(i===0) ctx.moveTo(Math.cos(a)*r2,Math.sin(a)*r2); else ctx.lineTo(Math.cos(a)*r2,Math.sin(a)*r2) } ctx.closePath(); ctx.stroke() }
    } else if (obj.type === 'crystal') {
      const ice = arenaType === 'wyrm'
      const glow = ctx.createRadialGradient(0,0,0,0,0,obj.size)
      if (ice) { glow.addColorStop(0,'rgba(140,220,255,0.5)'); glow.addColorStop(1,'rgba(80,160,230,0.05)') }
      else { glow.addColorStop(0,'rgba(255,130,30,0.5)'); glow.addColorStop(1,'rgba(255,80,0,0.05)') }
      ctx.fillStyle = glow; ctx.strokeStyle = ice ? 'rgba(170,230,255,0.7)' : 'rgba(255,150,60,0.7)'; ctx.lineWidth = 1.5
      ctx.beginPath(); ctx.moveTo(0,-obj.size); ctx.lineTo(obj.size*0.4,-obj.size*0.2); ctx.lineTo(obj.size*0.25,obj.size*0.6); ctx.lineTo(-obj.size*0.25,obj.size*0.6); ctx.lineTo(-obj.size*0.4,-obj.size*0.2); ctx.closePath()
      ctx.fill(); ctx.stroke()
    } else if (obj.type === 'ruin') {
      ctx.fillStyle = arenaType==='griffin'?'rgba(60,75,100,0.55)':'rgba(50,40,28,0.55)'
      ctx.fillRect(-obj.size*0.35,-obj.size,obj.size*0.7,obj.size); ctx.strokeStyle='rgba(255,255,255,0.08)';ctx.lineWidth=1;ctx.strokeRect(-obj.size*0.35,-obj.size,obj.size*0.7,obj.size)
    } else if (obj.type === 'nest') {
      ctx.strokeStyle = 'rgba(130,95,55,0.4)'; ctx.lineWidth = 5; ctx.beginPath(); ctx.arc(0,0,obj.size,0,Math.PI*2); ctx.stroke()
      ctx.lineWidth = 3; ctx.strokeStyle = 'rgba(130,95,55,0.25)'; ctx.beginPath(); ctx.arc(0,0,obj.size*0.6,0,Math.PI*2); ctx.stroke()
    } else if (obj.type === 'claw') {
      ctx.strokeStyle = 'rgba(170,155,75,0.5)'; ctx.lineWidth = 3
      for (let i=0;i<3;i++) { const a=Math.PI+(i-1)*0.38; ctx.beginPath(); ctx.moveTo(0,0); ctx.lineTo(Math.cos(a)*obj.size,Math.sin(a)*obj.size); ctx.stroke() }
    }
    ctx.restore()
  }
  void t
}

// a hollowling: a little hooded spirit with lantern eyes (drawn upright; eyes look toward `face`)
function drawKin(ctx: CanvasRenderingContext2D, x: number, y: number, s: number, face: number, t: number, o: { walk?: number; lantern?: boolean; crown?: boolean; flag?: number; flash?: boolean; scared?: boolean; ring?: boolean; alpha?: number } = {}) {
  ctx.save(); ctx.translate(x, y); ctx.scale(s, s); if (o.alpha !== undefined) ctx.globalAlpha = o.alpha
  const wk = o.walk, bob = wk !== undefined ? Math.abs(Math.sin(wk)) * -2.2 : Math.sin(t * 2.4) * 0.8
  const ex = Math.cos(face) * 1.7, ey = Math.sin(face) * 1.0
  if (o.ring) { ctx.strokeStyle = 'rgba(255,207,107,0.75)'; ctx.lineWidth = 1.4; ctx.beginPath(); ctx.ellipse(0, 9.5, 13, 5, 0, 0, Math.PI * 2); ctx.stroke() }
  ctx.fillStyle = 'rgba(0,0,0,0.38)'; ctx.beginPath(); ctx.ellipse(0, 9.5, 9.5, 3.6, 0, 0, Math.PI * 2); ctx.fill()
  // little feet
  ctx.fillStyle = '#1a1424'
  const st = wk !== undefined ? Math.sin(wk) * 2.6 : 0
  ctx.beginPath(); ctx.ellipse(-3.4 + st * 0.4, 8.2 - Math.max(0, st) * 0.6, 2.6, 1.8, 0, 0, Math.PI * 2); ctx.fill()
  ctx.beginPath(); ctx.ellipse(3.4 - st * 0.4, 8.2 - Math.max(0, -st) * 0.6, 2.6, 1.8, 0, 0, Math.PI * 2); ctx.fill()
  ctx.translate(0, bob)
  // cloak: a soft bell of dusky cloth
  const cg = ctx.createLinearGradient(0, -12, 0, 9)
  cg.addColorStop(0, o.flash ? '#ffffff' : '#4a3d66'); cg.addColorStop(1, o.flash ? '#ffe7b0' : '#231c33')
  ctx.fillStyle = cg
  ctx.beginPath(); ctx.moveTo(0, -12); ctx.quadraticCurveTo(9.5, -10, 9, 2); ctx.quadraticCurveTo(9.5, 7.5, 6, 8); ctx.lineTo(3, 6.8); ctx.lineTo(0, 8.2); ctx.lineTo(-3, 6.8); ctx.lineTo(-6, 8); ctx.quadraticCurveTo(-9.5, 7.5, -9, 2); ctx.quadraticCurveTo(-9.5, -10, 0, -12); ctx.closePath(); ctx.fill()
  ctx.strokeStyle = 'rgba(10,6,16,0.7)'; ctx.lineWidth = 1; ctx.stroke()
  // hood ears
  ctx.fillStyle = o.flash ? '#ffffff' : '#3d3256'
  ctx.beginPath(); ctx.moveTo(-6.5, -7); ctx.lineTo(-9.6, -14.5); ctx.lineTo(-3, -10.5); ctx.closePath(); ctx.fill()
  ctx.beginPath(); ctx.moveTo(6.5, -7); ctx.lineTo(9.6, -14.5); ctx.lineTo(3, -10.5); ctx.closePath(); ctx.fill()
  // the hollow under the hood and its two lantern eyes
  ctx.fillStyle = '#0b0812'; ctx.beginPath(); ctx.ellipse(ex * 0.5, -4.2 + ey * 0.4, 6, 4.6, 0, 0, Math.PI * 2); ctx.fill()
  const eh = o.scared ? 2.1 : 1.6
  ctx.fillStyle = '#ffcf6b'; ctx.shadowColor = '#ffcf6b'; ctx.shadowBlur = 6
  ctx.beginPath(); ctx.ellipse(-2.4 + ex, -4.4 + ey, 1.4, eh, 0, 0, Math.PI * 2); ctx.fill()
  ctx.beginPath(); ctx.ellipse(2.4 + ex, -4.4 + ey, 1.4, eh, 0, 0, Math.PI * 2); ctx.fill()
  ctx.shadowBlur = 0
  if (o.lantern !== false) {
    // a lantern on a little stick, held toward where it looks
    const lx = Math.cos(face) >= 0 ? 8.5 : -8.5, ly = 1.5 + Math.sin(t * 3) * 0.6
    ctx.strokeStyle = '#6d5a3a'; ctx.lineWidth = 1.2; ctx.beginPath(); ctx.moveTo(lx * 0.55, 3); ctx.lineTo(lx, ly - 2.5); ctx.stroke()
    const lg = ctx.createRadialGradient(lx, ly, 0, lx, ly, 9); lg.addColorStop(0, 'rgba(255,214,120,0.55)'); lg.addColorStop(1, 'rgba(255,214,120,0)')
    ctx.fillStyle = lg; ctx.beginPath(); ctx.arc(lx, ly, 9, 0, Math.PI * 2); ctx.fill()
    ctx.fillStyle = '#ffe3a0'; ctx.beginPath(); ctx.arc(lx, ly, 2.2, 0, Math.PI * 2); ctx.fill()
  }
  if (o.crown) {
    ctx.fillStyle = '#e0b860'; ctx.strokeStyle = '#7a5a20'; ctx.lineWidth = 0.6; ctx.shadowColor = '#ffd98a'; ctx.shadowBlur = 8
    ctx.beginPath(); ctx.moveTo(-5.5, -11.4); ctx.lineTo(-5.5, -15.5); ctx.lineTo(-2.8, -13.2); ctx.lineTo(0, -17); ctx.lineTo(2.8, -13.2); ctx.lineTo(5.5, -15.5); ctx.lineTo(5.5, -11.4); ctx.closePath(); ctx.fill(); ctx.stroke()
    ctx.shadowBlur = 0; ctx.fillStyle = '#ff5a6a'; ctx.beginPath(); ctx.arc(0, -13, 0.9, 0, Math.PI * 2); ctx.fill()
  }
  if (o.flag !== undefined) {
    // a white flag on a stick, waved high
    const w = Math.sin(o.flag) * 0.35
    ctx.save(); ctx.translate(-6, -2); ctx.rotate(-0.35 + w)
    ctx.strokeStyle = '#7a6448'; ctx.lineWidth = 1.3; ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(0, -26); ctx.stroke()
    ctx.fillStyle = '#f4f1ea'; ctx.beginPath(); ctx.moveTo(0, -26)
    for (let k = 0; k <= 6; k++) ctx.lineTo(-k * 2.6, -26 + Math.sin(o.flag * 2 + k * 0.9) * 1.6)
    for (let k = 6; k >= 0; k--) ctx.lineTo(-k * 2.6, -17 + Math.sin(o.flag * 2 + k * 0.9 + 0.5) * 1.6)
    ctx.closePath(); ctx.fill(); ctx.restore()
  }
  ctx.restore()
}
// a dragon in silhouette (side view), wings beating — the shape of the final hunt
function drawDragon(ctx: CanvasRenderingContext2D, x: number, y: number, s: number, t: number, alpha: number, col = '#0b0709', rim = 'rgba(255,90,60,0.35)') {
  ctx.save(); ctx.translate(x, y); ctx.scale(s, s); ctx.globalAlpha = alpha
  const fl = Math.sin(t * 2.6), up = 0.35 + 0.65 * (fl * 0.5 + 0.5)
  ctx.fillStyle = col; ctx.strokeStyle = rim; ctx.lineWidth = 1.2; ctx.lineJoin = 'round'
  // far wing (behind the body)
  ctx.beginPath(); ctx.moveTo(6, -4); ctx.lineTo(-18, -70 * up - 6); ctx.lineTo(-30, -52 * up); ctx.lineTo(-44, -58 * up + 4); ctx.lineTo(-50, -34 * up); ctx.lineTo(-34, -4); ctx.closePath()
  ctx.globalAlpha = alpha * 0.7; ctx.fill(); ctx.globalAlpha = alpha
  // tail
  ctx.beginPath(); ctx.moveTo(-36, -5); ctx.quadraticCurveTo(-86, -2 + Math.sin(t * 1.7) * 5, -122, 12 + Math.sin(t * 1.7 + 1) * 6); ctx.lineTo(-136, 6); ctx.lineTo(-130, 18); ctx.lineTo(-120, 17); ctx.quadraticCurveTo(-84, 9, -36, 8); ctx.closePath(); ctx.fill(); ctx.stroke()
  // body
  ctx.beginPath(); ctx.ellipse(0, 1, 44, 12, -0.04, 0, Math.PI * 2); ctx.fill(); ctx.stroke()
  // legs tucked
  ctx.beginPath(); ctx.moveTo(10, 9); ctx.lineTo(4, 22); ctx.lineTo(10, 21); ctx.lineTo(16, 10); ctx.closePath(); ctx.fill()
  ctx.beginPath(); ctx.moveTo(-20, 9); ctx.lineTo(-26, 21); ctx.lineTo(-20, 21); ctx.lineTo(-14, 10); ctx.closePath(); ctx.fill()
  // neck + horned head
  ctx.beginPath(); ctx.moveTo(32, -7); ctx.quadraticCurveTo(58, -24, 76, -20); ctx.lineTo(84, -24); ctx.lineTo(82, -18); ctx.lineTo(100, -15); ctx.lineTo(88, -9); ctx.lineTo(99, -6); ctx.lineTo(76, -5); ctx.quadraticCurveTo(58, -7, 40, 7); ctx.closePath(); ctx.fill(); ctx.stroke()
  ctx.fillStyle = 'rgba(255,120,60,' + (0.7 * alpha).toFixed(3) + ')'; ctx.beginPath(); ctx.arc(84, -14, 1.6, 0, Math.PI * 2); ctx.fill(); ctx.fillStyle = col
  // near wing
  ctx.beginPath(); ctx.moveTo(14, -6); ctx.lineTo(-4, -96 * up - 4); ctx.lineTo(-20, -70 * up); ctx.lineTo(-38, -82 * up + 6); ctx.lineTo(-46, -50 * up); ctx.lineTo(-58, -48 * up + 8); ctx.lineTo(-40, -6); ctx.closePath(); ctx.fill(); ctx.stroke()
  ctx.strokeStyle = 'rgba(0,0,0,0.5)'; ctx.lineWidth = 1.4
  for (const [tx, ty] of [[-4, -96], [-38, -82], [-58, -48]]) { ctx.beginPath(); ctx.moveTo(10, -6); ctx.lineTo(tx, ty * up); ctx.stroke() }
  ctx.restore()
}
// the Hollow King — a crowned giant in gate-iron and a royal cape (local space, facing +x)
function drawKingFigure(ctx: CanvasRenderingContext2D, sz: number, t: number, o: { pose: 'stand' | 'kneel' | 'dead'; enraged: boolean; desperate: boolean; hit: boolean; swing: number; leg: number; resolve: number }) {
  const dead = o.pose === 'dead', kneel = o.pose !== 'stand'
  const glow = dead ? 'rgba(0,0,0,0)' : o.desperate ? '#ff9a3c' : o.enraged ? '#ffc04a' : '#ffd98a'
  const W = (c: string) => o.hit ? '#ffffff' : c
  ctx.save()
  if (kneel) ctx.scale(0.94, 0.94)
  // shadow
  ctx.fillStyle = 'rgba(0,0,0,0.45)'; ctx.beginPath(); ctx.ellipse(-sz * 0.1, 0, sz * 1.15, sz * 0.95, 0, 0, Math.PI * 2); ctx.fill()
  // royal cape, flowing behind
  const wv = dead ? 0 : Math.sin(t * 2.2) * sz * 0.05, spread = kneel ? 1.18 : 1
  const cg = ctx.createLinearGradient(-sz * 1.1, 0, 0, 0); cg.addColorStop(0, '#1d0610'); cg.addColorStop(1, '#5a1426')
  ctx.fillStyle = cg
  ctx.beginPath(); ctx.moveTo(-sz * 0.1, -sz * 0.66)
  ctx.quadraticCurveTo(-sz * 0.7, -sz * 0.95 * spread + wv, -sz * 1.12, -sz * 0.78 * spread)
  ctx.quadraticCurveTo(-sz * 1.32, -sz * 0.3 + wv, -sz * 1.22, 0)
  ctx.quadraticCurveTo(-sz * 1.32, sz * 0.3 - wv, -sz * 1.12, sz * 0.78 * spread)
  ctx.quadraticCurveTo(-sz * 0.7, sz * 0.95 * spread - wv, -sz * 0.1, sz * 0.66); ctx.closePath(); ctx.fill()
  ctx.strokeStyle = '#c89b3c'; ctx.lineWidth = sz * 0.035; ctx.stroke()
  ctx.strokeStyle = 'rgba(0,0,0,0.35)'; ctx.lineWidth = sz * 0.02
  for (let i = -2; i <= 2; i++) { ctx.beginPath(); ctx.moveTo(-sz * 0.3, i * sz * 0.2); ctx.quadraticCurveTo(-sz * 0.8, i * sz * 0.3 + wv, -sz * 1.18, i * sz * 0.33); ctx.stroke() }
  // armoured boots stepping
  if (!kneel) {
    ctx.fillStyle = W('#3a3646')
    const st = Math.sin(o.leg) * sz * 0.12
    for (const sd of [-1, 1]) { ctx.beginPath(); ctx.ellipse(sz * 0.32 + st * sd, sd * sz * 0.3, sz * 0.2, sz * 0.12, 0, 0, Math.PI * 2); ctx.fill() }
  }
  ctx.shadowColor = glow; ctx.shadowBlur = dead ? 0 : (o.enraged ? 34 : 22)
  // the great mace (dropped beside him when he kneels)
  const drawMace = (hx: number, hy: number, a: number) => {
    ctx.save(); ctx.translate(hx, hy); ctx.rotate(a)
    ctx.strokeStyle = '#4a3a26'; ctx.lineWidth = sz * 0.07; ctx.lineCap = 'round'; ctx.beginPath(); ctx.moveTo(-sz * 0.1, 0); ctx.lineTo(sz * 0.62, 0); ctx.stroke()
    const hg = ctx.createRadialGradient(sz * 0.7, -sz * 0.05, 1, sz * 0.72, 0, sz * 0.22); hg.addColorStop(0, W('#c9b48a')); hg.addColorStop(1, W('#4d3f2a'))
    ctx.fillStyle = hg; ctx.beginPath(); ctx.arc(sz * 0.72, 0, sz * 0.19, 0, Math.PI * 2); ctx.fill()
    ctx.fillStyle = W('#e0b860'); for (let i = 0; i < 8; i++) { const a2 = i / 8 * Math.PI * 2; ctx.beginPath(); ctx.moveTo(sz * 0.72 + Math.cos(a2 - 0.25) * sz * 0.17, Math.sin(a2 - 0.25) * sz * 0.17); ctx.lineTo(sz * 0.72 + Math.cos(a2) * sz * 0.3, Math.sin(a2) * sz * 0.3); ctx.lineTo(sz * 0.72 + Math.cos(a2 + 0.25) * sz * 0.17, Math.sin(a2 + 0.25) * sz * 0.17); ctx.closePath(); ctx.fill() }
    ctx.restore()
  }
  if (kneel) drawMace(sz * 0.1, sz * 0.95, 0.5)
  else drawMace(sz * 0.18, sz * 0.62, 0.55 - o.swing * 1.9)
  // torso plate
  const tg = ctx.createLinearGradient(-sz * 0.4, -sz * 0.5, sz * 0.4, sz * 0.5)
  tg.addColorStop(0, W(dead ? '#3a3644' : '#77728a')); tg.addColorStop(1, W(dead ? '#1c1a22' : '#2e2a38'))
  ctx.fillStyle = tg; ctx.beginPath(); ctx.ellipse(kneel ? sz * 0.1 : 0, 0, sz * 0.5, sz * 0.62, 0, 0, Math.PI * 2); ctx.fill()
  ctx.shadowBlur = 0; ctx.strokeStyle = '#c89b3c'; ctx.lineWidth = sz * 0.03; ctx.stroke()
  // the gate-sigil in his chest: an arch of light
  if (!dead) {
    const pul = 0.6 + 0.4 * Math.sin(t * 3)
    ctx.strokeStyle = glow; ctx.globalAlpha = pul; ctx.lineWidth = sz * 0.045; ctx.shadowColor = glow; ctx.shadowBlur = 14
    ctx.beginPath(); ctx.moveTo(sz * 0.2, -sz * 0.2); ctx.lineTo(-sz * 0.08, -sz * 0.2); ctx.arc(-sz * 0.08, 0, sz * 0.2, -Math.PI / 2, Math.PI / 2, true); ctx.lineTo(sz * 0.2, sz * 0.2); ctx.stroke()
    ctx.globalAlpha = 1; ctx.shadowBlur = 0
    if (o.desperate) { ctx.strokeStyle = 'rgba(255,170,80,0.7)'; ctx.lineWidth = 1.5; for (let i = 0; i < 4; i++) { const a = i * 1.7 + 0.4; ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(Math.cos(a) * sz * 0.3, Math.sin(a) * sz * 0.42); ctx.lineTo(Math.cos(a + 0.3) * sz * 0.45, Math.sin(a + 0.3) * sz * 0.55); ctx.stroke() } }
  }
  // pauldrons with spikes
  for (const sd of [-1, 1]) {
    const px = kneel ? sz * 0.3 : 0, py = sd * sz * (kneel ? 0.52 : 0.62)
    const pg = ctx.createRadialGradient(px - sz * 0.08, py - sd * sz * 0.08, 2, px, py, sz * 0.34); pg.addColorStop(0, W('#8f8aa2')); pg.addColorStop(1, W('#34303f'))
    ctx.fillStyle = pg; ctx.beginPath(); ctx.arc(px, py, sz * 0.32, 0, Math.PI * 2); ctx.fill()
    ctx.strokeStyle = '#c89b3c'; ctx.lineWidth = sz * 0.03; ctx.stroke()
    ctx.fillStyle = W('#c89b3c'); for (let i = -1; i <= 1; i++) { const a = sd * Math.PI / 2 + i * 0.55; ctx.beginPath(); ctx.moveTo(px + Math.cos(a - 0.18) * sz * 0.28, py + Math.sin(a - 0.18) * sz * 0.28); ctx.lineTo(px + Math.cos(a) * sz * 0.48, py + Math.sin(a) * sz * 0.48); ctx.lineTo(px + Math.cos(a + 0.18) * sz * 0.28, py + Math.sin(a + 0.18) * sz * 0.28); ctx.closePath(); ctx.fill() }
  }
  // kite shield — raised in front of him when he shields the little one
  {
    ctx.save()
    if (kneel) ctx.translate(sz * 0.78, 0); else { ctx.translate(sz * 0.38, -sz * 0.6); ctx.rotate(-0.5) }
    const sgr = ctx.createLinearGradient(-sz * 0.1, -sz * 0.4, sz * 0.1, sz * 0.4); sgr.addColorStop(0, W(dead ? '#3c2a1a' : '#6a4a22')); sgr.addColorStop(1, W(dead ? '#1e140c' : '#36240f'))
    ctx.fillStyle = sgr; const sh = kneel ? 0.62 : 0.38
    ctx.beginPath(); ctx.moveTo(-sz * 0.08, -sz * sh); ctx.lineTo(sz * 0.1, -sz * sh * 0.8); ctx.lineTo(sz * 0.14, 0); ctx.lineTo(sz * 0.1, sz * sh * 0.8); ctx.lineTo(-sz * 0.08, sz * sh); ctx.lineTo(-sz * 0.12, 0); ctx.closePath(); ctx.fill()
    ctx.strokeStyle = '#e0b860'; ctx.lineWidth = sz * 0.03; ctx.stroke()
    ctx.fillStyle = dead ? '#6b5530' : '#e0b860'; ctx.beginPath(); ctx.arc(0.02 * sz, 0, sz * 0.06, 0, Math.PI * 2); ctx.fill()
    ctx.restore()
  }
  // crowned great-helm
  {
    const hx = kneel ? sz * 0.42 : sz * 0.14
    if (dead) { ctx.save(); ctx.translate(-sz * 0.05, sz * 0.18) }
    const hg = ctx.createRadialGradient(hx - sz * 0.06, -sz * 0.06, 2, hx, 0, sz * 0.3); hg.addColorStop(0, W(dead ? '#4a4652' : '#a39eb4')); hg.addColorStop(1, W(dead ? '#1e1c24' : '#3c3848'))
    ctx.fillStyle = hg; ctx.beginPath(); ctx.arc(hx, 0, sz * 0.27, 0, Math.PI * 2); ctx.fill()
    ctx.strokeStyle = '#17141f'; ctx.lineWidth = 1.5; ctx.stroke()
    // eye slits
    ctx.fillStyle = dead ? '#1a1418' : glow; ctx.shadowColor = glow; ctx.shadowBlur = dead ? 0 : 12
    ctx.fillRect(hx + sz * 0.13, -sz * 0.12, sz * 0.1, sz * 0.05); ctx.fillRect(hx + sz * 0.13, sz * 0.07, sz * 0.1, sz * 0.05)
    ctx.shadowBlur = 0
    if (dead) ctx.restore()
    // the crown: a gold ring of points (knocked loose when he falls)
    ctx.save()
    if (dead) { ctx.translate(sz * 0.85, -sz * 0.55); ctx.rotate(0.6) } else ctx.translate(hx, 0)
    ctx.fillStyle = '#e0b860'; ctx.strokeStyle = '#7a5a20'; ctx.lineWidth = 1.4; ctx.shadowColor = '#ffd98a'; ctx.shadowBlur = dead ? 0 : 10
    ctx.beginPath(); for (let i = 0; i < 10; i++) { const a = i / 10 * Math.PI * 2, r = i % 2 ? sz * 0.2 : sz * 0.33; if (i === 0) ctx.moveTo(Math.cos(a) * r, Math.sin(a) * r); else ctx.lineTo(Math.cos(a) * r, Math.sin(a) * r) } ctx.closePath()
    ctx.arc(0, 0, sz * 0.16, 0, Math.PI * 2, true); ctx.fill('evenodd'); ctx.shadowBlur = 0
    ctx.fillStyle = '#ff5a6a'; for (let i = 0; i < 5; i++) { const a = i / 5 * Math.PI * 2 + 0.3; ctx.beginPath(); ctx.arc(Math.cos(a) * sz * 0.25, Math.sin(a) * sz * 0.25, sz * 0.03, 0, Math.PI * 2); ctx.fill() }
    ctx.restore()
  }
  // resolve: a pip of light per guard that made it home
  if (!dead && o.resolve > 0) { for (let i = 0; i < o.resolve; i++) { const a = t * 1.4 + i / o.resolve * Math.PI * 2; ctx.fillStyle = '#ffd98a'; ctx.shadowColor = '#ffd98a'; ctx.shadowBlur = 8; ctx.beginPath(); ctx.arc(Math.cos(a) * sz * 0.95, Math.sin(a) * sz * 0.95, 3.2, 0, Math.PI * 2); ctx.fill() } ctx.shadowBlur = 0 }
  ctx.restore()
}
function renderKingBoss(ctx: CanvasRenderingContext2D, g: GS, t: number) {
  const b = g.boss, k = g.king, sz = BOSS_DEFS[6].size
  const atk = g.bossAttack
  const swing = atk && !atk.active && (atk.type === 'king_blow' || atk.type === 'crown_slam') ? clamp(atk.elapsed / atk.telegraphTime, 0, 1) : 0
  const pose = g.phase === 'cutscene' || g.phase === 'dying' ? 'dead' : k && k.stage === 'shield' ? 'kneel' : 'stand'
  ctx.save(); ctx.translate(b.pos.x, b.pos.y); ctx.rotate(b.angle)
  drawKingFigure(ctx, sz, t, { pose, enraged: g.bossEnraged, desperate: g.bossDesperate, hit: b.hitFlash > 0 && Math.sin(b.hitFlash * 80) > 0, swing, leg: b.legPhase, resolve: k?.resolve ?? 0 })
  ctx.restore()
  if (k && k.stage === 'shield' && g.phase === 'playing') {
    // his guard is down: a pulsing gold weak-point ring
    const pu = 0.5 + 0.5 * Math.sin(t * 10)
    ctx.save(); ctx.strokeStyle = 'rgba(255,226,140,' + (0.5 + 0.4 * pu).toFixed(3) + ')'; ctx.lineWidth = 3; ctx.setLineDash([10, 8]); ctx.shadowColor = '#FFD24A'; ctx.shadowBlur = 14
    ctx.beginPath(); ctx.arc(b.pos.x, b.pos.y, sz + 18 + pu * 6, 0, Math.PI * 2); ctx.stroke(); ctx.setLineDash([]); ctx.restore()
  }
}
// the Hunter: your own hero, drawn by the hero renderer, wearing what you brought
function renderHunterBoss(ctx: CanvasRenderingContext2D, g: GS, t: number) {
  const m = g.mirror; if (!m) return
  const b = g.boss, pl = m.pl
  pl.pos = b.pos; pl.facing = m.face; pl.moving = m.moving; pl.walkPhase = m.walk; pl.hitFlash = b.hitFlash; pl.shadowDashTrail = m.trail; pl.slowTimer = b.slowTimer; pl.dodgeTrail = []
  // a hostile red ring under his feet
  ctx.save(); ctx.strokeStyle = 'rgba(255,70,70,0.55)'; ctx.lineWidth = 2; ctx.beginPath(); ctx.ellipse(b.pos.x, b.pos.y + 14, 26, 10, 0, 0, Math.PI * 2); ctx.stroke(); ctx.restore()
  const charging = g.bossAttack?.type === 'm_charge' && g.bossAttack.active
  const proxy = { ...g, player: pl, attackFlash: m.flash, meleeHit: null, playerScale: 1.25, rageActive: m.rage > 0, whirlwindActive: m.whirl > 0, mageCircle: m.mage,
    bullChargeDash: { active: !!charging, timer: 0, vel: v(Math.cos(m.face) * 600, Math.sin(m.face) * 600) }, zones: [] } as GS
  renderPlayer(ctx, proxy, m.wpn, m.gear, t)
  if (m.swingT > 0) {
    // melee wind-up: a bright arc where the blade will land
    const reach = m.wid === 'greatsword' ? 120 : m.wid === 'dagger' ? 64 : 88, arc = m.wid === 'greatsword' ? 1.1 : 0.85
    ctx.save(); ctx.fillStyle = 'rgba(255,90,70,0.18)'; ctx.strokeStyle = 'rgba(255,120,90,0.7)'; ctx.lineWidth = 2
    ctx.beginPath(); ctx.moveTo(b.pos.x, b.pos.y); ctx.arc(b.pos.x, b.pos.y, reach, m.swingA - arc, m.swingA + arc); ctx.closePath(); ctx.fill(); ctx.stroke(); ctx.restore()
  }
  if (m.shield > 0) {
    const th = mirrorTheme(m), a = Math.min(1, m.shield * 2)
    ctx.save(); ctx.globalAlpha = a; ctx.strokeStyle = th.accent; ctx.lineWidth = 2.5; ctx.shadowColor = th.main; ctx.shadowBlur = 16
    ctx.beginPath(); ctx.arc(b.pos.x, b.pos.y, 34, 0, Math.PI * 2); ctx.stroke(); ctx.globalAlpha = a * 0.15; ctx.fillStyle = th.main; ctx.fill(); ctx.restore()
  }
}
function renderKin(ctx: CanvasRenderingContext2D, g: GS, t: number) {
  for (const kn of g.kin) {
    if (kn.state === 'safe' || kn.hp <= 0) continue
    const scared = !!g.mirror && dist(kn.pos, g.boss.pos) < 220
    drawKin(ctx, kn.pos.x, kn.pos.y, 1.05, kn.face, t + kn.id, { walk: kn.state === 'run' || kn.state === 'cower' ? kn.t * 13 : undefined, scared })
    if (scared && kn.state === 'run') { ctx.save(); ctx.fillStyle = '#ffcf6b'; ctx.font = '8px "Press Start 2P", monospace'; ctx.textAlign = 'center'; ctx.globalAlpha = 0.6 + 0.4 * Math.sin(t * 12); ctx.fillText('!', kn.pos.x, kn.pos.y - 22); ctx.restore() }
  }
  for (const bu of g.buddies) drawKin(ctx, bu.pos.x, bu.pos.y, 0.85, bu.face, t + bu.id, { walk: g.gtime * 15 + bu.id, lantern: false, alpha: Math.min(1, bu.t * 2) })
  // the King's guard, called home: a gold arrow over each runner
  for (const m of g.minions) if (m.flee && m.hp > 0) {
    ctx.save(); ctx.translate(m.pos.x, m.pos.y - 40 + Math.sin(t * 8) * 3); ctx.fillStyle = '#ffb347'; ctx.shadowColor = '#ff8a1a'; ctx.shadowBlur = 8
    ctx.beginPath(); ctx.moveTo(0, -8); ctx.lineTo(7, 2); ctx.lineTo(2, 2); ctx.lineTo(2, 8); ctx.lineTo(-2, 8); ctx.lineTo(-2, 2); ctx.lineTo(-7, 2); ctx.closePath(); ctx.fill(); ctx.restore()
  }
}
function renderSpeech(ctx: CanvasRenderingContext2D, g: GS) {
  const m = g.mirror; if (!m || !m.speech || g.phase !== 'playing') return
  const b = g.boss, a = Math.min(1, m.speech.t * 2)
  ctx.save(); ctx.globalAlpha = a; ctx.font = '8px "Press Start 2P", monospace'; ctx.textAlign = 'center'
  const w = ctx.measureText(m.speech.text).width + 14, x = b.pos.x, y = b.pos.y - 52
  ctx.fillStyle = 'rgba(20,14,10,0.85)'; rrect(ctx, x - w / 2, y - 13, w, 19, 5); ctx.fill(); ctx.strokeStyle = 'rgba(232,220,192,0.6)'; ctx.lineWidth = 1; ctx.stroke()
  ctx.beginPath(); ctx.moveTo(x - 4, y + 6); ctx.lineTo(x, y + 12); ctx.lineTo(x + 4, y + 6); ctx.fill()
  ctx.fillStyle = '#e8dcc0'; ctx.fillText(m.speech.text, x, y + 1); ctx.restore()
}
// the Hollowling — when it is YOU
function renderHollowPlayer(ctx: CanvasRenderingContext2D, g: GS, t: number) {
  const p = g.player
  if (g.burrow) {
    // a mound of earth racing along underground
    ctx.save(); ctx.translate(p.pos.x, p.pos.y)
    ctx.fillStyle = '#5a4630'; ctx.beginPath(); ctx.ellipse(0, 4, 15, 8, 0, 0, Math.PI * 2); ctx.fill()
    ctx.fillStyle = '#8a7050'; for (let i = 0; i < 5; i++) { const a = t * 9 + i * 1.3; ctx.beginPath(); ctx.arc(Math.cos(a) * 9, 2 + Math.sin(a) * 4, 2.6, 0, Math.PI * 2); ctx.fill() }
    ctx.fillStyle = '#ffcf6b'; ctx.globalAlpha = 0.5 + 0.5 * Math.sin(t * 14); ctx.beginPath(); ctx.arc(-2.5, 0, 1.2, 0, Math.PI * 2); ctx.arc(2.5, 0, 1.2, 0, Math.PI * 2); ctx.fill()
    ctx.restore(); return
  }
  const sc = (g.bigKing > 0 ? 2.5 : 1.4) * g.playerScale
  if (g.bigKing > 0) {
    const gl = ctx.createRadialGradient(p.pos.x, p.pos.y, 4, p.pos.x, p.pos.y, 50); gl.addColorStop(0, 'rgba(255,217,138,0.35)'); gl.addColorStop(1, 'rgba(255,217,138,0)')
    ctx.fillStyle = gl; ctx.beginPath(); ctx.arc(p.pos.x, p.pos.y, 50, 0, Math.PI * 2); ctx.fill()
  }
  const af = g.attackFlash
  if (af) {
    const pr = 1 - af.timer / af.maxTimer
    ctx.save(); ctx.translate(p.pos.x, p.pos.y)
    if (af.type === 'slash') {
      // three claw rakes
      ctx.strokeStyle = 'rgba(255,230,170,' + (1 - pr).toFixed(3) + ')'; ctx.lineWidth = 2.4; ctx.lineCap = 'round'; ctx.shadowColor = '#ffcf6b'; ctx.shadowBlur = 10
      const R = (g.bigKing > 0 ? 70 : 40) * (0.6 + pr * 0.5)
      for (let k = -1; k <= 1; k++) { ctx.beginPath(); ctx.arc(0, 0, R + k * 6, af.angle - 0.7 + pr * 0.4, af.angle + 0.1 + pr * 0.6); ctx.stroke() }
    } else {
      ctx.fillStyle = 'rgba(255,207,107,' + (1 - pr).toFixed(3) + ')'; ctx.beginPath(); ctx.arc(Math.cos(af.angle) * 16, Math.sin(af.angle) * 16, 4 * (1 - pr) + 1, 0, Math.PI * 2); ctx.fill()
    }
    ctx.restore()
  }
  const blink = p.iframeTimer > 0 && p.hitFlash > 0 && Math.sin(t * 50) > 0
  drawKin(ctx, p.pos.x, p.pos.y, sc, p.facing, t, { walk: p.moving ? p.walkPhase : undefined, crown: g.bigKing > 0, flash: p.hitFlash > 0.3, ring: true, alpha: blink ? 0.5 : 1 })
}

function renderBoss(ctx: CanvasRenderingContext2D, g: GS, bossId: BossId, t: number) {
  if (bossId === 6) { renderKingBoss(ctx, g, t); return }
  if (bossId === 7) { renderHunterBoss(ctx, g, t); return }
  if (bossId === 8) { renderDragon(ctx, g, t); return }
  const b = g.boss, bossDef = BOSS_DEFS[bossId]
  ctx.save(); ctx.translate(b.pos.x, b.pos.y)
  const hitW = b.hitFlash > 0 && Math.sin(b.hitFlash*80)>0

  if (bossId === 0) {
    // ── SPIDER QUEEN ── enlarged, web-dripping horror
    ctx.shadowColor = g.bossEnraged ? '#FF0055' : '#8E44AD'; ctx.shadowBlur = g.bossEnraged ? 55 : 32
    const sz = bossDef.size
    // 8 animated legs with 2 segments each
    for (let i=0;i<8;i++) {
      const side = i<4?-1:1, li=i%4
      const baseA = (side===-1?Math.PI:0)+(li-1.5)*0.44
      const wave = Math.sin(b.legPhase+i*0.85)*0.4
      const knee = v(Math.cos(baseA+wave)*sz*1.0, Math.sin(baseA+wave)*sz*1.0)
      const tip  = v(Math.cos(baseA+wave*1.7)*sz*2.5, Math.sin(baseA+wave*1.7+0.5)*sz*2.5)
      // outer glow
      ctx.strokeStyle = g.bossEnraged?'rgba(220,0,100,0.25)':'rgba(100,30,160,0.2)'; ctx.lineWidth=10+li
      ctx.beginPath(); ctx.moveTo(0,0); ctx.quadraticCurveTo(knee.x,knee.y,tip.x,tip.y); ctx.stroke()
      // main leg
      ctx.strokeStyle = g.bossEnraged?'#7A1848':'#3D1560'; ctx.lineWidth=4.5-li*0.3
      ctx.beginPath(); ctx.moveTo(0,0); ctx.quadraticCurveTo(knee.x,knee.y,tip.x,tip.y); ctx.stroke()
      // claw tip
      ctx.fillStyle = g.bossEnraged?'#FF0066':'#6A20A0'
      ctx.beginPath(); ctx.arc(tip.x,tip.y,4,0,Math.PI*2); ctx.fill()
    }
    // abdomen
    const abdGr = ctx.createRadialGradient(-sz*0.3,-sz*0.2,0,0,sz*0.15,sz*1.15)
    abdGr.addColorStop(0,hitW?'#FFF':(g.bossEnraged?'#5C0025':'#2A0850'))
    abdGr.addColorStop(0.5,hitW?'#EEE':(g.bossEnraged?'#7A1848':'#4A1275'))
    abdGr.addColorStop(1,hitW?'#CCC':(g.bossEnraged?'#3A0020':'#1A0535'))
    ctx.fillStyle=abdGr; ctx.beginPath(); ctx.ellipse(0,sz*0.2,sz*0.95,sz*1.05,0,0,Math.PI*2); ctx.fill()
    // skull pattern on abdomen
    if (!hitW) {
      ctx.strokeStyle=g.bossEnraged?'rgba(255,0,60,0.35)':'rgba(160,60,220,0.3)'; ctx.lineWidth=1.5
      for (let i=0;i<3;i++) { const oa=i*Math.PI*2/3+t*0.4; ctx.beginPath(); ctx.arc(Math.cos(oa)*sz*0.35,sz*0.2+Math.sin(oa)*sz*0.35,sz*0.12,0,Math.PI*2); ctx.stroke() }
    }
    // cephalothorax
    const headGr = ctx.createRadialGradient(-5,-sz*0.5,0,0,-sz*0.45,sz*0.58)
    headGr.addColorStop(0,hitW?'#FFF':(g.bossEnraged?'#7A1848':'#5D1E8A')); headGr.addColorStop(1,hitW?'#EEE':'#1A0535')
    ctx.fillStyle=headGr; ctx.beginPath(); ctx.ellipse(0,-sz*0.5,sz*0.55,sz*0.48,0,0,Math.PI*2); ctx.fill()
    // chelicerae (fangs)
    ctx.strokeStyle=g.bossEnraged?'#FF3366':'#7A20B0'; ctx.lineWidth=3
    ctx.beginPath(); ctx.moveTo(-8,-sz*0.75); ctx.quadraticCurveTo(-18,-sz*0.95,-10,-sz*1.1); ctx.stroke()
    ctx.beginPath(); ctx.moveTo( 8,-sz*0.75); ctx.quadraticCurveTo( 18,-sz*0.95, 10,-sz*1.1); ctx.stroke()
    // venom drip
    if (!hitW) {
      ctx.fillStyle=`rgba(${g.bossEnraged?'255,0,80':'120,30,200'},${0.5+0.3*Math.sin(t*3.5)})`
      for (let i=0;i<3;i++) { const dx=(i-1)*sz*0.28; ctx.beginPath(); ctx.ellipse(dx,sz*0.62+Math.sin(t*2.2+i)*7,4,11+Math.sin(t*4+i)*5,0,0,Math.PI*2); ctx.fill() }
    }
    // 8 red eyes
    const eyePts=[v(-18,-sz*0.56),v(-7,-sz*0.63),v(7,-sz*0.63),v(18,-sz*0.56),v(-20,-sz*0.45),v(-8,-sz*0.43),v(8,-sz*0.43),v(20,-sz*0.45)]
    eyePts.forEach((ep,ei) => {
      const ep2=0.6+0.4*Math.sin(t*6+ei*0.8)
      ctx.shadowColor='#FF0000'; ctx.shadowBlur=14*ep2
      ctx.fillStyle=hitW?'#FFF':(g.bossEnraged?'#FF0000':'#CC0000')
      ctx.beginPath(); ctx.arc(ep.x,ep.y,3.8*ep2,0,Math.PI*2); ctx.fill()
    })
    if (g.bossEnraged) { ctx.fillStyle=`rgba(200,0,80,${0.14+0.08*Math.sin(t*7)})`; ctx.beginPath(); ctx.arc(0,0,sz*1.3,0,Math.PI*2); ctx.fill() }
    if (g.webProcAnim && dist(g.webProcAnim.pos,b.pos)<50) { ctx.strokeStyle=`rgba(200,160,255,${g.webProcAnim.timer})`; ctx.lineWidth=3; ctx.beginPath(); ctx.arc(0,0,sz+15,0,Math.PI*2); ctx.stroke() }

  } else if (bossId === 1) {
    // ── LAVA DRAKE ── trail-following serpentine snake
    const sz = bossDef.size
    const pulse = Math.sin(t * 4.2)
    const enr = g.bossEnraged

    // ── Sample body segment positions from snake trail (b.pos-relative world coords, no rotation) ──
    const N2 = 8
    const SEG_SPACING = sz * 0.50   // arc-length between segment anchors
    const bw2 = [ sz*0.76, sz*0.64, sz*0.53, sz*0.43, sz*0.34, sz*0.24, sz*0.15, sz*0.07 ]
    const px2: number[] = [0]   // segment 0 = head = origin in b.pos-relative context
    const py2: number[] = [0]
    {
      const tl = g.snakeTrail
      let remain = SEG_SPACING, spx = b.pos.x, spy = b.pos.y, ti = tl.length - 1
      while (px2.length < N2) {
        if (ti < 0) {
          // Trail too short — extrapolate linearly behind last segment
          const li = px2.length - 1
          const bkx = li > 0 ? px2[li]-px2[li-1] : -Math.cos(b.angle)*SEG_SPACING
          const bky = li > 0 ? py2[li]-py2[li-1] : -Math.sin(b.angle)*SEG_SPACING
          const bklen = Math.sqrt(bkx*bkx+bky*bky) || SEG_SPACING
          px2.push(px2[li] + bkx/bklen*SEG_SPACING)
          py2.push(py2[li] + bky/bklen*SEG_SPACING)
          continue
        }
        const tp = tl[ti]
        const dx = tp.x - spx, dy = tp.y - spy
        const d = Math.sqrt(dx*dx+dy*dy)
        if (d < remain) {
          remain -= d; spx = tp.x; spy = tp.y; ti--
        } else {
          const frac2 = remain/d
          spx += dx*frac2; spy += dy*frac2
          px2.push(spx - b.pos.x); py2.push(spy - b.pos.y)
          remain = SEG_SPACING
        }
      }
    }
    // Segment start/end using midpoint quadratic technique
    const sS = (i: number) => i === 0 ? {x: px2[0], y: py2[0]} : {x: (px2[i-1]+px2[i])/2, y: (py2[i-1]+py2[i])/2}
    const sE = (i: number) => i >= N2-2 ? {x: px2[N2-1], y: py2[N2-1]} : {x: (px2[i]+px2[i+1])/2, y: (py2[i]+py2[i+1])/2}

    // Pass 1: outer glow
    if (!hitW) {
      ctx.shadowColor = enr ? '#FF1100' : '#FF5500'; ctx.shadowBlur = enr ? 32 : 20
      for (let i = 0; i < N2-1; i++) {
        const s2 = sS(i), e2 = sE(i)
        ctx.strokeStyle = enr ? 'rgba(255,28,0,0.14)' : 'rgba(210,72,0,0.11)'
        ctx.lineWidth = bw2[i]+22; ctx.lineCap = 'round'
        ctx.beginPath(); ctx.moveTo(s2.x,s2.y); ctx.quadraticCurveTo(px2[i],py2[i],e2.x,e2.y); ctx.stroke()
      }
      ctx.shadowBlur = 0
    }
    // Pass 2: dark outline
    for (let i = 0; i < N2-1; i++) {
      const s2 = sS(i), e2 = sE(i)
      ctx.strokeStyle = hitW ? '#FFF' : (enr ? '#900D00' : '#570900')
      ctx.lineWidth = bw2[i]+8; ctx.lineCap = 'round'
      ctx.beginPath(); ctx.moveTo(s2.x,s2.y); ctx.quadraticCurveTo(px2[i],py2[i],e2.x,e2.y); ctx.stroke()
    }
    // Pass 3: main body color — bright orange-red at head, darker toward tail
    for (let i = 0; i < N2-1; i++) {
      const s2 = sS(i), e2 = sE(i)
      const frac = i / Math.max(1, N2-2)
      const rv = Math.round(hitW ? 255 : enr ? 228-frac*54 : 182-frac*52)
      const gv = Math.round(hitW ? 255 : enr ? 50-frac*20 : 28-frac*14)
      ctx.strokeStyle = hitW ? '#FFF' : `rgb(${rv},${gv},0)`
      ctx.lineWidth = bw2[i]; ctx.lineCap = 'round'
      ctx.beginPath(); ctx.moveTo(s2.x,s2.y); ctx.quadraticCurveTo(px2[i],py2[i],e2.x,e2.y); ctx.stroke()
    }
    // Pass 4: bright inner highlight stripe
    if (!hitW) {
      for (let i = 0; i < N2-1; i++) {
        const s2 = sS(i), e2 = sE(i)
        const al = Math.max(0, 0.62 - (i / Math.max(1,N2-2)) * 0.52)
        ctx.strokeStyle = enr ? `rgba(255,152,18,${al})` : `rgba(255,172,28,${al})`
        ctx.lineWidth = bw2[i]*0.40; ctx.lineCap = 'round'
        ctx.beginPath(); ctx.moveTo(s2.x,s2.y); ctx.quadraticCurveTo(px2[i],py2[i],e2.x,e2.y); ctx.stroke()
      }
    }
    // ── TAIL TIP — permanent glowing yellow orb (also flares when ready to whip) ──
    {
      const tipX2 = px2[N2-1], tipY2 = py2[N2-1]
      const tipPulse = 0.5 + 0.5*Math.sin(t * 5.5)
      const flare = g.tailWhipCd <= 0.3 ? 1.0 : 0.5
      ctx.shadowColor = '#FFEE00'; ctx.shadowBlur = (20 + tipPulse*16) * flare
      ctx.fillStyle = `rgb(255,${Math.round(210+45*tipPulse)},${Math.round(20*tipPulse)})`
      ctx.beginPath(); ctx.arc(tipX2, tipY2, bw2[N2-1]*2.4 + tipPulse*5, 0, Math.PI*2); ctx.fill()
      ctx.shadowColor = '#FFFFFF'; ctx.shadowBlur = 10 * flare
      ctx.fillStyle = `rgba(255,255,${Math.round(160+95*tipPulse)},${0.75+tipPulse*0.25})`
      ctx.beginPath(); ctx.arc(tipX2, tipY2, bw2[N2-1]*1.1 + tipPulse*2, 0, Math.PI*2); ctx.fill()
      ctx.shadowBlur = 0
    }

    // ── SEGMENT BANDS — visible dark rings marking body divisions ──
    if (!hitW) {
      for (let i = 1; i < N2-1; i++) {
        const dxa = px2[Math.min(i+1,N2-1)]-px2[Math.max(i-1,0)]
        const dya = py2[Math.min(i+1,N2-1)]-py2[Math.max(i-1,0)]
        const pa = Math.atan2(dya, dxa)
        const r = bw2[i]*0.76
        ctx.strokeStyle = enr ? `rgba(55,3,0,0.65)` : `rgba(38,4,0,0.58)`
        ctx.lineWidth = bw2[i]*0.18
        ctx.beginPath(); ctx.arc(px2[i], py2[i], r, pa+Math.PI*0.22, pa+Math.PI*0.78); ctx.stroke()
        ctx.beginPath(); ctx.arc(px2[i], py2[i], r, pa-Math.PI*0.78, pa-Math.PI*0.22); ctx.stroke()
      }
    }

    // ── LEGS — 4 pairs, thin dark sticks with 3-claw tips ──
    ctx.lineCap = 'round'
    for (const li of [2, 4]) {
      if (li >= N2-1) continue
      const dxl = px2[Math.min(li+1,N2-1)]-px2[Math.max(li-1,0)]
      const dyl = py2[Math.min(li+1,N2-1)]-py2[Math.max(li-1,0)]
      const bAng = Math.atan2(dyl, dxl)
      for (const sd of [-1, 1]) {
        const pAng = bAng + Math.PI/2*sd
        const anim = Math.sin(t*2.6+li*1.3+sd*0.7)*0.18
        const baseX = px2[li]+Math.cos(pAng)*bw2[li]*0.44
        const baseY = py2[li]+Math.sin(pAng)*bw2[li]*0.44
        const kAng = pAng + anim
        const kx = baseX+Math.cos(kAng)*sz*0.40, ky = baseY+Math.sin(kAng)*sz*0.40
        const fAng = kAng + 0.44
        const fx = kx+Math.cos(fAng)*sz*0.30, fy = ky+Math.sin(fAng)*sz*0.30
        ctx.strokeStyle = hitW?'#FFF':(enr?'#5A0C00':'#2C0800'); ctx.lineWidth = sz*0.10
        ctx.beginPath(); ctx.moveTo(baseX,baseY); ctx.lineTo(kx,ky); ctx.stroke()
        ctx.strokeStyle = hitW?'#EEE':(enr?'#7A1600':'#481000'); ctx.lineWidth = sz*0.07
        ctx.beginPath(); ctx.moveTo(kx,ky); ctx.lineTo(fx,fy); ctx.stroke()
        ctx.lineCap = 'butt'; ctx.lineWidth = 1.6
        ctx.strokeStyle = hitW?'#FFF':(enr?'#FF5500':'#CC3300')
        for (let c = 0; c < 3; c++) {
          ctx.beginPath(); ctx.moveTo(fx,fy); ctx.lineTo(fx+Math.cos(fAng-0.36+c*0.34)*sz*0.16, fy+Math.sin(fAng-0.36+c*0.34)*sz*0.16); ctx.stroke()
        }
        ctx.lineCap = 'round'
      }
    }
    ctx.lineCap = 'butt'

    // ── HEAD — polygon dragon head (wedge skull + jaw + teeth + horns) ──
    ctx.save(); ctx.rotate(b.angle)
    const hx = 0   // head center = b.pos in rotated frame
    const hGrad = ctx.createLinearGradient(hx-sz*0.50, 0, hx+sz*0.60, 0)
    hGrad.addColorStop(0,    hitW?'#CCC':(enr?'#7A0E00':'#4A0E00'))
    hGrad.addColorStop(0.42, hitW?'#FFF':(enr?'#DD2200':'#AA2000'))
    hGrad.addColorStop(0.80, hitW?'#FFF':(enr?'#FF3800':'#CC2A00'))
    hGrad.addColorStop(1,    hitW?'#EEE':(enr?'#CC2200':'#A01800'))
    // Upper skull + snout wedge (wide back → pointed snout)
    ctx.fillStyle = hGrad
    ctx.beginPath()
    ctx.moveTo(hx-sz*0.50, -sz*0.36)
    ctx.quadraticCurveTo(hx-sz*0.06, -sz*0.45, hx+sz*0.22, -sz*0.13)
    ctx.lineTo(hx+sz*0.62,  sz*0.02)
    ctx.lineTo(hx+sz*0.60,  sz*0.10)
    ctx.lineTo(hx+sz*0.26,  sz*0.22)
    ctx.lineTo(hx-sz*0.06,  sz*0.28)
    ctx.lineTo(hx-sz*0.50,  sz*0.26)
    ctx.closePath(); ctx.fill()
    // Lower jaw
    ctx.fillStyle = hitW?'#CCC':(enr?'#AA1800':'#7A1200')
    ctx.beginPath()
    ctx.moveTo(hx-sz*0.12,  sz*0.26)
    ctx.lineTo(hx+sz*0.30,  sz*0.22)
    ctx.lineTo(hx+sz*0.50,  sz*0.40)
    ctx.lineTo(hx+sz*0.14,  sz*0.54)
    ctx.lineTo(hx-sz*0.14,  sz*0.50)
    ctx.closePath(); ctx.fill()
    // Upper teeth
    ctx.fillStyle = hitW?'#FFF':'#E8DFC2'
    for (let i = 0; i < 5; i++) {
      const tx = hx+sz*0.54-i*sz*0.13, ty = sz*0.10+i*sz*0.022
      ctx.beginPath(); ctx.moveTo(tx-sz*0.05,ty); ctx.lineTo(tx,ty+sz*(0.11-i*0.014)); ctx.lineTo(tx+sz*0.05,ty); ctx.closePath(); ctx.fill()
    }
    // Lower teeth
    ctx.fillStyle = hitW?'#EEE':'#D4CAB2'
    for (let i = 0; i < 4; i++) {
      const tx = hx+sz*0.44-i*sz*0.11, ty = sz*0.34-i*sz*0.016
      ctx.beginPath(); ctx.moveTo(tx-sz*0.04,ty); ctx.lineTo(tx,ty-sz*(0.09-i*0.012)); ctx.lineTo(tx+sz*0.04,ty); ctx.closePath(); ctx.fill()
    }
    // Skull armor plates
    if (!hitW) {
      ctx.fillStyle = enr?'rgba(80,6,0,0.52)':'rgba(52,4,0,0.48)'
      for (let i = 0; i < 4; i++) {
        const hpx=hx-sz*0.38+i*sz*0.20, hpy=-sz*0.28+i*sz*0.05
        ctx.beginPath(); ctx.moveTo(hpx,hpy); ctx.lineTo(hpx+sz*0.14,hpy+sz*0.04); ctx.lineTo(hpx+sz*0.10,hpy+sz*0.15); ctx.lineTo(hpx-sz*0.04,hpy+sz*0.11); ctx.closePath(); ctx.fill()
      }
    }
    // Brow ridge
    ctx.fillStyle = hitW?'#BBB':'#5A3808'
    ctx.beginPath(); ctx.moveTo(hx-sz*0.18,-sz*0.20); ctx.lineTo(hx+sz*0.14,-sz*0.15); ctx.lineTo(hx+sz*0.10,-sz*0.06); ctx.lineTo(hx-sz*0.22,-sz*0.10); ctx.closePath(); ctx.fill()
    // Swept-back horns
    ctx.fillStyle = hitW?'#FFF':'#8A6510'
    ctx.beginPath(); ctx.moveTo(hx-sz*0.30,-sz*0.30); ctx.quadraticCurveTo(hx-sz*0.54,-sz*0.82,hx-sz*0.68,-sz*0.92); ctx.quadraticCurveTo(hx-sz*0.50,-sz*0.76,hx-sz*0.22,-sz*0.22); ctx.closePath(); ctx.fill()
    ctx.beginPath(); ctx.moveTo(hx-sz*0.15,-sz*0.24); ctx.quadraticCurveTo(hx-sz*0.36,-sz*0.72,hx-sz*0.46,-sz*0.80); ctx.quadraticCurveTo(hx-sz*0.30,-sz*0.62,hx-sz*0.10,-sz*0.17); ctx.closePath(); ctx.fill()
    // Glowing nostril
    if (!hitW) {
      ctx.fillStyle=`rgba(255,${110+Math.floor(pulse*70)},0,${0.55+pulse*0.25})`
      ctx.shadowColor='#FF5500'; ctx.shadowBlur=12
      ctx.beginPath(); ctx.ellipse(hx+sz*0.54,sz*0.00,5,3.5,0.20,0,Math.PI*2); ctx.fill()
      ctx.shadowBlur=0
    }
    // Single glowing green eye
    const ep=0.68+0.32*Math.sin(t*5.2)
    ctx.shadowColor=enr?'#FF0000':'#00FF88'; ctx.shadowBlur=26*ep
    ctx.fillStyle=enr?`rgb(255,${Math.floor(80+90*ep)},0)`:'#22FF88'
    ctx.beginPath(); ctx.arc(hx+sz*0.06,-sz*0.24,9,0,Math.PI*2); ctx.fill()
    ctx.fillStyle='#000'; ctx.shadowBlur=0
    ctx.beginPath(); ctx.ellipse(hx+sz*0.07,-sz*0.24,2.5,5.5,0.14,0,Math.PI*2); ctx.fill()
    ctx.restore()  // end head rotation


    // ── ENRAGE AURA ──
    if (enr) {
      const ar=bossDef.size*1.65+pulse*12
      const aura=ctx.createRadialGradient(0,0,ar*0.62,0,0,ar)
      aura.addColorStop(0,`rgba(255,70,0,${0.24+pulse*0.14})`); aura.addColorStop(1,'rgba(200,0,0,0)')
      ctx.fillStyle=aura; ctx.beginPath(); ctx.arc(0,0,ar,0,Math.PI*2); ctx.fill()
      ctx.shadowColor='#FF4400'; ctx.shadowBlur=14
      for (let i=0;i<8;i++) {
        const ea=t*4.0+i*Math.PI*0.25, er=bossDef.size*1.42+Math.sin(t*4.5+i)*16
        ctx.fillStyle=`rgba(255,${90+Math.floor(Math.sin(t*5.5+i)*75)},0,${0.72+0.28*Math.sin(t*6+i)})`
        ctx.beginPath(); ctx.arc(Math.cos(ea)*er,Math.sin(ea)*er,5.0,0,Math.PI*2); ctx.fill()
      }
      ctx.shadowBlur=0
    }

  } else if (bossId === 2) {
    // ── STORM GRIFFIN ── majestic feathered raptor-lion, storm-charged wings
    const sz = bossDef.size
    const enr = g.bossEnraged
    const flap = Math.sin(t * 3.0)               // wing-flap cycle (-1..1)
    const charge = 0.5 + 0.5 * Math.sin(t * 5.0) // storm-charge pulse (0..1)

    // ── palette ──
    const cDark   = hitW ? '#FFFFFF' : (enr ? '#27324d' : '#2b3043')
    const cMid    = hitW ? '#FFFFFF' : (enr ? '#52688f' : '#535b73')
    const cLight  = hitW ? '#FFFFFF' : (enr ? '#d4ecff' : '#c6cee0')
    const cEdge   = enr ? '#62e6ff' : '#a4c2ff'
    const cGlow   = enr ? '#00d6ff' : '#7099ff'
    const cViolet = enr ? '#b388ff' : '#9d86e0'
    const cGold   = hitW ? '#FFF' : '#dcad3c'
    const cGoldDk = hitW ? '#DDD' : '#7d5811'

    // ── lighting/feather helpers ──
    const feather = (cx: number, cy: number, ang: number, len: number, wid: number, base: string, tip: string, lit: boolean) => {
      ctx.save(); ctx.translate(cx, cy); ctx.rotate(ang)
      const gr = ctx.createLinearGradient(0, 0, len, 0)
      gr.addColorStop(0, base); gr.addColorStop(0.62, tip); gr.addColorStop(1, lit ? cEdge : tip)
      ctx.fillStyle = gr
      ctx.beginPath()
      ctx.moveTo(0, 0)
      ctx.quadraticCurveTo(len * 0.45, -wid, len, -wid * 0.16)
      ctx.quadraticCurveTo(len * 1.06, 0, len, wid * 0.16)
      ctx.quadraticCurveTo(len * 0.45, wid, 0, 0)
      ctx.closePath(); ctx.fill()
      ctx.strokeStyle = lit ? cEdge : 'rgba(18,22,38,0.5)'; ctx.lineWidth = Math.max(1, wid * 0.12)
      ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(len * 0.95, 0); ctx.stroke()
      ctx.restore()
    }
    const bolt = (x1: number, y1: number, x2: number, y2: number, segs: number, jit: number, col: string, w: number) => {
      ctx.strokeStyle = col; ctx.lineWidth = w; ctx.shadowColor = col; ctx.shadowBlur = 12; ctx.lineCap = 'round'
      ctx.beginPath(); ctx.moveTo(x1, y1)
      const nx = -(y2 - y1), ny = (x2 - x1), nl = Math.hypot(nx, ny) || 1
      for (let s = 1; s < segs; s++) {
        const f = s / segs, mx = x1 + (x2 - x1) * f, my = y1 + (y2 - y1) * f
        const off = (Math.sin(t * 22 + s * 2.3 + x1 * 0.05) + Math.cos(s * 3.7 + y1 * 0.05)) * jit
        ctx.lineTo(mx + nx / nl * off, my + ny / nl * off)
      }
      ctx.lineTo(x2, y2); ctx.stroke(); ctx.shadowBlur = 0; ctx.lineCap = 'butt'
    }

    // ── storm backlight (unrotated) ──
    {
      const ar = sz * (2.0 + charge * 0.22)
      const bg = ctx.createRadialGradient(0, 0, sz * 0.3, 0, 0, ar)
      bg.addColorStop(0, enr ? `rgba(0,200,255,${0.20 + charge * 0.12})` : `rgba(95,135,235,${0.12 + charge * 0.06})`)
      bg.addColorStop(1, 'rgba(40,30,80,0)')
      ctx.fillStyle = bg; ctx.beginPath(); ctx.arc(0, 0, ar, 0, Math.PI * 2); ctx.fill()
    }

    ctx.shadowColor = enr ? '#00ccff' : '#7a9cff'; ctx.shadowBlur = enr ? 32 : 16
    ctx.save(); ctx.rotate(b.angle)   // head faces +x (toward player)

    // ── wings (behind body) ──
    const drawWing = (side: number) => {
      const shX = -sz * 0.05, shY = side * sz * 0.28
      const lenScale = 0.90 + Math.max(0, flap) * 0.14
      const flapAng = side * flap * 0.20
      const N = 11
      // back layer — darker, longer, for depth
      for (let i = 0; i < N; i++) {
        const frac = i / (N - 1)
        feather(shX, shY, side * (Math.PI / 2 - 0.66 + frac * 1.62) + flapAng, sz * (1.45 + frac * 1.45) * lenScale, sz * (0.40 - frac * 0.16), cDark, cMid, false)
      }
      // front layer — lighter, glowing outer primaries
      for (let i = 0; i < N; i++) {
        const frac = i / (N - 1)
        feather(shX + side * sz * 0.02, shY, side * (Math.PI / 2 - 0.60 + frac * 1.54) + flapAng, sz * (1.18 + frac * 1.30) * lenScale, sz * (0.30 - frac * 0.11), cMid, cLight, i >= N - 4)
      }
      // shoulder coverts
      for (let i = 0; i < 6; i++) {
        const frac = i / 5
        feather(shX, shY, side * (Math.PI / 2 - 0.5 + frac * 1.3) + flapAng * 0.5, sz * (0.55 + frac * 0.3), sz * 0.20, cDark, cMid, false)
      }
    }
    drawWing(-1); drawWing(1)
    ctx.shadowBlur = 0

    // ── tail feathers (bird rectrices, fanned back) ──
    {
      const sway = Math.sin(t * 2.0) * 0.12
      const baseX = -sz * 0.66, tN = 7
      // back row — darker, longer (depth)
      for (let i = 0; i < tN; i++) {
        const fr = i / (tN - 1) - 0.5
        feather(baseX, fr * sz * 0.08, Math.PI + fr * 1.0 + sway, sz * (1.12 - Math.abs(fr) * 0.40), sz * 0.17, cDark, cMid, false)
      }
      // front row — lighter, glowing center plumes
      for (let i = 0; i < tN; i++) {
        const fr = i / (tN - 1) - 0.5
        feather(baseX + sz * 0.04, fr * sz * 0.06, Math.PI + fr * 0.9 + sway, sz * (0.95 - Math.abs(fr) * 0.34), sz * 0.13, cMid, cLight, Math.abs(fr) < 0.2)
      }
      // electric tip glow on the central plume
      const ta = Math.PI + sway, tl = sz * 0.95
      ctx.fillStyle = cEdge; ctx.shadowColor = cGlow; ctx.shadowBlur = 14
      ctx.beginPath(); ctx.arc(baseX + sz * 0.04 + Math.cos(ta) * tl, Math.sin(ta) * tl, sz * 0.07 + charge * sz * 0.02, 0, Math.PI * 2); ctx.fill()
      ctx.shadowBlur = 0
    }

    // ── body (eagle breast → lion rear) — slim torso ──
    const bodyG = ctx.createLinearGradient(sz * 0.5, -sz * 0.34, -sz * 0.6, sz * 0.34)
    bodyG.addColorStop(0, cLight); bodyG.addColorStop(0.55, cMid); bodyG.addColorStop(1, cDark)
    ctx.fillStyle = bodyG; ctx.beginPath(); ctx.ellipse(-sz * 0.02, 0, sz * 0.84, sz * 0.46, 0, 0, Math.PI * 2); ctx.fill()
    if (!hitW) {
      // breast feather scallops
      ctx.strokeStyle = enr ? 'rgba(185,238,255,0.4)' : 'rgba(195,210,240,0.32)'; ctx.lineWidth = 1.6
      for (let r = 0; r < 4; r++) for (let cI = -2; cI <= 2; cI++) {
        const bxp = sz * (0.18 + r * 0.16), byp = cI * sz * 0.12 + (r % 2) * sz * 0.06
        if (Math.hypot(bxp, byp) > sz * 0.66) continue
        ctx.beginPath(); ctx.arc(bxp, byp, sz * 0.09, Math.PI * 0.15, Math.PI * 0.85); ctx.stroke()
      }
      // lion fur lines (rear)
      ctx.strokeStyle = 'rgba(18,22,38,0.35)'; ctx.lineWidth = 1.4
      for (let i = 0; i < 5; i++) { const fy = -sz * 0.24 + i * sz * 0.12; ctx.beginPath(); ctx.moveTo(-sz * 0.18, fy); ctx.lineTo(-sz * 0.62, fy + Math.sign(fy || 1) * sz * 0.05); ctx.stroke() }
    }
    // storm-charge core glow on chest
    {
      const cg = ctx.createRadialGradient(sz * 0.22, 0, 0, sz * 0.22, 0, sz * 0.52)
      cg.addColorStop(0, enr ? `rgba(120,240,255,${0.5 + charge * 0.3})` : `rgba(155,195,255,${0.32 + charge * 0.2})`)
      cg.addColorStop(1, 'rgba(60,90,180,0)')
      ctx.fillStyle = cg; ctx.beginPath(); ctx.arc(sz * 0.22, 0, sz * 0.52, 0, Math.PI * 2); ctx.fill()
    }

    // ── neck ruff + head (front-facing fierce raptor) ──
    const hx = sz * 0.72
    // neck ruff feathers fanning around base of skull
    if (!hitW) for (let i = 0; i < 9; i++) {
      const fr = (i / 8 - 0.5)
      feather(sz * 0.40, fr * sz * 0.72, fr * 1.1, sz * (0.40 - Math.abs(fr) * 0.12), sz * 0.13, cDark, cLight, false)
    }
    // crest feathers (swept back over crown)
    for (let i = 0; i < 7; i++) {
      const fr = (i / 6 - 0.5)
      feather(hx - sz * 0.18, fr * sz * 0.22, Math.PI + fr * 0.9 + flap * 0.05, sz * (0.52 - Math.abs(fr) * 0.18), sz * 0.11, cMid, cEdge, Math.abs(fr) < 0.2)
    }
    // skull — triangular raptor face (wide crown -> apex at the beak)
    const headG = ctx.createRadialGradient(hx + sz * 0.06, -sz * 0.06, 0, hx, 0, sz * 0.42)
    headG.addColorStop(0, cLight); headG.addColorStop(1, cMid)
    ctx.fillStyle = headG
    ctx.beginPath()
    ctx.moveTo(hx + sz * 0.40, 0)                                   // apex toward beak (front)
    ctx.quadraticCurveTo(hx + sz * 0.06, -sz * 0.30, hx - sz * 0.30, -sz * 0.40)  // top edge to crown corner
    ctx.quadraticCurveTo(hx - sz * 0.42, 0, hx - sz * 0.30, sz * 0.40)            // wide back of skull
    ctx.quadraticCurveTo(hx + sz * 0.06, sz * 0.30, hx + sz * 0.40, 0)            // bottom edge to apex
    ctx.closePath(); ctx.fill()
    // fierce brow ridges (a frowning ">  <")
    ctx.fillStyle = cDark
    for (const side of [-1, 1]) {
      ctx.beginPath()
      ctx.moveTo(hx - sz * 0.02, side * sz * 0.02)
      ctx.quadraticCurveTo(hx + sz * 0.18, side * sz * 0.04, hx + sz * 0.26, side * sz * 0.24)
      ctx.quadraticCurveTo(hx + sz * 0.12, side * sz * 0.13, hx - sz * 0.02, side * sz * 0.16)
      ctx.closePath(); ctx.fill()
    }
    // ── hooked beak (centered, pointing +x) ──
    ctx.fillStyle = cGold
    ctx.beginPath()
    ctx.moveTo(hx + sz * 0.14, -sz * 0.12)
    ctx.quadraticCurveTo(hx + sz * 0.56, -sz * 0.05, hx + sz * 0.6, sz * 0.0)
    ctx.quadraticCurveTo(hx + sz * 0.5, sz * 0.12, hx + sz * 0.42, sz * 0.04)   // hook underside
    ctx.quadraticCurveTo(hx + sz * 0.56, sz * 0.05, hx + sz * 0.14, sz * 0.12)
    ctx.closePath(); ctx.fill()
    // beak ridge shading + dark hook tip
    ctx.fillStyle = cGoldDk
    ctx.beginPath(); ctx.moveTo(hx + sz * 0.42, -sz * 0.02); ctx.quadraticCurveTo(hx + sz * 0.62, sz * 0.0, hx + sz * 0.42, sz * 0.05); ctx.quadraticCurveTo(hx + sz * 0.5, sz * 0.02, hx + sz * 0.42, -sz * 0.02); ctx.closePath(); ctx.fill()
    // mouth line + cere nostrils
    ctx.strokeStyle = 'rgba(20,15,5,0.55)'; ctx.lineWidth = 1.5
    ctx.beginPath(); ctx.moveTo(hx + sz * 0.16, 0); ctx.lineTo(hx + sz * 0.5, 0); ctx.stroke()
    ctx.fillStyle = 'rgba(20,15,5,0.7)'
    for (const side of [-1, 1]) { ctx.beginPath(); ctx.ellipse(hx + sz * 0.2, side * sz * 0.05, sz * 0.025, sz * 0.018, 0, 0, Math.PI * 2); ctx.fill() }
    // ── glowing eyes ──
    const eg = 0.6 + 0.4 * Math.sin(t * 4.5)
    for (const side of [-1, 1]) {
      const ex = hx + sz * 0.04, ey = side * sz * 0.13
      ctx.fillStyle = cDark; ctx.beginPath(); ctx.ellipse(ex, ey, sz * 0.1, sz * 0.085, 0, 0, Math.PI * 2); ctx.fill()
      ctx.shadowColor = cGlow; ctx.shadowBlur = 22 * eg
      ctx.fillStyle = enr ? '#7af6ff' : '#bfe4ff'
      ctx.beginPath(); ctx.arc(ex, ey, sz * 0.06, 0, Math.PI * 2); ctx.fill()
      ctx.shadowBlur = 0; ctx.fillStyle = '#05060a'
      ctx.beginPath(); ctx.ellipse(ex + sz * 0.012, ey, sz * 0.022, sz * 0.04, 0, 0, Math.PI * 2); ctx.fill()
      ctx.fillStyle = 'rgba(255,255,255,0.9)'; ctx.beginPath(); ctx.arc(ex - sz * 0.02, ey - sz * 0.02, sz * 0.016, 0, Math.PI * 2); ctx.fill()
    }

    // ── storm lighting overlays ──
    // wingtip positions (back primary of each wing)
    const tipOf = (side: number) => {
      const shX = -sz * 0.05, shY = side * sz * 0.28
      const ang = side * (Math.PI / 2 - 0.66 + 1.62) + side * flap * 0.20
      const len = sz * (1.45 + 1.45) * (0.90 + Math.max(0, flap) * 0.14)
      return { x: shX + Math.cos(ang) * len, y: shY + Math.sin(ang) * len }
    }
    const wl = tipOf(-1), wr = tipOf(1)
    // rim light along leading edge of each wing
    ctx.shadowColor = cGlow; ctx.shadowBlur = enr ? 16 : 9
    ctx.strokeStyle = enr ? 'rgba(130,246,255,0.9)' : 'rgba(175,205,255,0.7)'; ctx.lineWidth = 2.2; ctx.lineCap = 'round'
    for (const side of [-1, 1]) {
      const shX = -sz * 0.05, shY = side * sz * 0.28
      const a = side * (Math.PI / 2 - 0.66) + side * flap * 0.20
      const l = sz * 1.45 * (0.90 + Math.max(0, flap) * 0.14)
      ctx.beginPath(); ctx.moveTo(shX, shY); ctx.lineTo(shX + Math.cos(a) * l, shY + Math.sin(a) * l); ctx.stroke()
    }
    ctx.shadowBlur = 0; ctx.lineCap = 'butt'
    // crackle from wingtips toward the head
    const arcA = enr ? 0.85 : 0.4
    bolt(wl.x, wl.y, hx + sz * 0.2, 0, 6, sz * 0.1, `rgba(150,225,255,${arcA})`, enr ? 2.4 : 1.5)
    bolt(wr.x, wr.y, hx + sz * 0.2, 0, 6, sz * 0.1, `rgba(150,225,255,${arcA})`, enr ? 2.4 : 1.5)
    if (enr) {
      const vio = cViolet === '#b388ff' ? '179,136,255' : '157,134,224'
      bolt(wl.x, wl.y, wl.x - sz * 0.3, wl.y + sz * 0.4, 5, sz * 0.12, `rgba(${vio},0.75)`, 1.6)
      bolt(wr.x, wr.y, wr.x + sz * 0.3, wr.y + sz * 0.4, 5, sz * 0.12, `rgba(${vio},0.75)`, 1.6)
    }
    // ── extra storm crackle — leaps along the wing primaries + spits from the chest core (both phases, flickering with the charge pulse) ──
    const wingPt = (side: number, frac: number) => {
      const shX = -sz * 0.05, shY = side * sz * 0.28
      const ang = side * (Math.PI / 2 - 0.66 + frac * 1.62) + side * flap * 0.20
      const len = sz * (1.45 + frac * 1.45) * (0.90 + Math.max(0, flap) * 0.14)
      return { x: shX + Math.cos(ang) * len, y: shY + Math.sin(ang) * len }
    }
    if (charge > 0.35 || enr) for (const side of [-1, 1]) {
      const a = wingPt(side, 0.25), bpt = wingPt(side, 0.62), c = wingPt(side, 1.0)
      const col = enr ? 'rgba(140,245,255,0.75)' : `rgba(175,210,255,${0.3 + charge * 0.35})`
      bolt(a.x, a.y, bpt.x, bpt.y, 5, sz * 0.1, col, enr ? 1.9 : 1.3)
      bolt(bpt.x, bpt.y, c.x, c.y, 6, sz * 0.13, col, enr ? 1.9 : 1.3)
    }
    { const n = enr ? 4 : 2; for (let i = 0; i < n; i++) { const a = t * 5.5 + i * (Math.PI * 2 / n), cxp = sz * 0.22
        bolt(cxp + Math.cos(a) * sz * 0.14, Math.sin(a) * sz * 0.14, cxp + Math.cos(a + 0.6) * sz * 0.4, Math.sin(a + 0.6) * sz * 0.4, 4, sz * 0.07, enr ? 'rgba(120,240,255,0.6)' : `rgba(160,195,255,${0.35 + charge * 0.25})`, 1.3) } }
    // a charged bolt arcing wingtip-to-wingtip across the back (subtle in normal, bright when enraged)
    bolt(wl.x, wl.y, wr.x, wr.y, enr ? 11 : 8, sz * (enr ? 0.2 : 0.13), `rgba(150,235,255,${enr ? 0.82 : 0.3 + charge * 0.25})`, enr ? 2.3 : 1.5)
    ctx.restore()   // end rotated frame

    // ── orbiting storm sparks + halo (unrotated) ──
    const sparkN = enr ? 7 : 4
    ctx.shadowColor = cGlow; ctx.shadowBlur = 12
    for (let i = 0; i < sparkN; i++) {
      const sa = t * (enr ? 3.2 : 2.0) + i * (Math.PI * 2 / sparkN)
      const sr = sz * 1.15 + Math.sin(t * 4 + i) * sz * 0.1
      ctx.fillStyle = enr ? `rgba(120,240,255,${0.5 + 0.4 * Math.sin(t * 6 + i)})` : `rgba(155,185,255,${0.45 + 0.35 * Math.sin(t * 6 + i)})`
      ctx.beginPath(); ctx.arc(Math.cos(sa) * sr, Math.sin(sa) * sr, enr ? 4.5 : 3, 0, Math.PI * 2); ctx.fill()
    }
    ctx.shadowBlur = 0
    { const nb = enr ? 7 : 3
      for (let i = 0; i < nb; i++) { const a = t * 4 + i * (Math.PI * 2 / nb)
        bolt(Math.cos(a) * sz * 1.05, Math.sin(a) * sz * 1.05, Math.cos(a + 0.4) * sz * 1.5, Math.sin(a + 0.4) * sz * 1.5, 4, sz * 0.08, enr ? 'rgba(100,230,255,0.6)' : `rgba(150,190,255,${0.32 + charge * 0.2})`, 1.6) } }
    // ── periodic sky-lightning strike crashing down onto the griffin ──
    { const period = enr ? 1.5 : 2.8, ph = (t % period) / period, flash = ph < 0.12 ? 1 - ph / 0.12 : 0
      if (flash > 0) {
        const seed = Math.floor(t / period), rx = (((seed * 9301 + 49297) % 233280) / 233280 - 0.5) * sz * 0.7, ix = rx * 0.35
        ctx.globalAlpha = flash
        bolt(rx, -sz * 3.4, ix, -sz * 0.1, 10, sz * 0.24, 'rgba(190,245,255,0.95)', 3.4)
        bolt(rx, -sz * 3.4, ix, -sz * 0.1, 10, sz * 0.24, 'rgba(255,255,255,0.85)', 1.5)
        bolt(rx * 0.7, -sz * 1.7, rx * 0.7 - sz * 0.5, -sz * 1.1, 4, sz * 0.12, 'rgba(170,235,255,0.8)', 1.8)
        ctx.save(); ctx.globalCompositeOperation = 'lighter'
        const ig = ctx.createRadialGradient(ix, -sz * 0.1, 0, ix, -sz * 0.1, sz * 0.95)
        ig.addColorStop(0, `rgba(205,245,255,${0.55 * flash})`); ig.addColorStop(1, 'rgba(120,200,255,0)')
        ctx.fillStyle = ig; ctx.beginPath(); ctx.arc(ix, -sz * 0.1, sz * 0.95, 0, Math.PI * 2); ctx.fill(); ctx.restore()
        ctx.globalAlpha = 1
      }
    }
  } else if (bossId === 5) {
    // ── THE HOLLOW WARDEN ── an empty suit of gate-armour, spectral flame where a body should be
    const sz = bossDef.size, w = g.warden, enr = g.bossEnraged, warded = !!w?.shield
    const atk = g.bossAttack, tp = atk && !atk.active ? clamp(atk.elapsed / atk.telegraphTime, 0, 1) : 0
    const W = (c: string) => hitW ? '#ffffff' : c
    const kneel = !warded && b.stunTimer > 0
    const soul = enr ? '#d36bff' : '#b9a6ff'
    ctx.fillStyle = 'rgba(0,0,0,0.3)'; ctx.beginPath(); ctx.ellipse(6, 10, sz * 0.8, sz * 0.66, 0, 0, Math.PI * 2); ctx.fill()
    const spinning = !!w && w.swing > 0 && w.swingK === 2
    ctx.save(); ctx.rotate(b.angle + (spinning ? (1 - w!.swing / 0.45) * Math.PI * 2 : 0))
    if (kneel) ctx.scale(0.9, 0.9)
    // tattered cape trailing behind
    const sway = Math.sin(t * 2.2) * 6
    ctx.fillStyle = W('#2b1f45')
    ctx.beginPath(); ctx.moveTo(-sz * 0.1, -sz * 0.55); ctx.quadraticCurveTo(-sz * 0.9, -sz * 0.6 + sway, -sz * 1.15, -sz * 0.3 + sway)
    ctx.lineTo(-sz * 1.0, -sz * 0.05); ctx.lineTo(-sz * 1.2, sz * 0.15 - sway); ctx.lineTo(-sz * 1.0, sz * 0.35 - sway)
    ctx.quadraticCurveTo(-sz * 0.9, sz * 0.6 - sway, -sz * 0.1, sz * 0.55); ctx.closePath(); ctx.fill()
    // spectral flame inside the hollow armour
    ctx.save(); ctx.globalCompositeOperation = 'lighter'
    const fg = ctx.createRadialGradient(0, 0, 2, 0, 0, sz * 0.6); fg.addColorStop(0, soul); fg.addColorStop(1, 'rgba(120,90,255,0)')
    ctx.globalAlpha = 0.55 + 0.2 * Math.sin(t * 6); ctx.fillStyle = fg; ctx.beginPath(); ctx.arc(0, 0, sz * 0.6, 0, Math.PI * 2); ctx.fill(); ctx.restore()
    // breastplate + plated skirt
    const bp = ctx.createLinearGradient(-sz * 0.5, -sz * 0.5, sz * 0.5, sz * 0.5)
    bp.addColorStop(0, '#8a8598'); bp.addColorStop(0.5, '#555066'); bp.addColorStop(1, '#2c2838')
    ctx.fillStyle = hitW ? '#ffffff' : bp
    ctx.beginPath(); ctx.moveTo(sz * 0.32, 0); ctx.lineTo(sz * 0.12, -sz * 0.44); ctx.lineTo(-sz * 0.42, -sz * 0.4); ctx.lineTo(-sz * 0.5, 0); ctx.lineTo(-sz * 0.42, sz * 0.4); ctx.lineTo(sz * 0.12, sz * 0.44); ctx.closePath(); ctx.fill()
    ctx.strokeStyle = '#17141f'; ctx.lineWidth = 2.5; ctx.stroke()
    // a cracked hollow in the chest — the soul shows through
    ctx.fillStyle = '#0a0812'; ctx.beginPath(); ctx.moveTo(sz * 0.05, 0); ctx.lineTo(-sz * 0.12, -sz * 0.14); ctx.lineTo(-sz * 0.24, 0); ctx.lineTo(-sz * 0.12, sz * 0.15); ctx.closePath(); ctx.fill()
    ctx.save(); ctx.fillStyle = soul; ctx.shadowColor = soul; ctx.shadowBlur = 14; ctx.globalAlpha = 0.6 + 0.4 * Math.sin(t * 5)
    ctx.beginPath(); ctx.arc(-sz * 0.11, 0, sz * 0.06, 0, Math.PI * 2); ctx.fill(); ctx.restore()
    // great pauldrons with gate-iron rivets
    for (const sd of [-1, 1]) {
      ctx.fillStyle = W('#6d687e'); ctx.beginPath(); ctx.ellipse(-sz * 0.04, sd * sz * 0.48, sz * 0.27, sz * 0.2, sd * 0.25, 0, Math.PI * 2); ctx.fill()
      ctx.strokeStyle = '#17141f'; ctx.lineWidth = 2; ctx.stroke()
      ctx.fillStyle = '#2c2838'; for (let k = -1; k <= 1; k++) { ctx.beginPath(); ctx.arc(-sz * 0.04 + k * sz * 0.1, sd * sz * 0.5, 2.4, 0, Math.PI * 2); ctx.fill() }
    }
    // halberd: held across the body, raised on a wind-up
    const aT = atk && !atk.active ? atk.type : ''
    const lift = aT === 'warden_cleave' || aT === 'soul_lance' || aT.startsWith('axe_') || aT === 'reap_sweep' || aT === 'warden_charge' ? tp : 0
    let axeRot = -0.9
    if (w && w.swing > 0 && w.swingK < 2) { const sw = 1 - w.swing / 0.35, e = sw * sw * (3 - 2 * sw); axeRot = w.swingK === 0 ? -2.2 + e * 2.6 : 1.7 - e * 3.1 }
    else if (w && w.swing > 0) axeRot = -0.25
    else if (aT === 'reap_sweep') axeRot = -0.9 + 2.6 * tp
    else if (aT === 'axe_whirl') axeRot = -0.9 + 0.65 * tp
    else if (aT === 'warden_charge') axeRot = -0.9 + 0.8 * tp
    else if (aT === 'soul_lance') axeRot = -0.9 + 0.6 * tp
    else if (aT === 'axe_throw') axeRot = -0.9 - 1.5 * tp
    else if (aT) axeRot = -0.9 - 1.3 * tp
    else if (atk && atk.active && atk.type === 'warden_charge') axeRot = -0.1
    ctx.save(); ctx.translate(sz * 0.12, sz * 0.46); ctx.rotate(axeRot)
    // a crescent of spirit-light follows every swing
    if (w && w.swing > 0 && w.swingK < 2) {
      const sw = 1 - w.swing / 0.35, a1 = w.swingK === 0 ? -2.2 + 2.6 * sw : 1.7 - 3.1 * sw, a0s = w.swingK === 0 ? -2.2 : 1.7
      ctx.save(); ctx.rotate(-axeRot); ctx.globalCompositeOperation = 'lighter'; ctx.strokeStyle = soul; ctx.shadowColor = soul; ctx.shadowBlur = 20
      ctx.globalAlpha = 0.85 * (w.swing / 0.35); ctx.lineWidth = 9; ctx.beginPath(); ctx.arc(0, 0, sz * 1.05, Math.min(a0s, a1), Math.max(a0s, a1)); ctx.stroke(); ctx.restore()
    } else if (w && w.swing > 0) {
      ctx.save(); ctx.rotate(-axeRot); ctx.globalCompositeOperation = 'lighter'; ctx.strokeStyle = soul; ctx.shadowColor = soul; ctx.shadowBlur = 20
      ctx.globalAlpha = 0.8 * (w.swing / 0.45); ctx.lineWidth = 10; ctx.beginPath(); ctx.arc(-sz * 0.12, -sz * 0.46, sz * 1.0, 0, Math.PI * 2); ctx.stroke(); ctx.restore()
    }
    ctx.strokeStyle = W('#3b2f25'); ctx.lineWidth = 5; ctx.beginPath(); ctx.moveTo(-sz * 0.5, 0); ctx.lineTo(sz * 0.95, 0); ctx.stroke()
    ctx.fillStyle = W('#b8b4c8'); ctx.beginPath(); ctx.moveTo(sz * 0.72, -3); ctx.quadraticCurveTo(sz * 0.86, -sz * 0.36, sz * 1.02, -sz * 0.26); ctx.lineTo(sz * 0.92, 3); ctx.closePath(); ctx.fill()
    ctx.beginPath(); ctx.moveTo(sz * 0.95, -2); ctx.lineTo(sz * 1.2, 0); ctx.lineTo(sz * 0.95, 2); ctx.closePath(); ctx.fill()
    if (lift > 0) { ctx.save(); ctx.strokeStyle = soul; ctx.globalAlpha = lift; ctx.shadowColor = soul; ctx.shadowBlur = 16; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(sz * 0.72, -3); ctx.quadraticCurveTo(sz * 0.86, -sz * 0.36, sz * 1.02, -sz * 0.26); ctx.stroke(); ctx.restore() }
    ctx.restore()
    // soul lantern on the other side
    const lx = sz * 0.2, ly = -sz * 0.62
    ctx.strokeStyle = '#2c2838'; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(sz * 0.05, -sz * 0.48); ctx.lineTo(lx, ly); ctx.stroke()
    ctx.save(); ctx.fillStyle = soul; ctx.shadowColor = soul; ctx.shadowBlur = 18; ctx.beginPath(); ctx.arc(lx, ly, 6 + Math.sin(t * 7) * 1.2, 0, Math.PI * 2); ctx.fill(); ctx.restore()
    ctx.strokeStyle = '#a8a3b8'; ctx.lineWidth = 1.5; ctx.strokeRect(lx - 7, ly - 7, 14, 14)
    // great helm: hollow, with two burning slits
    ctx.fillStyle = W('#7c778e'); ctx.beginPath(); ctx.arc(sz * 0.24, 0, sz * 0.24, 0, Math.PI * 2); ctx.fill(); ctx.strokeStyle = '#17141f'; ctx.lineWidth = 2.5; ctx.stroke()
    ctx.fillStyle = '#3a3448'; ctx.beginPath(); ctx.moveTo(sz * 0.02, 0); ctx.lineTo(-sz * 0.12, -sz * 0.05); ctx.lineTo(-sz * 0.12, sz * 0.05); ctx.closePath(); ctx.fill()   // crest
    ctx.save(); ctx.fillStyle = soul; ctx.shadowColor = soul; ctx.shadowBlur = 12
    for (const sd of [-1, 1]) ctx.fillRect(sz * 0.34, sd * sz * 0.07 - 2, sz * 0.12, 4)
    ctx.restore()
    ctx.restore()   // end rotate
    // the ward: a hex-lattice dome while minions stand
    if (warded) {
      const R = sz * 1.25, pulse = 0.5 + 0.5 * Math.sin(t * 3)
      ctx.save()
      const dg = ctx.createRadialGradient(0, 0, R * 0.6, 0, 0, R); dg.addColorStop(0, 'rgba(165,139,255,0)'); dg.addColorStop(1, 'rgba(165,139,255,' + (0.18 + 0.1 * pulse).toFixed(3) + ')')
      ctx.fillStyle = dg; ctx.beginPath(); ctx.arc(0, 0, R, 0, Math.PI * 2); ctx.fill()
      ctx.strokeStyle = 'rgba(205,190,255,' + (0.45 + 0.3 * pulse).toFixed(3) + ')'; ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(0, 0, R, 0, Math.PI * 2); ctx.stroke()
      ctx.lineWidth = 1; ctx.strokeStyle = 'rgba(205,190,255,0.22)'
      for (let i = 0; i < 12; i++) { const a = i / 12 * Math.PI * 2 + t * 0.25; ctx.beginPath(); ctx.moveTo(Math.cos(a) * R * 0.55, Math.sin(a) * R * 0.55); ctx.lineTo(Math.cos(a) * R, Math.sin(a) * R); ctx.stroke() }
      ctx.beginPath(); for (let i = 0; i <= 6; i++) { const a = i / 6 * Math.PI * 2 + t * 0.25, x = Math.cos(a) * R * 0.55, y = Math.sin(a) * R * 0.55; if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y) } ctx.stroke()
      ctx.restore()
    } else if (kneel) {
      ctx.save(); ctx.font = '10px "Press Start 2P",monospace'; ctx.textAlign = 'center'; ctx.fillStyle = 'rgba(255,230,140,' + (0.6 + 0.4 * Math.sin(t * 10)).toFixed(3) + ')'
      ctx.fillText('STAGGERED', 0, -sz - 18); ctx.restore()
    }
  } else if (bossId === 4) {
    // ── FAULTBREAKER ── a hulking rock golem seen from above: stacked slabs, boulder fists, a molten core
    const sz = bossDef.size, gm = g.golem, enr = g.bossEnraged
    const atk = g.bossAttack, tp = atk && !atk.active ? clamp(atk.elapsed / atk.telegraphTime, 0, 1) : 0
    const coreOpen = !!gm?.coreOpen, coreShow = coreOpen || !!gm?.weak, grab = gm ? gm.grab : 0
    const W = (c: string) => hitW ? '#ffffff' : c
    const seam = enr ? '#ff7a2a' : '#ffb347'
    const glowA = clamp(0.35 + 0.25 * Math.sin(t * 3) + (enr ? 0.25 : 0), 0, 1)
    ctx.fillStyle = 'rgba(0,0,0,0.2)'; ctx.beginPath(); ctx.ellipse(8, 12, sz * 0.82, sz * 0.72, 0, 0, Math.PI * 2); ctx.fill()
    ctx.save(); ctx.rotate(b.angle)
    // fist pose (forward / spread in units of size; lift raises + enlarges them)
    let ff = 0.66, fs = 0.8, fl = 0
    if (atk && !atk.active) {
      if (atk.type === 'fist_slam') { ff = 0.66 - 0.4 * tp; fl = tp }
      else if (atk.type === 'ground_pound') { ff = 0.4; fs = 0.8 - 0.5 * tp; fl = tp * 1.2 }
      else if (atk.type === 'golem_charge') { ff = 0.85; fs = 0.55 }
      else if (atk.type === 'fissure') { ff = 0.95; fs = 0.35; fl = 0.6 * tp }
      else { ff = 0.5 + 0.3 * Math.sin(tp * Math.PI); fl = 0.5 * tp }
    }
    if (atk && atk.active && atk.type === 'golem_charge') { ff = 0.92; fs = 0.5 }
    if (grab > 0) { ff = 1.0; fs = 0.6; fl = 0 }
    if (coreOpen) { ff = 0.35; fs = 1.0 }
    const walk = b.stunTimer > 0 || coreOpen ? 0 : Math.sin(b.legPhase * 1.4)
    // pillar legs
    for (const sd of [-1, 1]) {
      const lx = -sz * 0.45 + sd * walk * sz * 0.09, ly = sd * sz * 0.36
      rockPoly(ctx, lx, ly, sz * 0.25, 6, sd * 3.1); ctx.fillStyle = W('#3f3226'); ctx.fill()
      rockPoly(ctx, lx + 3, ly, sz * 0.19, 6, sd * 1.7); ctx.fillStyle = W('#5e4c39'); ctx.fill()
    }
    // arms (shoulder → fist)
    ctx.strokeStyle = W('#4a3b2b'); ctx.lineCap = 'round'; ctx.lineWidth = sz * 0.2
    for (const sd of [-1, 1]) { ctx.beginPath(); ctx.moveTo(0, sd * sz * 0.58); ctx.quadraticCurveTo(sz * 0.2, sd * sz * (fs + 0.12), ff * sz, sd * fs * sz); ctx.stroke() }
    ctx.lineCap = 'butt'
    // torso: stacked slabs
    const tg = ctx.createRadialGradient(-sz * 0.2, -sz * 0.25, 4, 0, 0, sz * 0.75)
    tg.addColorStop(0, '#9a8262'); tg.addColorStop(0.6, '#6e5a44'); tg.addColorStop(1, '#3f3226')
    rockPoly(ctx, -sz * 0.04, 0, sz * 0.64, 8, 4.2); ctx.fillStyle = hitW ? '#ffffff' : tg; ctx.fill(); ctx.strokeStyle = '#241a12'; ctx.lineWidth = 3; ctx.stroke()
    ctx.strokeStyle = 'rgba(30,22,14,0.6)'; ctx.lineWidth = 2
    for (const yy of [-0.32, 0.32]) { ctx.beginPath(); ctx.moveTo(-sz * 0.55, yy * sz); ctx.lineTo(sz * 0.45, yy * sz * 0.8); ctx.stroke() }
    ctx.beginPath(); ctx.moveTo(-sz * 0.3, -sz * 0.55); ctx.lineTo(-sz * 0.25, sz * 0.55); ctx.stroke()
    // moss on the back slabs
    ctx.fillStyle = 'rgba(92,120,60,0.45)'
    for (const [mx, my, mr] of [[-0.42, -0.18, 0.12], [-0.36, 0.24, 0.09], [-0.5, 0.05, 0.07]]) { ctx.beginPath(); ctx.ellipse(mx * sz, my * sz, mr * sz, mr * sz * 0.7, 0.4, 0, Math.PI * 2); ctx.fill() }
    // glowing rune cracks
    ctx.save(); ctx.strokeStyle = seam; ctx.globalAlpha = glowA; ctx.lineWidth = 2.2; ctx.shadowColor = seam; ctx.shadowBlur = 12
    ctx.beginPath(); ctx.moveTo(-sz * 0.5, -sz * 0.1); ctx.lineTo(-sz * 0.34, -sz * 0.02); ctx.lineTo(-sz * 0.4, sz * 0.14); ctx.lineTo(-sz * 0.22, sz * 0.2)
    ctx.moveTo(-sz * 0.12, -sz * 0.5); ctx.lineTo(-sz * 0.05, -sz * 0.34); ctx.lineTo(-sz * 0.16, -sz * 0.22)
    ctx.moveTo(-sz * 0.12, sz * 0.5); ctx.lineTo(-sz * 0.04, sz * 0.36); ctx.lineTo(-sz * 0.15, sz * 0.26); ctx.stroke(); ctx.restore()
    // the core
    {
      const cx = sz * 0.06, pulse = 0.5 + 0.5 * Math.sin(t * 7)
      if (coreShow) {
        // chest plates heaved apart, the molten heart blazing
        for (const sd of [-1, 1]) { rockPoly(ctx, cx, sd * sz * 0.3, sz * 0.2, 6, sd * 5); ctx.fillStyle = W('#5e4c39'); ctx.fill(); ctx.strokeStyle = '#241a12'; ctx.lineWidth = 2; ctx.stroke() }
        ctx.fillStyle = '#120804'; ctx.beginPath(); ctx.ellipse(cx, 0, sz * 0.2, sz * 0.16, 0, 0, Math.PI * 2); ctx.fill()
        ctx.save(); ctx.globalCompositeOperation = 'lighter'
        const cg = ctx.createRadialGradient(cx, 0, 0, cx, 0, sz * (0.26 + 0.06 * pulse))
        cg.addColorStop(0, '#fff6d8'); cg.addColorStop(0.35, '#ffd27a'); cg.addColorStop(0.7, 'rgba(255,140,40,0.6)'); cg.addColorStop(1, 'rgba(255,100,20,0)')
        ctx.fillStyle = cg; ctx.beginPath(); ctx.arc(cx, 0, sz * (0.26 + 0.06 * pulse), 0, Math.PI * 2); ctx.fill()
        ctx.strokeStyle = `rgba(255,210,120,${0.35 + 0.3 * pulse})`; ctx.lineWidth = 2
        for (let i = 0; i < 8; i++) { const a = t * 1.5 + i * Math.PI / 4; ctx.beginPath(); ctx.moveTo(cx + Math.cos(a) * sz * 0.14, Math.sin(a) * sz * 0.14); ctx.lineTo(cx + Math.cos(a) * sz * (0.42 + 0.08 * pulse), Math.sin(a) * sz * (0.42 + 0.08 * pulse)); ctx.stroke() }
        ctx.restore()
        // a crystal heart
        ctx.fillStyle = '#ffe9b0'; ctx.beginPath(); ctx.moveTo(cx + sz * 0.1, 0); ctx.lineTo(cx, -sz * 0.08); ctx.lineTo(cx - sz * 0.1, 0); ctx.lineTo(cx, sz * 0.08); ctx.closePath(); ctx.fill()
      } else {
        // sealed chest plate — the core only leaks through the seams
        rockPoly(ctx, cx, 0, sz * 0.24, 6, 9.3); ctx.fillStyle = W('#7a6449'); ctx.fill(); ctx.strokeStyle = '#241a12'; ctx.lineWidth = 2; ctx.stroke()
        ctx.save(); ctx.strokeStyle = seam; ctx.globalAlpha = 0.45 + 0.35 * pulse * glowA; ctx.shadowColor = seam; ctx.shadowBlur = 10; ctx.lineWidth = 2
        ctx.beginPath(); ctx.moveTo(cx + sz * 0.13, 0); ctx.lineTo(cx, -sz * 0.11); ctx.lineTo(cx - sz * 0.13, 0); ctx.lineTo(cx, sz * 0.11); ctx.closePath(); ctx.stroke(); ctx.restore()
      }
    }
    // boulder pauldrons
    for (const sd of [-1, 1]) {
      rockPoly(ctx, sz * 0.02, sd * sz * 0.6, sz * 0.3, 7, sd * 2.3)
      const pg = ctx.createRadialGradient(-sz * 0.06, sd * sz * 0.52, 2, sz * 0.02, sd * sz * 0.6, sz * 0.32)
      pg.addColorStop(0, '#a08a68'); pg.addColorStop(1, '#4a3b2b')
      ctx.fillStyle = hitW ? '#ffffff' : pg; ctx.fill(); ctx.strokeStyle = '#241a12'; ctx.lineWidth = 2.5; ctx.stroke()
    }
    // head: a small craggy dome low between the shoulders, burning eyes
    rockPoly(ctx, sz * 0.42, 0, sz * 0.2, 7, 1.9); ctx.fillStyle = W('#6e5a44'); ctx.fill(); ctx.strokeStyle = '#241a12'; ctx.lineWidth = 2; ctx.stroke()
    ctx.fillStyle = '#2a2018'; ctx.fillRect(sz * 0.5, -sz * 0.12, sz * 0.05, sz * 0.24)   // brow ridge
    ctx.save(); ctx.fillStyle = enr ? '#ff5a2a' : '#ffcf6a'; ctx.shadowColor = enr ? '#ff3000' : '#ffb347'; ctx.shadowBlur = 12
    for (const sd of [-1, 1]) { ctx.beginPath(); ctx.ellipse(sz * 0.55, sd * sz * 0.07, sz * 0.035, sz * 0.022, 0, 0, Math.PI * 2); ctx.fill() }
    ctx.restore()
    // boulder fists (raised fists cast a shadow and grow)
    for (const sd of [-1, 1]) {
      const fx = ff * sz, fy = sd * fs * sz, fr = sz * 0.26 * (1 + 0.28 * fl)
      if (fl > 0.05) { ctx.fillStyle = `rgba(0,0,0,${0.25 * fl})`; ctx.beginPath(); ctx.arc(fx + 8 + fl * 14, fy + 10 + fl * 10, sz * 0.24, 0, Math.PI * 2); ctx.fill() }
      rockPoly(ctx, fx, fy, fr, 7, sd * 7.7)
      const fg = ctx.createRadialGradient(fx - fr * 0.3, fy - fr * 0.3, 2, fx, fy, fr)
      fg.addColorStop(0, '#a89070'); fg.addColorStop(1, '#46382a')
      ctx.fillStyle = hitW ? '#ffffff' : fg; ctx.fill(); ctx.strokeStyle = '#241a12'; ctx.lineWidth = 2.5; ctx.stroke()
      ctx.strokeStyle = 'rgba(30,22,14,0.7)'; ctx.lineWidth = 1.6
      for (let k = -1; k <= 1; k++) { ctx.beginPath(); ctx.moveTo(fx + fr * 0.35, fy + k * fr * 0.32); ctx.lineTo(fx + fr * 0.8, fy + k * fr * 0.3); ctx.stroke() }   // knuckles
      if (enr) { ctx.save(); ctx.strokeStyle = seam; ctx.globalAlpha = glowA; ctx.shadowColor = seam; ctx.shadowBlur = 8; ctx.lineWidth = 1.6; ctx.beginPath(); ctx.moveTo(fx - fr * 0.5, fy); ctx.lineTo(fx, fy + sd * fr * 0.3); ctx.stroke(); ctx.restore() }
    }
    ctx.restore()   // end rotate
    // enraged: pebbles orbit him in a slow storm
    if (enr) { ctx.save(); ctx.fillStyle = '#8d7658'
      for (let i = 0; i < 7; i++) { const a = t * 0.9 + i * (Math.PI * 2 / 7), rr = sz * (1.2 + 0.08 * Math.sin(t * 2 + i)); rockPoly(ctx, Math.cos(a) * rr, Math.sin(a) * rr * 0.8, 6 + (i % 3) * 2, 5, i); ctx.fill() }
      ctx.restore() }
  } else {
    // ── FROST WYRM ── a colossal winged frost-dragon. Wings SPREAD = airborne (ranged-only); FOLDED = grounded (melee-only).
    const sz = bossDef.size, enr = g.bossEnraged
    const spread = clamp(g.wyrmWing, 0, 1)
    const flap = Math.sin(t * 3.2)
    const breatheCy = 0.5 + 0.5 * Math.sin(t * 1.45)        // lung cycle 0..1
    const breath = (breatheCy - 0.5) * sz * 0.04            // body heave (±)
    const idleBob = Math.sin(t * 1.45) * sz * 0.02          // gentle whole-body bob
    const headNod = Math.sin(t * 1.2) * sz * 0.03           // head dips & rises
    const headTurn = Math.sin(t * 0.6) * 0.07               // slow side-to-side scan
    const brScale = 1 + breatheCy * 0.02                    // subtle breathing swell
    const lift = spread * (24 + flap * 9) + idleBob * 0.6
    const cDark = hitW ? '#FFF' : (enr ? '#155878' : '#1c4459')
    const cMid  = hitW ? '#FFF' : (enr ? '#3f93c2' : '#3a78a0')
    const cLite = hitW ? '#FFF' : (enr ? '#bdeeff' : '#9fdcff')
    const cMem  = enr ? 'rgba(120,232,255,0.46)' : 'rgba(150,222,255,0.38)'
    const cMemEdge = enr ? '#bdf0ff' : '#dff3ff'
    const cEdge = enr ? '#9fe8ff' : '#cfeeff'
    const cGlow = enr ? '#00d6ff' : '#7fd4ff'
    const cHorn = hitW ? '#FFF' : '#eaf6fc'
    const cIce  = hitW ? '#FFF' : '#bfe9f7'
    // ── ground shadow (unrotated) — no ring ──
    ctx.save(); ctx.fillStyle = 'rgba(0,0,0,0.30)'; ctx.beginPath(); ctx.ellipse(0, sz * 0.55 + 8, sz * (0.95 - spread * 0.25), sz * (0.34 - spread * 0.13), 0, 0, Math.PI * 2); ctx.fill(); ctx.restore()
    // ── vast cold aura ──
    ctx.shadowColor = cGlow; ctx.shadowBlur = enr ? 50 : 30
    { const ar = sz * (2.0 + spread * 0.5), bg = ctx.createRadialGradient(0, -lift, sz * 0.4, 0, -lift, ar); bg.addColorStop(0, enr ? 'rgba(0,200,255,0.20)' : 'rgba(120,200,255,0.11)'); bg.addColorStop(1, 'rgba(30,50,90,0)'); ctx.fillStyle = bg; ctx.beginPath(); ctx.arc(0, -lift, ar, 0, Math.PI * 2); ctx.fill() }
    ctx.shadowBlur = 0
    // ── drifting frost mist / snow ──
    ctx.save(); ctx.globalCompositeOperation = 'lighter'
    for (let i = 0; i < 18; i++) { const ph = (t * 0.22 + i * 0.39) % 1, a = i * 2.39 + t * 0.3, rr = sz * (0.5 + ph * 1.5)
      ctx.fillStyle = `rgba(205,238,255,${(1 - ph) * 0.5})`; ctx.beginPath(); ctx.arc(Math.cos(a) * rr, -lift + Math.sin(a) * rr * 0.55 - ph * sz * 0.35, (1 - ph) * 2.4 + 0.5, 0, Math.PI * 2); ctx.fill() }
    ctx.restore()

    ctx.save(); ctx.translate(0, -lift); ctx.rotate(b.angle); ctx.scale(brScale, brScale)
    // ── WINGS — true bat/dragon wings: arm → wrist → finger digits with a scalloped membrane ──
    const drawWing = (side: number) => {
      ctx.save(); ctx.translate(sz * 0.2, side * sz * 0.1)   // attach high on the body, at the shoulder
      const Lp = (a: number, b: number) => a + (b - a) * spread
      const wob = flap * 0.07 * spread + Math.sin(t * 1.1 + side * 0.6) * 0.012   // beats when open, subtle flutter when folded
      const pt = (fx: number, fy: number, ox: number, oy: number, w = 0): number[] => [Lp(fx, ox) * sz, (Lp(fy, oy) + w * wob) * sz * side]
      const S = [0, 0]
      const W = pt(-0.4, 0.18, 0.04, 0.78, 0.3)    // wrist (where the digits fan out)
      const T1 = pt(-0.96, 0.2, 0.2, 2.45, 1.0)    // wingtip (long leading finger)
      const T2 = pt(-0.86, 0.26, -0.48, 2.1, 0.85)
      const T3 = pt(-0.72, 0.3, -1.06, 1.6, 0.6)
      const T4 = pt(-0.52, 0.32, -1.46, 1.02, 0.4) // rear digit
      const R = pt(-0.2, 0.26, -0.66, 0.42)        // trailing membrane root on the body
      const scallop = (a: number[], b: number[]) => { const mx = (a[0] + b[0]) / 2, my = (a[1] + b[1]) / 2; ctx.quadraticCurveTo(mx + (W[0] - mx) * 0.26, my + (W[1] - my) * 0.26, b[0], b[1]) }
      // membrane with a sagging, scalloped trailing edge
      ctx.fillStyle = cMem; ctx.shadowColor = cGlow; ctx.shadowBlur = enr ? 16 : 9
      ctx.beginPath(); ctx.moveTo(S[0], S[1]); ctx.lineTo(W[0], W[1]); ctx.lineTo(T1[0], T1[1])
      scallop(T1, T2); scallop(T2, T3); scallop(T3, T4); ctx.lineTo(R[0], R[1]); ctx.closePath(); ctx.fill(); ctx.shadowBlur = 0
      // membrane creases (wrist → each scallop valley)
      ctx.strokeStyle = 'rgba(190,233,247,0.16)'; ctx.lineWidth = 1
      for (const [a, b] of [[T1, T2], [T2, T3], [T3, T4]]) { const mx = (a[0] + b[0]) / 2, my = (a[1] + b[1]) / 2; ctx.beginPath(); ctx.moveTo(W[0], W[1]); ctx.lineTo(mx + (W[0] - mx) * 0.34, my + (W[1] - my) * 0.34); ctx.stroke() }
      // finger bones + arm bone
      ctx.strokeStyle = cMid; ctx.lineCap = 'round'
      ctx.lineWidth = sz * 0.045; ctx.beginPath(); ctx.moveTo(S[0], S[1]); ctx.lineTo(W[0], W[1]); ctx.stroke()
      ctx.lineWidth = sz * 0.03
      for (const Tn of [T1, T2, T3, T4]) { ctx.beginPath(); ctx.moveTo(W[0], W[1]); ctx.lineTo(Tn[0], Tn[1]); ctx.stroke() }
      ctx.lineCap = 'butt'
      // glowing leading edge
      ctx.strokeStyle = spread > 0.3 ? cMemEdge : cEdge; ctx.lineWidth = 2.5; ctx.shadowColor = cGlow; ctx.shadowBlur = enr ? 12 : 6
      ctx.beginPath(); ctx.moveTo(S[0], S[1]); ctx.lineTo(W[0], W[1]); ctx.lineTo(T1[0], T1[1]); ctx.stroke(); ctx.shadowBlur = 0
      // wrist claw + ice wingtip when open
      if (spread > 0.25) {
        ctx.globalAlpha = spread; ctx.fillStyle = cHorn
        const cw = sz * 0.09; ctx.beginPath(); ctx.moveTo(W[0], W[1]); ctx.lineTo(W[0] + cw, W[1] + side * cw * 0.15); ctx.lineTo(W[0] + cw * 0.35, W[1] - side * cw * 0.35); ctx.closePath(); ctx.fill()
        ctx.fillStyle = cIce; ctx.shadowColor = cGlow; ctx.shadowBlur = 10
        ctx.beginPath(); ctx.moveTo(T1[0] + sz * 0.05, T1[1]); ctx.lineTo(T1[0], T1[1] - side * sz * 0.07); ctx.lineTo(T1[0] - sz * 0.05, T1[1]); ctx.lineTo(T1[0], T1[1] + side * sz * 0.07); ctx.closePath(); ctx.fill()
        ctx.shadowBlur = 0; ctx.globalAlpha = 1
      }
      ctx.restore()
    }
    drawWing(-1); drawWing(1)
    // ── TAIL — thick serpentine length down to a spinning frozen morningstar ──
    {
      const tailAt = (u: number) => ({ x: -sz * (0.4 + u * 1.52), y: Math.sin(t * 1.8 - u * 1.7) * sz * 0.42 * u })
      const wOf = (u: number) => sz * (0.135 * (1 - u) + 0.028)   // base matches the body's rear taper, so it flows in seamlessly
      const SEG = 16
      // dark outline pass
      ctx.fillStyle = cDark
      for (let i = 0; i <= SEG; i++) { const u = i / SEG, p = tailAt(u); ctx.beginPath(); ctx.arc(p.x, p.y, wOf(u) + 2.5, 0, Math.PI * 2); ctx.fill() }
      // body pass (lighter near the base, darker toward the tip)
      for (let i = 0; i <= SEG; i++) { const u = i / SEG, p = tailAt(u); ctx.fillStyle = u < 0.45 ? cMid : cDark; ctx.beginPath(); ctx.arc(p.x, p.y, wOf(u), 0, Math.PI * 2); ctx.fill() }
      // glowing dorsal crack down the spine
      ctx.strokeStyle = cEdge; ctx.lineWidth = 2; ctx.globalAlpha = 0.45; ctx.shadowColor = cGlow; ctx.shadowBlur = 6
      ctx.beginPath(); for (let i = 0; i <= SEG; i++) { const p = tailAt(i / SEG); if (i === 0) ctx.moveTo(p.x, p.y); else ctx.lineTo(p.x, p.y) } ctx.stroke()
      ctx.globalAlpha = 1; ctx.shadowBlur = 0
      // a ridge of ice spikes riding the tail
      ctx.fillStyle = cIce; ctx.shadowColor = cGlow; ctx.shadowBlur = 6
      for (let i = 3; i <= 14; i += 2) { const u = i / SEG, p = tailAt(u), p2 = tailAt(u + 0.05), ang = Math.atan2(p2.y - p.y, p2.x - p.x), w = wOf(u)
        const px = Math.cos(ang - Math.PI / 2), py = Math.sin(ang - Math.PI / 2)
        ctx.beginPath(); ctx.moveTo(p.x - px * w * 0.5, p.y - py * w * 0.5); ctx.lineTo(p.x + px * (w + sz * 0.15), p.y + py * (w + sz * 0.15)); ctx.lineTo(p.x + Math.cos(ang) * w * 1.4, p.y + Math.sin(ang) * w * 1.4); ctx.closePath(); ctx.fill() }
      ctx.shadowBlur = 0
      // ── frozen morningstar at the tip ──
      const tip = tailAt(1), spin = t * 0.7
      ctx.save(); ctx.translate(tip.x, tip.y); ctx.shadowColor = cGlow; ctx.shadowBlur = enr ? 24 : 15
      ctx.fillStyle = cIce
      for (let i = 0; i < 8; i++) { const a = spin + i / 8 * Math.PI * 2, len = sz * (0.36 + (i % 2) * 0.12), wd = sz * 0.06
        const bx1 = Math.cos(a + Math.PI / 2) * wd, by1 = Math.sin(a + Math.PI / 2) * wd, bx2 = Math.cos(a - Math.PI / 2) * wd, by2 = Math.sin(a - Math.PI / 2) * wd
        ctx.beginPath(); ctx.moveTo(Math.cos(a) * len, Math.sin(a) * len); ctx.lineTo(bx1, by1); ctx.lineTo(bx2, by2); ctx.closePath(); ctx.fill() }
      const cg = ctx.createRadialGradient(0, 0, 0, 0, 0, sz * 0.15); cg.addColorStop(0, '#FFFFFF'); cg.addColorStop(0.5, cMemEdge); cg.addColorStop(1, cMid)
      ctx.fillStyle = cg; ctx.beginPath(); ctx.arc(0, 0, sz * 0.14, 0, Math.PI * 2); ctx.fill()
      ctx.globalAlpha = 0.5 + 0.4 * Math.sin(t * 5); ctx.fillStyle = '#FFFFFF'; ctx.beginPath(); ctx.arc(0, 0, sz * 0.055, 0, Math.PI * 2); ctx.fill(); ctx.globalAlpha = 1
      ctx.shadowBlur = 0; ctx.restore()
    }
    // ── LIMBS — four legs in an animated diagonal-trot gait (stride + foot pick-up + knee bend); recede when airborne ──
    const baseAlpha = 1 - spread * 0.45
    ctx.globalAlpha = baseAlpha
    const drawLimb = (lx: number, dir: number) => {
      const isFront = dir > 0
      for (const side of [-1, 1]) {
        // diagonal gait — front-left strides with back-right, front-right with back-left
        const diag = (isFront === (side < 0)) ? 0 : Math.PI
        const gait = t * 2.4 + diag
        const stride = Math.sin(gait)               // −1 push back … +1 reach forward
        const lift = Math.max(0, Math.cos(gait))    // 0 planted … 1 foot lifted
        const hipX = lx, hipY = side * sz * 0.27
        // foot traces a stepping path: strides fore/aft and pulls inward as it lifts
        const footX = lx + dir * (sz * 0.3 + stride * sz * 0.13)
        const footY = side * (sz * 0.5 - lift * sz * 0.11)
        // knee/elbow: midway, kicked outward, rises a touch on lift
        const elbowX = hipX + (footX - hipX) * 0.5 + dir * sz * 0.05
        const elbowY = side * (sz * 0.4) - side * lift * sz * 0.05
        ctx.lineCap = 'round'
        // dark outline — beefy upper arm, slimmer forearm
        ctx.strokeStyle = cDark; ctx.lineWidth = sz * 0.2
        ctx.beginPath(); ctx.moveTo(hipX, hipY); ctx.lineTo(elbowX, elbowY); ctx.stroke()
        ctx.lineWidth = sz * 0.14; ctx.beginPath(); ctx.moveTo(elbowX, elbowY); ctx.lineTo(footX, footY); ctx.stroke()
        // muscle colour
        ctx.strokeStyle = cMid; ctx.lineWidth = sz * 0.145
        ctx.beginPath(); ctx.moveTo(hipX, hipY); ctx.lineTo(elbowX, elbowY); ctx.stroke()
        ctx.lineWidth = sz * 0.09; ctx.beginPath(); ctx.moveTo(elbowX, elbowY); ctx.lineTo(footX, footY); ctx.stroke()
        // sheen running down the upper arm
        ctx.strokeStyle = cLite; ctx.globalAlpha = baseAlpha * 0.4; ctx.lineWidth = sz * 0.045
        ctx.beginPath(); ctx.moveTo(hipX, hipY); ctx.lineTo(elbowX, elbowY); ctx.stroke(); ctx.globalAlpha = baseAlpha
        // shoulder joint knob
        ctx.fillStyle = cMid; ctx.beginPath(); ctx.arc(hipX, hipY, sz * 0.12, 0, Math.PI * 2); ctx.fill()
        // dark foot pad
        ctx.fillStyle = cDark; ctx.beginPath(); ctx.ellipse(footX, footY, sz * 0.085, sz * 0.07, 0, 0, Math.PI * 2); ctx.fill()
        ctx.lineCap = 'butt'
        // three curved ice talons fanning outward & forward
        ctx.shadowColor = cGlow; ctx.shadowBlur = 6
        const baseAng = Math.atan2(side, dir)
        for (const c of [-1, 0, 1]) {
          const ang = baseAng + c * 0.42 * side
          const tx = footX + Math.cos(ang) * sz * 0.17, ty = footY + Math.sin(ang) * sz * 0.17
          const nx = Math.cos(ang + Math.PI / 2), ny = Math.sin(ang + Math.PI / 2)
          const tg = ctx.createLinearGradient(footX, footY, tx, ty); tg.addColorStop(0, cMid); tg.addColorStop(1, cHorn)
          ctx.fillStyle = hitW ? '#FFF' : tg
          ctx.beginPath(); ctx.moveTo(footX + nx * sz * 0.028, footY + ny * sz * 0.028); ctx.lineTo(tx, ty); ctx.lineTo(footX - nx * sz * 0.028, footY - ny * sz * 0.028); ctx.closePath(); ctx.fill()
        }
        ctx.shadowBlur = 0
      }
    }
    drawLimb(-sz * 0.3, -1)   // hind legs (drawn first, behind)
    drawLimb(sz * 0.34, 1)    // forelimbs
    ctx.globalAlpha = 1
    // ── BODY — slender segmented ice-spine: a tapered chain of glowing crystalline vertebrae ──
    const bx0 = sz * 0.32, bx1 = -sz * 0.56
    const segAt = (u: number) => bx0 + (bx1 - bx0) * u
    const segH = (u: number) => sz * (0.3 - u * 0.18)          // across half-width, tapering to the tail
    const segL = (u: number) => sz * (0.14 - u * 0.055)        // along half-length of each plate
    const NB = 7
    // 1) dark connective spindle so the plates read as one continuous creature
    ctx.fillStyle = cDark
    ctx.beginPath()
    for (let i = 0; i <= 24; i++) { const u = i / 24, x = segAt(u), y = breath - (segH(u) + 2.5); if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y) }
    for (let i = 24; i >= 0; i--) { const u = i / 24, x = segAt(u), y = breath + (segH(u) + 2.5); ctx.lineTo(x, y) }
    ctx.closePath(); ctx.fill()
    // 2) glowing diamond vertebra plates, brightest at the chest
    for (let i = 0; i < NB; i++) {
      const u = (i + 0.5) / NB, cx = segAt(u), h = segH(u), l = segL(u)
      ctx.shadowColor = cGlow; ctx.shadowBlur = enr ? 22 : 14
      const pg = ctx.createRadialGradient(cx, breath - h * 0.25, 0, cx, breath, h * 1.15)
      pg.addColorStop(0, hitW ? '#FFF' : cLite); pg.addColorStop(0.55, cMid); pg.addColorStop(1, cDark)
      ctx.fillStyle = hitW ? '#FFF' : pg
      ctx.beginPath()
      ctx.moveTo(cx + l, breath)
      ctx.quadraticCurveTo(cx + l * 0.35, breath - h * 0.78, cx, breath - h)
      ctx.quadraticCurveTo(cx - l * 0.35, breath - h * 0.78, cx - l, breath)
      ctx.quadraticCurveTo(cx - l * 0.35, breath + h * 0.78, cx, breath + h)
      ctx.quadraticCurveTo(cx + l * 0.35, breath + h * 0.78, cx + l, breath)
      ctx.closePath(); ctx.fill()
      ctx.shadowBlur = 0
      // bright frozen core — the chest plate pulses like a heart
      const pulse = i === 0 ? 0.65 + 0.35 * Math.sin(t * 2.4) : 0.5
      ctx.save(); ctx.globalCompositeOperation = 'lighter'; ctx.globalAlpha = pulse
      const cg2 = ctx.createRadialGradient(cx, breath, 0, cx, breath, l)
      cg2.addColorStop(0, '#eafaff'); cg2.addColorStop(0.5, enr ? '#8fe6ff' : '#bfeaff'); cg2.addColorStop(1, 'rgba(120,210,255,0)')
      ctx.fillStyle = cg2; ctx.beginPath(); ctx.ellipse(cx, breath, l * 0.85, h * 0.5, 0, 0, Math.PI * 2); ctx.fill(); ctx.restore()
      // crisp edge highlight on the leading half of each plate
      ctx.strokeStyle = enr ? 'rgba(189,243,255,0.55)' : 'rgba(207,238,255,0.45)'; ctx.lineWidth = 1.4
      ctx.beginPath(); ctx.moveTo(cx, breath - h); ctx.quadraticCurveTo(cx + l * 0.35, breath - h * 0.78, cx + l, breath)
      ctx.quadraticCurveTo(cx + l * 0.35, breath + h * 0.78, cx, breath + h); ctx.stroke()
    }
    // 3) prominent dorsal ice fins cresting the spine
    ctx.fillStyle = cIce; ctx.shadowColor = cGlow; ctx.shadowBlur = 9
    for (let i = 0; i < NB; i++) { const u = (i + 0.5) / NB, cx = segAt(u), h = segH(u), finH = sz * (0.22 - u * 0.1)
      const fg = ctx.createLinearGradient(cx, breath - h * 0.55, cx, breath - h - finH); fg.addColorStop(0, cMid); fg.addColorStop(1, cIce)
      ctx.fillStyle = hitW ? '#FFF' : fg
      ctx.beginPath(); ctx.moveTo(cx - sz * 0.055, breath - h * 0.5); ctx.lineTo(cx - sz * 0.012, breath - h - finH); ctx.lineTo(cx + sz * 0.055, breath - h * 0.5); ctx.closePath(); ctx.fill() }
    ctx.shadowBlur = 0
    // ── NECK — long arched column that flares from the chest and tapers to a slim head ──
    const headFwd = sz * 0.13   // push the head out so the neck reads long & serpentine
    {
      const nSEG = 16
      const sway = Math.sin(t * 1.3) * sz * 0.012
      const neckEndX = sz * 0.8 + headFwd
      const neckAt = (u: number) => ({ x: sz * 0.06 + u * (neckEndX - sz * 0.06), y: breath * 0.4 * (1 - u) + sway * u })
      const neckW = (u: number) => sz * (0.075 + 0.225 * Math.pow(1 - u, 1.5))   // slim head, flaring wide into the chest to blend
      const band = (pad: number) => { ctx.beginPath()
        for (let i = 0; i <= nSEG; i++) { const u = i / nSEG, p = neckAt(u), w = neckW(u) + pad; if (i === 0) ctx.moveTo(p.x, p.y - w); else ctx.lineTo(p.x, p.y - w) }
        for (let i = nSEG; i >= 0; i--) { const u = i / nSEG, p = neckAt(u), w = neckW(u) + pad; ctx.lineTo(p.x, p.y + w) }
        ctx.closePath() }
      // dark outline
      ctx.fillStyle = cDark; band(2.5); ctx.fill()
      // muscle gradient
      const ng = ctx.createLinearGradient(0, -sz * 0.32, 0, sz * 0.18); ng.addColorStop(0, cLite); ng.addColorStop(0.5, cMid); ng.addColorStop(1, cDark)
      ctx.fillStyle = ng; band(0); ctx.fill()
      // lighter throat underside
      ctx.save(); band(0); ctx.clip(); ctx.globalAlpha = 0.4; ctx.fillStyle = cLite
      ctx.beginPath(); for (let i = 0; i <= nSEG; i++) { const u = i / nSEG, p = neckAt(u), w = neckW(u); if (i === 0) ctx.moveTo(p.x, p.y + w * 0.2); else ctx.lineTo(p.x, p.y + w * 0.2) }
      for (let i = nSEG; i >= 0; i--) { const u = i / nSEG, p = neckAt(u), w = neckW(u); ctx.lineTo(p.x, p.y + w) } ctx.closePath(); ctx.fill(); ctx.restore()
      // a few plated scale divisions bowing toward the head (sparse, for a smooth neck)
      ctx.strokeStyle = 'rgba(18,40,55,0.4)'; ctx.lineWidth = 1.2
      for (let i = 2; i < nSEG; i += 3) { const u = i / nSEG, p = neckAt(u), w = neckW(u) * 0.88
        ctx.beginPath(); ctx.moveTo(p.x, p.y - w); ctx.quadraticCurveTo(p.x + w * 0.5, p.y, p.x, p.y + w); ctx.stroke() }
      // glowing dorsal spine line
      ctx.strokeStyle = cEdge; ctx.lineWidth = 1.8; ctx.globalAlpha = 0.4; ctx.shadowColor = cGlow; ctx.shadowBlur = 6
      ctx.beginPath(); for (let i = 0; i <= nSEG; i++) { const u = i / nSEG, p = neckAt(u), w = neckW(u); const x = p.x, y = p.y - w * 0.4; if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y) } ctx.stroke()
      ctx.globalAlpha = 1; ctx.shadowBlur = 0
      // delicate dorsal spikes along the crest of the neck
      ctx.fillStyle = cIce; ctx.shadowColor = cGlow; ctx.shadowBlur = 6
      for (let i = 2; i <= nSEG - 1; i += 2) { const u = i / nSEG, p = neckAt(u), w = neckW(u), h = sz * (0.1 - u * 0.04)
        ctx.beginPath(); ctx.moveTo(p.x - sz * 0.03, p.y - w * 0.85); ctx.lineTo(p.x - sz * 0.01, p.y - w - h); ctx.lineTo(p.x + sz * 0.03, p.y - w * 0.85); ctx.closePath(); ctx.fill() }
      ctx.shadowBlur = 0
    }

    // ── blend the neck root into the chest: re-lay the two front vertebra plates on top of it ──
    for (let i = 0; i < 2; i++) {
      const u = (i + 0.5) / NB, cx = segAt(u), h = segH(u), l = segL(u)
      ctx.shadowColor = cGlow; ctx.shadowBlur = enr ? 22 : 14
      const pg = ctx.createRadialGradient(cx, breath - h * 0.25, 0, cx, breath, h * 1.15)
      pg.addColorStop(0, hitW ? '#FFF' : cLite); pg.addColorStop(0.55, cMid); pg.addColorStop(1, cDark)
      ctx.fillStyle = hitW ? '#FFF' : pg
      ctx.beginPath()
      ctx.moveTo(cx + l, breath)
      ctx.quadraticCurveTo(cx + l * 0.35, breath - h * 0.78, cx, breath - h)
      ctx.quadraticCurveTo(cx - l * 0.35, breath - h * 0.78, cx - l, breath)
      ctx.quadraticCurveTo(cx - l * 0.35, breath + h * 0.78, cx, breath + h)
      ctx.quadraticCurveTo(cx + l * 0.35, breath + h * 0.78, cx + l, breath)
      ctx.closePath(); ctx.fill(); ctx.shadowBlur = 0
      const pulse = i === 0 ? 0.65 + 0.35 * Math.sin(t * 2.4) : 0.5
      ctx.save(); ctx.globalCompositeOperation = 'lighter'; ctx.globalAlpha = pulse
      const cg2 = ctx.createRadialGradient(cx, breath, 0, cx, breath, l)
      cg2.addColorStop(0, '#eafaff'); cg2.addColorStop(0.5, enr ? '#8fe6ff' : '#bfeaff'); cg2.addColorStop(1, 'rgba(120,210,255,0)')
      ctx.fillStyle = cg2; ctx.beginPath(); ctx.ellipse(cx, breath, l * 0.85, h * 0.5, 0, 0, Math.PI * 2); ctx.fill(); ctx.restore()
    }
    // ── MASSIVE HEAD (fierce top-down skull) — nods & scans for life ──
    ctx.save(); ctx.translate(sz * 0.82 + headFwd, headNod); ctx.rotate(headTurn); ctx.translate(-sz * 0.82, 0)
    // 1) frozen CROWN — a fan of ice horns swept back over the skull (drawn first, behind it)
    // two great curved horns sweeping back, plus a small central frill
    for (const side of [-1, 1]) {
      const bx = sz * 0.84, by = side * sz * 0.12
      const hg = ctx.createLinearGradient(bx, by, sz * 0.26, side * sz * 0.42); hg.addColorStop(0, cMid); hg.addColorStop(0.55, cHorn); hg.addColorStop(1, cIce)
      ctx.fillStyle = hitW ? '#FFF' : hg; ctx.shadowColor = cGlow; ctx.shadowBlur = enr ? 12 : 8
      ctx.beginPath()
      ctx.moveTo(bx, by - side * sz * 0.055)
      ctx.quadraticCurveTo(sz * 0.55, side * sz * 0.3, sz * 0.26, side * sz * 0.42)   // outer edge to the swept tip
      ctx.quadraticCurveTo(sz * 0.5, side * sz * 0.32, sz * 0.62, side * sz * 0.2)     // tip back down the inner edge
      ctx.quadraticCurveTo(sz * 0.72, side * sz * 0.12, bx, by + side * sz * 0.055)
      ctx.closePath(); ctx.fill(); ctx.shadowBlur = 0
      // ridge notches along the horn
      ctx.strokeStyle = 'rgba(30,70,95,0.5)'; ctx.lineWidth = 1.5
      for (const u of [0.42, 0.68]) { const rx = bx + (sz * 0.3 - bx) * u, ry = by + (side * sz * 0.4 - by) * u; ctx.beginPath(); ctx.moveTo(rx, ry - side * sz * 0.035); ctx.lineTo(rx + sz * 0.035, ry + side * sz * 0.02); ctx.stroke() }
    }
    // small central frill spikes between the horns
    ctx.fillStyle = cIce; ctx.shadowColor = cGlow; ctx.shadowBlur = 6
    for (let i = -1; i <= 1; i++) { const bx = sz * 0.84, by = i * sz * 0.055; ctx.beginPath(); ctx.moveTo(bx, by - sz * 0.028); ctx.lineTo(bx - sz * (0.2 - Math.abs(i) * 0.06), by + i * sz * 0.05); ctx.lineTo(bx, by + sz * 0.028); ctx.closePath(); ctx.fill() }
    ctx.shadowBlur = 0
    // 2) skull — arrowhead wedge, wide cheeks tapering to a pointed snout
    const headG = ctx.createRadialGradient(sz * 1.0, -sz * 0.06, 0, sz * 0.98, 0, sz * 0.46); headG.addColorStop(0, cLite); headG.addColorStop(0.7, cMid); headG.addColorStop(1, cDark)
    ctx.fillStyle = headG
    ctx.beginPath(); ctx.moveTo(sz * 1.46, 0)
    ctx.quadraticCurveTo(sz * 1.2, -sz * 0.1, sz * 1.0, -sz * 0.17)
    ctx.quadraticCurveTo(sz * 0.82, -sz * 0.2, sz * 0.78, -sz * 0.05)
    ctx.lineTo(sz * 0.78, sz * 0.05)
    ctx.quadraticCurveTo(sz * 0.82, sz * 0.2, sz * 1.0, sz * 0.17)
    ctx.quadraticCurveTo(sz * 1.2, sz * 0.1, sz * 1.46, 0)
    ctx.closePath(); ctx.fill()
    // cheek ice spikes (jaw frill)
    ctx.fillStyle = cIce; ctx.shadowColor = cGlow; ctx.shadowBlur = 6
    for (const side of [-1, 1]) for (let i = 0; i < 2; i++) { const bx = sz * (1.02 + i * 0.1), by = side * sz * (0.15 - i * 0.04); ctx.beginPath(); ctx.moveTo(bx, by); ctx.lineTo(bx - sz * 0.05, by + side * sz * 0.08); ctx.lineTo(bx + sz * 0.03, by + side * sz * 0.02); ctx.closePath(); ctx.fill() }
    ctx.shadowBlur = 0
    // 3) fierce brow ridges over the eyes
    ctx.fillStyle = cDark
    for (const side of [-1, 1]) { ctx.beginPath(); ctx.moveTo(sz * 0.86, side * sz * 0.03); ctx.lineTo(sz * 1.02, side * sz * 0.05); ctx.lineTo(sz * 1.05, side * sz * 0.19); ctx.lineTo(sz * 0.9, side * sz * 0.16); ctx.closePath(); ctx.fill() }
    // 4) glowing frost rune on the brow
    { const rp = 0.5 + 0.5 * Math.sin(t * 3); ctx.save(); ctx.globalAlpha = 0.4 + 0.4 * rp; ctx.strokeStyle = cEdge; ctx.lineWidth = 1.5; ctx.shadowColor = cGlow; ctx.shadowBlur = 8
      ctx.translate(sz * 0.9, 0); ctx.beginPath(); ctx.moveTo(0, -sz * 0.055); ctx.lineTo(sz * 0.035, 0); ctx.lineTo(0, sz * 0.055); ctx.lineTo(-sz * 0.035, 0); ctx.closePath(); ctx.stroke(); ctx.restore() }
    // 5) ANGRY triangular eyes — solid glowing wedges, no eyeball (sharp point toward the snout, furrowed back)
    const ep = 0.6 + 0.4 * Math.sin(t * 4)
    for (const side of [-1, 1]) {
      const p1x = sz * 1.12, p1y = side * sz * 0.06    // sharp front point (toward snout + centre)
      const p2x = sz * 0.9, p2y = side * sz * 0.205    // wide outer-back corner
      const p3x = sz * 0.96, p3y = side * sz * 0.05    // inner-back corner (forms the furrow)
      // solid, bright, menacing — pops off the head
      ctx.fillStyle = hitW ? '#FFF' : (enr ? '#cdf5ff' : '#a6ecff')
      ctx.shadowColor = cGlow; ctx.shadowBlur = 20 * ep
      ctx.beginPath(); ctx.moveTo(p1x, p1y); ctx.lineTo(p2x, p2y); ctx.lineTo(p3x, p3y); ctx.closePath(); ctx.fill()
      // hot inner core so the eye reads as a glare
      ctx.shadowBlur = 0; ctx.globalAlpha = 0.55 + 0.3 * ep; ctx.fillStyle = '#ffffff'
      ctx.beginPath(); ctx.moveTo((p1x * 2 + p2x) / 3, (p1y * 2 + p2y) / 3); ctx.lineTo((p1x + p2x) / 2, (p1y + p2y) / 2); ctx.lineTo((p1x + p3x) / 2, (p1y + p3y) / 2); ctx.closePath(); ctx.fill(); ctx.globalAlpha = 1
    }
    // 6) nostrils
    ctx.fillStyle = cDark
    for (const side of [-1, 1]) { ctx.beginPath(); ctx.ellipse(sz * 1.3, side * sz * 0.05, sz * 0.022, sz * 0.013, 0.3 * side, 0, Math.PI * 2); ctx.fill() }
    ctx.restore()   // end head nod/scan
    ctx.restore()   // end rotate + lift
    // ── orbiting ice shards (enraged) ──
    if (enr) { ctx.save(); ctx.shadowColor = cGlow; ctx.shadowBlur = 12
      for (let i = 0; i < 6; i++) { const a = t * 1.6 + i * (Math.PI / 3), rr = sz * (1.35 + 0.1 * Math.sin(t * 3 + i)), x = Math.cos(a) * rr, y = -lift + Math.sin(a) * rr * 0.6
        ctx.fillStyle = cIce; ctx.beginPath(); ctx.moveTo(x, y - 7); ctx.lineTo(x + 4.5, y); ctx.lineTo(x, y + 7); ctx.lineTo(x - 4.5, y); ctx.closePath(); ctx.fill() }
      ctx.restore() }
    ctx.shadowBlur = 0
  }
  ctx.restore()
}

function getWeaponId(wpn: WeaponDef, gear: GearId[]): string {
  if (gear.includes('king_mace')) return 'mace'
  if (gear.includes('ninja_katana')) return 'katana'
  if (gear.includes('warden_staff')) return 'warden_staff'
  if (gear.includes('dragon_tooth')) return 'dragon_tooth'
  if (gear.includes('spider_fang')) return 'dagger'
  if (gear.includes('fire_staff')) return 'fire_staff'
  if (gear.includes('drake_sword')) return 'greatsword'
  if (gear.includes('thunder_blade')) return 'thunder_sword'
  if (gear.includes('storm_bow')) return 'storm_bow'
  if (gear.includes('venom_bow')) return 'venom_bow'
  return wpn.id
}

function renderPlayer(ctx: CanvasRenderingContext2D, g: GS, wpn: WeaponDef, gear: GearId[], t: number) {
  if (wpn.id === 'hollow') { renderHollowPlayer(ctx, g, t); return }
  const p = g.player
  const facing = g.bullChargeDash.active ? Math.atan2(g.bullChargeDash.vel.y, g.bullChargeDash.vel.x) : p.facing
  const wid = getWeaponId(wpn, gear)
  const th = weaponTheme(wid)

  // ── status-effect auras — make every debuff (DOT hazard / slow) visible on the hunter ──
  {
    // damaging hazard the hunter is standing in
    let dz: HazardZone['type'] | null = null
    for (const z of g.zones) { if (z.dps > 0 && dist(p.pos, z.pos) < z.radius + 14) { dz = z.type; break } }
    if (dz) {
      const rgb = dz === 'poison' ? '59,224,122' : dz === 'fire' ? '255,106,26' : dz === 'lightning' ? '127,233,255' : dz === 'ice' ? '191,233,247' : dz === 'quake' ? '255,179,71' : '176,107,224'
      ctx.save(); ctx.translate(p.pos.x, p.pos.y); ctx.globalCompositeOperation = 'lighter'
      const pul = 0.5 + 0.5 * Math.sin(t * 9)
      const ag = ctx.createRadialGradient(0, 0, 4, 0, 0, 30); ag.addColorStop(0, `rgba(${rgb},${0.4 + pul * 0.28})`); ag.addColorStop(0.6, `rgba(${rgb},${0.16 + pul * 0.12})`); ag.addColorStop(1, `rgba(${rgb},0)`)
      ctx.fillStyle = ag; ctx.beginPath(); ctx.arc(0, 0, 30, 0, Math.PI * 2); ctx.fill()
      // rising motes / bubbles (smooth, driven by t)
      ctx.shadowColor = `rgb(${rgb})`; ctx.shadowBlur = 8; ctx.fillStyle = `rgb(${rgb})`
      for (let i = 0; i < 8; i++) { const ph = (t * 1.3 + i * 0.27) % 1, a2 = i * 2.39 + t * 1.7
        ctx.globalAlpha = (1 - ph) * 0.85; ctx.beginPath(); ctx.arc(Math.cos(a2) * 14 * (0.4 + ph), 11 - ph * 32, (1 - ph) * 3 + 0.7, 0, Math.PI * 2); ctx.fill() }
      ctx.restore()
    }
    if (p.slowTimer > 0) {
      ctx.save(); ctx.translate(p.pos.x, p.pos.y)
      const a = Math.min(1, p.slowTimer * 1.6), pul = 0.5 + 0.5 * Math.sin(t * 5)
      // frost envelope glow
      ctx.save(); ctx.globalCompositeOperation = 'lighter'; ctx.globalAlpha = a * 0.5
      const fg = ctx.createRadialGradient(0, 0, 3, 0, 0, 26); fg.addColorStop(0, `rgba(159,232,255,${0.3 + pul * 0.18})`); fg.addColorStop(1, 'rgba(127,212,255,0)')
      ctx.fillStyle = fg; ctx.beginPath(); ctx.arc(0, 0, 26, 0, Math.PI * 2); ctx.fill(); ctx.restore()
      // chill ring underfoot
      ctx.globalAlpha = a * (0.55 + 0.35 * pul); ctx.strokeStyle = '#bfeaff'; ctx.lineWidth = 2.4; ctx.shadowColor = '#7fd4ff'; ctx.shadowBlur = 12
      ctx.beginPath(); ctx.ellipse(0, 7, 18 + pul * 2, 9 + pul, 0, 0, Math.PI * 2); ctx.stroke()
      // ice crystals orbiting the hunter
      ctx.globalAlpha = a; ctx.fillStyle = '#eafaff'; ctx.shadowBlur = 8
      for (let i = 0; i < 5; i++) { const aa = t * 1.4 + i * (Math.PI * 2 / 5), x = Math.cos(aa) * 20, y = Math.sin(aa) * 13
        ctx.beginPath(); ctx.moveTo(x, y - 3.4); ctx.lineTo(x + 2.6, y); ctx.lineTo(x, y + 3.4); ctx.lineTo(x - 2.6, y); ctx.closePath(); ctx.fill() }
      ctx.restore()
    }
  }

  // ── mage casting circle (a glowing rune ring under the caster) ──
  if (g.mageCircle > 0) {
    const fire = gear.includes('fire_staff')
    const a = Math.min(1, g.mageCircle * 2.2)
    const col = fire ? '255,120,30' : '170,110,230'
    ctx.save(); ctx.translate(p.pos.x, p.pos.y); ctx.globalAlpha = a
    ctx.rotate(t * 1.2)
    ctx.strokeStyle = `rgba(${col},0.9)`; ctx.lineWidth = 2; ctx.shadowColor = `rgba(${col},1)`; ctx.shadowBlur = 14
    ctx.beginPath(); ctx.ellipse(0, 0, 30, 14, 0, 0, Math.PI * 2); ctx.stroke()
    ctx.lineWidth = 1; ctx.beginPath(); ctx.ellipse(0, 0, 22, 10, 0, 0, Math.PI * 2); ctx.stroke()
    // rune ticks around the ring
    for (let i = 0; i < 8; i++) { const ra = i / 8 * Math.PI * 2; ctx.beginPath(); ctx.moveTo(Math.cos(ra) * 24, Math.sin(ra) * 11); ctx.lineTo(Math.cos(ra) * 30, Math.sin(ra) * 14); ctx.stroke() }
    ctx.rotate(-t * 2.4)
    ctx.beginPath(); ctx.moveTo(-26, 0); ctx.lineTo(26, 0); ctx.moveTo(0, -12); ctx.lineTo(0, 12); ctx.stroke()
    ctx.restore()
  }

  p.shadowDashTrail.forEach(tr => {
    ctx.save(); ctx.globalAlpha = tr.a * 0.55
    ctx.fillStyle = th.main; ctx.shadowColor = th.main; ctx.shadowBlur = 10
    ctx.beginPath(); ctx.arc(tr.pos.x, tr.pos.y, 13, 0, Math.PI*2); ctx.fill()
    ctx.restore()
  })

  if (p.dodgeTrail.length > 1) {
    p.dodgeTrail.forEach((tp, i) => {
      ctx.save(); ctx.globalAlpha = (i / p.dodgeTrail.length)*0.3
      ctx.fillStyle = th.main; ctx.beginPath(); ctx.arc(tp.x,tp.y,13,0,Math.PI*2); ctx.fill(); ctx.restore()
    })
  }

  if (g.attackFlash && g.attackFlash.timer > 0) {
    const af = g.attackFlash, prog = 1 - af.timer/af.maxTimer, alpha = 1-prog
    ctx.save(); ctx.translate(p.pos.x, p.pos.y); ctx.rotate(af.angle); ctx.globalAlpha = alpha*0.9
    if (af.type === 'power_shot') {
      ctx.shadowColor = af.color; ctx.shadowBlur = 24
      ctx.strokeStyle = af.color; ctx.lineWidth = 5+alpha*4
      ctx.beginPath(); ctx.moveTo(18,0); ctx.lineTo(18+(60+prog*50),0); ctx.stroke()
      ctx.strokeStyle = 'rgba(255,255,255,0.5)'; ctx.lineWidth = 12
      ctx.beginPath(); ctx.moveTo(18,0); ctx.lineTo(18+(35+prog*30),0); ctx.stroke()
    } else if (af.type==='shadow') {
      const r2 = 52+prog*22, arc = 1.3
      ctx.strokeStyle = af.color; ctx.lineWidth = 3+(1-prog)*3; ctx.shadowColor = af.color; ctx.shadowBlur = 14
      ctx.beginPath(); ctx.arc(0,0,r2,-arc/2,arc/2); ctx.stroke()
    } else if (af.type === 'slam') {
      const rr = 24+prog*70; ctx.strokeStyle=af.color; ctx.lineWidth=5-prog*3; ctx.shadowColor=af.color; ctx.shadowBlur=16
      ctx.beginPath(); ctx.arc(28,0,rr*0.5,0,Math.PI*2); ctx.stroke()
      ctx.globalAlpha=alpha*0.35; ctx.lineWidth=2; ctx.beginPath(); ctx.arc(28,0,rr,0,Math.PI*2); ctx.stroke()
    } else if (af.type === 'shot' && wid !== 'storm_bow' && wid !== 'venom_bow' && wid !== 'bow') {
      const len = 32+prog*45; ctx.strokeStyle=af.color; ctx.lineWidth=3; ctx.shadowColor=af.color; ctx.shadowBlur=10
      ctx.beginPath(); ctx.moveTo(18,0); ctx.lineTo(18+len,0); ctx.stroke()
    }
    ctx.restore()
  }

  ctx.save(); ctx.translate(p.pos.x, p.pos.y)
  if (g.playerScale !== 1) ctx.scale(g.playerScale, g.playerScale)   // a smaller hunter vs a colossal boss
  if (gear.includes('hollow_crown')) {   // the Hollow Crown: a ghost — see-through, drifting, crowned in cold light
    ctx.globalAlpha = 0.5 + 0.12 * Math.sin(t * 3)
    ctx.save(); ctx.shadowColor = '#bfefff'; ctx.shadowBlur = 16; ctx.fillStyle = '#ffe9a0'
    const cy = -24 + Math.sin(t * 2.4) * 2
    ctx.beginPath(); ctx.moveTo(-8, cy + 6); ctx.lineTo(-9, cy - 3); ctx.lineTo(-4, cy + 1); ctx.lineTo(0, cy - 6); ctx.lineTo(4, cy + 1); ctx.lineTo(9, cy - 3); ctx.lineTo(8, cy + 6); ctx.closePath(); ctx.fill(); ctx.restore()
  }
  // the character's whole look is driven by armour (4 looks: basic + 3)
  const armourId = gear.includes('hollow_crown') ? 'crown' : gear.includes('warden_robes') ? 'robes' : gear.includes('quarry_stalker') ? 'quarry' : ''
  const armour = armourId==='robes'?'web':armourId==='quarry'?'feather':armourId==='crown'?'basic':gear.includes('ember_armor')?'ember':gear.includes('web_amulet')?'web':gear.includes('feather_boots')?'feather':gear.includes('wyrm_scale')?'frost':gear.includes('stone_heart')?'stone':gear.includes('warden_aegis')?'aegis':gear.includes('dragon_armor')?'dragon':'basic'
  const armGlow = armourId==='robes'?'#8fe8ff':armourId==='quarry'?'#9fd36b':armourId==='crown'?'#d8f4ff':armour==='ember'?'#FF6A1A':armour==='web'?'#9B59B6':armour==='feather'?'#9fc0ff':armour==='frost'?'#7fd4ff':armour==='stone'?'#ffb347':armour==='aegis'?'#b9a6ff':armour==='dragon'?'#ff5a1a':'#caa84a'
  // ground shadow under the character
  ctx.save(); ctx.shadowBlur = 0; ctx.fillStyle = 'rgba(0,0,0,0.22)'; ctx.beginPath(); ctx.ellipse(0, 13, 13, 4.5, 0, 0, Math.PI * 2); ctx.fill(); ctx.restore()
  if (p.hitFlash>0) { ctx.shadowColor='#FF0000'; ctx.shadowBlur=24 } else { ctx.shadowColor=armGlow; ctx.shadowBlur=14 }

  if (g.whirlwindActive) {
    const sa = t*13; ctx.save(); ctx.globalCompositeOperation='lighter'
    // outer vortex ring
    ctx.save(); ctx.rotate(sa)
    ctx.strokeStyle=th.main; ctx.lineWidth=2.5; ctx.globalAlpha=0.5; ctx.setLineDash([14,8]); ctx.shadowColor=th.main; ctx.shadowBlur=10
    ctx.beginPath(); ctx.arc(0,0,108,0,Math.PI*2); ctx.stroke(); ctx.setLineDash([])
    ctx.restore()
    // four sweeping blade arcs with motion-blur ghosts
    for (let k=0;k<4;k++) {
      const ba = sa + k*(Math.PI/2)
      for (let gh=2; gh>=0; gh--) {
        const a0 = ba - gh*0.32
        ctx.globalAlpha = (0.55 - gh*0.16)
        ctx.strokeStyle = gh===0 ? th.accent : th.main; ctx.lineWidth = 4 - gh
        ctx.shadowColor=th.main; ctx.shadowBlur=12
        ctx.beginPath(); ctx.arc(0,0,72, a0-0.5, a0+0.5); ctx.stroke()
      }
      // blade tip glint
      ctx.globalAlpha=0.8; ctx.fillStyle=th.accent; ctx.beginPath(); ctx.arc(Math.cos(ba+0.5)*72, Math.sin(ba+0.5)*72, 3, 0, Math.PI*2); ctx.fill()
    }
    // inner spin spokes
    for (let i=0;i<3;i++) { const ba=sa*1.3+i*(Math.PI*2/3); ctx.globalAlpha=0.5; ctx.strokeStyle=th.particle; ctx.lineWidth=3; ctx.beginPath(); ctx.moveTo(Math.cos(ba)*14,Math.sin(ba)*14); ctx.lineTo(Math.cos(ba)*40,Math.sin(ba)*40); ctx.stroke() }
    ctx.restore()
  }

  if (g.rageActive) {
    const rp = 0.5+0.5*Math.sin(t*8)
    ctx.save()
    for (let i=0;i<6;i++) { const fa=(t*3+i*Math.PI/3)%(Math.PI*2), fr=24+Math.sin(t*5+i)*5; ctx.globalAlpha=i%2===0?rp*0.5:rp*0.3; ctx.fillStyle=i%2===0?th.particle:th.accent; ctx.beginPath(); ctx.arc(Math.cos(fa)*fr,Math.sin(fa)*fr,4+rp*3,0,Math.PI*2); ctx.fill() }
    ctx.globalAlpha=rp*0.18; ctx.fillStyle=th.main; ctx.beginPath(); ctx.arc(0,0,32,0,Math.PI*2); ctx.fill()
    ctx.restore()
  }

  const hw = p.hitFlash>0&&Math.sin(p.hitFlash*80)>0

  ctx.save(); ctx.rotate(facing)
  // ── CHARACTER — appearance driven entirely by armour (basic / ember / web / feather) ──
  {
    const L = armourId==='robes' ? { rl:'#6f6fd8', rm:'#3f3a9a', rd:'#1c1a52', cl:'#2a2478', pl:'#4b46b8', plt:'#8fe8ff', tr:'#bff4ff', gl:'#8fe8ff' }
            : armourId==='quarry' ? { rl:'#b8a06a', rm:'#7d6a3e', rd:'#3d3320', cl:'#5b6e3a', pl:'#8a9a58', plt:'#c9d68e', tr:'#d8e8a0', gl:'#9fd36b' }
            : armourId==='crown' ? { rl:'#e4f4ff', rm:'#a9c6dc', rd:'#6f8aa0', cl:'#8fb0c8', pl:'#c4dcee', plt:'#f4fbff', tr:'#e8f8ff', gl:'#d8f4ff' }
            : armour==='ember'   ? { rl:'#cf5740', rm:'#a93226', rd:'#5a1a10', cl:'#7a1d12', pl:'#c0392b', plt:'#e8714e', tr:'#FF8A1A', gl:'#FF6A1A' }
            : armour==='web'     ? { rl:'#5D2E86', rm:'#4A235A', rd:'#2c1240', cl:'#3b1560', pl:'#5D2E86', plt:'#7D3C98', tr:'#C39BD3', gl:'#9B59B6' }
            : armour==='feather' ? { rl:'#f2f6fb', rm:'#cfd8e6', rd:'#9aa6bc', cl:'#c2ccdd', pl:'#e8eef6', plt:'#ffffff', tr:'#aaccff', gl:'#9fc0ff' }
            : armour==='frost'   ? { rl:'#9fd8ef', rm:'#4a87a8', rd:'#234a5e', cl:'#1f4254', pl:'#356f8a', plt:'#bfe9f7', tr:'#cfeeff', gl:'#7fd4ff' }
            : armour==='aegis'   ? { rl:'#9a96aa', rm:'#555066', rd:'#2c2838', cl:'#3a3448', pl:'#6d687e', plt:'#a8a3b8', tr:'#b9a6ff', gl:'#b9a6ff' }
            : armour==='dragon'  ? { rl:'#3a1c1e', rm:'#22101a', rd:'#0e0608', cl:'#1a080c', pl:'#2a1418', plt:'#4a2a2a', tr:'#ff7a2a', gl:'#ff5a1a' }
            : armour==='stone'   ? { rl:'#a08a68', rm:'#6e5a44', rd:'#3f3226', cl:'#4a3b2b', pl:'#7a6449', plt:'#a89070', tr:'#ffb347', gl:'#ffb347' }
            :                      { rl:'#C9A876', rm:'#9C7B4F', rd:'#6B5436', cl:'#4a3826', pl:'', plt:'', tr:'#caa84a', gl:'#caa84a' }
    const W = (c: string) => hw ? '#FFF' : c
    const wp = p.walkPhase
    const stride = p.moving ? Math.sin(wp)*5 : 0
    const bob = p.moving ? Math.abs(Math.sin(wp*0.5))*1.4 : Math.sin(t*2)*0.5
    ctx.translate(0, -bob)
    const sway = Math.sin(wp)*3
    if (armour==='dragon') {
      // a cape of dragon wings: folded down the back, spreading as you run
      const sp = p.moving ? 0.75 + 0.25*Math.abs(Math.sin(wp*0.5)) : 0.55 + 0.08*Math.sin(t*2)
      for (const side of [-1,1]) {
        const ex = -10, ey = side*(10+sp*8), tipx = -27 - sp*6, tipy = side*(15 + sp*12)
        ctx.fillStyle = W('#2a0c10')
        ctx.beginPath(); ctx.moveTo(-2, side*6); ctx.lineTo(ex, ey); ctx.lineTo(tipx, tipy)
        ctx.quadraticCurveTo(-21, side*(8+sp*4), -25, side*3); ctx.quadraticCurveTo(-14, side*5, -4, side*2); ctx.closePath(); ctx.fill()
        ctx.strokeStyle = `rgba(255,90,26,${(0.4+0.3*Math.sin(t*4+side)).toFixed(3)})`; ctx.lineWidth = 0.9
        ctx.beginPath(); ctx.moveTo(ex, ey); ctx.lineTo(-25, side*3); ctx.moveTo(ex, ey); ctx.lineTo(-21, side*(9+sp*5)); ctx.stroke()
        ctx.strokeStyle = W('#140608'); ctx.lineWidth = 2.2; ctx.beginPath(); ctx.moveTo(-2, side*6); ctx.lineTo(ex, ey); ctx.lineTo(tipx, tipy); ctx.stroke()
        ctx.fillStyle = W('#d8c8a8'); ctx.beginPath(); ctx.moveTo(ex, ey); ctx.lineTo(ex+3, ey+side*3.5); ctx.lineTo(ex-2.5, ey+side*1); ctx.closePath(); ctx.fill()
      }
    }
    // cloak
    ctx.fillStyle = W(L.cl)
    ctx.beginPath(); ctx.moveTo(-3,-9); ctx.quadraticCurveTo(-16,-13+sway,-24,-12+sway); ctx.lineTo(-21,sway*0.4); ctx.lineTo(-24,12-sway); ctx.quadraticCurveTo(-16,13-sway,-3,9); ctx.closePath(); ctx.fill()
    ctx.fillStyle='rgba(0,0,0,0.18)'; ctx.beginPath(); ctx.moveTo(-3,-7); ctx.lineTo(-18,sway*0.3); ctx.lineTo(-3,7); ctx.closePath(); ctx.fill()
    if (armour==='web'){ ctx.strokeStyle='rgba(200,160,255,0.4)'; ctx.lineWidth=0.8; for(let i=1;i<=3;i++){ctx.beginPath(); ctx.moveTo(-3,-9*i/3); ctx.lineTo(-22,-10*i/3+sway); ctx.stroke()} ctx.beginPath(); ctx.moveTo(-10,-6); ctx.lineTo(-10,6); ctx.moveTo(-16,-7); ctx.lineTo(-16,7); ctx.stroke() }
    // boots
    for (const side of [-1,1]) { const lx=-2+(side===-1?stride:-stride); ctx.fillStyle=W(armour==='feather'?'#aab4c6':'#33231a'); ctx.beginPath(); ctx.ellipse(lx, side*6.5, 4, 2.6, 0,0,Math.PI*2); ctx.fill() }
    // torso / robe
    const bg = ctx.createRadialGradient(-3,-3,0,0,0,16)
    bg.addColorStop(0,W(L.rl)); bg.addColorStop(0.55,W(L.rm)); bg.addColorStop(1,W(L.rd))
    ctx.fillStyle=bg; ctx.beginPath(); ctx.ellipse(0,0,13.5,14.5,0,0,Math.PI*2); ctx.fill()
    ctx.strokeStyle='rgba(0,0,0,0.28)'; ctx.lineWidth=2.4; ctx.beginPath(); ctx.moveTo(-9,4.5); ctx.lineTo(9,4.5); ctx.stroke()
    ctx.strokeStyle=W(L.tr); ctx.lineWidth=1; ctx.beginPath(); ctx.moveTo(-9,4.5); ctx.lineTo(9,4.5); ctx.stroke()
    // arms — staves gripped with both hands
    ctx.strokeStyle=W(L.rm); ctx.lineWidth=4; ctx.lineCap='round'
    if (wpn.id==='staff') {
      // staff arms are drawn together with the carried staff (held across the body) below
    } else {
      ctx.beginPath(); ctx.moveTo(3,-8); ctx.lineTo(11,-5); ctx.stroke()
      ctx.beginPath(); ctx.moveTo(3,8); ctx.lineTo(9,6); ctx.stroke()
    }
    ctx.lineCap='butt'
    // head
    ctx.fillStyle=W('#E8B98C'); ctx.beginPath(); ctx.arc(5,0,6.5,0,Math.PI*2); ctx.fill()
    ctx.fillStyle=W('#3a2718'); ctx.beginPath(); ctx.arc(3.5,0,6.5,Math.PI*0.45,Math.PI*1.55); ctx.fill()
    // ── armour-specific pieces ──
    if (armour==='basic') {
      ctx.strokeStyle=W('#6B5436'); ctx.lineWidth=2.4; ctx.beginPath(); ctx.moveTo(-7,-7); ctx.lineTo(7,8); ctx.stroke()
      ctx.fillStyle=W('#caa84a'); ctx.beginPath(); ctx.arc(0,-8.5,2,0,Math.PI*2); ctx.arc(0,8.5,2,0,Math.PI*2); ctx.fill()
    } else if (armour==='ember') {
      const ff = 0.55 + 0.45*Math.sin(t*9)
      // heat-glow aura behind the plate
      ctx.save(); ctx.globalCompositeOperation='lighter'; ctx.globalAlpha=0.18+0.12*ff
      ctx.fillStyle='#FF6A1A'; ctx.shadowColor='#FF3000'; ctx.shadowBlur=18; ctx.beginPath(); ctx.arc(0,0,15,0,Math.PI*2); ctx.fill(); ctx.restore()
      // heavy riveted pauldrons with a licking flame on each
      ctx.shadowColor=L.gl; ctx.shadowBlur=10
      for (const side of [-1,1]){
        ctx.fillStyle=W(L.pl); ctx.beginPath(); ctx.ellipse(2, side*10, 6.3, 4.9, side*0.35, 0, Math.PI*2); ctx.fill()
        ctx.fillStyle=W('#2a0e06'); ctx.beginPath(); ctx.arc(3, side*11, 1, 0, Math.PI*2); ctx.fill()   // rivet
        ctx.fillStyle=`rgba(255,${140+Math.round(ff*90)},25,0.92)`
        ctx.beginPath(); ctx.moveTo(0,side*11); ctx.lineTo(-2,side*(13+ff*3.5)); ctx.lineTo(2,side*12.5); ctx.closePath(); ctx.fill()
      }
      ctx.shadowBlur=0
      // breastplate + pulsing molten cracks
      ctx.fillStyle=W(L.plt); ctx.beginPath(); ctx.ellipse(-1,-1,8.0,9.0,0,0,Math.PI*2); ctx.fill()
      ctx.strokeStyle=`rgba(255,${90+Math.round(ff*100)},10,${0.6+0.4*ff})`; ctx.lineWidth=1.3; ctx.shadowColor=L.gl; ctx.shadowBlur=8
      ctx.beginPath(); ctx.moveTo(-1,-8); ctx.lineTo(-3,-2); ctx.lineTo(0,1); ctx.lineTo(-2,6); ctx.moveTo(0,1); ctx.lineTo(4,-2); ctx.lineTo(3,-7); ctx.stroke(); ctx.shadowBlur=0
      // helm + brow flame crest
      ctx.fillStyle=W(L.pl); ctx.beginPath(); ctx.arc(4.5,0,7.5,Math.PI*0.46,Math.PI*1.54); ctx.fill()
      ctx.fillStyle=`rgba(255,${150+Math.round(ff*80)},30,1)`; ctx.shadowColor=L.gl; ctx.shadowBlur=12
      ctx.beginPath(); ctx.moveTo(3,-2); ctx.lineTo(-1,-12-ff*3); ctx.lineTo(2,-4); ctx.lineTo(4,-12-ff*3); ctx.lineTo(6,-2); ctx.closePath(); ctx.fill(); ctx.shadowBlur=0
    } else if (armour==='web') {
      const wz = 0.5+0.5*Math.sin(t*6)
      // jagged spider-leg shoulder spikes
      ctx.fillStyle=W(L.pl); ctx.shadowColor=L.gl; ctx.shadowBlur=5
      for (const side of [-1,1]){ ctx.beginPath(); ctx.moveTo(-2,side*5); ctx.lineTo(3,side*15); ctx.lineTo(7,side*9); ctx.lineTo(9.5,side*14); ctx.lineTo(8,side*6); ctx.lineTo(2,side*4); ctx.closePath(); ctx.fill() }
      ctx.shadowBlur=0
      // chest carapace
      ctx.fillStyle=W(L.plt); ctx.beginPath(); ctx.ellipse(-1,-1,7.6,8.6,0,0,Math.PI*2); ctx.fill()
      // radial web net woven over the carapace
      ctx.strokeStyle=`rgba(220,200,255,${0.5+0.3*wz})`; ctx.lineWidth=0.8; ctx.shadowColor='#C39BD3'; ctx.shadowBlur=4
      for (let i=0;i<8;i++){ const a=i/8*Math.PI*2; ctx.beginPath(); ctx.moveTo(-1,-1); ctx.lineTo(-1+Math.cos(a)*8,-1+Math.sin(a)*8); ctx.stroke() }
      for (let r=2.6;r<=7.4;r+=2.4){ ctx.beginPath(); for(let i=0;i<=8;i++){const a=i/8*Math.PI*2,x=-1+Math.cos(a)*r,y=-1+Math.sin(a)*r; if(i===0)ctx.moveTo(x,y); else ctx.lineTo(x,y)} ctx.stroke() }
      ctx.shadowBlur=0
      // fanged helm
      ctx.fillStyle=W(L.pl); ctx.beginPath(); ctx.arc(4.5,0,7.2,Math.PI*0.48,Math.PI*1.52); ctx.fill()
      ctx.strokeStyle=W(L.plt); ctx.lineWidth=2; ctx.lineCap='round'; ctx.beginPath(); ctx.moveTo(5,-4); ctx.lineTo(12,-9); ctx.moveTo(5,4); ctx.lineTo(12,9); ctx.stroke(); ctx.lineCap='butt'
      // four glowing spider eyes that pulse
      ctx.fillStyle=`rgba(255,40,58,${0.7+0.3*wz})`; ctx.shadowColor='#FF0000'; ctx.shadowBlur=9
      ctx.beginPath(); ctx.arc(7,-2.6,1.4,0,Math.PI*2); ctx.arc(7,2.6,1.4,0,Math.PI*2); ctx.arc(9.2,-1.2,1,0,Math.PI*2); ctx.arc(9.2,1.2,1,0,Math.PI*2); ctx.fill(); ctx.shadowBlur=0
    } else if (armour==='feather') {
      const fl = 0.5+0.5*Math.sin(t*4)
      // speed streaks trailing the runner when moving
      if (p.moving){ ctx.strokeStyle='rgba(159,192,255,0.4)'; ctx.lineWidth=1.5; ctx.shadowColor=L.gl; ctx.shadowBlur=6
        for(let i=0;i<3;i++){ const y=(i-1)*5; ctx.beginPath(); ctx.moveTo(-9-i*3,y); ctx.lineTo(-22-i*7,y); ctx.stroke() } ctx.shadowBlur=0 }
      // large layered wings flaring from the shoulders (flap with stride)
      ctx.shadowColor=L.gl; ctx.shadowBlur=8
      for (const side of [-1,1]){
        const flap = 1 + (p.moving ? 0.28*Math.abs(Math.sin(wp)) : 0.1*fl)
        for (let k=0;k<4;k++){
          ctx.fillStyle=W(k%2===0?L.plt:L.pl)
          ctx.beginPath(); ctx.ellipse(-1-k*0.6, side*(7+k*2.3), (6.6-k*1.05)*flap, 2.4, side*(0.5+k*0.13), 0, Math.PI*2); ctx.fill()
        }
      }
      ctx.shadowBlur=0
      // breastplate
      ctx.fillStyle=W(L.plt); ctx.beginPath(); ctx.ellipse(-1,-1,7.2,8.2,0,0,Math.PI*2); ctx.fill()
      ctx.strokeStyle=L.tr; ctx.lineWidth=1.3; ctx.shadowColor=L.gl; ctx.shadowBlur=5; ctx.beginPath(); ctx.moveTo(-1,-8); ctx.lineTo(-1,6); ctx.stroke(); ctx.shadowBlur=0
      // winged helm
      ctx.fillStyle=W(L.pl); ctx.beginPath(); ctx.arc(4.5,0,7,Math.PI*0.52,Math.PI*1.48); ctx.fill()
      ctx.fillStyle=W('#f2f6fb'); for (const side of [-1,1]){ ctx.beginPath(); ctx.moveTo(6,side*4); ctx.lineTo(14,side*3); ctx.lineTo(8,side*8); ctx.closePath(); ctx.fill() }
      // ethereal speed aura
      ctx.strokeStyle=`rgba(159,192,255,${0.35+0.35*fl})`; ctx.lineWidth=1.4; ctx.shadowColor=L.gl; ctx.shadowBlur=10; ctx.beginPath(); ctx.ellipse(2,0,11,6,0,0,Math.PI*2); ctx.stroke(); ctx.shadowBlur=0
    } else if (armour==='aegis') {
      const sz2 = 0.5+0.5*Math.sin(t*3.5)
      // riveted gate-iron pauldrons
      for (const side of [-1,1]){ ctx.fillStyle=W(L.pl); ctx.beginPath(); ctx.ellipse(2, side*10.5, 6.8, 5.2, side*0.25, 0, Math.PI*2); ctx.fill(); ctx.strokeStyle='#17141f'; ctx.lineWidth=1; ctx.stroke()
        ctx.fillStyle=L.rd; for (let k=-1;k<=1;k++){ ctx.beginPath(); ctx.arc(2+k*2.6, side*10.5, 0.9, 0, Math.PI*2); ctx.fill() } }
      // breastplate with a hollow soul-gem
      ctx.fillStyle=W(L.rm); ctx.beginPath(); ctx.moveTo(6,0); ctx.lineTo(1,-8); ctx.lineTo(-8,-7); ctx.lineTo(-9,0); ctx.lineTo(-8,7); ctx.lineTo(1,8); ctx.closePath(); ctx.fill(); ctx.strokeStyle='#17141f'; ctx.lineWidth=1; ctx.stroke()
      ctx.fillStyle='rgba(185,166,255,'+(0.7+0.3*sz2).toFixed(3)+')'; ctx.shadowColor=L.gl; ctx.shadowBlur=10
      ctx.beginPath(); ctx.arc(-1.5,0,2.4,0,Math.PI*2); ctx.fill(); ctx.shadowBlur=0
      // great helm with glowing slits
      ctx.fillStyle=W(L.plt); ctx.beginPath(); ctx.arc(4.5,0,7.3,Math.PI*0.48,Math.PI*1.52); ctx.fill()
      ctx.fillStyle=W(L.pl); ctx.beginPath(); ctx.arc(5.5,0,5.2,-Math.PI*0.5,Math.PI*0.5); ctx.fill()
      ctx.fillStyle='rgba(185,166,255,'+(0.6+0.4*sz2).toFixed(3)+')'; for (const side of [-1,1]) ctx.fillRect(8, side*2.2-0.7, 2.6, 1.4)
    } else if (armour==='dragon') {
      const ez = 0.5+0.5*Math.sin(t*6), ez2 = 0.5+0.5*Math.sin(t*3.3+1)
      // heat shimmer
      ctx.save(); ctx.globalCompositeOperation='lighter'; ctx.globalAlpha=0.16+0.1*ez
      const ha = ctx.createRadialGradient(0,0,4,0,0,22); ha.addColorStop(0,'rgba(255,90,26,0.9)'); ha.addColorStop(1,'rgba(255,40,0,0)')
      ctx.fillStyle=ha; ctx.beginPath(); ctx.arc(0,0,22,0,Math.PI*2); ctx.fill(); ctx.restore()
      // spiked obsidian pauldrons
      for (const side of [-1,1]) {
        ctx.fillStyle=W(L.pl); ctx.beginPath(); ctx.ellipse(2, side*10.5, 7, 5.4, side*0.3, 0, Math.PI*2); ctx.fill()
        ctx.strokeStyle='#050203'; ctx.lineWidth=1; ctx.stroke()
        ctx.strokeStyle=W(L.plt); ctx.lineWidth=0.8
        for (let k=0;k<3;k++){ ctx.beginPath(); ctx.arc(-1+k*3, side*10.5, 2.4, side>0?Math.PI*1.1:Math.PI*0.1, side>0?Math.PI*1.9:Math.PI*0.9); ctx.stroke() }
        ctx.fillStyle=W('#d8c8a8')
        ctx.beginPath(); ctx.moveTo(-1, side*13); ctx.lineTo(-8, side*20.5); ctx.lineTo(2, side*14.5); ctx.closePath(); ctx.fill()
        ctx.beginPath(); ctx.moveTo(4, side*14); ctx.lineTo(1, side*19.5); ctx.lineTo(6, side*14.5); ctx.closePath(); ctx.fill()
        ctx.strokeStyle=`rgba(255,${120+Math.round(ez*90)},30,${(0.6+0.4*ez).toFixed(3)})`; ctx.lineWidth=1; ctx.shadowColor='#ff5a1a'; ctx.shadowBlur=6
        ctx.beginPath(); ctx.moveTo(-3, side*8); ctx.lineTo(1, side*11); ctx.lineTo(5, side*9); ctx.stroke(); ctx.shadowBlur=0
      }
      // obsidian scale breastplate, a molten heart burning through it
      ctx.fillStyle=W(L.rm); ctx.beginPath(); ctx.moveTo(5,0); ctx.lineTo(0,-8.5); ctx.lineTo(-8,-7.5); ctx.lineTo(-10,0); ctx.lineTo(-8,7.5); ctx.lineTo(0,8.5); ctx.closePath(); ctx.fill()
      ctx.strokeStyle='#050203'; ctx.lineWidth=1; ctx.stroke()
      ctx.strokeStyle=W(L.plt); ctx.lineWidth=0.7
      for (let r=0;r<3;r++) for (let c=0;c<3;c++){ ctx.beginPath(); ctx.arc(-7+c*3.6, -5+r*5, 2.2, Math.PI*0.6, Math.PI*1.4); ctx.stroke() }
      ctx.strokeStyle=`rgba(255,${110+Math.round(ez2*110)},20,${(0.7+0.3*ez2).toFixed(3)})`; ctx.lineWidth=1.2; ctx.shadowColor='#ff3000'; ctx.shadowBlur=8
      ctx.beginPath(); ctx.moveTo(-8,-5); ctx.lineTo(-5,-2); ctx.lineTo(-7,2); ctx.lineTo(-4,6); ctx.moveTo(-5,-2); ctx.lineTo(-1,-3); ctx.stroke()
      const hg2 = ctx.createRadialGradient(-2,0,0,-2,0,4.5+ez*0.8); hg2.addColorStop(0,'#fff4c0'); hg2.addColorStop(0.5,'#ff9a2a'); hg2.addColorStop(1,'rgba(255,60,0,0)')
      ctx.fillStyle=hg2; ctx.beginPath(); ctx.arc(-2,0,4.5+ez*0.8,0,Math.PI*2); ctx.fill(); ctx.shadowBlur=0
      // the dragon-skull helm: snout visor, swept horns, a spined crest
      ctx.fillStyle=W(L.pl); ctx.beginPath(); ctx.arc(4.5,0,7.4,Math.PI*0.46,Math.PI*1.54); ctx.fill()
      ctx.fillStyle=W(L.rm); ctx.beginPath(); ctx.moveTo(4,-5.5); ctx.lineTo(13,-2.2); ctx.lineTo(14.5,0); ctx.lineTo(13,2.2); ctx.lineTo(4,5.5); ctx.closePath(); ctx.fill()
      ctx.strokeStyle='#050203'; ctx.lineWidth=0.8; ctx.stroke()
      for (const side of [-1,1]) {
        const hg3 = ctx.createLinearGradient(4, side*5, -13, side*12); hg3.addColorStop(0, W('#ece2c8')); hg3.addColorStop(1, W('#5a4630'))
        ctx.fillStyle=hg3; ctx.beginPath(); ctx.moveTo(5, side*4); ctx.quadraticCurveTo(-4, side*12.5, -14, side*10.5); ctx.quadraticCurveTo(-5, side*8, 2, side*2.5); ctx.closePath(); ctx.fill()
      }
      ctx.fillStyle=W('#d8c8a8'); for (let k=0;k<3;k++){ ctx.beginPath(); ctx.moveTo(2-k*3,-1.4); ctx.lineTo(-2.5-k*3,0); ctx.lineTo(2-k*3,1.4); ctx.closePath(); ctx.fill() }
      ctx.fillStyle=`rgba(255,${200+Math.round(ez*55)},80,1)`; ctx.shadowColor='#ff5a1a'; ctx.shadowBlur=10
      for (const side of [-1,1]) { ctx.beginPath(); ctx.ellipse(9.5, side*2.6, 1.9, 0.9, side*0.4, 0, Math.PI*2); ctx.fill() }
      ctx.shadowBlur=0
      // embers drifting off the plate
      ctx.save(); ctx.globalCompositeOperation='lighter'
      for (let i=0;i<7;i++){ const ph=(t*0.9+i*0.143)%1, ax=-4+Math.sin(i*2.1+t)*7 - ph*16, ay=Math.cos(i*1.7+t*0.5)*11
        ctx.globalAlpha=(1-ph)*0.9; ctx.fillStyle=i%2?'#ffb347':'#ff5a1a'; ctx.beginPath(); ctx.arc(ax, ay, (1-ph)*1.7+0.4, 0, Math.PI*2); ctx.fill() }
      ctx.restore()
    } else if (armour==='stone') {
      const cz = 0.5+0.5*Math.sin(t*4)
      // boulder pauldrons
      for (const side of [-1,1]){ ctx.fillStyle=W(L.pl); rockPoly(ctx, 2, side*10.5, 6.6, 6, side*2.1); ctx.fill(); ctx.strokeStyle='#241a12'; ctx.lineWidth=1; ctx.stroke()
        ctx.fillStyle=W(L.plt); ctx.beginPath(); ctx.ellipse(1, side*9.5, 2.6, 2, 0, 0, Math.PI*2); ctx.fill() }
      // slab breastplate with a glowing amber heart
      ctx.fillStyle=W(L.rm); rockPoly(ctx, -1, 0, 8.4, 7, 4.2); ctx.fill(); ctx.strokeStyle='#241a12'; ctx.lineWidth=1.1; ctx.stroke()
      ctx.strokeStyle='rgba(30,22,14,0.6)'; ctx.lineWidth=0.8; ctx.beginPath(); ctx.moveTo(-7,-3); ctx.lineTo(5,-2.5); ctx.moveTo(-7,3); ctx.lineTo(5,2.5); ctx.stroke()
      ctx.fillStyle=`rgba(255,${190+Math.round(40*cz)},110,${0.75+0.25*cz})`; ctx.shadowColor=L.gl; ctx.shadowBlur=10
      ctx.beginPath(); ctx.moveTo(1.5,0); ctx.lineTo(-1,-2.6); ctx.lineTo(-3.5,0); ctx.lineTo(-1,2.6); ctx.closePath(); ctx.fill(); ctx.shadowBlur=0
      // craggy stone helm with an amber visor slit
      ctx.fillStyle=W(L.pl); ctx.beginPath(); ctx.arc(4.5,0,7.3,Math.PI*0.48,Math.PI*1.52); ctx.fill()
      ctx.fillStyle=W(L.rd); ctx.fillRect(8.5,-4.5,2.2,9)
      ctx.fillStyle=`rgba(255,179,71,${0.6+0.4*cz})`; ctx.fillRect(9.2,-3,1,6)
    } else if (armour==='frost') {
      const fz = 0.5+0.5*Math.sin(t*5)
      // layered dragon-scale pauldrons
      ctx.shadowColor=L.gl; ctx.shadowBlur=7
      for (const side of [-1,1]){ ctx.fillStyle=W(L.pl); ctx.beginPath(); ctx.ellipse(2, side*10, 6.4, 5.0, side*0.3, 0, Math.PI*2); ctx.fill(); ctx.fillStyle=W(L.plt); ctx.beginPath(); ctx.ellipse(3, side*10, 3.0, 2.4, side*0.3, 0, Math.PI*2); ctx.fill() }
      ctx.shadowBlur=0
      // scaled breastplate
      ctx.fillStyle=W(L.plt); ctx.beginPath(); ctx.ellipse(-1,-1,7.8,8.8,0,0,Math.PI*2); ctx.fill()
      ctx.strokeStyle=`rgba(120,210,250,${0.45+0.3*fz})`; ctx.lineWidth=0.9
      for (let r=2.4;r<=7;r+=2.3){ ctx.beginPath(); for(let i=0;i<=8;i++){const a=i/8*Math.PI*2,x=-1+Math.cos(a)*r,y=-1+Math.sin(a)*r; if(i===0)ctx.moveTo(x,y); else ctx.lineTo(x,y)} ctx.stroke() }
      // horned frost helm
      ctx.fillStyle=W(L.pl); ctx.beginPath(); ctx.arc(4.5,0,7.3,Math.PI*0.48,Math.PI*1.52); ctx.fill()
      ctx.fillStyle=W('#e3f1f9'); for (const side of [-1,1]){ ctx.beginPath(); ctx.moveTo(3,side*5); ctx.quadraticCurveTo(-2,side*12,-6,side*11); ctx.quadraticCurveTo(0,side*7,2,side*4); ctx.closePath(); ctx.fill() }
      // frost crystal crest
      ctx.fillStyle=`rgba(190,233,247,${0.7+0.3*fz})`; ctx.shadowColor=L.gl; ctx.shadowBlur=10
      ctx.beginPath(); ctx.moveTo(5,-2); ctx.lineTo(3,-12-fz*3); ctx.lineTo(7,-3); ctx.closePath(); ctx.fill(); ctx.shadowBlur=0
    }
  }

  if (wid === 'katana') {
    // ── SHADOW KATANA — a long, slightly curved blade; a wide, whip-fast draw cut ──
    const drawKat = (rot: number, alpha: number, glow: number) => {
      ctx.save(); ctx.rotate(rot); ctx.globalAlpha = alpha; ctx.shadowColor = '#9fb4ff'; ctx.shadowBlur = glow
      ctx.fillStyle = hw ? '#FFF' : '#1c1c28'; ctx.fillRect(-6, -2.6, 16, 5.2)
      ctx.strokeStyle = hw ? '#FFF' : '#6a2a3a'; ctx.lineWidth = 1; for (let i = 0; i < 4; i++) { ctx.beginPath(); ctx.moveTo(-4 + i * 4, -2.6); ctx.lineTo(-2 + i * 4, 2.6); ctx.stroke() }
      ctx.fillStyle = hw ? '#FFF' : '#c9a24a'; ctx.beginPath(); ctx.ellipse(12, 0, 2.6, 7, 0, 0, Math.PI * 2); ctx.fill()
      const gr = ctx.createLinearGradient(14, 0, 96, 0); gr.addColorStop(0, hw ? '#FFF' : '#aab4c6'); gr.addColorStop(1, hw ? '#FFF' : '#f4f8ff')
      ctx.fillStyle = gr; ctx.beginPath(); ctx.moveTo(14, -2.6); ctx.quadraticCurveTo(60, -7, 98, -3); ctx.lineTo(102, -1); ctx.quadraticCurveTo(60, 3, 14, 2.4); ctx.closePath(); ctx.fill()
      ctx.strokeStyle = 'rgba(255,255,255,0.9)'; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(16, -0.6); ctx.quadraticCurveTo(60, -3, 98, -2); ctx.stroke()
      ctx.restore()
    }
    const sl = g.attackFlash && g.attackFlash.type === 'slash' && g.attackFlash.timer > 0 ? g.attackFlash : null
    if (sl) {
      const pr = 1 - sl.timer / sl.maxTimer, e = 1 - Math.pow(1 - pr, 3)
      const a0 = -0.95, a1 = 0.95, rot = a0 + (a1 - a0) * e
      ctx.save(); ctx.globalAlpha = (1 - pr) * 0.8; ctx.fillStyle = 'rgba(190,205,255,0.5)'; ctx.shadowColor = '#9fb4ff'; ctx.shadowBlur = 18
      ctx.beginPath(); ctx.arc(0, 0, 108, a0, rot); ctx.arc(0, 0, 40, rot, a0, true); ctx.closePath(); ctx.fill()
      ctx.strokeStyle = 'rgba(255,255,255,0.95)'; ctx.lineWidth = 2.4; ctx.beginPath(); ctx.arc(0, 0, 106, rot - 0.3, rot); ctx.stroke(); ctx.restore()
      for (let i = 3; i >= 1; i--) drawKat(a0 + (a1 - a0) * Math.max(0, e - i * 0.1), 0.1 * (4 - i), 5)
      drawKat(rot, 1, 14)
    } else drawKat(0.42 + Math.sin(t * 3) * 0.04, 1, 10)
  } else if (wid === 'mace') {
    // ── THE KING'S MACE — a flanged royal head on a long haft; a slow, crushing overhead swing ──
    const drawMace = (rot: number, alpha: number, glow: number) => {
      ctx.save(); ctx.rotate(rot); ctx.globalAlpha = alpha
      ctx.shadowColor = '#e0b860'; ctx.shadowBlur = glow
      ctx.strokeStyle = hw ? '#FFF' : '#4a3418'; ctx.lineWidth = 5; ctx.lineCap = 'round'
      ctx.beginPath(); ctx.moveTo(-4, 0); ctx.lineTo(46, 0); ctx.stroke()
      ctx.strokeStyle = hw ? '#EEE' : '#8a6a30'; ctx.lineWidth = 1.4; ctx.beginPath(); ctx.moveTo(0, -1.2); ctx.lineTo(44, -1.2); ctx.stroke()
      ctx.fillStyle = hw ? '#FFF' : '#e0b860'; ctx.beginPath(); ctx.arc(-5, 0, 3.6, 0, Math.PI * 2); ctx.fill()
      // the head: a heavy ring of flanges round a hollow crown-gold core
      ctx.fillStyle = hw ? '#FFF' : '#6d6a7a'
      for (let i = 0; i < 6; i++) { const a = i * Math.PI / 3; ctx.beginPath(); ctx.moveTo(56 + Math.cos(a - 0.3) * 9, Math.sin(a - 0.3) * 9); ctx.lineTo(56 + Math.cos(a) * 20, Math.sin(a) * 20); ctx.lineTo(56 + Math.cos(a + 0.3) * 9, Math.sin(a + 0.3) * 9); ctx.closePath(); ctx.fill() }
      ctx.fillStyle = hw ? '#FFF' : '#9a96aa'; ctx.beginPath(); ctx.arc(56, 0, 11, 0, Math.PI * 2); ctx.fill()
      ctx.strokeStyle = hw ? '#FFF' : '#e0b860'; ctx.lineWidth = 2.2; ctx.beginPath(); ctx.arc(56, 0, 11, 0, Math.PI * 2); ctx.stroke()
      ctx.fillStyle = hw ? '#FFF' : '#fff0b0'; ctx.beginPath(); ctx.arc(56, 0, 3.6, 0, Math.PI * 2); ctx.fill()
      ctx.lineCap = 'butt'; ctx.restore()
    }
    const sl = g.attackFlash && g.attackFlash.type === 'slash' && g.attackFlash.timer > 0 ? g.attackFlash : null
    if (sl) {
      const pr = 1 - sl.timer / sl.maxTimer
      const e = pr < 0.4 ? 0 : Math.min(1, (pr - 0.4) / 0.6), eo = 1 - Math.pow(1 - e, 3)
      const back = -1.5, rot = pr < 0.4 ? -0.2 + (back + 0.2) * (pr / 0.4) : back + eo * 2.9
      if (e > 0.05) {
        ctx.save(); ctx.globalAlpha = (1 - e * 0.6) * 0.5; ctx.fillStyle = 'rgba(255,225,150,0.55)'; ctx.shadowColor = '#e0b860'; ctx.shadowBlur = 20
        ctx.beginPath(); ctx.arc(0, 0, 82, back, rot); ctx.arc(0, 0, 30, rot, back, true); ctx.closePath(); ctx.fill(); ctx.restore()
      }
      drawMace(rot, 1, 18)
      if (e > 0.78) { const sv = (e - 0.78) / 0.22; ctx.save(); ctx.globalAlpha = 1 - sv; ctx.strokeStyle = '#ffe9a0'; ctx.lineWidth = 3; ctx.shadowColor = '#e0b860'; ctx.shadowBlur = 18; ctx.beginPath(); ctx.arc(Math.cos(rot) * 60, Math.sin(rot) * 60, 10 + sv * 30, 0, Math.PI * 2); ctx.stroke(); ctx.restore() }
    } else drawMace(0.55 + Math.sin(t * 2.2) * 0.05, 1, 12)
  } else if (wid === 'warden_staff') {
    // ── WARDEN'S STAFF — a pale gate-key haft, a ring of spirit-light and a floating cyan flame ──
    const ap = 0.6 + 0.4 * Math.sin(t * 6)
    const cd = wpn.atkCd * 0.85 || 0.55
    const draw = clamp(1 - p.atkTimer / cd, 0, 1)
    const release = clamp((p.atkTimer - (cd - 0.16)) / 0.16, 0, 1)
    ctx.save()
    const fl = Math.cos(facing) < 0 ? -1 : 1
    ctx.rotate(-facing); ctx.scale(fl, 1); ctx.translate(-22, 8)
    ctx.strokeStyle = hw ? '#FFF' : '#d9d2c0'; ctx.lineWidth = 4; ctx.lineCap = 'round'
    ctx.beginPath(); ctx.moveTo(22, -8); ctx.lineTo(10, 1); ctx.stroke(); ctx.beginPath(); ctx.moveTo(22, -8); ctx.lineTo(30, 1); ctx.stroke()
    ctx.shadowColor = '#7fe8ff'; ctx.shadowBlur = 10
    ctx.strokeStyle = hw ? '#FFF' : '#cfc6ae'; ctx.lineWidth = 4.6; ctx.beginPath(); ctx.moveTo(-4, 0); ctx.lineTo(46, 0); ctx.stroke()
    ctx.strokeStyle = hw ? '#EEE' : '#7a6fa8'; ctx.lineWidth = 1.5; for (let i = 0; i < 5; i++) { const gx = 4 + i * 8; ctx.beginPath(); ctx.moveTo(gx, -2.6); ctx.lineTo(gx + 3, 2.6); ctx.stroke() }
    ctx.fillStyle = hw ? '#FFF' : '#a58bff'; ctx.beginPath(); ctx.arc(-5, 0, 3.2, 0, Math.PI * 2); ctx.fill()
    // gate-key head: a ring with two teeth
    ctx.strokeStyle = hw ? '#FFF' : '#e8e0ff'; ctx.lineWidth = 2.6
    ctx.beginPath(); ctx.arc(54, 0, 9.5, 0, Math.PI * 2); ctx.stroke()
    ctx.beginPath(); ctx.moveTo(46, 0); ctx.lineTo(44, 0); ctx.moveTo(60, 9); ctx.lineTo(60, 15); ctx.moveTo(54, 10); ctx.lineTo(54, 16); ctx.stroke()
    const orbR = 3.2 + draw * 4 + release * 3
    const og = ctx.createRadialGradient(54, 0, 0, 54, 0, orbR + 5)
    og.addColorStop(0, '#f2fdff'); og.addColorStop(0.45, '#7fe8ff'); og.addColorStop(1, 'rgba(90,160,255,0)')
    ctx.fillStyle = og; ctx.beginPath(); ctx.arc(54, Math.sin(t * 3) * 1.2, (orbR + 5) * (0.85 + ap * 0.15), 0, Math.PI * 2); ctx.fill()
    ctx.fillStyle = `rgba(190,245,255,${0.5 + draw * 0.4})`
    for (let i = 0; i < 3; i++) { const a = t * 3.2 + i * 2.09, rr = 11 + Math.sin(t * 5 + i) * 1.5; ctx.beginPath(); ctx.arc(54 + Math.cos(a) * rr, Math.sin(a) * rr, 1.5, 0, Math.PI * 2); ctx.fill() }
    if (release > 0) { ctx.save(); ctx.globalAlpha = release; ctx.fillStyle = '#e0fbff'; ctx.shadowColor = '#7fe8ff'; ctx.shadowBlur = 18; ctx.beginPath(); ctx.arc(58, 0, 4 + (1 - release) * 8, 0, Math.PI * 2); ctx.fill(); ctx.restore() }
    ctx.lineCap = 'butt'; ctx.restore()
  } else if (wid === 'dragon_tooth') {
    // ── DRAGON TOOTH DAGGER — a curved ivory fang, ember-hot along its edge ──
    const drawTooth = (rot: number, alpha: number, glow: number) => {
      ctx.save(); ctx.rotate(rot); ctx.globalAlpha = alpha; ctx.translate(9, 5)
      const tg = ctx.createLinearGradient(6, 0, 42, 0)
      tg.addColorStop(0, hw ? '#FFF' : '#e4d6b8'); tg.addColorStop(0.7, hw ? '#FFF' : '#f6ecd6'); tg.addColorStop(1, hw ? '#FFF' : '#fffaf0')
      ctx.shadowColor = '#ff5a1a'; ctx.shadowBlur = glow; ctx.fillStyle = tg
      ctx.beginPath(); ctx.moveTo(6, -3.8); ctx.quadraticCurveTo(26, -7, 42, -1.8); ctx.quadraticCurveTo(28, 0.6, 6, 3.4); ctx.closePath(); ctx.fill()
      ctx.strokeStyle = `rgba(255,${140 + Math.round(60 * Math.sin(t * 10))},40,0.95)`; ctx.lineWidth = 1.3
      ctx.beginPath(); ctx.moveTo(7, -3.6); ctx.quadraticCurveTo(26, -6.8, 41.5, -1.9); ctx.stroke()
      ctx.shadowBlur = 0; ctx.strokeStyle = 'rgba(120,90,60,0.6)'; ctx.lineWidth = 0.8
      for (let k = 0; k < 3; k++) { ctx.beginPath(); ctx.moveTo(8 + k * 3, -3.2); ctx.lineTo(9 + k * 3, 3); ctx.stroke() }
      ctx.fillStyle = hw ? '#FFF' : '#1a0c0e'
      ctx.beginPath(); ctx.moveTo(5, -6); ctx.lineTo(8.5, -9); ctx.lineTo(7, -4); ctx.lineTo(7, 4); ctx.lineTo(8.5, 9); ctx.lineTo(5, 6); ctx.closePath(); ctx.fill()
      ctx.fillStyle = '#ff5a1a'; ctx.beginPath(); ctx.arc(6, 0, 1.6, 0, Math.PI * 2); ctx.fill()
      ctx.fillStyle = hw ? '#FFF' : '#5a1414'; ctx.fillRect(-4, -1.8, 9, 3.6)
      ctx.strokeStyle = '#2a0808'; ctx.lineWidth = 0.7; for (let k = -3; k < 5; k += 2.4) { ctx.beginPath(); ctx.moveTo(k, -1.8); ctx.lineTo(k + 1.4, 1.8); ctx.stroke() }
      ctx.fillStyle = '#1a0c0e'; ctx.beginPath(); ctx.arc(-5, 0, 2.4, 0, Math.PI * 2); ctx.fill()
      ctx.restore()
    }
    const slash = g.attackFlash && g.attackFlash.type === 'slash' && g.attackFlash.timer > 0 ? g.attackFlash : null
    if (slash) {
      const pr = 1 - slash.timer / slash.maxTimer, e = pr < 0.4 ? pr / 0.4 : 1
      const from = -1.25, to = 1.1, rot = from + (to - from) * (1 - Math.pow(1 - e, 3))
      for (let i = 3; i >= 1; i--) drawTooth(rot - i * 0.22, 0.12 * (4 - i), 6)
      // a crescent of dragonfire behind the fang
      ctx.save(); ctx.globalCompositeOperation = 'lighter'; ctx.globalAlpha = (1 - pr) * 0.85
      ctx.strokeStyle = '#ff7a2a'; ctx.lineWidth = 4; ctx.shadowColor = '#ff3000'; ctx.shadowBlur = 16
      ctx.beginPath(); ctx.arc(8, 4, 44, from, rot); ctx.stroke()
      ctx.strokeStyle = '#ffe0a0'; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.arc(8, 4, 44, Math.max(from, rot - 0.8), rot); ctx.stroke()
      ctx.restore()
      drawTooth(rot, 1, 14)
    } else {
      drawTooth(0.25 + Math.sin(t * 3) * 0.06, 1, 10)
    }
  } else if (wid === 'dagger') {
    // ── SPIDER FANG DAGGERS — animated dual-blade flurry ──
    // draw one curved fang dagger pivoting at (px,py), rotated by ang, blade length len
    const drawFang = (px: number, py: number, ang: number, len: number, col: string, glow: number) => {
      ctx.save(); ctx.translate(px, py); ctx.rotate(ang)
      ctx.shadowColor = '#8E44AD'; ctx.shadowBlur = glow
      // curved fang blade (slight inward hook)
      ctx.fillStyle = col
      ctx.beginPath()
      ctx.moveTo(5, -2.8)
      ctx.quadraticCurveTo(len * 0.6, -3.2, len, -0.6)
      ctx.quadraticCurveTo(len + 2, 0, len, 0.8)
      ctx.quadraticCurveTo(len * 0.55, 3.2, 5, 2.8)
      ctx.closePath(); ctx.fill()
      // bright edge line
      ctx.strokeStyle = 'rgba(225,185,255,0.85)'; ctx.lineWidth = 1
      ctx.beginPath(); ctx.moveTo(6, -1.1); ctx.quadraticCurveTo(len * 0.6, -1.4, len - 1, 0); ctx.stroke()
      // crossguard + hilt
      ctx.fillStyle = '#2c113f'; ctx.fillRect(1, -4, 4, 8)
      ctx.fillStyle = '#7a4fae'; ctx.fillRect(-6, -1.7, 7, 3.4)
      ctx.restore()
    }
    const slash = g.attackFlash && g.attackFlash.type === 'slash' && g.attackFlash.timer > 0 ? g.attackFlash : null
    if (slash) {
      // fast crossing X-slash: blades snap from a wide guard to crossed + thrust, then back
      const p = 1 - slash.timer / slash.maxTimer
      const tri = p < 0.5 ? p / 0.5 : 1 - (p - 0.5) / 0.5          // 0→1→0
      const open = 1.08, cross = -0.30
      // one symmetric pose at a given sweep value e (0 wide .. 1 crossed)
      const pose = (e: number, alpha: number, glow: number) => {
        const ang = open + (cross - open) * e
        const reach = 24 + e * 22
        const pyA = -7 + e * 6, pyB = 7 - e * 6
        ctx.globalAlpha = alpha
        drawFang(4, pyA, ang, reach, hw ? '#FFF' : '#9B59B6', glow)   // upper fang
        drawFang(4, pyB, -ang, reach, hw ? '#FFF' : '#8E44AD', glow)  // lower fang (mirror)
      }
      // motion-blur ghosts trailing the strike
      for (let i = 3; i >= 1; i--) pose(Math.max(0, tri - i * 0.18), 0.10 * (4 - i), 4)
      // crossing swoosh arcs
      if (tri > 0.15) {
        ctx.globalAlpha = tri * 0.7; ctx.strokeStyle = 'rgba(190,140,255,0.9)'; ctx.lineWidth = 2.5
        ctx.shadowColor = '#8E44AD'; ctx.shadowBlur = 14
        ctx.beginPath(); ctx.arc(4, 0, 40, -open, -cross); ctx.stroke()
        ctx.beginPath(); ctx.arc(4, 0, 40, cross, open); ctx.stroke()
      }
      // main blades
      pose(tri, 1, 12)
      // bright crossing spark at the apex of the strike
      if (tri > 0.55) {
        const sp = (tri - 0.55) / 0.45
        ctx.globalAlpha = sp; ctx.fillStyle = '#EBD2FF'; ctx.shadowColor = '#C39BD3'; ctx.shadowBlur = 22
        ctx.beginPath(); ctx.arc(40, 0, 3.5 + sp * 4, 0, Math.PI * 2); ctx.fill()
        ctx.strokeStyle = `rgba(235,210,255,${sp})`; ctx.lineWidth = 2
        for (let k = 0; k < 4; k++) { const a = k * Math.PI / 2 + 0.4; ctx.beginPath(); ctx.moveTo(40, 0); ctx.lineTo(40 + Math.cos(a) * (8 + sp * 8), Math.sin(a) * (8 + sp * 8)); ctx.stroke() }
      }
      ctx.globalAlpha = 1
    } else {
      // idle ready-guard with a subtle breathing bob
      const bob = Math.sin(t * 4) * 1.2
      drawFang(6, -8 + bob, 0.34, 26, hw ? '#FFF' : '#9B59B6', 10)
      drawFang(6, 8 - bob, -0.34, 26, hw ? '#FFF' : '#8E44AD', 10)
    }
  } else if (wid === 'sword') {
    // ── STARTER SWORD — steel blade with a sweeping crescent slash ──
    const drawBlade = (rot: number, len: number, alpha: number, glow: number) => {
      ctx.save(); ctx.rotate(rot); ctx.globalAlpha = alpha
      ctx.shadowColor = '#E74C3C'; ctx.shadowBlur = glow
      const grad = ctx.createLinearGradient(10, 0, len, 0)
      grad.addColorStop(0, hw ? '#FFF' : '#AEB8C4'); grad.addColorStop(0.5, hw ? '#FFF' : '#D8E0EA'); grad.addColorStop(1, hw ? '#FFF' : '#F2F6FB')
      ctx.fillStyle = grad
      ctx.beginPath(); ctx.moveTo(9, -3.6); ctx.lineTo(len - 8, -2.6); ctx.lineTo(len, 0); ctx.lineTo(len - 8, 2.6); ctx.lineTo(9, 3.6); ctx.closePath(); ctx.fill()
      ctx.strokeStyle = 'rgba(255,255,255,0.85)'; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(10, -1.3); ctx.lineTo(len - 5, 0); ctx.stroke()
      // crossguard
      ctx.fillStyle = hw ? '#FFF' : '#7a1d12'; ctx.fillRect(5, -8, 5, 16)
      ctx.fillStyle = hw ? '#FFF' : '#E74C3C'; ctx.fillRect(5, -8, 2.5, 16)
      // grip + pommel
      ctx.strokeStyle = '#3a1510'; ctx.lineWidth = 4; ctx.lineCap = 'round'; ctx.beginPath(); ctx.moveTo(-1, 0); ctx.lineTo(5, 0); ctx.stroke()
      ctx.fillStyle = hw ? '#FFF' : '#C0392B'; ctx.beginPath(); ctx.arc(-2, 0, 3.4, 0, Math.PI * 2); ctx.fill()
      ctx.lineCap = 'butt'; ctx.restore()
    }
    const slash = g.attackFlash && g.attackFlash.type === 'slash' && g.attackFlash.timer > 0 ? g.attackFlash : null
    if (slash) {
      const p = 1 - slash.timer / slash.maxTimer
      const e = p < 0.5 ? 2 * p * p : 1 - Math.pow(-2 * p + 2, 2) / 2   // ease, fast through the middle
      const startR = -1.15, endR = 1.2, rot = startR + (endR - startR) * e
      const len = 54, r0 = 16, r1 = len + 8
      // crescent slash trail from start angle to current
      ctx.save()
      ctx.globalAlpha = (1 - Math.abs(e - 0.5) * 1.2) * 0.65
      ctx.fillStyle = 'rgba(255,120,90,0.5)'; ctx.shadowColor = '#E74C3C'; ctx.shadowBlur = 18
      ctx.beginPath(); ctx.arc(0, 0, r1, startR, rot); ctx.arc(0, 0, r0, rot, startR, true); ctx.closePath(); ctx.fill()
      // bright leading edge of the crescent
      ctx.globalAlpha = 1 - Math.abs(e - 0.5); ctx.strokeStyle = 'rgba(255,238,205,0.95)'; ctx.lineWidth = 3
      ctx.beginPath(); ctx.arc(0, 0, r1, rot - 0.28, rot); ctx.stroke()
      ctx.restore()
      // motion-blur ghost blades
      for (let i = 3; i >= 1; i--) drawBlade(startR + (endR - startR) * Math.max(0, e - i * 0.12), len, 0.10 * (4 - i), 5)
      // main blade
      drawBlade(rot, len, 1, 14)
      // contact spark as the edge passes mid-swing
      if (e > 0.42 && e < 0.72) {
        const spv = 1 - Math.abs(e - 0.57) / 0.15
        ctx.globalAlpha = Math.max(0, spv); ctx.fillStyle = '#FFE3B0'; ctx.shadowColor = '#FFAA66'; ctx.shadowBlur = 20
        ctx.beginPath(); ctx.arc(Math.cos(rot) * len * 0.82, Math.sin(rot) * len * 0.82, 4 + spv * 4, 0, Math.PI * 2); ctx.fill()
      }
      ctx.globalAlpha = 1
    } else {
      drawBlade(0.5 + Math.sin(t * 3.5) * 0.05, 52, 1, 12)   // idle ready stance
    }
  } else if (wid === 'greatsword') {
    // ── MASSIVE Drake Greatsword — heavy wind-up into an explosive overhead cleave ──
    const drawBig = (rot: number, alpha: number, glow: number) => {
      ctx.save(); ctx.rotate(rot); ctx.globalAlpha = alpha
      ctx.shadowColor = '#E67E22'; ctx.shadowBlur = glow
      ctx.strokeStyle = hw ? '#FFF' : '#3A2410'; ctx.lineWidth = 7; ctx.lineCap = 'round'
      ctx.beginPath(); ctx.moveTo(-2, 0); ctx.lineTo(18, 0); ctx.stroke()
      ctx.fillStyle = hw ? '#FFF' : '#8A6510'; ctx.beginPath(); ctx.arc(-4, 0, 5, 0, Math.PI * 2); ctx.fill()
      ctx.fillStyle = hw ? '#FFF' : '#8A6510'; ctx.fillRect(16, -20, 8, 40)
      ctx.fillStyle = hw ? '#FFF' : '#C8881E'; ctx.fillRect(16, -20, 4, 40)
      const bladeGrad = ctx.createLinearGradient(24, 0, 118, 0)
      bladeGrad.addColorStop(0, hw ? '#FFF' : '#C0651A'); bladeGrad.addColorStop(0.5, hw ? '#FFF' : '#E67E22'); bladeGrad.addColorStop(1, hw ? '#FFF' : '#F6B24A')
      ctx.fillStyle = bladeGrad
      ctx.beginPath(); ctx.moveTo(24, -17); ctx.lineTo(104, -12); ctx.lineTo(122, 0); ctx.lineTo(104, 12); ctx.lineTo(24, 17); ctx.closePath(); ctx.fill()
      ctx.strokeStyle = hw ? '#EEE' : 'rgba(120,50,0,0.6)'; ctx.lineWidth = 3; ctx.beginPath(); ctx.moveTo(26, 0); ctx.lineTo(106, 0); ctx.stroke()
      ctx.strokeStyle = hw ? '#FFF' : 'rgba(255,210,120,0.85)'; ctx.lineWidth = 2
      ctx.beginPath(); ctx.moveTo(24, -17); ctx.lineTo(104, -12); ctx.lineTo(122, 0); ctx.stroke()
      ctx.beginPath(); ctx.moveTo(24, 17); ctx.lineTo(104, 12); ctx.lineTo(122, 0); ctx.stroke()
      ctx.lineCap = 'butt'; ctx.restore()
    }
    const slash = g.attackFlash && g.attackFlash.type === 'greatslash' && g.attackFlash.timer > 0 ? g.attackFlash : null
    const half = 1.3, backR = -half - 0.55   // raised/wound-up angle
    if (slash) {
      const p = 1 - slash.timer / slash.maxTimer
      let rot: number, cleave: number
      if (p < 0.34) { rot = -half + (backR - -half) * (p / 0.34); cleave = 0 }   // slow heavy wind-up overhead
      else { const e = (p - 0.34) / 0.66; cleave = 1 - Math.pow(1 - e, 2.4); rot = backR + cleave * (2 * half + 0.55) }   // explosive cleave across
      // huge crescent slash trail during the cleave
      if (cleave > 0.02) {
        const r0 = 22, r1 = 128
        ctx.save()
        ctx.globalAlpha = Math.min(1, cleave * 1.4) * 0.5
        const tg = ctx.createRadialGradient(0, 0, r0, 0, 0, r1)
        tg.addColorStop(0, 'rgba(255,140,40,0)'); tg.addColorStop(1, 'rgba(255,160,60,0.7)')
        ctx.fillStyle = tg; ctx.shadowColor = '#FF7A1A'; ctx.shadowBlur = 26
        ctx.beginPath(); ctx.arc(0, 0, r1, backR, rot); ctx.arc(0, 0, r0, rot, backR, true); ctx.closePath(); ctx.fill()
        ctx.globalAlpha = Math.min(1, cleave * 1.6); ctx.strokeStyle = 'rgba(255,240,200,0.95)'; ctx.lineWidth = 5
        ctx.beginPath(); ctx.arc(0, 0, r1, rot - 0.34, rot); ctx.stroke()
        ctx.restore()
      }
      // motion-blur ghost blades trailing the cleave
      for (let i = 3; i >= 1; i--) { const grot = rot - i * 0.26 * cleave; if (grot > backR - 0.05) drawBig(grot, 0.10 * (4 - i), 8) }
      drawBig(rot, 1, 26)
      // impact flash at the blade tip as the cleave bottoms out
      if (cleave > 0.72) {
        const sv = (cleave - 0.72) / 0.28
        ctx.globalAlpha = sv; ctx.fillStyle = '#FFE3B0'; ctx.shadowColor = '#FF9A33'; ctx.shadowBlur = 26
        ctx.beginPath(); ctx.arc(Math.cos(rot) * 120, Math.sin(rot) * 120, 6 + sv * 8, 0, Math.PI * 2); ctx.fill()
      }
      ctx.globalAlpha = 1
    } else {
      drawBig(-0.18 + Math.sin(t * 2.0) * 0.05, 1, 16)   // idle: shouldered, slow heavy bob
    }
  } else if (wid === 'thunder_sword') {
    // ── THUNDER BLADE — crackling electric slash; charges + discharges a bolt on the 3rd hit ──
    const lp = 0.5 + 0.5 * Math.sin(t * 10)
    const drawTBlade = (rot: number, alpha: number, glow: number, charged: boolean) => {
      ctx.save(); ctx.rotate(rot); ctx.globalAlpha = alpha
      ctx.shadowColor = charged ? '#FFFFFF' : '#F1C40F'; ctx.shadowBlur = glow
      const len = 50
      const grad = ctx.createLinearGradient(8, 0, len, 0)
      grad.addColorStop(0, hw ? '#FFF' : '#C8A81E'); grad.addColorStop(0.6, hw ? '#FFF' : (charged ? '#FFF7C0' : '#F1C40F')); grad.addColorStop(1, hw ? '#FFF' : '#FFF7C0')
      ctx.fillStyle = grad
      ctx.beginPath(); ctx.moveTo(8, -3); ctx.lineTo(len - 6, -2.2); ctx.lineTo(len, 0); ctx.lineTo(len - 6, 2.2); ctx.lineTo(8, 3); ctx.closePath(); ctx.fill()
      // crossguard + grip
      ctx.fillStyle = hw ? '#FFF' : '#5A4410'; ctx.fillRect(4, -7, 4, 14)
      ctx.strokeStyle = '#2a2008'; ctx.lineWidth = 4; ctx.lineCap = 'round'; ctx.beginPath(); ctx.moveTo(-2, 0); ctx.lineTo(4, 0); ctx.stroke(); ctx.lineCap = 'butt'
      // crackling arcs hugging the blade
      ctx.strokeStyle = charged ? 'rgba(255,255,255,0.9)' : `rgba(255,240,150,${0.5 + lp * 0.4})`
      ctx.lineWidth = charged ? 2 : 1.3; ctx.shadowColor = charged ? '#FFFFFF' : '#FFEE66'; ctx.shadowBlur = charged ? 14 : 8
      for (let s = 0; s < 2; s++) {
        ctx.beginPath(); ctx.moveTo(10, 0)
        for (let k = 1; k <= 4; k++) { const f = k / 4; ctx.lineTo(10 + (len - 12) * f, Math.sin(t * 30 + k * 2.1 + s * 3) * (3 + (charged ? 2 : 0))) }
        ctx.stroke()
      }
      ctx.restore()
    }
    const slash = g.attackFlash && g.attackFlash.type === 'slash' && g.attackFlash.timer > 0 ? g.attackFlash : null
    if (slash) {
      const procNow = !!(g.meleeHit && g.meleeHit.proc)
      const p = 1 - slash.timer / slash.maxTimer
      const e = p < 0.5 ? 2 * p * p : 1 - Math.pow(-2 * p + 2, 2) / 2
      const startR = -1.1, endR = 1.15, rot = startR + (endR - startR) * e
      const r0 = 14, r1 = 58
      // electric crescent trail
      ctx.save(); ctx.globalAlpha = (1 - Math.abs(e - 0.5) * 1.2) * 0.7
      ctx.fillStyle = procNow ? 'rgba(255,255,255,0.55)' : 'rgba(255,235,120,0.5)'; ctx.shadowColor = procNow ? '#FFFFFF' : '#F1C40F'; ctx.shadowBlur = 18
      ctx.beginPath(); ctx.arc(0, 0, r1, startR, rot); ctx.arc(0, 0, r0, rot, startR, true); ctx.closePath(); ctx.fill()
      ctx.restore()
      // jagged lightning along the leading edge
      ctx.save(); ctx.globalAlpha = 1 - Math.abs(e - 0.5)
      ctx.strokeStyle = procNow ? '#FFFFFF' : '#FFF080'; ctx.lineWidth = procNow ? 3 : 2; ctx.shadowColor = procNow ? '#FFFFFF' : '#FFEE66'; ctx.shadowBlur = procNow ? 20 : 12
      ctx.beginPath()
      for (let k = 0; k <= 5; k++) { const a = startR + (rot - startR) * (k / 5); const rr = r1 + (k % 2 === 0 ? 4 : -4) + Math.sin(t * 40 + k) * (procNow ? 5 : 3); const px = Math.cos(a) * rr, py = Math.sin(a) * rr; if (k === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py) }
      ctx.stroke(); ctx.restore()
      // motion-blur ghost blades
      for (let i = 3; i >= 1; i--) drawTBlade(startR + (endR - startR) * Math.max(0, e - i * 0.11), 0.10 * (4 - i), 5, false)
      drawTBlade(rot, 1, procNow ? 22 : 14, procNow)
      // proc swing: a big forked bolt discharges down the blade mid-swing
      if (procNow && e > 0.38 && e < 0.82) {
        const sv = 1 - Math.abs(e - 0.6) / 0.22
        ctx.save(); ctx.globalAlpha = Math.max(0, sv); ctx.rotate(rot)
        ctx.strokeStyle = '#FFFFFF'; ctx.lineWidth = 3; ctx.shadowColor = '#AEE4FF'; ctx.shadowBlur = 24
        ctx.beginPath(); ctx.moveTo(6, 0)
        for (let k = 1; k <= 5; k++) ctx.lineTo(6 + 44 * (k / 5), Math.sin(t * 60 + k * 2) * 6)
        ctx.stroke()
        ctx.fillStyle = '#FFFFFF'; ctx.shadowBlur = 28; ctx.beginPath(); ctx.arc(52, 0, 4 + sv * 5, 0, Math.PI * 2); ctx.fill()
        ctx.restore()
      }
      ctx.globalAlpha = 1
    } else {
      const willProc = (g.player.gearHitCount % 3) === 2
      drawTBlade(0.45 + Math.sin(t * 3.5) * 0.05, 1, willProc ? 18 : 12, willProc)
      if (willProc) {   // charged orb at the tip, ready to discharge
        ctx.save(); ctx.rotate(0.45 + Math.sin(t * 3.5) * 0.05); ctx.globalAlpha = 0.55 + 0.45 * Math.sin(t * 12)
        ctx.fillStyle = '#FFFFFF'; ctx.shadowColor = '#AEE4FF'; ctx.shadowBlur = 18
        ctx.beginPath(); ctx.arc(52, 0, 3.5, 0, Math.PI * 2); ctx.fill(); ctx.restore()
      }
    }
  } else if (wid === 'fire_staff') {
    // ── FIRE STAFF — a living flame churns at the tip, swelling as it charges and erupting on cast ──
    const cd = (wpn.atkCd || 0.64) * 0.78   // matches the Fire Staff's faster cast cadence
    const fp = 0.6 + 0.4 * Math.sin(t * 8)
    const flick = 0.78 + 0.22 * Math.sin(t * 23 + Math.sin(t * 7) * 2)   // fast fire flicker
    const draw = clamp(1 - p.atkTimer / cd, 0, 1)                 // 0 just-cast -> 1 charged
    const release = clamp((p.atkTimer - (cd - 0.16)) / 0.16, 0, 1) // 1 right after a cast
    const ox = 53                                                  // orb centre x
    // ── carry the staff HORIZONTALLY across the body (held in both hands), not aimed like a spear ──
    ctx.save()
    const fl = Math.cos(facing) < 0 ? -1 : 1
    ctx.rotate(-facing); ctx.scale(fl, 1); ctx.translate(-22, 8)
    { const ac = hw ? '#FFF' : (armour === 'ember' ? '#a93226' : armour === 'web' ? '#4A235A' : armour === 'feather' ? '#cfd8e6' : '#9C7B4F')
      ctx.strokeStyle = ac; ctx.lineWidth = 4; ctx.lineCap = 'round'
      ctx.beginPath(); ctx.moveTo(22, -8); ctx.lineTo(10, 1); ctx.stroke()
      ctx.beginPath(); ctx.moveTo(22, -8); ctx.lineTo(30, 1); ctx.stroke()
      ctx.fillStyle = hw ? '#FFF' : '#E8B98C'; ctx.beginPath(); ctx.arc(10, 1, 2.7, 0, Math.PI * 2); ctx.arc(30, 1, 2.7, 0, Math.PI * 2); ctx.fill()
      ctx.lineCap = 'butt' }
    // ── ornate charred shaft ──
    ctx.shadowColor = '#FF4500'; ctx.shadowBlur = 8
    ctx.strokeStyle = hw ? '#FFF' : '#4A1E00'; ctx.lineWidth = 5; ctx.lineCap = 'round'
    ctx.beginPath(); ctx.moveTo(-3, 0); ctx.lineTo(43, 0); ctx.stroke()
    ctx.strokeStyle = hw ? '#EEE' : '#7A3A10'; ctx.lineWidth = 1.6; ctx.beginPath(); ctx.moveTo(0, -1); ctx.lineTo(42, -1); ctx.stroke()
    // glowing ember crack running up the wood — brightens with charge
    ctx.strokeStyle = `rgba(255,${90 + Math.round(fp * 90 + draw * 40)},0,${0.5 + 0.45 * fp})`; ctx.lineWidth = 1.2; ctx.shadowColor = '#FF6A1A'; ctx.shadowBlur = 6 + draw * 6
    ctx.beginPath(); ctx.moveTo(8, 0); ctx.lineTo(14, -1.5); ctx.lineTo(20, 0.5); ctx.lineTo(27, -1.2); ctx.lineTo(34, 0.4); ctx.stroke(); ctx.shadowBlur = 8
    // leather grip wrap near the base
    ctx.strokeStyle = hw ? '#FFF' : '#2a1606'; ctx.lineWidth = 5.5; ctx.beginPath(); ctx.moveTo(2, 0); ctx.lineTo(16, 0); ctx.stroke()
    ctx.strokeStyle = hw ? '#DDD' : '#160a03'; ctx.lineWidth = 1; for (let i = 0; i < 5; i++) { const gx = 3 + i * 3; ctx.beginPath(); ctx.moveTo(gx, -3); ctx.lineTo(gx + 2, 3); ctx.stroke() }
    // brass bands
    ctx.strokeStyle = hw ? '#FFF' : '#C8881E'; ctx.lineWidth = 3; ctx.beginPath(); ctx.moveTo(22, -3.2); ctx.lineTo(22, 3.2); ctx.moveTo(40, -3.5); ctx.lineTo(40, 3.5); ctx.stroke()
    // pommel counterweight
    ctx.fillStyle = hw ? '#FFF' : '#8a4a10'; ctx.beginPath(); ctx.arc(-5, 0, 3.6, 0, Math.PI * 2); ctx.fill()
    // brass claw head cradling the orb
    ctx.strokeStyle = hw ? '#FFF' : '#9a5a14'; ctx.lineWidth = 2.6; ctx.lineCap = 'round'
    ctx.beginPath(); ctx.moveTo(43, -2); ctx.quadraticCurveTo(50, -10, 58, -4); ctx.stroke()
    ctx.beginPath(); ctx.moveTo(43, 2); ctx.quadraticCurveTo(50, 10, 58, 4); ctx.stroke()
    ctx.beginPath(); ctx.moveTo(44, 0); ctx.lineTo(49, 0); ctx.stroke(); ctx.lineCap = 'butt'
    // ── the fire itself (additive, glowing) ──
    ctx.save(); ctx.globalCompositeOperation = 'lighter'
    const orbR = (4 + draw * 5.5 + release * 5) * flick
    // outer heat haze
    ctx.shadowColor = '#FF3000'; ctx.shadowBlur = 22 + draw * 18 + release * 16
    const halo = ctx.createRadialGradient(ox, 0, 0, ox, 0, orbR + 13)
    halo.addColorStop(0, 'rgba(255,200,90,0.55)'); halo.addColorStop(0.5, 'rgba(255,90,10,0.30)'); halo.addColorStop(1, 'rgba(200,30,0,0)')
    ctx.fillStyle = halo; ctx.beginPath(); ctx.arc(ox, 0, (orbR + 13) * fp, 0, Math.PI * 2); ctx.fill()
    // leaping flame tongues (teardrop plumes) that lick outward, longer when charged
    const tongues = 5 + Math.round(draw * 4)
    for (let i = 0; i < tongues; i++) {
      const a = t * 4.5 + i * (Math.PI * 2 / tongues) + Math.sin(t * 6 + i) * 0.3
      const len = orbR * (1.3 + 0.7 * Math.abs(Math.sin(t * 9 + i * 1.7))) + draw * 3
      const bx = ox + Math.cos(a) * orbR * 0.5, by = Math.sin(a) * orbR * 0.5
      const tx = ox + Math.cos(a) * (orbR + len), ty = Math.sin(a) * (orbR + len)
      const pxp = -Math.sin(a) * orbR * 0.32, pyp = Math.cos(a) * orbR * 0.32
      const tg = ctx.createLinearGradient(bx, by, tx, ty)
      tg.addColorStop(0, 'rgba(255,225,120,0.9)'); tg.addColorStop(0.6, 'rgba(255,110,20,0.6)'); tg.addColorStop(1, 'rgba(255,40,0,0)')
      ctx.fillStyle = tg; ctx.beginPath(); ctx.moveTo(bx + pxp, by + pyp); ctx.quadraticCurveTo(ox + Math.cos(a) * orbR, Math.sin(a) * orbR, tx, ty); ctx.quadraticCurveTo(ox + Math.cos(a) * orbR, Math.sin(a) * orbR, bx - pxp, by - pyp); ctx.closePath(); ctx.fill()
    }
    // molten core orb
    const og = ctx.createRadialGradient(ox, 0, 0, ox, 0, orbR + 5)
    og.addColorStop(0, '#FFFFFF'); og.addColorStop(0.35, '#FFE07A'); og.addColorStop(0.7, release > 0 ? '#FFB02A' : '#FF7A1A'); og.addColorStop(1, 'rgba(255,50,0,0)')
    ctx.fillStyle = og; ctx.beginPath(); ctx.arc(ox, 0, orbR + 2, 0, Math.PI * 2); ctx.fill()
    ctx.fillStyle = '#FFFFFF'; ctx.beginPath(); ctx.arc(ox, 0, orbR * 0.4, 0, Math.PI * 2); ctx.fill()
    // rising embers shedding off the flame
    for (let i = 0; i < 4 + Math.round(draw * 3); i++) {
      const ph = (t * 1.4 + i * 0.37) % 1
      const ex = ox + Math.sin(t * 5 + i * 2) * (3 + i), ey = -ph * (12 + draw * 10)
      ctx.fillStyle = `rgba(255,${160 + Math.round(ph * 80)},40,${(1 - ph) * 0.85})`
      ctx.beginPath(); ctx.arc(ex, ey, (1 - ph) * 2 + 0.5, 0, Math.PI * 2); ctx.fill()
    }
    // cast eruption — a bright burst bloom right after firing
    if (release > 0) { ctx.shadowColor = '#FFB02A'; ctx.shadowBlur = 30; ctx.globalAlpha = release; ctx.fillStyle = '#FFE8A0'; ctx.beginPath(); ctx.arc(ox + 4, 0, 7 + (1 - release) * 14, 0, Math.PI * 2); ctx.fill(); ctx.globalAlpha = 1 }
    ctx.restore()
    ctx.restore()   // end across-body carry frame
  } else if (wid === 'staff') {
    // ── STARTER STAFF — gathers arcane energy at the tip, soft flare on cast (calmer than fire) ──
    const ap = 0.6 + 0.4 * Math.sin(t * 7)
    const cd = wpn.atkCd || 0.64
    const draw = clamp(1 - p.atkTimer / cd, 0, 1)
    const release = clamp((p.atkTimer - (cd - 0.16)) / 0.16, 0, 1)
    // ── carry the staff HORIZONTALLY across the body (held in both hands), not aimed like a spear ──
    ctx.save()
    const fl = Math.cos(facing) < 0 ? -1 : 1
    ctx.rotate(-facing); ctx.scale(fl, 1); ctx.translate(-22, 8)
    { const ac = hw ? '#FFF' : (armour === 'ember' ? '#a93226' : armour === 'web' ? '#4A235A' : armour === 'feather' ? '#cfd8e6' : '#9C7B4F')
      ctx.strokeStyle = ac; ctx.lineWidth = 4; ctx.lineCap = 'round'
      ctx.beginPath(); ctx.moveTo(22, -8); ctx.lineTo(10, 1); ctx.stroke()
      ctx.beginPath(); ctx.moveTo(22, -8); ctx.lineTo(30, 1); ctx.stroke()
      ctx.fillStyle = hw ? '#FFF' : '#E8B98C'; ctx.beginPath(); ctx.arc(10, 1, 2.7, 0, Math.PI * 2); ctx.arc(30, 1, 2.7, 0, Math.PI * 2); ctx.fill()
      ctx.lineCap = 'butt' }
    // ── ornate arcane shaft ──
    ctx.shadowColor = '#9B59B6'; ctx.shadowBlur = 8
    ctx.strokeStyle = hw ? '#FFF' : '#3A1D49'; ctx.lineWidth = 5; ctx.lineCap = 'round'
    ctx.beginPath(); ctx.moveTo(-3, 0); ctx.lineTo(44, 0); ctx.stroke()
    ctx.strokeStyle = hw ? '#EEE' : '#5E2E73'; ctx.lineWidth = 1.6; ctx.beginPath(); ctx.moveTo(0, -1); ctx.lineTo(43, -1); ctx.stroke()
    // leather grip wrap near the base
    ctx.strokeStyle = hw ? '#FFF' : '#241030'; ctx.lineWidth = 5.5; ctx.beginPath(); ctx.moveTo(2, 0); ctx.lineTo(16, 0); ctx.stroke()
    ctx.strokeStyle = hw ? '#DDD' : '#160a20'; ctx.lineWidth = 1; for (let i = 0; i < 5; i++) { const gx = 3 + i * 3; ctx.beginPath(); ctx.moveTo(gx, -3); ctx.lineTo(gx + 2, 3); ctx.stroke() }
    // silver bands
    ctx.strokeStyle = hw ? '#FFF' : '#B0A8C0'; ctx.lineWidth = 3; ctx.beginPath(); ctx.moveTo(23, -3.2); ctx.lineTo(23, 3.2); ctx.moveTo(41, -3.5); ctx.lineTo(41, 3.5); ctx.stroke()
    // pommel gem
    ctx.fillStyle = hw ? '#FFF' : '#6C3483'; ctx.beginPath(); ctx.arc(-5, 0, 3.3, 0, Math.PI * 2); ctx.fill()
    // silver prongs cradling the orb
    ctx.strokeStyle = hw ? '#FFF' : '#9E86B8'; ctx.lineWidth = 2.4; ctx.lineCap = 'round'
    ctx.beginPath(); ctx.moveTo(44, -2); ctx.quadraticCurveTo(51, -9, 58, -3); ctx.stroke()
    ctx.beginPath(); ctx.moveTo(44, 2); ctx.quadraticCurveTo(51, 9, 58, 3); ctx.stroke()
    ctx.beginPath(); ctx.moveTo(45, 0); ctx.lineTo(50, 0); ctx.stroke(); ctx.lineCap = 'butt'
    // arcane orb at the tip — grows with charge
    const orbR = 3.5 + draw * 4 + release * 3
    ctx.shadowColor = '#CE9EE8'; ctx.shadowBlur = 12 + draw * 10
    const og = ctx.createRadialGradient(53, 0, 0, 53, 0, orbR + 4)
    og.addColorStop(0, '#F4ECFF'); og.addColorStop(0.45, '#9B59B6'); og.addColorStop(1, 'rgba(123,46,160,0)')
    ctx.fillStyle = og; ctx.beginPath(); ctx.arc(53, 0, (orbR + 4) * (0.85 + ap * 0.15), 0, Math.PI * 2); ctx.fill()
    ctx.fillStyle = '#FFFFFF'; ctx.beginPath(); ctx.arc(53, 0, orbR * 0.4, 0, Math.PI * 2); ctx.fill()
    // a couple of orbiting sparkles (fewer than the fire staff)
    const sp = 2 + Math.round(draw * 2)
    ctx.fillStyle = `rgba(220,170,255,${0.5 + draw * 0.4})`
    for (let i = 0; i < sp; i++) { const a = t * 4 + i * (Math.PI * 2 / sp), rr = orbR + 3 + Math.sin(t * 6 + i) * 1.5; ctx.beginPath(); ctx.arc(53 + Math.cos(a) * rr, Math.sin(a) * rr, 1.4, 0, Math.PI * 2); ctx.fill() }
    // modest release flare
    if (release > 0) { ctx.save(); ctx.globalAlpha = release; ctx.fillStyle = '#E8D0FF'; ctx.shadowColor = '#CE9EE8'; ctx.shadowBlur = 16; ctx.beginPath(); ctx.arc(56, 0, 4 + (1 - release) * 7, 0, Math.PI * 2); ctx.fill(); ctx.restore() }
    ctx.restore()   // end across-body carry frame
  } else if (wid === 'venom_bow') {
    // ── VENOM BOW — organic thorned bow that drips toxin; nocks, draws and looses a venom arrow ──
    const hum = 0.5 + 0.5 * Math.sin(t * 6)
    const bx = 16, limb = 19
    const draw = clamp(1 - p.atkTimer / 0.44, 0, 1)
    const release = clamp((p.atkTimer - 0.30) / 0.14, 0, 1)
    const drawD = 3 + draw * 16, charge = draw, nockX = bx - drawD
    const col = hw ? '#FFF' : '#8E44AD'
    // thorned limbs (recurve, with barbs)
    ctx.shadowColor = '#7D3C98'; ctx.shadowBlur = 10 + hum * 6; ctx.strokeStyle = col; ctx.lineWidth = 3.2; ctx.lineCap = 'round'
    ctx.beginPath(); ctx.moveTo(9, 0); ctx.quadraticCurveTo(bx + 6, -limb * 0.5, bx, -limb); ctx.moveTo(9, 0); ctx.quadraticCurveTo(bx + 6, limb * 0.5, bx, limb); ctx.stroke()
    // barbs along the limbs
    ctx.lineWidth = 1.6; ctx.strokeStyle = hw ? '#FFF' : '#6A2C84'
    for (const sd of [-1, 1]) for (let k = 1; k <= 3; k++) { const yy = sd * limb * (k / 3.4); const xx = bx + 5 - 5 * (k / 3.4); ctx.beginPath(); ctx.moveTo(xx, yy); ctx.lineTo(xx + 5, yy + sd * 4); ctx.stroke() }
    // grip
    ctx.lineCap = 'round'; ctx.strokeStyle = hw ? '#FFF' : '#3a1d49'; ctx.lineWidth = 5; ctx.beginPath(); ctx.moveTo(8, -5); ctx.lineTo(8, 5); ctx.stroke(); ctx.lineCap = 'butt'
    // sickly green-purple string
    ctx.strokeStyle = `rgba(170,210,90,${0.7 + hum * 0.3})`; ctx.lineWidth = 1.6; ctx.shadowColor = '#9ACD00'; ctx.shadowBlur = 6
    ctx.beginPath(); ctx.moveTo(bx, -limb); ctx.lineTo(nockX, 0); ctx.lineTo(bx, limb); ctx.stroke()
    // venom dripping from the limbs (idle + drawn)
    for (const sd of [-1, 1]) { const dy = sd * limb + Math.sin(t * 3 + sd) * 2 + 4 + charge * 3; ctx.fillStyle = `rgba(140,200,20,${0.4 + 0.3 * Math.sin(t * 4 + sd)})`; ctx.beginPath(); ctx.ellipse(bx - 1, dy, 1.8, 3, 0, 0, Math.PI * 2); ctx.fill() }
    // nocked venom arrow, drawn back
    if (charge > 0.25 && release < 0.4) {
      ctx.save(); ctx.globalAlpha = Math.min(1, charge * 1.3)
      ctx.strokeStyle = '#7D3C98'; ctx.lineWidth = 2.3; ctx.shadowColor = '#8E44AD'; ctx.shadowBlur = 10
      const aLen = 26; ctx.beginPath(); ctx.moveTo(nockX, 0); ctx.lineTo(nockX + aLen, 0); ctx.stroke()
      ctx.fillStyle = '#9ACD00'; ctx.shadowColor = '#7FBA00'; ctx.shadowBlur = 12
      ctx.beginPath(); ctx.moveTo(nockX + aLen + 4, 0); ctx.lineTo(nockX + aLen - 4, -4); ctx.lineTo(nockX + aLen - 1, 0); ctx.lineTo(nockX + aLen - 4, 4); ctx.closePath(); ctx.fill()
      ctx.restore()
    }
    // toxic glob gathering at the nock
    if (charge > 0.45) {
      ctx.save(); ctx.globalAlpha = (charge - 0.45) / 0.55; ctx.fillStyle = '#B6E61A'; ctx.shadowColor = '#7FBA00'; ctx.shadowBlur = 14
      ctx.beginPath(); ctx.arc(nockX, 0, 2 + charge * 3, 0, Math.PI * 2); ctx.fill(); ctx.restore()
    }
    // release: venom splash burst + arrow streak
    if (release > 0) {
      ctx.save(); ctx.globalAlpha = release; ctx.strokeStyle = '#B6E61A'; ctx.lineWidth = 2.6; ctx.shadowColor = '#7FBA00'; ctx.shadowBlur = 16
      ctx.beginPath(); ctx.moveTo(bx, 0); ctx.lineTo(bx + 28 + (1 - release) * 46, 0); ctx.stroke()
      for (let k = 0; k < 6; k++) { const a = k * 1.05 + 0.2; ctx.fillStyle = `rgba(150,205,0,${release})`; ctx.beginPath(); ctx.arc(bx + Math.cos(a) * 11, Math.sin(a) * 11, 2, 0, Math.PI * 2); ctx.fill() }
      ctx.restore()
    }
  } else if (wid === 'storm_bow') {
    // ── STORM BOW — recurve storm bow that nocks, draws, and releases a lightning arrow ──
    const hum = 0.5 + 0.5 * Math.sin(t * 9)
    const bx = 16, limb = 20
    // draw cycle from the attack cooldown: 0 just-fired (relaxed) -> 1 fully drawn (ready)
    const draw = clamp(1 - p.atkTimer / 0.44, 0, 1)
    const release = clamp((p.atkTimer - 0.30) / 0.14, 0, 1)   // 1 right after a shot -> 0
    const drawD = 3 + draw * 16, charge = draw, nockX = bx - drawD
    const col = hw ? '#FFF' : '#5fe0ff'
    // recurve limbs
    ctx.shadowColor = '#00CCFF'; ctx.shadowBlur = 12 + hum * 8; ctx.strokeStyle = col; ctx.lineWidth = 3; ctx.lineCap = 'round'
    ctx.beginPath(); ctx.moveTo(9, 0); ctx.quadraticCurveTo(bx + 5, -limb * 0.55, bx, -limb); ctx.moveTo(9, 0); ctx.quadraticCurveTo(bx + 5, limb * 0.55, bx, limb); ctx.stroke()
    ctx.lineWidth = 2.4; ctx.beginPath(); ctx.moveTo(bx, -limb); ctx.quadraticCurveTo(bx - 5, -limb - 4, bx - 8, -limb - 1); ctx.moveTo(bx, limb); ctx.quadraticCurveTo(bx - 5, limb + 4, bx - 8, limb + 1); ctx.stroke()
    // grip
    ctx.strokeStyle = hw ? '#FFF' : '#14323f'; ctx.lineWidth = 5; ctx.beginPath(); ctx.moveTo(8, -5); ctx.lineTo(8, 5); ctx.stroke(); ctx.lineCap = 'butt'
    // lightning crackle across the limbs while charged
    if (charge > 0.35) {
      ctx.strokeStyle = `rgba(170,240,255,${charge * 0.75})`; ctx.lineWidth = 1.3; ctx.shadowColor = '#AEE4FF'; ctx.shadowBlur = 10
      ctx.beginPath(); ctx.moveTo(bx, -limb); for (let k = 1; k <= 5; k++) ctx.lineTo(bx - 4 + Math.sin(t * 40 + k * 2) * 4 * charge, -limb + 2 * limb * (k / 5)); ctx.stroke()
    }
    // electric string (V when drawn)
    ctx.strokeStyle = `rgba(220,250,255,${0.7 + hum * 0.3})`; ctx.lineWidth = 1.6; ctx.shadowColor = '#CFF6FF'; ctx.shadowBlur = 8
    ctx.beginPath(); ctx.moveTo(bx, -limb); ctx.lineTo(nockX, 0); ctx.lineTo(bx, limb); ctx.stroke()
    // nocked lightning arrow, drawn back with the string
    if (charge > 0.25 && release < 0.4) {
      ctx.save(); ctx.globalAlpha = Math.min(1, charge * 1.3)
      ctx.strokeStyle = '#EAFBFF'; ctx.lineWidth = 2.3; ctx.shadowColor = '#5fe0ff'; ctx.shadowBlur = 12
      const aLen = 26
      ctx.beginPath(); ctx.moveTo(nockX, 0); ctx.lineTo(nockX + aLen * 0.35, -3); ctx.lineTo(nockX + aLen * 0.62, 2.5); ctx.lineTo(nockX + aLen, 0); ctx.stroke()
      ctx.fillStyle = '#FFFFFF'; ctx.beginPath(); ctx.moveTo(nockX + aLen, 0); ctx.lineTo(nockX + aLen - 6, -4); ctx.lineTo(nockX + aLen - 6, 4); ctx.closePath(); ctx.fill(); ctx.restore()
    }
    // charge orb gathering at the nock
    if (charge > 0.45) {
      ctx.save(); ctx.globalAlpha = (charge - 0.45) / 0.55; ctx.fillStyle = '#FFFFFF'; ctx.shadowColor = '#AEE4FF'; ctx.shadowBlur = 16
      ctx.beginPath(); ctx.arc(nockX, 0, 2 + charge * 3, 0, Math.PI * 2); ctx.fill(); ctx.restore()
    }
    // release: forward streak + spark burst
    if (release > 0) {
      ctx.save(); ctx.globalAlpha = release; ctx.strokeStyle = '#FFFFFF'; ctx.lineWidth = 3; ctx.shadowColor = '#5fe0ff'; ctx.shadowBlur = 20
      ctx.beginPath(); ctx.moveTo(bx, 0); ctx.lineTo(bx + 32 + (1 - release) * 50, 0); ctx.stroke()
      for (let k = 0; k < 5; k++) { const a = k * 1.25 + 0.3; ctx.beginPath(); ctx.moveTo(bx, 0); ctx.lineTo(bx + Math.cos(a) * 12, Math.sin(a) * 12); ctx.stroke() }
      ctx.restore()
    }
  } else if (wid === 'bow') {
    // ── STARTER BOW — simple wooden recurve that nocks, draws and looses an arrow ──
    const hum = 0.5 + 0.5 * Math.sin(t * 5)
    const bx = 15, limb = 18
    const draw = clamp(1 - p.atkTimer / 0.44, 0, 1)
    const release = clamp((p.atkTimer - 0.30) / 0.14, 0, 1)
    const drawD = 3 + draw * 15, charge = draw, nockX = bx - drawD
    // wooden limbs
    ctx.shadowColor = '#27AE60'; ctx.shadowBlur = 8; ctx.strokeStyle = hw ? '#FFF' : '#8B5A2B'; ctx.lineWidth = 3.2; ctx.lineCap = 'round'
    ctx.beginPath(); ctx.moveTo(9, 0); ctx.quadraticCurveTo(bx + 5, -limb * 0.55, bx, -limb); ctx.moveTo(9, 0); ctx.quadraticCurveTo(bx + 5, limb * 0.55, bx, limb); ctx.stroke()
    // green limb-tip wraps
    ctx.strokeStyle = hw ? '#FFF' : '#2ECC71'; ctx.lineWidth = 2.2; ctx.beginPath(); ctx.moveTo(bx, -limb); ctx.lineTo(bx - 3, -limb + 4); ctx.moveTo(bx, limb); ctx.lineTo(bx - 3, limb - 4); ctx.stroke()
    // grip
    ctx.strokeStyle = hw ? '#FFF' : '#5a3a1a'; ctx.lineWidth = 5; ctx.beginPath(); ctx.moveTo(8, -4); ctx.lineTo(8, 4); ctx.stroke(); ctx.lineCap = 'butt'
    // string
    ctx.strokeStyle = `rgba(210,255,225,${0.7 + hum * 0.3})`; ctx.lineWidth = 1.4; ctx.shadowColor = '#A9DFBF'; ctx.shadowBlur = 5
    ctx.beginPath(); ctx.moveTo(bx, -limb); ctx.lineTo(nockX, 0); ctx.lineTo(bx, limb); ctx.stroke()
    // nocked wooden arrow, drawn back
    if (charge > 0.25 && release < 0.4) {
      ctx.save(); ctx.globalAlpha = Math.min(1, charge * 1.3)
      ctx.strokeStyle = '#caa472'; ctx.lineWidth = 2; ctx.shadowColor = '#27AE60'; ctx.shadowBlur = 6
      ctx.beginPath(); ctx.moveTo(nockX, 0); ctx.lineTo(nockX + 26, 0); ctx.stroke()
      ctx.fillStyle = '#E8F8F0'; ctx.shadowColor = '#A9DFBF'; ctx.shadowBlur = 8
      ctx.beginPath(); ctx.moveTo(nockX + 30, 0); ctx.lineTo(nockX + 24, -3.5); ctx.lineTo(nockX + 24, 3.5); ctx.closePath(); ctx.fill(); ctx.restore()
    }
    // release: string twang + arrow streak
    if (release > 0) {
      ctx.save(); ctx.globalAlpha = release; ctx.strokeStyle = '#D5FFE6'; ctx.lineWidth = 2; ctx.shadowColor = '#2ECC71'; ctx.shadowBlur = 12
      ctx.beginPath(); ctx.moveTo(bx, 0); ctx.lineTo(bx + 26 + (1 - release) * 40, 0); ctx.stroke(); ctx.restore()
    }
  } else {
    ctx.strokeStyle='#5A5040'; ctx.lineWidth=3; ctx.beginPath(); ctx.moveTo(14,0); ctx.lineTo(38,0); ctx.stroke()
    ctx.fillStyle=hw?'#FFF':'#8A8070'; ctx.beginPath(); ctx.moveTo(36,-4); ctx.lineTo(44,0); ctx.lineTo(36,4); ctx.closePath(); ctx.fill()
    ctx.strokeStyle='rgba(180,160,130,0.4)'; ctx.lineWidth=1; ctx.beginPath(); ctx.moveTo(16,-9); ctx.lineTo(16,9); ctx.stroke()
  }
  ctx.restore()
  ctx.restore()
}

function renderTelegraph(ctx: CanvasRenderingContext2D, g: GS, bossId: BossId, t: number) {
  const atk = g.bossAttack; if (!atk || atk.active) return
  const progress = atk.elapsed/atk.telegraphTime, pulse = 0.4+0.6*progress, b = g.boss
  const bossDef = BOSS_DEFS[bossId]
  const BIG = ['king_blow','rampart_break','crown_slam','royal_lance','scepter_rain','king_charge','m_power','m_rain','m_slam','m_charge','m_whirl','m_bolt','m_surge','m_meteor','soul_lance','grave_ring','soul_rain','warden_cleave','axe_chop','axe_whirl','axe_leap','axe_throw','axe_quake','soul_pyre','warden_charge','reap_sweep','boulder_barrage','avalanche','ground_pound','fist_slam','fissure','golem_charge','rock_hail','boulder_roll','lip_crush','spider_leap','venom_burst','fire_line','flame_wave','fire_breath','lava_puddle','lightning_barrage','lava_barrage','thunderstorm','talon_dive','fireball','tail_slam','dive_bomb','spider_charge','magma_geyser','thunder_cross','gale_ring','venom_geyser','web_burst','web_spiral','fire_sweep','storm_rings'].includes(atk.type)
  const dCol = bossId===0 ? '180,112,224' : bossId===1 ? '255,122,26' : bossId===4 ? '217,160,90' : bossId===5 ? '165,139,255' : bossId===6 ? '255,214,120' : bossId===7 ? '255,110,90' : '95,230,255'
  ctx.save()
  // ── boss charge-up aura (every telegraph): pulsing ring that fills as the attack nears ──
  {
    const cr = bossDef.size + 14 + Math.sin(t*16)*3
    ctx.save()
    ctx.strokeStyle = `rgba(${dCol},${0.25+0.5*progress})`; ctx.lineWidth = 2.5 + progress*3
    ctx.shadowColor = `rgba(${dCol},0.9)`; ctx.shadowBlur = (BIG?22:12)*pulse
    ctx.beginPath(); ctx.arc(b.pos.x, b.pos.y, cr, -Math.PI/2, -Math.PI/2 + Math.PI*2*progress); ctx.stroke()
    // gathering energy sparks spiralling into the boss
    ctx.shadowBlur = 0
    const sparks = BIG ? 5 : 3
    for (let i=0;i<sparks;i++) {
      const sa = t*6 + i*(Math.PI*2/sparks), sd = cr + 30 - progress*38
      ctx.fillStyle = `rgba(${dCol},${0.5+0.4*Math.sin(t*9+i)})`
      ctx.beginPath(); ctx.arc(b.pos.x+Math.cos(sa)*sd, b.pos.y+Math.sin(sa)*sd, BIG?3.2:2.2, 0, Math.PI*2); ctx.fill()
    }
    // floating warning mark above the boss for dangerous attacks
    if (BIG) {
      ctx.globalAlpha = 0.45+0.55*Math.abs(Math.sin(t*9))
      ctx.fillStyle = `rgba(${dCol},1)`; ctx.shadowColor=`rgba(${dCol},1)`; ctx.shadowBlur=12
      ctx.font = 'bold 30px "Press Start 2P", monospace'; ctx.textAlign='center'
      ctx.fillText('!', b.pos.x, b.pos.y - bossDef.size - 22)
    }
    ctx.restore()
  }
  if (atk.type==='venom_spit'||atk.type==='ember_barrage'||atk.type==='fireball'||atk.type==='wind_blade'||atk.type==='fire_fan'||atk.type==='rock_spray'||atk.type==='axe_quake') {
    const count=atk.data.count??3, baseA=atk.data.angle??0
    const spread=atk.type==='fireball'?0.16:atk.type==='wind_blade'?0.20:atk.type==='fire_fan'?0.27:atk.type==='rock_spray'?0.22:atk.type==='axe_quake'?0.3:0.28
    for (let i=0;i<count;i++) { const a=baseA+(i-(count-1)/2)*spread; ctx.strokeStyle=`rgba(${dCol},${pulse})`; ctx.lineWidth=atk.type==='fireball'?3:2; ctx.setLineDash([6,4]); ctx.shadowColor=`rgba(${dCol},0.7)`; ctx.shadowBlur=8*pulse; ctx.beginPath(); ctx.moveTo(b.pos.x,b.pos.y); ctx.lineTo(b.pos.x+Math.cos(a)*520,b.pos.y+Math.sin(a)*520); ctx.stroke(); ctx.setLineDash([]); ctx.shadowBlur=0 }
  } else if (atk.type==='web_shot'||atk.type==='talon_dive') {
    const a=atk.data.angle??0; ctx.strokeStyle=`rgba(255,100,200,${pulse})`; ctx.lineWidth=2; ctx.setLineDash([6,4]); ctx.beginPath(); ctx.moveTo(b.pos.x,b.pos.y); ctx.lineTo(b.pos.x+Math.cos(a)*600,b.pos.y+Math.sin(a)*600); ctx.stroke(); ctx.setLineDash([])
  } else if (atk.type==='leg_sweep'||atk.type==='tail_swipe'||atk.type==='wind_buffet'||atk.type==='fire_breath'||atk.type==='fire_sweep'||atk.type==='fist_slam'||atk.type==='warden_cleave'||atk.type==='king_blow'||atk.type==='axe_chop'||atk.type==='reap_sweep') {
    const angle=atk.data.angle??0, half=(atk.data.coneAngle??Math.PI)/2, range=atk.data.coneRange??150
    // base cone outline + a sweep that fills toward the edge as it nears firing
    ctx.fillStyle=`rgba(${dCol},${pulse*0.16})`; ctx.strokeStyle=`rgba(${dCol},${pulse*0.8})`; ctx.lineWidth=2
    ctx.shadowColor=`rgba(${dCol},0.8)`; ctx.shadowBlur=10*pulse
    ctx.beginPath(); ctx.moveTo(b.pos.x,b.pos.y); ctx.arc(b.pos.x,b.pos.y,range,angle-half,angle+half); ctx.closePath(); ctx.fill(); ctx.stroke()
    ctx.shadowBlur=0
    ctx.fillStyle=`rgba(${dCol},${0.30+0.4*progress})`
    ctx.beginPath(); ctx.moveTo(b.pos.x,b.pos.y); ctx.arc(b.pos.x,b.pos.y,range*progress,angle-half,angle+half); ctx.closePath(); ctx.fill()
    // directional chevrons down the cone centre
    ctx.strokeStyle=`rgba(${dCol},${pulse})`; ctx.lineWidth=3
    for (let k=1;k<=3;k++){ const cd=range*(k/3.6); const cx=b.pos.x+Math.cos(angle)*cd, cy=b.pos.y+Math.sin(angle)*cd
      ctx.beginPath(); ctx.moveTo(cx+Math.cos(angle+2.5)*12,cy+Math.sin(angle+2.5)*12); ctx.lineTo(cx,cy); ctx.lineTo(cx+Math.cos(angle-2.5)*12,cy+Math.sin(angle-2.5)*12); ctx.stroke() }
  } else if (atk.type==='spider_leap'||atk.type==='lightning_strike'||atk.type==='stomp'||atk.type==='tail_slam'||atk.type==='dive_bomb'||atk.type==='ground_pound'||atk.type==='grave_ring'||atk.type==='rampart_break'||atk.type==='crown_slam'||atk.type==='m_slam'||atk.type==='m_surge'||atk.type==='m_meteor'||atk.type==='axe_leap'||atk.type==='axe_whirl') {
    const target=atk.data.targetPos!, r=atk.data.radius??(atk.type==='stomp'?155:120)
    // filling ground indicator — the fill reaches the edge exactly when the attack lands
    ctx.fillStyle=`rgba(${dCol},${0.12+0.10*pulse})`; ctx.beginPath(); ctx.arc(target.x,target.y,r,0,Math.PI*2); ctx.fill()
    ctx.fillStyle=`rgba(${dCol},${0.32})`; ctx.beginPath(); ctx.arc(target.x,target.y,r*progress,0,Math.PI*2); ctx.fill()
    ctx.strokeStyle=`rgba(${dCol},${0.5+0.5*pulse})`; ctx.lineWidth=2.5+progress*2.5; ctx.shadowColor=`rgba(${dCol},0.9)`; ctx.shadowBlur=12*pulse
    ctx.beginPath(); ctx.arc(target.x,target.y,r,0,Math.PI*2); ctx.stroke(); ctx.shadowBlur=0
  } else if (atk.type==='venom_burst') {
    const r=atk.data.radius??180
    ctx.fillStyle=`rgba(90,20,130,${0.10+pulse*0.14})`; ctx.beginPath(); ctx.arc(b.pos.x,b.pos.y,r,0,Math.PI*2); ctx.fill()
    ctx.fillStyle=`rgba(142,68,173,0.28)`; ctx.beginPath(); ctx.arc(b.pos.x,b.pos.y,r*progress,0,Math.PI*2); ctx.fill()
    ctx.strokeStyle=`rgba(142,68,173,${pulse})`; ctx.lineWidth=3+progress*3; ctx.beginPath(); ctx.arc(b.pos.x,b.pos.y,r,0,Math.PI*2); ctx.stroke()
  } else if (atk.type==='web_spray') {
    const count=atk.data.count??7, baseA=Math.atan2((atk.data.targetPos?.y??b.pos.y)-b.pos.y,(atk.data.targetPos?.x??b.pos.x)-b.pos.x)
    for (let i=0;i<count;i++) { const a=baseA+(i-(count-1)/2)*0.38; ctx.strokeStyle=`rgba(180,80,255,${pulse*0.75})`; ctx.lineWidth=1.8; ctx.setLineDash([5,5]); ctx.shadowColor='#8E44AD'; ctx.shadowBlur=8*pulse; ctx.beginPath(); ctx.moveTo(b.pos.x,b.pos.y); ctx.lineTo(b.pos.x+Math.cos(a)*520,b.pos.y+Math.sin(a)*520); ctx.stroke(); ctx.setLineDash([]) }
  } else if (atk.type==='fire_line') {
    const lineA=atk.data.angle??0, len=850
    ctx.save()
    ctx.shadowColor='#FF6600'; ctx.shadowBlur=30*pulse
    ctx.strokeStyle=`rgba(255,${100+Math.round(progress*80)},0,${pulse*0.85})`; ctx.lineWidth=10+progress*14
    ctx.beginPath(); ctx.moveTo(b.pos.x-Math.cos(lineA)*len,b.pos.y-Math.sin(lineA)*len); ctx.lineTo(b.pos.x+Math.cos(lineA)*len,b.pos.y+Math.sin(lineA)*len); ctx.stroke()
    ctx.globalAlpha=0.18*pulse; ctx.strokeStyle='#FFAA00'; ctx.lineWidth=32+progress*20
    ctx.beginPath(); ctx.moveTo(b.pos.x-Math.cos(lineA)*len,b.pos.y-Math.sin(lineA)*len); ctx.lineTo(b.pos.x+Math.cos(lineA)*len,b.pos.y+Math.sin(lineA)*len); ctx.stroke()
    ctx.restore()
  } else if (atk.type==='lightning_barrage'||atk.type==='lava_barrage') {
    ctx.strokeStyle=`rgba(${dCol},${pulse*0.9})`; ctx.lineWidth=2+progress*2; ctx.shadowColor=`rgba(${dCol},1)`; ctx.shadowBlur=16*pulse
    ctx.setLineDash([8,4]); ctx.beginPath(); ctx.arc(b.pos.x,b.pos.y,80*(0.5+0.5*progress),0,Math.PI*2); ctx.stroke(); ctx.setLineDash([])
    ctx.fillStyle=`rgba(${dCol},${pulse*0.12})`; ctx.beginPath(); ctx.arc(b.pos.x,b.pos.y,80,0,Math.PI*2); ctx.fill()
  } else if (atk.type==='web_wall') {
    const lineA=atk.data.angle??0, len=760
    ctx.save(); ctx.shadowColor='#8E44AD'; ctx.shadowBlur=16*pulse
    ctx.strokeStyle=`rgba(${dCol},${pulse*0.85})`; ctx.lineWidth=8+progress*10; ctx.setLineDash([14,8])
    ctx.beginPath(); ctx.moveTo(b.pos.x-Math.cos(lineA)*len,b.pos.y-Math.sin(lineA)*len); ctx.lineTo(b.pos.x+Math.cos(lineA)*len,b.pos.y+Math.sin(lineA)*len); ctx.stroke(); ctx.setLineDash([])
    ctx.restore()
  } else if (atk.type==='boulder_barrage'||atk.type==='avalanche'||atk.type==='soul_rain'||atk.type==='scepter_rain'||atk.type==='m_rain'||atk.type==='soul_pyre') {
    // landing circles: a falling-rock shadow grows in each as it nears
    const r=atk.data.radius??70
    for (const tg of atk.data.targets??[]) {
      ctx.fillStyle=`rgba(${dCol},${0.10+0.12*pulse})`; ctx.beginPath(); ctx.arc(tg.x,tg.y,r,0,Math.PI*2); ctx.fill()
      ctx.fillStyle='rgba(0,0,0,0.35)'; ctx.beginPath(); ctx.arc(tg.x,tg.y,r*0.85*progress,0,Math.PI*2); ctx.fill()
      ctx.strokeStyle=`rgba(${dCol},${0.5+0.5*pulse})`; ctx.lineWidth=2.5+progress*2; ctx.shadowColor=`rgba(${dCol},0.9)`; ctx.shadowBlur=10*pulse
      ctx.beginPath(); ctx.arc(tg.x,tg.y,r,0,Math.PI*2); ctx.stroke(); ctx.shadowBlur=0
      if (atk.type==='boulder_barrage') { ctx.strokeStyle=`rgba(${dCol},${pulse})`; ctx.lineWidth=2; ctx.beginPath(); ctx.moveTo(tg.x-10,tg.y); ctx.lineTo(tg.x+10,tg.y); ctx.moveTo(tg.x,tg.y-10); ctx.lineTo(tg.x,tg.y+10); ctx.stroke() }
    }
  } else if (atk.type==='fissure'||atk.type==='soul_lance'||atk.type==='royal_lance'||atk.type==='m_power'||atk.type==='m_bolt'||atk.type==='axe_throw') {
    // the rift's path: a jagged band racing out from his fists
    const a0=atk.data.angle??0, len=atk.type==='axe_throw'?(atk.data.coneRange??720):950, hw=atk.type==='axe_throw'?46:54, dx=Math.cos(a0), dy=Math.sin(a0), px2=-dy*hw, py2=dx*hw
    ctx.save(); ctx.fillStyle=`rgba(${dCol},${0.10+0.14*pulse})`
    ctx.beginPath(); ctx.moveTo(b.pos.x+px2,b.pos.y+py2); ctx.lineTo(b.pos.x+dx*len+px2,b.pos.y+dy*len+py2); ctx.lineTo(b.pos.x+dx*len-px2,b.pos.y+dy*len-py2); ctx.lineTo(b.pos.x-px2,b.pos.y-py2); ctx.closePath(); ctx.fill()
    ctx.strokeStyle=`rgba(255,190,110,${0.6+0.4*pulse})`; ctx.lineWidth=2+progress*4; ctx.shadowColor='#ff8a1a'; ctx.shadowBlur=14*pulse
    ctx.beginPath(); for (let k=0;k<=24;k++){ const dd=len*progress*(k/24), j=Math.sin(k*1.9)*10; const x=b.pos.x+dx*dd-dy*j, y=b.pos.y+dy*dd+dx*j; if(k===0) ctx.moveTo(x,y); else ctx.lineTo(x,y) } ctx.stroke()
    ctx.restore()
  } else if (atk.type==='spider_charge'||atk.type==='golem_charge'||atk.type==='king_charge'||atk.type==='m_charge'||atk.type==='warden_charge') {
    const a=atk.data.angle??0, len=atk.type==='golem_charge'?440:atk.type==='king_charge'?470:atk.type==='m_charge'?380:atk.type==='warden_charge'?520:360, halfW=(atk.type==='golem_charge'||atk.type==='king_charge'||atk.type==='warden_charge')?bossDef.size*0.85:atk.type==='m_charge'?34:70
    const ex=b.pos.x+Math.cos(a)*len, ey=b.pos.y+Math.sin(a)*len
    const px2=-Math.sin(a)*halfW, py2=Math.cos(a)*halfW
    ctx.save(); ctx.shadowColor=`rgba(${dCol},0.8)`; ctx.shadowBlur=12*pulse
    ctx.fillStyle=`rgba(${dCol},${0.12+pulse*0.18})`
    ctx.beginPath(); ctx.moveTo(b.pos.x+px2,b.pos.y+py2); ctx.lineTo(ex+px2,ey+py2); ctx.lineTo(ex-px2,ey-py2); ctx.lineTo(b.pos.x-px2,b.pos.y-py2); ctx.closePath(); ctx.fill()
    ctx.strokeStyle=`rgba(${dCol},${pulse})`; ctx.lineWidth=3
    for (let k=1;k<=3;k++){ const cd=len*(k/3.6); const cx=b.pos.x+Math.cos(a)*cd, cy=b.pos.y+Math.sin(a)*cd; ctx.beginPath(); ctx.moveTo(cx+Math.cos(a+2.5)*14,cy+Math.sin(a+2.5)*14); ctx.lineTo(cx,cy); ctx.lineTo(cx+Math.cos(a-2.5)*14,cy+Math.sin(a-2.5)*14); ctx.stroke() }
    ctx.restore()
  } else if (atk.type==='magma_geyser'||atk.type==='venom_geyser') {
    // ring of eruptions — danger band, safe centre
    const target=atk.data.targetPos!, r=atk.data.radius??122
    ctx.save(); ctx.shadowColor=`rgba(${dCol},1)`; ctx.shadowBlur=14*pulse
    ctx.strokeStyle=`rgba(${dCol},${0.5+0.5*pulse})`; ctx.lineWidth=4+progress*4
    ctx.beginPath(); ctx.arc(target.x,target.y,r,0,Math.PI*2); ctx.stroke()
    ctx.fillStyle=`rgba(${dCol},${0.10+0.12*pulse})`; ctx.beginPath(); ctx.arc(target.x,target.y,r+22,0,Math.PI*2); ctx.arc(target.x,target.y,r-22,0,Math.PI*2,true); ctx.fill()
    for (let i=0;i<11;i++){ const a=i/11*Math.PI*2; ctx.fillStyle=`rgba(${dCol},${pulse})`; ctx.beginPath(); ctx.arc(target.x+Math.cos(a)*r,target.y+Math.sin(a)*r,3+progress*3,0,Math.PI*2); ctx.fill() }
    ctx.restore()
  } else if (atk.type==='thunder_cross') {
    // two perpendicular lightning lines through the boss
    const a0=atk.data.angle??0, len=780
    ctx.save(); ctx.shadowColor='#00EEFF'; ctx.shadowBlur=18*pulse
    ctx.strokeStyle=`rgba(120,235,255,${pulse*0.9})`; ctx.lineWidth=6+progress*8; ctx.setLineDash([16,8])
    for (const la of [a0, a0+Math.PI/2]) { ctx.beginPath(); ctx.moveTo(b.pos.x-Math.cos(la)*len,b.pos.y-Math.sin(la)*len); ctx.lineTo(b.pos.x+Math.cos(la)*len,b.pos.y+Math.sin(la)*len); ctx.stroke() }
    ctx.setLineDash([]); ctx.restore()
  } else if (atk.type==='boulder_roll') {
    // the lanes the boulders will take: stand in a gap (or behind a stone)
    const len=atk.data.len??1500
    ctx.save()
    for (const ln of atk.data.lanes??[]) {
      const dx=Math.cos(ln.a), dy=Math.sin(ln.a), px=-dy*46, py=dx*46
      ctx.fillStyle=`rgba(${dCol},${0.10+0.14*pulse})`
      ctx.beginPath(); ctx.moveTo(ln.o.x+px,ln.o.y+py); ctx.lineTo(ln.o.x+dx*len+px,ln.o.y+dy*len+py); ctx.lineTo(ln.o.x+dx*len-px,ln.o.y+dy*len-py); ctx.lineTo(ln.o.x-px,ln.o.y-py); ctx.closePath(); ctx.fill()
      ctx.strokeStyle=`rgba(${dCol},${0.55+0.35*pulse})`; ctx.lineWidth=2.5; ctx.setLineDash([16,10])
      for (const sd of [-1,1]) { ctx.beginPath(); ctx.moveTo(ln.o.x+px*sd,ln.o.y+py*sd); ctx.lineTo(ln.o.x+dx*len+px*sd,ln.o.y+dy*len+py*sd); ctx.stroke() }
      ctx.setLineDash([]); ctx.strokeStyle=`rgba(${dCol},${pulse})`; ctx.lineWidth=3
      for (let k=0;k<6;k++){ const cd=((k+progress*1.5)%6)*len/6, cx=ln.o.x+dx*cd, cy=ln.o.y+dy*cd; ctx.beginPath(); ctx.moveTo(cx+Math.cos(ln.a+2.5)*14,cy+Math.sin(ln.a+2.5)*14); ctx.lineTo(cx,cy); ctx.lineTo(cx+Math.cos(ln.a-2.5)*14,cy+Math.sin(ln.a-2.5)*14); ctx.stroke() }
      // a swelling boulder where it will burst out
      ctx.fillStyle=`rgba(${dCol},${0.25+0.4*progress})`; ctx.beginPath(); ctx.arc(ln.o.x,ln.o.y,40*progress,0,Math.PI*2); ctx.fill()
    }
    ctx.restore()
  } else if (atk.type==='lip_crush' && g.golem) {
    // the stretch of ground beside the chasm that is about to crumble
    const c=atk.data.count??0, L=atk.data.coneRange??230, D=atk.data.radius??160
    const q0=golemLip(g,c-L,0), q1=golemLip(g,c+L,0), q2=golemLip(g,c+L,D), q3=golemLip(g,c-L,D)
    ctx.save()
    ctx.beginPath(); ctx.moveTo(q0.x,q0.y); ctx.lineTo(q1.x,q1.y); ctx.lineTo(q2.x,q2.y); ctx.lineTo(q3.x,q3.y); ctx.closePath()
    ctx.fillStyle=`rgba(${dCol},${0.12+0.14*pulse})`; ctx.fill()
    ctx.strokeStyle=`rgba(${dCol},${0.6+0.4*pulse})`; ctx.lineWidth=3; ctx.setLineDash([14,9]); ctx.shadowColor=`rgba(${dCol},0.8)`; ctx.shadowBlur=10*pulse; ctx.stroke(); ctx.setLineDash([]); ctx.shadowBlur=0
    // cracks racing back from the edge as it nears falling
    ctx.strokeStyle=`rgba(20,12,6,${0.5+0.4*progress})`; ctx.lineWidth=2.5
    for (let i=0;i<7;i++){ const u=c-L+(i+0.5)*(2*L/7), a0=golemLip(g,u,0), a1=golemLip(g,u+Math.sin(i*2.3)*40,D*progress); ctx.beginPath(); ctx.moveTo(a0.x,a0.y); ctx.lineTo(a1.x,a1.y); ctx.stroke() }
    ctx.restore()
  } else if (atk.type==='gale_ring'||atk.type==='rock_hail'||atk.type==='web_burst'||atk.type==='web_spiral'||atk.type==='storm_rings'||atk.type==='m_whirl') {
    // expanding ring warning around the boss (radial burst incoming)
    ctx.save(); ctx.shadowColor=`rgba(${dCol},1)`; ctx.shadowBlur=12*pulse
    ctx.strokeStyle=`rgba(${dCol},${pulse})`; ctx.lineWidth=2.5+progress*2
    ctx.beginPath(); ctx.arc(b.pos.x,b.pos.y,40+progress*120,0,Math.PI*2); ctx.stroke()
    ctx.strokeStyle=`rgba(${dCol},${pulse*0.5})`; ctx.lineWidth=1.5
    ctx.beginPath(); ctx.arc(b.pos.x,b.pos.y,40+progress*60,0,Math.PI*2); ctx.stroke()
    ctx.restore()
  }
  void t
  ctx.restore()
}

function renderHazards(ctx: CanvasRenderingContext2D, g: GS) {
  if (g.warden) for (const e of g.warden.echoes) {   // the axe is coming back: its lane glows until it lands
    const dx = Math.cos(e.a), dy = Math.sin(e.a), al = 0.25 + 0.5 * (1 - e.t / 0.9)
    ctx.save(); ctx.strokeStyle = `rgba(185,166,255,${al.toFixed(3)})`; ctx.lineWidth = 6 + 10 * (1 - e.t / 0.9); ctx.setLineDash([14, 8]); ctx.shadowColor = '#b9a6ff'; ctx.shadowBlur = 12
    ctx.beginPath(); ctx.moveTo(e.o.x, e.o.y); ctx.lineTo(e.o.x + dx * e.len, e.o.y + dy * e.len); ctx.stroke(); ctx.restore()
  }
  const ZONE_COLORS: Record<string,[string,string]> = { poison:['#8E44AD','#5D1E7A'], fire:['#FF6600','#AA2200'], lightning:['#F1C40F','#8B6914'], web:['#6C3483','#3B1560'], ice:['#9fe8ff','#3a6e9a'], quake:['#ffb347','#5a3418'], soul:['#b9a6ff','#3b2a7a'] }
  g.zones.forEach(zone => {
    const [bright,dark] = ZONE_COLORS[zone.type]??['#FFF','#888']
    const lp=zone.life/zone.maxLife, pulse=0.55+0.45*Math.sin(g.gtime*4+zone.id*1.3)
    if (zone.type === 'ice') {
      // ── frozen ground patch: frosted disc + fracture cracks + a rim of ice crystals ──
      const a = Math.min(lp * 2, 0.92), R = zone.radius, seed = zone.id * 2.39
      ctx.save()
      const fg = ctx.createRadialGradient(zone.pos.x, zone.pos.y, 0, zone.pos.x, zone.pos.y, R)
      fg.addColorStop(0, `rgba(231,247,255,${0.52 * a})`); fg.addColorStop(0.55, `rgba(159,232,255,${0.26 * a})`); fg.addColorStop(1, 'rgba(127,212,255,0)')
      ctx.fillStyle = fg; ctx.beginPath(); ctx.arc(zone.pos.x, zone.pos.y, R, 0, Math.PI * 2); ctx.fill()
      // fracture cracks radiating out (deterministic per zone)
      ctx.globalAlpha = 0.55 * a; ctx.strokeStyle = 'rgba(235,250,255,0.85)'; ctx.lineWidth = 1.4; ctx.shadowColor = '#bfeaff'; ctx.shadowBlur = 6
      for (let i = 0; i < 6; i++) { const ang = seed + i * (Math.PI * 2 / 6), r1 = R * (0.72 + 0.26 * ((i * 7 % 5) / 5))
        const mx = zone.pos.x + Math.cos(ang) * r1 * 0.55 + Math.cos(ang + 1.4) * R * 0.1, my = zone.pos.y + Math.sin(ang) * r1 * 0.55 + Math.sin(ang + 1.4) * R * 0.1
        ctx.beginPath(); ctx.moveTo(zone.pos.x + Math.cos(ang) * R * 0.1, zone.pos.y + Math.sin(ang) * R * 0.1); ctx.lineTo(mx, my); ctx.lineTo(zone.pos.x + Math.cos(ang) * r1, zone.pos.y + Math.sin(ang) * r1); ctx.stroke() }
      ctx.shadowBlur = 0
      // ring of jagged ice crystals jutting from the rim
      ctx.globalAlpha = 0.85 * a; ctx.fillStyle = '#eafaff'
      for (let i = 0; i < 9; i++) { const ang = seed * 0.5 + i * (Math.PI * 2 / 9), rr = R * 0.88
        const cx2 = zone.pos.x + Math.cos(ang) * rr, cy2 = zone.pos.y + Math.sin(ang) * rr
        const ox = Math.cos(ang), oy = Math.sin(ang), px = -oy, py = ox, h = R * (0.16 + 0.07 * ((i * 3 % 4) / 4)), wd = R * 0.05
        ctx.beginPath(); ctx.moveTo(cx2 + px * wd, cy2 + py * wd); ctx.lineTo(cx2 + ox * h, cy2 + oy * h); ctx.lineTo(cx2 - px * wd, cy2 - py * wd); ctx.closePath(); ctx.fill() }
      // faint shimmer ring
      ctx.globalAlpha = 0.4 * a * pulse; ctx.strokeStyle = '#bfeaff'; ctx.lineWidth = 1.5
      ctx.beginPath(); ctx.arc(zone.pos.x, zone.pos.y, R * (0.84 + 0.12 * pulse), 0, Math.PI * 2); ctx.stroke()
      ctx.restore(); return
    }
    ctx.save(); ctx.globalAlpha=Math.min(lp*2,0.85)*(0.7+0.3*pulse)
    const gr=ctx.createRadialGradient(zone.pos.x,zone.pos.y,0,zone.pos.x,zone.pos.y,zone.radius)
    gr.addColorStop(0,dark+'CC'); gr.addColorStop(0.6,bright+'44'); gr.addColorStop(1,bright+'00')
    ctx.fillStyle=gr; ctx.beginPath(); ctx.arc(zone.pos.x,zone.pos.y,zone.radius,0,Math.PI*2); ctx.fill()
    ctx.strokeStyle=bright; ctx.lineWidth=1.5+pulse; ctx.globalAlpha=0.55*pulse*lp
    ctx.beginPath(); ctx.arc(zone.pos.x,zone.pos.y,zone.radius*(0.85+0.15*pulse),0,Math.PI*2); ctx.stroke()
    ctx.restore()
  })
}

function renderSlowTraps(ctx: CanvasRenderingContext2D, g: GS, t: number) {
  g.slowTraps.forEach(trap => {
    const pulse = 0.5+0.5*Math.sin(t*5+trap.id)
    ctx.save(); ctx.globalAlpha=Math.min(1,trap.life*0.5)*(0.7+0.3*pulse)
    const col = trap.fromPlayer ? '#8E44AD' : '#27AE60'
    ctx.strokeStyle=col; ctx.lineWidth=2; ctx.shadowColor=col; ctx.shadowBlur=8
    ctx.setLineDash([4,4]); ctx.beginPath(); ctx.arc(trap.pos.x,trap.pos.y,20,0,Math.PI*2); ctx.stroke(); ctx.setLineDash([])
    if (trap.fromPlayer) {
      ctx.globalAlpha*=0.7
      for (let i=0;i<6;i++) { const a=i/6*Math.PI*2+pulse*0.5; ctx.beginPath(); ctx.moveTo(trap.pos.x+Math.cos(a)*14,trap.pos.y+Math.sin(a)*14); ctx.lineTo(trap.pos.x+Math.cos(a)*22,trap.pos.y+Math.sin(a)*22); ctx.stroke() }
      // counter-rotating inner rune triangle so the armed trap reads at a glance
      ctx.save(); ctx.translate(trap.pos.x,trap.pos.y); ctx.rotate(-t*1.6); ctx.globalAlpha=0.6+0.3*pulse; ctx.lineWidth=1.5
      ctx.beginPath(); for (let i=0;i<3;i++){ const a=i/3*Math.PI*2; const x=Math.cos(a)*11,y=Math.sin(a)*11; if(i===0)ctx.moveTo(x,y); else ctx.lineTo(x,y) } ctx.closePath(); ctx.stroke(); ctx.restore()
    }
    ctx.restore()
  })
}

function renderProjectiles(ctx: CanvasRenderingContext2D, g: GS, t: number) {
  void t
  g.projectiles.forEach(proj => {
    ctx.save()
    if (proj.trail && proj.trail.length > 1) {
      // Perf: no per-segment shadowBlur — the trail alpha tops out at 0.5 so the
      // glow was invisible, but it cost a blurred stroke per segment per projectile.
      ctx.shadowBlur = 0; ctx.strokeStyle = proj.color
      const baseW = proj.isPowerShot?8:proj.isFireball?7:proj.isFirebolt?5:3
      for (let i=1;i<proj.trail.length;i++) {
        const f = i/proj.trail.length
        ctx.globalAlpha = f*0.5; ctx.lineWidth = baseW*f
        ctx.beginPath(); ctx.moveTo(proj.trail[i-1].x,proj.trail[i-1].y); ctx.lineTo(proj.trail[i].x,proj.trail[i].y); ctx.stroke()
      }
      ctx.globalAlpha = 1
    }
    ctx.shadowColor=proj.color; ctx.shadowBlur=proj.isPowerShot?28:proj.isFireball?24:proj.isLightning?20:12
    if (proj.isPowerShot) {
      const a = Math.atan2(proj.vel.y,proj.vel.x)
      ctx.save(); ctx.translate(proj.pos.x,proj.pos.y); ctx.rotate(a)
      ctx.fillStyle=proj.color; ctx.beginPath(); ctx.moveTo(-20,-5); ctx.lineTo(10,-5); ctx.lineTo(10,-10); ctx.lineTo(24,0); ctx.lineTo(10,10); ctx.lineTo(10,5); ctx.lineTo(-20,5); ctx.closePath(); ctx.fill()
      ctx.strokeStyle='rgba(255,255,255,0.85)'; ctx.lineWidth=1; ctx.stroke(); ctx.restore()
    } else if (proj.isFireball) {
      // roaring fireball — additive flame ball, swirling petals, comet flame-trail off the tail, white-hot core
      const ang = Math.atan2(proj.vel.y, proj.vel.x)
      const fr = 0.72 + 0.28 * Math.sin(proj.life * 26)
      ctx.save(); ctx.globalCompositeOperation = 'lighter'
      // trailing flame plume streaming opposite the velocity
      ctx.save(); ctx.translate(proj.pos.x, proj.pos.y); ctx.rotate(ang)
      const plume = ctx.createLinearGradient(0, 0, -(proj.radius * 4.2), 0)
      plume.addColorStop(0, 'rgba(255,210,90,0.85)'); plume.addColorStop(0.5, 'rgba(255,90,10,0.45)'); plume.addColorStop(1, 'rgba(200,20,0,0)')
      ctx.fillStyle = plume; ctx.shadowColor = '#FF3000'; ctx.shadowBlur = 22
      const wob = Math.sin(proj.life * 30) * proj.radius * 0.3
      ctx.beginPath(); ctx.moveTo(0, -proj.radius * 0.9); ctx.quadraticCurveTo(-proj.radius * 2.2, wob, -proj.radius * 4.4, 0); ctx.quadraticCurveTo(-proj.radius * 2.2, -wob, 0, proj.radius * 0.9); ctx.closePath(); ctx.fill()
      ctx.restore()
      // heat halo
      ctx.shadowColor = '#FF3000'; ctx.shadowBlur = 30
      const fg = ctx.createRadialGradient(proj.pos.x, proj.pos.y, 0, proj.pos.x, proj.pos.y, proj.radius + 12)
      fg.addColorStop(0, '#FFFFFF'); fg.addColorStop(0.4, '#FFB838'); fg.addColorStop(0.75, '#FF5A0A'); fg.addColorStop(1, 'rgba(200,20,0,0)')
      ctx.fillStyle = fg; ctx.beginPath(); ctx.arc(proj.pos.x, proj.pos.y, (proj.radius + 12) * fr, 0, Math.PI * 2); ctx.fill()
      // counter-rotating flame petals
      ctx.save(); ctx.translate(proj.pos.x, proj.pos.y); ctx.rotate(proj.life * 6)
      ctx.fillStyle = 'rgba(255,150,30,0.8)'
      for (let s = 0; s < 6; s++) { ctx.rotate(Math.PI * 2 / 6); ctx.beginPath(); ctx.ellipse(proj.radius * 0.8, 0, proj.radius * 0.78, proj.radius * 0.32, 0, 0, Math.PI * 2); ctx.fill() }
      ctx.rotate(-proj.life * 11); ctx.fillStyle = 'rgba(255,220,120,0.6)'
      for (let s = 0; s < 5; s++) { ctx.rotate(Math.PI * 2 / 5); ctx.beginPath(); ctx.ellipse(proj.radius * 0.55, 0, proj.radius * 0.5, proj.radius * 0.22, 0, 0, Math.PI * 2); ctx.fill() }
      ctx.restore()
      // white-hot core
      ctx.fillStyle = '#FFFFFF'; ctx.beginPath(); ctx.arc(proj.pos.x, proj.pos.y, proj.radius * 0.46 * (0.9 + 0.1 * Math.sin(proj.life * 40)), 0, Math.PI * 2); ctx.fill()
      ctx.restore()
    } else if (proj.isFirebolt) {
      // darting firebolt — additive flame dart with a teardrop body, white-hot core, sparks
      const ang = Math.atan2(proj.vel.y, proj.vel.x)
      const fr = 0.7 + 0.3 * Math.sin(proj.life * 34)
      ctx.save(); ctx.globalCompositeOperation = 'lighter'; ctx.shadowColor = '#FF4500'; ctx.shadowBlur = 16
      // teardrop flame body pointing along travel
      ctx.save(); ctx.translate(proj.pos.x, proj.pos.y); ctx.rotate(ang)
      const body = ctx.createLinearGradient(proj.radius * 1.4, 0, -proj.radius * 2.6, 0)
      body.addColorStop(0, 'rgba(255,245,180,0.95)'); body.addColorStop(0.45, 'rgba(255,130,25,0.7)'); body.addColorStop(1, 'rgba(255,40,0,0)')
      const wob = Math.sin(proj.life * 36) * proj.radius * 0.28
      ctx.fillStyle = body
      ctx.beginPath(); ctx.moveTo(proj.radius * 1.5, 0); ctx.quadraticCurveTo(0, proj.radius * 0.9, -proj.radius * 2.6, wob); ctx.quadraticCurveTo(0, -proj.radius * 0.9, proj.radius * 1.5, 0); ctx.closePath(); ctx.fill()
      ctx.restore()
      // glowing halo
      const fg = ctx.createRadialGradient(proj.pos.x, proj.pos.y, 0, proj.pos.x, proj.pos.y, proj.radius + 6)
      fg.addColorStop(0, '#FFFFFF'); fg.addColorStop(0.4, '#FFC24A'); fg.addColorStop(1, 'rgba(255,40,0,0)')
      ctx.fillStyle = fg; ctx.beginPath(); ctx.arc(proj.pos.x, proj.pos.y, (proj.radius + 6) * fr, 0, Math.PI * 2); ctx.fill()
      // white-hot core
      ctx.fillStyle = '#FFFFFF'; ctx.beginPath(); ctx.arc(proj.pos.x, proj.pos.y, proj.radius * 0.42, 0, Math.PI * 2); ctx.fill()
      // flickering sparks shed around the bolt
      for (let s = 0; s < 4; s++) { const a = proj.life * 12 + s * 1.7; const rr = proj.radius * (0.8 + 0.25 * Math.sin(proj.life * 20 + s)); ctx.fillStyle = `rgba(255,${180 + s * 15},60,0.85)`; ctx.beginPath(); ctx.arc(proj.pos.x + Math.cos(a) * rr, proj.pos.y + Math.sin(a) * rr, 1.6, 0, Math.PI * 2); ctx.fill() }
      ctx.restore()
    } else if (proj.isLightning) {
      const a2=Math.atan2(proj.vel.y,proj.vel.x)
      ctx.save(); ctx.translate(proj.pos.x,proj.pos.y); ctx.rotate(a2)
      // glowing core
      ctx.fillStyle='rgba(180,245,255,0.9)'; ctx.shadowColor='#00CCFF'; ctx.shadowBlur=18
      ctx.beginPath(); ctx.arc(0,0,3.5,0,Math.PI*2); ctx.fill()
      // white-hot jagged bolt body
      ctx.strokeStyle='#FFFFFF'; ctx.lineWidth=2.4; ctx.shadowBlur=14
      ctx.beginPath(); ctx.moveTo(-12,0); ctx.lineTo(-5,-4); ctx.lineTo(2,2); ctx.lineTo(9,-3); ctx.lineTo(16,0); ctx.stroke()
      // cyan crackle strand
      ctx.strokeStyle='rgba(120,225,255,0.7)'; ctx.lineWidth=1; ctx.beginPath(); ctx.moveTo(-12,0); ctx.lineTo(-4,3); ctx.lineTo(4,-3); ctx.lineTo(16,0); ctx.stroke()
      // arrowhead
      ctx.fillStyle='#FFFFFF'; ctx.beginPath(); ctx.moveTo(16,0); ctx.lineTo(10,-4); ctx.lineTo(10,4); ctx.closePath(); ctx.fill()
      ctx.restore()
    } else if (proj.isVenom) {
      const av=Math.atan2(proj.vel.y,proj.vel.x)
      ctx.save(); ctx.translate(proj.pos.x,proj.pos.y); ctx.rotate(av)
      ctx.shadowColor='#8E44AD'; ctx.shadowBlur=12
      // purple shaft
      ctx.strokeStyle='#7D3C98'; ctx.lineWidth=2.4; ctx.beginPath(); ctx.moveTo(-12,0); ctx.lineTo(8,0); ctx.stroke()
      // fletching
      ctx.strokeStyle='#C39BD3'; ctx.lineWidth=1.5
      ctx.beginPath(); ctx.moveTo(-12,0); ctx.lineTo(-16,-3); ctx.moveTo(-12,0); ctx.lineTo(-16,3); ctx.stroke()
      // barbed venom head (toxic green)
      ctx.fillStyle='#9ACD00'; ctx.shadowColor='#7FBA00'; ctx.shadowBlur=14
      ctx.beginPath(); ctx.moveTo(16,0); ctx.lineTo(7,-5); ctx.lineTo(10,0); ctx.lineTo(7,5); ctx.closePath(); ctx.fill()
      // dripping venom glob
      ctx.fillStyle=`rgba(127,186,0,${0.6+0.4*Math.sin(proj.life*18)})`
      ctx.beginPath(); ctx.arc(11,4+Math.sin(proj.life*14)*1.5,2,0,Math.PI*2); ctx.fill()
      ctx.restore()
    } else if (proj.isArcane) {
      // glowing arcane missile — pulsing orb, white core, orbiting sparks
      const pul = 0.7 + 0.3 * Math.sin(proj.life * 22)
      ctx.shadowColor = '#9B59B6'; ctx.shadowBlur = 18
      const ag = ctx.createRadialGradient(proj.pos.x, proj.pos.y, 0, proj.pos.x, proj.pos.y, proj.radius + 4)
      ag.addColorStop(0, '#F4ECFF'); ag.addColorStop(0.45, '#C39BD3'); ag.addColorStop(1, 'rgba(123,46,160,0)')
      ctx.fillStyle = ag; ctx.beginPath(); ctx.arc(proj.pos.x, proj.pos.y, (proj.radius + 4) * pul, 0, Math.PI * 2); ctx.fill()
      ctx.fillStyle = '#FFFFFF'; ctx.beginPath(); ctx.arc(proj.pos.x, proj.pos.y, proj.radius * 0.42, 0, Math.PI * 2); ctx.fill()
      ctx.fillStyle = 'rgba(220,170,255,0.9)'
      for (let s = 0; s < 3; s++) { const a = proj.life * 7 + s * (Math.PI * 2 / 3); ctx.beginPath(); ctx.arc(proj.pos.x + Math.cos(a) * (proj.radius + 3), proj.pos.y + Math.sin(a) * (proj.radius + 3), 1.6, 0, Math.PI * 2); ctx.fill() }
    } else if (proj.isArrow) {
      const aa=Math.atan2(proj.vel.y,proj.vel.x)
      ctx.save(); ctx.translate(proj.pos.x,proj.pos.y); ctx.rotate(aa)
      ctx.shadowColor='#27AE60'; ctx.shadowBlur=8
      // wooden shaft
      ctx.strokeStyle='#caa472'; ctx.lineWidth=2; ctx.beginPath(); ctx.moveTo(-13,0); ctx.lineTo(9,0); ctx.stroke()
      // green fletching
      ctx.strokeStyle='#2ECC71'; ctx.lineWidth=1.5
      ctx.beginPath(); ctx.moveTo(-13,0); ctx.lineTo(-17,-3); ctx.moveTo(-13,0); ctx.lineTo(-17,3); ctx.moveTo(-10,0); ctx.lineTo(-14,-2.5); ctx.moveTo(-10,0); ctx.lineTo(-14,2.5); ctx.stroke()
      // steel arrowhead
      ctx.fillStyle='#E8F8F0'; ctx.shadowColor='#A9DFBF'; ctx.shadowBlur=8
      ctx.beginPath(); ctx.moveTo(15,0); ctx.lineTo(7,-3.5); ctx.lineTo(9,0); ctx.lineTo(7,3.5); ctx.closePath(); ctx.fill()
      ctx.restore()
    } else if (proj.isFeather) {
      const a4=Math.atan2(proj.vel.y,proj.vel.x)
      ctx.save(); ctx.translate(proj.pos.x,proj.pos.y); ctx.rotate(a4)
      ctx.fillStyle=proj.color
      ctx.beginPath(); ctx.moveTo(11,0); ctx.lineTo(-6,-4.5); ctx.lineTo(-3,0); ctx.lineTo(-6,4.5); ctx.closePath(); ctx.fill()
      ctx.strokeStyle='rgba(255,255,255,0.75)'; ctx.lineWidth=1; ctx.beginPath(); ctx.moveTo(11,0); ctx.lineTo(-6,0); ctx.stroke()
      ctx.restore()
    } else if (proj.isRock) {
      // tumbling chunk of quarry stone
      ctx.save(); ctx.translate(proj.pos.x,proj.pos.y); ctx.rotate(proj.life*9+proj.id)
      rockPoly(ctx,0,0,proj.radius,6,proj.id); ctx.fillStyle='#8d7658'; ctx.fill(); ctx.strokeStyle='#2e241a'; ctx.lineWidth=1.8; ctx.stroke()
      ctx.fillStyle='rgba(255,230,190,0.28)'; ctx.beginPath(); ctx.arc(-proj.radius*0.3,-proj.radius*0.3,proj.radius*0.35,0,Math.PI*2); ctx.fill()
      ctx.restore()
    } else if (proj.isIce) {
      // sharp icicle shard pointing along travel
      const ai=Math.atan2(proj.vel.y,proj.vel.x)
      ctx.save(); ctx.translate(proj.pos.x,proj.pos.y); ctx.rotate(ai)
      ctx.shadowColor='#9fe8ff'; ctx.shadowBlur=12
      const ig=ctx.createLinearGradient(-9,0,11,0); ig.addColorStop(0,'rgba(120,200,255,0.2)'); ig.addColorStop(0.5,'#bfeeff'); ig.addColorStop(1,'#ffffff')
      ctx.fillStyle=ig
      ctx.beginPath(); ctx.moveTo(11,0); ctx.lineTo(-3,-4); ctx.lineTo(-9,0); ctx.lineTo(-3,4); ctx.closePath(); ctx.fill()
      ctx.strokeStyle='rgba(255,255,255,0.9)'; ctx.lineWidth=1; ctx.beginPath(); ctx.moveTo(11,0); ctx.lineTo(-5,0); ctx.stroke()
      ctx.restore()
    } else {
      ctx.fillStyle=proj.color; ctx.beginPath(); ctx.arc(proj.pos.x,proj.pos.y,proj.radius,0,Math.PI*2); ctx.fill()
    }
    ctx.restore()
  })
}

function renderSkyArrows(ctx: CanvasRenderingContext2D, g: GS, t: number) {
  void t
  g.skyArrows.forEach(arrow => {
    if (arrow.hit) return
    if (arrow.kind === 'lantern') {
      const pr = clamp(1 - arrow.warnTimer / 0.5, 0, 1), tx = arrow.targetPos.x, ty = arrow.targetPos.y
      ctx.save(); ctx.strokeStyle = 'rgba(255,207,107,' + (0.3 + pr * 0.5).toFixed(3) + ')'; ctx.lineWidth = 2; ctx.setLineDash([6, 5])
      ctx.beginPath(); ctx.arc(tx, ty, 110, 0, Math.PI * 2); ctx.stroke(); ctx.setLineDash([])
      const ly = ty - Math.sin(pr * Math.PI) * 90 - (1 - pr) * 30
      const lg = ctx.createRadialGradient(tx, ly, 0, tx, ly, 22); lg.addColorStop(0, 'rgba(255,230,160,0.9)'); lg.addColorStop(1, 'rgba(255,207,107,0)')
      ctx.fillStyle = lg; ctx.beginPath(); ctx.arc(tx, ly, 22, 0, Math.PI * 2); ctx.fill(); ctx.fillStyle = '#fff2c0'; ctx.beginPath(); ctx.arc(tx, ly, 4.5, 0, Math.PI * 2); ctx.fill()
      ctx.restore(); return
    }
    const isMet = arrow.kind === 'meteor'
    const prog = clamp(1 - arrow.warnTimer / (isMet ? 1.2 : 1.8), 0, 1), pulse = 0.4 + 0.6 * prog
    const tx = arrow.targetPos.x, ty = arrow.targetPos.y
    ctx.save()
    if (isMet) {
      const R = 62
      // fiery danger circle that fills as impact nears
      ctx.fillStyle = `rgba(255,80,0,${0.08 + pulse * 0.12})`; ctx.beginPath(); ctx.arc(tx, ty, R, 0, Math.PI * 2); ctx.fill()
      ctx.fillStyle = 'rgba(255,120,0,0.28)'; ctx.beginPath(); ctx.arc(tx, ty, R * prog, 0, Math.PI * 2); ctx.fill()
      ctx.strokeStyle = `rgba(255,140,30,${0.5 + 0.5 * pulse})`; ctx.lineWidth = 2.5 + prog * 2.5; ctx.shadowColor = '#FF4500'; ctx.shadowBlur = 14 * pulse
      ctx.beginPath(); ctx.arc(tx, ty, R, 0, Math.PI * 2); ctx.stroke(); ctx.shadowBlur = 0
      ctx.strokeStyle = `rgba(255,160,40,${pulse * 0.5})`; ctx.lineWidth = 1.5
      ctx.beginPath(); ctx.moveTo(tx - R * 0.7, ty); ctx.lineTo(tx + R * 0.7, ty); ctx.moveTo(tx, ty - R * 0.7); ctx.lineTo(tx, ty + R * 0.7); ctx.stroke()
      // accelerating fall
      const my = ty - (1 - prog) * (1 - prog) * 540, mr = 13 + prog * 11
      ctx.strokeStyle = 'rgba(255,120,20,0.5)'; ctx.lineWidth = mr * 0.9; ctx.lineCap = 'round'; ctx.shadowColor = '#FF4500'; ctx.shadowBlur = 20
      ctx.beginPath(); ctx.moveTo(tx, my - 64); ctx.lineTo(tx, my); ctx.stroke(); ctx.lineCap = 'butt'
      const mg = ctx.createRadialGradient(tx, my, 0, tx, my, mr + 6)
      mg.addColorStop(0, '#FFF7C0'); mg.addColorStop(0.5, '#FF7A1A'); mg.addColorStop(1, 'rgba(150,20,0,0)')
      ctx.fillStyle = mg; ctx.beginPath(); ctx.arc(tx, my, mr + 6, 0, Math.PI * 2); ctx.fill()
      ctx.fillStyle = '#3a1408'; ctx.beginPath(); ctx.arc(tx, my, mr * 0.7, 0, Math.PI * 2); ctx.fill()
      ctx.fillStyle = 'rgba(255,190,60,0.85)'; ctx.beginPath(); ctx.arc(tx - mr * 0.25, my - mr * 0.25, mr * 0.28, 0, Math.PI * 2); ctx.fill()
    } else {
      const col = arrow.col ?? '#F1C40F'
      ctx.strokeStyle = hexA(col, pulse * 0.9); ctx.lineWidth = 3 + prog * 2
      ctx.shadowColor = col; ctx.shadowBlur = 14
      ctx.beginPath(); ctx.arc(tx, ty, 45 * (0.4 + 0.6 * prog), 0, Math.PI * 2); ctx.stroke()
      ctx.fillStyle = hexA(col, pulse * 0.12); ctx.beginPath(); ctx.arc(tx, ty, 45, 0, Math.PI * 2); ctx.fill()
      ctx.strokeStyle = hexA(col, pulse); ctx.lineWidth = 3
      const iy = ty - 80 + prog * 50
      ctx.beginPath(); ctx.moveTo(tx, iy); ctx.lineTo(tx, ty - 50); ctx.stroke()
      ctx.beginPath(); ctx.moveTo(tx - 10, iy + 15); ctx.lineTo(tx, iy); ctx.lineTo(tx + 10, iy + 15); ctx.stroke()
    }
    ctx.restore()
  })
}

function renderFx(ctx: CanvasRenderingContext2D, g: GS, t: number) {
  g.fx.forEach(f => {
    const prog = 1 - f.timer / f.maxTimer       // 0 -> 1
    const fade = f.timer / f.maxTimer           // 1 -> 0
    const eo = 1 - Math.pow(1 - prog, 3)        // ease-out expansion
    ctx.save(); ctx.translate(f.pos.x, f.pos.y); ctx.globalCompositeOperation = 'lighter'
    if (f.type === 'shock') {
      const r = f.radius * eo
      ctx.shadowColor = f.color; ctx.shadowBlur = 18
      ctx.globalAlpha = fade * 0.9; ctx.strokeStyle = f.color; ctx.lineWidth = 6 * fade + 1.5
      ctx.beginPath(); ctx.ellipse(0, 0, r, r * 0.42, 0, 0, Math.PI * 2); ctx.stroke()
      ctx.globalAlpha = fade; ctx.strokeStyle = '#FFFFFF'; ctx.lineWidth = 2.5 * fade
      ctx.beginPath(); ctx.ellipse(0, 0, r * 0.7, r * 0.7 * 0.42, 0, 0, Math.PI * 2); ctx.stroke()
      ctx.globalAlpha = fade * 0.55; ctx.strokeStyle = f.color; ctx.lineWidth = 2
      for (let i = 0; i < 8; i++) { const a = i / 8 * Math.PI * 2; ctx.beginPath(); ctx.moveTo(Math.cos(a) * r * 0.5, Math.sin(a) * r * 0.5 * 0.42); ctx.lineTo(Math.cos(a) * r, Math.sin(a) * r * 0.42); ctx.stroke() }
    } else if (f.type === 'nova') {
      const r = f.radius * (0.3 + 0.7 * eo)
      ctx.globalAlpha = fade
      const gr = ctx.createRadialGradient(0, 0, 0, 0, 0, r)
      gr.addColorStop(0, '#FFFFFF'); gr.addColorStop(0.4, f.color); gr.addColorStop(1, 'rgba(0,0,0,0)')
      ctx.fillStyle = gr; ctx.beginPath(); ctx.arc(0, 0, r, 0, Math.PI * 2); ctx.fill()
    } else if (f.type === 'star') {
      ctx.rotate(f.rot); ctx.globalAlpha = fade; ctx.shadowColor = f.color; ctx.shadowBlur = 16
      const reach = f.radius * (0.6 + 0.8 * eo)
      ctx.strokeStyle = f.color; ctx.lineWidth = 2.5 * fade + 1
      for (let i = 0; i < 8; i++) { const a = i / 8 * Math.PI * 2; const len = i % 2 === 0 ? reach : reach * 0.5; ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(Math.cos(a) * len, Math.sin(a) * len); ctx.stroke() }
      ctx.fillStyle = '#FFFFFF'; ctx.beginPath(); ctx.arc(0, 0, 3 * fade + 1, 0, Math.PI * 2); ctx.fill()
    } else if (f.type === 'rune') {
      ctx.globalAlpha = fade * 0.95; ctx.shadowColor = f.color; ctx.shadowBlur = 12; ctx.rotate(prog * 2.2 + t * 0.5)
      const r = f.radius * (0.7 + 0.4 * eo)
      ctx.strokeStyle = f.color; ctx.lineWidth = 2
      ctx.beginPath(); ctx.ellipse(0, 0, r, r * 0.5, 0, 0, Math.PI * 2); ctx.stroke()
      ctx.beginPath(); ctx.ellipse(0, 0, r * 0.66, r * 0.33, 0, 0, Math.PI * 2); ctx.stroke()
      ctx.lineWidth = 1.5
      for (let i = 0; i < 6; i++) { const a = i / 6 * Math.PI * 2; ctx.beginPath(); ctx.moveTo(Math.cos(a) * r * 0.66, Math.sin(a) * r * 0.33); ctx.lineTo(Math.cos(a) * r, Math.sin(a) * r * 0.5); ctx.stroke() }
    }
    ctx.restore()
  })
}

function renderParticles(ctx: CanvasRenderingContext2D, g: GS) {
  // Perf: no per-particle shadowBlur/save-restore — those are the single biggest
  // cost in the frame when hundreds of particles are alive. The tiny glow they
  // added is imperceptible; plain alpha-blended arcs look the same and run ~10x faster.
  ctx.shadowBlur = 0
  const parts = g.particles
  for (let i = 0; i < parts.length; i++) {
    const pt = parts[i]
    const a = pt.life / pt.maxLife
    ctx.globalAlpha = a
    ctx.fillStyle = pt.color
    ctx.beginPath(); ctx.arc(pt.pos.x, pt.pos.y, pt.size * a, 0, Math.PI * 2); ctx.fill()
  }
  ctx.globalAlpha = 1
}

function renderDamageNumbers(ctx: CanvasRenderingContext2D, g: GS) {
  g.damageNums.forEach(dn => {
    const prog = 1 - dn.life / dn.maxLife
    const alpha = Math.min(1, dn.life * 2.4)
    // pop: overshoot to ~1.6x at spawn, settle to 1.0 over the first 15% of life
    const scale = 1.6 - 0.6 * Math.min(1, prog / 0.15)
    // damage-gate feedback ("IMMUNE" / "TOO HIGH!") — icy, no number
    if (dn.text) {
      ctx.save(); ctx.globalAlpha = alpha; ctx.translate(dn.pos.x, dn.pos.y); ctx.scale(scale, scale)
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.font = '11px "Press Start 2P",monospace'
      ctx.lineWidth = 3; ctx.strokeStyle = 'rgba(0,0,0,0.9)'; ctx.lineJoin = 'round'; ctx.strokeText(dn.text, 0, 0)
      ctx.shadowColor = '#7fd4ff'; ctx.shadowBlur = 12; ctx.fillStyle = '#cfeeff'; ctx.fillText(dn.text, 0, 0)
      ctx.restore(); return
    }
    const txt = (dn.isPlayer ? '-' : '') + dn.val
    const sz = dn.isPlayer ? 22 : dn.crit ? 22 : 14
    const col = dn.isPlayer ? '#FF3B3B' : dn.crit ? '#FFD24A' : '#FFFFFF'
    const glow = dn.isPlayer ? '#FF0000' : dn.crit ? '#FF8A1A' : '#C89B3C'
    ctx.save(); ctx.globalAlpha = alpha
    ctx.translate(dn.pos.x, dn.pos.y); ctx.scale(scale, scale)
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle'
    ctx.font = `${sz}px "Press Start 2P",monospace`
    // black outline keeps numbers legible over bright effects
    ctx.lineWidth = dn.crit || dn.isPlayer ? 4.5 : 3; ctx.strokeStyle = 'rgba(0,0,0,0.9)'; ctx.lineJoin = 'round'
    ctx.strokeText(txt, 0, 0)
    ctx.shadowColor = glow; ctx.shadowBlur = dn.crit ? 18 : dn.isPlayer ? 18 : 7
    ctx.fillStyle = col; ctx.fillText(txt, 0, 0)
    // player hits get a red down-arrow so they read instantly as damage taken
    if (dn.isPlayer) { ctx.font = '12px "Press Start 2P",monospace'; ctx.fillStyle = '#FF7777'; ctx.fillText('▼', sz * 0.62, -sz * 0.32) }
    // crit gets a little "!" flourish
    if (dn.crit) { ctx.font = '11px "Press Start 2P",monospace'; ctx.fillStyle = '#FFF7C0'; ctx.fillText('!', sz * 0.7, -sz * 0.34) }
    ctx.restore()
  })
  ctx.textBaseline = 'alphabetic'
}

function renderBossDeath(ctx: CanvasRenderingContext2D, g: GS, bossId: BossId) {
  const b=g.boss, bossDef=BOSS_DEFS[bossId], totalDur=3.0, prog=Math.max(0,Math.min(1,1-g.bossDeathAnim/totalDur))
  const alpha = prog<0.5?1:Math.max(0,1-((prog-0.5)*2)**2)
  for (let ring=0;ring<6;ring++) {
    const rp=Math.max(0,Math.min(1,(prog-ring*0.15)/0.7)); if(rp<=0) continue
    const rr=rp*(280+ring*55), ra=(1-rp)*0.65
    ctx.save(); ctx.globalAlpha=ra; ctx.strokeStyle=ring%2===0?'#F1C40F':bossDef.color; ctx.lineWidth=5-ring*0.5; ctx.shadowColor=ctx.strokeStyle; ctx.shadowBlur=20
    ctx.beginPath(); ctx.arc(b.pos.x,b.pos.y,Math.max(0,rr),0,Math.PI*2); ctx.stroke(); ctx.restore()
  }
  if (prog<0.3) { ctx.save(); ctx.globalAlpha=(1-prog/0.3)*0.75; ctx.fillStyle='#FFFFFF'; ctx.fillRect(0,0,WW,WH); ctx.restore() }
  if (alpha>0.02) {
    ctx.save(); ctx.translate(b.pos.x,b.pos.y); ctx.rotate(prog*Math.PI*12); const sc=Math.max(0.05,1-prog*0.93); ctx.scale(sc,sc); ctx.globalAlpha=alpha
    ctx.shadowColor=bossDef.color; ctx.shadowBlur=44+prog*30; ctx.fillStyle=prog<0.25&&Math.floor(g.gtime*28)%2===0?'#FFFFFF':bossDef.color
    ctx.beginPath(); ctx.arc(0,0,bossDef.size,0,Math.PI*2); ctx.fill()
    for (let i=0;i<8;i++) { const ca=i/8*Math.PI*2+prog*Math.PI*3, cd=prog*(110+i*22), ca2=(1-prog)*0.6; if(ca2<0.02) continue; ctx.save(); ctx.translate(Math.cos(ca)*cd,Math.sin(ca)*cd); ctx.globalAlpha=ca2; ctx.fillStyle=i%2===0?bossDef.color:'#F1C40F'; ctx.beginPath(); ctx.arc(0,0,Math.max(1,bossDef.size*0.22*(1-prog*0.7)),0,Math.PI*2); ctx.fill(); ctx.restore() }
    ctx.restore()
  }
  if (prog>0.5) {
    const ta=Math.min(1,(prog-0.5)*3); ctx.save(); ctx.globalAlpha=ta; ctx.font='22px "Press Start 2P",monospace'; ctx.textAlign='center'; ctx.textBaseline='middle'
    ctx.shadowColor='#F1C40F'; ctx.shadowBlur=28; ctx.fillStyle='#F1C40F'; ctx.fillText(bossId===7?'THE HUNTER FALLS':'BOSS SLAIN',CW/2,CH/2-22)
    ctx.font='11px "Press Start 2P",monospace'; ctx.fillStyle=bossDef.color; ctx.shadowColor=bossDef.color; ctx.fillText(bossDef.name.toUpperCase()+' DEFEATED',CW/2,CH/2+18)
    ctx.restore()
  }
}

// ── hand-drawn vector ability glyphs (no emoji) — drawn centred at (cx,cy), ±11 unit box scaled by s ──
function drawAbilityIcon(ctx: CanvasRenderingContext2D, id: string, cx: number, cy: number, s: number, col: string) {
  ctx.save(); ctx.translate(cx, cy); ctx.scale(s / 11, s / 11)
  ctx.strokeStyle = col; ctx.fillStyle = col; ctx.lineWidth = 2; ctx.lineCap = 'round'; ctx.lineJoin = 'round'
  ctx.shadowColor = col; ctx.shadowBlur = 5
  if (id === 'slam') {
    // impact burst — 8-point spiked star
    ctx.beginPath()
    for (let i = 0; i < 16; i++) { const a = i / 16 * Math.PI * 2, r = i % 2 === 0 ? 11 : 4.5; const x = Math.cos(a) * r, y = Math.sin(a) * r; if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y) }
    ctx.closePath(); ctx.fill()
  } else if (id === 'rage') {
    // rising flames
    ctx.beginPath()
    for (const fx of [-6.5, 0, 6.5]) { const h = fx === 0 ? 11 : 7.5; ctx.moveTo(fx, 9); ctx.quadraticCurveTo(fx - 4, 1, fx - 1.5, -h); ctx.quadraticCurveTo(fx, -h - 1.5, fx + 1.5, -h); ctx.quadraticCurveTo(fx + 4, 1, fx, 9) }
    ctx.fill()
  } else if (id === 'charge') {
    // blunt aggressive arrow + speed lines
    ctx.beginPath(); ctx.moveTo(-11, -5); ctx.lineTo(-6, -5); ctx.moveTo(-11, 5); ctx.lineTo(-6, 5); ctx.stroke()
    ctx.lineWidth = 3; ctx.beginPath(); ctx.moveTo(-7, 0); ctx.lineTo(3, 0); ctx.stroke(); ctx.lineWidth = 2
    ctx.beginPath(); ctx.moveTo(11, 0); ctx.lineTo(3, -6.5); ctx.lineTo(3, 6.5); ctx.closePath(); ctx.fill()
  } else if (id === 'whirl') {
    // circular spin arrow + inner blades
    ctx.lineWidth = 2.4; ctx.beginPath(); ctx.arc(0, 0, 8, -2.5, 1.9); ctx.stroke()
    const ea = 1.9, ex = Math.cos(ea) * 8, ey = Math.sin(ea) * 8
    ctx.save(); ctx.translate(ex, ey); ctx.rotate(ea + Math.PI / 2)
    ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(-5, -3.2); ctx.lineTo(-5, 3.2); ctx.closePath(); ctx.fill(); ctx.restore()
    ctx.lineWidth = 1.8; ctx.beginPath(); ctx.moveTo(-3.5, -3.5); ctx.lineTo(3.5, 3.5); ctx.moveTo(3.5, -3.5); ctx.lineTo(-3.5, 3.5); ctx.stroke()
  } else if (id === 'powershot') {
    // archer arrow (diagonal) with fletching
    ctx.save(); ctx.rotate(-Math.PI / 4); ctx.lineWidth = 2.2
    ctx.beginPath(); ctx.moveTo(-10, 0); ctx.lineTo(7, 0); ctx.stroke()
    ctx.beginPath(); ctx.moveTo(11, 0); ctx.lineTo(5, -4.5); ctx.lineTo(5, 4.5); ctx.closePath(); ctx.fill()
    ctx.beginPath(); ctx.moveTo(-10, 0); ctx.lineTo(-13, -4); ctx.moveTo(-10, 0); ctx.lineTo(-13, 4); ctx.moveTo(-7, 0); ctx.lineTo(-10, -3.5); ctx.moveTo(-7, 0); ctx.lineTo(-10, 3.5); ctx.stroke()
    ctx.restore()
  } else if (id === 'trap') {
    // snare ring with inward fangs
    ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(0, 0, 8.5, 0, Math.PI * 2); ctx.stroke()
    for (let i = 0; i < 8; i++) { const a = i / 8 * Math.PI * 2; ctx.beginPath(); ctx.moveTo(Math.cos(a) * 8.5, Math.sin(a) * 8.5); ctx.lineTo(Math.cos(a) * 4.5, Math.sin(a) * 4.5); ctx.stroke() }
    ctx.beginPath(); ctx.arc(0, 0, 1.8, 0, Math.PI * 2); ctx.fill()
  } else if (id === 'dash') {
    // three speed chevrons
    ctx.lineWidth = 2.4
    for (let k = 0; k < 3; k++) { const x = -8 + k * 7; ctx.beginPath(); ctx.moveTo(x, -6); ctx.lineTo(x + 5, 0); ctx.lineTo(x, 6); ctx.stroke() }
  } else if (id === 'rain') {
    // three falling arrows (staggered)
    const cols = [[-7, -2], [0, -9], [7, -2]]
    for (const c of cols) { const x = c[0], ty = c[1]; ctx.beginPath(); ctx.moveTo(x, ty); ctx.lineTo(x, ty + 12); ctx.stroke(); ctx.beginPath(); ctx.moveTo(x, ty + 12); ctx.lineTo(x - 3.5, ty + 7); ctx.moveTo(x, ty + 12); ctx.lineTo(x + 3.5, ty + 7); ctx.stroke() }
  } else if (id === 'bolt') {
    // arcane 4-point sparkle
    const pts = [[0, -11], [3, -3], [11, 0], [3, 3], [0, 11], [-3, 3], [-11, 0], [-3, -3]]
    ctx.beginPath(); pts.forEach((p, i) => { if (i === 0) ctx.moveTo(p[0], p[1]); else ctx.lineTo(p[0], p[1]) }); ctx.closePath(); ctx.fill()
  } else if (id === 'shield') {
    // heater shield
    ctx.lineWidth = 2.2
    ctx.beginPath(); ctx.moveTo(0, -9); ctx.lineTo(8.5, -5.5); ctx.lineTo(8, 3); ctx.quadraticCurveTo(4, 9.5, 0, 11); ctx.quadraticCurveTo(-4, 9.5, -8, 3); ctx.lineTo(-8.5, -5.5); ctx.closePath(); ctx.stroke()
    ctx.lineWidth = 1.6; ctx.beginPath(); ctx.moveTo(0, -6.5); ctx.lineTo(0, 9); ctx.stroke()
  } else if (id === 'surge') {
    // blink sparkle + orbiting motes
    const pts = [[0, -7], [2, -2], [7, 0], [2, 2], [0, 7], [-2, 2], [-7, 0], [-2, -2]]
    ctx.beginPath(); pts.forEach((p, i) => { if (i === 0) ctx.moveTo(p[0], p[1]); else ctx.lineTo(p[0], p[1]) }); ctx.closePath(); ctx.fill()
    for (let i = 0; i < 6; i++) { const a = i / 6 * Math.PI * 2; ctx.beginPath(); ctx.arc(Math.cos(a) * 10, Math.sin(a) * 10, 1.4, 0, Math.PI * 2); ctx.fill() }
  } else if (id === 'meteor') {
    // falling fireball with comet streaks
    ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(-11, -11); ctx.lineTo(2, 2); ctx.moveTo(-6.5, -11); ctx.lineTo(3.5, -1); ctx.moveTo(-11, -6.5); ctx.lineTo(-1, 3.5); ctx.stroke()
    ctx.beginPath(); ctx.arc(5, 5, 5, 0, Math.PI * 2); ctx.fill()
  } else if (id === 'lantern') {
    // a little lantern with a flame
    ctx.lineWidth = 1.8
    ctx.beginPath(); ctx.arc(0, -8.5, 2.6, Math.PI, 0); ctx.stroke()
    ctx.beginPath(); ctx.moveTo(-6, -6); ctx.lineTo(6, -6); ctx.lineTo(5, 7); ctx.lineTo(-5, 7); ctx.closePath(); ctx.stroke()
    ctx.beginPath(); ctx.moveTo(0, 4.5); ctx.quadraticCurveTo(-3.8, 0, 0, -4.5); ctx.quadraticCurveTo(3.8, 0, 0, 4.5); ctx.fill()
    ctx.fillRect(-7, 7.5, 14, 2.4)
  } else if (id === 'pile') {
    // three little hooded heads
    for (const [x, y, r] of [[-6, 3.5, 4.2], [6, 3.5, 4.2], [0, -3.5, 4.8]]) {
      ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill()
      ctx.beginPath(); ctx.moveTo(x - r * 0.85, y - r * 0.4); ctx.lineTo(x - r * 0.55, y - r * 1.55); ctx.lineTo(x - r * 0.05, y - r * 0.9); ctx.closePath(); ctx.fill()
      ctx.beginPath(); ctx.moveTo(x + r * 0.85, y - r * 0.4); ctx.lineTo(x + r * 0.55, y - r * 1.55); ctx.lineTo(x + r * 0.05, y - r * 0.9); ctx.closePath(); ctx.fill()
    }
  } else if (id === 'burrow') {
    // dig down into a mound
    ctx.lineWidth = 2.2
    ctx.beginPath(); ctx.moveTo(0, -11); ctx.lineTo(0, 1); ctx.stroke()
    ctx.beginPath(); ctx.moveTo(-4.5, -3.5); ctx.lineTo(0, 1.5); ctx.lineTo(4.5, -3.5); ctx.stroke()
    ctx.beginPath(); ctx.moveTo(-11, 10); ctx.quadraticCurveTo(0, 0.5, 11, 10); ctx.closePath(); ctx.fill()
  } else if (id === 'crown') {
    ctx.beginPath(); ctx.moveTo(-10, 6); ctx.lineTo(-10, -6); ctx.lineTo(-5, -1); ctx.lineTo(0, -9); ctx.lineTo(5, -1); ctx.lineTo(10, -6); ctx.lineTo(10, 6); ctx.closePath(); ctx.fill()
    ctx.fillRect(-10, 8, 20, 2.6)
  }
  ctx.restore()
}

function renderHUD(ctx: CanvasRenderingContext2D, g: GS, wpn: WeaponDef, bossDef: BossDef, gear: GearId[], t: number) {
  const p=g.player, b=g.boss
  const lw=LOADOUT_WEAPONS.find(w=>w.gear && gear.includes(w.gear))
  const wLabel=(lw ? lw.icon+' '+lw.name : wpn.icon+' '+wpn.name).toUpperCase()
  const barW=540,barH=22,barX=(CW-barW)/2,barY=14
  ctx.fillStyle='rgba(4,4,14,0.92)'; rrect(ctx,barX-12,barY-9,barW+24,barH+24,8); ctx.fill()
  ctx.strokeStyle='rgba(200,155,60,0.38)'; ctx.lineWidth=1.5; ctx.stroke()
  ctx.font='10px "Press Start 2P",monospace'; ctx.fillStyle='#C89B3C'; ctx.textAlign='center'; ctx.fillText(bossDef.name.toUpperCase(),CW/2,barY+2)
  ctx.fillStyle='#1a0808'; ctx.fillRect(barX,barY+7,barW,barH-7)
  const enX=barX+barW*bossDef.enrageAt; ctx.strokeStyle='#FF4444'; ctx.lineWidth=2; ctx.beginPath(); ctx.moveTo(enX,barY+4); ctx.lineTo(enX,barY+barH+2); ctx.stroke()
  const hpRat=b.hp/b.maxHp, hpCol=g.bossEnraged?'#FF1111':hpRat>0.6?'#E74C3C':hpRat>0.3?'#E67E22':'#FF4444'
  const ghostRat=clamp(g.bossHpDisplay/b.maxHp,0,1)
  if (ghostRat>hpRat+0.001) { ctx.fillStyle='rgba(255,235,150,0.65)'; ctx.fillRect(barX+barW*hpRat,barY+7,barW*(ghostRat-hpRat),barH-7) }
  ctx.fillStyle=hpCol; ctx.fillRect(barX,barY+7,barW*hpRat,barH-7)
  // glossy top highlight for a more finished bar
  ctx.fillStyle='rgba(255,255,255,0.14)'; ctx.fillRect(barX,barY+7,barW*hpRat,(barH-7)*0.4)
  if (g.bossEnraged) { const p2=0.5+0.5*Math.sin(t*6); ctx.fillStyle=`rgba(255,0,0,${p2*0.22})`; ctx.fillRect(barX,barY+7,barW*hpRat,barH-7); ctx.font='9px "Press Start 2P",monospace'; ctx.fillStyle='#FF4444'; ctx.textAlign='right'; ctx.fillText('ENRAGED',barX+barW-2,barY+barH+2) }
  if (b.stunTimer>0) { ctx.font='9px "Press Start 2P",monospace'; ctx.fillStyle='#F1C40F'; ctx.textAlign='left'; ctx.fillText('STUNNED',barX+2,barY+barH+2) }
  if (g.dragon) {
    // the four acts, marked on the bar
    ctx.strokeStyle='#ffd27a'; ctx.lineWidth=2
    for (const f of [D_FLOOR[1], D_FLOOR[2], D_FLOOR[3]]) { const ax=barX+barW*f/b.maxHp; ctx.beginPath(); ctx.moveTo(ax,barY+4); ctx.lineTo(ax,barY+barH+2); ctx.stroke() }
  }
  if (g.golem) {
    // second phase marker: the split at 30%
    const spX=barX+barW*0.30; ctx.strokeStyle='#ffb347'; ctx.lineWidth=2; ctx.beginPath(); ctx.moveTo(spX,barY+4); ctx.lineTo(spX,barY+barH+2); ctx.stroke()
  }
  if (g.king) {
    const k=g.king; ctx.textAlign='center'
    if (g.bossDesperate) { const fx2=barX+barW*KING_FLOOR; ctx.strokeStyle='#ffd98a'; ctx.lineWidth=2; ctx.beginPath(); ctx.moveTo(fx2,barY+4); ctx.lineTo(fx2,barY+barH+2); ctx.stroke() }
    const fl=g.minions.filter(m=>m.flee&&m.hp>0).length
    if (k.stage==='shield') {
      ctx.font='9px "Press Start 2P",monospace'; ctx.fillStyle='rgba(255,226,140,'+(0.6+0.4*Math.sin(t*6)).toFixed(3)+')'; ctx.shadowColor='#FFD24A'; ctx.shadowBlur=10
      ctx.fillText('⚡ HIS GUARD IS DOWN — STRIKE!', CW/2, barY+barH+27); ctx.shadowBlur=0
      const sbw=190, sbx=CW/2-sbw/2, sby=barY+barH+33
      ctx.fillStyle='rgba(4,4,14,0.7)'; ctx.fillRect(sbx,sby,sbw,5); ctx.fillStyle='#FFD24A'; ctx.fillRect(sbx,sby,sbw*clamp(k.shieldT/6.5,0,1),5)
    } else if (k.floorOn && b.hp<=b.maxHp*KING_FLOOR+1) {
      ctx.font='8px "Press Start 2P",monospace'; ctx.fillStyle='rgba(255,217,138,'+(0.6+0.3*Math.sin(t*3)).toFixed(3)+')'
      ctx.fillText('👑 HE WILL NOT FALL...', CW/2, barY+barH+27)
    } else if (fl) {
      ctx.font='8px "Press Start 2P",monospace'; ctx.fillStyle='rgba(255,179,71,'+(0.7+0.3*Math.sin(t*8)).toFixed(3)+')'
      ctx.fillText('⚠ '+fl+' FLEEING TO THE GATE — CUT THEM DOWN', CW/2, barY+barH+27)
    } else if (k.resolve>0) {
      ctx.font='7px "Press Start 2P",monospace'; ctx.fillStyle='#e0b860'; ctx.fillText('RESOLVE ×'+k.resolve+'  (+'+(k.resolve*8)+'% DAMAGE)', CW/2, barY+barH+27)
    }
  }
  if (g.mirror) {
    const m=g.mirror, run=g.kin.filter(k=>k.state==='run').length; ctx.textAlign='center'
    ctx.font='7px "Press Start 2P",monospace'
    ctx.fillStyle='#9be37a'; ctx.fillText('SAFE '+m.survivors, CW/2-150, barY+barH+27)
    ctx.fillStyle='#ffcf6b'; ctx.fillText('RUNNING '+run, CW/2-40, barY+barH+27)
    ctx.fillStyle='#ff7a6a'; ctx.fillText('LOST '+m.lost, CW/2+60, barY+barH+27)
    ctx.fillStyle='#a09880'; ctx.fillText('TO COME '+(m.toSpawn-m.spawned), CW/2+160, barY+barH+27)
    if (m.shield>0) { ctx.fillStyle='#b9a6ff'; ctx.fillText('MANA SHIELD — WAIT IT OUT', CW/2, barY+barH+42) }
    else if (m.rage>0) { ctx.fillStyle='#ff5544'; ctx.fillText('ENRAGED — KEEP AWAY', CW/2, barY+barH+42) }
  }
  if (g.warden) {
    const w=g.warden; ctx.textAlign='center'
    if (w.shield) {
      const live=wardenLiving(g), ec=live.filter(m=>m.kind==='clone').length
      ctx.font='8px "Press Start 2P",monospace'; ctx.fillStyle='rgba(185,166,255,'+(0.65+0.3*Math.sin(t*4)).toFixed(3)+')'
      ctx.fillText(w.stage==='wave' ? '🛡 WARDED — DOWN HIS ECHO' : '🛡 WARDED', CW/2, barY+barH+27)
      if (w.stage==='wave' && ec && g.combo<2) {
        ctx.font='7px "Press Start 2P",monospace'
        ctx.fillStyle='#7fe8ff'; ctx.fillText('✷ ECHO'+(ec>1?'ES ':' ')+ec+' — RANGED & MAGIC ONLY', CW/2, barY+barH+42)
      }
    } else {
      const wl=g.bossDesperate?9:g.bossEnraged?10.5:12
      ctx.font='9px "Press Start 2P",monospace'; ctx.fillStyle='rgba(255,226,140,'+(0.6+0.4*Math.sin(t*6)).toFixed(3)+')'; ctx.shadowColor='#FFD24A'; ctx.shadowBlur=10
      ctx.fillText('⚡ WARD BROKEN — STRIKE!', CW/2, barY+barH+27); ctx.shadowBlur=0
      const sbw=190, sbx=CW/2-sbw/2, sby=barY+barH+33
      ctx.fillStyle='rgba(4,4,14,0.7)'; ctx.fillRect(sbx,sby,sbw,5); ctx.fillStyle='#FFD24A'; ctx.fillRect(sbx,sby,sbw*clamp(w.stageT/wl,0,1),5)
    }
  } else if (g.golem) {
    ctx.font='9px "Press Start 2P",monospace'; ctx.textAlign='center'
    if (g.golem.coreOpen) {
      const gp=0.55+0.45*Math.sin(t*5)
      ctx.fillStyle=`rgba(255,200,120,${gp})`; ctx.shadowColor='#ffb347'; ctx.shadowBlur=10
      ctx.fillText('✷ CORE EXPOSED — RANGED ONLY', CW/2, barY+barH+27); ctx.shadowBlur=0
      const sf=clamp(g.golem.coreDmg/(g.golem.coreTarget||1),0,1), sbw=190, sbx=CW/2-sbw/2, sby=barY+barH+33
      ctx.fillStyle='rgba(4,4,14,0.7)'; ctx.fillRect(sbx,sby,sbw,5)
      ctx.fillStyle='#ffb347'; ctx.fillRect(sbx,sby,sbw*sf,5)
      ctx.strokeStyle='rgba(255,179,71,0.5)'; ctx.lineWidth=1; ctx.strokeRect(sbx,sby,sbw,5)
      ctx.font='6px "Press Start 2P",monospace'; ctx.fillStyle='rgba(255,200,120,0.75)'; ctx.fillText(`CRACK THE CORE  ${Math.max(0, Math.ceil(g.golem.coreTimer))}s`, CW/2, sby+13)
    } else if (g.golem.weak) {
      // the split quarry: no way across — the core is open for good, but only bows and staves can reach it
      const gp=0.55+0.45*Math.sin(t*5), dd=dist(g.player.pos,g.boss.pos)-bossDef.size, melee=g.activeSlot===0 && g.altWeapon!==null
      ctx.fillStyle=`rgba(255,200,120,${gp})`; ctx.shadowColor='#ffb347'; ctx.shadowBlur=10
      ctx.fillText('✷ CORE EXPOSED — BOW & STAFF HIT HARD', CW/2, barY+barH+27); ctx.shadowBlur=0
      ctx.font='7px "Press Start 2P",monospace'
      if (melee) { ctx.fillStyle='rgba(255,140,100,0.9)'; ctx.fillText(`${TOUCH_HUD?'SWAP':'TAB'} TO YOUR BOW OR STAFF`, CW/2, barY+barH+42) }
      else if (dd>wpn.range) { ctx.fillStyle=`rgba(255,226,140,${0.6+0.4*Math.sin(t*8)})`; ctx.fillText('OUT OF RANGE — CLOSE IN ON THE EDGE', CW/2, barY+barH+42) }
      else { ctx.fillStyle='rgba(159,232,150,0.85)'; ctx.fillText('IN RANGE — FIRE AT THE CORE', CW/2, barY+barH+42) }
    } else if (g.golem.split !== 1 && g.combo < 2) {
      ctx.font='7px "Press Start 2P",monospace'; ctx.fillStyle='rgba(217,160,90,0.6)'
      ctx.fillText('⛰ STONE HIDE — BLADES HIT HARDEST', CW/2, barY+barH+27)
    }
  } else if (g.dmgGate !== 'both') {
    // Frost Wyrm damage-gate banner above the bar
    const gp=0.55+0.45*Math.sin(t*5)
    ctx.font='9px "Press Start 2P",monospace'; ctx.textAlign='center'
    ctx.fillStyle=`rgba(159,232,255,${gp})`; ctx.shadowColor='#7fd4ff'; ctx.shadowBlur=10
    ctx.fillText(g.dmgGate==='melee'?'⚔ MELEE ONLY — RANGED DEFLECTED':'✷ RANGED ONLY — MELEE CANNOT REACH', CW/2, barY+barH+27)
    ctx.shadowBlur=0
    // stance-break meter: fill it (with the right weapon) to force the Wyrm to swap stance
    const sf=clamp(g.wyrmStagger/(g.wyrmStaggerMax||1),0,1), sbw=190, sbx=CW/2-sbw/2, sby=barY+barH+33
    ctx.fillStyle='rgba(4,4,14,0.7)'; ctx.fillRect(sbx,sby,sbw,5)
    ctx.fillStyle='#9fe8ff'; ctx.fillRect(sbx,sby,sbw*sf,5)
    ctx.strokeStyle='rgba(159,232,255,0.5)'; ctx.lineWidth=1; ctx.strokeRect(sbx,sby,sbw,5)
    ctx.font='6px "Press Start 2P",monospace'; ctx.fillStyle='rgba(159,232,255,0.7)'; ctx.fillText('STANCE BREAK', CW/2, sby+13)
  }
  ctx.font='7px "Press Start 2P",monospace'; ctx.fillStyle='rgba(200,155,60,0.5)'; ctx.textAlign='center'
  ctx.fillText(`${Math.ceil(b.hp).toLocaleString()} / ${b.maxHp.toLocaleString()}`,CW/2,barY+barH+14)

  // ── combo meter — builds as you chain hits, escalates in colour, pops on each hit ──
  if (g.combo >= 2) {
    const sinceHit = 2.0 - g.comboTimer
    const pop = 1 + Math.max(0, 1 - sinceHit / 0.13) * 0.5
    const fade = clamp(g.comboTimer / 0.6, 0, 1)
    const cc = g.combo >= 20 ? '#FFF7C0' : g.combo >= 10 ? '#FF5566' : g.combo >= 5 ? '#FF9A3C' : '#C89B3C'
    ctx.save(); ctx.globalAlpha = fade; ctx.translate(g.dragon ? CW / 2 + 250 : CW / 2, barY + barH + 40); ctx.scale(pop, pop); ctx.textAlign = 'center'
    ctx.font = '16px "Press Start 2P",monospace'; ctx.lineWidth = 3.5; ctx.strokeStyle = 'rgba(0,0,0,0.85)'; ctx.lineJoin = 'round'
    ctx.shadowColor = cc; ctx.shadowBlur = 12; ctx.fillStyle = cc
    ctx.strokeText(`${g.combo} HIT`, 0, 0); ctx.fillText(`${g.combo} HIT`, 0, 0)
    ctx.shadowBlur = 0; ctx.font = '6px "Press Start 2P",monospace'; ctx.fillStyle = '#A09880'; ctx.fillText('COMBO', 0, 12)
    ctx.restore()
  }
  ctx.textAlign = 'left'

  const pBW=200,pBH=14,pBX=14,pBY=TOUCH_HUD?34:CH-90
  ctx.fillStyle='rgba(4,4,14,0.92)'; rrect(ctx,pBX-6,pBY-20,pBW+12,pBH+36,8); ctx.fill()
  ctx.strokeStyle=`${wpn.color}66`; ctx.lineWidth=1.5; ctx.stroke()
  ctx.font='9px "Press Start 2P",monospace'; ctx.fillStyle=wpn.color; ctx.textAlign='left'; ctx.fillText(wLabel,pBX,pBY-8)
  ctx.fillStyle='#1a0808'; ctx.fillRect(pBX,pBY,pBW,pBH)
  const ph=p.hp/p.maxHp
  const pGhost=clamp(g.playerHpDisplay/p.maxHp,0,1)
  if (pGhost>ph+0.001) { ctx.fillStyle='rgba(255,235,150,0.6)'; ctx.fillRect(pBX+pBW*ph,pBY,pBW*(pGhost-ph),pBH) }
  ctx.fillStyle=ph>0.5?'#27AE60':ph>0.25?'#F39C12':'#E74C3C'; ctx.fillRect(pBX,pBY,pBW*ph,pBH)
  if (ph<0.25) { const lp=0.5+0.5*Math.sin(t*9); ctx.fillStyle=`rgba(255,40,40,${lp*0.3})`; ctx.fillRect(pBX,pBY,pBW*ph,pBH) }   // low-HP danger pulse
  ctx.fillStyle='rgba(255,255,255,0.14)'; ctx.fillRect(pBX,pBY,pBW*ph,pBH*0.4)
  // ── on-hit HP-bar flash: bright red wash + glowing border so a hit is impossible to miss ──
  if (g.hpBarFlash > 0) {
    const f = clamp(g.hpBarFlash / 0.6, 0, 1)
    ctx.save()
    ctx.fillStyle = `rgba(255,30,30,${f * 0.55})`; ctx.fillRect(pBX, pBY, pBW, pBH)
    ctx.strokeStyle = `rgba(255,60,60,${0.4 + 0.6 * f})`; ctx.lineWidth = 2.5; ctx.shadowColor = '#FF0000'; ctx.shadowBlur = 16 * f
    ctx.strokeRect(pBX - 2, pBY - 2, pBW + 4, pBH + 4)
    ctx.restore()
  }
  ctx.font='8px "Press Start 2P",monospace'; ctx.fillStyle = g.hpBarFlash > 0.05 ? '#FF6666' : '#A09880'; ctx.fillText(`${Math.ceil(p.hp)} / ${p.maxHp}`,pBX,pBY+pBH+12)
  // ── dual-weapon swap indicator (shows the stowed weapon) ──
  if (g.altWeapon) {
    ctx.font='7px "Press Start 2P",monospace'; ctx.textAlign='left'
    ctx.fillStyle='rgba(180,170,150,0.65)'; ctx.fillText(TOUCH_HUD ? 'SWAP' : 'TAB', pBX, pBY+pBH+26)
    ctx.fillStyle=g.altWeapon.color; ctx.fillText(g.altWeapon.name.toUpperCase(), pBX+(TOUCH_HUD?36:28), pBY+pBH+26)
    // "wrong stance" prompt — flashes when your active weapon can't hurt the boss (Frost Wyrm)
    const wNeed = g.warden ? wardenNeed(g, g.activeSlot===0) : null
    const mismatch = g.warden ? !!wNeed : (g.dmgGate==='melee' && g.activeSlot!==0) || (g.dmgGate==='ranged' && g.activeSlot===0)
    if (mismatch) {
      const sp=0.5+0.5*Math.sin(t*8)
      ctx.font='10px "Press Start 2P",monospace'; ctx.textAlign='center'
      ctx.fillStyle=`rgba(255,220,120,${0.55+0.45*sp})`; ctx.shadowColor='#FFD24A'; ctx.shadowBlur=12
      ctx.fillText(TOUCH_HUD ? '⇄ SWAP WEAPON!' : '⇄ SWAP WEAPON! (TAB)', CW/2, barY+barH+58); ctx.shadowBlur=0
    }
    ctx.textAlign='left'
  }

  const dCX=pBX+pBW+46, dBW=68, dBH=28, dBY=pBY-1
  const canD=p.dodgeChargeMode?p.featherCharges>0:p.dodgeCd<=0
  if (!TOUCH_HUD) {
  ctx.save()
  ctx.font='6px "Press Start 2P",monospace'; ctx.textAlign='center'
  ctx.fillStyle=canD?'#C89B3C':'#3a3020'
  if (canD) { ctx.shadowColor='#C89B3C'; ctx.shadowBlur=8 }
  ctx.fillText('DODGE',dCX,dBY-3)
  ctx.shadowBlur=0
  if (canD) { ctx.shadowColor='#C89B3C'; ctx.shadowBlur=16 }
  ctx.fillStyle=canD?'#1e1608':'#090910'
  rrect(ctx,dCX-dBW/2,dBY,dBW,dBH,5); ctx.fill()
  ctx.strokeStyle=canD?'#C89B3C':'#2a2010'; ctx.lineWidth=canD?2:1; ctx.stroke()
  ctx.shadowBlur=0
  ctx.font='8px "Press Start 2P",monospace'
  ctx.fillStyle=canD?'#F1C40F':'#3a3020'
  ctx.fillText('SPACE',dCX,dBY+dBH/2+3)
  ctx.restore()
  if (!p.dodgeChargeMode && p.dodgeCd>0) {
    ctx.font='7px "Press Start 2P",monospace'; ctx.fillStyle='#E74C3C'; ctx.textAlign='center'
    ctx.fillText(p.dodgeCd.toFixed(1)+'s',dCX,dBY+dBH+11)
  }
  if (p.dodgeChargeMode) { for (let i=0;i<3;i++) { ctx.fillStyle=i<p.featherCharges?'#C89B3C':'rgba(200,155,60,0.18)'; ctx.beginPath(); ctx.arc(dCX-14+i*14,dBY+dBH+9,5,0,Math.PI*2); ctx.fill() } }
  }
  // touch: feather charges (griffin armour) still need showing — under the HP panel
  if (TOUCH_HUD && p.dodgeChargeMode) { for (let i=0;i<3;i++) { ctx.fillStyle=i<p.featherCharges?'#C89B3C':'rgba(200,155,60,0.18)'; ctx.beginPath(); ctx.arc(pBX+pBW-26+i*12,pBY+pBH+8,4,0,Math.PI*2); ctx.fill() } }

  const slW=54,slH=54,slY=CH-90, tsW=4*slW+3*7, slX=CW/2-tsW/2
  const kkeys=['Q','W','E','R']
  if (!TOUCH_HUD) wpn.abilities.forEach((ab,i) => {
    const sx=slX+i*(slW+7), cx=sx+slW/2, cy=slY+slH/2
    const cd=p.abilityCds[i], cdPct=clamp(cd/ab.cd,0,1), ready=cd<=0
    const rf=p.abilityReadyFlash[i]
    // slot background
    ctx.fillStyle='rgba(4,4,14,0.93)'; rrect(ctx,sx,slY,slW,slH,8); ctx.fill()
    // border — steady glow when ready, bright pulse the moment it comes off cooldown
    ctx.save()
    if (ready) { ctx.shadowColor=wpn.color; ctx.shadowBlur=10+(rf>0?rf*36:0); ctx.strokeStyle=rf>0?'#FFFFFF':`${wpn.color}DD`; ctx.lineWidth=rf>0?2.6:1.6 }
    else { ctx.strokeStyle='rgba(70,55,35,0.6)'; ctx.lineWidth=1.5 }
    rrect(ctx,sx,slY,slW,slH,8); ctx.stroke(); ctx.restore()
    // ability icon (hand-drawn vector glyph)
    ctx.save(); ctx.globalAlpha=ready?1:0.4
    drawAbilityIcon(ctx, ab.icon, cx, cy-3, 11, ready?wpn.color:'#7a6a48')
    ctx.restore()
    // key badge (top-left)
    ctx.font='8px "Press Start 2P",monospace'; ctx.textAlign='left'; ctx.textBaseline='top'
    ctx.fillStyle=ready?wpn.color:'#6a5a40'; ctx.fillText(kkeys[i],sx+4,slY+4)
    // ability name (bottom)
    ctx.font='5px "Press Start 2P",monospace'; ctx.textAlign='center'; ctx.textBaseline='alphabetic'
    ctx.fillStyle=ready?'#A09880':'#504030'; ctx.fillText(ab.name.toUpperCase(),cx,slY+slH-5)
    // cooldown: radial dark sweep + seconds remaining
    if (!ready) {
      ctx.save(); ctx.beginPath(); rrect(ctx,sx,slY,slW,slH,8); ctx.clip()
      ctx.fillStyle='rgba(0,0,0,0.6)'; ctx.beginPath(); ctx.moveTo(cx,cy)
      ctx.arc(cx,cy,slW,-Math.PI/2,-Math.PI/2+Math.PI*2*cdPct,false); ctx.closePath(); ctx.fill(); ctx.restore()
      ctx.font='13px "Press Start 2P",monospace'; ctx.fillStyle='#E8D9A8'; ctx.textAlign='center'; ctx.textBaseline='middle'
      ctx.fillText(Math.ceil(cd).toString(),cx,cy)
    }
  })
  ctx.textBaseline='alphabetic'; ctx.textAlign='left'

  let stX=TOUCH_HUD?pBX+pBW+22:14; const stY=TOUCH_HUD?pBY+10:CH-102
  if (g.rageActive) { ctx.font='9px "Press Start 2P",monospace'; ctx.fillStyle='#E74C3C'; ctx.fillText(`RAGE ${Math.ceil(g.rageTimer)}s`,stX,stY); stX+=88 }
  if (p.slowTimer>0) { ctx.fillStyle='#8BC8FF'; ctx.fillText(`SLOWED ${Math.ceil(p.slowTimer)}s`,stX,stY); stX+=98 }
  if (g.poisonTimer>0) { ctx.fillStyle='#7FBA00'; ctx.fillText(`POISON ${Math.ceil(g.poisonTimer)}s`,stX,stY) }
  void stX

  const mmW=78,mmH=60, mmX=TOUCH_HUD?pBX:CW-88, mmY=TOUCH_HUD?pBY+pBH+(g.altWeapon?36:24):CH-72
  ctx.fillStyle='rgba(4,4,14,0.78)'; ctx.strokeStyle='rgba(200,155,60,0.25)'; ctx.lineWidth=1
  ctx.fillRect(mmX,mmY,mmW,mmH); ctx.strokeRect(mmX,mmY,mmW,mmH)
  const mx=(p.pos.x/WW)*mmW, my=(p.pos.y/WH)*mmH
  ctx.fillStyle=wpn.color; ctx.beginPath(); ctx.arc(mmX+mx,mmY+my,3,0,Math.PI*2); ctx.fill()
  if (g.golem && g.golem.split === 2) {
    // the chasm on the minimap
    const gm=g.golem
    ctx.fillStyle='rgba(0,0,0,0.85)'
    if (gm.axis==='x') ctx.fillRect(mmX+(gm.at-gm.half)/WW*mmW, mmY, gm.half*2/WW*mmW, mmH)
    else ctx.fillRect(mmX, mmY+(gm.at-gm.half)/WH*mmH, mmW, gm.half*2/WH*mmH)
  }
  if (g.kin.length || g.mirror) {
    for (const kn of g.kin) { if (kn.hp<=0||kn.state==='safe') continue; ctx.fillStyle='#ffcf6b'; ctx.fillRect(mmX+kn.pos.x/WW*mmW-1.5, mmY+kn.pos.y/WH*mmH-1.5, 3, 3) }
    if (g.mirror) { ctx.strokeStyle='#9be37a'; ctx.lineWidth=1; ctx.strokeRect(mmX+MIRROR_EXIT.x/WW*mmW-4, mmY+MIRROR_EXIT.y/WH*mmH-3, 8, 6) }
  }
  if (g.king) for (const m of g.minions) { if (m.hp<=0) continue; ctx.fillStyle=m.flee?'#ffb347':m.kind==='sentry'?'#5fe0ff':'#E74C3C'; ctx.fillRect(mmX+m.pos.x/WW*mmW-1.5, mmY+m.pos.y/WH*mmH-1.5, 3, 3) }
  if (g.warden) for (const m of g.minions) { if (m.hp<=0) continue; ctx.fillStyle=m.kind==='clone'?'#9fe8ff':m.kind==='sentry'?'#5fe0ff':'#E74C3C'; ctx.fillRect(mmX+m.pos.x/WW*mmW-1.5, mmY+m.pos.y/WH*mmH-1.5, 3, 3) }
  if (g.boulders.length) { ctx.fillStyle=g.warden?'#6d687e':'#a08a68'; for (const bo of g.boulders) ctx.fillRect(mmX+bo.pos.x/WW*mmW-1.5, mmY+bo.pos.y/WH*mmH-1.5, 3, 3) }
  const bx2=(g.boss.pos.x/WW)*mmW, by2=(g.boss.pos.y/WH)*mmH
  ctx.fillStyle='#E74C3C'; ctx.beginPath(); ctx.arc(mmX+bx2,mmY+by2,4,0,Math.PI*2); ctx.fill()
}

// the Warden's echo: his own silhouette in spirit-blue, axe and all
function renderWardenClone(ctx: CanvasRenderingContext2D, g: GS, m: Minion, t: number) {
  const c = m.c!, hw = m.hitFlash > 0 && Math.sin(m.hitFlash * 80) > 0
  const sc = m.spawnAnim > 0 ? clamp(1 - m.spawnAnim / 0.9, 0.1, 1) : 1
  const sz = 64, face = m.face ?? 0, soul = '#9fe8ff', tp = c.st === 'tele' ? clamp(c.t / c.tele, 0, 1) : 0
  const W = (col: string) => hw ? '#ffffff' : col
  const spin = c.swing > 0 && c.swingK === 2 ? (1 - c.swing / 0.45) * Math.PI * 2 : 0
  ctx.save(); ctx.translate(m.pos.x, m.pos.y); ctx.scale(sc, sc)
  ctx.fillStyle = 'rgba(0,0,0,0.25)'; ctx.beginPath(); ctx.ellipse(5, 9, sz * 0.8, sz * 0.62, 0, 0, Math.PI * 2); ctx.fill()
  ctx.shadowColor = soul; ctx.shadowBlur = 20; ctx.globalAlpha = 0.88 - (m.spawnAnim > 0 ? 0.3 : 0)
  ctx.rotate(face + spin)
  const sway = Math.sin(t * 2.6 + m.id) * 5
  ctx.fillStyle = W('rgba(60,110,150,0.8)')
  ctx.beginPath(); ctx.moveTo(-sz * 0.1, -sz * 0.55); ctx.quadraticCurveTo(-sz * 0.9, -sz * 0.6 + sway, -sz * 1.15, -sz * 0.3 + sway); ctx.lineTo(-sz * 1.0, -sz * 0.05); ctx.lineTo(-sz * 1.2, sz * 0.15 - sway); ctx.lineTo(-sz * 1.0, sz * 0.35 - sway); ctx.quadraticCurveTo(-sz * 0.9, sz * 0.6 - sway, -sz * 0.1, sz * 0.55); ctx.closePath(); ctx.fill()
  ctx.save(); ctx.globalCompositeOperation = 'lighter'
  const fg = ctx.createRadialGradient(0, 0, 2, 0, 0, sz * 0.62); fg.addColorStop(0, soul); fg.addColorStop(1, 'rgba(60,160,255,0)')
  ctx.globalAlpha = 0.6 + 0.2 * Math.sin(t * 6); ctx.fillStyle = fg; ctx.beginPath(); ctx.arc(0, 0, sz * 0.62, 0, Math.PI * 2); ctx.fill(); ctx.restore()
  const bp = ctx.createLinearGradient(-sz * 0.5, -sz * 0.5, sz * 0.5, sz * 0.5); bp.addColorStop(0, '#9bb8cc'); bp.addColorStop(0.5, '#5f7f99'); bp.addColorStop(1, '#2e4458')
  ctx.fillStyle = hw ? '#ffffff' : bp
  ctx.beginPath(); ctx.moveTo(sz * 0.32, 0); ctx.lineTo(sz * 0.12, -sz * 0.44); ctx.lineTo(-sz * 0.42, -sz * 0.4); ctx.lineTo(-sz * 0.5, 0); ctx.lineTo(-sz * 0.42, sz * 0.4); ctx.lineTo(sz * 0.12, sz * 0.44); ctx.closePath(); ctx.fill()
  ctx.strokeStyle = '#122030'; ctx.lineWidth = 2.5; ctx.stroke()
  ctx.fillStyle = '#06101a'; ctx.beginPath(); ctx.moveTo(sz * 0.05, 0); ctx.lineTo(-sz * 0.12, -sz * 0.14); ctx.lineTo(-sz * 0.24, 0); ctx.lineTo(-sz * 0.12, sz * 0.15); ctx.closePath(); ctx.fill()
  ctx.save(); ctx.fillStyle = soul; ctx.shadowColor = soul; ctx.shadowBlur = 12; ctx.beginPath(); ctx.arc(-sz * 0.11, 0, sz * 0.06, 0, Math.PI * 2); ctx.fill(); ctx.restore()
  for (const sd of [-1, 1]) { ctx.fillStyle = W('#6f93ad'); ctx.beginPath(); ctx.ellipse(-sz * 0.04, sd * sz * 0.48, sz * 0.27, sz * 0.2, sd * 0.25, 0, Math.PI * 2); ctx.fill(); ctx.strokeStyle = '#122030'; ctx.lineWidth = 2; ctx.stroke() }
  // the axe: winds up with each telegraph, swings through on the strike, trailing spirit-light
  let rot = -0.9
  if (c.swing > 0 && c.swingK < 2) { const sw = 1 - c.swing / 0.35, e = sw * sw * (3 - 2 * sw); rot = c.swingK === 0 ? -2.2 + e * 2.6 : 1.7 - e * 3.1 }
  else if (c.swing > 0) rot = -0.25
  else if (c.st === 'tele') rot = c.type === 'throw' ? -0.9 - 1.5 * tp : c.type === 'lance' ? -0.9 + 0.6 * tp : c.type === 'whirl' ? -0.9 + 0.65 * tp : -0.9 - 1.3 * tp
  ctx.save(); ctx.translate(sz * 0.12, sz * 0.46); ctx.rotate(rot)
  if (c.swing > 0 && c.swingK === 0) { const sw = 1 - c.swing / 0.35; ctx.save(); ctx.rotate(-rot); ctx.globalCompositeOperation = 'lighter'; ctx.strokeStyle = soul; ctx.shadowColor = soul; ctx.shadowBlur = 18; ctx.globalAlpha = 0.8 * (c.swing / 0.35); ctx.lineWidth = 8; ctx.beginPath(); ctx.arc(0, 0, sz * 1.05, -2.2, -2.2 + 2.6 * sw); ctx.stroke(); ctx.restore() }
  ctx.strokeStyle = W('#3b4a55'); ctx.lineWidth = 5; ctx.beginPath(); ctx.moveTo(-sz * 0.5, 0); ctx.lineTo(sz * 0.95, 0); ctx.stroke()
  ctx.fillStyle = W('#cfeaff'); ctx.beginPath(); ctx.moveTo(sz * 0.72, -3); ctx.quadraticCurveTo(sz * 0.86, -sz * 0.36, sz * 1.02, -sz * 0.26); ctx.lineTo(sz * 0.92, 3); ctx.closePath(); ctx.fill()
  ctx.beginPath(); ctx.moveTo(sz * 0.95, -2); ctx.lineTo(sz * 1.2, 0); ctx.lineTo(sz * 0.95, 2); ctx.closePath(); ctx.fill()
  ctx.restore()
  ctx.fillStyle = W('#8fb0c8'); ctx.beginPath(); ctx.arc(sz * 0.24, 0, sz * 0.24, 0, Math.PI * 2); ctx.fill(); ctx.strokeStyle = '#122030'; ctx.lineWidth = 2.5; ctx.stroke()
  ctx.save(); ctx.fillStyle = soul; ctx.shadowColor = soul; ctx.shadowBlur = 12
  for (const sd of [-1, 1]) ctx.fillRect(sz * 0.34, sd * sz * 0.07 - 2, sz * 0.12, 4)
  ctx.restore(); ctx.restore()
  // name + health + the rule
  const bw = 64, by = m.pos.y - sz - 20
  ctx.save(); ctx.fillStyle = 'rgba(0,0,0,0.65)'; ctx.fillRect(m.pos.x - bw / 2, by, bw, 5)
  ctx.fillStyle = '#7fe8ff'; ctx.fillRect(m.pos.x - bw / 2, by, bw * clamp(m.hp / m.maxHp, 0, 1), 5)
  ctx.strokeStyle = 'rgba(159,232,255,0.6)'; ctx.lineWidth = 1; ctx.strokeRect(m.pos.x - bw / 2, by, bw, 5)
  ctx.font = '6px "Press Start 2P",monospace'; ctx.textAlign = 'center'; ctx.fillStyle = 'rgba(159,232,255,0.95)'
  ctx.fillText('ECHO · RANGED ONLY', m.pos.x, by - 4); ctx.restore()
}
// the echo's wind-up: where its next strike will land
function renderCloneTele(ctx: CanvasRenderingContext2D, m: Minion, t: number) {
  const c = m.c; if (!c || c.st !== 'tele') return
  const prog = clamp(c.t / c.tele, 0, 1), pulse = 0.55 + 0.45 * Math.sin(t * 16), col = '159,232,255'
  ctx.save(); ctx.shadowColor = `rgba(${col},0.8)`; ctx.shadowBlur = 8 * pulse
  if (c.type === 'chop') {
    const half = 0.54, range = 285
    ctx.fillStyle = `rgba(${col},${pulse * 0.15})`; ctx.strokeStyle = `rgba(${col},${pulse * 0.85})`; ctx.lineWidth = 2
    ctx.beginPath(); ctx.moveTo(m.pos.x, m.pos.y); ctx.arc(m.pos.x, m.pos.y, range, c.ang - half, c.ang + half); ctx.closePath(); ctx.fill(); ctx.stroke()
    ctx.fillStyle = `rgba(${col},${0.28 + 0.4 * prog})`; ctx.beginPath(); ctx.moveTo(m.pos.x, m.pos.y); ctx.arc(m.pos.x, m.pos.y, range * prog, c.ang - half, c.ang + half); ctx.closePath(); ctx.fill()
  } else if (c.type === 'whirl' || c.type === 'leap') {
    const o = c.type === 'whirl' ? m.pos : c.tp, r = c.type === 'whirl' ? 190 : 125
    ctx.fillStyle = `rgba(${col},${0.10 + 0.10 * pulse})`; ctx.beginPath(); ctx.arc(o.x, o.y, r, 0, Math.PI * 2); ctx.fill()
    ctx.fillStyle = `rgba(${col},${0.2 + 0.3 * prog})`; ctx.beginPath(); ctx.arc(o.x, o.y, r * prog, 0, Math.PI * 2); ctx.fill()
    ctx.strokeStyle = `rgba(${col},${0.6 + 0.4 * pulse})`; ctx.lineWidth = 3; ctx.beginPath(); ctx.arc(o.x, o.y, r, 0, Math.PI * 2); ctx.stroke()
    if (c.type === 'leap') { ctx.setLineDash([10, 8]); ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(m.pos.x, m.pos.y); ctx.lineTo(o.x, o.y); ctx.stroke(); ctx.setLineDash([]) }
  } else {
    const len = c.type === 'throw' ? 640 : 880, hw = c.type === 'throw' ? 40 : 42, dx = Math.cos(c.ang), dy = Math.sin(c.ang), px = -dy * hw, py = dx * hw
    ctx.fillStyle = `rgba(${col},${0.10 + 0.14 * pulse})`
    ctx.beginPath(); ctx.moveTo(m.pos.x + px, m.pos.y + py); ctx.lineTo(m.pos.x + dx * len + px, m.pos.y + dy * len + py); ctx.lineTo(m.pos.x + dx * len - px, m.pos.y + dy * len - py); ctx.lineTo(m.pos.x - px, m.pos.y - py); ctx.closePath(); ctx.fill()
    ctx.strokeStyle = `rgba(${col},${0.55 + 0.35 * pulse})`; ctx.lineWidth = 2 + prog * 3; ctx.setLineDash([14, 8])
    for (const sd of [-1, 1]) { ctx.beginPath(); ctx.moveTo(m.pos.x + px * sd, m.pos.y + py * sd); ctx.lineTo(m.pos.x + dx * len + px * sd, m.pos.y + dy * len + py * sd); ctx.stroke() }
    ctx.setLineDash([])
  }
  ctx.restore()
}
function renderWardenMinion(ctx: CanvasRenderingContext2D, g: GS, m: Minion, t: number) {
  if (m.kind === 'clone' && m.c) { renderWardenClone(ctx, g, m, t); return }
  const hw = m.hitFlash > 0 && Math.sin(m.hitFlash * 80) > 0
  const sc = m.spawnAnim > 0 ? clamp(1 - m.spawnAnim / 0.6, 0.1, 1) : 1
  const p = g.player, face = m.face ?? 0
  if (m.kind === 'sentry') {
    const hov = 18 + Math.sin(t * 3 + m.id) * 4
    // aim line while charging a volley
    if ((m.aimT ?? 0) > 0) {
      const k = 1 - (m.aimT ?? 0) / 0.7
      ctx.save(); ctx.strokeStyle = 'rgba(159,224,255,' + (0.25 + 0.6 * k).toFixed(3) + ')'; ctx.lineWidth = 1 + k * 2; ctx.setLineDash([10, 8])
      ctx.beginPath(); ctx.moveTo(m.pos.x, m.pos.y - hov); ctx.lineTo(p.pos.x, p.pos.y); ctx.stroke(); ctx.restore()
    }
    ctx.save(); ctx.translate(m.pos.x, m.pos.y)
    ctx.fillStyle = 'rgba(0,0,0,0.3)'; ctx.beginPath(); ctx.ellipse(0, 4, 13 * sc, 5 * sc, 0, 0, Math.PI * 2); ctx.fill()   // ground shadow — it floats
    ctx.translate(0, -hov); ctx.scale(sc, sc)
    // halo ring + fins
    ctx.strokeStyle = hw ? '#fff' : 'rgba(159,224,255,0.6)'; ctx.lineWidth = 2; ctx.beginPath(); ctx.ellipse(0, 0, 22, 8, t * 0.8, 0, Math.PI * 2); ctx.stroke()
    ctx.fillStyle = hw ? '#fff' : '#4b4560'
    for (const sd of [-1, 1]) { ctx.beginPath(); ctx.moveTo(sd * 10, -4); ctx.lineTo(sd * 26, -12 + Math.sin(t * 8) * 3); ctx.lineTo(sd * 18, 4); ctx.closePath(); ctx.fill() }
    const og = ctx.createRadialGradient(-4, -4, 1, 0, 0, 14); og.addColorStop(0, '#9c96b2'); og.addColorStop(1, '#2c2838')
    ctx.fillStyle = hw ? '#fff' : og; ctx.beginPath(); ctx.arc(0, 0, 13, 0, Math.PI * 2); ctx.fill(); ctx.strokeStyle = '#17141f'; ctx.lineWidth = 1.5; ctx.stroke()
    // the eye tracks the hunter and flares while aiming
    const ex = Math.cos(face) * 5, ey = Math.sin(face) * 5, ch = (m.aimT ?? 0) > 0 ? 1 : 0
    ctx.save(); ctx.fillStyle = ch ? '#ffffff' : '#9fe0ff'; ctx.shadowColor = '#9fe0ff'; ctx.shadowBlur = 10 + ch * 12
    ctx.beginPath(); ctx.arc(ex, ey, 4.5 + ch * 1.5, 0, Math.PI * 2); ctx.fill(); ctx.restore()
    ctx.restore()
  } else {
    const swing = (m.swing ?? 0) > 0, open = (m.open ?? 0) > 0
    // heavy-swing wind-up: the danger cone
    if (swing) {
      const k = 1 - (m.swing ?? 0) / 0.85
      ctx.save(); ctx.fillStyle = 'rgba(230,90,80,' + (0.12 + 0.2 * k).toFixed(3) + ')'; ctx.strokeStyle = 'rgba(255,120,100,' + (0.5 + 0.5 * k).toFixed(3) + ')'; ctx.lineWidth = 2
      ctx.beginPath(); ctx.moveTo(m.pos.x, m.pos.y); ctx.arc(m.pos.x, m.pos.y, 138, face - 1.0, face + 1.0); ctx.closePath(); ctx.fill(); ctx.stroke()
      ctx.fillStyle = 'rgba(255,120,100,0.3)'; ctx.beginPath(); ctx.moveTo(m.pos.x, m.pos.y); ctx.arc(m.pos.x, m.pos.y, 138 * k, face - 1.0, face + 1.0); ctx.closePath(); ctx.fill(); ctx.restore()
    }
    ctx.save(); ctx.translate(m.pos.x, m.pos.y); ctx.scale(sc, sc)
    ctx.fillStyle = 'rgba(0,0,0,0.3)'; ctx.beginPath(); ctx.ellipse(3, 5, 20, 15, 0, 0, Math.PI * 2); ctx.fill()
    ctx.rotate(face)
    const stp = Math.sin(m.legPhase) * 4
    ctx.fillStyle = hw ? '#fff' : '#3a3448'; for (const sd of [-1, 1]) { ctx.beginPath(); ctx.ellipse(-4 + sd * stp, sd * 8, 7, 5, 0, 0, Math.PI * 2); ctx.fill() }
    // body + helm
    const bg2 = ctx.createRadialGradient(-4, -4, 2, 0, 0, 18); bg2.addColorStop(0, '#9a96aa'); bg2.addColorStop(1, '#46415a')
    ctx.fillStyle = hw ? '#fff' : bg2; ctx.beginPath(); ctx.arc(0, 0, 16, 0, Math.PI * 2); ctx.fill(); ctx.strokeStyle = '#17141f'; ctx.lineWidth = 2; ctx.stroke()
    ctx.fillStyle = hw ? '#fff' : '#6d687e'; ctx.beginPath(); ctx.arc(3, 0, 8, 0, Math.PI * 2); ctx.fill()
    ctx.fillStyle = '#b9a6ff'; ctx.fillRect(7, -3, 3, 6)
    // mace: raised on wind-up
    const ma = swing ? -2.2 + (1 - (m.swing ?? 0) / 0.85) * 0.4 : open ? 0.9 : -0.6
    ctx.save(); ctx.translate(0, -13); ctx.rotate(ma)
    ctx.strokeStyle = '#3b2f25'; ctx.lineWidth = 3; ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(24, 0); ctx.stroke()
    ctx.fillStyle = hw ? '#fff' : '#8a8598'; ctx.beginPath(); ctx.arc(26, 0, 6, 0, Math.PI * 2); ctx.fill(); ctx.restore()
    // tower shield: up in front — lowered to the side when open
    ctx.save()
    if (open) { ctx.translate(-2, 18); ctx.rotate(0.9) } else ctx.translate(19, 2)
    ctx.fillStyle = hw ? '#fff' : '#5b566e'; ctx.fillRect(-4, -19, 8, 38)
    ctx.strokeStyle = '#c9ccd6'; ctx.lineWidth = 1.5; ctx.strokeRect(-4, -19, 8, 38)
    ctx.fillStyle = '#b9a6ff'; ctx.fillRect(-1.5, -6, 3, 12)
    ctx.restore()
    ctx.restore()
    if (open) { ctx.save(); ctx.font = '7px "Press Start 2P",monospace'; ctx.textAlign = 'center'; ctx.fillStyle = 'rgba(255,220,120,' + (0.6 + 0.4 * Math.sin(t * 12)).toFixed(3) + ')'; ctx.fillText('OPEN!', m.pos.x, m.pos.y - 34); ctx.restore() }
  }
  // health pip bar + damage-type tag
  const bw = m.kind === 'guard' ? 40 : 32, by = m.pos.y - (m.kind === 'sentry' ? 50 : 30)
  ctx.fillStyle = 'rgba(0,0,0,0.6)'; ctx.fillRect(m.pos.x - bw / 2, by, bw, 4)
  ctx.fillStyle = m.kind === 'sentry' ? '#5fe0ff' : '#E74C3C'; ctx.fillRect(m.pos.x - bw / 2, by, bw * clamp(m.hp / m.maxHp, 0, 1), 4)
  ctx.font = '6px "Press Start 2P",monospace'; ctx.textAlign = 'center'; ctx.fillStyle = m.kind === 'sentry' ? 'rgba(95,224,255,0.85)' : 'rgba(231,76,60,0.9)'
  ctx.fillText(m.kind === 'sentry' ? '✷' : '⚔', m.pos.x, by - 3)
}
// sentry mortars aimed at a hunter hiding behind cover
function renderWardenFx(ctx: CanvasRenderingContext2D, g: GS, t: number) {
  const w = g.warden; if (!w) return
  for (const m of g.minions) if (m.hp > 0 && m.kind === 'clone') renderCloneTele(ctx, m, t)
  for (const mo of w.mortars) {
    const k = clamp(1 - mo.t, 0, 1)
    ctx.save(); ctx.fillStyle = 'rgba(159,224,255,' + (0.1 + 0.2 * k).toFixed(3) + ')'; ctx.beginPath(); ctx.arc(mo.pos.x, mo.pos.y, mo.r, 0, Math.PI * 2); ctx.fill()
    ctx.strokeStyle = 'rgba(159,224,255,' + (0.5 + 0.5 * Math.sin(t * 18)).toFixed(3) + ')'; ctx.lineWidth = 2.5; ctx.beginPath(); ctx.arc(mo.pos.x, mo.pos.y, mo.r, 0, Math.PI * 2); ctx.stroke()
    ctx.fillStyle = 'rgba(159,224,255,0.35)'; ctx.beginPath(); ctx.arc(mo.pos.x, mo.pos.y, mo.r * k, 0, Math.PI * 2); ctx.fill()
    // the falling shell
    ctx.fillStyle = '#d6f4ff'; ctx.beginPath(); ctx.arc(mo.pos.x, mo.pos.y - (1 - k) * 160, 6, 0, Math.PI * 2); ctx.fill()
    ctx.restore()
  }
}
function renderMinions(ctx: CanvasRenderingContext2D, g: GS, t: number) {
  void t
  g.minions.forEach(m => {
    if (m.drake) { renderWhelp(ctx, m, t); return }
    if (m.kind) { renderWardenMinion(ctx, g, m, t); return }
    const hw = m.hitFlash > 0 && Math.sin(m.hitFlash * 80) > 0
    const sc = m.spawnAnim > 0 ? clamp(1 - m.spawnAnim / 0.45, 0.1, 1) : 1
    ctx.save(); ctx.translate(m.pos.x, m.pos.y); ctx.scale(sc, sc)
    ctx.shadowColor = '#8E44AD'; ctx.shadowBlur = 8
    // 8 scuttling legs
    ctx.strokeStyle = hw ? '#FFF' : '#5B2C7A'; ctx.lineWidth = 2; ctx.lineCap = 'round'
    for (let i = 0; i < 8; i++) {
      const side = i < 4 ? -1 : 1, li = i % 4
      const baseA = (side === -1 ? Math.PI : 0) + (li - 1.5) * 0.5
      const wave = Math.sin(m.legPhase + i * 0.7) * 0.35
      const kx = Math.cos(baseA + wave) * 9, ky = Math.sin(baseA + wave) * 9
      const tx = Math.cos(baseA + wave * 1.6) * 15, ty = Math.sin(baseA + wave * 1.6) * 15
      ctx.beginPath(); ctx.moveTo(0, 0); ctx.quadraticCurveTo(kx, ky, tx, ty); ctx.stroke()
    }
    ctx.lineCap = 'butt'
    ctx.fillStyle = hw ? '#FFF' : '#3D1560'; ctx.beginPath(); ctx.ellipse(2, 0, 9, 7, 0, 0, Math.PI * 2); ctx.fill()
    ctx.fillStyle = hw ? '#FFF' : '#5D1E8A'; ctx.beginPath(); ctx.arc(-6, 0, 5, 0, Math.PI * 2); ctx.fill()
    ctx.fillStyle = '#FF3355'; ctx.shadowColor = '#FF0000'; ctx.shadowBlur = 6
    ctx.beginPath(); ctx.arc(-8, -2, 1.6, 0, Math.PI * 2); ctx.arc(-8, 2, 1.6, 0, Math.PI * 2); ctx.fill()
    if (m.hp < m.maxHp) { ctx.shadowBlur = 0; ctx.fillStyle = 'rgba(0,0,0,0.6)'; ctx.fillRect(-10, -16, 20, 3); ctx.fillStyle = '#C0392B'; ctx.fillRect(-10, -16, 20 * (m.hp / m.maxHp), 3) }
    ctx.restore()
  })
}

function renderPlayerDeath(ctx: CanvasRenderingContext2D, g: GS, t: number) {
  const p = g.player, total = 2.6, prog = clamp(1 - g.playerDeathAnim / total, 0, 1)
  const x = p.pos.x, y = p.pos.y
  // dark pool spreading beneath the fallen hunter
  ctx.save(); ctx.globalAlpha = Math.min(0.7, prog * 1.2)
  const pool = ctx.createRadialGradient(x, y + 8, 2, x, y + 8, 32 + prog * 44)
  pool.addColorStop(0, 'rgba(95,0,0,0.9)'); pool.addColorStop(1, 'rgba(40,0,0,0)')
  ctx.fillStyle = pool; ctx.beginPath(); ctx.ellipse(x, y + 8, 32 + prog * 44, 14 + prog * 20, 0, 0, Math.PI * 2); ctx.fill()
  ctx.restore()
  // body — collapsing, fading, reddening, sinking
  const sink = prog * 9, r = Math.max(1, 16 * (1 - prog * 0.5))
  ctx.save(); ctx.globalAlpha = 1 - prog * 0.78
  ctx.shadowColor = '#FF0000'; ctx.shadowBlur = 16
  const bg = ctx.createRadialGradient(x - 3, y - 3 + sink, 0, x, y + sink, r)
  bg.addColorStop(0, '#F1948A'); bg.addColorStop(0.6, '#C0392B'); bg.addColorStop(1, '#5b0a0a')
  ctx.fillStyle = bg; ctx.beginPath(); ctx.arc(x, y + sink, r, 0, Math.PI * 2); ctx.fill()
  ctx.globalAlpha = (1 - prog) * 0.8; ctx.strokeStyle = '#2a0000'; ctx.lineWidth = 1.5
  for (let i = 0; i < 5; i++) { const a = i / 5 * Math.PI * 2 + prog; ctx.beginPath(); ctx.moveTo(x, y + sink); ctx.lineTo(x + Math.cos(a) * r, y + sink + Math.sin(a) * r); ctx.stroke() }
  ctx.restore()
  // soul wisp drifting up
  ctx.save(); ctx.globalAlpha = Math.max(0, 0.65 - prog * 0.65)
  ctx.fillStyle = 'rgba(220,230,255,0.85)'; ctx.shadowColor = '#aaccff'; ctx.shadowBlur = 12
  ctx.beginPath(); ctx.arc(x + Math.sin(t * 3) * 6, y - prog * 64, 4 * (1 - prog), 0, Math.PI * 2); ctx.fill()
  ctx.restore()
}

function render(ctx: CanvasRenderingContext2D, g: GS, wpn: WeaponDef, bossId: BossId, gear: GearId[], t: number) {
  ctx.save()
  if (SHAKE_ON && g.screenShake>0.05) ctx.translate(rnd(-g.screenShake*8,g.screenShake*8),rnd(-g.screenShake*8,g.screenShake*8))
  const bossDef=BOSS_DEFS[bossId]
  ctx.save(); ctx.scale(g.zoom, g.zoom); ctx.translate(-g.camX,-g.camY)
  renderArena(ctx,bossDef.arenaType,t,g)
  renderEnvObjects(ctx,g,bossDef.arenaType,t)
  if (g.phase==='dying' && bossId===8) {
    renderHazards(ctx,g); renderBoulders(ctx,g); renderDragon(ctx,g,t); renderParticles(ctx,g); renderFx(ctx,g,t)
    renderPlayer(ctx,g,wpn,gear,t); renderDamageNumbers(ctx,g)
  } else if (g.phase==='dying') {
    renderParticles(ctx,g); renderBossDeath(ctx,g,bossId)
    renderPlayer(ctx,g,wpn,gear,t); renderDamageNumbers(ctx,g)
  } else if (g.phase==='player_dying') {
    renderHazards(ctx,g); renderBoulders(ctx,g); renderProjectiles(ctx,g,t)
    renderBoss(ctx,g,bossId,t); renderMinions(ctx,g,t)
    renderParticles(ctx,g); renderPlayerDeath(ctx,g,t)
  } else {
    renderHazards(ctx,g); renderSlowTraps(ctx,g,t); renderBoulders(ctx,g); renderTelegraph(ctx,g,bossId,t); renderGolemChannel(ctx,g,t); renderWardenFx(ctx,g,t); renderDragonFx(ctx,g,t)
    renderSkyArrows(ctx,g,t); renderParticles(ctx,g); renderProjectiles(ctx,g,t)
    if (bossId===2 && g.griffinState.mode===1) {
      // griffin swoop-dive telegraph (where it will dive)
      const b2=g.boss, gd=g.griffinState.dive, pl=0.5+0.5*Math.sin(t*18)
      ctx.save(); ctx.strokeStyle=`rgba(120,235,255,${0.5+0.4*pl})`; ctx.lineWidth=3+pl*2; ctx.setLineDash([16,9]); ctx.shadowColor='#00EEFF'; ctx.shadowBlur=14
      ctx.beginPath(); ctx.moveTo(b2.pos.x,b2.pos.y); ctx.lineTo(b2.pos.x+gd.x*620,b2.pos.y+gd.y*620); ctx.stroke(); ctx.setLineDash([])
      const ex=b2.pos.x+gd.x*620, ey=b2.pos.y+gd.y*620, aa=Math.atan2(gd.y,gd.x)
      ctx.beginPath(); ctx.moveTo(ex,ey); ctx.lineTo(ex-Math.cos(aa-0.4)*22,ey-Math.sin(aa-0.4)*22); ctx.moveTo(ex,ey); ctx.lineTo(ex-Math.cos(aa+0.4)*22,ey-Math.sin(aa+0.4)*22); ctx.stroke()
      ctx.restore()
    }
    renderKin(ctx,g,t); renderBoss(ctx,g,bossId,t); renderMinions(ctx,g,t); renderPlayer(ctx,g,wpn,gear,t)
    renderFx(ctx,g,t); renderSpeech(ctx,g)
    if (g.manaShieldTimer > 0) {
      const p = g.player, sp = 0.6 + 0.4 * Math.sin(t * 10), a = Math.min(1, g.manaShieldTimer * 2)
      const dth = weaponTheme(getWeaponId(wpn, gear))
      ctx.save(); ctx.translate(p.pos.x, p.pos.y); ctx.globalCompositeOperation = 'lighter'
      ctx.shadowColor = dth.main; ctx.shadowBlur = 16
      const gr = ctx.createRadialGradient(0, 0, 8, 0, 0, 30)
      gr.addColorStop(0, hexA(dth.main, 0)); gr.addColorStop(0.7, hexA(dth.main, 0.12)); gr.addColorStop(1, hexA(dth.accent, 0.5 * sp))
      ctx.globalAlpha = a; ctx.fillStyle = gr; ctx.beginPath(); ctx.arc(0, 0, 28, 0, Math.PI * 2); ctx.fill()
      ctx.globalAlpha = a * 0.85; ctx.strokeStyle = dth.accent; ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(0, 0, 28, 0, Math.PI * 2); ctx.stroke()
      ctx.globalAlpha = a * 0.35; ctx.lineWidth = 1
      for (let i = 0; i < 6; i++) { const aa = t * 0.6 + i / 6 * Math.PI * 2; ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(Math.cos(aa) * 28, Math.sin(aa) * 28); ctx.stroke() }
      ctx.restore()
    }
    renderDamageNumbers(ctx,g)
    if (g.tooCloseFlash > 0) {
      const p = g.player, a = Math.min(1, g.tooCloseFlash * 1.6)
      ctx.save(); ctx.globalAlpha = a
      ctx.strokeStyle = '#FF5555'; ctx.lineWidth = 2; ctx.setLineDash([5,4])
      ctx.beginPath(); ctx.arc(p.pos.x, p.pos.y, 24, 0, Math.PI*2); ctx.stroke(); ctx.setLineDash([])
      ctx.fillStyle = '#FF7777'; ctx.shadowColor = '#FF0000'; ctx.shadowBlur = 8
      ctx.font = 'bold 9px "Press Start 2P", monospace'; ctx.textAlign = 'center'
      ctx.fillText('TOO CLOSE', p.pos.x, p.pos.y - 34)
      ctx.restore()
    }
  }
  ctx.restore()
  if (g.phase==='playing') renderHUD(ctx,g,wpn,bossDef,gear,t)
  if (g.dragon && g.phase==='playing') renderDragonHud(ctx,g,t)
  if (g.phase==='cutscene') renderCutscene(ctx,g,t)
  // ── cinematic death sequence overlay ──
  if (g.phase==='player_dying') {
    const total = 2.6, prog = clamp(1 - g.playerDeathAnim / total, 0, 1)
    if (prog < 0.14) { ctx.fillStyle = `rgba(170,18,18,${(0.14-prog)/0.14*0.6})`; ctx.fillRect(0,0,CW,CH) }   // impact flash
    const vg = ctx.createRadialGradient(CW/2, CH/2, CH*0.10, CW/2, CH/2, CH*0.98)
    vg.addColorStop(0, `rgba(24,0,0,${0.10+prog*0.45})`); vg.addColorStop(1, `rgba(0,0,0,${0.35+prog*0.6})`)
    ctx.fillStyle = vg; ctx.fillRect(0,0,CW,CH)
    ctx.fillStyle = `rgba(0,0,0,${Math.min(0.5, prog*0.65)})`; ctx.fillRect(0, CH*0.5-56, CW, 112)
    const tShow = clamp((prog-0.30)/0.32, 0, 1)
    if (tShow > 0) {
      ctx.save(); ctx.textAlign='center'; ctx.globalAlpha = tShow
      ctx.translate(CW/2, CH/2); ctx.scale(1.35 - tShow*0.35, 1.35 - tShow*0.35)   // slams in from large
      ctx.fillStyle = '#8a0e0e'; ctx.shadowColor = '#ff1a1a'; ctx.shadowBlur = 28
      ctx.font = 'bold 30px "Press Start 2P", monospace'; ctx.fillText('YOU DIED', 0, 2)
      ctx.shadowBlur = 0; ctx.strokeStyle = `rgba(180,30,30,${tShow})`; ctx.lineWidth = 2
      const ul = tShow*210; ctx.beginPath(); ctx.moveTo(-ul, 24); ctx.lineTo(ul, 24); ctx.stroke()
      ctx.font = '9px "Press Start 2P", monospace'; ctx.fillStyle = `rgba(170,130,128,${tShow})`
      ctx.fillText('SLAIN BY THE ' + bossDef.name.toUpperCase().replace(/^THE /, ''), 0, 44)
      ctx.restore(); ctx.textAlign='left'
    }
    if (prog > 0.82) { ctx.fillStyle = `rgba(0,0,0,${(prog-0.82)/0.18})`; ctx.fillRect(0,0,CW,CH) }   // fade to black handoff
  }
  if (g.playerDmgFlash > 0) {
    const a = Math.min(0.85, g.playerDmgFlash * 0.75)
    const vgn = ctx.createRadialGradient(CW/2, CH/2, CH*0.05, CW/2, CH/2, CH*0.82)
    vgn.addColorStop(0, 'rgba(220,0,0,0)')
    vgn.addColorStop(0.55, `rgba(225,10,10,${a*0.45})`)
    vgn.addColorStop(1, `rgba(225,10,10,${a})`)
    ctx.fillStyle = vgn; ctx.fillRect(0, 0, CW, CH)
    // punchy full-screen flash on the frame of impact, then it falls off fast
    const impact = Math.max(0, g.playerDmgFlash - 0.5)
    if (impact > 0) { ctx.fillStyle = `rgba(255,70,70,${impact * 0.7})`; ctx.fillRect(0, 0, CW, CH) }
  }
  if (g.phaseBanner) {
    const pb = g.phaseBanner, a = Math.min(1, pb.timer / 0.5)
    const isP3 = pb.text.includes('3')
    ctx.save(); ctx.globalAlpha = a; ctx.textAlign = 'center'
    ctx.fillStyle = isP3 ? 'rgba(40,4,10,0.6)' : 'rgba(34,12,4,0.55)'
    ctx.fillRect(0, CH * 0.28, CW, 66)
    ctx.fillStyle = isP3 ? '#FF5566' : '#FF9A3C'; ctx.shadowColor = isP3 ? '#FF0033' : '#FF6600'; ctx.shadowBlur = 16
    ctx.font = 'bold 20px "Press Start 2P", monospace'
    ctx.fillText(pb.text, CW / 2, CH * 0.28 + 30)
    ctx.shadowBlur = 0; ctx.fillStyle = '#E8E6E0'; ctx.font = '9px "Press Start 2P", monospace'
    ctx.fillText(pb.sub, CW / 2, CH * 0.28 + 52)
    ctx.restore(); ctx.textAlign = 'left'
  }
  // ── cinematic boss intro — slams the boss name on screen as the fight opens ──
  if (g.introTimer > 0 && g.phase === 'playing') {
    const total = 2.6, it = g.introTimer
    const inP = clamp((total - it) / 0.45, 0, 1)   // slam/scale in
    const outA = clamp(it / 0.6, 0, 1)             // fade out near the end
    const a = Math.min(inP, outA)
    const ec = bossDef.element === 'poison' ? '#b370e0' : bossDef.element === 'fire' ? '#ff8a1a' : bossDef.element === 'earth' ? '#e0a860' : bossDef.element === 'spirit' ? '#b9a6ff' : bossDef.element === 'royal' ? (bossId === 7 ? '#ff7a6a' : '#ffd98a') : '#5fe6ff'
    const topY = CH * 0.30
    ctx.save(); ctx.globalAlpha = a; ctx.textAlign = 'center'
    ctx.fillStyle = 'rgba(0,0,0,0.55)'; ctx.fillRect(0, topY, CW, 96)
    ctx.fillStyle = ec; ctx.shadowColor = ec; ctx.shadowBlur = 5
    ctx.fillRect(0, topY, CW * inP, 2); ctx.fillRect(CW * (1 - inP), topY + 94, CW * inP, 2)
    ctx.shadowBlur = 0
    ctx.font = '7px "Press Start 2P",monospace'; ctx.fillStyle = '#A09880'
    ctx.fillText('— NOW ENTERING —', CW / 2, topY + 24)
    ctx.save(); ctx.translate(CW / 2, topY + 54); const sc = 1.28 - 0.28 * inP; ctx.scale(sc, sc)
    ctx.font = 'bold 26px "Press Start 2P",monospace'; ctx.lineWidth = 4; ctx.lineJoin = 'round'; ctx.strokeStyle = 'rgba(0,0,0,0.8)'
    ctx.shadowColor = ec; ctx.shadowBlur = 22
    ctx.strokeText(bossDef.name.toUpperCase(), 0, 0); ctx.fillStyle = ec; ctx.fillText(bossDef.name.toUpperCase(), 0, 0)
    ctx.restore()
    ctx.font = '8px "Press Start 2P",monospace'; ctx.shadowBlur = 0; ctx.fillStyle = '#E8E6E0'
    ctx.fillText(bossId === 7 ? 'YOUR WEAPON  ⚔  YOUR ARMOUR  ⚔  YOUR ABILITIES' : `${bossDef.element.toUpperCase()}  ⚔  THE HUNT BEGINS`, CW / 2, topY + 82)
    ctx.restore(); ctx.textAlign = 'left'
  }
  ctx.restore()
}
// the little one's view of the end of the Hunt
function renderCutscene(ctx: CanvasRenderingContext2D, g: GS, t: number) {
  const c = g.cut; if (!c) return
  const T = c.t
  ctx.save(); ctx.textAlign = 'center'
  // its eyes: heavy dark vignette, the edges of a hood
  const vg = ctx.createRadialGradient(CW / 2, CH / 2, CH * 0.22, CW / 2, CH / 2, CH * 0.95)
  vg.addColorStop(0, 'rgba(0,0,0,0)'); vg.addColorStop(1, 'rgba(0,0,0,' + clamp(T / 1.2, 0, 1) * 0.85 + ')')
  ctx.fillStyle = vg; ctx.fillRect(0, 0, CW, CH)
  // the dragon over the court, far off and enormous
  if (T > 11.4 && T < 17.5) {
    const k = (T - 11.4) / 6.1
    drawDragon(ctx, CW + 220 - k * (CW + 500), CH * 0.22 + Math.sin(k * 5) * 10, 0.9, t, Math.min(1, Math.min(k * 4, (1 - k) * 4)) * 0.9)
    // its shadow sweeps the floor
    drawDragon(ctx, CW * 1.2 - k * CW * 1.6, CH * 0.65, 3.2, t, 0.22 * Math.min(1, Math.min(k * 4, (1 - k) * 4)), '#000000', 'rgba(0,0,0,0)')
  }
  // letterbox
  const lb = clamp(T / 0.9, 0, 1) * CH * 0.13
  ctx.fillStyle = '#000'; ctx.fillRect(0, 0, CW, lb); ctx.fillRect(0, CH - lb, CW, lb)
  // HUNT COMPLETE
  if (T < 3.0) {
    if (T < 0.3) { ctx.fillStyle = 'rgba(255,255,255,' + (1 - T / 0.3) * 0.8 + ')'; ctx.fillRect(0, 0, CW, CH) }
    const a = Math.min(1, T / 0.25, (3.0 - T) / 0.6)
    ctx.globalAlpha = a; ctx.font = 'bold 28px "Press Start 2P", monospace'; ctx.fillStyle = '#F1C40F'; ctx.shadowColor = '#F1C40F'; ctx.shadowBlur = 26
    ctx.save(); ctx.translate(CW / 2, CH * 0.42); const sc = 1.25 - 0.25 * Math.min(1, T / 0.35); ctx.scale(sc, sc); ctx.fillText('HUNT COMPLETE', 0, 0); ctx.restore()
    ctx.shadowBlur = 0; ctx.font = '9px "Press Start 2P", monospace'; ctx.fillStyle = '#e8dcc0'; ctx.fillText('THE HOLLOW KING HAS FALLEN', CW / 2, CH * 0.42 + 32)
    ctx.globalAlpha = 1
  }
  // dialogue (typed out)
  const lines = [
    { a: 3.6, b: 8.4, who: 'THE HOLLOW KING', col: '#ffd98a', text: 'You know the way out. Get them there.' },
    { a: 11.2, b: 15.6, who: 'THE HUNTER', col: '#e8dcc0', text: 'I\u2019m sorry. His army can\u2019t grow back.' },
  ]
  for (const ln of lines) {
    if (T < ln.a || T > ln.b) continue
    const a = Math.min(1, (T - ln.a) / 0.3, (ln.b - T) / 0.4), n = Math.floor((T - ln.a) * 26)
    ctx.globalAlpha = a
    ctx.font = '8px "Press Start 2P", monospace'; ctx.fillStyle = ln.col; ctx.fillText(ln.who, CW / 2, CH - lb + 22)
    ctx.font = '12px "Press Start 2P", monospace'; ctx.fillStyle = '#ffffff'; ctx.shadowColor = '#000'; ctx.shadowBlur = 6
    ctx.fillText(ln.text.slice(0, n), CW / 2, CH - lb + 48); ctx.shadowBlur = 0
    ctx.globalAlpha = 1
  }
  // the turn
  if (T > 16.2) {
    const a = Math.min(1, (T - 16.2) / 0.5)
    ctx.globalAlpha = a
    ctx.fillStyle = 'rgba(0,0,0,0.55)'; ctx.fillRect(0, CH * 0.34, CW, 84)
    ctx.font = 'bold 24px "Press Start 2P", monospace'; ctx.fillStyle = '#ff7a6a'; ctx.shadowColor = '#ff3a2a'; ctx.shadowBlur = 20
    ctx.fillText('THE HUNTER', CW / 2, CH * 0.34 + 40); ctx.shadowBlur = 0
    ctx.font = '8px "Press Start 2P", monospace'; ctx.fillStyle = '#e8dcc0'; ctx.fillText('The hero turns toward you. Run, little one.', CW / 2, CH * 0.34 + 66)
    ctx.globalAlpha = 1
  }
  if (T > CUT_END - 0.7) { ctx.fillStyle = 'rgba(0,0,0,' + clamp((T - (CUT_END - 0.7)) / 0.7, 0, 1) + ')'; ctx.fillRect(0, 0, CW, CH) }
  ctx.font = '6px "Press Start 2P", monospace'; ctx.fillStyle = 'rgba(232,220,192,0.55)'; ctx.textAlign = 'right'
  ctx.fillText(TOUCH_HUD ? '' : 'ENTER TO SKIP', CW - 14, CH - 10)
  ctx.restore()
}
/* ═══ FASTEST-KILL LEADERBOARD ═══ */
function fmtKillTime(ms: number): string {
  const t = ms / 1000
  if (t < 60) return t.toFixed(1) + 's'
  const m = Math.floor(t / 60)
  const s = t % 60
  return `${m}:${s.toFixed(1).padStart(4, '0')}`
}

interface BossRunRow { rank: number; username: string; timeMs: number; isCurrentUser: boolean }
function BossLeaderboard({ boss, refreshKey = 0, highlightRank, apiBase = '', authToken = null }: { boss: number; refreshKey?: number; highlightRank?: number | null; apiBase?: string; authToken?: string | null }) {
  const [rows, setRows] = useState<BossRunRow[]>([])
  const [loading, setLoading] = useState(true)
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    let alive = true
    setLoading(true)
    fetch(`${apiBase}/api/boss-hunter/leaderboard/${boss}`, authToken ? { headers: { Authorization: `Bearer ${authToken}` } } : undefined)
      .then(r => r.json())
      .then(d => { if (alive) { setRows(Array.isArray(d) ? d : []); setFailed(false); setLoading(false) } })
      .catch(() => { if (alive) { setRows([]); setFailed(true); setLoading(false) } })
    return () => { alive = false }
  }, [boss, refreshKey, apiBase, authToken])
  return (
    <div style={{ background: 'rgba(0,0,0,0.5)', border: '1px solid #C89B3C40', borderRadius: 8, padding: '12px 14px', fontFamily: '"Press Start 2P",monospace' }}>
      <div style={{ fontSize: 8, color: '#C89B3C', letterSpacing: 1, marginBottom: 10, textAlign: 'center' }}>🏆 FASTEST KILLS</div>
      {loading ? (
        <div style={{ fontSize: 7, color: '#a09880', textAlign: 'center' }}>Loading…</div>
      ) : failed ? (
        <div style={{ fontSize: 7, color: '#a09880', textAlign: 'center', lineHeight: 1.9 }}>Offline — boards load<br />when you&apos;re connected</div>
      ) : rows.length === 0 ? (
        <div style={{ fontSize: 7, color: '#a09880', textAlign: 'center', lineHeight: 1.9 }}>No kills yet —<br />be the first!</div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          {rows.map(r => {
            const medal = r.rank === 1 ? '🥇' : r.rank === 2 ? '🥈' : r.rank === 3 ? '🥉' : `#${r.rank}`
            const hot = r.isCurrentUser && highlightRank === r.rank
            return (
              <div key={r.rank} style={{
                display: 'flex', alignItems: 'center', gap: 8, fontSize: 7.5,
                color: r.isCurrentUser ? '#C89B3C' : '#d8d2c4',
                background: hot ? 'rgba(200,155,60,0.16)' : 'transparent',
                borderRadius: 4, padding: hot ? '2px 4px' : 0,
              }}>
                <span style={{ width: 20, textAlign: 'center' }}>{medal}</span>
                <span style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{r.username}{r.isCurrentUser ? ' ★' : ''}</span>
                <span style={{ color: r.rank <= 3 ? '#fff' : '#a8e0b0' }}>{fmtKillTime(r.timeMs)}</span>
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}

/* ═══ PREPARE-SCREEN VECTOR ART — hand-drawn inline SVG (crisp & scalable, no emoji) ═══ */
function prepIcon(size: number, color: string, body: JSX.Element): JSX.Element {
  return <svg width={size} height={size} viewBox="0 0 100 100" style={{ display: 'block', filter: `drop-shadow(0 0 7px ${color}bb)` }}>{body}</svg>
}
function bossSvg(bossId: number, color: string, size: number): JSX.Element {
  if (bossId === 0) return prepIcon(size, color, <g>
    <g fill="none" stroke={color} strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
      <path d="M50 46 L30 34 L16 40" /><path d="M50 50 L28 50 L12 55" /><path d="M50 55 L30 62 L16 72" /><path d="M50 60 L33 70 L21 82" />
      <path d="M50 46 L70 34 L84 40" /><path d="M50 50 L72 50 L88 55" /><path d="M50 55 L70 62 L84 72" /><path d="M50 60 L67 70 L79 82" />
    </g>
    <ellipse cx="50" cy="60" rx="16" ry="20" fill={color} fillOpacity="0.25" stroke={color} strokeWidth="2.5" />
    <ellipse cx="50" cy="39" rx="11" ry="10" fill={color} fillOpacity="0.3" stroke={color} strokeWidth="2.5" />
    <path d="M46 47 L44 55 M54 47 L56 55" fill="none" stroke={color} strokeWidth="2.5" strokeLinecap="round" />
    <g fill="#ff4757"><circle cx="45.5" cy="37" r="2" /><circle cx="54.5" cy="37" r="2" /><circle cx="42" cy="41" r="1.5" /><circle cx="58" cy="41" r="1.5" /></g>
  </g>)
  if (bossId === 1) return prepIcon(size, color, <g strokeLinejoin="round">
    <path d="M46 30 Q34 12 22 8 Q40 18 50 34 Z" fill={color} fillOpacity="0.55" stroke={color} strokeWidth="2" />
    <path d="M28 42 Q40 28 58 38 L86 50 L83 56 L58 58 L36 60 Q26 54 28 42 Z" fill={color} fillOpacity="0.28" stroke={color} strokeWidth="2.5" />
    <path d="M44 60 L80 56 L70 70 L46 67 Z" fill={color} fillOpacity="0.18" stroke={color} strokeWidth="2.5" />
    <path d="M58 58 l3 6 l3 -6 z M66 57 l3 6 l3 -6 z" fill="#f0ead6" />
    <circle cx="44" cy="47" r="4" fill="#fff" /><circle cx="44" cy="47" r="2.2" fill={color} />
    <circle cx="82" cy="52" r="2" fill={color} />
  </g>)
  if (bossId === 2) return prepIcon(size, color, <g strokeLinejoin="round">
    <path d="M50 52 Q24 30 8 44 Q24 44 34 54 Q16 52 12 66 Q34 58 50 60 Z" fill={color} fillOpacity="0.22" stroke={color} strokeWidth="2" />
    <path d="M50 52 Q76 30 92 44 Q76 44 66 54 Q84 52 88 66 Q66 58 50 60 Z" fill={color} fillOpacity="0.22" stroke={color} strokeWidth="2" />
    <path d="M44 58 L42 82 L58 82 L56 58 Z" fill={color} fillOpacity="0.2" stroke={color} strokeWidth="2" />
    <path d="M44 34 L40 22 M50 32 L50 20 M56 34 L60 24" fill="none" stroke={color} strokeWidth="2.5" strokeLinecap="round" />
    <circle cx="50" cy="44" r="10" fill={color} fillOpacity="0.3" stroke={color} strokeWidth="2.5" />
    <path d="M59 41 L72 45 L59 49 Z" fill="#dcad3c" stroke="#7d5811" strokeWidth="1" />
    <circle cx="52" cy="42" r="2" fill="#fff" />
  </g>)
  // Hollow King — a spiked crown over a dark great helm, the scepter behind
  if (bossId === 8) return prepIcon(size, color, <g strokeLinejoin="round">
    <path d="M50 46 L16 22 L22 40 L6 41 L21 53 L11 64 L37 57 Z" fill={color} fillOpacity="0.25" stroke={color} strokeWidth="2.2" />
    <path d="M50 46 L84 22 L78 40 L94 41 L79 53 L89 64 L63 57 Z" fill={color} fillOpacity="0.25" stroke={color} strokeWidth="2.2" />
    <path d="M50 74 Q44 86 54 94" fill="none" stroke={color} strokeWidth="3" strokeLinecap="round" />
    <ellipse cx="50" cy="57" rx="11" ry="17" fill={color} fillOpacity="0.35" stroke={color} strokeWidth="2.4" />
    <path d="M42 31 L50 19 L58 31 L56 41 L44 41 Z" fill={color} fillOpacity="0.4" stroke={color} strokeWidth="2.2" />
    <path d="M44 25 L35 12 M56 25 L65 12" stroke="#e8dcc0" strokeWidth="2.4" strokeLinecap="round" />
    <circle cx="46.5" cy="31" r="1.8" fill="#ffe066" /><circle cx="53.5" cy="31" r="1.8" fill="#ffe066" />
  </g>)
  if (bossId === 6) return prepIcon(size, color, <g strokeLinejoin="round">
    <path d="M22 86 L80 24" stroke="#8a7a68" strokeWidth="4" strokeLinecap="round" />
    <circle cx="80" cy="22" r="6" fill={color} fillOpacity="0.5" stroke={color} strokeWidth="2" />
    <path d="M30 40 Q50 26 70 40 L70 66 Q50 82 30 66 Z" fill="#2a2632" stroke={color} strokeWidth="3" />
    <path d="M50 30 L50 76" stroke={color} strokeWidth="1.5" strokeOpacity="0.5" />
    <rect x="35" y="50" width="11" height="4" fill="#ff6a4a" /><rect x="54" y="50" width="11" height="4" fill="#ff6a4a" />
    <path d="M28 38 L32 16 L41 29 L50 11 L59 29 L68 16 L72 38 Z" fill={color} fillOpacity="0.55" stroke={color} strokeWidth="2.5" />
    <circle cx="50" cy="26" r="2.6" fill="#ff6a4a" />
  </g>)
  // Hollow Warden — a great helm with burning slits over a halberd and a soul lantern
  if (bossId === 5) return prepIcon(size, color, <g strokeLinejoin="round">
    <path d="M18 84 L82 16" stroke="#8a7a68" strokeWidth="4" strokeLinecap="round" />
    <path d="M70 18 Q86 10 88 28 L78 30 Z" fill={color} fillOpacity="0.5" stroke={color} strokeWidth="2" />
    <path d="M32 30 Q50 12 68 30 L68 58 Q50 72 32 58 Z" fill={color} fillOpacity="0.22" stroke={color} strokeWidth="3" />
    <path d="M50 18 L50 66" stroke={color} strokeWidth="2" strokeOpacity="0.6" />
    <rect x="36" y="40" width="11" height="4" fill="#e6dcff" /><rect x="53" y="40" width="11" height="4" fill="#e6dcff" />
    <path d="M28 58 L18 66 L22 76 L34 70 Z M72 58 L82 66 L78 76 L66 70 Z" fill={color} fillOpacity="0.4" stroke={color} strokeWidth="2" />
    <circle cx="22" cy="40" r="5" fill="#e6dcff" stroke={color} strokeWidth="1.5" />
    <path d="M22 35 L22 26" stroke={color} strokeWidth="1.5" />
  </g>)
  // Faultbreaker — a hulking rock golem, glowing core, boulder fists
  if (bossId === 4) return prepIcon(size, color, <g strokeLinejoin="round">
    <path d="M30 34 L40 22 L60 22 L70 34 L68 62 L58 74 L42 74 L32 62 Z" fill={color} fillOpacity="0.22" stroke={color} strokeWidth="3" />
    <path d="M42 22 L44 13 L56 13 L58 22" fill={color} fillOpacity="0.3" stroke={color} strokeWidth="2.5" />
    <rect x="45" y="16" width="3.2" height="2.4" fill="#ffd27a" /><rect x="52" y="16" width="3.2" height="2.4" fill="#ffd27a" />
    <path d="M30 36 L18 50 L16 66" fill="none" stroke={color} strokeWidth="6" strokeLinecap="round" />
    <path d="M70 36 L82 50 L84 66" fill="none" stroke={color} strokeWidth="6" strokeLinecap="round" />
    <path d="M10 64 L16 58 L23 62 L22 72 L13 74 Z" fill={color} fillOpacity="0.55" stroke={color} strokeWidth="2" />
    <path d="M90 64 L84 58 L77 62 L78 72 L87 74 Z" fill={color} fillOpacity="0.55" stroke={color} strokeWidth="2" />
    <path d="M50 38 L57 48 L50 58 L43 48 Z" fill="#ffd27a" stroke="#fff3c8" strokeWidth="1.2" />
    <path d="M38 30 L44 40 M62 30 L56 40 M40 66 L46 60 M60 66 L54 60" stroke="#ffb347" strokeWidth="1.4" />
    <path d="M42 74 L40 88 M58 74 L60 88" stroke={color} strokeWidth="7" strokeLinecap="round" />
  </g>)
  // Frost Wyrm — winged western dragon with horns
  return prepIcon(size, color, <g strokeLinejoin="round">
    {/* wings */}
    <path d="M40 46 Q16 26 6 40 Q20 42 28 50 Q12 50 10 62 Q28 54 42 54 Z" fill={color} fillOpacity="0.22" stroke={color} strokeWidth="2" />
    <path d="M60 46 Q84 26 94 40 Q80 42 72 50 Q88 50 90 62 Q72 54 58 54 Z" fill={color} fillOpacity="0.22" stroke={color} strokeWidth="2" />
    {/* body + tail */}
    <ellipse cx="50" cy="54" rx="14" ry="17" fill={color} fillOpacity="0.28" stroke={color} strokeWidth="2.5" />
    <path d="M50 70 Q46 84 54 88 Q49 80 54 72 Z" fill={color} fillOpacity="0.25" stroke={color} strokeWidth="2" />
    {/* legs */}
    <path d="M40 64 L32 76 M60 64 L68 76" fill="none" stroke={color} strokeWidth="2.5" strokeLinecap="round" />
    {/* horned head */}
    <path d="M42 26 Q38 14 32 10 Q40 18 44 28 Z M58 26 Q62 14 68 10 Q60 18 56 28 Z" fill={color} fillOpacity="0.5" stroke={color} strokeWidth="1.5" />
    <path d="M50 24 Q40 30 42 40 Q50 44 58 40 Q60 30 50 24 Z" fill={color} fillOpacity="0.32" stroke={color} strokeWidth="2.5" />
    <path d="M44 42 L50 50 L56 42 Z" fill={color} fillOpacity="0.3" stroke={color} strokeWidth="2" />
    {/* glowing eyes */}
    <circle cx="46" cy="34" r="2" fill="#fff" /><circle cx="54" cy="34" r="2" fill="#fff" />
  </g>)
}
function weaponSvg(id: string, color: string, size: number): JSX.Element {
  const steel = '#d6deea', steelMid = '#9aa3b2'
  if (id === 'ninja_katana') return prepIcon(size, color, <g strokeLinejoin="round" strokeLinecap="round">
    <path d="M70 8 Q56 40 30 70" fill="none" stroke="#e8eef8" strokeWidth="6" />
    <path d="M70 8 Q58 38 32 68" fill="none" stroke="#fff" strokeWidth="1.6" />
    <ellipse cx="27" cy="72" rx="9" ry="4" transform="rotate(-45 27 72)" fill="#c9a24a" />
    <path d="M24 76 L12 90" stroke="#1c1c28" strokeWidth="6" />
  </g>)
  if (id === 'king_mace') return prepIcon(size, color, <g strokeLinejoin="round">
    <rect x="47" y="40" width="6" height="46" rx="2" fill="#4a3418" stroke={color} strokeWidth="1.4" />
    <circle cx="50" cy="26" r="16" fill="#9a96aa" stroke={color} strokeWidth="2.4" />
    {[0, 1, 2, 3, 4, 5].map(i => { const a = i * Math.PI / 3 - Math.PI / 2; return <path key={i} d={`M${50 + Math.cos(a - 0.28) * 14} ${26 + Math.sin(a - 0.28) * 14} L${50 + Math.cos(a) * 25} ${26 + Math.sin(a) * 25} L${50 + Math.cos(a + 0.28) * 14} ${26 + Math.sin(a + 0.28) * 14} Z`} fill="#6d6a7a" stroke={color} strokeWidth="1.2" /> })}
    <circle cx="50" cy="26" r="5" fill="#fff0b0" />
  </g>)
  if (id === 'warden_staff') return prepIcon(size, color, <g strokeLinejoin="round" strokeLinecap="round">
    <path d="M50 38 L50 90" stroke="#cfc6ae" strokeWidth="5" fill="none" />
    <circle cx="50" cy="24" r="14" fill="none" stroke="#e8e0ff" strokeWidth="3.4" />
    <path d="M50 38 L50 46 M42 36 L38 44" stroke="#e8e0ff" strokeWidth="3" fill="none" />
    <circle cx="50" cy="24" r="6.5" fill={color} /><circle cx="50" cy="24" r="2.6" fill="#f2fdff" />
  </g>)
  if (id === 'dragon_tooth') return prepIcon(size, color, <g strokeLinejoin="round">
    <path d="M50 8 Q65 30 58 60 L43 60 Q47 33 50 8 Z" fill="#f2e8d2" stroke={color} strokeWidth="2" />
    <path d="M51 13 Q61 32 56 58" fill="none" stroke="#ff7a2a" strokeWidth="1.8" />
    <path d="M33 57 L40 66 L60 66 L67 57 L58 62 L42 62 Z" fill="#1a0c0e" stroke={color} strokeWidth="1.5" />
    <rect x="46" y="66" width="8" height="16" rx="1.5" fill="#5a1414" />
    <circle cx="50" cy="86" r="4" fill="#1a0c0e" stroke={color} strokeWidth="1.5" /><circle cx="50" cy="63" r="2" fill="#ff5a1a" />
  </g>)
  if (id === 'spider_fang') return prepIcon(size, color, <g>
    {[-1, 1].map(s => (
      <g key={s} transform={`rotate(${s * 30} 50 50)`}>
        <path d="M50 12 L55 26 L52 60 L48 60 L45 26 Z" fill="#e6d2f5" stroke={color} strokeWidth="1.6" strokeLinejoin="round" />
        <rect x="43" y="60" width="14" height="4" rx="1" fill={color} />
        <rect x="47" y="64" width="6" height="12" rx="1" fill="#3a2a4a" />
      </g>
    ))}
  </g>)
  if (id === 'drake_sword') return prepIcon(size, color, <g strokeLinejoin="round">
    <path d="M50 8 L61 24 L57 60 L43 60 L39 24 Z" fill="#f0c674" stroke={color} strokeWidth="2" />
    <line x1="50" y1="20" x2="50" y2="56" stroke="#b07a20" strokeWidth="2" />
    <path d="M26 60 L74 60 L66 69 L34 69 Z" fill={color} />
    <rect x="45" y="69" width="10" height="19" fill="#3a2410" />
    <circle cx="50" cy="90" r="5.5" fill={color} />
  </g>)
  if (id === 'thunder_blade') return prepIcon(size, color, <g strokeLinejoin="round">
    <path d="M50 12 L57 26 L54 62 L46 62 L43 26 Z" fill="#fbeaa0" stroke={color} strokeWidth="2" />
    <path d="M50 22 L45 34 L53 40 L46 52 L51 58" fill="none" stroke="#fff" strokeWidth="2" strokeLinecap="round" />
    <rect x="35" y="62" width="30" height="6" rx="2" fill={color} />
    <rect x="46" y="68" width="8" height="16" fill="#2a2008" />
    <circle cx="50" cy="87" r="5" fill={color} />
  </g>)
  if (id === 'sword') return prepIcon(size, color, <g strokeLinejoin="round">
    <path d="M50 12 L56 24 L54 64 L46 64 L44 24 Z" fill={steel} stroke={steelMid} strokeWidth="2" />
    <line x1="50" y1="22" x2="50" y2="60" stroke="#aab3c2" strokeWidth="1.5" />
    <rect x="35" y="64" width="30" height="6" rx="2" fill={color} />
    <rect x="46" y="70" width="8" height="16" fill="#5a3a1a" />
    <circle cx="50" cy="89" r="5" fill={color} />
  </g>)
  if (id === 'venom_bow') return prepIcon(size, color, <g fill="none" strokeLinecap="round">
    <path d="M64 12 Q88 50 64 88" stroke="#6A2C84" strokeWidth="5" />
    <path d="M64 12 L52 50 L64 88" stroke="#aad24a" strokeWidth="1.6" />
    <path d="M70 22 L80 18 M73 40 L84 38 M73 60 L84 62 M70 78 L80 82" stroke={color} strokeWidth="2" />
    <line x1="18" y1="50" x2="58" y2="50" stroke={color} strokeWidth="2.5" />
    <path d="M18 50 L26 45 L26 55 Z" fill="#9ACD00" stroke="none" />
    <circle cx="64" cy="91" r="3" fill="#9ACD00" stroke="none" />
  </g>)
  if (id === 'storm_bow') return prepIcon(size, color, <g fill="none" strokeLinecap="round">
    <path d="M64 12 Q88 50 64 88" stroke={color} strokeWidth="5" />
    <path d="M64 12 L56 32 L62 42 L54 58 L64 88" stroke="#cffaff" strokeWidth="1.8" />
    <path d="M16 50 L34 50 L28 46 L42 50 L28 54 L34 50 L58 50" stroke="#fff" strokeWidth="2" />
    <path d="M16 50 L24 45 M16 50 L24 55" stroke={color} strokeWidth="2" />
  </g>)
  if (id === 'bow') return prepIcon(size, color, <g fill="none" strokeLinecap="round">
    <path d="M64 12 Q86 50 64 88" stroke="#8B5A2B" strokeWidth="5" />
    <path d="M64 12 Q58 16 60 22 M64 88 Q58 84 60 78" stroke={color} strokeWidth="3" />
    <path d="M64 12 L54 50 L64 88" stroke="#d2e8d2" strokeWidth="1.5" />
    <line x1="18" y1="50" x2="58" y2="50" stroke="#caa472" strokeWidth="2.5" />
    <path d="M18 50 L26 45 L26 55 Z" fill={color} stroke="none" />
    <path d="M54 50 L60 46 M54 50 L60 54" stroke={color} strokeWidth="1.8" />
  </g>)
  if (id === 'fire_staff') return prepIcon(size, color, <g>
    <line x1="50" y1="92" x2="50" y2="34" stroke="#4A1E00" strokeWidth="5" strokeLinecap="round" />
    <line x1="45" y1="50" x2="55" y2="50" stroke="#C8881E" strokeWidth="3" />
    <line x1="45" y1="66" x2="55" y2="66" stroke="#C8881E" strokeWidth="3" />
    <path d="M50 34 Q40 26 45 14 Q47 21 52 16 Q49 7 58 4 Q52 16 60 18 Q63 28 50 34 Z" fill={color} stroke="#FFB02A" strokeWidth="1.5" strokeLinejoin="round" />
    <circle cx="51" cy="20" r="3" fill="#fff" />
  </g>)
  return prepIcon(size, color, <g>
    <line x1="50" y1="92" x2="50" y2="32" stroke="#3A1D49" strokeWidth="5" strokeLinecap="round" />
    <line x1="45" y1="50" x2="55" y2="50" stroke="#B0A8C0" strokeWidth="3" />
    <path d="M43 30 Q41 20 50 17 M57 30 Q59 20 50 17" fill="none" stroke="#9E86B8" strokeWidth="2.5" />
    <circle cx="50" cy="22" r="9" fill={color} fillOpacity="0.5" stroke={color} strokeWidth="2" />
    <circle cx="50" cy="22" r="3.5" fill="#fff" />
  </g>)
}
function armourSvg(id: GearId | null, size: number): JSX.Element {
  const c = id === 'dragon_armor' ? '#ff6a2a' : id === 'web_amulet' ? '#9B59B6' : id === 'ember_armor' ? '#FF6A1A' : id === 'feather_boots' ? '#9fc0ff' : id === 'wyrm_scale' ? '#7fd4ff' : id === 'stone_heart' ? '#d9a05a' : id === 'warden_aegis' ? '#b9a6ff' : id === 'quarry_stalker' ? '#9fd36b' : id === 'warden_robes' ? '#8fe8ff' : id === 'hollow_crown' ? '#d8f4ff' : '#5a6470'
  if (id === 'hollow_crown') return prepIcon(size, c, <g strokeLinejoin="round">
    <path d="M24 66 L20 34 L36 48 L50 26 L64 48 L80 34 L76 66 Z" fill={c} fillOpacity="0.2" stroke={c} strokeWidth="3" strokeDasharray="0" />
    <path d="M24 66 L76 66" stroke={c} strokeWidth="3" />
    <circle cx="50" cy="54" r="4" fill="#fff0b0" /><circle cx="20" cy="32" r="3" fill={c} /><circle cx="50" cy="24" r="3" fill={c} /><circle cx="80" cy="32" r="3" fill={c} />
    <path d="M30 74 Q34 86 40 76 Q46 88 50 76 Q56 88 60 76 Q66 86 70 74" fill="none" stroke={c} strokeWidth="2" strokeOpacity="0.6" />
  </g>)
  if (id === 'warden_robes') return prepIcon(size, c, <g strokeLinejoin="round">
    <path d="M50 16 L68 30 L84 84 L16 84 L32 30 Z" fill={c} fillOpacity="0.2" stroke={c} strokeWidth="3" />
    <path d="M50 16 L50 84 M36 40 L64 40" stroke={c} strokeWidth="1.6" strokeOpacity="0.7" />
    <path d="M38 22 Q50 34 62 22" fill="none" stroke="#e0fbff" strokeWidth="2.4" />
    <circle cx="50" cy="52" r="5" fill="#e0fbff" stroke={c} strokeWidth="1.4" />
  </g>)
  if (id === 'quarry_stalker') return prepIcon(size, c, <g strokeLinejoin="round">
    <path d="M30 30 L40 20 L60 20 L70 30 L66 66 L50 76 L34 66 Z" fill="#7d6a3e" fillOpacity="0.5" stroke={c} strokeWidth="3" />
    <path d="M34 40 L66 40 M35 52 L65 52" stroke={c} strokeWidth="1.4" strokeOpacity="0.7" />
    <path d="M50 22 L50 70" stroke="#c9d68e" strokeWidth="1.6" /><path d="M20 46 L34 40 M80 46 L66 40" stroke={c} strokeWidth="3" strokeLinecap="round" />
  </g>)
  if (id === 'dragon_armor') return prepIcon(size, c, <g strokeLinejoin="round">
    <path d="M27 30 Q8 40 12 70 L26 56 Z M73 30 Q92 40 88 70 L74 56 Z" fill="#3a0c10" stroke={c} strokeWidth="2" />
    <path d="M28 30 L40 23 L60 23 L72 30 L69 60 Q50 82 31 60 Z" fill="#1a0a0e" stroke={c} strokeWidth="3" />
    {[0, 1, 2].map(row => [0, 1, 2, 3].map(col => { const x = 34 + col * 11 - (row % 2) * 5.5, y = 34 + row * 11; if (Math.hypot(x - 50, (y - 46) * 1.1) > 22) return null; return <path key={`${row}-${col}`} d={`M${x - 4} ${y} Q${x} ${y + 5} ${x + 4} ${y}`} fill="none" stroke="#5a2a2a" strokeWidth="1.2" /> }))}
    <path d="M38 36 L44 45 L40 54 M62 36 L56 45 L60 54" stroke="#ff7a2a" strokeWidth="1.6" fill="none" />
    <circle cx="50" cy="47" r="6" fill="#ffb347" stroke="#fff0c0" strokeWidth="1.2" />
    <path d="M38 24 Q30 10 20 12 Q29 17 33 28 Z M62 24 Q70 10 80 12 Q71 17 67 28 Z" fill="#d8c8a8" />
  </g>)
  if (id === 'warden_aegis') return prepIcon(size, c, <g strokeLinejoin="round">
    <path d="M50 18 L76 28 L72 58 Q50 82 28 58 L24 28 Z" fill={c} fillOpacity="0.22" stroke={c} strokeWidth="3" />
    <path d="M30 34 L70 34 M32 46 L68 46" stroke={c} strokeWidth="1.4" strokeOpacity="0.6" />
    <circle cx="50" cy="54" r="6" fill="#e6dcff" stroke={c} strokeWidth="1.5" />
    <circle cx="30" cy="28" r="2" fill={c} /><circle cx="70" cy="28" r="2" fill={c} /><circle cx="50" cy="22" r="2" fill={c} />
  </g>)
  if (id === 'stone_heart') return prepIcon(size, c, <g strokeLinejoin="round">
    <path d="M27 31 L38 24 L62 24 L73 31 L70 60 Q50 80 30 60 Z" fill={c} fillOpacity="0.22" stroke={c} strokeWidth="3" />
    <path d="M30 40 L70 40 M31 52 L69 52" stroke={c} strokeWidth="1.4" strokeOpacity="0.6" />
    <path d="M50 37 L58 48 L50 60 L42 48 Z" fill="#ffd27a" stroke="#fff3c8" strokeWidth="1.2" />
    <path d="M36 28 L40 36 M64 28 L60 36" stroke="#ffb347" strokeWidth="1.4" />
  </g>)
  if (id === 'wyrm_scale') return prepIcon(size, c, <g strokeLinejoin="round">
    <path d="M28 30 Q50 23 72 30 L69 60 Q50 80 31 60 Z" fill={c} fillOpacity="0.2" stroke={c} strokeWidth="3" />
    {/* overlapping dragon scales */}
    {[0, 1, 2].map(row => [0, 1, 2, 3].map(col => { const x = 34 + col * 11 - (row % 2) * 5.5, y = 36 + row * 12; if (Math.hypot(x - 50, (y - 48) * 1.1) > 24) return null; return <path key={`${row}-${col}`} d={`M${x} ${y} q5 5 0 9 q-5 -4 0 -9 z`} fill={c} fillOpacity="0.3" stroke={c} strokeWidth="1" /> }))}
    {/* frost crystal centre */}
    <path d="M50 40 L54 48 L50 58 L46 48 Z" fill="#e8f7ff" stroke={c} strokeWidth="1.2" />
  </g>)
  if (id === 'web_amulet') return prepIcon(size, c, <g fill="none" stroke={c} strokeWidth="1.4" strokeLinejoin="round">
    <circle cx="50" cy="50" r="30" fill={c} fillOpacity="0.16" strokeWidth="3" />
    {[0, 1, 2, 3, 4, 5, 6, 7].map(i => { const a = i / 8 * Math.PI * 2; return <line key={i} x1="50" y1="50" x2={50 + Math.cos(a) * 30} y2={50 + Math.sin(a) * 30} /> })}
    {[12, 21, 30].map(r => <polygon key={r} fill="none" points={[0, 1, 2, 3, 4, 5, 6, 7].map(i => { const a = i / 8 * Math.PI * 2; return `${50 + Math.cos(a) * r},${50 + Math.sin(a) * r}` }).join(' ')} />)}
  </g>)
  if (id === 'ember_armor') return prepIcon(size, c, <g strokeLinejoin="round">
    <path d="M28 30 Q50 23 72 30 L69 60 Q50 80 31 60 Z" fill={c} fillOpacity="0.2" stroke={c} strokeWidth="3" />
    <path d="M50 38 Q43 48 48 58 Q50 51 52 56 Q57 47 50 38 Z" fill={c} stroke="#FFD24A" strokeWidth="1.2" />
    <circle cx="36" cy="36" r="2" fill={c} /><circle cx="64" cy="36" r="2" fill={c} />
  </g>)
  if (id === 'feather_boots') return prepIcon(size, c, <g strokeLinejoin="round">
    <path d="M38 82 Q44 40 72 16 Q60 46 44 78 Z" fill={c} fillOpacity="0.22" stroke={c} strokeWidth="2.5" />
    <line x1="44" y1="76" x2="68" y2="22" stroke={c} strokeWidth="1.4" />
    {[0, 1, 2, 3].map(i => <line key={i} x1={47 + i * 5} y1={70 - i * 12} x2={57 + i * 5} y2={64 - i * 12} stroke={c} strokeWidth="1.2" />)}
  </g>)
  return prepIcon(size, c, <g strokeLinejoin="round">
    <path d="M50 16 L78 26 L74 56 Q60 78 50 84 Q40 78 26 56 L22 26 Z" fill={c} fillOpacity="0.18" stroke={c} strokeWidth="2.5" />
    <line x1="50" y1="24" x2="50" y2="78" stroke={c} strokeWidth="1.4" />
  </g>)
}

/* ═══ REACT COMPONENT ═══ */
// abilities that are aimed with the cursor on PC (traps, arrows, bolts, meteor, charge, blink)
const AIMED_ICONS = new Set<string>(['charge', 'powershot', 'trap', 'rain', 'bolt', 'surge', 'meteor', 'lantern', 'burrow'])

/** Left thumb stick: reports a unit direction + magnitude (0..1). */
function TouchStick({ size, onVec }: { size: number; onVec: (x: number, y: number, m: number) => void }) {
  const baseRef = useRef<HTMLDivElement>(null)
  const idRef = useRef<number | null>(null)
  const [knob, setKnob] = useState({ x: 0, y: 0 })
  const [active, setActive] = useState(false)
  const update = (e: React.PointerEvent) => {
    const el = baseRef.current; if (!el) return
    const r = el.getBoundingClientRect()
    let dx = e.clientX - (r.left + r.width / 2), dy = e.clientY - (r.top + r.height / 2)
    const max = r.width / 2, d = Math.hypot(dx, dy)
    if (d > max) { dx = dx / d * max; dy = dy / d * max }
    setKnob({ x: dx, y: dy })
    const len = Math.hypot(dx, dy)
    onVec(len > 0 ? dx / len : 0, len > 0 ? dy / len : 0, Math.min(1, len / max))
  }
  const end = (e: React.PointerEvent) => {
    if (idRef.current !== e.pointerId) return
    idRef.current = null; setActive(false); setKnob({ x: 0, y: 0 }); onVec(0, 0, 0)
  }
  return (
    <div ref={baseRef} role="group" aria-label="Movement stick"
      onPointerDown={e => { e.preventDefault(); e.stopPropagation(); idRef.current = e.pointerId; setActive(true); try { e.currentTarget.setPointerCapture(e.pointerId) } catch {}; update(e) }}
      onPointerMove={e => { if (idRef.current === e.pointerId) update(e) }}
      onPointerUp={end} onPointerCancel={end} onContextMenu={e => e.preventDefault()}
      style={{ width: size, height: size, borderRadius: '50%', position: 'relative', touchAction: 'none', userSelect: 'none', WebkitUserSelect: 'none',
        background: 'rgba(200,155,60,0.14)', border: '2px solid rgba(200,155,60,0.7)', opacity: active ? 0.95 : 0.55, transition: 'opacity 0.15s' }}>
      <div style={{ position: 'absolute', left: '50%', top: '50%', width: size * 0.42, height: size * 0.42, marginLeft: -size * 0.21, marginTop: -size * 0.21,
        borderRadius: '50%', background: 'rgba(200,155,60,0.7)', border: '2px solid rgba(255,230,160,0.9)',
        transform: `translate(${knob.x}px, ${knob.y}px)`, pointerEvents: 'none' }} />
    </div>
  )
}

/** Round-ish on-screen action button with a cooldown fill. Fires on touch-down (no click delay). */
/** An ability's vector glyph (same art as the desktop HUD slots), for the touch buttons. */
/* ═══ STORY — seven chapters; the monsters were never the ones doing the taking ═══ */
const ROMAN = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII']
// the prologue (boss 8): a memory of the first hunt, unlocked once the tale is told
const PROLOGUE = { title: 'HOW THE LEGEND WAS MADE', place: 'The Old Sky-Fortress', text: ['Did anyone ever tell you how you became a legend?', 'Long ago the Elder Dragon came down on the sky-fortress. Every army ran. You went up to meet it alone.'], quote: 'Someone has to.' }
const chLabel = (i: number) => i === 8 ? 'THE LEGEND' : 'CHAPTER ' + ROMAN[i]
const STORY: { title: string; place: string; text: string[]; quote: string }[] = [
  { title: 'THE WEB', place: 'Spider Lair', text: ['The Spider Queen has been taking travellers off the old road.', 'The village has no one else to send. So the Hunter goes.'], quote: 'Stay inside tonight. I’ll be back by morning.' },
  { title: 'EMBERS', place: 'Lava Cavern', text: ['The Lava Drake’s fire has reached the mining town.', 'The families wait at the gate while the Hunter walks into the heat.'], quote: 'Nobody else burns today.' },
  { title: 'THE STORM', place: 'Storm Peak', text: ['The Storm Griffin’s lightning has kept every ship in the harbour for a month.', 'The Hunter climbs the peak alone, straight into the storm.'], quote: 'If I don’t come down, tell them I tried.' },
  { title: 'WHITE SILENCE', place: 'Frozen Peak', text: ['The Frost Wyrm’s winter has lasted three years. The harvests have failed.', 'The Hunter carries the last torch in the village up the frozen peak.'], quote: 'Spring is coming. I’ll carry it up there myself.' },
  { title: 'THE SPLIT QUARRY', place: 'Split Quarry', text: ['Faultbreaker has torn the quarry apart with forty workers trapped inside.', 'Everyone else runs out. The Hunter goes in.'], quote: 'Hold on. I’m coming through.' },
  { title: 'THE BROKEN GATE', place: 'Broken Gate', text: ['Every night the Hollow Warden’s army marches out of the old gate.', 'The towns along the road are emptying. The Hunter stands in the road.'], quote: 'This ends at the gate.' },
  { title: 'THE SEALED GATE', place: 'Sealed Gate', text: ['Behind the gate waits the Hollow King, who commands them all.', 'The whole realm is holding its breath. The Hunter goes in one last time.'], quote: 'One more. Then we all get to go home.' },
]
/** the Hollowling, drawn live (prep card, loadout line) */
function KinGlyph({ size, flag = false }: { size: number; flag?: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const c = ref.current; if (!c) return
    const dpr = Math.min(3, window.devicePixelRatio || 1)
    c.width = size * dpr; c.height = size * dpr
    const ctx = c.getContext('2d'); if (!ctx) return
    let raf = 0; const t0 = performance.now()
    const draw = () => {
      const t = (performance.now() - t0) / 1000
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, size, size)
      drawKin(ctx, size / 2, size * (flag ? 0.7 : 0.62), size / (flag ? 40 : 30), Math.PI / 2, t, flag ? { flag: t * 3 } : {})
      raf = requestAnimationFrame(draw)
    }
    draw()
    return () => cancelAnimationFrame(raf)
  }, [size, flag])
  return <canvas ref={ref} aria-hidden style={{ width: size, height: size, display: 'block' }} />
}
/** the ending: dawn beyond the open gate, survivors walking out, the little one waving a white flag, a dragon far off */
function drawEndingScene(ctx: CanvasRenderingContext2D, w: number, h: number, t: number, survivors: number) {
  const hz = h * 0.6
  const sky = ctx.createLinearGradient(0, 0, 0, hz)
  sky.addColorStop(0, '#07050d'); sky.addColorStop(0.5, '#24122c'); sky.addColorStop(0.82, '#7a3434'); sky.addColorStop(1, '#e0884a')
  ctx.fillStyle = sky; ctx.fillRect(0, 0, w, hz)
  for (let i = 0; i < 70; i++) {
    const sx = ((i * 0.618034) % 1) * w, sy = ((i * 0.381966 * 7) % 1) * hz * 0.55
    ctx.globalAlpha = 0.25 + 0.35 * (0.5 + 0.5 * Math.sin(t * 1.3 + i * 2.1)); ctx.fillStyle = '#fff2dc'; ctx.fillRect(sx, sy, 1.6, 1.6)
  }
  ctx.globalAlpha = 1
  const sun = ctx.createRadialGradient(w / 2, hz, 0, w / 2, hz, w * 0.5)
  sun.addColorStop(0, 'rgba(255,214,150,0.55)'); sun.addColorStop(1, 'rgba(255,214,150,0)')
  ctx.fillStyle = sun; ctx.fillRect(0, 0, w, h)
  // the dragon, far off and enormous, crossing the dawn
  const per = 11, k = (t % per) / per
  drawDragon(ctx, w * 1.15 - k * w * 1.3, h * 0.24 + Math.sin(k * 7) * h * 0.02, Math.max(0.6, w / 900), t, Math.min(1, Math.min(k * 5, (1 - k) * 5)) * 0.95, '#140a12', 'rgba(255,150,90,0.55)')
  // far hills
  ctx.fillStyle = '#1c0f1a'; ctx.beginPath(); ctx.moveTo(0, hz)
  for (let i = 0; i <= 24; i++) { const x = i / 24 * w; ctx.lineTo(x, hz - (0.55 + 0.45 * Math.sin(i * 1.7) * Math.cos(i * 0.6)) * h * 0.05) }
  ctx.lineTo(w, hz); ctx.closePath(); ctx.fill()
  const gr = ctx.createLinearGradient(0, hz, 0, h); gr.addColorStop(0, '#2c1a1c'); gr.addColorStop(1, '#08060a')
  ctx.fillStyle = gr; ctx.fillRect(0, hz, w, h - hz)
  // the road out, lit by the dawn
  ctx.fillStyle = 'rgba(255,190,120,0.14)'; ctx.beginPath(); ctx.moveTo(w * 0.48, hz); ctx.lineTo(w * 0.52, hz); ctx.lineTo(w * 0.74, h); ctx.lineTo(w * 0.26, h); ctx.closePath(); ctx.fill()
  // the gate stands open, framing it all
  ctx.fillStyle = '#0b070b'
  ctx.fillRect(0, 0, w * 0.13, h); ctx.fillRect(w * 0.87, 0, w * 0.13, h)
  ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(w, 0); ctx.lineTo(w, h * 0.1); ctx.quadraticCurveTo(w / 2, -h * 0.03, 0, h * 0.1); ctx.closePath(); ctx.fill()
  ctx.fillStyle = '#140d10'
  ctx.beginPath(); ctx.moveTo(w * 0.13, h * 0.12); ctx.lineTo(w * 0.21, h * 0.18); ctx.lineTo(w * 0.21, h * 0.84); ctx.lineTo(w * 0.13, h * 0.96); ctx.closePath(); ctx.fill()
  ctx.beginPath(); ctx.moveTo(w * 0.87, h * 0.12); ctx.lineTo(w * 0.79, h * 0.18); ctx.lineTo(w * 0.79, h * 0.84); ctx.lineTo(w * 0.87, h * 0.96); ctx.closePath(); ctx.fill()
  ctx.strokeStyle = 'rgba(200,155,60,0.35)'; ctx.lineWidth = Math.max(1, w / 600)
  for (const x of [w * 0.13, w * 0.87]) { ctx.beginPath(); ctx.moveTo(x, h * 0.1); ctx.lineTo(x, h); ctx.stroke() }
  // the ones who made it, walking out toward the light
  const n = Math.min(12, Math.max(0, survivors))
  for (let i = 0; i < n; i++) {
    const pr = (t * 0.03 + i / Math.max(1, n)) % 1
    const y = h * 0.8 - pr * (h * 0.8 - hz - 2), sc = (h / 210) * (1 - pr * 0.85)
    const x = w / 2 + (i % 2 ? 1 : -1) * (14 + (i * 23) % 60) * (1 - pr) * (w / 900)
    drawKin(ctx, x, y, sc, -Math.PI / 2, t + i, { walk: t * 7 + i, alpha: Math.min(1, (1 - pr) * 4) * Math.min(1, pr * 10 + 0.15) })
  }
  // the Hunter's grave: their weapon planted in the earth at the gate, a scarf stirring in the wind
  { const gx = w * 0.3, gy = h * 0.9, u = h / 430
    ctx.fillStyle = '#1a1014'; ctx.beginPath(); ctx.ellipse(gx, gy, 46 * u, 11 * u, 0, 0, Math.PI * 2); ctx.fill()
    const glow = ctx.createRadialGradient(gx, gy - 60 * u, 0, gx, gy - 60 * u, 110 * u)
    glow.addColorStop(0, 'rgba(255,210,140,0.16)'); glow.addColorStop(1, 'rgba(255,210,140,0)'); ctx.fillStyle = glow; ctx.fillRect(gx - 120 * u, gy - 180 * u, 240 * u, 200 * u)
    ctx.save(); ctx.translate(gx, gy - 4 * u); ctx.rotate(-0.06)
    ctx.fillStyle = '#5e6670'; ctx.beginPath(); ctx.moveTo(-5 * u, 0); ctx.lineTo(-5 * u, -96 * u); ctx.lineTo(5 * u, -96 * u); ctx.lineTo(5 * u, 0); ctx.closePath(); ctx.fill()
    ctx.fillStyle = '#9a7a34'; ctx.fillRect(-24 * u, -104 * u, 48 * u, 8 * u); ctx.fillRect(-4 * u, -134 * u, 8 * u, 30 * u)
    ctx.beginPath(); ctx.arc(0, -138 * u, 7 * u, 0, Math.PI * 2); ctx.fill()
    // the scarf
    ctx.strokeStyle = '#6e2424'; ctx.lineWidth = 6 * u; ctx.lineCap = 'round'; ctx.beginPath(); ctx.moveTo(-3 * u, -108 * u)
    for (let k = 1; k <= 5; k++) ctx.lineTo(k * 6 * u, -108 * u + k * 5 * u + Math.sin(t * 2.2 + k * 0.8) * 4 * u)
    ctx.stroke(); ctx.restore()
    // a flower someone small left there
    ctx.strokeStyle = '#4a6a3a'; ctx.lineWidth = 2 * u; ctx.beginPath(); ctx.moveTo(gx + 22 * u, gy - 2 * u); ctx.lineTo(gx + 24 * u, gy - 20 * u); ctx.stroke()
    ctx.fillStyle = '#f2e6c8'; for (let k = 0; k < 5; k++) { const a = k / 5 * Math.PI * 2; ctx.beginPath(); ctx.arc(gx + 24 * u + Math.cos(a) * 4 * u, gy - 22 * u + Math.sin(a) * 4 * u, 2.6 * u, 0, Math.PI * 2); ctx.fill() }
    ctx.fillStyle = '#ffcf6b'; ctx.beginPath(); ctx.arc(gx + 24 * u, gy - 22 * u, 2 * u, 0, Math.PI * 2); ctx.fill() }
  // the little one, turning back at the gate with its white flag
  drawKin(ctx, w * 0.58, h * 0.77, h / 125, Math.PI / 2, t, { flag: t * 2 })
  const vg = ctx.createRadialGradient(w / 2, h * 0.5, h * 0.3, w / 2, h * 0.5, h * 0.95)
  vg.addColorStop(0, 'rgba(0,0,0,0)'); vg.addColorStop(1, 'rgba(0,0,0,0.6)')
  ctx.fillStyle = vg; ctx.fillRect(0, 0, w, h)
}

function AbilityGlyph({ icon, color, size = 30 }: { icon: string; color: string; size?: number }) {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const c = ref.current; if (!c) return
    const dpr = Math.min(3, window.devicePixelRatio || 1)
    c.width = size * dpr; c.height = size * dpr
    const ctx = c.getContext('2d'); if (!ctx) return
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, size, size)
    drawAbilityIcon(ctx, icon, size / 2, size / 2, size * 0.36, color)
  }, [icon, color, size])
  return <canvas ref={ref} aria-hidden style={{ width: size, height: size, position: 'relative', pointerEvents: 'none' }} />
}

function TouchBtn({ label, sub, icon, cd = 0, w = 54, h = 54, accent = '#C89B3C', active = false, onPress }: {
  label: string; sub?: string; icon?: ReactNode; cd?: number; w?: number; h?: number; accent?: string; active?: boolean
  onPress: () => void
}) {
  const [down, setDown] = useState(false)
  const cooling = cd > 0.001
  return (
    <button
      aria-label={sub ? `${label} — ${sub}` : label}
      aria-pressed={active}
      onPointerDown={e => { e.preventDefault(); e.stopPropagation(); setDown(true); onPress() }}
      onPointerUp={() => setDown(false)}
      onPointerCancel={() => setDown(false)}
      onPointerLeave={() => setDown(false)}
      onContextMenu={e => e.preventDefault()}
      style={{
        position: 'relative', overflow: 'hidden', width: w, height: h, padding: 0, borderRadius: 12,
        background: down || active ? `${accent}66` : 'rgba(10,10,22,0.55)',
        border: `2px solid ${active ? '#fff' : cooling ? '#3a3a4a' : accent}`,
        boxShadow: active ? `0 0 14px ${accent}` : 'none',
        color: cooling ? '#6a6a7a' : '#fff', fontFamily: 'inherit',
        display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 3,
        opacity: down || active ? 1 : 0.8, touchAction: 'none', userSelect: 'none', WebkitUserSelect: 'none',
        WebkitTouchCallout: 'none', WebkitTapHighlightColor: 'transparent',
      }}
    >
      {cooling && <span aria-hidden style={{ position: 'absolute', left: 0, right: 0, bottom: 0, height: `${cd * 100}%`, background: 'rgba(0,0,0,0.55)' }} />}
      {icon
        ? <>{icon}<span style={{ position: 'absolute', top: 4, left: 5, fontSize: 7, lineHeight: 1, opacity: 0.85 }}>{label}</span></>
        : <span style={{ position: 'relative', fontSize: label.length > 1 ? 9 : 15, lineHeight: 1 }}>{label}</span>}
      {sub && <span style={{ position: 'relative', fontSize: 6, opacity: 0.8 }}>{sub}</span>}
    </button>
  )
}

/** Your own best time, kept on this device (shown when the online boards are off). */
function LocalBest({ boss, best, highlight, bare = false }: { boss: number; best: Record<string, number>; highlight?: boolean; bare?: boolean }) {
  const ms = best[String(boss)]
  if (bare) return (
    <div style={{ fontSize: ms ? 11 : 7, color: '#d8d2c4', textAlign: 'center', lineHeight: 1.9, fontFamily: '"Press Start 2P",monospace' }}>
      {ms ? fmtKillTime(ms) : 'No kill yet — be fast!'}
    </div>
  )
  return (
    <div style={{ background: 'rgba(0,0,0,0.5)', border: '1px solid #C89B3C40', borderRadius: 8, padding: '12px 14px', fontFamily: '"Press Start 2P",monospace', textAlign: 'center' }}>
      <div style={{ fontSize: 8, color: '#C89B3C', letterSpacing: 1, marginBottom: 10 }}>🏆 YOUR FASTEST KILL</div>
      <div style={{ fontSize: ms ? 12 : 7, color: highlight ? '#27AE60' : '#d8d2c4', lineHeight: 1.9 }}>
        {ms ? fmtKillTime(ms) : 'No kill yet'}{highlight ? ' — NEW BEST!' : ''}
      </div>
    </div>
  )
}

export default function BossHunterGame({ isAdmin = false, godOn = false, godToggle = null, online = false, apiBase = '', inApp = false, account = null, authToken = null, accountSlot = null }: BossHunterHost) {
  const signedIn = !!account
  // fetch against the site API, as the signed-in player when there is one
  const apiFetch = useCallback((path: string, init: RequestInit = {}) => {
    const headers: Record<string, string> = { ...(init.headers as Record<string, string> | undefined) }
    if (init.body) headers['Content-Type'] = 'application/json'
    if (authToken) headers.Authorization = `Bearer ${authToken}`
    return fetch(`${apiBase}${path}`, { ...init, headers })
  }, [apiBase, authToken])
  const [screen, setScreen] = useState<'menu'|'story'|'story_card'|'hunt_select'|'playing'|'victory'|'defeat'|'ending'|'journal'|'credits'>('menu')
  const [journalTab, setJournalTab] = useState<'bestiary' | 'armory'>('bestiary')
  const [creditsDone, setCreditsDone] = useState(false)
  // settings: volumes (0–100) + screen shake, kept on the device
  const [settings, setSettings] = useState({ master: 100, music: 80, sfx: 100, shake: true })
  const [showSettings, setShowSettings] = useState(false)
  useEffect(() => { try { const sv = JSON.parse(localStorage.getItem('bh-settings') || 'null'); if (sv && typeof sv === 'object') setSettings(p => ({ ...p, ...sv })) } catch {} }, [])
  useEffect(() => {
    Sfx.setVolumes(settings.master / 100, settings.music / 100, settings.sfx / 100); SHAKE_ON = settings.shake
    try { localStorage.setItem('bh-settings', JSON.stringify(settings)) } catch {}
  }, [settings])
  // first-hunt tips (story chapter I, until the first fight ends)
  const [tutDone, setTutDone] = useState(false)
  const tutDoneRef = useRef(false); tutDoneRef.current = tutDone
  const tutActiveRef = useRef(false)
  const tipCurRef = useRef<string | null>(null)
  const tutRef = useRef<{ shown: Set<string>; cur: string | null; until: number }>({ shown: new Set(), cur: null, until: 0 })
  const [tip, setTip] = useState<string | null>(null)
  const [selWeapon, setSelWeapon] = useState<string>('bow')    // single equipped weapon (bosses 0-2)
  const [selMelee, setSelMelee] = useState<string>('sword')    // Wyrm only: equipped melee loadout id
  const [selRanged, setSelRanged] = useState<string>('bow')    // Wyrm only: equipped ranged loadout id
  const [selMagic, setSelMagic] = useState<string>('staff')    // the Dragon: equipped staff loadout id
  const [selBoss, setSelBoss] = useState<BossId>(0)
  const [unlockedGear, setUnlockedGear] = useState<GearId[]>([])
  const [selArmour, setSelArmour] = useState<GearId | null>(null)
  // story mode + the Hollowling
  const [storyProg, setStoryProg] = useState(0)            // chapters completed (7 = the whole tale)
  const [minionUnlocked, setMinionUnlocked] = useState(false)
  const [survBest, setSurvBest] = useState(0)
  const [storyMode, setStoryMode] = useState(false)        // the current run is a story chapter
  const [storyCh, setStoryCh] = useState(0)
  const [playAs, setPlayAs] = useState<'hunter' | 'hollow'>('hunter')
  const [endInfo, setEndInfo] = useState({ survivors: 0, lost: 0, kingMs: 0, retries: 0, first: false })
  const [cutOn, setCutOn] = useState(false)                // the King's death cutscene is playing
  const [liveBid, setLiveBid] = useState<number>(0)        // the boss actually being fought (6 → 7 mid-run)
  const cutOnRef = useRef(false), liveBidRef = useRef<number>(0)
  const kingOpen = isAdmin || storyProg >= 6
  const [kingSlain, setKingSlain] = useState(false)   // the Hollow King has fallen (story or free hunt) — that wakes the Dragon
  const activeSlotRef = useRef(0)   // 0 = melee, 1 = ranged (swapped live with Tab)

  const godRef = useRef(false)
  godRef.current = godOn
  // pause (⏸ button, Esc/P, phone back button, auto when the app/tab is backgrounded)
  const [paused, setPausedState] = useState(false)
  const pausedRef = useRef(false)
  const setPaused = useCallback((on: boolean) => {
    pausedRef.current = on; setPausedState(on)
    if (on) Sfx.suspend(); else Sfx.resume()
  }, [])
  // saved progress: gear + best kill times (admins see everything unlocked, but that is never saved)
  const [best, setBest] = useState<Record<string, number>>({})
  const dragonUnlocked = isAdmin || kingSlain || storyProg >= 7 || best['6'] != null   // a saved King kill time counts too (older saves)
  const dragonOpen = dragonUnlocked   // the Elder Dragon opens (story prologue + free hunt) once the King is defeated
  const [newBest, setNewBest] = useState(false)
  // `loaded` is state (not a ref) so the first write waits for the render that holds the loaded save —
  // otherwise the initial empty state would overwrite the player's progress on every launch
  const [loaded, setLoaded] = useState(false)
  useEffect(() => {
    const sv = loadSave()
    setBest(sv.best)
    const known = sv.gear.filter(g => g in GEAR_DEFS) as GearId[]
    setUnlockedGear(isAdmin ? Object.keys(GEAR_DEFS) as GearId[] : known)
    setStoryProg(isAdmin ? 8 : sv.story ?? 0); setMinionUnlocked(isAdmin || !!sv.minion); setSurvBest(sv.survivors ?? 0); setTutDone(!!sv.tut); setKingSlain(!!sv.king)
    setLoaded(true)
  }, [isAdmin])
  useEffect(() => {
    if (!loaded || isAdmin) return
    writeSave({ v: 1, era: BEST_ERA, gear: unlockedGear, best, story: storyProg, minion: minionUnlocked, survivors: survBest, tut: tutDone, king: kingSlain })
  }, [loaded, unlockedGear, best, isAdmin, storyProg, minionUnlocked, survBest, tutDone, kingSlain])
  // the tips have done their job once the first fight is over, either way
  useEffect(() => { if ((screen === 'victory' || screen === 'defeat') && tutActiveRef.current) { tutActiveRef.current = false; setTutDone(true) } }, [screen])

  // Signed in: the account keeps its own best times (only runs recorded while signed in — guest
  // times stay on the device), and unlocked gear is merged into the account and back.
  const [acctBest, setAcctBest] = useState<Record<string, number>>({})
  const syncedKeyRef = useRef('')
  useEffect(() => { syncedKeyRef.current = ''; setAcctBest({}) }, [account?.username, authToken])
  useEffect(() => {
    if (!loaded || !signedIn) return
    const key = (account?.username ?? '') + '|' + [...unlockedGear].sort().join(',')
    if (key === syncedKeyRef.current) return
    syncedKeyRef.current = key
    let alive = true
    const req = isAdmin
      ? apiFetch('/api/boss-hunter/progress')                                            // admins: everything is unlocked anyway
      : apiFetch('/api/boss-hunter/progress', { method: 'PUT', body: JSON.stringify({ gear: unlockedGear }) })
    req.then(r => r.ok ? r.json() : null).then((d: { gear?: string[]; best?: Record<string, number> } | null) => {
      if (!alive || !d) return
      setAcctBest(d.best ?? {})
      if (isAdmin || !Array.isArray(d.gear)) return
      const add = (d.gear.filter(x => x in GEAR_DEFS) as GearId[]).filter(x => !unlockedGear.includes(x))
      if (add.length) {
        const merged = [...unlockedGear, ...add]
        syncedKeyRef.current = (account?.username ?? '') + '|' + [...merged].sort().join(',')
        setUnlockedGear(merged)
      }
    }).catch(() => { if (alive) syncedKeyRef.current = '' })   // offline: try again on the next change / launch
    return () => { alive = false }
  }, [loaded, signedIn, account?.username, unlockedGear, isAdmin, apiFetch])
  const shownBest = signedIn ? acctBest : best
  const [victoryBoss, setVictoryBoss] = useState(0)
  const [victoryTimeMs, setVictoryTimeMs] = useState(0)
  const [victoryStats, setVictoryStats] = useState<{ hits: number; combo: number }>({ hits: 0, combo: 0 })
  const [defeatInfo, setDefeatInfo] = useState<{ hpPct: number; combo: number; timeS: number }>({ hpPct: 100, combo: 0, timeS: 0 })
  const [victoryRank, setVictoryRank] = useState<number | null>(null)
  const submittedRunRef = useRef(false)
  const [lastUnlockedGear, setLastUnlockedGear] = useState<GearId | null>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const menuCanvasRef = useRef<HTMLCanvasElement>(null)
  const defeatCanvasRef = useRef<HTMLCanvasElement>(null)
  const endCanvasRef = useRef<HTMLCanvasElement>(null)
  const playWrapRef = useRef<HTMLDivElement>(null)
  const [isFullscreen, setIsFullscreen] = useState(false)
  const [muted, setMuted] = useState(false)
  useEffect(() => { try { if (localStorage.getItem('bh-sound') === 'off') { setMuted(true); Sfx.setMuted(true) } } catch {} }, [])
  const gsRef = useRef<GS|null>(null)
  const rafRef = useRef<number>(0)
  const mouseWorldRef = useRef<V2>({x:CW/2,y:CH/2})
  const lastTRef = useRef<number>(0)
  const pendingAbilityRef = useRef<number|null>(null)
  const pendingDodgeRef = useRef(false)

  // ── touch support ──
  const actionsRef = useRef<{ dodge: () => void; swap: () => void; ability: (i: number) => void; beginAim: (i: number) => void; castAim: () => void; cancelAim: () => void } | null>(null)
  const aimOverrideRef = useRef<V2 | null>(null)   // world point for the next ability cast (drag-aim)
  const hudRef = useRef<{ ab: number[]; dodge: number; aimed: boolean[]; icons: string[]; color: string }>({ ab: [0, 0, 0, 0], dodge: 0, aimed: [false, false, false, false], icons: [], color: '#C89B3C' })
  const stickRef = useRef({ x: 0, y: 0, m: 0 })          // left stick: unit direction + 0..1 magnitude
  const stickWasRef = useRef(false)
  const lastInputRef = useRef<'mouse' | 'touch'>('mouse')
  const lastTouchTsRef = useRef(0)
  const [ctlMode, setCtlMode] = useState<'stick' | 'tap' | 'both'>('stick')
  const ctlModeRef = useRef<'stick' | 'tap' | 'both'>('stick')
  useEffect(() => {
    try {
      const m = localStorage.getItem('bh-touch-ctl')
      if (m === 'stick' || m === 'tap' || m === 'both') { setCtlMode(m); ctlModeRef.current = m }
    } catch {}
  }, [])
  const cycleCtlMode = () => {
    const next = ctlMode === 'stick' ? 'tap' : ctlMode === 'tap' ? 'both' : 'stick'
    setCtlMode(next); ctlModeRef.current = next
    stickRef.current = { x: 0, y: 0, m: 0 }
    try { localStorage.setItem('bh-touch-ctl', next) } catch {}
  }
  const [isTouch, setIsTouch] = useState(false)
  const [portrait, setPortrait] = useState(false)
  const [shortScreen, setShortScreen] = useState(false)   // landscape phone: compact prep screen
  const isTouchRef = useRef(false)
  isTouchRef.current = isTouch
  const [hud, setHud] = useState<{ ab: number[]; dodge: number; aimed: boolean[]; icons: string[]; color: string }>({ ab: [0, 0, 0, 0], dodge: 0, aimed: [false, false, false, false], icons: [], color: '#C89B3C' })
  // touch aim mode: tap an aimed ability, then touch/drag the arena to place the reticle; lift to cast
  const targetRef = useRef<{ idx: number; x: number; y: number } | null>(null)
  const [targetIdx, setTargetIdx] = useState<number | null>(null)
  useEffect(() => { if (screen !== 'playing') { targetRef.current = null; setTargetIdx(null) } }, [screen])
  useEffect(() => {
    setIsTouch(window.matchMedia?.('(pointer: coarse)').matches || navigator.maxTouchPoints > 0)
    const onTouch = () => setIsTouch(true)
    window.addEventListener('touchstart', onTouch, { once: true, passive: true })
    const onResize = () => { setPortrait(window.innerHeight > window.innerWidth); setShortScreen(window.innerHeight < 560) }
    onResize()
    window.addEventListener('resize', onResize)
    window.addEventListener('orientationchange', onResize)
    return () => {
      window.removeEventListener('touchstart', onTouch)
      window.removeEventListener('resize', onResize)
      window.removeEventListener('orientationchange', onResize)
    }
  }, [])
  // cooldown fills for the on-screen buttons (read ~8x/sec, only re-render on change)
  useEffect(() => {
    if (screen !== 'playing' || !isTouch) return
    let last = ''
    const id = setInterval(() => {
      const h = hudRef.current
      const key = h.ab.map(x => Math.round(x * 20)).join(',') + '|' + Math.round(h.dodge * 20) + '|' + h.aimed.join('') + '|' + h.icons.join(',') + h.color
      if (key !== last) { last = key; setHud({ ab: [...h.ab], dodge: h.dodge, aimed: [...h.aimed], icons: [...h.icons], color: h.color }) }
    }, 120)
    return () => clearInterval(id)
  }, [screen, isTouch])

  const getWpn = useCallback((wid: WeaponId) => WEAPON_DEFS.find(w => w.id === wid)!, [])

  // the equipped pair: a melee weapon (slot 0) + a ranged weapon (slot 1), sharing the armour
  const loadoutPair = useCallback(() => {
    const ml = LOADOUT_WEAPONS.find(w => w.id === selMelee) ?? LOADOUT_WEAPONS[0]
    const rl = LOADOUT_WEAPONS.find(w => w.id === selRanged) ?? LOADOUT_WEAPONS[1]
    const bwl = LOADOUT_WEAPONS.find(w => w.id === selRanged && w.base === 'bow') ?? LOADOUT_WEAPONS[1]
    const mgl = LOADOUT_WEAPONS.find(w => w.id === selMagic && w.base === 'staff') ?? LOADOUT_WEAPONS[2]
    return {
      ml, rl,
      meleeWpn: getWpn(ml.base), rangedWpn: getWpn(rl.base),
      meleeGear: [ml.gear, selArmour].filter(Boolean) as GearId[],
      rangedGear: [rl.gear, selArmour].filter(Boolean) as GearId[],
      // the Dragon's three: the bow slot only takes bows, the staff slot only staves
      bwl, mgl, bowWpn: getWpn(bwl.base), magicWpn: getWpn(mgl.base),
      bowGear: [bwl.gear, selArmour].filter(Boolean) as GearId[],
      magicGear: [mgl.gear, selArmour].filter(Boolean) as GearId[],
    }
  }, [selMelee, selRanged, selMagic, selArmour, getWpn])

  const startGame = useCallback(() => {
    activeSlotRef.current = 0
    fitArenaWidth(window.innerWidth, window.innerHeight)   // camera + HUD use the final arena width from frame 1
    liveBidRef.current = selBoss; setLiveBid(selBoss); cutOnRef.current = false; setCutOn(false)
    if (playAs === 'hollow' && !storyMode && selBoss !== 8) {
      // the Hollowling: no gear, its own kit
      gsRef.current = mkState(HOLLOW_WPN, BOSS_DEFS[selBoss], [])
    } else if (isTriBoss(selBoss)) {
      // the Dragon: a blade, a bow and a staff, fixed HP. It dies for good; so can you — and then it all begins again
      const { meleeWpn, meleeGear } = loadoutPair()
      const g = mkState(meleeWpn, BOSS_DEFS[selBoss], meleeGear)
      g.player.hp = g.player.maxHp = 175 + (selArmour === 'ember_armor' ? 30 : selArmour === 'stone_heart' ? 50 : selArmour === 'warden_robes' ? 20 : selArmour === 'warden_aegis' ? 50 : selArmour === 'dragon_armor' ? 25 : 0)
      gsRef.current = g
    } else if (isDualBoss(selBoss)) {
      // Frost Wyrm / Faultbreaker: dual-wield (melee + ranged), fixed HP; defense varies by the active weapon path
      const { meleeWpn, meleeGear } = loadoutPair()
      const g = mkState(meleeWpn, BOSS_DEFS[selBoss], meleeGear)
      g.player.hp = g.player.maxHp = 165 + (selArmour === 'ember_armor' ? 30 : selArmour === 'stone_heart' ? 50 : selArmour === 'warden_robes' ? 20 : selArmour === 'warden_aegis' ? 50 : selArmour === 'dragon_armor' ? 25 : 0)
      gsRef.current = g
    } else {
      // all other bosses: a single equipped weapon, normal per-weapon HP
      const lw = LOADOUT_WEAPONS.find(w => w.id === selWeapon) ?? LOADOUT_WEAPONS[1]
      gsRef.current = mkState(getWpn(lw.base), BOSS_DEFS[selBoss], [lw.gear, selArmour].filter(Boolean) as GearId[])
    }
    submittedRunRef.current = false
    Sfx.resume(); Sfx.roar()
    setScreen('playing')
    // Phones/tablets: real fullscreen where supported (iPhone Safari has none — the game
    // already covers the whole viewport via position:fixed), and try to lock landscape.
    if (!inApp && window.matchMedia?.('(pointer: coarse)').matches) {
      const de = document.documentElement as HTMLElement & { webkitRequestFullscreen?: () => Promise<void> }
      const d = document as Document & { webkitFullscreenElement?: Element }
      if (!document.fullscreenElement && !d.webkitFullscreenElement) {
        const req = de.requestFullscreen?.bind(de) ?? de.webkitRequestFullscreen?.bind(de)
        try {
          Promise.resolve(req?.())
            .then(() => { try { (window.screen.orientation as any)?.lock?.('landscape')?.catch?.(() => {}) } catch {} })
            .catch(() => {})
        } catch {}
      }
    }
  }, [loadoutPair, selBoss, selArmour, selWeapon, getWpn, inApp, playAs, storyMode])

  const toggleFullscreen = useCallback(() => {
    const el = playWrapRef.current as (HTMLDivElement & { webkitRequestFullscreen?: () => void }) | null
    const doc = document as Document & { webkitFullscreenElement?: Element; webkitExitFullscreen?: () => void }
    const fsEl = document.fullscreenElement || doc.webkitFullscreenElement
    if (!fsEl) {
      if (el?.requestFullscreen) el.requestFullscreen().catch(() => {})
      else if (el?.webkitRequestFullscreen) el.webkitRequestFullscreen()
    } else {
      if (document.exitFullscreen) document.exitFullscreen().catch(() => {})
      else if (doc.webkitExitFullscreen) doc.webkitExitFullscreen()
    }
  }, [])

  const fitCanvas = useCallback(() => {
    const c = canvasRef.current
    if (!c) return
    // Measure the true visible viewport, independent of the overlay element.
    const de = document.documentElement
    const vv = window.visualViewport
    const vw = Math.min(vv?.width || Infinity, window.innerWidth || Infinity, de.clientWidth || Infinity)
    const vh = Math.min(vv?.height || Infinity, window.innerHeight || Infinity, de.clientHeight || Infinity)
    if (!isFinite(vw) || !isFinite(vh)) return
    if (c.width !== fitArenaWidth(vw, vh)) c.width = CW   // resizing the backing store also clears it — fine, next frame redraws
    const s = Math.min(vw / CW, vh / CH)
    c.style.width = Math.floor(CW * s) + 'px'
    c.style.height = Math.floor(CH * s) + 'px'
  }, [])

  useEffect(() => {
    if (screen !== 'playing' && screen !== 'hunt_select') return
    const prevBody = document.body.style.overflow
    const prevHtml = document.documentElement.style.overflow
    document.body.style.overflow = 'hidden'
    document.documentElement.style.overflow = 'hidden'
    fitCanvas()
    const raf = requestAnimationFrame(fitCanvas)
    window.addEventListener('resize', fitCanvas)
    window.addEventListener('orientationchange', fitCanvas)
    window.visualViewport?.addEventListener('resize', fitCanvas)
    document.addEventListener('fullscreenchange', fitCanvas)
    document.addEventListener('webkitfullscreenchange', fitCanvas)
    return () => {
      document.body.style.overflow = prevBody
      document.documentElement.style.overflow = prevHtml
      cancelAnimationFrame(raf)
      window.removeEventListener('resize', fitCanvas)
      window.removeEventListener('orientationchange', fitCanvas)
      window.visualViewport?.removeEventListener('resize', fitCanvas)
      document.removeEventListener('fullscreenchange', fitCanvas)
      document.removeEventListener('webkitfullscreenchange', fitCanvas)
    }
  }, [screen, fitCanvas])

  // ── menu backdrop: a single STATIC poster of a looming boss in a glowing cavern ──
  // (rendered once + on resize, not animated per-frame — keeps the menu lag-free)
  useEffect(() => {
    if (screen !== 'menu') return
    const canvas = menuCanvasRef.current; if (!canvas) return
    const ctx = canvas.getContext('2d'); if (!ctx) return
    const bossId = Math.floor(Math.random() * 4) as BossId
    const g = mkState(WEAPON_DEFS[0], BOSS_DEFS[bossId], [])
    g.bossEnraged = true
    if (bossId === 1) g.boss.angle = -Math.PI / 2
    const T = bossId === 0 ? { g0: 'rgba(120,45,170,0.5)', g1: 'rgba(45,12,75,0.5)', rune: '#b370e0', emb: '155,89,182' }
          : bossId === 1 ? { g0: 'rgba(185,55,0,0.55)', g1: 'rgba(85,18,0,0.5)', rune: '#ff8a1a', emb: '255,95,26' }
          :                { g0: 'rgba(40,135,215,0.46)', g1: 'rgba(18,40,95,0.5)', rune: '#5fe6ff', emb: '122,160,255' }
    const embers = Array.from({ length: 46 }, () => ({ x: Math.random(), y: Math.random(), s: 0.6 + Math.random() * 1.6, fl: Math.random() * 6.28 }))
    // frozen at a pleasant pose
    const t = 1.4
    g.gtime = t; g.boss.legPhase = t * 3.0; g.boss.spinePulse = t * 2.2; g.boss.lightningPhase = t * 4.5
    const draw = () => {
      const w = canvas.width = canvas.clientWidth || window.innerWidth
      const h = canvas.height = canvas.clientHeight || window.innerHeight
      const cx = w * 0.5, cy = h * 0.42
      ctx.fillStyle = '#05030a'; ctx.fillRect(0, 0, w, h)
      const gr = ctx.createRadialGradient(cx, cy, 0, cx, cy, Math.min(w, h) * 0.9)
      gr.addColorStop(0, T.g0); gr.addColorStop(0.5, T.g1); gr.addColorStop(1, 'rgba(0,0,0,0)')
      ctx.fillStyle = gr; ctx.fillRect(0, 0, w, h)
      // embers (static spread)
      ctx.shadowColor = `rgb(${T.emb})`; ctx.shadowBlur = 6
      embers.forEach(e => { ctx.fillStyle = `rgba(${T.emb},${0.35 + 0.4 * Math.sin(t * 4 + e.fl)})`
        ctx.beginPath(); ctx.arc(e.x * w, e.y * h, e.s, 0, Math.PI * 2); ctx.fill() })
      ctx.shadowBlur = 0
      // boss (loom)
      g.boss.pos.x = cx; g.boss.pos.y = cy - h * 0.04
      if (bossId === 1) { const segs = []; for (let i = 0; i < 30; i++) { const tt = i / 29; segs.push({ x: g.boss.pos.x + Math.sin((1 - tt) * 3) * 46 * (1 - tt), y: g.boss.pos.y + (1 - tt) * 190 }) } g.snakeTrail = segs }
      const sc = Math.min(w / 960, h / 600) * 1.85
      ctx.save(); ctx.translate(g.boss.pos.x, g.boss.pos.y); ctx.scale(sc, sc); ctx.translate(-g.boss.pos.x, -g.boss.pos.y)
      try { renderBoss(ctx, g, bossId, t) } catch { /* keep the menu alive */ }
      ctx.restore()
      // vignette
      const vg = ctx.createRadialGradient(cx, h * 0.5, h * 0.18, cx, h * 0.5, Math.max(w, h) * 0.72)
      vg.addColorStop(0, 'rgba(0,0,0,0)'); vg.addColorStop(1, 'rgba(0,0,0,0.88)')
      ctx.fillStyle = vg; ctx.fillRect(0, 0, w, h)
    }
    draw(); window.addEventListener('resize', draw)
    return () => window.removeEventListener('resize', draw)
  }, [screen])

  // ── defeat backdrop: an animated, mournful scene — a fallen hunter's blade, drifting ash, a rising soul ──
  useEffect(() => {
    if (screen !== 'defeat') return
    const canvas = defeatCanvasRef.current; if (!canvas) return
    const ctx = canvas.getContext('2d'); if (!ctx) return
    const el = BOSS_DEFS[selBoss].element
    const T = el === 'poison' ? { glow: '#b370e0', emb: '170,110,224', wash: 'rgba(90,30,130,0.30)' }
          : el === 'fire'   ? { glow: '#ff8a1a', emb: '255,135,45', wash: 'rgba(150,45,0,0.32)' }
          : el === 'ice'    ? { glow: '#7fd4ff', emb: '150,220,255', wash: 'rgba(30,85,135,0.28)' }
          : el === 'earth'  ? { glow: '#e0a860', emb: '224,168,96', wash: 'rgba(110,70,20,0.30)' }
          : el === 'spirit' ? { glow: '#b9a6ff', emb: '185,166,255', wash: 'rgba(60,40,120,0.30)' }
          : el === 'royal'  ? { glow: '#e0b860', emb: '224,184,96', wash: 'rgba(110,80,20,0.30)' }
          :                   { glow: '#7099ff', emb: '150,190,255', wash: 'rgba(45,45,120,0.28)' }
    const ash = Array.from({ length: 80 }, () => ({ x: Math.random(), y: Math.random(), s: 0.5 + Math.random() * 2.3, vy: 0.012 + Math.random() * 0.035, sw: Math.random() * 6.28, ss: 0.3 + Math.random() * 0.8 }))
    let raf = 0; const t0 = performance.now()
    const draw = () => {
      const w = canvas.width = canvas.clientWidth || window.innerWidth
      const h = canvas.height = canvas.clientHeight || window.innerHeight
      const t = (performance.now() - t0) / 1000, cx = w / 2
      // base + blood radial
      ctx.fillStyle = '#070205'; ctx.fillRect(0, 0, w, h)
      const gr = ctx.createRadialGradient(cx, h * 0.46, 0, cx, h * 0.46, Math.max(w, h) * 0.82)
      gr.addColorStop(0, 'rgba(64,9,9,0.55)'); gr.addColorStop(0.5, 'rgba(22,3,5,0.5)'); gr.addColorStop(1, 'rgba(0,0,0,0)')
      ctx.fillStyle = gr; ctx.fillRect(0, 0, w, h)
      // the slayer's element looming from above
      const bw = ctx.createRadialGradient(cx, -h * 0.05, 0, cx, -h * 0.05, h * 0.6)
      bw.addColorStop(0, T.wash); bw.addColorStop(1, 'rgba(0,0,0,0)')
      ctx.fillStyle = bw; ctx.fillRect(0, 0, w, h)
      // drifting ash / embers rising
      ctx.shadowColor = `rgb(${T.emb})`; ctx.shadowBlur = 5
      ash.forEach(a => {
        const yy = (((a.y - t * a.vy) % 1) + 1) % 1
        const xx = a.x * w + Math.sin(t * a.ss + a.sw) * 16
        ctx.globalAlpha = 0.12 + 0.4 * Math.abs(Math.sin(t * a.ss + a.sw))
        ctx.fillStyle = `rgb(${T.emb})`; ctx.beginPath(); ctx.arc(xx, yy * h, a.s, 0, Math.PI * 2); ctx.fill()
      })
      ctx.globalAlpha = 1; ctx.shadowBlur = 0
      // ── fallen memorial blade thrust into the ground ──
      const sx = cx, sy = h * 0.78, L = Math.min(h * 0.26, 230), flick = 0.5 + 0.5 * Math.sin(t * 5 + Math.sin(t * 13) * 0.6)
      ctx.save(); ctx.translate(sx, sy); ctx.rotate(0.1)
      // ember light pool on the ground
      const pool = ctx.createRadialGradient(0, 0, 0, 0, 0, L * 0.7)
      pool.addColorStop(0, `rgba(${T.emb},${0.22 + flick * 0.16})`); pool.addColorStop(1, 'rgba(0,0,0,0)')
      ctx.fillStyle = pool; ctx.beginPath(); ctx.ellipse(0, 6, L * 0.7, L * 0.2, 0, 0, Math.PI * 2); ctx.fill()
      // blade (driven point-down into the earth)
      ctx.fillStyle = '#11161e'; ctx.beginPath(); ctx.moveTo(-7, -L); ctx.lineTo(7, -L); ctx.lineTo(3.5, 2); ctx.lineTo(-3.5, 2); ctx.closePath(); ctx.fill()
      ctx.strokeStyle = `rgba(${T.emb},${0.35 + flick * 0.35})`; ctx.lineWidth = 1.6; ctx.shadowColor = T.glow; ctx.shadowBlur = 12
      ctx.beginPath(); ctx.moveTo(-7, -L); ctx.lineTo(-3.5, 2); ctx.stroke(); ctx.shadowBlur = 0
      // fuller line
      ctx.strokeStyle = 'rgba(120,130,150,0.25)'; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(0, -L + 6); ctx.lineTo(0, -4); ctx.stroke()
      // crossguard, grip, pommel
      ctx.fillStyle = '#2c2618'; ctx.fillRect(-24, -L - 7, 48, 9)
      ctx.fillStyle = '#1a140c'; ctx.fillRect(-5.5, -L - 32, 11, 26)
      ctx.fillStyle = '#2c2618'; ctx.beginPath(); ctx.arc(0, -L - 34, 6.5, 0, Math.PI * 2); ctx.fill()
      ctx.restore()
      // rising soul wisp from the blade
      const sp = ((t * 0.16) % 1)
      ctx.save(); ctx.globalCompositeOperation = 'lighter'; ctx.globalAlpha = Math.max(0, 0.7 - sp * 0.7)
      const wy = sy - L * 0.7 - sp * h * 0.4, wx = sx + Math.sin(t * 2) * 18
      const sg = ctx.createRadialGradient(wx, wy, 0, wx, wy, 22 * (1 - sp * 0.5))
      sg.addColorStop(0, 'rgba(230,240,255,0.9)'); sg.addColorStop(0.5, `rgba(${T.emb},0.5)`); sg.addColorStop(1, 'rgba(120,160,255,0)')
      ctx.fillStyle = sg; ctx.beginPath(); ctx.arc(wx, wy, 22 * (1 - sp * 0.5), 0, Math.PI * 2); ctx.fill(); ctx.restore()
      // heavy vignette
      const vg = ctx.createRadialGradient(cx, h * 0.5, h * 0.14, cx, h * 0.5, Math.max(w, h) * 0.72)
      vg.addColorStop(0, 'rgba(0,0,0,0)'); vg.addColorStop(1, 'rgba(0,0,0,0.92)')
      ctx.fillStyle = vg; ctx.fillRect(0, 0, w, h)
      raf = requestAnimationFrame(draw)
    }
    raf = requestAnimationFrame(draw)
    return () => cancelAnimationFrame(raf)
  }, [screen, selBoss])

  // ── unlock audio on first interaction (browser autoplay policy) ──
  useEffect(() => {
    const unlock = () => Sfx.resume()
    // silence everything while the tab / app is in the background (phone apps keep audio running otherwise)
    const onVis = () => { if (document.hidden) Sfx.suspend(); else if (!pausedRef.current) Sfx.resume() }
    window.addEventListener('pointerdown', unlock); window.addEventListener('keydown', unlock)
    document.addEventListener('visibilitychange', onVis)
    return () => {
      window.removeEventListener('pointerdown', unlock); window.removeEventListener('keydown', unlock)
      document.removeEventListener('visibilitychange', onVis)
    }
  }, [])

  // ── hardware back button (Android app calls window.__bhBack(); false = let the app close) ──
  useEffect(() => {
    const w = window as Window & { __bhBack?: () => boolean }
    w.__bhBack = () => {
      if (screen === 'menu' && showSettings) { setShowSettings(false); return true }
      if (screen === 'menu') return false
      if (screen === 'playing') { setPaused(!pausedRef.current); return true }   // never ends a fight: opens/closes pause
      setScreen(screen === 'hunt_select' ? (storyMode ? 'story_card' : 'menu') : screen === 'story_card' ? 'story' : screen === 'story' || screen === 'ending' || screen === 'journal' || screen === 'credits' ? 'menu' : 'hunt_select')
      return true
    }
    return () => { delete w.__bhBack }
  }, [screen, setPaused, storyMode, showSettings])

  // pause housekeeping: Esc / P toggles; leaving the fight clears it; backgrounding pauses
  useEffect(() => {
    if (screen !== 'playing') { if (pausedRef.current) setPaused(false); setShowSettings(false); return }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' || e.key === 'p' || e.key === 'P') {
        const g = gsRef.current
        if (g && g.phase === 'playing') { e.preventDefault(); setPaused(!pausedRef.current) }
      }
    }
    const onHide = () => { const g = gsRef.current; if (document.hidden && g && g.phase === 'playing') setPaused(true) }
    window.addEventListener('keydown', onKey)
    document.addEventListener('visibilitychange', onHide)
    return () => { window.removeEventListener('keydown', onKey); document.removeEventListener('visibilitychange', onHide) }
  }, [screen, setPaused])

  // ── background music keyed to the current screen / boss ──
  useEffect(() => {
    const track = screen === 'playing' ? `battle_${BOSS_TRACK[selBoss]}`
      : screen === 'hunt_select' ? 'prep'
      : screen === 'victory' ? 'victory' : screen === 'defeat' ? 'defeat' : screen === 'ending' ? 'lament' : 'menu'
    Sfx.playMusic(track)
  }, [screen, selBoss])
  useEffect(() => () => { Sfx.stopMusic() }, [])

  // the ending: an animated dawn behind the text
  useEffect(() => {
    if (screen !== 'ending') return
    const canvas = endCanvasRef.current; if (!canvas) return
    const ctx = canvas.getContext('2d'); if (!ctx) return
    let raf = 0; const t0 = performance.now()
    const draw = () => {
      const w = canvas.clientWidth || window.innerWidth, h = canvas.clientHeight || window.innerHeight
      if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h }
      drawEndingScene(ctx, w, h, (performance.now() - t0) / 1000, endInfo.survivors)
      raf = requestAnimationFrame(draw)
    }
    raf = requestAnimationFrame(draw)
    return () => cancelAnimationFrame(raf)
  }, [screen, endInfo.survivors])

  useEffect(() => {
    const onFsChange = () => {
      const doc = document as Document & { webkitFullscreenElement?: Element }
      setIsFullscreen(!!(document.fullscreenElement || doc.webkitFullscreenElement))
    }
    document.addEventListener('fullscreenchange', onFsChange)
    document.addEventListener('webkitfullscreenchange', onFsChange)
    return () => {
      document.removeEventListener('fullscreenchange', onFsChange)
      document.removeEventListener('webkitfullscreenchange', onFsChange)
    }
  }, [])

  useEffect(() => {
    if (screen !== 'menu' || inApp) return
    const d = document as Document & { webkitExitFullscreen?: () => void; webkitFullscreenElement?: Element }
    if (d.fullscreenElement || d.webkitFullscreenElement) {
      try { Promise.resolve(d.exitFullscreen?.() ?? d.webkitExitFullscreen?.()).catch(() => {}) } catch {}
    }
    try { window.screen.orientation?.unlock?.() } catch {}
  }, [screen, inApp])

  const beginHunt = useCallback(() => {
    if (selBoss === 6 && !storyMode && !kingOpen) return   // the Sealed Gate opens through the story first
    if (selBoss === 8 && !storyMode && !dragonOpen) return // the Dragon: defeat the Hollow King first
    Sfx.resume(); Sfx.uiClick()
    startGame()
  }, [startGame, selBoss, storyMode, kingOpen, dragonOpen])
  const openChapter = useCallback((i: number) => {
    Sfx.resume(); Sfx.uiClick()
    setSelBoss(i as BossId); setStoryMode(true); setPlayAs('hunter'); setScreen('hunt_select')
  }, [])

  useEffect(() => {
    if (screen === 'playing') return
    const onKey = (e: KeyboardEvent) => {
      if (e.repeat || e.altKey || e.ctrlKey || e.metaKey) return
      const t = e.target as HTMLElement | null
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'BUTTON' || t.isContentEditable)) return
      if (document.querySelector('[role=dialog]')) return   // a host dialog (e.g. app sign-in) is open
      const back = screen === 'hunt_select' ? (storyMode ? 'story_card' : 'menu') : screen === 'story_card' ? 'story' : screen === 'story' || screen === 'ending' || screen === 'journal' || screen === 'credits' ? 'menu' : 'hunt_select'
      if (e.key === 'Enter') {
        e.preventDefault()
        if (screen === 'menu') { if (showSettings) return; Sfx.resume(); Sfx.uiClick(); setScreen('story') }
        else if (screen === 'story_card') openChapter(storyCh)
        else if (screen === 'hunt_select' || screen === 'victory' || screen === 'defeat') beginHunt()
      } else if (e.key === 'Escape' && screen === 'menu' && showSettings) {
        e.preventDefault(); setShowSettings(false)
      } else if (e.key === 'Escape' && screen !== 'menu') {
        e.preventDefault(); setScreen(back)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [screen, beginHunt, openChapter, storyCh, storyMode, showSettings])

  useEffect(() => {
    if (screen !== 'playing') return
    const canvas = canvasRef.current; if (!canvas) return
    const ctx = canvas.getContext('2d'); if (!ctx) return
    const asHollow = playAs === 'hollow' && !storyMode && selBoss !== 8
    const tri = isTriBoss(selBoss) && !asHollow      // the Dragon: three weapons
    const tut = storyMode && selBoss === 0 && !tutDoneRef.current
    tutActiveRef.current = tut; tutRef.current = { shown: new Set(), cur: null, until: 0 }; setTip(null)
    const dual = (isDualBoss(selBoss) && !asHollow) || tri   // weapon swapping: the dual-weapon hunts
    const { ml, rl, meleeWpn, rangedWpn, meleeGear, rangedGear, bowWpn, bowGear, magicWpn, magicGear } = loadoutPair()
    const singleLw = LOADOUT_WEAPONS.find(w => w.id === selWeapon) ?? LOADOUT_WEAPONS[1]
    const singleWpn = getWpn(singleLw.base), singleGear = [singleLw.gear, selArmour].filter(Boolean) as GearId[]
    // the live-active weapon — for the Wyrm, slot 0=melee / slot 1=ranged (Tab-swapped); otherwise the single weapon
    // the Hollowling (and anyone playing the little one after the twist) fights with no gear
    const active = () => (asHollow || gsRef.current?.bid === 7) ? { wpn: HOLLOW_WPN, gear: [] as GearId[] } : !dual ? { wpn: singleWpn, gear: singleGear }
      : activeSlotRef.current === 0 ? { wpn: meleeWpn, gear: meleeGear }
      : tri ? (activeSlotRef.current === 2 ? { wpn: magicWpn, gear: magicGear } : { wpn: bowWpn, gear: bowGear })
      : { wpn: rangedWpn, gear: rangedGear }

    const triggerDodge = () => {
      const g = gsRef.current; if (!g) return
      const p = g.player
      if (p.dodgeChargeMode ? p.featherCharges <= 0 : p.dodgeCd > 0) return
      if (p.dodgeTimer > 0) return
      const b = g.boss
      const dir = p.targetPos
        ? norm(v(p.targetPos.x - p.pos.x, p.targetPos.y - p.pos.y))
        : norm(v(p.pos.x - b.pos.x, p.pos.y - b.pos.y))
      p.dodgeTimer = DODGE_DUR; p.iframeTimer = IFRAME_DUR
      p.dodgeVel = v(dir.x * 480, dir.y * 480)
      Sfx.dodge()
      if (p.dodgeChargeMode) {
        p.featherCharges = Math.max(0, p.featherCharges - 1)
        const slot = p.featherRecharge.findIndex(t => t <= 0)
        if (slot >= 0) p.featherRecharge[slot] = 5.0
      } else {
        p.dodgeCd = DODGE_CD
      }
    }

    const swapWeapon = () => {
      const g = gsRef.current
      if (!dual || !g || g.phase !== 'playing' || g.bid === 7) return
      if (tri) {
        // the Dragon: SWAP goes straight to the weapon it needs right now (or the next one, if you hold it already)
        const need = g.dragon ? dragonNeed(g) : null
        let nx = need ? DK_SLOT[need] : (activeSlotRef.current + 1) % 3
        if (nx === activeSlotRef.current) nx = (activeSlotRef.current + 1) % 3
        activeSlotRef.current = nx
      } else activeSlotRef.current = activeSlotRef.current === 0 ? 1 : 0
      g.player.atkTimer = Math.max(g.player.atkTimer, 0.3)   // brief swap recovery
      g.meleeHit = null; g.attackFlash = null
      spawnParticles(g, g.player.pos, 10, ['#E74C3C', '#5fe0ff', '#c58bff'][activeSlotRef.current], 150, 0.4)
      Sfx.dodge()
    }
    const pickSlot = (i: number) => {   // 1 / 2 / 3: blade, bow, staff
      const g = gsRef.current
      if (!tri || !g || g.phase !== 'playing' || activeSlotRef.current === i) return
      activeSlotRef.current = i
      g.player.atkTimer = Math.max(g.player.atkTimer, 0.3); g.meleeHit = null; g.attackFlash = null
      spawnParticles(g, g.player.pos, 10, ['#E74C3C', '#5fe0ff', '#c58bff'][i], 150, 0.4)
      Sfx.dodge()
    }

    // hooks for the on-screen touch buttons
    actionsRef.current = {
      dodge: () => { Sfx.resume(); const g = gsRef.current; if (g && g.phase === 'playing') triggerDodge() },
      swap: () => { Sfx.resume(); swapWeapon() },
      ability: (i: number) => {   // instant cast (non-aimed abilities)
        Sfx.resume()
        const g = gsRef.current
        if (!g || g.phase !== 'playing') return
        aimOverrideRef.current = null
        pendingAbilityRef.current = i
      },
      beginAim: (i: number) => {  // enter aim mode — reticle starts on the boss
        Sfx.resume()
        const g = gsRef.current
        if (!g || g.phase !== 'playing') return
        targetRef.current = { idx: i, x: g.boss.pos.x, y: g.boss.pos.y }
        setTargetIdx(i)
      },
      castAim: () => {            // cast at the reticle's current spot
        const g = gsRef.current, tg = targetRef.current
        if (!g || !tg || g.phase !== 'playing') return
        aimOverrideRef.current = { x: tg.x, y: tg.y }
        pendingAbilityRef.current = tg.idx
        targetRef.current = null; setTargetIdx(null)
      },
      cancelAim: () => { targetRef.current = null; setTargetIdx(null) },
    }

    const handleKey = (e: KeyboardEvent, dn: boolean) => {
      if (!dn) return
      Sfx.resume()
      if (e.repeat || pausedRef.current) return
      {   // the King's death cutscene: Enter / Space skips it (never a click — you may still be attacking)
        const gc = gsRef.current
        if (gc && gc.phase === 'cutscene') { if ((e.key === 'Enter' || e.code === 'Space') && gc.cut && gc.cut.t > 1.2) { e.preventDefault(); gc.cut.skip = true } return }
      }
      const g = gsRef.current; if (!g || g.phase !== 'playing') return
      if (e.code === 'Space') { e.preventDefault(); triggerDodge() }
      if (e.code === 'Tab' || e.code === 'KeyF') {   // swap melee ⇄ ranged (Frost Wyrm only)
        e.preventDefault()
        swapWeapon()
      }
      if (e.code === 'Digit1') pickSlot(0)
      if (e.code === 'Digit2') pickSlot(1)
      if (e.code === 'Digit3') pickSlot(2)
      if (e.code === 'KeyQ') pendingAbilityRef.current = 0
      if (e.code === 'KeyW') pendingAbilityRef.current = 1
      if (e.code === 'KeyE') pendingAbilityRef.current = 2
      if (e.code === 'KeyR') pendingAbilityRef.current = 3
    }

    const handleMouseMove = (e: MouseEvent) => {
      if (performance.now() - lastTouchTsRef.current > 800) lastInputRef.current = 'mouse'
      const rect = canvas.getBoundingClientRect()
      const sx = (e.clientX - rect.left) * (CW / rect.width)
      const sy = (e.clientY - rect.top) * (CH / rect.height)
      const g = gsRef.current
      mouseWorldRef.current = g ? { x: sx / g.zoom + g.camX, y: sy / g.zoom + g.camY } : { x: sx, y: sy }
    }

    const handleClick = (e: MouseEvent) => {
      Sfx.resume()
      if (performance.now() - lastTouchTsRef.current < 800) return   // a touch tap — handled by the pointer handler
      const g = gsRef.current; if (!g || g.phase !== 'playing') return
      const rect = canvas.getBoundingClientRect()
      const sx = (e.clientX - rect.left) * (CW / rect.width)
      const sy = (e.clientY - rect.top) * (CH / rect.height)
      g.player.targetPos = { x: sx / g.zoom + g.camX, y: sy / g.zoom + g.camY }
    }

    // Touch: in TAP / BOTH mode a tap (or finger drag) moves the hero there. Abilities auto-aim at the
    // boss on touch (a phone has no cursor). Mouse input keeps using the mousemove/click handlers above.
    const handleTouchPointer = (e: PointerEvent) => {
      if (e.pointerType === 'mouse') return
      lastInputRef.current = 'touch'; lastTouchTsRef.current = performance.now()
      Sfx.resume()
      const g = gsRef.current
      const rect = canvas.getBoundingClientRect()
      const tg = targetRef.current
      if (tg) {
        // AIM MODE (the touch version of "move the mouse, click to drop"): the reticle floats above
        // the finger so the thumb never hides the spot; lifting the finger casts there.
        e.preventDefault()
        if (!g || g.phase !== 'playing') return
        if (e.type !== 'pointercancel') {   // a cancel carries no usable position: keep the reticle where it was
          const lift = 56 * (CH / rect.height)   // 56 CSS px above the touch point, in canvas px
          const sx = (e.clientX - rect.left) * (CW / rect.width)
          const sy = (e.clientY - rect.top) * (CH / rect.height) - lift
          tg.x = clamp(sx / g.zoom + g.camX, 0, WW); tg.y = clamp(sy / g.zoom + g.camY, 0, WH)
        }
        if (e.type === 'pointerup' || e.type === 'pointercancel') actionsRef.current?.castAim()
        return
      }
      if (e.type === 'pointerup' || e.type === 'pointercancel') return
      if (ctlModeRef.current === 'stick') return   // stick-only: taps on the arena do nothing
      e.preventDefault()
      if (!g || g.phase !== 'playing') return
      const sx = (e.clientX - rect.left) * (CW / rect.width)
      const sy = (e.clientY - rect.top) * (CH / rect.height)
      g.player.targetPos = { x: sx / g.zoom + g.camX, y: sy / g.zoom + g.camY }
    }
    canvas.addEventListener('pointerdown', handleTouchPointer)
    canvas.addEventListener('pointermove', handleTouchPointer)
    canvas.addEventListener('pointerup', handleTouchPointer)
    canvas.addEventListener('pointercancel', handleTouchPointer)

    const onKeyDown = (e: KeyboardEvent) => handleKey(e, true)
    window.addEventListener('keydown', onKeyDown)
    canvas.addEventListener('mousemove', handleMouseMove)
    canvas.addEventListener('click', handleClick)
    lastTRef.current = performance.now()

    const loop = (now: number) => {
      const dt = Math.min((now - lastTRef.current) / 1000, 0.05)
      lastTRef.current = now
      const g = gsRef.current
      if (!g || pausedRef.current) { rafRef.current = requestAnimationFrame(loop); return }
      TOUCH_HUD = isTouchRef.current
      if ((g.phase === 'cutscene') !== cutOnRef.current) {
        cutOnRef.current = !cutOnRef.current; setCutOn(cutOnRef.current)
        if (cutOnRef.current) { Sfx.victory(); setKingSlain(true); setUnlockedGear(prev => [...prev, ...BOSS_DEFS[6].rewards.filter(x => !prev.includes(x))]); targetRef.current = null; setTargetIdx(null); stickRef.current = { x: 0, y: 0, m: 0 } }
      }
      if (g.bid !== liveBidRef.current) { liveBidRef.current = g.bid; setLiveBid(g.bid); activeSlotRef.current = 0 }

      // resolve the live-active weapon + expose the stowed one for the HUD swap indicator (Wyrm only)
      const a = active()
      g.activeSlot = activeSlotRef.current
      if (dual && !tri) { const inactive = activeSlotRef.current === 0 ? rl : ml; g.altWeapon = { name: inactive.name, color: inactive.color, melee: activeSlotRef.current === 1 } }
      else g.altWeapon = null
      {
        const pl = g.player
        hudRef.current = {
          ab: a.wpn.abilities.map((ab, i) => clamp((pl.abilityCds[i] ?? 0) / ab.cd, 0, 1)),
          dodge: pl.dodgeChargeMode ? (pl.featherCharges > 0 ? 0 : 1) : clamp(pl.dodgeCd / DODGE_CD, 0, 1),
          aimed: a.wpn.abilities.map(ab => AIMED_ICONS.has(ab.icon as string)),
          icons: a.wpn.abilities.map(ab => ab.icon as string),
          color: a.wpn.color,
        }
      }

      // ── hitstop: briefly freeze the simulation on heavy impacts (still renders) ──
      if (g.hitstop > 0 && (g.phase === 'playing' || g.phase === 'dying' || g.phase === 'player_dying')) {
        g.hitstop = Math.max(0, g.hitstop - dt)
        render(ctx, g, a.wpn, g.bid, a.gear, g.gtime)
        rafRef.current = requestAnimationFrame(loop)
        return
      }

      const pending = pendingAbilityRef.current
      pendingAbilityRef.current = null
      pendingDodgeRef.current = false

      g.god = godRef.current || a.gear.includes('hollow_crown')   // the Hollow Crown: a ghost — no damage, no records
      // left stick: steer toward a point just ahead of the hero; letting go stops the hero
      if (g.phase === 'playing') {
        const sv = stickRef.current
        if (ctlModeRef.current !== 'tap' && sv.m > 0.2) {
          g.player.targetPos = { x: clamp(g.player.pos.x + sv.x * 220, 30, WW - 30), y: clamp(g.player.pos.y + sv.y * 220, 30, WH - 30) }
          stickWasRef.current = true
        } else if (stickWasRef.current) {
          stickWasRef.current = false
          g.player.targetPos = null
        }
      }
      // on touch there is no cursor: abilities auto-aim at the boss
      const aimW = aimOverrideRef.current ?? (lastInputRef.current === 'touch' ? g.boss.pos : mouseWorldRef.current)
      tick(g, dt, a.wpn, g.bid, a.gear, aimW, new Set(), aimW, pending)
      if (pending !== null) aimOverrideRef.current = null
      if (tut) {
        // first-hunt tips: one at a time, each shown once
        const T = tutRef.current
        const show = (k: string, secs: number) => { if (!T.shown.has(k)) { T.shown.add(k); T.cur = k; T.until = g.gtime + secs } }
        if (g.phase === 'playing') {
          if (g.gtime > 0.8) show('move', 5.5)
          if (g.gtime > 7) show('attack', 6)
          if (g.bossAttack && g.gtime > 3) show('dodge', 5)
          if (g.gtime > 24) show('abil', 6)
          if (g.player.hp < g.player.maxHp * 0.5) show('low', 5)
          if (T.cur && g.gtime > T.until) T.cur = null
        } else T.cur = null
        if (T.cur !== tipCurRef.current) { tipCurRef.current = T.cur; setTip(T.cur) }
      }

      if (g.phase === 'cutscene') Sfx.playMusic(g.cut && g.cut.t < 10.6 ? 'victory' : 'defeat')
      else if (g.phase === 'playing') {
        // music escalates with the fight: per-boss theme → per-boss enrage → shared frantic finale
        const bn = BOSS_TRACK[g.bid]
        if (g.bossDesperate) Sfx.playMusic(g.bid === 8 ? 'battle_dragon_final' : 'battle_final')
        else if (g.bossEnraged) Sfx.playMusic(`battle_${bn}_rage`)
        else Sfx.playMusic(`battle_${bn}`)
      }

      if (g.phase === 'victory' && g.bid === 7 && g.mirror) {
        // the Hunter is dead: the story ends, the little one is free. The King's kill time is the one that counts.
        const m = g.mirror, kingMs = Math.round(m.kingTime * 1000)
        setEndInfo({ survivors: m.survivors, lost: m.lost, kingMs, retries: m.retries, first: !minionUnlocked })
        setStoryProg(p => Math.max(p, 7)); setMinionUnlocked(true); setSurvBest(sb => Math.max(sb, m.survivors))
        const prevK = (signedIn ? acctBest : best)['6']
        if (!g.god && !signedIn && (!prevK || kingMs < prevK)) setBest(b => ({ ...b, '6': kingMs }))
        if (online && signedIn && !g.god && !submittedRunRef.current) {
          submittedRunRef.current = true
          apiFetch('/api/boss-hunter/run', { method: 'POST', body: JSON.stringify({ boss: 6, timeMs: kingMs }) })
            .then(r => r.ok ? r.json() : null)
            .then(d => { if (d?.success) setAcctBest(b => (!b['6'] || kingMs < b['6']) ? { ...b, '6': kingMs } : b) })
            .catch(() => {})
        }
        setScreen('ending')
        return
      }
      if (g.phase === 'victory') {
        const killMs = Math.round(g.gtime * 1000)
        setVictoryBoss(g.bid)
        if (storyMode && g.bid === selBoss) setStoryProg(p => Math.max(p, selBoss === 8 ? 8 : selBoss + 1))
        setVictoryTimeMs(killMs)
        setVictoryStats({ hits: g.totalHits, combo: g.maxCombo })
        setVictoryRank(null)
        {
          // a god-mode kill never counts as a best time; signed-in kills count for the account only
          const k = String(selBoss), prev = (signedIn ? acctBest : best)[k]
          const isBest = !g.god && !asHollow && (!prev || killMs < prev)
          setNewBest(isBest)
          if (isBest && !signedIn) setBest(b => ({ ...b, [k]: killMs }))
        }
        const newGear = BOSS_DEFS[selBoss].rewards.filter(r => !unlockedGear.includes(r)) as GearId[]
        const toUnlock = newGear.length > 0 ? newGear[Math.floor(Math.random() * newGear.length)] : null
        // the Dragon gives everything it has: the fang and the scale, both on the first kill
        if (selBoss === 8 && newGear.length) setUnlockedGear(prev => [...prev, ...newGear.filter(x => !prev.includes(x))])
        else if (toUnlock) setUnlockedGear(prev => [...prev, toUnlock])
        setLastUnlockedGear(toUnlock)
        Sfx.victory(); if (toUnlock) Sfx.loot()
        setScreen('victory')
        // record fastest-kill run (logged-in players); a player may rank more than once
        if (online && signedIn && !g.god && !asHollow && !submittedRunRef.current) {
          submittedRunRef.current = true
          const k = String(selBoss)
          apiFetch('/api/boss-hunter/run', { method: 'POST', body: JSON.stringify({ boss: selBoss, timeMs: killMs }) })
            .then(r => r.ok ? r.json() : null)
            .then(d => {
              if (d?.rank) setVictoryRank(d.rank)
              if (d?.success) setAcctBest(b => (!b[k] || killMs < b[k]) ? { ...b, [k]: killMs } : b)
            }).catch(() => {})
        }
        return
      }
      if (g.phase === 'defeat') {
        setDefeatInfo({ hpPct: Math.max(1, Math.round((g.boss.hp / g.boss.maxHp) * 100)), combo: g.maxCombo, timeS: Math.round(g.gtime) })
        setScreen('defeat'); return
      }

      render(ctx, g, a.wpn, g.bid, a.gear, g.gtime)
      const tg = targetRef.current
      if (tg && g.phase === 'playing') {
        const px = g.player.pos.x, py = g.player.pos.y
        const pulse = 1 + Math.sin(g.gtime * 9) * 0.12
        ctx.save(); ctx.scale(g.zoom, g.zoom); ctx.translate(-g.camX, -g.camY)
        ctx.strokeStyle = 'rgba(255,230,160,0.9)'; ctx.lineWidth = 3 / g.zoom; ctx.setLineDash([10, 8])
        ctx.beginPath(); ctx.moveTo(px, py); ctx.lineTo(tg.x, tg.y); ctx.stroke(); ctx.setLineDash([])
        ctx.beginPath(); ctx.arc(tg.x, tg.y, 26 * pulse, 0, Math.PI * 2); ctx.stroke()
        ctx.beginPath(); ctx.arc(tg.x, tg.y, 5, 0, Math.PI * 2); ctx.fillStyle = 'rgba(255,230,160,0.95)'; ctx.fill()
        ctx.beginPath(); ctx.moveTo(tg.x - 36, tg.y); ctx.lineTo(tg.x - 16, tg.y); ctx.moveTo(tg.x + 16, tg.y); ctx.lineTo(tg.x + 36, tg.y)
        ctx.moveTo(tg.x, tg.y - 36); ctx.lineTo(tg.x, tg.y - 16); ctx.moveTo(tg.x, tg.y + 16); ctx.lineTo(tg.x, tg.y + 36); ctx.stroke()
        ctx.restore()
      }
      rafRef.current = requestAnimationFrame(loop)
    }
    rafRef.current = requestAnimationFrame(loop)

    return () => {
      cancelAnimationFrame(rafRef.current)
      window.removeEventListener('keydown', onKeyDown)
      canvas.removeEventListener('mousemove', handleMouseMove)
      canvas.removeEventListener('click', handleClick)
      canvas.removeEventListener('pointerdown', handleTouchPointer)
      canvas.removeEventListener('pointermove', handleTouchPointer)
      canvas.removeEventListener('pointerup', handleTouchPointer)
      canvas.removeEventListener('pointercancel', handleTouchPointer)
      actionsRef.current = null
      targetRef.current = null; aimOverrideRef.current = null
    }
  }, [screen, selWeapon, selMelee, selRanged, selBoss, selArmour, unlockedGear, getWpn, loadoutPair, best, acctBest, signedIn, online, apiFetch, playAs, storyMode, minionUnlocked])

  // ─── MENU ───
  // ─── completion: the story, every quarry slain in Free Hunt, every piece of gear, the Hollowling ───
  const allGear = Object.keys(GEAR_DEFS) as GearId[]
  // until the King falls the Dragon is a secret: its tale, its hunt and its gear aren't counted (or shown)
  const shownGear = dragonUnlocked ? allGear : allGear.filter(id => !BOSS_DEFS[8].rewards.includes(id))
  const shownPick = dragonUnlocked ? PICK : PICK.filter(id => id !== 8)
  const compParts = [
    { label: 'STORY', have: Math.min(dragonUnlocked ? 8 : 7, storyProg), of: dragonUnlocked ? 8 : 7 },
    { label: 'HUNTS', have: shownPick.filter(id => shownBest[String(id)] != null).length, of: shownPick.length },
    { label: 'GEAR', have: shownGear.filter(id => unlockedGear.includes(id)).length, of: shownGear.length },
    { label: 'HOLLOWLING', have: minionUnlocked ? 1 : 0, of: 1 },
  ]
  const compPct = Math.floor(100 * compParts.reduce((a, c) => a + c.have, 0) / compParts.reduce((a, c) => a + c.of, 0))
  const slider = (label: string, key: 'master' | 'music' | 'sfx') => (
    <label key={key} style={{display:'flex',alignItems:'center',gap:10,fontSize:7,color:'#C8B98A',width:'100%',minWidth:220}}>
      <span style={{minWidth:62,textAlign:'left'}}>{label}</span>
      <input type="range" min={0} max={100} step={5} value={settings[key]} aria-label={label} onChange={e => { const val = +e.target.value; setSettings(st => ({ ...st, [key]: val })) }} style={{flex:1,accentColor:'#C89B3C'}} />
      <span style={{minWidth:24,textAlign:'right',color:'#8a7a58'}}>{settings[key]}</span>
    </label>
  )
  const settingsBody = (
    <div style={{display:'flex',flexDirection:'column',gap:12,alignItems:'center',width:'100%'}}>
      {slider('VOLUME', 'master')}{slider('MUSIC', 'music')}{slider('EFFECTS', 'sfx')}
      <button onClick={() => setSettings(st => ({ ...st, shake: !st.shake }))} style={{background:'rgba(4,4,14,0.85)',border:'1px solid #2a2820',color:'#C8B98A',padding:'12px 14px',borderRadius:8,fontSize:9,cursor:'pointer',fontFamily:'inherit',minWidth:220}}>{settings.shake ? '📳 SCREEN SHAKE: ON' : '📴 SCREEN SHAKE: OFF'}</button>
    </div>
  )

  if (screen === 'menu') return (
    <div style={{background:'#05030a',minHeight:'100vh',display:'flex',flexDirection:'column',fontFamily:'"Press Start 2P",monospace',position:'relative',overflow:'hidden'}}>
      <style>{`
        @keyframes bh-pulse{0%,100%{text-shadow:0 0 20px #C89B3C,0 0 40px #C89B3C55}50%{text-shadow:0 0 50px #C89B3C,0 0 100px #C89B3Caa,0 0 160px #C89B3C44}}
        @keyframes bh-flicker{0%,100%{opacity:1}91%{opacity:1}93%{opacity:0.2}95%{opacity:1}97%{opacity:0.4}99%{opacity:1}}
        @keyframes bh-btn{0%,100%{box-shadow:0 0 20px #C89B3C55,0 4px 20px rgba(0,0,0,0.6)}50%{box-shadow:0 0 48px #C89B3Ccc,0 4px 32px rgba(0,0,0,0.9)}}
        .bh-title-1{animation:bh-pulse 2.5s ease-in-out infinite}
        .bh-title-2{animation:bh-pulse 2.5s 0.4s ease-in-out infinite}
        .bh-begin{animation:bh-btn 2s ease-in-out infinite}
      `}</style>
      {accountSlot && <div style={{position:'absolute',top:'max(10px, env(safe-area-inset-top))',right:'max(10px, env(safe-area-inset-right))',zIndex:6}}>{accountSlot}</div>}

      <canvas ref={menuCanvasRef} style={{position:'absolute',inset:0,width:'100%',height:'100%',zIndex:0,display:'block'}}/>
      <div style={{position:'absolute',inset:0,pointerEvents:'none',background:'linear-gradient(to bottom,transparent 49%,rgba(200,155,60,0.03) 50%,transparent 51%)',backgroundSize:'100% 4px',zIndex:1}}/>

      <div style={{position:'relative',zIndex:2,textAlign:'center',padding:'7px',fontSize:7,color:'#c0392b',letterSpacing:2,animation:'bh-flicker 5s 1s infinite'}}>
        ⚠ WARNING — DANGEROUS BOSSES AHEAD — ENTER AT YOUR OWN RISK ⚠
      </div>

      <div style={{position:'relative',zIndex:2,textAlign:'center',paddingTop:'clamp(16px,3vh,34px)'}}>
        <div style={{fontSize:8,color:'#a07ad0',letterSpacing:4,marginBottom:14,textShadow:'0 0 10px #00000088'}}>◆ GARRET&apos;S WORLD PRESENTS ◆</div>
        <div className="bh-title-1" style={{fontSize:'clamp(40px,9vw,72px)',color:'#C89B3C',letterSpacing:6,lineHeight:1.04}}>BOSS</div>
        <div className="bh-title-2" style={{fontSize:'clamp(40px,9vw,72px)',color:'#C89B3C',letterSpacing:6,lineHeight:1.04}}>HUNTER</div>
      </div>

      <div style={{flex:1}}/>

      <div style={{position:'relative',zIndex:2,textAlign:'center',paddingBottom:'clamp(20px,4vh,40px)'}}>
        <button className="bh-begin" onClick={()=>{Sfx.resume(); Sfx.uiClick(); setScreen('story')}} style={{background:'linear-gradient(135deg,#C89B3C,#8B6914)',border:'2px solid #C89B3C44',color:'#0d0d14',padding:'16px 56px',borderRadius:6,fontSize:12,cursor:'pointer',fontFamily:'"Press Start 2P",monospace',letterSpacing:3}}>
          ▶&nbsp;STORY
        </button>
        <div style={{marginTop:14}}>
          <button onClick={()=>{Sfx.resume(); Sfx.uiClick(); setStoryMode(false); setScreen('hunt_select')}} style={{background:'rgba(10,10,18,0.82)',border:'1px solid #C89B3C66',color:'#C8B98A',padding:'12px 34px',borderRadius:6,fontSize:9,cursor:'pointer',fontFamily:'"Press Start 2P",monospace',letterSpacing:2}}>
            ⚔&nbsp;FREE HUNT
          </button>
        </div>
        <div style={{display:'flex',gap:18,justifyContent:'center',flexWrap:'wrap',marginTop:22}}>
          {(isTouch ? [['🕹','Move'],['DODGE','Roll'],['Q W E R','Abilities'],['💀','Loot']] : [['🖱️','Move'],['SPACE','Dodge'],['Q W E R','Abilities'],['💀','Loot']] as [string,string][]).map(([k,v],i)=>(
            <div key={i} style={{fontSize:7,color:'#8a7a78',textShadow:'0 0 8px #000'}}><span style={{color:'#caa84a'}}>{k}</span>&nbsp;{v}</div>
          ))}
        </div>
        <div style={{display:'flex',gap:10,justifyContent:'center',flexWrap:'wrap',marginTop:12}}>
          <button onClick={()=>{Sfx.resume(); Sfx.uiClick(); setJournalTab('bestiary'); setScreen('journal')}} style={{background:'rgba(10,10,18,0.82)',border:'1px solid #2a2820',color:'#A09880',padding:'10px 18px',borderRadius:6,fontSize:8,cursor:'pointer',fontFamily:'inherit'}}>📖 JOURNAL <span style={{color:compPct>=100?'#ffe08a':'#C89B3C'}}>{compPct}%</span></button>
          <button onClick={()=>{Sfx.resume(); Sfx.uiClick(); setShowSettings(true)}} style={{background:'rgba(10,10,18,0.82)',border:'1px solid #2a2820',color:'#A09880',padding:'10px 18px',borderRadius:6,fontSize:8,cursor:'pointer',fontFamily:'inherit'}}>⚙ SETTINGS</button>
        </div>
        {unlockedGear.length > 0 && (
          <div style={{fontSize:7,color:'#6a5a58',marginTop:16,textShadow:'0 0 8px #000'}}>
            GEAR COLLECTED: <span style={{color:'#C89B3C'}}>{unlockedGear.length}</span>
            <span style={{color:'#8a7a78'}}> &bull; LOADOUT: {isDualBoss(selBoss) ? `${(LOADOUT_WEAPONS.find(w=>w.id===selMelee)??LOADOUT_WEAPONS[0]).icon}${(LOADOUT_WEAPONS.find(w=>w.id===selRanged)??LOADOUT_WEAPONS[1]).icon}` : (LOADOUT_WEAPONS.find(w=>w.id===selWeapon)??LOADOUT_WEAPONS[1]).icon}{selArmour?' '+GEAR_DEFS[selArmour].icon:''}</span>
          </div>
        )}
      </div>
      {showSettings && (
        <div role="dialog" aria-label="Settings" onClick={() => setShowSettings(false)} style={{position:'absolute',inset:0,zIndex:8,background:'rgba(3,2,8,0.8)',display:'flex',alignItems:'center',justifyContent:'center',padding:16}}>
          <div onClick={e => e.stopPropagation()} style={{display:'flex',flexDirection:'column',gap:12,alignItems:'center',padding:'20px 24px',background:'linear-gradient(180deg,#121220,#08080f)',border:'1px solid #C89B3C66',borderRadius:14,boxShadow:'0 0 40px rgba(200,155,60,0.18)',minWidth:260}}>
            <div style={{fontSize:14,color:'#C89B3C',letterSpacing:4,marginBottom:4}}>SETTINGS</div>
            {settingsBody}
            <button onClick={() => { const nm = !muted; setMuted(nm); Sfx.setMuted(nm); try { localStorage.setItem('bh-sound', nm ? 'off' : 'on') } catch {} }} style={{background:'rgba(4,4,14,0.85)',border:'1px solid #2a2820',color:'#C8B98A',padding:'12px 14px',borderRadius:8,fontSize:9,cursor:'pointer',fontFamily:'inherit',minWidth:220}}>{muted ? '🔇 SOUND: OFF' : '🔊 SOUND: ON'}</button>
            {isTouch && <button onClick={cycleCtlMode} style={{background:'rgba(4,4,14,0.85)',border:'1px solid #2a2820',color:'#C8B98A',padding:'12px 14px',borderRadius:8,fontSize:9,cursor:'pointer',fontFamily:'inherit',minWidth:220}}>{ctlMode === 'stick' ? '🕹 CONTROLS: STICK' : ctlMode === 'tap' ? '👆 CONTROLS: TAP' : '🕹+👆 CONTROLS: BOTH'}</button>}
            <button onClick={() => { Sfx.uiClick(); setShowSettings(false) }} style={{background:'linear-gradient(135deg,#E2B44C,#8B6914)',border:'1px solid #C89B3C',color:'#0d0d14',padding:'12px 14px',borderRadius:8,fontSize:9,cursor:'pointer',fontFamily:'inherit',minWidth:220}}>✓ DONE</button>
          </div>
        </div>
      )}
    </div>
  )

  // ─── HUNTER'S JOURNAL: the bestiary, the armory, and how much of the hunt is done ───
  if (screen === 'journal') {
    const known = (id: number) => id === 8 ? dragonUnlocked : id === 7 ? storyProg >= 7 || isAdmin : storyProg >= id || shownBest[String(id)] != null || isAdmin
    const btn: CSSProperties = { background:'#14141e', border:'1px solid #2a2820', color:'#A09880', padding:'12px 22px', borderRadius:8, fontSize:9, cursor:'pointer', fontFamily:'inherit' }
    const tabBtn = (id: 'bestiary' | 'armory', label: string) => (
      <button onClick={() => { Sfx.uiClick(); setJournalTab(id) }} style={{...btn, padding:'10px 18px', fontSize:8, background: journalTab === id ? 'linear-gradient(135deg,#E2B44C,#8B6914)' : '#14141e', color: journalTab === id ? '#0d0d14' : '#A09880', border: journalTab === id ? '1px solid #C89B3C' : '1px solid #2a2820'}}>{label}</button>
    )
    return (
      <div key="journal" style={{position:'fixed',inset:0,zIndex:9999,background:'radial-gradient(ellipse at 50% 10%, #1c1424 0%, #07050c 70%)',fontFamily:'"Press Start 2P",monospace',overflowY:'auto',padding:shortScreen?'12px 10px 90px':'26px 16px 40px'}}>
        <div style={{maxWidth:820,margin:'0 auto',textAlign:'center'}}>
          <div style={{fontSize:7,color:'#8a7a55',letterSpacing:4,marginBottom:10}}>◆ THE HUNTER&apos;S JOURNAL ◆</div>
          <div style={{fontSize:shortScreen?20:28,color:compPct >= 100 ? '#ffe08a' : '#C89B3C',textShadow:'0 0 24px #C89B3C66',marginBottom:10}}>{compPct}%</div>
          <div style={{height:8,maxWidth:420,margin:'0 auto 12px',background:'#14121c',border:'1px solid #2a2820',borderRadius:4,overflow:'hidden'}}>
            <div style={{width:`${compPct}%`,height:'100%',background:'linear-gradient(90deg,#8B6914,#E2B44C)'}}/>
          </div>
          <div style={{display:'flex',gap:8,justifyContent:'center',flexWrap:'wrap',marginBottom:shortScreen?12:18}}>
            {compParts.map(c => (
              <div key={c.label} style={{fontSize:6,padding:'6px 9px',border:'1px solid #2a2820',borderRadius:6,background:'#0e0d16',color:c.have >= c.of ? '#27AE60' : '#a09880'}}>{c.label} {c.have}/{c.of}</div>
            ))}
          </div>
          <div style={{display:'flex',gap:8,justifyContent:'center',marginBottom:16}}>
            {tabBtn('bestiary', '🐾 BESTIARY')}{tabBtn('armory', '⚔ ARMORY')}
          </div>
          {journalTab === 'bestiary' ? (
            <div style={{display:'grid',gridTemplateColumns:'repeat(auto-fill,minmax(230px,1fr))',gap:10,textAlign:'left'}}>
              {(dragonUnlocked ? [0, 1, 2, 3, 4, 5, 6, 7, 8] : [0, 1, 2, 3, 4, 5, 6, 7]).map(id => {
                const bd = BOSS_DEFS[id], k = known(id), ms = shownBest[String(id)]
                return (
                  <div key={id} style={{display:'flex',gap:10,padding:12,background:k ? 'linear-gradient(180deg,#13121c,#0b0a12)' : '#0a0a10',border:`1px solid ${k ? bd.color + '55' : '#1e1c18'}`,borderRadius:10}}>
                    <div style={{flexShrink:0,width:46,display:'flex',justifyContent:'center',opacity:k ? 1 : 0.25}}>
                      {id === 7 ? <span style={{fontSize:30,lineHeight:'46px'}}>{bd.icon}</span> : bossSvg(id, k ? bd.color : '#3a3628', 44)}
                    </div>
                    <div style={{flex:1,minWidth:0}}>
                      <div style={{fontSize:7,color:k ? bd.color : '#4a4638',marginBottom:6,lineHeight:1.6}}>{k ? bd.name : '? ? ?'}</div>
                      {k ? <>
                        <div style={{fontSize:5,color:'#7a6f58',marginBottom:7,letterSpacing:1,lineHeight:1.9}}>{id === 8 ? 'THE LEGEND' : id === 7 ? 'THE HERO' : `CHAPTER ${ROMAN[id]}`} · {bd.element.toUpperCase()} · {bd.hp.toLocaleString()} HP</div>
                        <div style={{fontSize:6,color:'#a09880',lineHeight:1.9,marginBottom:7}}>{bd.lore}</div>
                        <div style={{fontSize:6,lineHeight:1.9,color:id === 7 ? '#c8b98a' : ms ? '#27AE60' : '#605848'}}>
                          {id === 7 ? `Fell at the Sealed Gate · most escaped: ${survBest}` : ms ? `✓ SLAIN · BEST ${fmtKillTime(ms)}` : 'NOT YET SLAIN IN FREE HUNT'}
                        </div>
                      </> : <div style={{fontSize:6,color:'#4a4638',lineHeight:1.9}}>{id === 8 ? 'Defeat the Hollow King to wake it.' : id === 7 ? 'Finish the story to learn more.' : 'Reach this chapter in the story.'}</div>}
                    </div>
                  </div>
                )
              })}
            </div>
          ) : (
            <div style={{display:'grid',gridTemplateColumns:'repeat(auto-fill,minmax(230px,1fr))',gap:10,textAlign:'left'}}>
              {shownGear.map(id => {
                const gd = GEAR_DEFS[id], have = unlockedGear.includes(id), from = BOSS_DEFS.find(b => b.rewards.includes(id)), cat = GEAR_CATEGORY[id]
                return (
                  <div key={id} style={{display:'flex',gap:10,padding:12,background:have ? 'linear-gradient(180deg,#13121c,#0b0a12)' : '#0a0a10',border:`1px solid ${have ? (cat === 'attack' ? '#E74C3C55' : '#3498DB55') : '#1e1c18'}`,borderRadius:10}}>
                    <div style={{fontSize:24,width:36,textAlign:'center',filter:have ? undefined : 'grayscale(1) brightness(0.35)'}}>{gd.icon}</div>
                    <div style={{flex:1,minWidth:0}}>
                      <div style={{fontSize:7,color:have ? '#E8E6E0' : '#4a4638',marginBottom:6,lineHeight:1.6}}>{have ? gd.name : '? ? ?'} <span style={{fontSize:5,color:cat === 'attack' ? '#E74C3C' : '#3498DB'}}>[{cat === 'attack' ? 'WEAPON' : 'ARMOUR'}]</span></div>
                      <div style={{fontSize:6,color:have ? '#a09880' : '#4a4638',lineHeight:1.9}}>{have ? gd.desc : `🔒 Drops from ${from && known(from.id) ? from.name : 'a hunt you have not reached'}`}</div>
                    </div>
                  </div>
                )
              })}
              <div style={{display:'flex',gap:10,padding:12,background:minionUnlocked ? 'linear-gradient(180deg,#13121c,#0b0a12)' : '#0a0a10',border:`1px solid ${minionUnlocked ? '#ffcf6b55' : '#1e1c18'}`,borderRadius:10}}>
                <div style={{fontSize:24,width:36,textAlign:'center',filter:minionUnlocked ? undefined : 'grayscale(1) brightness(0.35)'}}>🏮</div>
                <div style={{flex:1,minWidth:0}}>
                  <div style={{fontSize:7,color:minionUnlocked ? '#ffcf6b' : '#4a4638',marginBottom:6,lineHeight:1.6}}>{minionUnlocked ? 'THE HOLLOWLING' : '? ? ?'} <span style={{fontSize:5,color:'#ffcf6b'}}>[PLAYABLE]</span></div>
                  <div style={{fontSize:6,color:minionUnlocked ? '#a09880' : '#4a4638',lineHeight:1.9}}>{minionUnlocked ? 'Claws, a lantern-sling and a crown that is far too big. Play as it in Free Hunt.' : '🔒 Finish the story.'}</div>
                </div>
              </div>
            </div>
          )}
          <div style={shortScreen
            ? {position:'fixed',left:0,right:0,bottom:0,display:'flex',gap:10,justifyContent:'center',padding:'12px max(12px, env(safe-area-inset-right)) max(12px, env(safe-area-inset-bottom)) max(12px, env(safe-area-inset-left))',background:'linear-gradient(180deg,rgba(7,5,12,0),rgba(7,5,12,0.95) 35%)'}
            : {display:'flex',gap:10,justifyContent:'center',marginTop:22}}>
            <button onClick={() => { Sfx.uiClick(); setScreen('menu') }} className="bh-back" style={btn}>‹ BACK</button>
            {(storyProg >= 8 || isAdmin) && <button onClick={() => { Sfx.uiClick(); setCreditsDone(false); setScreen('credits') }} style={{...btn, color:'#e8d2a0', border:'1px solid #a8803e'}}>✦ CREDITS</button>}
          </div>
        </div>
      </div>
    )
  }

  // ─── THE CREDITS: after the Prologue, the whole tale is told ───
  if (screen === 'credits') {
    const roll = [0, 1, 2, 3, 4, 5, 6, 8]
    const head = (s: string) => <div style={{fontSize:7,color:'#8a7a55',letterSpacing:4,margin:'70px 0 22px'}}>{s}</div>
    return (
      <div key="credits" style={{position:'fixed',inset:0,zIndex:9999,background:'radial-gradient(ellipse at 50% 100%, #2a1608 0%, #050308 65%)',fontFamily:'"Press Start 2P",monospace',overflow:'hidden'}}>
        <style>{`@keyframes bh-roll{from{transform:translateY(100vh)}to{transform:translateY(-100%)}} .bh-roll{animation:bh-roll 75s linear forwards}
          @keyframes bh-fin{0%{opacity:0;transform:scale(.96)}100%{opacity:1;transform:none}} .bh-fin{animation:bh-fin 1.6s ease both}
          @keyframes bh-ember{0%{transform:translateY(0);opacity:0}10%{opacity:.9}100%{transform:translateY(-110vh);opacity:0}}`}</style>
        {Array.from({ length: 26 }, (_, i) => (
          <div key={i} style={{position:'absolute',bottom:-10,left:`${(i * 37) % 100}%`,width:3,height:3,borderRadius:2,background:i % 3 ? '#ff8a3a' : '#ffd27a',boxShadow:'0 0 6px #ff6a1a',animation:`bh-ember ${9 + (i % 7)}s ${(i * 0.73) % 9}s linear infinite`,pointerEvents:'none'}}/>
        ))}
        {!creditsDone ? (
          <>
            <div className="bh-roll" onAnimationEnd={() => setCreditsDone(true)} style={{position:'absolute',left:0,right:0,top:0,textAlign:'center',padding:'0 16px'}}>
              <div style={{fontSize:'clamp(30px,7vw,56px)',color:'#C89B3C',letterSpacing:6,lineHeight:1.15,textShadow:'0 0 30px #C89B3C88'}}>BOSS<br/>HUNTER</div>
              <div style={{fontSize:7,color:'#a07ad0',letterSpacing:3,marginTop:16}}>A GARRET&apos;S WORLD GAME</div>
              {head('DESIGNED BY')}
              <div style={{fontSize:12,color:'#E8E6E0'}}>Garret Perez</div>
              {head('THE HUNTS')}
              {roll.map(id => (
                <div key={id} style={{display:'flex',alignItems:'center',justifyContent:'center',gap:14,marginBottom:22}}>
                  {bossSvg(id, BOSS_DEFS[id].color, 46)}
                  <div style={{textAlign:'left',minWidth:220}}>
                    <div style={{fontSize:8,color:BOSS_DEFS[id].color,marginBottom:6}}>{BOSS_DEFS[id].name}</div>
                    <div style={{fontSize:6,color:'#7a6f58'}}>{id === 8 ? PROLOGUE.place : STORY[id].place}</div>
                  </div>
                </div>
              ))}
              {head('THE HERO')}
              <div style={{fontSize:8,color:'#E8E6E0',lineHeight:2.4}}>The Hunter<br/><span style={{fontSize:6,color:'#a09880'}}>who went in, every single time</span></div>
              {head('AND')}
              <div style={{fontSize:8,color:'#ffcf6b',lineHeight:2.4}}>the little ones<br/><span style={{fontSize:6,color:'#a09880'}}>who made it out{survBest > 0 ? ` (${survBest} of them, at best)` : ''}</span></div>
              {head('SOUND & MUSIC')}
              <div style={{fontSize:7,color:'#c8b98a',lineHeight:2.4}}>Every note synthesized live<br/><span style={{fontSize:6,color:'#7a6f58'}}>no recordings, no samples</span></div>
              {head('ART')}
              <div style={{fontSize:7,color:'#c8b98a',lineHeight:2.4}}>Every frame drawn by hand in code<br/><span style={{fontSize:6,color:'#7a6f58'}}>no images were used</span></div>
              <div style={{fontSize:10,color:'#C89B3C',margin:'110px 0 40vh',letterSpacing:3,textShadow:'0 0 20px #C89B3C66'}}>THANK YOU FOR PLAYING</div>
            </div>
            <button onClick={() => setCreditsDone(true)} style={{position:'absolute',top:'max(12px, env(safe-area-inset-top))',right:'max(12px, env(safe-area-inset-right))',zIndex:3,background:'rgba(4,4,14,0.7)',border:'1px solid #3a3424',color:'#A09880',padding:'10px 14px',borderRadius:8,fontSize:8,cursor:'pointer',fontFamily:'inherit'}}>SKIP ›</button>
          </>
        ) : (
          <div style={{position:'absolute',inset:0,display:'flex',alignItems:'center',justifyContent:'center',padding:16,overflowY:'auto'}}>
            <div className="bh-fin" style={{textAlign:'center',maxWidth:560}}>
              <div style={{fontSize:7,color:'#8a7a55',letterSpacing:4,marginBottom:14}}>✦ ✦ ✦</div>
              <div style={{fontSize:shortScreen?16:22,color:'#ffe08a',letterSpacing:3,lineHeight:1.6,textShadow:'0 0 30px #ffb34788',marginBottom:18}}>THE HUNT IS COMPLETE</div>
              <div style={{fontSize:7,color:'#a09880',lineHeight:2.2,marginBottom:20}}>Every village saved.<br/>And the tale they still tell: the Elder Dragon.</div>
              <div style={{fontSize:9,color:compPct >= 100 ? '#ffe08a' : '#C89B3C',marginBottom:8}}>JOURNAL {compPct}%</div>
              <div style={{fontSize:6,color:'#7a6f58',lineHeight:2,marginBottom:24}}>{compPct >= 100 ? '★ EVERY HUNT, EVERY BLADE, EVERY SCALE — A TRUE LEGEND ★' : 'Free Hunt still holds more: every quarry to slay, every piece of gear to win.'}</div>
              <div style={{display:'flex',gap:10,justifyContent:'center',flexWrap:'wrap'}}>
                <button onClick={() => { Sfx.uiClick(); setScreen('menu') }} style={{background:'linear-gradient(135deg,#E2B44C,#8B6914)',border:'none',color:'#0d0d14',padding:'13px 24px',borderRadius:6,fontSize:9,cursor:'pointer',fontFamily:'inherit'}}>▶ MAIN MENU</button>
                <button onClick={() => { Sfx.uiClick(); setJournalTab('bestiary'); setScreen('journal') }} style={{background:'#14141e',border:'1px solid #2a2820',color:'#A09880',padding:'13px 24px',borderRadius:6,fontSize:9,cursor:'pointer',fontFamily:'inherit'}}>📖 JOURNAL</button>
              </div>
            </div>
          </div>
        )}
      </div>
    )
  }

  // ─── STORY: the chapter list ───
  if (screen === 'story') return (
    <div key={screen} style={{position:'fixed',inset:0,zIndex:9999,background:'radial-gradient(ellipse at 50% 18%, #1c1424 0%, #07050c 70%)',fontFamily:'"Press Start 2P",monospace',overflowY:'auto',padding:shortScreen?'12px 10px':'28px 16px',display:'flex'}}>
      <style>{`.bh-ch{transition:transform .15s ease,border-color .2s ease}.bh-ch:not(:disabled):hover{transform:translateX(4px)}.bh-back:hover{background:#22222e;color:#E8E6E0}`}</style>
      <div style={{maxWidth:640,width:'100%',margin:'auto',textAlign:'center'}}>
        <div style={{fontSize:7,color:'#8a7a55',letterSpacing:4,marginBottom:10}}>◆ STORY ◆</div>
        <div style={{fontSize:shortScreen?14:20,color:'#C89B3C',letterSpacing:3,textShadow:'0 0 24px #C89B3C66',marginBottom:shortScreen?12:22}}>THE LAST HUNT</div>
        <div style={{display:'flex',flexDirection:'column',gap:shortScreen?6:9}}>
          {STORY.map((ch, i) => {
            const open = i <= storyProg, done = i < storyProg, bd = BOSS_DEFS[i]
            return (
              <button key={i} className="bh-ch" disabled={!open} onClick={() => { Sfx.resume(); Sfx.uiClick(); setStoryCh(i); setScreen('story_card') }} style={{display:'flex',alignItems:'center',gap:12,padding:shortScreen?'7px 12px':'11px 16px',background:open?'linear-gradient(90deg,#141420,#0b0b12)':'#09090e',border:`1px solid ${i === storyProg ? '#E2B44C' : open ? bd.color + '55' : '#1a1a22'}`,borderRadius:10,cursor:open?'pointer':'default',fontFamily:'inherit',textAlign:'left',opacity:open?1:0.45}}>
                <span style={{fontSize:shortScreen?9:11,color:open?bd.color:'#3a3628',minWidth:44}}>{ROMAN[i]}</span>
                <span style={{flex:1}}>
                  <span style={{display:'block',fontSize:shortScreen?7:8,color:open?'#E8E6E0':'#4a4638',marginBottom:5}}>{open ? ch.title : '? ? ?'}</span>
                  <span style={{display:'block',fontSize:6,color:'#7a6f58'}}>{open ? bd.name : 'Locked'}</span>
                </span>
                <span style={{fontSize:8,color:done?'#27AE60':open?'#E2B44C':'#3a3628'}}>{done ? '✓' : open ? '▶' : '🔒'}</span>
              </button>
            )
          })}
          {dragonUnlocked && (
            <button className="bh-ch" onClick={() => { Sfx.resume(); Sfx.uiClick(); setStoryCh(8); setScreen('story_card') }} style={{display:'flex',alignItems:'center',gap:12,padding:shortScreen?'7px 12px':'11px 16px',background:'linear-gradient(90deg,#2a1e10,#120c06)',border:'1px solid #a8803e',borderRadius:8,cursor:'pointer',fontFamily:'inherit',textAlign:'left',boxShadow:'0 0 18px #c8903c33'}}>
              <span style={{fontSize:shortScreen?9:11,color:'#ffb066',minWidth:44}}>✦</span>
              <span style={{flex:1}}>
                <span style={{display:'block',fontSize:shortScreen?7:8,color:'#f2e0b8',marginBottom:5}}>SECRET — {PROLOGUE.title}</span>
                <span style={{display:'block',fontSize:6,color:'#a08a68'}}>{BOSS_DEFS[8].name} · a tale from long ago</span>
              </span>
              <span style={{fontSize:8,color:storyProg >= 8 ? '#27AE60' : '#E2B44C'}}>{storyProg >= 8 ? '✓' : '▶'}</span>
            </button>
          )}
        </div>
        {storyProg >= 7 && <div style={{marginTop:16,fontSize:7,color:'#ffcf6b',lineHeight:2}}>★ STORY COMPLETE — most survivors: {survBest}<br/><span style={{color:'#7a6f58'}}>The Hollowling waits in FREE HUNT.</span></div>}
        <button onClick={()=>setScreen('menu')} className="bh-back" style={{marginTop:18,background:'#14141e',border:'1px solid #2a2820',color:'#A09880',padding:'12px 26px',borderRadius:8,fontSize:9,cursor:'pointer',fontFamily:'inherit'}}>‹ BACK</button>
      </div>
    </div>
  )

  // ─── STORY: a chapter card ───
  if (screen === 'story_card') {
    const ch = storyCh === 8 ? PROLOGUE : STORY[storyCh] ?? STORY[0], bd = BOSS_DEFS[storyCh] ?? BOSS_DEFS[0]
    const tEnd = 0.8 + ch.text.length * 0.7
    return (
      <div key={screen} style={{position:'fixed',inset:0,zIndex:9999,background:storyCh===8?'#0d0905':'#05040a',filter:storyCh===8?'sepia(0.5)':undefined,fontFamily:'"Press Start 2P",monospace',overflowY:'auto',display:'flex',padding:shortScreen?'12px':'24px'}}>
        <style>{`@keyframes bh-sc{0%{opacity:0;transform:translateY(12px)}100%{opacity:1;transform:none}} .bh-sc{opacity:0;animation:bh-sc .8s cubic-bezier(.2,.8,.2,1) both} .bh-back:hover{background:#22222e;color:#E8E6E0}`}</style>
        <div style={{position:'fixed',inset:0,pointerEvents:'none',background:`radial-gradient(ellipse at 50% 35%, ${bd.color}22 0%, transparent 60%)`}}/>
        <div key={storyCh} style={{position:'relative',maxWidth:600,width:'100%',margin:'auto',textAlign:'center'}}>
          <div className="bh-sc" style={{animationDelay:'0.05s',fontSize:7,color:'#8a7a55',letterSpacing:4,marginBottom:10}}>{storyCh === 8 ? 'THE LEGEND · A TALE FROM LONG AGO' : `CHAPTER ${ROMAN[storyCh]}`}</div>
          <div className="bh-sc" style={{animationDelay:'0.2s',fontSize:shortScreen?14:20,color:bd.color,letterSpacing:3,textShadow:`0 0 24px ${bd.color}66`,marginBottom:shortScreen?8:16}}>{ch.title}</div>
          {!shortScreen && <div className="bh-sc" style={{animationDelay:'0.35s',display:'flex',justifyContent:'center',marginBottom:14}}>{bossSvg(storyCh, bd.color, 72)}</div>}
          <div className="bh-sc" style={{animationDelay:'0.5s',fontSize:6,color:'#605848',letterSpacing:2,marginBottom:shortScreen?10:16}}>{ch.place.toUpperCase()} · {bd.name.toUpperCase()}</div>
          {ch.text.map((line, i) => (
            <div key={i} className="bh-sc" style={{animationDelay:`${0.8 + i * 0.7}s`,fontSize:shortScreen?7:8,color:'#c8c0a8',lineHeight:2,marginBottom:8}}>{line}</div>
          ))}
          <div className="bh-sc" style={{animationDelay:`${tEnd + 0.2}s`,fontSize:shortScreen?7:8,color:'#E2B44C',lineHeight:2,margin:'14px 0 4px'}}>“{ch.quote}”</div>
          <div className="bh-sc" style={{animationDelay:`${tEnd + 0.5}s`,fontSize:6,color:'#7a6f58',marginBottom:shortScreen?14:24}}>— THE HUNTER</div>
          <div className="bh-sc" style={{animationDelay:'0.6s',display:'flex',gap:12,justifyContent:'center'}}>
            <button onClick={()=>setScreen('story')} className="bh-back" style={{background:'#14141e',border:'1px solid #2a2820',color:'#A09880',padding:'12px 22px',borderRadius:8,fontSize:9,cursor:'pointer',fontFamily:'inherit'}}>‹ CHAPTERS</button>
            <button onClick={()=>openChapter(storyCh)} style={{background:'linear-gradient(135deg,#E2B44C,#8B6914)',border:'1px solid #C89B3C',color:'#0d0d14',padding:'12px 30px',borderRadius:8,fontSize:9,cursor:'pointer',fontFamily:'inherit',letterSpacing:2}}>PREPARE ▶</button>
          </div>
        </div>
      </div>
    )
  }

  // ─── THE ENDING: the Hunter falls, the little ones go free ───
  if (screen === 'ending') return (
    <div key={screen} style={{position:'fixed',inset:0,zIndex:9999,background:'#05030a',fontFamily:'"Press Start 2P",monospace',overflow:'hidden'}}>
      <canvas ref={endCanvasRef} style={{position:'absolute',inset:0,width:'100%',height:'100%',display:'block'}}/>
      <style>{`@keyframes bh-e{0%{opacity:0;transform:translateY(14px)}100%{opacity:1;transform:none}} .bh-e{opacity:0;animation:bh-e 1s cubic-bezier(.2,.8,.2,1) both}`}</style>
      <div style={{position:'relative',zIndex:1,textAlign:'center',padding:shortScreen?'5vh 16px 0':'9vh 16px 0'}}>
        <div className="bh-e" style={{animationDelay:'0.3s',fontSize:shortScreen?26:40,color:'#c41a1a',letterSpacing:6,textShadow:'0 0 26px #c01515aa, 0 2px 10px #000'}}>YOU DIED</div>
        <div className="bh-e" style={{animationDelay:'1.3s',fontSize:8,color:'#c8b8a0',marginTop:12,textShadow:'0 2px 8px #000'}}>The Hunter fell at the Sealed Gate.</div>
        <div className="bh-e" style={{animationDelay:'1.9s',fontSize:6,color:'#a89888',marginTop:10,lineHeight:2,textShadow:'0 2px 8px #000'}}>Seven hunts. Every village saved.<br/>No one back home will ever know how it ended.</div>
        <div className="bh-e" style={{animationDelay:'2.4s',fontSize:shortScreen?11:15,color:'#ffcf6b',marginTop:shortScreen?12:22,letterSpacing:2,textShadow:'0 0 18px #ffcf6b88, 0 2px 10px #000'}}>SURVIVORS ESCAPED: {endInfo.survivors}</div>
        {endInfo.lost > 0 && <div className="bh-e" style={{animationDelay:'2.8s',fontSize:6,color:'#a08a78',marginTop:8,textShadow:'0 2px 8px #000'}}>{endInfo.lost} did not make it</div>}
        <div className="bh-e" style={{animationDelay:'3.1s',fontSize:6,color:'#8a7a68',marginTop:8,textShadow:'0 2px 8px #000'}}>The Hollow King fell in {fmtKillTime(endInfo.kingMs)}</div>
        {endInfo.first && <div className="bh-e" style={{animationDelay:'3.8s',fontSize:8,color:'#E2B44C',marginTop:shortScreen?10:18,textShadow:'0 0 14px #E2B44C66, 0 2px 8px #000'}}>★ NEW CHARACTER UNLOCKED: THE HOLLOWLING ★</div>}
        <div className="bh-e" style={{animationDelay:'4.6s',fontSize:6,color:'#b098b0',marginTop:10,lineHeight:2,textShadow:'0 2px 8px #000'}}>Something far larger stirs beyond the gate&hellip;<br/>TO BE CONTINUED</div>
        <div className="bh-e" style={{animationDelay:'5.0s',fontSize:6,color:'#e8c890',marginTop:8,textShadow:'0 2px 8px #000'}}>✦ SECRET UNLOCKED — DID ANYONE EVER TELL YOU HOW YOU BECAME A LEGEND? ✦</div>
      </div>
      <div className="bh-e" style={{animationDelay:'5.2s',position:'absolute',left:0,right:0,bottom:'max(14px, env(safe-area-inset-bottom))',zIndex:2,display:'flex',gap:10,justifyContent:'center',flexWrap:'wrap',padding:'0 12px'}}>
        <button onClick={() => { Sfx.uiClick(); setStoryMode(false); setPlayAs('hollow'); setScreen('hunt_select') }} style={{background:'linear-gradient(135deg,#ffcf6b,#a8792c)',border:'none',color:'#1a1008',padding:'13px 20px',borderRadius:6,fontSize:9,cursor:'pointer',fontFamily:'inherit'}}>🏮 PLAY AS HOLLOWLING</button>
        <button onClick={() => { Sfx.uiClick(); setStoryCh(8); setScreen('story_card') }} style={{background:'linear-gradient(135deg,#ffb347,#a8541a)',border:'none',color:'#1a1008',padding:'13px 20px',borderRadius:6,fontSize:9,cursor:'pointer',fontFamily:'inherit'}}>✦ HEAR THE LEGEND</button>
        <button onClick={() => setScreen('story')} style={{background:'rgba(14,10,18,0.85)',border:'1px solid #3a3424',color:'#C8B98A',padding:'13px 20px',borderRadius:6,fontSize:9,cursor:'pointer',fontFamily:'inherit'}}>CHAPTERS</button>
        <button onClick={() => setScreen('menu')} style={{background:'rgba(14,10,18,0.85)',border:'1px solid #3a3424',color:'#A09880',padding:'13px 20px',borderRadius:6,fontSize:9,cursor:'pointer',fontFamily:'inherit'}}>MAIN MENU</button>
      </div>
    </div>
  )

  // ─── PREPARE YOUR HUNT (carousel cards) ───
  if (screen === 'hunt_select') {
    const availWeapons = LOADOUT_WEAPONS.filter(w => !w.unlock || unlockedGear.includes(w.unlock))
    const availMelee = availWeapons.filter(w => w.base === 'sword')
    const availRanged = availWeapons.filter(w => w.base !== 'sword')
    let selMIdx = availMelee.findIndex(w => w.id === selMelee); if (selMIdx < 0) selMIdx = 0
    let selRIdx = availRanged.findIndex(w => w.id === selRanged); if (selRIdx < 0) selRIdx = 0
    const selML = availMelee[selMIdx], selRL = availRanged[selRIdx]
    const selMBase = WEAPON_DEFS.find(w => w.id === selML.base)!, selRBase = WEAPON_DEFS.find(w => w.id === selRL.base)!
    const selB = BOSS_DEFS[selBoss]

    const picks = dragonUnlocked ? PICK : PICK.filter(id => id !== 8)   // the Dragon is a secret until the King falls
    const NB = picks.length, pi = Math.max(0, picks.indexOf(selBoss))   // the Hunter (boss 7) is never a pickable quarry
    const prevBoss = () => { if (!storyMode) setSelBoss(picks[(pi - 1 + NB) % NB]) }
    const nextBoss = () => { if (!storyMode) setSelBoss(picks[(pi + 1) % NB]) }
    const kingLockedSel = selBoss === 6 && !storyMode && !kingOpen
    const dragonLockedSel = selBoss === 8 && !storyMode && !dragonOpen
    const lockedSel = kingLockedSel || dragonLockedSel
    const prevMelee = () => setSelMelee(availMelee[(selMIdx - 1 + availMelee.length) % availMelee.length].id)
    const nextMelee = () => setSelMelee(availMelee[(selMIdx + 1) % availMelee.length].id)
    const prevRanged = () => setSelRanged(availRanged[(selRIdx - 1 + availRanged.length) % availRanged.length].id)
    const nextRanged = () => setSelRanged(availRanged[(selRIdx + 1) % availRanged.length].id)
    // the Dragon: a bow slot (bows only) and a staff slot (staves only)
    const availBows = availWeapons.filter(w => w.base === 'bow'), availStaves = availWeapons.filter(w => w.base === 'staff')
    let selBIdx = availBows.findIndex(w => w.id === selRanged); if (selBIdx < 0) selBIdx = 0
    let selSIdx = availStaves.findIndex(w => w.id === selMagic); if (selSIdx < 0) selSIdx = 0
    const selBL = availBows[selBIdx], selSL = availStaves[selSIdx]
    const prevBow = () => setSelRanged(availBows[(selBIdx - 1 + availBows.length) % availBows.length].id)
    const nextBow = () => setSelRanged(availBows[(selBIdx + 1) % availBows.length].id)
    const prevStaff = () => setSelMagic(availStaves[(selSIdx - 1 + availStaves.length) % availStaves.length].id)
    const nextStaff = () => setSelMagic(availStaves[(selSIdx + 1) % availStaves.length].id)
    // single-weapon selection (all bosses except the dual-weapon hunts); the Hollowling has no gear at all
    const asHollowSel = playAs === 'hollow' && !storyMode && selBoss !== 8
    const dual = isDualBoss(selBoss) && !asHollowSel
    const triSel = isTriBoss(selBoss) && !asHollowSel
    const golemHunt = selBoss === 4, wardenHunt = selBoss === 5
    const dualIcon = wardenHunt ? '⇄' : golemHunt ? '⛰' : '❄', dualCol = wardenHunt ? '#c9b8ff' : golemHunt ? '#ffc27a' : '#9fe8ff'
    let selWIdx = availWeapons.findIndex(w => w.id === selWeapon); if (selWIdx < 0) selWIdx = 0
    const selLW = availWeapons[selWIdx], selWBase = WEAPON_DEFS.find(w => w.id === selLW.base)!
    const prevWeapon = () => setSelWeapon(availWeapons[(selWIdx - 1 + availWeapons.length) % availWeapons.length].id)
    const nextWeapon = () => setSelWeapon(availWeapons[(selWIdx + 1) % availWeapons.length].id)
    // shared weapon-card body builder
    const weaponCardBody = (lw: typeof selML, base: WeaponDef, color: string) => (
      <div style={{padding:shortScreen?'8px 8px 2px':'14px 14px 4px',textAlign:'center',background:`radial-gradient(ellipse at 50% 0%, ${color}1c 0%, transparent 62%)`}}>
        {pedestalNode(weaponSvg(lw.id, color, shortScreen?36:54), color)}
        <div style={{fontSize:9,color,marginBottom:7,letterSpacing:1}}>{lw.name.toUpperCase()}</div>
        <div style={{marginBottom:9}}>{chip(base.element.toUpperCase(), color)} {lw.gear ? chip('UPGRADE','#C89B3C') : chip('STARTER','#605848')}</div>
        <div style={{display:'flex',gap:8,justifyContent:'center',marginBottom:9}}>
          {statBlock('DMG', String(base.dmg), '#C89B3C')}
          {statBlock('RANGE', String(base.range), '#C89B3C')}
        </div>
        <div style={{display:'inline-block',textAlign:'left'}}>
          {base.abilities.map((ab,i)=>(
            <div key={i} style={{display:'flex',alignItems:'center',gap:7,fontSize:6,color:'#9a8f70',marginBottom:4}}>
              <span style={{display:'inline-flex',width:14,height:14,alignItems:'center',justifyContent:'center',borderRadius:3,background:`${color}22`,border:`1px solid ${color}66`,color,flexShrink:0}}>{['Q','W','E','R'][i]}</span>
              {ab.name}
            </div>
          ))}
        </div>
      </div>
    )

    const armourOptions: Array<GearId | null> = [null, ...unlockedGear.filter(g => GEAR_CATEGORY[g] === 'defense')]
    const armourIdx = Math.max(0, armourOptions.indexOf(selArmour))
    const curArmour = selArmour
    const prevArmour = () => setSelArmour(armourOptions[(armourIdx - 1 + armourOptions.length) % armourOptions.length])
    const nextArmour = () => setSelArmour(armourOptions[(armourIdx + 1) % armourOptions.length])

    const arenaNames = ['Spider Lair','Lava Cavern','Storm Peak','Frozen Peak','Split Quarry','Broken Gate','Sealed Gate','','Sky Fortress']

    const armColor = '#3aa0e0'
    const ag = curArmour ? GEAR_DEFS[curArmour] : null

    const navBtn = (onClick: ()=>void, label: string) => (
      <button onClick={onClick} className="bh-nav" style={{background:'#14141e',border:'1px solid #2f2c22',color:'#C8B98A',width:34,height:34,borderRadius:'50%',fontSize:17,cursor:'pointer',fontFamily:'inherit',display:'flex',alignItems:'center',justifyContent:'center',flexShrink:0,lineHeight:1,alignSelf:'center'}}>
        {label}
      </button>
    )
    const dots = (total: number, active: number, color: string) => (
      <div style={{display:'flex',gap:6,justifyContent:'center',padding:'2px 0 12px'}}>
        {Array.from({length:total},(_,i)=>(
          <div key={i} style={{width:i===active?14:6,height:6,borderRadius:3,background:i===active?color:'#2a2820',boxShadow:i===active?`0 0 8px ${color}`:'none',transition:'all 0.2s'}}/>
        ))}
      </div>
    )
    const chip = (text: string, color: string) => (
      <span style={{display:'inline-block',padding:'3px 9px',borderRadius:10,background:`${color}1f`,border:`1px solid ${color}66`,color,fontSize:6,letterSpacing:1,verticalAlign:'middle'}}>{text}</span>
    )
    const statBlock = (label: string, val: string, color: string) => (
      <div style={{background:'#0b0b12',border:'1px solid #1e1c18',borderRadius:8,padding:'7px 12px',minWidth:62}}>
        <div style={{fontSize:5,color:'#605848',letterSpacing:1,marginBottom:4}}>{label}</div>
        <div style={{fontSize:9,color}}>{val}</div>
      </div>
    )
    const pedestalNode = (node: JSX.Element, color: string, dim?: boolean) => (
      <div style={{width:shortScreen?52:96,height:shortScreen?52:96,margin:shortScreen?'0 auto 4px':'2px auto 10px',display:'flex',alignItems:'center',justifyContent:'center',borderRadius:'50%',background:`radial-gradient(circle, ${color}26 0%, transparent 68%)`,opacity:dim?0.5:1}}>
        {node}
      </div>
    )
    const cardShell = (label: string, color: string, prevFn: ()=>void, nextFn: ()=>void, animKey: string|number, dTotal: number, dActive: number, inner: JSX.Element) => (
      <div style={{flex:'1 1 0',minWidth:shortScreen?196:248,display:'flex',flexDirection:'column'}}>
        <div style={{display:'flex',alignItems:'center',gap:8,marginBottom:shortScreen?5:9}}>
          <span style={{flex:1,height:1,background:'linear-gradient(90deg,transparent,#2a2820)'}}/>
          <span style={{fontSize:7,color:'#8a7a55',letterSpacing:3}}>◆ {label}</span>
          <span style={{flex:1,height:1,background:'linear-gradient(90deg,#2a2820,transparent)'}}/>
        </div>
        <div style={{display:'flex',alignItems:'stretch',gap:shortScreen?4:8,flex:1}}>
          {navBtn(prevFn,'‹')}
          <div key={animKey} className="bh-prep-card bh-card-anim" style={{flex:1,display:'flex',flexDirection:'column',position:'relative',background:'linear-gradient(180deg,#101019,#09090f)',border:`1px solid ${color}66`,borderRadius:14,overflow:'hidden',boxShadow:`0 0 26px ${color}26, inset 0 1px 0 rgba(255,255,255,0.04)`}}>
            <div style={{height:3,background:`linear-gradient(90deg,transparent,${color},transparent)`}}/>
            <div style={{flex:1}}>{inner}</div>
            {dots(dTotal, dActive, color)}
          </div>
          {navBtn(nextFn,'›')}
        </div>
      </div>
    )

    return (
      <div key={screen} style={{position:'fixed',inset:0,zIndex:9999,background:'#070710',display:'flex',fontFamily:'"Press Start 2P",monospace',padding:shortScreen?'10px 10px 74px':'24px',overflowY:'auto'}}>
        <style>{`
          @keyframes bh-card-in{from{opacity:0;transform:translateY(10px) scale(0.98)}to{opacity:1;transform:none}}
          @keyframes bh-start-glow{0%,100%{box-shadow:0 0 18px #C89B3C66,0 4px 16px rgba(0,0,0,0.6)}50%{box-shadow:0 0 42px #C89B3Ccc,0 4px 28px rgba(0,0,0,0.9)}}
          .bh-card-anim{animation:bh-card-in 0.22s ease}
          .bh-prep-card{transition:transform 0.15s ease,box-shadow 0.2s ease}
          .bh-prep-card:hover{transform:translateY(-3px)}
          .bh-nav{transition:all 0.14s ease}
          .bh-nav:hover{background:#26263a;color:#fff;border-color:#5a523a;transform:scale(1.1)}
          .bh-start{animation:bh-start-glow 2s ease-in-out infinite;transition:transform 0.12s ease}
          .bh-start:hover{transform:scale(1.04)}
          .bh-back:hover{background:#22222e;color:#E8E6E0}
        `}</style>

        {/* atmospheric layers keyed to the chosen quarry */}
        <div style={{position:'fixed',inset:0,pointerEvents:'none',background:`radial-gradient(ellipse at 50% 32%, ${selB.color}22 0%, transparent 58%)`,transition:'background 0.4s'}}/>
        <div style={{position:'fixed',inset:0,pointerEvents:'none',background:'linear-gradient(to bottom,transparent 49%,rgba(200,155,60,0.025) 50%,transparent 51%)',backgroundSize:'100% 4px'}}/>
        <div style={{position:'fixed',inset:0,pointerEvents:'none',background:'radial-gradient(ellipse at 50% 50%, transparent 52%, rgba(0,0,0,0.65) 100%)'}}/>

        <div style={{position:'relative',zIndex:2,maxWidth:1120,width:'100%',padding:shortScreen?'0 4px':'0 12px',textAlign:'center',margin:'auto'}}>

          {shortScreen ? (
            <div style={{fontSize:10,color:'#C89B3C',letterSpacing:3,textShadow:'0 0 18px #C89B3C66',margin:'2px 0 8px'}}>
              PREPARE YOUR HUNT{dual && <span style={{fontSize:6,color:dualCol,letterSpacing:1,marginLeft:10}}>{dualIcon} {wardenHunt ? 'SWAP REQUIRED' : golemHunt ? 'BOW OR STAFF NEEDED' : 'MELEE + RANGED'} — swap with {isTouch ? 'SWAP' : 'TAB'}</span>}{triSel && <span style={{fontSize:6,color:'#ff9a5a',letterSpacing:1,marginLeft:10}}>🐉 BLADE + BOW + STAFF{isTouch ? '' : ' — TAB or 1 2 3 to switch'}</span>}
            </div>
          ) : (
          <div style={{marginBottom:22}}>
            <div style={{fontSize:7,color:'#8a7a55',letterSpacing:4,marginBottom:10}}>◆ GARRET&apos;S WORLD ◆</div>
            <div style={{fontSize:'clamp(15px,3vw,22px)',color:'#C89B3C',letterSpacing:3,textShadow:'0 0 26px #C89B3C66'}}>PREPARE YOUR HUNT</div>
            {storyMode
              ? <div style={{fontSize:8,color:'#E2B44C',marginTop:9,letterSpacing:2}}>{chLabel(selBoss)} — {(selBoss === 8 ? PROLOGUE : STORY[selBoss]).title}</div>
              : <div style={{fontSize:7,color:'#605848',marginTop:9}}>Choose your quarry, arm yourself, and descend</div>}
            {dual && <div style={{fontSize:8,color:dualCol,marginTop:8,letterSpacing:1,textShadow:`0 0 12px ${dualCol}66`}}>{dualIcon} {wardenHunt ? 'SWAP REQUIRED — ' : golemHunt ? 'BOW OR STAFF NEEDED — ' : ''}This hunt requires TWO weapons — a <span style={{color:'#E74C3C'}}>MELEE</span> and a <span style={{color:'#5fe0ff'}}>RANGED</span> — swap with {isTouch ? 'the SWAP button' : 'TAB'} mid-fight</div>}
          </div>
          )}

          {triSel && !shortScreen && <div style={{fontSize:8,color:'#ff9a5a',margin:'-10px 0 18px',letterSpacing:1,lineHeight:2,textShadow:'0 0 12px #ff6a2a66'}}>🐉 This hunt needs THREE weapons — a <span style={{color:'#ff7a52'}}>BLADE</span>, a <span style={{color:'#5fe0ff'}}>BOW</span> and a <span style={{color:'#c58bff'}}>STAFF</span>.<br/><span style={{fontSize:6,color:'#a08a68'}}>{isTouch ? 'SWAP' : 'TAB'} jumps to the one it needs{isTouch ? '' : ' (or press 1 2 3)'}. It dies for good — fall, and it all begins again.</span></div>}
          {minionUnlocked && !storyMode && selBoss !== 8 && (
            <div style={{display:'flex',gap:8,justifyContent:'center',alignItems:'center',margin:shortScreen?'0 0 8px':'0 0 16px'}}>
              <span style={{fontSize:6,color:'#605848',letterSpacing:2}}>PLAY AS</span>
              {(['hunter','hollow'] as const).map(c => (
                <button key={c} onClick={()=>{Sfx.uiClick(); setPlayAs(c)}} style={{background:playAs===c?'#2a2416':'#101018',border:`1px solid ${playAs===c?'#E2B44C':'#2a2820'}`,color:playAs===c?'#E2B44C':'#7a6f58',padding:'7px 12px',borderRadius:16,fontSize:7,cursor:'pointer',fontFamily:'inherit',letterSpacing:1}}>{c==='hunter'?'⚔ HUNTER':'🏮 HOLLOWLING'}</button>
              ))}
            </div>
          )}

          <div style={{display:'flex',gap:14,alignItems:'stretch',justifyContent:'center',flexWrap:'wrap'}}>

          {cardShell(storyMode ? chLabel(selBoss) : 'TARGET', selB.color, prevBoss, nextBoss, selBoss, storyMode ? 1 : NB, storyMode ? 0 : pi,
            <div style={{padding:shortScreen?'8px 8px 2px':'16px 16px 4px',textAlign:'center',background:`radial-gradient(ellipse at 50% 0%, ${selB.color}1c 0%, transparent 62%)`}}>
              {pedestalNode(bossSvg(selBoss, selB.color, shortScreen?40:64), selB.color)}
              <div style={{fontSize:selB.name.length>10?9:11,lineHeight:1.5,textAlign:'center',color:selB.color,marginBottom:8,letterSpacing:selB.name.length>10?0:1,whiteSpace:selB.name.length>14?'normal':'nowrap'}}>{selB.name.toUpperCase()}</div>
              <div style={{marginBottom:11}}>{chip(selB.element.toUpperCase(), selB.color)} <span style={{fontSize:6,color:'#605848',marginLeft:5}}>{arenaNames[selBoss]}</span></div>
              {kingLockedSel && <div style={{marginTop:-4,marginBottom:10}}>{chip('🔒 SEALED — FINISH STORY I–VI', '#e0b860')}</div>}
              {dragonLockedSel && <div style={{marginTop:-4,marginBottom:10}}>{chip('🔒 DEFEAT THE HOLLOW KING', '#ff9a5a')}</div>}
              {selBoss === 8 && !dragonLockedSel && <div style={{marginTop:-4,marginBottom:10}}>{chip('⚔ ➶ ✷ THREE WEAPONS', '#ff9a5a')}</div>}
              {golemHunt && <div style={{marginTop:-4,marginBottom:10}}>{chip('⚠ BOW OR STAFF NEEDED', '#ffb347')}</div>}
              {wardenHunt && <div style={{marginTop:-4,marginBottom:10}}>{chip('⇄ SWAP REQUIRED', '#b9a6ff')}</div>}
              {!shortScreen && <div style={{fontSize:7,color:'#7a6f58',lineHeight:1.9,marginBottom:13,minHeight:42}}>{selB.lore.slice(0,76)}&hellip;</div>}
              <div style={{display:'flex',gap:10,justifyContent:'center'}}>
                {statBlock('HP', selB.hp.toLocaleString(), '#E74C3C')}
                {statBlock('LOOT', selB.rewards.length ? `${selB.rewards.filter(r=>unlockedGear.includes(r)).length}/${selB.rewards.length}` : '?', '#C89B3C')}
              </div>
            </div>
          )}

          {asHollowSel
            ? cardShell('CHARACTER', '#ffcf6b', () => setPlayAs('hunter'), () => setPlayAs('hunter'), 'hollow', 2, 1,
              <div style={{padding:shortScreen?'8px 8px 2px':'14px 14px 4px',textAlign:'center',background:'radial-gradient(ellipse at 50% 0%, #ffcf6b1c 0%, transparent 62%)'}}>
                {pedestalNode(<KinGlyph size={shortScreen?46:80} />, '#ffcf6b')}
                <div style={{fontSize:9,color:'#ffcf6b',marginBottom:7,letterSpacing:1}}>THE HOLLOWLING</div>
                <div style={{marginBottom:9}}>{chip('NO GEAR','#ffcf6b')} {chip('UNLOCKED','#C89B3C')}</div>
                <div style={{display:'inline-block',textAlign:'left'}}>
                  {HOLLOW_WPN.abilities.map((ab,i)=>(
                    <div key={i} style={{display:'flex',alignItems:'center',gap:7,fontSize:6,color:'#9a8f70',marginBottom:4}}>
                      <span style={{display:'inline-flex',width:14,height:14,alignItems:'center',justifyContent:'center',borderRadius:3,background:'#ffcf6b22',border:'1px solid #ffcf6b66',color:'#ffcf6b',flexShrink:0}}>{['Q','W','E','R'][i]}</span>
                      {ab.name}
                    </div>
                  ))}
                </div>
                {!shortScreen && <div style={{fontSize:6,color:'#7a6f58',lineHeight:1.9,marginTop:6}}>Claws up close, lantern sparks at range.<br/>Small enough to slip through any gap.</div>}
              </div>)
            : triSel
            ? <>
                {cardShell('⚔ BLADE', selML.color, prevMelee, nextMelee, selML.id, availMelee.length, selMIdx, weaponCardBody(selML, selMBase, selML.color))}
                {cardShell('➶ BOW', selBL.color, prevBow, nextBow, selBL.id, availBows.length, selBIdx, weaponCardBody(selBL, WEAPON_DEFS.find(w => w.id === 'bow')!, selBL.color))}
                {cardShell('✷ STAFF', selSL.color, prevStaff, nextStaff, selSL.id, availStaves.length, selSIdx, weaponCardBody(selSL, WEAPON_DEFS.find(w => w.id === 'staff')!, selSL.color))}
              </>
            : dual
            ? <>
                {cardShell('⚔ MELEE', selML.color, prevMelee, nextMelee, selML.id, availMelee.length, selMIdx, weaponCardBody(selML, selMBase, selML.color))}
                {cardShell('✷ RANGED', selRL.color, prevRanged, nextRanged, selRL.id, availRanged.length, selRIdx, weaponCardBody(selRL, selRBase, selRL.color))}
              </>
            : cardShell('WEAPON', selLW.color, prevWeapon, nextWeapon, selLW.id, availWeapons.length, selWIdx, weaponCardBody(selLW, selWBase, selLW.color))
          }

          {!asHollowSel && cardShell('ARMOUR', curArmour ? armColor : '#2a2c34', prevArmour, nextArmour, curArmour??'none', armourOptions.length, armourIdx,
            ag ? (
              <div style={{padding:'16px 16px 4px',textAlign:'center',background:`radial-gradient(ellipse at 50% 0%, ${armColor}1c 0%, transparent 62%)`}}>
                {pedestalNode(armourSvg(curArmour, shortScreen?38:58), armColor)}
                <div style={{fontSize:9,color:'#E8E6E0',marginBottom:8}}>{ag.name}</div>
                <div style={{marginBottom:11}}>{chip('ARMOUR', armColor)}</div>
                <div style={{fontSize:shortScreen?6:7,color:'#7a6f58',lineHeight:1.9,minHeight:shortScreen?0:66}}>{ag.desc}</div>
              </div>
            ) : (
              <div style={{padding:'18px 16px 4px',textAlign:'center'}}>
                {pedestalNode(armourSvg(null, shortScreen?36:54), '#5a6470', true)}
                <div style={{fontSize:8,color:'#5a5040',marginBottom:8}}>NO ARMOUR</div>
                <div style={{marginBottom:11}}>{chip('UNARMED','#605848')}</div>
                <div style={{fontSize:6,color:'#3a3020',lineHeight:1.9,minHeight:shortScreen?0:66}}>{armourOptions.length<=1 ? 'Defeat a boss to unlock protective gear.' : 'Navigate ‹ › to equip unlocked armour.'}</div>
              </div>
            )
          )}

          </div>

          {/* assembled loadout vs quarry */}
          {!shortScreen && <div style={{display:'flex',alignItems:'center',justifyContent:'center',gap:10,margin:'20px 0 2px',flexWrap:'wrap'}}>
            <span style={{fontSize:7,color:'#605848',letterSpacing:2}}>LOADOUT</span>
            {triSel ? <>
              {weaponSvg(selML.id, selML.color, 26)}
              <span style={{fontSize:9,color:'#3a3628'}}>+</span>
              {weaponSvg(selBL.id, selBL.color, 26)}
              <span style={{fontSize:9,color:'#3a3628'}}>+</span>
              {weaponSvg(selSL.id, selSL.color, 26)}
            </> : dual ? <>
              {weaponSvg(selML.id, selML.color, 26)}
              <span style={{fontSize:9,color:'#3a3628'}}>+</span>
              {weaponSvg(selRL.id, selRL.color, 26)}
            </> : asHollowSel ? <KinGlyph size={30} /> : weaponSvg(selLW.id, selLW.color, 26)}
            <span style={{fontSize:9,color:'#3a3628'}}>+</span>
            <span style={{display:'inline-flex',opacity:curArmour?1:0.32}}>{armourSvg(curArmour, 24)}</span>
            <span style={{fontSize:8,color:'#605848',margin:'0 4px',letterSpacing:1}}>VS</span>
            {bossSvg(selBoss, selB.color, 26)}
          </div>}
          {dual && !shortScreen && <div style={{fontSize:6,color:dualCol,textAlign:'center',marginBottom:2,letterSpacing:1}}>In battle: <span style={{color:'#C8B98A'}}>{isTouch ? 'SWAP' : 'TAB'}</span> swaps melee ⇄ ranged — {wardenHunt ? 'his echo falls only to bows and spells — down it to break the ward, then blades bite hardest' : golemHunt ? 'blades crack his stone hide; a bow or a staff both hit his exposed core (the Starter Bow works)' : 'the Frost Wyrm demands it!'}</div>}

          {/* fastest-kill board for the selected boss */}
          {!(shortScreen && !online) && <div style={{maxWidth:380,margin:shortScreen?'10px auto 4px':'16px auto 18px',background:'rgba(9,9,16,0.6)',border:'1px solid #1e1c18',borderRadius:10,padding:'12px 14px'}}>
            <div style={{fontSize:7,color:'#8a7a55',letterSpacing:selB.name.length>14?1:2,marginBottom:9,whiteSpace:'nowrap',overflow:'hidden',textOverflow:'ellipsis'}}>⚡ {online ? 'FASTEST KILLS' : 'YOUR BEST'} &mdash; {selB.name.toUpperCase()}</div>
            {online ? <BossLeaderboard boss={selBoss} apiBase={apiBase} authToken={authToken} /> : <LocalBest boss={selBoss} best={shownBest} bare />}
            {online && !signedIn && <div style={{fontSize:6,color:'#7a6f58',lineHeight:1.8,marginTop:8}}>Playing as guest — your times stay on this device.<br/>Sign in to post them on the board.</div>}
          </div>}
          {shortScreen && <div style={{height:86}} aria-hidden="true" />}{/* room to scroll the board clear of the pinned bar */}

          <div style={shortScreen
            ? {position:'fixed',left:0,right:0,bottom:0,zIndex:5,display:'flex',gap:12,justifyContent:'center',alignItems:'center',padding:'10px max(12px, env(safe-area-inset-right)) max(10px, env(safe-area-inset-bottom)) max(12px, env(safe-area-inset-left))',background:'linear-gradient(180deg,rgba(7,7,16,0),rgba(7,7,16,0.94) 30%)'}
            : {display:'flex',gap:12,justifyContent:'center'}}>
            {shortScreen && (
              <div style={{fontSize:6,color:'#8a7a55',letterSpacing:1,lineHeight:1.8,textAlign:'right',minWidth:96}}>
                🏆 {signedIn ? 'YOUR BEST' : 'DEVICE BEST'}<br/><span style={{fontSize:9,color:shownBest[String(selBoss)]?'#E8E6E0':'#605848'}}>{shownBest[String(selBoss)] ? fmtKillTime(shownBest[String(selBoss)]) : '—'}</span>
              </div>
            )}
            <button onClick={()=>setScreen(storyMode ? 'story_card' : 'menu')} className="bh-back" style={{background:'#14141e',border:'1px solid #2a2820',color:'#A09880',padding:'12px 26px',borderRadius:8,fontSize:9,cursor:'pointer',fontFamily:'inherit',transition:'all 0.14s ease'}}>‹ BACK</button>
            <button onClick={beginHunt} disabled={lockedSel} className="bh-start" style={{opacity:lockedSel?0.45:1,background:'linear-gradient(135deg,#E2B44C,#8B6914)',border:'1px solid #C89B3C',color:'#0d0d14',padding:'12px 40px',borderRadius:8,fontSize:10,cursor:'pointer',fontFamily:'inherit',letterSpacing:2}}>
              {lockedSel ? '🔒 SEALED' : <>▶&nbsp;{storyMode ? (selBoss === 8 ? 'REMEMBER' : 'BEGIN CHAPTER') : 'START HUNT'}</>}
            </button>
          </div>

        </div>
      </div>
    )
  }


  // ─── PLAYING ───
  const swapShown = (isTriBoss(selBoss) || (isDualBoss(selBoss) && !(playAs === 'hollow' && !storyMode))) && liveBid !== 7
  if (screen === 'playing') return (
    <div ref={playWrapRef} style={{position:'fixed',inset:0,zIndex:9999,background:'#000',fontFamily:'"Press Start 2P",monospace',touchAction:'none'}}>
      <style>{`
        .bh-canvas{display:block;cursor:crosshair;touch-action:none;-webkit-user-select:none;user-select:none;-webkit-touch-callout:none;width:auto;height:auto;max-width:100%;max-height:100%;min-width:0;min-height:0;object-fit:contain;}
      `}</style>
      <div style={{position:'absolute',inset:0,display:'flex',alignItems:'center',justifyContent:'center',lineHeight:0}}>
        <canvas ref={canvasRef} width={CW} role="img" aria-label="Boss Hunter battle arena" height={CH} className="bh-canvas" />
      </div>
      <div style={{position:'absolute',top:'max(8px, env(safe-area-inset-top))',right:'max(8px, env(safe-area-inset-right))',display:'flex',gap:6,zIndex:5}}>
        {godToggle}
        <button onClick={() => setPaused(true)} aria-label="Pause" title="Pause (Esc)" style={{background:'rgba(4,4,14,0.85)',border:'1px solid #3a3424',color:'#C89B3C',width:44,height:44,borderRadius:8,fontSize:14,cursor:'pointer',fontFamily:'inherit',display:'flex',alignItems:'center',justifyContent:'center',touchAction:'manipulation'}}>❚❚</button>
      </div>

      {cutOn && (
        <button onClick={() => { const gc = gsRef.current; if (gc?.cut && gc.cut.t > 0.6) gc.cut.skip = true }} aria-label="Skip cutscene" style={{position:'absolute',left:'max(10px, env(safe-area-inset-left))',top:'max(10px, env(safe-area-inset-top))',zIndex:6,background:'rgba(4,4,14,0.7)',border:'1px solid #3a3424',color:'#A09880',padding:'10px 14px',borderRadius:8,fontSize:8,cursor:'pointer',fontFamily:'inherit',touchAction:'manipulation'}}>SKIP ▸▸</button>
      )}

      {/* ── first-hunt tips ── */}
      {tip && !paused && (
        <div key={tip} style={{position:'absolute',left:'50%',...(isTouch ? {bottom:'max(14px, env(safe-area-inset-bottom))'} : {top:'15%'}),transform:'translateX(-50%)',zIndex:4,pointerEvents:'none',background:'rgba(6,5,14,0.82)',border:'1px solid #C89B3C77',borderRadius:8,padding:'8px 14px',maxWidth:isTouch ? '38%' : 'min(60%, 440px)',textAlign:'center',fontSize:7,color:'#E8E6E0',lineHeight:1.9,boxShadow:'0 0 24px #C89B3C33',animation:'bh-tip .35s ease both'}}>
          <style>{`@keyframes bh-tip{from{opacity:0;transform:translate(-50%,8px)}to{opacity:1;transform:translate(-50%,0)}}`}</style>
          <div style={{fontSize:5,color:'#C89B3C',letterSpacing:3,marginBottom:4}}>TIP</div>
          {tip === 'move' ? (isTouch ? (ctlMode === 'tap' ? 'Tap where you want to go.' : 'Drag the stick to move.') : 'Click where you want to go.')
            : tip === 'attack' ? 'Your weapon strikes on its own whenever the boss is in reach.'
            : tip === 'dodge' ? <>Red markings = an attack is coming.<br/>DODGE out of them! ({isTouch ? 'the DODGE button' : 'SPACE'})</>
            : tip === 'abil' ? (isTouch ? 'The ability buttons are your big hits. Use them whenever they are ready.' : 'Q W E R are your big hits. Use them whenever they are ready.')
            : 'Hurt? Back off, dodge the red, and let your abilities recharge.'}
        </div>
      )}

      {/* ── pause menu ── */}
      {paused && (
        <div role="dialog" aria-label="Paused" style={{position:'absolute',inset:0,zIndex:20,background:'rgba(3,2,8,0.78)',display:'flex',alignItems:'center',justifyContent:'center',touchAction:'none'}}>
          <div style={{display:'flex',flexDirection:'column',gap:10,alignItems:'center',padding:'20px 24px',background:'linear-gradient(180deg,#121220,#08080f)',border:'1px solid #C89B3C66',borderRadius:14,boxShadow:'0 0 40px rgba(200,155,60,0.18)'}}>
            <div style={{fontSize:16,color:'#C89B3C',letterSpacing:4,textShadow:'0 0 18px #C89B3C66',marginBottom:6}}>PAUSED</div>
            <button onClick={() => setPaused(false)} style={{...{background:'rgba(4,4,14,0.85)',border:'1px solid #2a2820',color:'#C8B98A',padding:'12px 14px',borderRadius:8,fontSize:9,cursor:'pointer',fontFamily:'inherit',minWidth:220,touchAction:'manipulation'},background:'linear-gradient(135deg,#E2B44C,#8B6914)',color:'#0d0d14',border:'1px solid #C89B3C'}}>▶ RESUME</button>
            <button onClick={() => { const nm = !muted; setMuted(nm); Sfx.setMuted(nm); try { localStorage.setItem('bh-sound', nm ? 'off' : 'on') } catch {} }} style={{background:'rgba(4,4,14,0.85)',border:'1px solid #2a2820',color:'#C8B98A',padding:'12px 14px',borderRadius:8,fontSize:9,cursor:'pointer',fontFamily:'inherit',minWidth:220,touchAction:'manipulation'}}>{muted ? '🔇 SOUND: OFF' : '🔊 SOUND: ON'}</button>
            <button onClick={() => setShowSettings(v => !v)} style={{background:'rgba(4,4,14,0.85)',border:'1px solid #2a2820',color:'#C8B98A',padding:'12px 14px',borderRadius:8,fontSize:9,cursor:'pointer',fontFamily:'inherit',minWidth:220,touchAction:'manipulation'}}>{showSettings ? '⚙ SETTINGS ▴' : '⚙ SETTINGS ▾'}</button>
            {showSettings && settingsBody}
            {isTouch && (
              <button onClick={cycleCtlMode} aria-label="Change touch controls" style={{background:'rgba(4,4,14,0.85)',border:'1px solid #2a2820',color:'#C8B98A',padding:'12px 14px',borderRadius:8,fontSize:9,cursor:'pointer',fontFamily:'inherit',minWidth:220,touchAction:'manipulation'}}>
                {ctlMode === 'stick' ? '🕹 CONTROLS: STICK' : ctlMode === 'tap' ? '👆 CONTROLS: TAP' : '🕹+👆 CONTROLS: BOTH'}
              </button>
            )}
            {!inApp && <button onClick={toggleFullscreen} style={{background:'rgba(4,4,14,0.85)',border:'1px solid #2a2820',color:'#C8B98A',padding:'12px 14px',borderRadius:8,fontSize:9,cursor:'pointer',fontFamily:'inherit',minWidth:220,touchAction:'manipulation'}}>{isFullscreen ? '⊠ EXIT FULLSCREEN' : '⛶ FULLSCREEN'}</button>}
            <button onClick={() => { setPaused(false); cancelAnimationFrame(rafRef.current); if (document.fullscreenElement) document.exitFullscreen().catch(() => {}); setScreen(liveBidRef.current === 7 ? 'story' : 'hunt_select') }} style={{...{background:'rgba(4,4,14,0.85)',border:'1px solid #2a2820',color:'#C8B98A',padding:'12px 14px',borderRadius:8,fontSize:9,cursor:'pointer',fontFamily:'inherit',minWidth:220,touchAction:'manipulation'},color:'#E07a6a',borderColor:'#4a2420'}}>✕ QUIT HUNT</button>
            {!isTouch && <div style={{fontSize:6,color:'#605848',marginTop:4}}>ESC / P to resume</div>}
          </div>
        </div>
      )}

      {/* ── Touch controls: tap the arena to move; these fire the actions ── */}
      {isTouch && !cutOn && (
        <>
          {ctlMode !== 'tap' && (
            <div style={{position:'absolute',left:'max(14px, env(safe-area-inset-left))',bottom:'max(14px, env(safe-area-inset-bottom))',zIndex:3}}>
              <TouchStick size={120} onVec={(x, y, m) => { stickRef.current = { x, y, m }; if (m > 0) { lastInputRef.current = 'touch'; lastTouchTsRef.current = performance.now() } }} />
            </div>
          )}
          {targetIdx !== null && (
            <div style={{position:'absolute',top:'max(40px, env(safe-area-inset-top))',left:'50%',transform:'translateX(-50%)',zIndex:4,display:'flex',alignItems:'center',gap:8,padding:'6px 10px',borderRadius:999,background:'rgba(8,8,20,0.88)',border:'1px solid #E2B44C',color:'#E2B44C',fontSize:7,whiteSpace:'nowrap'}}>
              <span>TOUCH THE ARENA TO AIM · LIFT TO CAST</span>
              <button onClick={() => actionsRef.current?.cancelAim()} aria-label="Cancel aim" style={{background:'#2a1414',border:'1px solid #c0392b',color:'#ff8a80',borderRadius:6,padding:'6px 8px',fontSize:7,fontFamily:'inherit',cursor:'pointer',touchAction:'manipulation'}}>✕ CANCEL</button>
            </div>
          )}
          {portrait && (
            <div aria-live="polite" style={{position:'absolute',top:'max(48px, env(safe-area-inset-top))',left:'50%',transform:'translateX(-50%)',zIndex:3,padding:'6px 12px',borderRadius:999,pointerEvents:'none',whiteSpace:'nowrap',background:'rgba(8,8,20,0.85)',border:'1px solid rgba(200,155,60,0.55)',color:'#C89B3C',fontSize:7}}>
              ↻ ROTATE YOUR PHONE
            </div>
          )}
          <div style={{position:'absolute',right:'max(10px, env(safe-area-inset-right))',bottom:'max(10px, env(safe-area-inset-bottom))',zIndex:3,display:'flex',flexDirection:'column',alignItems:'flex-end',gap:4,touchAction:'none'}}>
            <div style={{fontSize:6,color:'#a09880',opacity:0.8,letterSpacing:1}}>TAP · AIM · RELEASE</div>
            <div style={{display:'flex',alignItems:'flex-end',gap:10}}>
            {/* Q W E R abilities — 2×2. Aimed ones open aim mode: touch/drag the arena, lift to cast */}
            <div style={{display:'grid',gridTemplateColumns:'repeat(2, 58px)',gridTemplateRows:'repeat(2, 58px)',gap:6}}>
              {(['Q','W','E','R'] as const).map((k, i) => (
                <TouchBtn key={k} label={k} w={58} h={58} cd={hud.ab[i] ?? 0} active={targetIdx === i}
                  icon={hud.icons[i] ? <AbilityGlyph icon={hud.icons[i]} color={(hud.ab[i] ?? 0) > 0.001 ? '#7a6a48' : hud.color} /> : undefined}
                  onPress={() => {
                    const act = actionsRef.current; if (!act) return
                    if (targetIdx === i) { act.castAim(); return }         // tap the same button again: cast at the reticle
                    if ((hud.ab[i] ?? 0) > 0.001) return                  // still cooling down: nothing to aim yet
                    if (hud.aimed[i]) act.beginAim(i)                      // aimed ability: enter aim mode
                    else { act.cancelAim(); act.ability(i) }               // self-cast ability: fire now
                  }} />
              ))}
            </div>
            <div style={{display:'flex',flexDirection:'column',gap:6,alignItems:'stretch'}}>
              {/* TAB — only the dual-weapon hunts swap melee ⇄ ranged */}
              {swapShown && (
                <TouchBtn label="⇄" sub="SWAP" w={78} h={58} accent="#5fe0ff" onPress={() => actionsRef.current?.swap()} />
              )}
              {/* SPACE — dodge roll */}
              <TouchBtn label="DODGE" w={78} h={swapShown ? 58 : 76} cd={hud.dodge} accent="#E2B44C" onPress={() => actionsRef.current?.dodge()} />
            </div>
            </div>
          </div>
        </>
      )}
    </div>
  )

  // ─── VICTORY ───
  if (screen === 'victory') {
    const boss = BOSS_DEFS[victoryBoss]
    const collectedCount = boss.rewards.filter(r => unlockedGear.includes(r)).length
    const allCollected = collectedCount === boss.rewards.length
    const remaining = boss.rewards.length - collectedCount
    const nextOpen = !storyMode && victoryBoss < HUNT_COUNT - 1 && (victoryBoss + 1 !== 6 || kingOpen)
    return (
      <div style={{background:'#080814',minHeight:'100vh',display:'flex',alignItems:'center',justifyContent:'center',fontFamily:'"Press Start 2P",monospace',overflowY:'auto',padding:shortScreen?'16px 0 86px':'24px 0'}}>
        <div className="bh-screen-wrap" style={{textAlign:'center',maxWidth:560,padding:'0 24px'}}>
          <div style={{fontSize:9,color:storyMode?'#E2B44C':'#605848',marginBottom:12,letterSpacing:storyMode?2:0}}>{storyMode ? (victoryBoss === 8 ? 'THE LEGEND IS TOLD' : `CHAPTER ${ROMAN[victoryBoss] ?? ''} COMPLETE`) : 'HUNT COMPLETE'}</div>
          <div style={{fontSize:22,color:'#C89B3C',textShadow:'0 0 24px #C89B3C88',marginBottom:8}}>VICTORY!</div>
          <div style={{fontSize:10,color:boss.color,marginBottom:10}}>{boss.name} Defeated</div>
          {victoryBoss === 8 && <div style={{fontSize:8,color:'#e8d2a0',marginBottom:14,lineHeight:2,textShadow:'0 0 14px #ff8a4a55'}}>And that is how you became a legend.</div>}
          <div style={{fontSize:11,color:'#a8e0b0',marginBottom:victoryRank!=null?4:20}}>⏱ Kill Time: {fmtKillTime(victoryTimeMs)}</div>
          {victoryRank != null && (
            <div style={{fontSize:9,color:'#C89B3C',marginBottom:10,textShadow:'0 0 14px #C89B3C66'}}>
              {victoryRank <= 10 ? `🏆 You ranked #${victoryRank}!` : `Your rank: #${victoryRank}`}
            </div>
          )}
          <div style={{display:'flex',gap:20,justifyContent:'center',marginBottom:18,fontSize:8,color:'#605848'}}>
            <span>HITS LANDED <span style={{color:'#E8E6E0'}}>{victoryStats.hits}</span></span>
            <span>BEST COMBO <span style={{color:'#FF9A3C'}}>{victoryStats.combo}</span></span>
          </div>
          <div style={{background:'#0d0d1a',border:'1px solid #2a2820',borderRadius:10,padding:20,marginBottom:16,textAlign:'left'}}>
            {lastUnlockedGear ? (() => {
              const gid = lastUnlockedGear
              return <>
                <div style={{fontSize:8,color:'#C89B3C',marginBottom:4}}>GEAR UNLOCKED ({collectedCount} / {boss.rewards.length}):</div>
                <div style={{fontSize:7,color:'#605848',marginBottom:12}}>Equip in the loadout panel before your next hunt</div>
                {(victoryBoss === 8 ? boss.rewards.filter(r => unlockedGear.includes(r)) : [gid]).map(id2 => { const cat2 = GEAR_CATEGORY[id2]; return (
                <div key={id2} style={{display:'flex',alignItems:'flex-start',gap:10,marginBottom:8}}>
                  <span style={{fontSize:16}}>{GEAR_DEFS[id2].icon}</span>
                  <div>
                    <div style={{fontSize:8,color:'#E8E6E0',marginBottom:2}}>{GEAR_DEFS[id2].name} <span style={{fontSize:7,color:cat2==='attack'?'#E74C3C':'#3498DB'}}>[{cat2==='attack'?'WEAPON':'ARMOUR'}]</span></div>
                    <div style={{fontSize:7,color:'#A09880'}}>{GEAR_DEFS[id2].desc}</div>
                  </div>
                </div>) })}
              </>
            })() : (
              <>
                <div style={{fontSize:8,color:'#27AE60',marginBottom:4}}>{boss.rewards.length ? `ALL GEAR COLLECTED (${boss.rewards.length} / ${boss.rewards.length}):` : 'NO LOOT HERE'}</div>
                <div style={{fontSize:7,color:'#605848',marginBottom:12}}>{boss.rewards.length ? 'You have everything this boss drops' : 'Nothing behind this gate but the ones he kept safe.'}</div>
                {boss.rewards.map(gid => (
                  <div key={gid} style={{fontSize:7,color:'#27AE60',marginBottom:4}}>✓ {GEAR_DEFS[gid].icon} {GEAR_DEFS[gid].name}</div>
                ))}
              </>
            )}
          </div>
          {!allCollected && (
            <div style={{fontSize:7,color:'#A09880',marginBottom:16}}>
              {remaining} more {remaining === 1 ? 'reward' : 'rewards'} hidden — defeat {boss.name} again to claim {remaining === 1 ? 'it' : 'them'}
            </div>
          )}
          {nextOpen && allCollected && (
            <div style={{fontSize:8,color:'#27AE60',marginBottom:20}}>
              Next quarry: {BOSS_DEFS[victoryBoss+1].name}!
            </div>
          )}
          <div style={{marginBottom:16}}>
            {online && <div style={{marginBottom:10}}><LocalBest boss={victoryBoss} best={shownBest} highlight={newBest} /></div>}
            {online
              ? <BossLeaderboard boss={victoryBoss} highlightRank={victoryRank} refreshKey={victoryRank ?? 0} apiBase={apiBase} authToken={authToken} />
              : <LocalBest boss={victoryBoss} best={shownBest} highlight={newBest} />}
            {online && !signedIn && <div style={{fontSize:6,color:'#7a6f58',lineHeight:1.8,marginTop:8}}>Playing as guest — your times stay on this device.<br/>Sign in to post them on the board.</div>}
          </div>
          {/* phones: the actions stay pinned on screen instead of below the fold */}
          <div style={shortScreen
            ? {position:'fixed',left:0,right:0,bottom:0,zIndex:5,display:'flex',gap:10,justifyContent:'center',padding:'12px max(12px, env(safe-area-inset-right)) max(12px, env(safe-area-inset-bottom)) max(12px, env(safe-area-inset-left))',background:'linear-gradient(180deg,rgba(8,8,20,0),rgba(8,8,20,0.96) 30%)'}
            : {display:'flex',gap:10,justifyContent:'center',flexWrap:'wrap'}}>
            <button onClick={beginHunt} style={{background:'#1a1a28',border:'1px solid #2a2820',color:'#A09880',padding:'13px 22px',borderRadius:6,fontSize:9,cursor:'pointer',fontFamily:'inherit'}}>REMATCH</button>
            {storyMode && victoryBoss === 8 && (
              <button onClick={() => { Sfx.uiClick(); setCreditsDone(false); setScreen('credits') }} style={{background:'linear-gradient(135deg,#ffb347,#a8541a)',border:'none',color:'#0d0d14',padding:'13px 22px',borderRadius:6,fontSize:9,cursor:'pointer',fontFamily:'inherit'}}>✦ ROLL CREDITS</button>
            )}
            {storyMode && victoryBoss < 6 && (
              <button onClick={() => { Sfx.uiClick(); setStoryCh(victoryBoss + 1); setScreen('story_card') }} style={{background:'linear-gradient(135deg,#E2B44C,#8B6914)',border:'none',color:'#0d0d14',padding:'13px 22px',borderRadius:6,fontSize:9,cursor:'pointer',fontFamily:'inherit'}}>
                NEXT CHAPTER ▶
              </button>
            )}
            {nextOpen && (
              <button onClick={() => { setSelBoss((victoryBoss + 1) as BossId); setScreen('hunt_select') }} style={{background:'linear-gradient(135deg,#27AE60,#1a6e3c)',border:'none',color:'#fff',padding:'13px 22px',borderRadius:6,fontSize:9,cursor:'pointer',fontFamily:'inherit'}}>
                NEXT HUNT
              </button>
            )}
            <button onClick={() => setScreen('menu')} style={{background:'linear-gradient(135deg,#C89B3C,#8B6914)',border:'none',color:'#0d0d14',padding:'13px 22px',borderRadius:6,fontSize:9,cursor:'pointer',fontFamily:'inherit'}}>MAIN MENU</button>
          </div>
        </div>
      </div>
    )
  }

  // ─── DEFEAT ───
  return (
    <div style={{position:'relative',background:'#050203',minHeight:'100vh',display:'flex',alignItems:'center',justifyContent:'center',fontFamily:'"Press Start 2P",monospace',overflow:'hidden'}}>
      <canvas ref={defeatCanvasRef} style={{position:'absolute',inset:0,width:'100%',height:'100%',zIndex:0,display:'block'}}/>
      <style>{`
        @keyframes bh-die-rise{0%{opacity:0;transform:translateY(18px)}100%{opacity:1;transform:none}}
        @keyframes bh-died-slam{0%{opacity:0;transform:scale(1.5);filter:blur(6px)}60%{opacity:1}100%{opacity:1;transform:scale(1);filter:blur(0)}}
        @keyframes bh-died-glow{0%,100%{text-shadow:0 0 20px #c01515aa,0 0 46px #6e0a0a66}50%{text-shadow:0 0 34px #ff2a2a,0 0 72px #c01515aa}}
        @keyframes bh-line-grow{0%{transform:scaleX(0)}100%{transform:scaleX(1)}}
        .bh-d{opacity:0;animation:bh-die-rise 0.7s cubic-bezier(.2,.8,.2,1) both}
      `}</style>
      <div style={{position:'relative',zIndex:1,textAlign:'center',maxWidth:520,padding:'0 24px'}}>
        <div style={{fontSize:42,color:'#b51616',letterSpacing:6,marginBottom:4,animation:'bh-died-slam 0.9s cubic-bezier(.2,.8,.2,1) both, bh-died-glow 2.8s ease-in-out 0.9s infinite'}}>YOU DIED</div>
        <div style={{height:2,width:220,margin:'0 auto 18px',background:'linear-gradient(90deg,transparent,#8a1515,transparent)',transformOrigin:'center',animation:'bh-line-grow 0.7s ease-out 0.5s both'}}/>
        <div className="bh-d" style={{animationDelay:'0.75s',fontSize:9,color:'#9a7070',marginBottom:16,lineHeight:'1.8'}}>
          Slain by the <span style={{color:BOSS_DEFS[selBoss].color}}>{BOSS_DEFS[selBoss].name.replace(/^The /, '')}</span>
        </div>
        <div className="bh-d" style={{animationDelay:'0.95s',fontSize:8,color:'#9a8a86',marginBottom:24,lineHeight:'1.9'}}>
          It survived with <span style={{color:'#E74C3C'}}>{defeatInfo.hpPct}%</span> HP
          {defeatInfo.hpPct <= 20 ? <span style={{color:'#C89B3C'}}> — so close!</span> : ''}
          {typeof defeatInfo.timeS === 'number' ? <><br/><span style={{color:'#6a5a56'}}>You lasted {defeatInfo.timeS}s</span></> : ''}
        </div>
        <div className="bh-d" style={{animationDelay:'1.15s',fontSize:8,color:'#8a7a76',marginBottom:30,lineHeight:'2.1'}}>
          Read the telegraphs &mdash; every attack can be dodged.<br/>
          Keep your distance with ranged weapons; close in with melee.
        </div>
        <div className="bh-d" style={{animationDelay:'1.35s',display:'flex',gap:10,justifyContent:'center'}}>
          <button onClick={beginHunt} style={{background:'linear-gradient(135deg,#E74C3C,#922B21)',border:'none',color:'#fff',padding:'13px 30px',borderRadius:6,fontSize:9,cursor:'pointer',fontFamily:'inherit',letterSpacing:1,boxShadow:'0 0 22px #e74c3c55'}}>↻ TRY AGAIN</button>
          <button onClick={() => setScreen('menu')} style={{background:'rgba(22,10,10,0.7)',border:'1px solid #3a1a1a',color:'#A09880',padding:'13px 24px',borderRadius:6,fontSize:9,cursor:'pointer',fontFamily:'inherit'}}>MENU</button>
        </div>
      </div>
    </div>
  )
}

