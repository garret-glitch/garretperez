'use client'
import { useEffect, useMemo, useRef, useState } from 'react'
import { AISLE_ORDER, STORES, buildList, fmtQty, itemKey, parseIngredient } from '@/lib/shopping-list'

type Recipe = { id: string; title: string; ingredients: string; instructions: string; category: string }
type Tab = 'recipes' | 'pantry' | 'list'

const gold = '#d6ae68'
const goldSoft = 'rgba(214,174,104,0.16)'
const line = 'rgba(214,174,104,0.24)'
const muted = '#d3bf9a'
const dim = '#b39d78'
const PAGE_SIZE = 36

const STAPLE_GROUPS: Array<{ title: string; items: Array<[string, string]> }> = [
  { title: 'Oils & fats', items: [['olive oil', '🫒'], ['vegetable oil', '🛢️'], ['butter', '🧈']] },
  { title: 'Fridge & fresh', items: [['eggs', '🥚'], ['milk', '🥛'], ['garlic', '🧄'], ['onion', '🧅']] },
  { title: 'Baking', items: [['flour', '🌾'], ['sugar', '🍬'], ['brown sugar', '🟤'], ['baking powder', '🥄'], ['baking soda', '🥄'], ['vanilla extract', '🍦'], ['cornstarch', '🌽']] },
  { title: 'Spices & seasoning', items: [['salt', '🧂'], ['black pepper', '⚫'], ['garlic powder', '🧄'], ['onion powder', '🧅'], ['paprika', '🌶️'], ['cumin', '🟠'], ['chili powder', '🌶️'], ['oregano', '🌿']] },
  { title: 'Pantry basics', items: [['rice', '🍚'], ['soy sauce', '🥢'], ['chicken broth', '🍲'], ['vinegar', '🍶']] },
]
const STAPLES = STAPLE_GROUPS.flatMap(g => g.items.map(([n]) => n))

// A staple is stored as its bare name ("eggs" = I have plenty) or "N name" ("3 eggs" = exactly 3).
function stapleOf(x: string): string | null {
  if (STAPLES.includes(x)) return x
  const m = /^(\d+) (.+)$/.exec(x)
  return m && STAPLES.includes(m[2]) ? m[2] : null
}
function stapleCount(pantry: string[], n: string): number {
  const e = pantry.find(x => stapleOf(x) === n)
  if (!e) return 0
  const m = /^(\d+) /.exec(e)
  return m ? Math.min(99, Number(m[1])) : 1
}
function withStaple(pantry: string[], n: string, count: number): string[] {
  const rest = pantry.filter(x => stapleOf(x) !== n)
  if (count <= 0) return rest
  return [...rest, count === 1 ? n : `${Math.min(99, count)} ${n}`]
}

function stepsOf(ins: string): string[] {
  return ins.split('\n').map(l => l.replace(/^\d+\.\s*/, '').trim()).filter(Boolean)
}

function lines(ing: string): string[] {
  try { const j = JSON.parse(ing); if (Array.isArray(j)) return j.map(String) } catch {}
  return ing.split('\n').filter(Boolean)
}

