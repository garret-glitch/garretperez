// Server-rendered SVG timeline for one day: tide curve (or air temp for freshwater),
// moon/solunar bands, night shading, hourly score ribbon, best window and "now" marker.

import type { DaySummary, Report } from '@/lib/fishing/engine'
import { scoreColor, tideAt } from '@/lib/fishing/engine'
import { HOUR, fmtHourLabel, fmtTime } from '@/lib/fishing/time'

const W = 960
const H = 340
const L = 46
const R = 16
const TOP = 34
const CURVE_BOTTOM = 196
const RIB_TOP = 212
const RIB_H = 30

export default function DayChart({ report, day }: { report: Report; day: DaySummary }) {
  const salt = report.area.kind === 'salt'
  const span = day.end - day.start
  const plotW = W - L - R
  const x = (t: number) => L + ((t - day.start) / span) * plotW

  // primary curve
  type Pt = { t: number; v: number }
  const pts: Pt[] = []
  if (salt) {
    for (let t = day.start; t <= day.end; t += 10 * 60_000) {
      const s = tideAt(report.tides, t)
      if (s) pts.push({ t, v: s.h })
    }
  } else {
    for (const h of day.hours) if (h.wx && Number.isFinite(h.wx.tempF)) pts.push({ t: h.t + 30 * 60_000, v: h.wx.tempF })
  }
  const vmin = pts.length ? Math.min(...pts.map((p) => p.v)) : 0
  const vmax = pts.length ? Math.max(...pts.map((p) => p.v)) : 1
  const pad = Math.max((vmax - vmin) * 0.18, salt ? 0.15 : 2)
  const y = (v: number) => CURVE_BOTTOM - ((v - (vmin - pad)) / (vmax - vmin + 2 * pad)) * (CURVE_BOTTOM - TOP)
  const path = pts.map((p, i) => `${i ? 'L' : 'M'}${x(p.t).toFixed(1)},${y(p.v).toFixed(1)}`).join(' ')
  const area = pts.length ? `${path} L${x(pts[pts.length - 1].t).toFixed(1)},${CURVE_BOTTOM} L${x(pts[0].t).toFixed(1)},${CURVE_BOTTOM} Z` : ''

  // night shading: hours without sun
  const nights = day.hours.filter((h) => !h.sunUp)
  const sol = report.events.solunar.filter((s) => s.end > day.start && s.start < day.end)
  const extremes = salt ? report.tides.filter((e) => e.t >= day.start && e.t < day.end) : []
  const showNow = report.now >= day.start && report.now < day.end

  const labelEvery = 3
  const labels: { t: number }[] = []
  for (let i = 0; i < 24; i += labelEvery) labels.push({ t: day.start + i * HOUR })

  return (
    <svg
      viewBox={`0 0 ${W} ${H}`}
      role="img"
      aria-label={`Hourly fishing timeline for the day: ${salt ? 'tide height' : 'air temperature'}, moon periods and score`}
      style={{ width: '100%', height: 'auto', display: 'block' }}
    >
      <defs>
        <linearGradient id="curveFill" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={salt ? '#3b82f6' : '#fb923c'} stopOpacity="0.38" />
          <stop offset="100%" stopColor={salt ? '#3b82f6' : '#fb923c'} stopOpacity="0.02" />
        </linearGradient>
      </defs>

      {/* plot background */}
      <rect x={L} y={TOP} width={plotW} height={RIB_TOP + RIB_H - TOP} fill="rgba(255,255,255,0.025)" rx="6" />

      {/* night */}
      {nights.map((h) => (
        <rect key={`n${h.t}`} x={x(h.t)} y={TOP} width={x(h.t + HOUR) - x(h.t)} height={RIB_TOP + RIB_H - TOP} fill="rgba(8,10,28,0.55)" />
      ))}

      {/* solunar bands */}
      {sol.map((s) => {
        const a = Math.max(s.start, day.start)
        const b = Math.min(s.end, day.end)
        return (
          <rect
            key={`s${s.center}`}
            x={x(a)}
            y={TOP}
            width={x(b) - x(a)}
            height={CURVE_BOTTOM - TOP}
            fill={s.kind === 'major' ? 'rgba(200,155,60,0.30)' : 'rgba(200,155,60,0.14)'}
          />
        )
      })}

      {/* horizontal grid */}
      {[0.25, 0.5, 0.75].map((f) => (
        <line key={f} x1={L} x2={W - R} y1={TOP + (CURVE_BOTTOM - TOP) * f} y2={TOP + (CURVE_BOTTOM - TOP) * f} stroke="rgba(255,255,255,0.06)" />
      ))}

      {/* curve */}
      {area && <path d={area} fill="url(#curveFill)" />}
      {path && <path d={path} fill="none" stroke={salt ? '#60a5fa' : '#fb923c'} strokeWidth="2.5" strokeLinejoin="round" />}

      {/* tide extremes */}
      {extremes.map((e) => (
        <g key={`e${e.t}`}>
          <circle cx={x(e.t)} cy={y(e.v)} r="4" fill={e.type === 'H' ? '#93c5fd' : '#1e3a8a'} stroke="#bfdbfe" strokeWidth="1.5" />
          <text x={x(e.t)} y={e.type === 'H' ? y(e.v) - 10 : y(e.v) + 20} textAnchor={x(e.t) > W - 130 ? 'end' : x(e.t) < L + 130 ? 'start' : 'middle'} fontSize="12" fill="#bfdbfe" fontFamily="Inter, sans-serif">
            {e.type === 'H' ? 'High' : 'Low'} {e.v.toFixed(1)} ft · {fmtTime(e.t)}
          </text>
        </g>
      ))}

      {/* y-axis hints */}
      <text x={L - 8} y={TOP + 4} textAnchor="end" fontSize="11" fill="#7a7060" fontFamily="Inter, sans-serif">
        {salt ? `${(vmax + pad).toFixed(1)}ft` : `${Math.round(vmax + pad)}°`}
      </text>
      <text x={L - 8} y={CURVE_BOTTOM + 4} textAnchor="end" fontSize="11" fill="#7a7060" fontFamily="Inter, sans-serif">
        {salt ? `${(vmin - pad).toFixed(1)}ft` : `${Math.round(vmin - pad)}°`}
      </text>

      {/* sunrise / sunset */}
      {day.sunrise && day.sunrise >= day.start && (
        <g>
          <line x1={x(day.sunrise)} x2={x(day.sunrise)} y1={TOP - 4} y2={RIB_TOP + RIB_H} stroke="#fbbf24" strokeDasharray="3 4" strokeOpacity="0.7" />
          <text x={x(day.sunrise) + 4} y={TOP - 10} fontSize="12" fill="#fbbf24" fontFamily="Inter, sans-serif">☀ rise {fmtTime(day.sunrise)}</text>
        </g>
      )}
      {day.sunset && (
        <g>
          <line x1={x(day.sunset)} x2={x(day.sunset)} y1={TOP - 4} y2={RIB_TOP + RIB_H} stroke="#fb923c" strokeDasharray="3 4" strokeOpacity="0.7" />
          <text x={x(day.sunset) - 4} y={TOP - 10} textAnchor="end" fontSize="12" fill="#fb923c" fontFamily="Inter, sans-serif">set {fmtTime(day.sunset)} ☀</text>
        </g>
      )}

      {/* best window */}
      {day.best && (
        <g>
          <rect
            x={x(day.best.start)}
            y={RIB_TOP - 4}
            width={x(day.best.end) - x(day.best.start)}
            height={RIB_H + 8}
            fill="none"
            stroke="#fff"
            strokeWidth="2"
            rx="5"
          />
          <text x={(x(day.best.start) + x(day.best.end)) / 2} y={RIB_TOP + RIB_H + 24} textAnchor="middle" fontSize="12" fontWeight="700" fill="#fff" fontFamily="Inter, sans-serif">
            ★ Best window
          </text>
        </g>
      )}

      {/* score ribbon */}
      {day.hours.map((h) => {
        const w = x(h.t + HOUR) - x(h.t)
        return (
          <g key={`r${h.t}`}>
            <rect x={x(h.t) + 0.5} y={RIB_TOP} width={Math.max(w - 1, 1)} height={RIB_H} fill={scoreColor(h.score)} fillOpacity={h.t + HOUR <= report.now ? 0.35 : 0.9} rx="3" />
            <text x={x(h.t) + w / 2} y={RIB_TOP + 19} textAnchor="middle" fontSize="12" fontWeight="700" fill="#101010" fontFamily="Inter, sans-serif">
              {h.score}
            </text>
          </g>
        )
      })}

      {/* now */}
      {showNow && (
        <g>
          <line x1={x(report.now)} x2={x(report.now)} y1={TOP - 4} y2={RIB_TOP + RIB_H + 4} stroke="#22d3ee" strokeWidth="2" />
          <text x={x(report.now)} y={RIB_TOP + RIB_H + 36} textAnchor="middle" fontSize="12" fontWeight="700" fill="#22d3ee" fontFamily="Inter, sans-serif">NOW</text>
        </g>
      )}

      {/* hour labels */}
      {labels.map((l) => (
        <text key={l.t} x={x(l.t)} y={RIB_TOP + RIB_H + 14} textAnchor="middle" fontSize="11" fill="#a09880" fontFamily="Inter, sans-serif">
          {fmtHourLabel(l.t)}
        </text>
      ))}

      {/* legend */}
      <g fontFamily="Inter, sans-serif" fontSize="12" fill="#a09880">
        <rect x={L} y={H - 20} width="16" height="10" fill="rgba(200,155,60,0.30)" rx="2" />
        <text x={L + 22} y={H - 11}>Major moon period</text>
        <rect x={L + 150} y={H - 20} width="16" height="10" fill="rgba(200,155,60,0.14)" rx="2" />
        <text x={L + 172} y={H - 11}>Minor</text>
        <rect x={L + 232} y={H - 20} width="16" height="10" fill="rgba(8,10,28,0.8)" stroke="#333" rx="2" />
        <text x={L + 254} y={H - 11}>Night</text>
        <rect x={L + 312} y={H - 20} width="16" height="10" fill={scoreColor(85)} rx="2" />
        <rect x={L + 330} y={H - 20} width="16" height="10" fill={scoreColor(55)} rx="2" />
        <rect x={L + 348} y={H - 20} width="16" height="10" fill={scoreColor(20)} rx="2" />
        <text x={L + 370}  y={H - 11}>Hourly score (higher is better)</text>
        <text x={W - R} y={H - 11} textAnchor="end">
          {salt ? 'Blue line: tide height' : 'Orange line: air temperature'}
        </text>
      </g>
    </svg>
  )
}
