import { NextResponse } from 'next/server'

// Current weather for the Adventure camp scene (Pearland, TX). City-level coordinates only.
// Open-Meteo needs no key; the upstream response is cached for 10 minutes so many visitors = one call.
export const dynamic = 'force-dynamic'

const URL =
  'https://api.open-meteo.com/v1/forecast?latitude=29.5636&longitude=-95.286' +
  '&current=weather_code,cloud_cover,temperature_2m,wind_speed_10m' +
  '&temperature_unit=fahrenheit&timezone=America%2FChicago'

type Kind = 'clear' | 'cloudy' | 'fog' | 'rain' | 'storm' | 'snow'
interface Weather { kind: Kind; cloud: number; intensity: number; tempF?: number }

/** Map a WMO weather code to the scene's simple categories. */
function fromCode(code: number, cloudPct: number): Pick<Weather, 'kind' | 'cloud' | 'intensity'> {
  const cloud = Math.max(0, Math.min(1, cloudPct / 100))
  if (code === 45 || code === 48) return { kind: 'fog', cloud: Math.max(cloud, 0.6), intensity: 0 }
  if ([51, 53, 55, 56, 57].includes(code)) return { kind: 'rain', cloud: Math.max(cloud, 0.7), intensity: [0.2, 0.35, 0.5, 0.35, 0.5][[51, 53, 55, 56, 57].indexOf(code)] }
  if ([61, 63, 65, 66, 67].includes(code)) return { kind: 'rain', cloud: Math.max(cloud, 0.85), intensity: [0.5, 0.7, 0.95, 0.6, 0.85][[61, 63, 65, 66, 67].indexOf(code)] }
  if ([80, 81, 82].includes(code)) return { kind: 'rain', cloud: Math.max(cloud, 0.8), intensity: [0.5, 0.7, 0.95][code - 80] }
  if ([71, 73, 75, 77, 85, 86].includes(code)) return { kind: 'snow', cloud: Math.max(cloud, 0.85), intensity: 0.6 }
  if ([95, 96, 99].includes(code)) return { kind: 'storm', cloud: Math.max(cloud, 0.95), intensity: 1 }
  return { kind: cloud > 0.5 ? 'cloudy' : 'clear', cloud, intensity: 0 }
}

export async function GET() {
  try {
    const r = await fetch(URL, { next: { revalidate: 600 } })
    if (!r.ok) throw new Error(`upstream ${r.status}`)
    const j = await r.json()
    const c = j?.current
    if (!c) throw new Error('no current weather')
    const w: Weather = { ...fromCode(Number(c.weather_code), Number(c.cloud_cover) || 0), tempF: Number(c.temperature_2m) }
    return NextResponse.json(w, { headers: { 'Cache-Control': 'public, s-maxage=600, stale-while-revalidate=1200' } })
  } catch {
    const w: Weather = { kind: 'clear', cloud: 0, intensity: 0 }
    return NextResponse.json(w, { headers: { 'Cache-Control': 'public, s-maxage=60' } })
  }
}
