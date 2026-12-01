'use client'
import { useEffect, useRef, useState } from 'react'

/**
 * Search box + category chips for the server-rendered recipe cards.
 * Cards carry data-search (lowercased text) and data-cat (category name).
 */
export default function RecipeSearch({ children, total, categories }: {
  children: React.ReactNode
  total: number
  categories: Array<{ name: string; count: number }>
}) {
  const box = useRef<HTMLDivElement>(null)
  const [q, setQ] = useState('')
  const [cat, setCat] = useState('All')
  const [shown, setShown] = useState(total)

  useEffect(() => {
    const terms = q.toLowerCase().split(/\s+/).filter(Boolean)
    let n = 0
    box.current?.querySelectorAll<HTMLElement>('[data-search]').forEach(el => {
      const ok = (cat === 'All' || el.dataset.cat === cat) && terms.every(t => (el.dataset.search ?? '').includes(t))
      el.style.display = ok ? '' : 'none'
      if (ok) n++
    })
    setShown(n)
  }, [q, cat])

  const filtering = q.trim() !== '' || cat !== 'All'
  const chip = (name: string, count: number) => {
    const on = cat === name
    return (
      <button
        key={name} onClick={() => setCat(name)} aria-pressed={on}
        style={{
          padding: '7px 12px', borderRadius: 999, fontSize: 13, fontFamily: 'Inter, sans-serif', cursor: 'pointer',
          background: on ? '#c89b3c' : 'rgba(200,155,60,0.08)', color: on ? '#0a0600' : '#b8986c',
          border: `1px solid ${on ? '#c89b3c' : 'rgba(200,155,60,0.3)'}`, fontWeight: on ? 700 : 500, whiteSpace: 'nowrap',
        }}
      >
        {name} <span style={{ opacity: 0.7 }}>{count}</span>
      </button>
    )
  }

  return (
    <div>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 12, flexWrap: 'wrap' }}>
        <input
          type="search" value={q} onChange={e => setQ(e.target.value)} aria-label="Search recipes"
          placeholder={`Search ${total} recipes — try "chicken", "tacos" or an ingredient`}
          style={{
            flex: 1, minWidth: 220, background: '#0e0a08', border: '1px solid rgba(200,155,60,0.3)', borderRadius: 8,
            color: '#f0e8d8', padding: '12px 14px', fontSize: 16, fontFamily: 'Inter, sans-serif',
          }}
        />
        {filtering && (
          <span style={{ fontFamily: 'Inter, sans-serif', fontSize: 13, color: '#b8986c' }}>{shown} of {total}</span>
        )}
      </div>
      <div role="group" aria-label="Recipe categories" style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginBottom: 16 }}>
        {chip('All', total)}
        {categories.map(c => chip(c.name, c.count))}
      </div>
      <div ref={box} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>{children}</div>
      {filtering && shown === 0 && (
        <p style={{ fontFamily: 'Inter, sans-serif', fontSize: 14, color: '#7a5e3c', textAlign: 'center', padding: 20 }}>
          No recipes match{q.trim() ? <> &ldquo;{q}&rdquo;</> : null}{cat !== 'All' ? <> in {cat}</> : null}.
        </p>
      )}
    </div>
  )
}
