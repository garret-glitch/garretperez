'use client'

import { useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import type { Adventure } from '@/lib/adventures'
import { packFor } from '@/lib/adventure-pack'

const HEAD: React.CSSProperties = { fontFamily: "'Press Start 2P', monospace" }

/**
 * "Pack for me" list for an adventure. With a storageKey the items become a checklist saved on this
 * device (so it keeps working offline); without one it is a plain preview list.
 */
export default function PackList({
  adv, date, storageKey, defaultOpen = false,
}: { adv: Adventure; date: string; storageKey?: string; defaultOpen?: boolean }) {
  const pack = useMemo(() => packFor(adv, date), [adv, date])
  const all = useMemo(() => [...pack.main, ...pack.extra], [pack])
  const [checked, setChecked] = useState<string[]>([])

  useEffect(() => {
    if (!storageKey) return
    try {
      const raw = localStorage.getItem(storageKey)
      if (raw) setChecked(JSON.parse(raw))
    } catch {}
  }, [storageKey])

  function toggle(item: string) {
    setChecked(prev => {
      const next = prev.includes(item) ? prev.filter(i => i !== item) : [...prev, item]
      if (storageKey) { try { localStorage.setItem(storageKey, JSON.stringify(next)) } catch {} }
      return next
    })
  }

  const done = all.filter(i => checked.includes(i)).length

  const row = (item: string) => (
    <li key={item} style={{ listStyle: 'none' }}>
      {storageKey ? (
        <label className="body-text" style={{
          display: 'flex', gap: 8, alignItems: 'flex-start', fontSize: 12, lineHeight: 1.5, cursor: 'pointer',
          color: checked.includes(item) ? 'var(--text-3)' : 'var(--text-1)',
          textDecoration: checked.includes(item) ? 'line-through' : 'none',
        }}>
          <input type="checkbox" checked={checked.includes(item)} onChange={() => toggle(item)} style={{ marginTop: 3 }} />
          <span>{item}</span>
        </label>
      ) : (
        <span className="body-text" style={{ display: 'flex', gap: 8, fontSize: 12, lineHeight: 1.5, color: 'var(--text-2)' }}>
          <span aria-hidden>▫</span><span>{item}</span>
        </span>
      )}
    </li>
  )

  return (
    <details open={defaultOpen} style={{ marginTop: 10, borderRadius: 8, border: '1px solid var(--border)' }}>
      <summary className="body-text" style={{ cursor: 'pointer', padding: '8px 10px', fontSize: 12, color: 'var(--gold)' }}>
        🎒 Pack for me ({storageKey ? `${done}/${all.length} packed` : `${all.length} items`})
      </summary>
      <div style={{ padding: '2px 12px 12px' }}>
        <ul style={{ margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: 4 }}>
          {pack.main.map(row)}
        </ul>
        {pack.extra.length > 0 && (
          <>
            <div style={{ ...HEAD, fontSize: 6, color: 'var(--text-3)', margin: '10px 0 6px' }}>FOR THIS DAY</div>
            <ul style={{ margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: 4 }}>
              {pack.extra.map(row)}
            </ul>
          </>
        )}
        {pack.fishingLink && (
          <Link href="/skills/fishing#gear" className="body-text" style={{ display: 'inline-block', marginTop: 10, fontSize: 12, color: 'var(--gold)' }}>
            🎣 Full fishing gear checklist →
          </Link>
        )}
        {storageKey && done > 0 && (
          <button
            type="button"
            className="body-text"
            onClick={() => { setChecked([]); try { localStorage.removeItem(storageKey) } catch {} }}
            style={{ display: 'block', marginTop: 8, fontSize: 11, color: 'var(--text-3)', background: 'none', border: 'none', cursor: 'pointer', padding: 0 }}
          >
            Unpack everything
          </button>
        )}
      </div>
    </details>
  )
}
