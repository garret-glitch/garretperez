'use client'
import { useEffect, useMemo, useState } from 'react'
import { AISLE_ORDER, STORES, buildList, fmtQty, itemKey, parseIngredient } from '@/lib/shopping-list'

type Recipe = { id: string; title: string; ingredients: string; instructions: string; category: string }
type Tab = 'recipes' | 'pantry' | 'list' | 'shop'

const gold = '#c89b3c'
const card: React.CSSProperties = { background: '#16120e', border: '1px solid rgba(200,155,60,0.24)', borderRadius: 10, padding: 16 }
const btn: React.CSSProperties = {
  background: 'rgba(200,155,60,0.1)', border: '1px solid rgba(200,155,60,0.4)', color: gold,
  borderRadius: 6, padding: '8px 12px', fontSize: 13, cursor: 'pointer', fontFamily: 'Inter, sans-serif',
}
const primary: React.CSSProperties = { ...btn, background: gold, color: '#0a0600', fontWeight: 700, border: `1px solid ${gold}` }
const field: React.CSSProperties = {
  flex: 1, minWidth: 0, background: '#0e0a08', border: '1px solid rgba(200,155,60,0.3)', borderRadius: 6,
  color: '#f0e8d8', padding: '10px 12px', fontSize: 16, fontFamily: 'Inter, sans-serif',
}

const STAPLES = ['salt', 'black pepper', 'olive oil', 'vegetable oil', 'butter', 'flour', 'sugar', 'brown sugar', 'garlic', 'onion',
  'rice', 'eggs', 'milk', 'baking powder', 'baking soda', 'vanilla extract', 'soy sauce', 'chicken broth', 'garlic powder',
  'onion powder', 'paprika', 'cumin', 'chili powder', 'oregano', 'cornstarch', 'vinegar']

function stepsOf(ins: string): string[] {
  return ins.split('\n').map(l => l.replace(/^\d+\.\s*/, '').trim()).filter(Boolean)
}