// Everything visual lives here so hover/focus states can be real CSS (no JS hover state).
const CSS = `
.ghq { display: grid; gap: 16px; font-family: Inter, sans-serif; color: #f3e8d2; }
.ghq * { box-sizing: border-box; }
.ghq button { font-family: inherit; }
.ghq-btn { background: rgba(214,174,104,0.08); border: 1px solid rgba(214,174,104,0.35); color: ${gold}; border-radius: 10px; padding: 10px 14px; font-size: 13px; font-weight: 600; cursor: pointer; transition: background .15s, transform .1s; min-height: 40px; }
.ghq-btn:hover:not(:disabled) { background: rgba(214,174,104,0.18); }
.ghq-btn:active:not(:disabled) { transform: scale(0.98); }
.ghq-btn:disabled { opacity: .45; cursor: default; }
.ghq-btn.primary { background: linear-gradient(180deg, #e2bb78, #c79d54); color: #2b1d08; border-color: #e2bb78; }
.ghq-btn.primary:hover:not(:disabled) { background: linear-gradient(180deg, #e8c586, #d2a95f); }
.ghq-btn.danger { color: #e58a70; border-color: rgba(224,122,95,0.5); background: rgba(224,122,95,0.06); }
.ghq-btn.ghost { background: transparent; border-color: transparent; color: ${muted}; font-weight: 500; }
.ghq-btn.ghost:hover:not(:disabled) { color: ${gold}; background: rgba(214,174,104,0.08); }
.ghq-btn.sm { padding: 6px 10px; font-size: 12px; min-height: 32px; border-radius: 8px; }
.ghq-pill { display: inline-flex; align-items: center; gap: 6px; background: rgba(214,174,104,0.08); border: 1px solid rgba(214,174,104,0.3); color: #ecdcb4; border-radius: 999px; padding: 6px 12px; font-size: 12.5px; cursor: pointer; transition: background .15s; }
.ghq-pill:hover { background: rgba(214,174,104,0.18); }
.ghq-pill.on { background: ${gold}; border-color: ${gold}; color: #2b1d08; font-weight: 700; }
.ghq-pill small { opacity: .7; font-size: 11px; }
.ghq-input { flex: 1; min-width: 0; background: #2a2118; border: 1px solid rgba(214,174,104,0.3); border-radius: 12px; color: #f3e8d2; padding: 12px 14px; font-size: 16px; outline: none; font-family: inherit; }
.ghq-input:focus { border-color: ${gold}; box-shadow: 0 0 0 3px rgba(214,174,104,0.18); }
.ghq-panel { background: linear-gradient(180deg, #3a2e22, #33281d); border: 1px solid ${line}; border-radius: 18px; padding: 20px; }
.ghq-h { font-size: 19px; font-weight: 800; margin: 0; letter-spacing: -0.01em; }
.ghq-sub { color: ${muted}; font-size: 13.5px; margin: 4px 0 0; line-height: 1.55; }
.ghq-eyebrow { font-family: 'Press Start 2P', monospace; font-size: 8px; color: #d0b074; letter-spacing: .04em; }

/* tabs */
.ghq-tabs { display: grid; grid-template-columns: repeat(3, minmax(0,1fr)); gap: 4px; padding: 4px; background: #2a2118; border: 1px solid ${line}; border-radius: 16px; position: sticky; top: 68px; z-index: 6; }
.ghq-tab { display: flex; flex-direction: column; align-items: center; gap: 2px; padding: 9px 4px; border-radius: 12px; border: none; background: transparent; color: ${muted}; cursor: pointer; font-size: 12.5px; font-weight: 600; position: relative; transition: background .15s, color .15s; }
.ghq-tab:hover { color: #f3e8d2; background: rgba(214,174,104,0.08); }
.ghq-tab[aria-selected="true"] { background: ${gold}; color: #2b1d08; }
.ghq-tab .ico { font-size: 18px; line-height: 1; }
.ghq-tab .badge { position: absolute; top: 4px; right: 8px; min-width: 18px; height: 18px; padding: 0 5px; border-radius: 9px; background: #e58a70; color: #fff; font-size: 10.5px; font-weight: 800; display: flex; align-items: center; justify-content: center; }
.ghq-tab[aria-selected="true"] .badge { background: #2b1d08; color: ${gold}; }

/* recipe cards */
.ghq-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(100%, 240px), 1fr)); gap: 12px; }
.ghq-rc { background: #3f3326; border: 1px solid ${line}; border-radius: 16px; display: flex; flex-direction: column; overflow: hidden; transition: border-color .15s, transform .15s, box-shadow .15s; }
.ghq-rc:hover { border-color: rgba(214,174,104,0.5); transform: translateY(-2px); box-shadow: 0 8px 22px rgba(0,0,0,0.35); }
.ghq-rc.on { border-color: ${gold}; background: linear-gradient(180deg, rgba(214,174,104,0.16), #3f3326 70%); }
.ghq-rc.flash { animation: ghq-flash 2.2s ease-out; }
@keyframes ghq-flash { 0%, 60% { box-shadow: 0 0 0 3px ${gold}; } 100% { box-shadow: 0 0 0 0 transparent; } }
.ghq-rc-main { text-align: left; background: none; border: none; color: inherit; cursor: pointer; padding: 14px 14px 10px; flex: 1; display: flex; flex-direction: column; gap: 8px; }
.ghq-rc-title { font-size: 15px; font-weight: 700; line-height: 1.3; }
.ghq-rc-meta { font-size: 12px; color: ${dim}; }
.ghq-tag { align-self: flex-start; font-size: 10.5px; font-weight: 700; letter-spacing: .04em; text-transform: uppercase; color: #e2bb78; background: rgba(214,174,104,0.12); border-radius: 6px; padding: 3px 7px; }
.ghq-rc-foot { display: flex; align-items: center; gap: 8px; padding: 0 12px 12px; }
.ghq-step { display: inline-flex; align-items: center; background: #2a2118; border: 1px solid rgba(214,174,104,0.35); border-radius: 10px; overflow: hidden; }
.ghq-step button { width: 36px; height: 36px; background: none; border: none; color: ${gold}; font-size: 18px; cursor: pointer; }
.ghq-step button:hover { background: rgba(214,174,104,0.15); }
.ghq-step span { min-width: 34px; text-align: center; font-weight: 800; font-size: 14px; }

/* plan bar */
.ghq-plan { position: sticky; bottom: 12px; z-index: 30; display: flex; align-items: center; gap: 12px; flex-wrap: wrap; background: #44362a; border: 1px solid ${gold}; border-radius: 16px; padding: 12px 14px; box-shadow: 0 10px 30px rgba(0,0,0,0.5); }

/* modal */
.ghq-veil { position: fixed; inset: 0; background: rgba(24,17,9,0.7); z-index: 100; display: flex; align-items: flex-end; justify-content: center; padding: 0; }
.ghq-modal { background: #3a2e22; border: 1px solid ${line}; border-radius: 22px 22px 0 0; width: 100%; max-width: 680px; max-height: 92vh; display: flex; flex-direction: column; box-shadow: 0 -10px 50px rgba(0,0,0,0.6); }
@media (min-width: 700px) { .ghq-veil { align-items: center; padding: 24px; } .ghq-modal { border-radius: 22px; max-height: 88vh; } }
.ghq-modal-head { display: flex; gap: 12px; align-items: flex-start; padding: 18px 20px 12px; border-bottom: 1px solid rgba(214,174,104,0.14); }
.ghq-modal-body { padding: 16px 20px; overflow-y: auto; display: grid; gap: 18px; }
.ghq-modal-foot { display: flex; gap: 10px; align-items: center; flex-wrap: wrap; padding: 12px 20px 16px; border-top: 1px solid rgba(214,174,104,0.14); }
.ghq-ing { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(100%, 230px), 1fr)); gap: 6px 18px; list-style: none; margin: 0; padding: 0; font-size: 14px; }
.ghq-ing li { padding: 7px 0 7px 18px; position: relative; border-bottom: 1px dashed rgba(214,174,104,0.12); }
.ghq-ing li::before { content: ''; position: absolute; left: 2px; top: 15px; width: 6px; height: 6px; border-radius: 50%; background: ${gold}; }
.ghq-steps { list-style: none; counter-reset: s; margin: 0; padding: 0; display: grid; gap: 12px; }
.ghq-steps li { counter-increment: s; display: grid; grid-template-columns: 30px 1fr; gap: 12px; font-size: 14.5px; line-height: 1.6; color: #eadfc8; }
.ghq-steps li::before { content: counter(s); width: 30px; height: 30px; border-radius: 50%; background: ${goldSoft}; border: 1px solid rgba(214,174,104,0.5); color: ${gold}; font-weight: 800; font-size: 13px; display: flex; align-items: center; justify-content: center; }

/* list + shop */
.ghq-aisle { background: #3f3326; border: 1px solid ${line}; border-radius: 16px; overflow: hidden; }
.ghq-aisle-head { display: flex; justify-content: space-between; align-items: center; padding: 10px 14px; background: rgba(214,174,104,0.08); border-bottom: 1px solid rgba(214,174,104,0.14); }
.ghq-row { display: flex; align-items: center; gap: 12px; padding: 10px 14px; min-height: 54px; border-bottom: 1px solid rgba(214,174,104,0.08); }
.ghq-row:last-child { border-bottom: none; }
.ghq-row input[type=checkbox] { width: 24px; height: 24px; accent-color: ${gold}; flex-shrink: 0; cursor: pointer; }
.ghq-bar { height: 8px; border-radius: 4px; background: rgba(214,174,104,0.15); overflow: hidden; }
.ghq-bar > div { height: 100%; background: linear-gradient(90deg, #c79d54, #e8c586); transition: width .25s; }
.ghq-focus { text-align: center; padding: 26px 16px; background: radial-gradient(circle at 50% 0%, rgba(214,174,104,0.16), transparent 70%); border-radius: 16px; border: 1px solid ${line}; }
.ghq-seg { display: inline-flex; gap: 4px; padding: 4px; background: #2a2118; border: 1px solid ${line}; border-radius: 12px; flex-wrap: wrap; }
.ghq-seg button { border: none; background: transparent; color: ${muted}; padding: 7px 12px; border-radius: 9px; cursor: pointer; font-size: 13px; font-weight: 600; }
.ghq-seg button:hover { color: #f3e8d2; }
.ghq-seg button[aria-pressed="true"] { background: ${gold}; color: #2b1d08; }
.ghq-actions { display: flex; gap: 8px; flex-wrap: wrap; }

/* pantry */
.ghq-stats { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 10px; }
.ghq-stat { background: rgba(0,0,0,0.16); border: 1px solid rgba(214,174,104,0.2); border-radius: 14px; padding: 12px 14px; }
.ghq-stat b { display: block; font-size: 26px; font-weight: 800; color: ${gold}; line-height: 1.1; }
.ghq-stat span { font-size: 12.5px; color: ${muted}; }
.ghq-group-head { display: flex; align-items: center; justify-content: space-between; gap: 10px; margin: 0 0 10px; }
.ghq-tiles { align-items: start; display: grid; grid-template-columns: repeat(auto-fill, minmax(min(100%, 128px), 1fr)); gap: 8px; }
.ghq-tile { position: relative; display: flex; flex-direction: column; align-items: flex-start; gap: 6px; text-align: left; padding: 10px 12px; border-radius: 14px; border: 1px solid rgba(214,174,104,0.22); background: rgba(0,0,0,0.14); color: #f3e8d2; cursor: pointer; font-size: 13.5px; font-weight: 600; transition: background .15s, border-color .15s, transform .1s; min-height: 68px; }
.ghq-tile:hover { background: rgba(214,174,104,0.14); border-color: rgba(214,174,104,0.5); }
.ghq-tile:active { transform: scale(0.98); }
.ghq-tile .em { font-size: 20px; line-height: 1; }
.ghq-tile .tick { position: absolute; top: 8px; right: 8px; width: 20px; height: 20px; border-radius: 50%; border: 1.5px solid rgba(214,174,104,0.45); display: flex; align-items: center; justify-content: center; font-size: 12px; color: transparent; }
.ghq-tile[aria-pressed="true"] { background: linear-gradient(180deg, rgba(214,174,104,0.28), rgba(214,174,104,0.12)); border-color: ${gold}; }
.ghq-tile[aria-pressed="true"] .tick { background: ${gold}; border-color: ${gold}; color: #2b1d08; font-weight: 800; }
.ghq-own { display: flex; align-items: center; gap: 10px; padding: 9px 12px; border-radius: 12px; background: rgba(0,0,0,0.14); border: 1px solid rgba(214,174,104,0.18); font-size: 14.5px; font-weight: 600; }
.ghq-tilewrap { display: flex; flex-direction: column; }
.ghq-tilewrap .ghq-tile { flex: 1; }
.ghq-tilewrap.on .ghq-tile { border-bottom-left-radius: 0; border-bottom-right-radius: 0; }
.ghq-tstep { display: flex; align-items: center; justify-content: space-between; gap: 4px; padding: 3px 6px; background: rgba(214,174,104,0.14); border: 1px solid ${gold}; border-top: none; border-radius: 0 0 14px 14px; }
.ghq-tstep button { width: 30px; height: 28px; background: none; border: none; color: ${gold}; font-size: 18px; cursor: pointer; border-radius: 8px; }
.ghq-tstep button:hover { background: rgba(214,174,104,0.2); }
.ghq-tstep span { font-size: 12.5px; font-weight: 700; color: #f3e8d2; text-align: center; flex: 1; }
@media (max-width: 899px) {
  .ghq-tabs { position: static; }
  .ghq-plan { position: fixed; left: 12px; right: 12px; bottom: 12px; flex-wrap: nowrap; gap: 8px; padding: 10px 12px; }
  .ghq-plan .ghq-btn { white-space: nowrap; padding: 8px 12px; }
  .ghq-plan-spacer { height: 84px; }
  .ghq-actions { width: 100%; display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
  .ghq-actions .ghq-btn { min-height: 46px; }
  .ghq-actions .ghq-btn.primary { grid-column: 1 / -1; min-height: 54px; font-size: 16px; }
  .ghq-panel { padding: 16px 14px; border-radius: 16px; }
  .ghq-h { font-size: 18px; }
  .ghq-row { display: grid; grid-template-columns: 28px 1fr 1fr; column-gap: 10px; row-gap: 10px; align-items: start; padding: 14px; }
  .ghq-row > input[type=checkbox] { grid-column: 1; grid-row: 1; margin-top: 2px; }
  .ghq-row > .ghq-txt { grid-column: 2 / -1; grid-row: 1; }
  .ghq-row > .ghq-btn { grid-row: 2; min-height: 44px; font-size: 14px; justify-content: center; text-align: center; width: 100%; }
  .ghq-row > a.ghq-btn { grid-column: 2; }
  .ghq-row > button.ghq-btn { grid-column: 3; }
  .ghq-row.nock { grid-template-columns: 1fr; }
  .ghq-row.nock > .ghq-txt { grid-column: 1; }
  .ghq-row.nock > .ghq-btn { grid-column: 1 !important; grid-row: 2; }
  .ghq-txt .from { display: -webkit-box; -webkit-line-clamp: 1; -webkit-box-orient: vertical; overflow: hidden; }
  .ghq-aisle-head { padding: 12px 14px; }
  .ghq-seg { display: flex; flex-wrap: nowrap; width: 100%; }
  .ghq-seg button { flex: 1; padding: 10px 4px; }
}
/* shop mode: one item at a time, big thumb buttons */
.ghq-shop { position: fixed; inset: 0; z-index: 120; background: #1b150d; display: flex; flex-direction: column; color: #f3e8d2; overscroll-behavior: contain; }
.ghq-shop-top { display: flex; align-items: center; gap: 10px; padding: 12px 14px; padding-top: max(12px, env(safe-area-inset-top)); border-bottom: 1px solid rgba(214,174,104,0.18); }
.ghq-shop-stores { padding: 10px 14px 12px; } .ghq-shop-stores .ghq-seg { display: flex; flex-wrap: nowrap; width: 100%; } .ghq-shop-stores .ghq-seg button { flex: 1; padding: 10px 4px; }
.ghq-shop-bar { height: 5px; background: rgba(214,174,104,0.15); }
.ghq-shop-bar > div { height: 100%; background: ${gold}; transition: width .25s; }
.ghq-shop-main { flex: 1; overflow-y: auto; padding: 22px 16px; display: flex; flex-direction: column; gap: 14px; justify-content: center; max-width: 560px; width: 100%; margin: 0 auto; }
.ghq-big { width: 100%; min-height: 60px; border-radius: 16px; font-size: 18px; font-weight: 800; border: 1px solid rgba(214,174,104,0.45); background: rgba(214,174,104,0.1); color: ${gold}; cursor: pointer; display: inline-flex; align-items: center; justify-content: center; gap: 8px; text-decoration: none; }
.ghq-big.primary { background: linear-gradient(180deg, #e2bd78, #c99c4e); color: #2b1d08; border-color: transparent; }
.ghq-big.glow { box-shadow: 0 0 0 3px rgba(214,174,104,0.35); }
.ghq-big.half { font-size: 15px; min-height: 52px; font-weight: 700; }
.ghq-shop-foot { display: flex; gap: 10px; justify-content: space-between; padding: 10px 14px; padding-bottom: max(10px, env(safe-area-inset-bottom)); border-top: 1px solid rgba(214,174,104,0.18); }
/* calmer: no lifting cards */
.ghq-rc:hover { transform: none; box-shadow: none; }
/* pantry chips */
.ghq-chips { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
.ghq-chip { display: inline-flex; align-items: center; gap: 2px; border-radius: 999px; border: 1px solid rgba(214,174,104,0.28); background: transparent; color: #eadfc8; font-size: 14px; }
.ghq-chip.on { background: rgba(214,174,104,0.16); border-color: ${gold}; }
.ghq-chip > .name { background: none; border: none; color: inherit; font: inherit; padding: 8px 14px; cursor: pointer; border-radius: 999px; min-height: 38px; }
.ghq-chip > .name:hover { background: rgba(214,174,104,0.12); }
.ghq-chip.on > .name { padding-right: 6px; font-weight: 600; }
.ghq-chip .q { display: inline-flex; align-items: center; padding-right: 4px; }
.ghq-chip .q button { width: 30px; height: 30px; border-radius: 50%; border: none; background: none; color: ${gold}; font-size: 17px; cursor: pointer; }
.ghq-chip .q button:hover { background: rgba(214,174,104,0.2); }
.ghq-chip .q span { min-width: 20px; text-align: center; font-size: 13px; font-weight: 700; color: #f3e8d2; }
@media print { .ghq-tabs, .ghq-actions, .ghq-plan { display: none !important; } }
`

