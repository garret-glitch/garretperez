'use client'
import { useEffect, useRef, useState } from 'react'

/** Search box + filter for the server-rendered recipe cards. Cards carry data-search (lowercased text). */
export default function RecipeSearch({ children, total }: { children: React.ReactNode; total: number }) {
  const box = useRef<HTMLDivElement>(null)
  const [q, setQ] = useState('')
  const [shown, setShown] = useState(total)

  useEffect(() => {
    const terms = q.toLowerCase().split(/\s+/).filter(Boolean)
    let n = 0
    box.current?.querySelectorAll<HTMLElement>('[data-search]').forEach(el => {
      const hay = el.dataset.search ?? ''
      const ok = terms.every(t => hay.includes(t))
      el.style.display = ok ? '' : 'none'
      if (ok) n++
    })
    setShown(n)
  }, [q])

  return (
    <div>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 14, flexWrap: 'wrap' }}>
        <input
          type="search" value={q} onChange={e => setQ(e.target.value)} aria-label="Search recipes"
          placeholder={`Search ${total} recipes — try "chicken", "tacos" or an ingredient`}
          style={{
            flex: 1, minWidth: 220, background: '#0e0a08', border: '1px solid rgba(200,155,60,0.3)', borderRadius: 8,
            color: '#f0e8d8', padding: '12px 14px', fontSize: 16, fontFamily: 'Inter, sans-serif',
          }}
        />
        {q.trim() && (
          <span style={{ fontFamily: 'Inter, sans-serif', fontSize: 13, color: '#b8986c' }}>{shown} of {total}</span>
        )}
      </div>
      <div ref={box} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>{children}</div>
      {q.trim() && shown === 0 && (
        <p style={{ fontFamily: 'Inter, sans-serif', fontSize: 14, color: '#7a5e3c', textAlign: 'center', padding: 20 }}>
          No recipes match &ldquo;{q}&rdquo;.
        </p>
      )}
    </div>
  )
}
