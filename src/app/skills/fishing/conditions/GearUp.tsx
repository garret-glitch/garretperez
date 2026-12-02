'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'

const F = "'Press Start 2P', monospace"
const STORE = 'fish-gear-checks'

interface Props {
  kind: 'salt' | 'fresh'
  lat: number
  lon: number
  tideStation?: string
  tideName?: string
}

interface Item { icon: string; label: string; sub?: string; href: string; external?: boolean }

export default function GearUp({ kind, lat, lon, tideStation, tideName }: Props) {
  const salt = kind === 'salt'

  const links: Item[] = [
    { icon: '🎫', label: 'Fishing license', sub: 'Texas Parks & Wildlife', href: 'https://tpwd.texas.gov/licenses/', external: true },
    { icon: '📖', label: 'Size & bag limits', sub: 'Outdoor Annual', href: 'https://tpwd.texas.gov/regulations/outdoor-annual/fishing/', external: true },
    ...(salt && tideStation
      ? [{ icon: '🌊', label: 'Tide chart', sub: tideName ?? 'NOAA', href: `https://tidesandcurrents.noaa.gov/noaatidepredictions.html?id=${tideStation}`, external: true }]
      : []),
    { icon: '⛅', label: 'Full weather forecast', sub: 'National Weather Service', href: `https://forecast.weather.gov/MapClick.php?lat=${lat}&lon=${lon}`, external: true },
    { icon: '📍', label: 'Favorite spots', sub: 'Where to go', href: '#fishing-spots' },
    { icon: '⚓', label: 'Tackle box', sub: 'Rods, reels, lures', href: '#tackle-box' },
    { icon: '🐟', label: 'Log your catch', sub: 'Earn Fishing XP', href: '#catch-log' },
  ]

  const checklist = [
    'Rod and reel',
    'Line, plus a spare',
    'Hooks, weights and lures',
    salt ? 'Bait (shrimp, mullet or soft plastics)' : 'Bait (worms, minnows or soft plastics)',
    ...(salt ? [] : ['Bobbers']),
    'Pliers or dehooker',
    'Net or stringer',
    'Cooler with ice',
    'Sunscreen and water',
    'License on your phone',
    'Phone charged',
  ]

  const [checked, setChecked] = useState<string[]>([])
  const [missing, setMissing] = useState<string[]>([])
  useEffect(() => {
    try {
      const raw = localStorage.getItem(STORE)
      if (raw) setChecked(JSON.parse(raw))
    } catch {}
    // Hide jump links to sections that are hidden on this page (e.g. the tackle box for guests).
    setMissing(links.filter(l => l.href.startsWith('#') && !document.getElementById(l.href.slice(1))).map(l => l.href))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  function toggle(item: string) {
    setChecked(prev => {
      const next = prev.includes(item) ? prev.filter(i => i !== item) : [...prev, item]
      try { localStorage.setItem(STORE, JSON.stringify(next)) } catch {}
      return next
    })
  }

  const packed = checklist.filter(i => checked.includes(i)).length

  const linkStyle: React.CSSProperties = {
    display: 'flex', alignItems: 'center', gap: 8, textDecoration: 'none', padding: '5px 8px', borderRadius: 8,
    border: '1px solid var(--border-dim)', background: 'rgba(0,0,0,0.18)', minWidth: 0,
  }

  const inner = (it: Item) => (
    <>
      <span aria-hidden style={{ fontSize: 15 }}>{it.icon}</span>
      <span className="body-text" style={{ fontSize: 12, color: 'var(--text-1)', lineHeight: 1.3, minWidth: 0 }}>
        {it.label}{it.external ? ' ↗' : ''}
      </span>
    </>
  )

  return (
    <div id="gear" style={{ minWidth: 0, scrollMarginTop: 80 }}>
      <div style={{ fontFamily: F, fontSize: 8, color: 'var(--gold)', marginBottom: 10, lineHeight: 1.6 }}>🎒 GEAR UP</div>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 128px), 1fr))', gap: 6 }}>
        {links.filter(it => !missing.includes(it.href)).map(it => it.external ? (
          <a key={it.label} href={it.href} target="_blank" rel="noopener noreferrer" title={it.sub} style={linkStyle}>{inner(it)}</a>
        ) : (
          <a key={it.label} href={it.href} title={it.sub} style={linkStyle}>{inner(it)}</a>
        ))}
        <Link href="/skills/travel#adv-roller" title="Roll a fishing quest" style={linkStyle}>
          {inner({ icon: '🧭', label: 'Make it an adventure', sub: 'Roll a fishing quest', href: '' })}
        </Link>
      </div>

      <div style={{ fontFamily: F, fontSize: 7, color: 'var(--text-3)', margin: '14px 0 8px', lineHeight: 1.6 }}>
        PACKED {packed}/{checklist.length}
      </div>
      <ul style={{ margin: 0, padding: 0, display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 125px), 1fr))', gap: '4px 10px' }}>
        {checklist.map(item => {
          const on = checked.includes(item)
          return (
            <li key={item} style={{ listStyle: 'none' }}>
              <label className="body-text" style={{
                display: 'flex', gap: 8, alignItems: 'flex-start', cursor: 'pointer', fontSize: 12, lineHeight: 1.45,
                color: on ? 'var(--text-3)' : 'var(--text-2)', textDecoration: on ? 'line-through' : 'none',
              }}>
                <input type="checkbox" checked={on} onChange={() => toggle(item)} style={{ marginTop: 3 }} />
                <span>{item}</span>
              </label>
            </li>
          )
        })}
      </ul>
    </div>
  )
}