function lines(ing: string): string[] {
  try { const j = JSON.parse(ing); if (Array.isArray(j)) return j.map(String) } catch {}
  return ing.split('\n').filter(Boolean)
}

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
  const [pinned, setPinned] = useState<Record<string, boolean>>({})   // recipes opened by click (stay open)
  const [hoverId, setHoverId] = useState<string | null>(null)           // recipe being hovered (opens temporarily)
  const [focusId, setFocusId] = useState<string | null>(null)   // recipe to scroll to + highlight (Surprise me)
  useEffect(() => {
    if (!focusId) return
    document.getElementById(`row-${focusId}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' })
    const t = setTimeout(() => setFocusId(null), 2500)
    return () => clearTimeout(t)
  }, [focusId])

  useEffect(() => {
    let start: Tab = 'recipes'
    try {
      const s = JSON.parse(localStorage.getItem('shopping-list') ?? '{}')
      if (s.picked) setPicked(s.picked)
      if (s.extras) setExtras(s.extras)
      if (s.done) setDone(s.done)
      if (s.pantry) setPantry(s.pantry)
      if (Object.keys(s.picked ?? {}).length || (s.extras ?? []).length) start = 'list'
      const n = Number(localStorage.getItem('shop-store')); if (n >= 0 && n < STORES.length) setStoreIdx(n)
    } catch {}
    // arriving from a recipe's "Shop this recipe" button
    const q = new URLSearchParams(window.location.search)
    const rid = q.get('recipe')
    if (rid && recipes.some(r => r.id === rid)) {
      setPicked(p => ({ ...p, [rid]: p[rid] ?? 1 }))
      start = q.get('shop') === '1' ? 'shop' : 'list'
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

  const grouped = AISLE_ORDER.map(a => ({ aisle: a, rows: items.filter(i => i.aisle === a) })).filter(g => g.rows.length)
  const label = (i: typeof items[number]) => [fmtQty(i.qty), i.unit, i.name].filter(Boolean).join(' ')
  const remaining = items.filter(i => !done[i.key])
  const gotCount = items.length - remaining.length
  const pct = items.length ? Math.round((gotCount / items.length) * 100) : 0
  const pickedCount = Object.keys(picked).length
  const store = STORES[storeIdx]
  const queue = grouped.flatMap(g => g.rows).filter(i => !done[i.key])
  const cur = queue[0]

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

  const surprise = () => {
    const pool = recipes.filter(r => !picked[r.id] && (cat === 'All' || r.category === cat))
    const pick = [...pool].sort(() => Math.random() - 0.5).slice(0, 5)
    setPicked(p => { const n = { ...p }; pick.forEach(r => { n[r.id] = 1 }); return n })
    if (pick[0]) { setSearch(''); setFocusId(pick[0].id) }
  }
  const deletePicked = async () => {
    const ids = Object.keys(picked)
    if (!window.confirm(`Permanently delete ${ids.length} recipe(s) from the site for everyone? This cannot be undone.`)) return
    const res = await fetch('/api/recipes', { method: 'DELETE', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ids }) })
    if (res.ok) { setPicked({}); setDone({}); window.location.reload() } else setMsg('Could not delete recipes.')
  }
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
  const orderOnInstacart = async () => {
    setOrdering(true); setMsg('')
    const tabWin = window.open('', '_blank')   // opened synchronously so mobile browsers don't block it
    try {
      const res = await fetch('/api/instacart/list', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ items: remaining.map(i => ({ name: i.name, qty: i.qty, unit: i.unit })) }),
      })
      const j = await res.json().catch(() => ({}))
      if (res.ok && j.url) { if (tabWin) tabWin.location.href = j.url; else window.location.href = j.url; return }
      tabWin?.close()
      setMsg(j.error === 'not-configured'
        ? 'One-tap Instacart checkout is not switched on yet. Use Shop mode instead, or copy/share the list.'
        : (j.error || 'Something went wrong.'))
    } catch { tabWin?.close(); setMsg('Could not reach the server.') }
    finally { setOrdering(false) }
  }

  const tabs: Array<{ id: Tab; label: string; badge?: number }> = [
    { id: 'recipes', label: '🍽 Recipes', badge: pickedCount },
    { id: 'pantry', label: '🥫 Pantry', badge: pantry.length },
    { id: 'list', label: '📝 List', badge: remaining.length },
    { id: 'shop', label: '🛍 Shop' },
  ]
  const chip = (name: string, count: number) => {
    const on = cat === name
    return (
      <button key={name} aria-pressed={on} onClick={() => setCat(name)}
        style={{ ...btn, borderRadius: 999, whiteSpace: 'nowrap', ...(on ? { background: gold, color: '#0a0600', fontWeight: 700 } : {}) }}>
        {name} <span style={{ opacity: 0.7 }}>{count}</span>
      </button>
    )
  }

  return (
    <div style={{ display: 'grid', gap: 14, fontFamily: 'Inter, sans-serif', color: '#f0e8d8' }}>
      {/* tab bar */}
      <div role="tablist" style={{ display: 'grid', gridTemplateColumns: 'repeat(4, minmax(0,1fr))', gap: 6, position: 'sticky', top: 0, zIndex: 5, background: '#0a0600', padding: '6px 0' }}>
        {tabs.map(t => (
          <button key={t.id} role="tab" aria-selected={tab === t.id} onClick={() => setTab(t.id)}
            style={{ ...btn, padding: '12px 4px', fontSize: 13, ...(tab === t.id ? { background: gold, color: '#0a0600', fontWeight: 700 } : {}) }}>
            {t.label}{t.badge ? <span style={{ marginLeft: 4, opacity: 0.8 }}>({t.badge})</span> : null}
          </button>
        ))}
      </div>

      {/* progress strip */}
      {items.length > 0 && (
        <div aria-label={`${gotCount} of ${items.length} items done`}>
          <div style={{ height: 6, borderRadius: 3, background: 'rgba(200,155,60,0.15)', overflow: 'hidden' }}>
            <div style={{ width: `${pct}%`, height: '100%', background: gold, transition: 'width .2s' }} />
          </div>
          <div style={{ fontSize: 12, color: '#b8986c', marginTop: 4 }}>{gotCount} of {items.length} items done · {pickedCount} recipe{pickedCount === 1 ? '' : 's'} planned</div>
        </div>
      )}

      {tab === 'recipes' && (
        <div style={card}>
          <h2 style={{ fontSize: 16, fontWeight: 700, margin: '0 0 10px' }}>Plan your meals</h2>
          {recipes.length === 0 && <p style={{ color: '#b8986c', fontSize: 14 }}>No recipes yet. Add some on the Food page, or type items on the List tab.</p>}
          <div style={{ display: 'flex', gap: 8, marginBottom: 10, flexWrap: 'wrap' }}>
            <input value={search} onChange={e => setSearch(e.target.value)} aria-label="Search recipes" type="search"
              placeholder={`Search ${recipes.length} recipes or ingredients…`} style={field} />
            <button style={btn} onClick={surprise}>🎲 Surprise me (5)</button>
            {pickedCount > 0 && <button style={btn} onClick={() => { setPicked({}); setDone({}) }}>✕ Clear recipes ({pickedCount})</button>}
            {isAdmin && pickedCount > 0 && <button style={{ ...btn, color: '#e07a5f', borderColor: 'rgba(224,122,95,0.5)' }} onClick={deletePicked}>🗑 Delete from site ({pickedCount})</button>}
          </div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginBottom: 12 }}>
            {chip('All', recipes.length)}
            {categories.filter(c => catCounts[c]).map(c => chip(c, catCounts[c]))}
          </div>
          <div style={{ display: 'grid', gap: 4, maxHeight: 520, overflowY: 'auto' }}>
            {shownRecipes.map(r => {
              const pinnedOpen = !!pinned[r.id]
              const isOpen = pinnedOpen || hoverId === r.id
              return (
                <div key={r.id} onMouseEnter={() => setHoverId(r.id)} onMouseLeave={() => setHoverId(h => (h === r.id ? null : h))}
                  style={{ borderBottom: '1px solid rgba(200,155,60,0.08)', borderRadius: 6, background: focusId === r.id ? 'rgba(200,155,60,0.22)' : 'transparent', transition: 'background .4s' }}>
                  <div id={`row-${r.id}`} style={{ display: 'flex', alignItems: 'center', gap: 10, minHeight: 44 }}>
                    <input type="checkbox" aria-label={`Add ${r.title} to my plan`} checked={!!picked[r.id]} style={{ width: 22, height: 22, flexShrink: 0 }}
                      onChange={e => setPicked(p => { const n = { ...p }; if (e.target.checked) n[r.id] = 1; else delete n[r.id]; return n })} />
                    <button type="button" aria-expanded={isOpen} onClick={() => setPinned(p => ({ ...p, [r.id]: !p[r.id] }))}
                      style={{ flex: 1, minWidth: 0, textAlign: 'left', background: 'none', border: 'none', color: 'inherit', fontFamily: 'inherit', fontSize: 14, cursor: 'pointer', padding: '8px 0' }}>
                      {r.title} <span style={{ color: gold, fontSize: 11 }}>{pinnedOpen ? '▾ pinned' : '▸'}</span>
                      <span style={{ display: 'block', fontSize: 11, color: '#7a5e3c' }}>{r.category}</span>
                    </button>
                    {picked[r.id] ? (
                      <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                        <button style={btn} aria-label="Fewer batches" onClick={() => setPicked(p => { const n = { ...p }; if (n[r.id] <= 1) delete n[r.id]; else n[r.id] -= 1; return n })}>−</button>
                        <span style={{ fontSize: 13, minWidth: 28, textAlign: 'center' }}>×{picked[r.id]}</span>
                        <button style={btn} aria-label="More batches" onClick={() => setPicked(p => ({ ...p, [r.id]: Math.min(10, p[r.id] + 1) }))}>+</button>
                      </span>
                    ) : null}
                  </div>
                  {isOpen && (
                    <div style={{ padding: '2px 6px 14px 32px', fontSize: 13, color: '#d8ccb4', lineHeight: 1.6 }}>
                      <div style={{ color: gold, fontSize: 12, margin: '4px 0' }}>INGREDIENTS</div>
                      <div style={{ marginBottom: 10 }}>{lines(r.ingredients).join(' · ')}</div>
                      <div style={{ color: gold, fontSize: 12, margin: '4px 0' }}>HOW TO COOK IT</div>
                      <ol style={{ margin: 0, paddingLeft: 20, display: 'grid', gap: 6 }}>
                        {stepsOf(r.instructions).map((s, i) => <li key={i}>{s}</li>)}
                      </ol>
                      {!picked[r.id] && (
                        <button style={{ ...btn, marginTop: 10 }} onClick={() => setPicked(p => ({ ...p, [r.id]: 1 }))}>+ Add to my plan</button>
                      )}
                    </div>
                  )}
                </div>
              )
            })}
            {recipes.length > 0 && shownRecipes.length === 0 && <p style={{ color: '#b8986c', fontSize: 14 }}>No recipes match.</p>}
          </div>
          {pickedCount > 0 && <button style={{ ...primary, marginTop: 14, width: '100%', padding: 14 }} onClick={() => setTab('list')}>See my list ({remaining.length} items) →</button>}
        </div>
      )}

      {tab === 'pantry' && (
        <div style={card}>
          <h2 style={{ fontSize: 16, fontWeight: 700, margin: '0 0 6px' }}>What I have</h2>
          <p style={{ color: '#b8986c', fontSize: 13, margin: '0 0 10px' }}>Anything here comes off your list. A plain name (&quot;olive oil&quot;) covers any amount; an amount (&quot;2 cups flour&quot;) only covers that much.</p>
          <form onSubmit={e => { e.preventDefault(); const v = pdraft.trim(); if (v) { setPantry(x => [...x, v]); setPdraft('') } }} style={{ display: 'flex', gap: 8 }}>
            <input value={pdraft} onChange={e => setPdraft(e.target.value)} placeholder="e.g. 2 cups flour, eggs, milk" maxLength={120} style={field} />
            <button style={btn} type="submit">Add</button>
          </form>
          <div style={{ fontSize: 12, color: '#7a5e3c', margin: '14px 0 6px' }}>Tap the staples you always keep:</div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
            {STAPLES.map(s => {
              const on = pantry.includes(s)
              return (
                <button key={s} aria-pressed={on} style={{ ...btn, fontSize: 12, borderRadius: 999, ...(on ? { background: gold, color: '#0a0600', fontWeight: 700 } : {}) }}
                  onClick={() => setPantry(p => (p.includes(s) ? p.filter(x => x !== s) : [...p, s]))}>{on ? '✓ ' : ''}{s}</button>
              )
            })}
          </div>
          {pantry.filter(x => !STAPLES.includes(x)).length > 0 && (
            <>
              <div style={{ fontSize: 12, color: '#7a5e3c', margin: '14px 0 6px' }}>Your items (tap to remove):</div>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                {pantry.map((x, i) => STAPLES.includes(x) ? null : (
                  <button key={i} style={{ ...btn, fontSize: 12 }} onClick={() => setPantry(p => p.filter((_, j) => j !== i))} aria-label={`Used up ${x}`}>{x} ✕</button>
                ))}
              </div>
            </>
          )}
        </div>
      )}

      {tab === 'list' && (
        <div style={card}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8, marginBottom: 12 }}>
            <h2 style={{ fontSize: 16, fontWeight: 700, margin: 0 }}>Your list ({remaining.length} left)</h2>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <button style={primary} onClick={() => setTab('shop')} disabled={!remaining.length}>🛍 Start shopping</button>
              <button style={btn} onClick={orderOnInstacart} disabled={!remaining.length || ordering}>{ordering ? 'Sending…' : '🛒 Instacart'}</button>
              <button style={btn} onClick={share} disabled={!remaining.length}>Share</button>
              <button style={btn} onClick={() => window.print()} disabled={!remaining.length}>Print</button>
              <button style={btn} onClick={clearAll}>Clear</button>
            </div>
          </div>
          <form onSubmit={e => { e.preventDefault(); addExtra(draft); setDraft('') }} style={{ display: 'flex', gap: 8, marginBottom: 12 }}>
            <input value={draft} onChange={e => setDraft(e.target.value)} placeholder="Add anything: 2 lb chicken thighs, paper towels…" maxLength={120} style={field} />
            <button style={btn} type="submit">Add</button>
          </form>
          {extras.length > 0 && (
            <div style={{ marginBottom: 12, display: 'flex', flexWrap: 'wrap', gap: 6 }}>
              {extras.map((x, i) => (
                <button key={i} style={{ ...btn, fontSize: 12 }} onClick={() => setExtras(e => e.filter((_, j) => j !== i))} aria-label={`Remove ${x}`}>{x} ✕</button>
              ))}
            </div>
          )}
          {msg && <p role="alert" style={{ color: '#e0a05f', fontSize: 13, margin: '0 0 10px' }}>{msg}</p>}
          {grouped.length === 0 && (
            <p style={{ color: '#b8986c', fontSize: 14 }}>
              {covered.length ? 'You already have everything you need.' : 'Nothing yet. Pick recipes on the Recipes tab or add an item above.'}
            </p>
          )}
          {covered.length > 0 && <p style={{ color: '#7a5e3c', fontSize: 12, margin: '0 0 10px' }}>Already in your kitchen: {covered.join(', ')}</p>}
          {grouped.map(g => (
            <div key={g.aisle} style={{ marginBottom: 14 }}>
              <div style={{ fontFamily: "'Press Start 2P', monospace", fontSize: 8, color: '#7a5a20', marginBottom: 8 }}>{g.aisle.toUpperCase()}</div>
              {g.rows.map(i => (
                <div key={i.key} style={{ display: 'flex', alignItems: 'center', gap: 10, minHeight: 44, borderBottom: '1px solid rgba(200,155,60,0.08)' }}>
                  <input type="checkbox" checked={!!done[i.key]} style={{ width: 22, height: 22 }} aria-label={`Got ${i.name}`}
                    onChange={e => setDone(d => ({ ...d, [i.key]: e.target.checked }))} />
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontSize: 14, textDecoration: done[i.key] ? 'line-through' : 'none', opacity: done[i.key] ? 0.5 : 1 }}>{label(i)}</div>
                    <div style={{ fontSize: 11, color: '#7a5e3c' }}>{i.from.join(' · ')}</div>
                  </div>
                  <button style={{ ...btn, fontSize: 11, padding: '6px 8px' }} onClick={() => haveIt(i.name)} aria-label={`I already have ${i.name}`}>Have it</button>
                </div>
              ))}
            </div>
          ))}
        </div>
      )}

      {tab === 'shop' && (
        <div style={{ ...card, border: '1px solid rgba(200,155,60,0.7)' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, marginBottom: 12, flexWrap: 'wrap' }}>
            <h2 style={{ fontSize: 16, fontWeight: 700, margin: 0 }}>Shop mode</h2>
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
              {STORES.map((s, i) => (
                <button key={s.label} style={{ ...btn, ...(i === storeIdx ? { background: gold, color: '#0a0600', fontWeight: 700 } : {}) }}
                  onClick={() => { setStoreIdx(i); try { localStorage.setItem('shop-store', String(i)) } catch {} }}>{s.label}</button>
              ))}
            </div>
          </div>
          {cur ? (
            <div style={{ textAlign: 'center', padding: '8px 0' }}>
              <div style={{ fontSize: 12, color: '#7a5e3c', marginBottom: 6 }}>{queue.length} left · {cur.aisle}</div>
              <div style={{ fontSize: 24, fontWeight: 700, marginBottom: 6 }}>{label(cur)}</div>
              <div style={{ fontSize: 12, color: '#7a5e3c', marginBottom: 16 }}>{cur.from.join(' · ')}</div>
              <a href={store.url(cur.name)} target="_blank" rel="noopener noreferrer"
                style={{ ...primary, display: 'inline-block', textDecoration: 'none', fontSize: 16, padding: '14px 22px' }}>
                Find in {store.label} ↗
              </a>
              <div style={{ display: 'flex', gap: 10, justifyContent: 'center', marginTop: 16, flexWrap: 'wrap' }}>
                <button style={{ ...btn, padding: '12px 20px', fontSize: 15 }} onClick={() => setDone(d => ({ ...d, [cur.key]: true }))}>✓ Added to cart</button>
                <button style={{ ...btn, padding: '12px 20px', fontSize: 15 }} onClick={() => { haveIt(cur.name); setDone(d => ({ ...d, [cur.key]: true })) }}>I have it</button>
                <button style={{ ...btn, padding: '12px 20px', fontSize: 15 }} onClick={() => setDone(d => ({ ...d, [cur.key]: true }))}>Skip</button>
              </div>
            </div>
          ) : (
            <p style={{ textAlign: 'center', fontSize: 15, margin: '12px 0' }}>
              {items.length ? <>🎉 That&apos;s everything. Open your {store.label} cart and check out.</> : 'Your list is empty. Plan some meals first.'}
            </p>
          )}
          {gotCount > 0 && <div style={{ textAlign: 'center', marginTop: 10 }}><button style={{ ...btn, fontSize: 12 }} onClick={() => setDone({})}>Undo all checkmarks</button></div>}
        </div>
      )}
    </div>
  )
}
