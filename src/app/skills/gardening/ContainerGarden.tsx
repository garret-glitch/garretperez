// Server component: container garden — pot inventory + live NWS forecast.
// Forecast is fetched server-side and cached for 30 minutes; if the fetch fails the
// section still renders without the forecast strip.
// The live tracker link is a private claude.ai artifact, so it is shown to admins only.

import { auth } from '@/auth'

const S = {
  card: '#16120e',
  border: 'rgba(134,239,172,0.22)',
  borderDim: 'rgba(200,155,60,0.12)',
  green: '#86efac',
  text1: '#f0e8d8',
  text2: '#b8986c',
  text3: '#7a5e3c',
}

type Pot = { size: string; count: number; contents: string }

const POTS: Pot[] = [
  { size: '25 gal', count: 1, contents: 'Meyer lemon (Flying Dragon rootstock)' },
  { size: '20 gal', count: 5, contents: 'Kale (2 plants), blackberries (4 pots)' },
  { size: '10 gal', count: 7, contents: 'Pepper, kale (2), blueberry, lavender + rosemary, parsley, flowers' },
  { size: '7 gal', count: 2, contents: 'Mint, basil' },
  { size: '5 gal', count: 2, contents: 'Blueberry, navel orange (Flying Dragon rootstock)' },
  { size: '1 gal', count: 3, contents: 'Peach trees' },
]

const PLANNED = ['Tomatoes', 'Luffa & gourds', 'Strawberries', 'Muscadine grapes', 'Classic veggies', 'Helper flowers']

type Period = { name: string; temp: number; short: string; pop: number | null }

async function getForecast(): Promise<Period[] | null> {
  try {
    const headers = { 'User-Agent': 'garretperez.com garden page', Accept: 'application/geo+json' }
    const opts = { headers, next: { revalidate: 1800 } } as const
    const pt = await fetch('https://api.weather.gov/points/29.5636,-95.2860', opts)
    if (!pt.ok) return null
    const forecastUrl = (await pt.json()).properties?.forecast
    if (!forecastUrl) return null
    const fc = await fetch(forecastUrl, opts)
    if (!fc.ok) return null
    const periods = (await fc.json()).properties?.periods ?? []
    return periods.slice(0, 6).map((p: any) => ({
      name: p.name,
      temp: p.temperature,
      short: p.shortForecast,
      pop: p.probabilityOfPrecipitation?.value ?? null,
    }))
  } catch {
    return null
  }
}

export default async function ContainerGarden() {
  const session = await auth()
  const isAdmin = session?.user?.role === 'ADMIN'
  const forecast = await getForecast()
  const totalPots = POTS.reduce((n, p) => n + p.count, 0)

  return (
    <div>
      <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 6 }}>
        <div style={{ height: 1, flex: 1, background: 'rgba(134,239,172,0.2)' }} />
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <span style={{ fontSize: 16 }}>🪴</span>
          <span style={{ fontFamily: "'Press Start 2P', monospace", fontSize: 9, color: S.green, letterSpacing: '0.1em' }}>
            CONTAINER GARDEN
          </span>
        </div>
        <div style={{ height: 1, flex: 1, background: 'rgba(134,239,172,0.2)' }} />
      </div>
      <p style={{ fontFamily: 'Inter, sans-serif', fontSize: 13, color: '#a3f0b8', textAlign: 'center', margin: '0 0 18px' }}>
        A backyard container garden — {totalPots} pots and counting, watched by AI.
      </p>

      {forecast && (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(120px, 1fr))', gap: 8, marginBottom: 14 }}>
          {forecast.map(p => (
            <div key={p.name} style={{ background: S.card, border: `1px solid ${S.borderDim}`, borderRadius: 10, padding: '10px 12px' }}>
              <div style={{ fontFamily: 'Inter, sans-serif', fontSize: 11, color: S.text3 }}>{p.name}</div>
              <div style={{ fontFamily: 'Inter, sans-serif', fontSize: 20, fontWeight: 700, color: p.temp <= 38 ? '#93c5fd' : S.text1 }}>
                {p.temp}°F
              </div>
              <div style={{ fontFamily: 'Inter, sans-serif', fontSize: 12, color: S.text2 }}>
                {p.short}{p.pop ? ` · ${p.pop}%` : ''}
              </div>
            </div>
          ))}
        </div>
      )}

      <div style={{ background: S.card, border: `1px solid ${S.border}`, borderRadius: 12, overflow: 'hidden' }}>
        {POTS.map((pot, i) => (
          <div
            key={pot.size}
            style={{
              display: 'flex', gap: 14, alignItems: 'baseline', padding: '11px 18px',
              borderTop: i === 0 ? 'none' : `1px solid ${S.borderDim}`,
            }}
          >
            <span style={{ fontFamily: 'Inter, sans-serif', fontSize: 13, fontWeight: 700, color: S.green, minWidth: 92 }}>
              {pot.count} × {pot.size}
            </span>
            <span style={{ fontFamily: 'Inter, sans-serif', fontSize: 14, color: S.text1 }}>{pot.contents}</span>
          </div>
        ))}
      </div>

      {isAdmin && (
      <p style={{ textAlign: 'center', margin: '14px 0 0' }}>
        <a
          href="https://claude.ai/artifact/XJ91FNPfuuAqqqgukrjf8N"
          target="_blank"
          rel="noopener noreferrer"
          style={{ fontFamily: 'Inter, sans-serif', fontSize: 13, fontWeight: 600, color: S.green, textDecoration: 'underline' }}
        >
          Open the live garden tracker →
        </a>
      </p>
      )}

      <p style={{ fontFamily: 'Inter, sans-serif', fontSize: 12, color: S.text3, margin: '12px 0 0' }}>
        <strong style={{ color: S.text2 }}>Next up:</strong> {PLANNED.join(' · ')}
        {forecast && <> &nbsp;·&nbsp; Forecast from the National Weather Service.</>}
      </p>
    </div>
  )
}
