'use client'
import { useEffect, useMemo, useState } from 'react'
import { AISLE_ORDER, STORES, buildList, fmtQty, itemKey, parseIngredient } from '@/lib/shopping-list'

type Recipe = { id: string; title: string; ingredients: string }

const gold = '#c89b3c'
const card: React.CSSProperties = { background: '#16120e', border: '1px solid rgba(200,155,60,0.24)', borderRadius: 10, padding: 16 }
const btn: React.CSSProperties = {
  background: 'rgba(200,155,60,0.1)', border: '1px solid rgba(200,155,60,0.4)', color: gold,
  borderRadius: 6, padding: '8px 12px', fontSize: 13, cursor: 'pointer', fontFamily: 'Inter, sans-serif',
}

function lines(ing: string): string[] {
  try { const j = JSON.parse(ing); if (Array.isArray(j)) return j.map(String) } catch {}
  return ing.split('\n').filter(Boolean)
}

export default function ShoppingListClient({ recipes }: { recipes: Recipe[] }) {
  const [picked, setPicked] = useState<Record<string, number>>({})   // recipe id -> batches
  const [extras, setExtras] = useState<string[]>([])
  const [done, setDone] = useState<Record<string, boolean>>({})
  const [draft, setDraft] = useState('')
  const [pantry, setPantry] = useState<string[]>([])     // "2 lb chicken", "1 dozen eggs" ...
  const [pdraft, setPdraft] = useState('')
  const [search, setSearch] = useState('')
  const [ready, setReady] = useState(false)

  useEffect(() => {
    try {
      const s = JSON.parse(localStorage.getItem('shopping-list') ?? '{}')
      if (s.picked) setPicked(s.picked)
      if (s.extras) setExtras(s.extras)
      if (s.done) setDone(s.done)
      if (s.pantry) setPantry(s.pantry)
    } catch {}
    // arriving from a recipe's "Shop this recipe" button: add it and jump straight into shop mode
    const q = new URLSearchParams(window.location.search)
    const rid = q.get('recipe')
    if (rid && recipes.some(r => r.id === rid)) {
      setPicked(p => ({ ...p, [rid]: p[rid] ?? 1 }))
      if (q.get('shop') === '1') setShopOn(true)
      window.history.replaceState(null, '', window.location.pathname)
    }
    setReady(true)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  useEffect(() => {
    if (ready) try { localStorage.setItem('shopping-list', JSON.stringify({ picked, extras, done, pantry })) } catch {}
  }, [picked, extras, done, pantry, ready])

  // what you already have, keyed like the list items
  const have = useMemo(() => {
    const m = new Map<string, number | null>()
    for (const l of pantry) {
      const p = parseIngredient(l); if (!p) continue
      const k = itemKey(p)
      const prev = m.get(k)
      m.set(k, p.qty == null ? (prev ?? null) : (prev ?? 0) + p.qty)
    }
    return m
  }, [pantry])

  const allItems = useMemo(() => buildList(
    recipes.filter(r => picked[r.id]).map(r => ({ recipe: r.title, lines: lines(r.ingredients), scale: picked[r.id] })),
    extras,
  ), [recipes, picked, extras])

  // subtract the pantry: fully covered items drop off, partly covered ones show only what's missing
  const { items, covered } = useMemo(() => {
    const need: typeof allItems = []; const cov: string[] = []
    for (const i of allItems) {
      if (!have.has(i.key)) { need.push(i); continue }
      const h = have.get(i.key)
      if (h == null || i.qty == null) { cov.push(i.name); continue }
      if (h >= i.qty - 1e-9) cov.push(i.name)
      else need.push({ ...i, qty: i.qty - h })
    }
    return { items: need, covered: cov }
  }, [allItems, have])

  const grouped = AISLE_ORDER.map(a => ({ aisle: a, rows: items.filter(i => i.aisle === a) })).filter(g => g.rows.length)
  const label = (i: typeof items[number]) => [fmtQty(i.qty), i.unit, i.name].filter(Boolean).join(' ')
  const remaining = items.filter(i => !done[i.key])

  const copy = () => navigator.clipboard?.writeText(remaining.map(label).join('\n'))

  // Shop mode: step through the list one item at a time against a chosen store
  const [shopOn, setShopOn] = useState(false)
  const [storeIdx, setStoreIdx] = useState(0)
  useEffect(() => { try { const n = Number(localStorage.getItem('shop-store')); if (n >= 0 && n < STORES.length) setStoreIdx(n) } catch {} }, [])
  const queue = AISLE_ORDER.flatMap(a => items.filter(i => i.aisle === a)).filter(i => !done[i.key])
  const cur = queue[0]
  const store = STORES[storeIdx]

  const [ordering, setOrdering] = useState(false)
  const [orderMsg, setOrderMsg] = useState('')
  const orderOnInstacart = async () => {
    setOrdering(true); setOrderMsg('')
    // open the tab synchronously so mobile browsers don't treat it as a blocked popup
    const tab = window.open('', '_blank')
    try {
      const res = await fetch('/api/instacart/list', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ items: remaining.map(i => ({ name: i.name, qty: i.qty, unit: i.unit })) }),
      })
      const j = await res.json().catch(() => ({}))
      if (res.ok && j.url) { if (tab) tab.location.href = j.url; else window.location.href = j.url; return }
      tab?.close()
      setOrderMsg(j.error === 'not-configured'
        ? 'Instacart ordering is not switched on yet (the site needs an Instacart API key).'
        : (j.error || 'Something went wrong.'))
    } catch { tab?.close(); setOrderMsg('Could not reach the server.') }
    finally { setOrdering(false) }
  }

  return (
    <div style={{ display: 'grid', gap: 16, fontFamily: 'Inter, sans-serif', color: '#f0e8d8' }}>
      <div style={card}>
        <h2 style={{ fontSize: 16, fontWeight: 700, margin: '0 0 10px' }}>🥫 What I have ({pantry.length})</h2>
        <p style={{ color: '#b8986c', fontSize: 13, margin: '0 0 10px' }}>Add what&apos;s in your kitchen. Anything you already have is taken off the list below.</p>
        <form onSubmit={e => { e.preventDefault(); const v = pdraft.trim(); if (v) { setPantry(x => [...x, v]); setPdraft('') } }} style={{ display: 'flex', gap: 8 }}>
          <input value={pdraft} onChange={e => setPdraft(e.target.value)} placeholder="e.g. 2 cups flour, 6 eggs, milk" maxLength={120}
            style={{ flex: 1, background: '#0e0a08', border: '1px solid rgba(200,155,60,0.3)', borderRadius: 6, color: '#f0e8d8', padding: '10px 12px', fontSize: 16 }} />
          <button style={btn} type="submit">Add</button>
        </form>
        {pantry.length > 0 && (
          <div style={{ marginTop: 10, display: 'flex', flexWrap: 'wrap', gap: 6 }}>
            {pantry.map((x, i) => (
              <button key={i} style={{ ...btn, fontSize: 12 }} onClick={() => setPantry(p => p.filter((_, j) => j !== i))} aria-label={`Used up ${x}`}>{x} ✕</button>
            ))}
          </div>
        )}
      </div>

      <div style={card}>
        <h2 style={{ fontSize: 16, fontWeight: 700, margin: '0 0 10px' }}>1. Pick recipes</h2>
        {recipes.length === 0 && <p style={{ color: '#b8986c', fontSize: 14 }}>No recipes yet. Add some on the Food page, or just type items below.</p>}
        {recipes.length > 8 && (
          <input value={search} onChange={e => setSearch(e.target.value)} placeholder={`Search ${recipes.length} recipes…`} aria-label="Search recipes"
            style={{ width: '100%', boxSizing: 'border-box', marginBottom: 10, background: '#0e0a08', border: '1px solid rgba(200,155,60,0.3)', borderRadius: 6, color: '#f0e8d8', padding: '10px 12px', fontSize: 16 }} />
        )}
        <div style={{ display: 'grid', gap: 8, maxHeight: 420, overflowY: 'auto' }}>
          {recipes.filter(r => picked[r.id] || !search.trim() || r.title.toLowerCase().includes(search.trim().toLowerCase())).map(r => (
            <div key={r.id} style={{ display: 'flex', alignItems: 'center', gap: 10, minHeight: 40 }}>
              <input type="checkbox" id={`r-${r.id}`} checked={!!picked[r.id]} style={{ width: 20, height: 20 }}
                onChange={e => setPicked(p => { const n = { ...p }; if (e.target.checked) n[r.id] = 1; else delete n[r.id]; return n })} />
              <label htmlFor={`r-${r.id}`} style={{ flex: 1, fontSize: 14 }}>{r.title}</label>
              {picked[r.id] ? (
                <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  <button style={btn} aria-label="Fewer batches" onClick={() => setPicked(p => ({ ...p, [r.id]: Math.max(1, p[r.id] - 1) }))}>−</button>
                  <span style={{ fontSize: 13, minWidth: 28, textAlign: 'center' }}>×{picked[r.id]}</span>
                  <button style={btn} aria-label="More batches" onClick={() => setPicked(p => ({ ...p, [r.id]: Math.min(10, p[r.id] + 1) }))}>+</button>
                </span>
              ) : null}
            </div>
          ))}
        </div>
      </div>

      <div style={card}>
        <h2 style={{ fontSize: 16, fontWeight: 700, margin: '0 0 10px' }}>2. Add anything else</h2>
        <form onSubmit={e => { e.preventDefault(); const v = draft.trim(); if (v) { setExtras(x => [...x, v]); setDraft('') } }} style={{ display: 'flex', gap: 8 }}>
          <input value={draft} onChange={e => setDraft(e.target.value)} placeholder="e.g. 2 lb chicken thighs" maxLength={120}
            style={{ flex: 1, background: '#0e0a08', border: '1px solid rgba(200,155,60,0.3)', borderRadius: 6, color: '#f0e8d8', padding: '10px 12px', fontSize: 16 }} />
          <button style={btn} type="submit">Add</button>
        </form>
        {extras.length > 0 && (
          <div style={{ marginTop: 10, display: 'flex', flexWrap: 'wrap', gap: 6 }}>
            {extras.map((x, i) => (
              <button key={i} style={{ ...btn, fontSize: 12 }} onClick={() => setExtras(e => e.filter((_, j) => j !== i))} aria-label={`Remove ${x}`}>{x} ✕</button>
            ))}
          </div>
        )}
      </div>

      {shopOn && (
        <div style={{ ...card, border: '1px solid rgba(200,155,60,0.7)' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, marginBottom: 12, flexWrap: 'wrap' }}>
            <h2 style={{ fontSize: 16, fontWeight: 700, margin: 0 }}>🛍 Shop mode</h2>
            <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
              {STORES.map((s, i) => (
                <button key={s.label} style={{ ...btn, ...(i === storeIdx ? { background: gold, color: '#0a0600', fontWeight: 700 } : {}) }}
                  onClick={() => { setStoreIdx(i); try { localStorage.setItem('shop-store', String(i)) } catch {} }}>{s.label}</button>
              ))}
              <button style={btn} onClick={() => setShopOn(false)} aria-label="Close shop mode">✕</button>
            </div>
          </div>
          {cur ? (
            <div style={{ textAlign: 'center', padding: '8px 0' }}>
              <div style={{ fontSize: 12, color: '#7a5e3c', marginBottom: 6 }}>{queue.length} left · {cur.aisle}</div>
              <div style={{ fontSize: 24, fontWeight: 700, marginBottom: 16 }}>{label(cur)}</div>
              <a href={store.url(cur.name)} target="_blank" rel="noopener noreferrer"
                style={{ ...btn, display: 'inline-block', textDecoration: 'none', background: gold, color: '#0a0600', fontWeight: 700, fontSize: 16, padding: '14px 22px' }}>
                Find in {store.label} ↗
              </a>
              <div style={{ display: 'flex', gap: 10, justifyContent: 'center', marginTop: 16 }}>
                <button style={{ ...btn, padding: '12px 20px', fontSize: 15 }} onClick={() => setDone(d => ({ ...d, [cur.key]: true }))}>✓ Added to cart</button>
                <button style={{ ...btn, padding: '12px 20px', fontSize: 15 }} onClick={() => setDone(d => ({ ...d, [cur.key]: true }))}>Skip</button>
              </div>
            </div>
          ) : (
            <p style={{ textAlign: 'center', fontSize: 15, margin: '12px 0' }}>🎉 That&apos;s everything. Open your {store.label} cart and check out.</p>
          )}
        </div>
      )}

      <div style={card}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8, marginBottom: 10 }}>
          <h2 style={{ fontSize: 16, fontWeight: 700, margin: 0 }}>3. Your list ({remaining.length} left)</h2>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button style={{ ...btn, background: gold, color: '#0a0600', fontWeight: 700 }} onClick={() => setShopOn(true)} disabled={!remaining.length}>🛍 Shop mode</button>
            <button style={btn} onClick={orderOnInstacart} disabled={!remaining.length || ordering}>
              {ordering ? 'Sending…' : '🛒 Order on Instacart'}
            </button>
            <button style={btn} onClick={copy} disabled={!remaining.length}>Copy</button>
            <button style={btn} onClick={() => { setPicked({}); setExtras([]); setDone({}) }}>Clear</button>
          </div>
        </div>
        {orderMsg && <p role="alert" style={{ color: '#e07a5f', fontSize: 13, margin: '0 0 10px' }}>{orderMsg}</p>}
        {grouped.length === 0 && <p style={{ color: '#b8986c', fontSize: 14 }}>{covered.length ? 'You already have everything you need.' : 'Pick a recipe or add an item to start your list.'}</p>}
        {covered.length > 0 && <p style={{ color: '#7a5e3c', fontSize: 12, margin: '0 0 10px' }}>Already in your kitchen: {covered.join(', ')}</p>}
        {grouped.map(g => (
          <div key={g.aisle} style={{ marginBottom: 14 }}>
            <div style={{ fontFamily: "'Press Start 2P', monospace", fontSize: 8, color: '#7a5a20', marginBottom: 8 }}>{g.aisle.toUpperCase()}</div>
            {g.rows.map(i => (
              <div key={i.key} style={{ display: 'flex', alignItems: 'center', gap: 10, minHeight: 40, borderBottom: '1px solid rgba(200,155,60,0.08)' }}>
                <input type="checkbox" checked={!!done[i.key]} style={{ width: 20, height: 20 }} aria-label={`Got ${i.name}`}
                  onChange={e => setDone(d => ({ ...d, [i.key]: e.target.checked }))} />
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontSize: 14, textDecoration: done[i.key] ? 'line-through' : 'none', opacity: done[i.key] ? 0.5 : 1 }}>{label(i)}</div>
                  <div style={{ fontSize: 11, color: '#7a5e3c' }}>{i.from.join(' · ')}</div>
                </div>
                <div style={{ display: 'flex', gap: 6 }}>
                  {STORES.map(s => (
                    <a key={s.label} href={s.url(i.name)} target="_blank" rel="noopener noreferrer" style={{ fontSize: 11, color: gold, textDecoration: 'underline' }}>{s.label}</a>
                  ))}
                </div>
              </div>
            ))}
          </div>
        ))}
      </div>
    </div>
  )
}