export default function ShoppingListClient({ recipes, categories, isAdmin }: { recipes: Recipe[]; categories: string[]; isAdmin: boolean }) {
  const [tab, setTab] = useState<Tab>('recipes')
  const [picked, setPicked] = useState<Record<string, number>>({})   // recipe id -> batches
  const [extras, setExtras] = useState<string[]>([])
  const [done, setDone] = useState<Record<string, boolean>>({})
  const [pantry, setPantry] = useState<string[]>([])
  const [draft, setDraft] = useState('')
  const [pdraft, setPdraft] = useState('')
  const [search, setSearch] = useState('')
  const [cat, setCat] = useState('All')
  const [ready, setReady] = useState(false)
  const [storeIdx, setStoreIdx] = useState(0)
  const [ordering, setOrdering] = useState(false)
  const [msg, setMsg] = useState('')
  const [shopOn, setShopOn] = useState(false)
  const [skipped, setSkipped] = useState<string[]>([])
  const [lastDone, setLastDone] = useState<string | null>(null)
  const [opened, setOpened] = useState<string | null>(null)
  const [viewId, setViewId] = useState<string | null>(null)             // recipe open in the detail sheet (click only)
  const [limit, setLimit] = useState(PAGE_SIZE)
  const [focusId, setFocusId] = useState<string | null>(null)           // recipe to scroll to + flash (Surprise me)
  const closeRef = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    if (!focusId) return
    document.getElementById(`card-${focusId}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' })
    const t = setTimeout(() => setFocusId(null), 2500)
    return () => clearTimeout(t)
  }, [focusId])

  // recipe sheet: Esc closes, page behind doesn't scroll, focus moves in
  useEffect(() => {
    if (!viewId) return
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setViewId(null) }
    window.addEventListener('keydown', onKey)
    const prev = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    closeRef.current?.focus()
    return () => { window.removeEventListener('keydown', onKey); document.body.style.overflow = prev }
  }, [viewId])

  useEffect(() => {
    let start: Tab = 'recipes'
    try {
      const s = JSON.parse(localStorage.getItem('shopping-list') ?? '{}')
      if (s.picked) setPicked(s.picked)
      if (s.extras) setExtras(s.extras)
      if (s.done) setDone(s.done)
      if (s.pantry) setPantry(s.pantry)
      const n = Number(localStorage.getItem('shop-store')); if (n >= 0 && n < STORES.length) setStoreIdx(n)
    } catch {}
    // arriving from a recipe's "Shop this recipe" button
    const q = new URLSearchParams(window.location.search)
    const rid = q.get('recipe')
    if (rid && recipes.some(r => r.id === rid)) {
      setPicked(p => ({ ...p, [rid]: p[rid] ?? 1 }))
      start = 'list'
      window.history.replaceState(null, '', window.location.pathname)
    }
    setTab(start)
    setReady(true)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  useEffect(() => {
    if (ready) try { localStorage.setItem('shopping-list', JSON.stringify({ picked, extras, done, pantry })) } catch {}
  }, [picked, extras, done, pantry, ready])

  // what you already have: exact (qty+unit) matches subtract; a bare name ("olive oil") covers any amount
  const { have, haveNames } = useMemo(() => {
    const m = new Map<string, number>(); const names = new Set<string>()
    for (const l of pantry) {
      const p = parseIngredient(l); if (!p) continue
      const k = itemKey(p)
      if (p.qty == null) { names.add(k.split('|')[0]); continue }
      m.set(k, (m.get(k) ?? 0) + p.qty)
    }
    return { have: m, haveNames: names }
  }, [pantry])

  const allItems = useMemo(() => buildList(
    recipes.filter(r => picked[r.id]).map(r => ({ recipe: r.title, lines: lines(r.ingredients), scale: picked[r.id] })),
    extras,
  ), [recipes, picked, extras])

  const { items, covered } = useMemo(() => {
    const need: typeof allItems = []; const cov: string[] = []
    for (const i of allItems) {
      if (haveNames.has(i.key.split('|')[0])) { cov.push(i.name); continue }
      const h = have.get(i.key)
      if (h === undefined) { need.push(i); continue }
      if (i.qty == null || h >= i.qty - 1e-9) cov.push(i.name)
      else need.push({ ...i, qty: i.qty - h })
    }
    return { items: need, covered: cov }
  }, [allItems, have, haveNames])

  // pantry basics this plan uses: check you have them, or flag them as running low (which puts them on the list)
  const planStaples = useMemo(() => {
    const out: Array<{ name: string; from: string[] }> = []
    for (const g of STAPLE_GROUPS) for (const [n] of g.items) {
      const p = parseIngredient(n); if (!p) continue
      const k = itemKey(p).split('|')[0]
      const hits = allItems.filter(i => i.key.split('|')[0] === k)
      if (hits.length) out.push({ name: n, from: Array.from(new Set(hits.flatMap(h => h.from))) })
    }
    return out
  }, [allItems])

  const grouped = AISLE_ORDER.map(a => ({ aisle: a, rows: items.filter(i => i.aisle === a) })).filter(g => g.rows.length)
  const label = (i: typeof items[number]) => [fmtQty(i.qty), i.unit, i.name].filter(Boolean).join(' ')
  const remaining = items.filter(i => !done[i.key])
  const gotCount = items.length - remaining.length
  const pct = items.length ? Math.round((gotCount / items.length) * 100) : 0
  const pickedCount = Object.keys(picked).length
  const shopQueue = useMemo(() => {
    const live = new Set(remaining.map(i => i.key))
    const sk = skipped.filter(k => live.has(k))
    return [...remaining.filter(i => !sk.includes(i.key)), ...sk.map(k => remaining.find(i => i.key === k)!)]
  }, [remaining, skipped])
  const cur = shopQueue[0]
  useEffect(() => {
    if (!shopOn) return
    const prev = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setShopOn(false) }
    window.addEventListener('keydown', onKey)
    return () => { document.body.style.overflow = prev; window.removeEventListener('keydown', onKey) }
  }, [shopOn])
  const store = STORES[storeIdx]

  const catCounts = useMemo(() => {
    const m: Record<string, number> = {}
    for (const r of recipes) m[r.category] = (m[r.category] ?? 0) + 1
    return m
  }, [recipes])
  const shownRecipes = useMemo(() => {
    const terms = search.toLowerCase().split(/\s+/).filter(Boolean)
    return recipes.filter(r => (cat === 'All' || r.category === cat)
      && (picked[r.id] || terms.every(t => `${r.title} ${r.ingredients}`.toLowerCase().includes(t))))
  }, [recipes, search, cat, picked])
  useEffect(() => { setLimit(PAGE_SIZE) }, [search, cat])

  const surprise = () => {
    // exactly one random meal per tap (not one you already planned, within the chosen category)
    const pool = recipes.filter(r => !picked[r.id] && (cat === 'All' || r.category === cat))
    const pick = pool[Math.floor(Math.random() * pool.length)]
    if (!pick) { setMsg('Every recipe here is already on your plan.'); return }
    setPicked(p => ({ ...p, [pick.id]: 1 }))
    setSearch(''); setLimit(l => Math.max(l, recipes.length)); setFocusId(pick.id)
  }
  const deletePicked = async () => {
    const ids = Object.keys(picked)
    if (!window.confirm(`Permanently delete ${ids.length} recipe(s) from the site for everyone? This cannot be undone.`)) return
    const res = await fetch('/api/recipes', { method: 'DELETE', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ids }) })
    if (res.ok) { setPicked({}); setDone({}); window.location.reload() } else setMsg('Could not delete recipes.')
  }
  const addRecipe = (id: string) => setPicked(p => ({ ...p, [id]: p[id] ?? 1 }))
  const bump = (id: string, d: number) => setPicked(p => {
    const n = { ...p }; const v = (n[id] ?? 0) + d
    if (v <= 0) delete n[id]; else n[id] = Math.min(10, v)
    return n
  })
  const haveIt = (name: string) => setPantry(p => (p.includes(name) ? p : [...p, name]))
  const addExtra = (v: string) => { v = v.trim(); if (v) setExtras(x => [...x, v]) }
  const textList = () => {
    const out: string[] = ['Shopping list']
    for (const g of grouped) {
      const rows = g.rows.filter(i => !done[i.key])
      if (rows.length) out.push('', g.aisle.toUpperCase(), ...rows.map(i => `- ${label(i)}`))
    }
    return out.join('\n')
  }
  const share = async () => {
    const text = textList()
    try {
      if (navigator.share) { await navigator.share({ title: 'Shopping list', text }); return }
      await navigator.clipboard.writeText(text); setMsg('List copied.')
    } catch { /* cancelled */ }
  }
  const clearAll = () => {
    if (!window.confirm('Clear the whole plan and list? Your pantry stays.')) return
    setPicked({}); setExtras([]); setDone({}); setMsg('')
  }
  // Store sites refuse to load inside other sites (X-Frame-Options), so they can't be embedded here.
  // Instead every store link reuses ONE named window — on desktop a half-width side window parked on the
  // right, so your list stays visible — rather than piling up new tabs.
  const openStore = (url: string) => {
    let features = ''
    if (window.matchMedia('(min-width: 900px) and (pointer: fine)').matches) {
      const sw = window.screen.availWidth, sh = window.screen.availHeight
      const w = Math.min(Math.round(sw * 0.46), 980)
      features = `popup=yes,width=${w},height=${sh},left=${(window.screen as any).availLeft + sw - w},top=${(window.screen as any).availTop ?? 0}`
    }
    const w = window.open(url, 'gp-store', features)
    if (!w) { window.location.href = url; return }
    w.focus()
  }
  const orderOnInstacart = async () => {
    setOrdering(true); setMsg('')
    // only ever close a window we just created blank, never a store page you were already shopping in
    const closeIfBlank = (w: Window | null) => { try { if (w && w.location.href === 'about:blank') w.close() } catch { /* store page is open: leave it */ } }
    const tabWin = window.open('', 'gp-store')   // opened synchronously so mobile browsers don't block it; reuses the store window
    try {
      const res = await fetch('/api/instacart/list', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ items: remaining.map(i => ({ name: i.name, qty: i.qty, unit: i.unit })) }),
      })
      const j = await res.json().catch(() => ({}))
      if (res.ok && j.url) { if (tabWin) tabWin.location.href = j.url; else window.location.href = j.url; return }
      closeIfBlank(tabWin)
      setMsg(j.error === 'not-configured'
        ? 'One-tap Instacart checkout is not switched on yet. Use Shop mode instead, or copy/share the list.'
        : (j.error || 'Something went wrong.'))
    } catch { closeIfBlank(tabWin); setMsg('Could not reach the server.') }
    finally { setOrdering(false) }
  }

  const tabs: Array<{ id: Tab; ico: string; label: string; badge?: number }> = [
    { id: 'recipes', ico: '🍽', label: 'Recipes', badge: pickedCount },
    { id: 'pantry', ico: '🥫', label: 'Pantry', badge: pantry.length },
    { id: 'list', ico: '🛒', label: 'List & Shop', badge: remaining.length },
  ]
  const chip = (name: string, count: number) => (
    <button key={name} type="button" aria-pressed={cat === name} className={`ghq-pill${cat === name ? ' on' : ''}`} onClick={() => setCat(name)}>
      {name} <small>{count}</small>
    </button>
  )
  const ownGroups = useMemo(() => {
    const m = new Map<string, number>()
    for (const x of pantry) if (!stapleOf(x)) m.set(x, (m.get(x) ?? 0) + 1)
    return Array.from(m.entries())
  }, [pantry])
  const viewing = viewId ? recipes.find(r => r.id === viewId) ?? null : null
  const visibleRecipes = shownRecipes.slice(0, limit)

  return (
    <div className="ghq">
      <style>{CSS}</style>

      {/* tab bar */}
      <div role="tablist" className="ghq-tabs">
        {tabs.map(t => (
          <button key={t.id} role="tab" type="button" className="ghq-tab" aria-selected={tab === t.id} onClick={() => setTab(t.id)}>
            <span className="ico" aria-hidden>{t.ico}</span>
            {t.label}
            {t.badge ? <span className="badge" aria-label={`${t.badge}`}>{t.badge}</span> : null}
          </button>
        ))}
      </div>

      {/* progress strip */}
      {items.length > 0 && (
        <div aria-label={`${gotCount} of ${items.length} items done`} style={{ padding: '0 4px' }}>
          <div className="ghq-bar"><div style={{ width: `${pct}%` }} /></div>
          <div style={{ fontSize: 12.5, color: '#4a3410', fontWeight: 600, marginTop: 6 }}>
            {gotCount} of {items.length} items done · {pickedCount} meal{pickedCount === 1 ? '' : 's'} planned
          </div>
        </div>
      )}

      {/* ───────────── RECIPES ───────────── */}
      {tab === 'recipes' && (
        <div className="ghq-panel" style={{ display: 'grid', gap: 14 }}>
          <div>
            <h2 className="ghq-h">Plan your meals</h2>
            <p className="ghq-sub">Tap a recipe to read it. Hit <b>Add</b> to put it on your plan, and the list builds itself.</p>
          </div>
          {recipes.length === 0 && <p className="ghq-sub">No recipes yet. Add some on the Food page, or type items on the List tab.</p>}

          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <input value={search} onChange={e => setSearch(e.target.value)} aria-label="Search recipes" type="search" className="ghq-input"
              placeholder={`Search ${recipes.length} recipes or ingredients…`} style={{ flex: '1 1 240px' }} />
            <button type="button" className="ghq-btn" onClick={surprise}>🎲 Random meal</button>
          </div>

          {msg && <p role="status" style={{ margin: 0, fontSize: 13, color: '#e8b57a' }}>{msg}</p>}
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
            {chip('All', recipes.length)}
            {categories.filter(c => catCounts[c]).map(c => chip(c, catCounts[c]))}
          </div>

          <div className="ghq-grid">
            {visibleRecipes.map(r => {
              const n = picked[r.id]
              const ing = lines(r.ingredients).length
              return (
                <article key={r.id} id={`card-${r.id}`} className={`ghq-rc${n ? ' on' : ''}${focusId === r.id ? ' flash' : ''}`}>
                  <button type="button" className="ghq-rc-main" onClick={() => setViewId(r.id)} aria-label={`Open recipe: ${r.title}`}>
                    <span className="ghq-tag">{r.category}</span>
                    <span className="ghq-rc-title">{r.title}</span>
                    <span className="ghq-rc-meta">{ing} ingredients · {stepsOf(r.instructions).length} steps</span>
                  </button>
                  <div className="ghq-rc-foot">
                    {n ? (
                      <div className="ghq-step" role="group" aria-label={`Batches of ${r.title}`}>
                        <button type="button" aria-label="Fewer batches" onClick={() => bump(r.id, -1)}>−</button>
                        <span>×{n}</span>
                        <button type="button" aria-label="More batches" onClick={() => bump(r.id, 1)}>+</button>
                      </div>
                    ) : (
                      <button type="button" className="ghq-btn sm" onClick={() => addRecipe(r.id)}>+ Add to plan</button>
                    )}
                    <button type="button" className="ghq-btn ghost sm" style={{ marginLeft: 'auto' }} onClick={() => setViewId(r.id)}>View</button>
                  </div>
                </article>
              )
            })}
          </div>

          {recipes.length > 0 && shownRecipes.length === 0 && <p className="ghq-sub">No recipes match.</p>}
          {shownRecipes.length > limit && (
            <button type="button" className="ghq-btn" style={{ justifySelf: 'center' }} onClick={() => setLimit(l => l + PAGE_SIZE)}>
              Show more ({shownRecipes.length - limit} left)
            </button>
          )}

          {isAdmin && pickedCount > 0 && (
            <div className="ghq-actions">
              <button type="button" className="ghq-btn danger sm" onClick={deletePicked}>🗑 Delete {pickedCount} planned from site (admin)</button>
            </div>
          )}

          {pickedCount > 0 && <div className="ghq-plan-spacer" aria-hidden />}
          {pickedCount > 0 && (
            <div className="ghq-plan">
              <div style={{ flex: '1 1 140px', minWidth: 0 }}>
                <div style={{ fontWeight: 800, fontSize: 15 }}>{pickedCount} meal{pickedCount === 1 ? '' : 's'} planned</div>
                <div style={{ fontSize: 12.5, color: muted }}>{remaining.length} item{remaining.length === 1 ? '' : 's'} to buy</div>
              </div>
              <button type="button" className="ghq-btn ghost sm" onClick={() => { setPicked({}); setDone({}) }}>Clear</button>
              <button type="button" className="ghq-btn primary" onClick={() => setTab('list')}>See my list →</button>
            </div>
          )}
        </div>
      )}

      {/* ───────────── PANTRY ───────────── */}
      {tab === 'pantry' && (
        <div style={{ display: 'grid', gap: 14 }}>
          <div className="ghq-panel" style={{ display: 'grid', gap: 14 }}>
            <div>
              <h2 className="ghq-h">Your pantry</h2>
              <p className="ghq-sub">Add what you already have and it comes off your shopping list.</p>
            </div>
            <p className="ghq-sub" style={{ margin: 0 }}>
              {pantry.length} in your pantry{pickedCount > 0 ? ` · covering ${covered.length} item${covered.length === 1 ? '' : 's'} on your plan` : ''}
            </p>
            <form onSubmit={e => { e.preventDefault(); const v = pdraft.trim(); if (v) { setPantry(x => [...x, v]); setPdraft('') } }} style={{ display: 'flex', gap: 8 }}>
              <input value={pdraft} onChange={e => setPdraft(e.target.value)} placeholder="e.g. 2 cups flour" maxLength={120} className="ghq-input" aria-label="Add a pantry item" />
              <button className="ghq-btn primary" type="submit">Add</button>
            </form>
          </div>

          <div className="ghq-panel" style={{ display: 'grid', gap: 20 }}>
            <div>
              <h3 className="ghq-h" style={{ fontSize: 16 }}>Staples</h3>
              <p className="ghq-sub">Tap what you keep stocked. Use + if you have more than one.</p>
            </div>
            {STAPLE_GROUPS.map(g => {
              const have = g.items.filter(([n]) => stapleCount(pantry, n) > 0).length
              const allOn = have === g.items.length
              return (
                <section key={g.title}>
                  <div className="ghq-group-head">
                    <span className="ghq-eyebrow">{g.title.toUpperCase()} · {have}/{g.items.length}</span>
                    <button type="button" className="ghq-btn ghost sm"
                      onClick={() => setPantry(p => g.items.reduce((acc, [n]) => (allOn ? withStaple(acc, n, 0) : stapleCount(acc, n) ? acc : withStaple(acc, n, 1)), p))}>
                      {allOn ? 'Clear all' : 'Select all'}
                    </button>
                  </div>
                  <div className="ghq-chips">
                    {g.items.map(([n]) => {
                      const c = stapleCount(pantry, n)
                      const on = c > 0
                      return (
                        <span key={n} className={`ghq-chip${on ? ' on' : ''}`}>
                          <button type="button" className="name" aria-pressed={on}
                            onClick={() => setPantry(p => withStaple(p, n, stapleCount(p, n) ? 0 : 1))}>
                            {on ? '✓ ' : ''}{n}
                          </button>
                          {on && (
                            <span className="q" role="group" aria-label={`How many ${n}`}>
                              <button type="button" aria-label={`Fewer ${n}`} onClick={() => setPantry(p => withStaple(p, n, stapleCount(p, n) - 1))}>−</button>
                              <span title={c === 1 ? 'Have it (covers any amount)' : `${c} on hand`}>{c}</span>
                              <button type="button" aria-label={`More ${n}`} onClick={() => setPantry(p => withStaple(p, n, stapleCount(p, n) + 1))}>+</button>
                            </span>
                          )}
                        </span>
                      )
                    })}
                  </div>
                </section>
              )
            })}
          </div>

          <div className="ghq-panel" style={{ display: 'grid', gap: 12 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 10, flexWrap: 'wrap' }}>
              <div>
                <h3 className="ghq-h" style={{ fontSize: 16 }}>Your other items</h3>
                <p className="ghq-sub">Things you added yourself.</p>
              </div>
              {pantry.length > 0 && (
                <button type="button" className="ghq-btn ghost sm" onClick={() => { if (window.confirm('Empty your whole pantry?')) setPantry([]) }}>Empty pantry</button>
              )}
            </div>
            {ownGroups.length === 0 ? (
              <p className="ghq-sub" style={{ margin: 0 }}>Nothing yet. Add anything above, like &quot;2 cans black beans&quot;.</p>
            ) : (
              <div style={{ display: 'grid', gap: 8 }}>
                {ownGroups.map(([text, n]) => (
                  <div key={text} className="ghq-own">
                    <span style={{ flex: 1, minWidth: 0, overflowWrap: 'anywhere' }}>{text}</span>
                    <div className="ghq-step" role="group" aria-label={`How many of ${text}`}>
                      <button type="button" aria-label={`Remove one ${text}`} onClick={() => setPantry(p => { const i = p.lastIndexOf(text); return i < 0 ? p : p.filter((_, j) => j !== i) })}>−</button>
                      <span>×{n}</span>
                      <button type="button" aria-label={`Add another ${text}`} onClick={() => setPantry(p => (p.filter(x => x === text).length >= 99 ? p : [...p, text]))}>+</button>
                    </div>
                    <button type="button" className="ghq-btn ghost sm" onClick={() => setPantry(p => p.filter(x => x !== text))} aria-label={`Used up all ${text}`}>✕</button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* ───────────── LIST ───────────── */}
      {tab === 'list' && (
        <div style={{ display: 'grid', gap: 14 }}>
          <div className="ghq-panel" style={{ display: 'grid', gap: 14 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: 10 }}>
              <div>
                <h2 className="ghq-h">Your list</h2>
                <p className="ghq-sub">{remaining.length} item{remaining.length === 1 ? '' : 's'} left · tick things off as they go in your cart.</p>
              </div>
              <div className="ghq-actions">
                <button type="button" className="ghq-btn primary" onClick={() => { setSkipped([]); setOpened(null); setLastDone(null); setShopOn(true) }} disabled={!remaining.length}>🛍 Shop mode: one item at a time</button>
                <button type="button" className="ghq-btn" onClick={orderOnInstacart} disabled={!remaining.length || ordering}>{ordering ? 'Sending…' : '🛒 Instacart'}</button>
                <button type="button" className="ghq-btn" onClick={share} disabled={!remaining.length}>Share</button>
                <button type="button" className="ghq-btn" onClick={() => window.print()} disabled={!remaining.length}>Print</button>
                <button type="button" className="ghq-btn ghost" onClick={clearAll}>Clear</button>
              </div>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
              <span className="ghq-eyebrow">SHOP AT</span>
              <div className="ghq-seg" role="group" aria-label="Store">
                {STORES.map((st, i) => (
                  <button key={st.label} type="button" aria-pressed={i === storeIdx}
                    onClick={() => { setStoreIdx(i); try { localStorage.setItem('shop-store', String(i)) } catch {} }}>{st.label}</button>
                ))}
              </div>
              {gotCount > 0 && <button type="button" className="ghq-btn ghost sm" onClick={() => setDone({})}>Undo all checkmarks</button>}
            </div>
            <form onSubmit={e => { e.preventDefault(); addExtra(draft); setDraft('') }} style={{ display: 'flex', gap: 8 }}>
              <input value={draft} onChange={e => setDraft(e.target.value)} placeholder="Add an item, e.g. paper towels" maxLength={120} className="ghq-input" aria-label="Add an item to the list" />
              <button className="ghq-btn primary" type="submit">Add</button>
            </form>
            {extras.length > 0 && (
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                {extras.map((x, i) => (
                  <button key={i} type="button" className="ghq-pill" onClick={() => setExtras(e => e.filter((_, j) => j !== i))} aria-label={`Remove ${x}`}>{x} ✕</button>
                ))}
              </div>
            )}
            {msg && <p role="alert" style={{ color: '#e8b57a', fontSize: 13, margin: 0 }}>{msg}</p>}
            {items.length > 0 && remaining.length === 0 && (
              <p style={{ margin: 0, fontSize: 14, fontWeight: 700, color: gold }}>🎉 That&apos;s everything. Open your {store.label} cart and check out.</p>
            )}
            {covered.length > 0 && <p style={{ color: dim, fontSize: 12.5, margin: 0 }}>✓ Already in your kitchen: {covered.join(', ')}</p>}
          </div>

          {grouped.length === 0 && (
            <div className="ghq-panel" style={{ textAlign: 'center', color: muted, fontSize: 14 }}>
              {covered.length ? 'You already have everything you need. 🎉' : 'Nothing yet. Pick meals on the Recipes tab or add an item above.'}
            </div>
          )}

          {grouped.map(g => (
            <section key={g.aisle} className="ghq-aisle">
              <div className="ghq-aisle-head">
                <span className="ghq-eyebrow">{g.aisle.toUpperCase()}</span>
                <span style={{ fontSize: 12, color: muted }}>{g.rows.filter(i => !done[i.key]).length} left</span>
              </div>
              {g.rows.map(i => (
                <div key={i.key} className="ghq-row">
                  <input type="checkbox" checked={!!done[i.key]} aria-label={`Got ${i.name}`} onChange={e => setDone(d => ({ ...d, [i.key]: e.target.checked }))} />
                  <div className="ghq-txt" style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontSize: 16, fontWeight: 600, lineHeight: 1.35, textDecoration: done[i.key] ? 'line-through' : 'none', opacity: done[i.key] ? 0.45 : 1 }}>{label(i)}</div>
                    <div className="from" style={{ fontSize: 12, color: dim, marginTop: 2 }}>{i.from.join(' · ')}</div>
                  </div>
                  <a href={store.url(i.name)} target="gp-store" rel="noopener" onClick={e => { e.preventDefault(); openStore(store.url(i.name)) }} className="ghq-btn sm" style={{ textDecoration: 'none', display: 'inline-flex', alignItems: 'center', whiteSpace: 'nowrap' }} aria-label={`Find ${i.name} at ${store.label}`}>Find ↗</a>
                  <button type="button" className="ghq-btn ghost sm" onClick={() => { haveIt(i.name); setDone(d => { const n = { ...d }; delete n[i.key]; return n }) }} aria-label={`I already have ${i.name}`}>Have it</button>
                </div>
              ))}
            </section>
          ))}

          {planStaples.length > 0 && (
            <section className="ghq-aisle">
              <div className="ghq-aisle-head">
                <span className="ghq-eyebrow">PANTRY CHECK</span>
                <span style={{ fontSize: 12, color: muted }}>{planStaples.filter(x => stapleCount(pantry, x.name) > 0).length} of {planStaples.length} stocked</span>
              </div>
              <p style={{ color: dim, fontSize: 12.5, margin: 0, padding: '10px 14px 4px' }}>
                Basics your meals use. Look in your kitchen: tap &ldquo;Running low&rdquo; to add it to your list, or &ldquo;Have it&rdquo; if you are stocked.
              </p>
              {planStaples.map(x => {
                const c = stapleCount(pantry, x.name)
                return (
                  <div key={x.name} className="ghq-row nock">
                    <div className="ghq-txt" style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ fontSize: 16, fontWeight: 600 }}>{c > 0 ? '✓ ' : ''}{x.name}</div>
                      <div className="from" style={{ fontSize: 12, color: dim, marginTop: 2 }}>{x.from.join(' · ')}</div>
                    </div>
                    {c > 0 ? (
                      <button type="button" className="ghq-btn ghost sm" onClick={() => setPantry(p => withStaple(p, x.name, 0))} aria-label={`${x.name} is running low, add to list`}>Running low</button>
                    ) : (
                      <button type="button" className="ghq-btn sm" onClick={() => setPantry(p => withStaple(p, x.name, 1))} aria-label={`I have ${x.name}`}>Have it</button>
                    )}
                  </div>
                )
              })}
            </section>
          )}
        </div>
      )}

      {shopOn && (
        <div className="ghq-shop" role="dialog" aria-modal="true" aria-label="Shop mode">
          <div className="ghq-shop-top">
            <button type="button" className="ghq-btn" onClick={() => setShopOn(false)} aria-label="Close shop mode">✕ Close</button>
            <div style={{ flex: 1, textAlign: 'right', fontSize: 15, fontWeight: 700, whiteSpace: 'nowrap' }}>Item {Math.min(gotCount + 1, items.length)} of {items.length}</div>
          </div>
          <div className="ghq-shop-stores">
            <div className="ghq-seg" role="group" aria-label="Store">
              {STORES.map((st, i) => (
                <button key={st.label} type="button" aria-pressed={i === storeIdx}
                  onClick={() => { setStoreIdx(i); try { localStorage.setItem('shop-store', String(i)) } catch {} }}>{st.label === 'H-E-B' ? 'HEB' : st.label}</button>
              ))}
            </div>
          </div>
          <div className="ghq-shop-bar"><div style={{ width: pct + '%' }} /></div>
          {cur ? (
            <div className="ghq-shop-main">
              <div className="ghq-eyebrow">{cur.aisle.toUpperCase()}</div>
              <div style={{ fontSize: 28, fontWeight: 800, lineHeight: 1.2, overflowWrap: 'anywhere' }}>{label(cur)}</div>
              <div style={{ fontSize: 13, color: dim }}>For: {cur.from.join(' · ')}</div>
              <a href={store.url(cur.name)} target="gp-store" rel="noopener" className="ghq-big primary"
                onClick={e => { e.preventDefault(); openStore(store.url(cur.name)); setOpened(cur.key) }}>
                Find at {store.label} ↗
              </a>
              <p style={{ margin: 0, fontSize: 12.5, color: dim, textAlign: 'center' }}>
                {opened === cur.key ? 'Add it to your cart in the store tab, then come back here and tap the gold button.' : 'The store opens in one tab that gets reused. Come back here when it is in your cart.'}
              </p>
              <button type="button" className={`ghq-big${opened === cur.key ? ' primary glow' : ''}`}
                onClick={() => { setDone(d => ({ ...d, [cur.key]: true })); setLastDone(cur.key); setOpened(null) }}>
                ✓ Added to cart. Next
              </button>
              <div style={{ display: 'flex', gap: 10 }}>
                <button type="button" className="ghq-big half" onClick={() => { haveIt(cur.name); setOpened(null) }}>I have it</button>
                <button type="button" className="ghq-big half" onClick={() => { setSkipped(s => [...s.filter(k => k !== cur.key), cur.key]); setOpened(null) }}>Skip for now</button>
              </div>
            </div>
          ) : (
            <div className="ghq-shop-main" style={{ textAlign: 'center' }}>
              <div style={{ fontSize: 44 }}>🎉</div>
              <div style={{ fontSize: 22, fontWeight: 800 }}>That&apos;s everything!</div>
              <p style={{ margin: 0, color: muted, fontSize: 14 }}>Open your {store.label} cart and check out.</p>
              <button type="button" className="ghq-big primary" onClick={() => setShopOn(false)}>Back to my list</button>
            </div>
          )}
          <div className="ghq-shop-foot">
            <button type="button" className="ghq-btn" disabled={!lastDone} onClick={() => { if (lastDone) { setDone(d => { const n = { ...d }; delete n[lastDone]; return n }); setLastDone(null) } }}>↶ Undo last</button>
            <span style={{ alignSelf: 'center', fontSize: 12.5, color: dim }}>{remaining.length} left</span>
          </div>
        </div>
      )}

      {/* ───────────── RECIPE SHEET (opens on click only) ───────────── */}
      {viewing && (
        <div className="ghq-veil" onClick={() => setViewId(null)}>
          <div className="ghq-modal" role="dialog" aria-modal="true" aria-label={viewing.title} onClick={e => e.stopPropagation()}>
            <div className="ghq-modal-head">
              <div style={{ flex: 1, minWidth: 0 }}>
                <span className="ghq-tag">{viewing.category}</span>
                <h3 style={{ margin: '8px 0 0', fontSize: 21, fontWeight: 800, lineHeight: 1.25 }}>{viewing.title}</h3>
              </div>
              <button ref={closeRef} type="button" className="ghq-btn ghost" onClick={() => setViewId(null)} aria-label="Close recipe">✕</button>
            </div>
            <div className="ghq-modal-body">
              <section>
                <div className="ghq-eyebrow" style={{ marginBottom: 10 }}>INGREDIENTS</div>
                <ul className="ghq-ing">{lines(viewing.ingredients).map((l, i) => <li key={i}>{l}</li>)}</ul>
              </section>
              <section>
                <div className="ghq-eyebrow" style={{ marginBottom: 12 }}>HOW TO COOK IT</div>
                <ol className="ghq-steps">{stepsOf(viewing.instructions).map((s, i) => <li key={i}><span>{s}</span></li>)}</ol>
              </section>
            </div>
            <div className="ghq-modal-foot">
              {picked[viewing.id] ? (
                <>
                  <div className="ghq-step" role="group" aria-label="Batches">
                    <button type="button" aria-label="Fewer batches" onClick={() => bump(viewing.id, -1)}>−</button>
                    <span>×{picked[viewing.id]}</span>
                    <button type="button" aria-label="More batches" onClick={() => bump(viewing.id, 1)}>+</button>
                  </div>
                  <span style={{ fontSize: 13, color: muted }}>On your plan</span>
                </>
              ) : (
                <button type="button" className="ghq-btn primary" onClick={() => addRecipe(viewing.id)}>+ Add to my plan</button>
              )}
              <button type="button" className="ghq-btn" style={{ marginLeft: 'auto' }} onClick={() => setViewId(null)}>Done</button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
