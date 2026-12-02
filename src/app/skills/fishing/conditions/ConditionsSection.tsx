import Link from 'next/link'
import { AREAS, getArea } from '@/lib/fishing/areas'
import { getAreaData } from '@/lib/fishing/data'
import {
  buildReport, dayEvents, planFor, scoreColor, scoreLabel, speciesFor,
  type DaySummary, type Report,
} from '@/lib/fishing/engine'
import { HOUR, dayStartOf, fmtDate, fmtDateTime, fmtTime, fmtWeekday, fmtWeekdayLong, nextDayStart } from '@/lib/fishing/time'
import DayChart from './DayChart'
import GearUp from './GearUp'

const F = "'Press Start 2P', monospace"
const card: React.CSSProperties = { background: 'var(--bg-card)', border: '1px solid var(--border)', borderRadius: 12 }

// The site theme is a light parchment; fishing pages use dark panels, so this page scopes
// its own dark palette (cards + text) inside one dark container.
const DARK_THEME = {
  background: 'linear-gradient(160deg, #14100b 0%, #1b160e 60%, #14100b 100%)',
  border: '2px solid rgba(200,155,60,0.3)',
  borderRadius: 8,
  padding: 'clamp(14px, 3vw, 24px)',
  '--bg-card': '#1f1a12',
  '--bg-elevated': '#282115',
  '--border': 'rgba(200,155,60,0.22)',
  '--border-dim': 'rgba(200,155,60,0.12)',
  '--border-lit': 'rgba(200,155,60,0.55)',
  '--text-1': '#f0d898',
  '--text-2': '#c8a870',
  '--text-3': '#9a8058',
  '--gold': '#c89b3c',
} as React.CSSProperties

function href(base: string, areaId: string, day: number) {
  const q = new URLSearchParams()
  if (areaId !== 'galveston') q.set('area', areaId)
  if (day > 0) q.set('day', String(day))
  const s = q.toString()
  return `${base}${s ? `?${s}` : ''}#conditions`
}

function Gauge({ score, size = 168 }: { score: number; size?: number }) {
  const r = size / 2 - 12
  const c = 2 * Math.PI * r
  const col = scoreColor(score)
  return (
    <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} role="img" aria-label={`Fishing score ${score} out of 100, ${scoreLabel(score)}`}>
      <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="rgba(255,255,255,0.08)" strokeWidth="12" />
      <circle
        cx={size / 2} cy={size / 2} r={r} fill="none" stroke={col} strokeWidth="12" strokeLinecap="round"
        strokeDasharray={`${(c * score) / 100} ${c}`} transform={`rotate(-90 ${size / 2} ${size / 2})`}
      />
      <text x="50%" y="50%" textAnchor="middle" dominantBaseline="central" fontFamily={F} fontSize={size * 0.24} fill={col}>{score}</text>
      <text x="50%" y={size * 0.7} textAnchor="middle" fontFamily="Inter, sans-serif" fontSize="12" fill="#a09880">out of 100</text>
    </svg>
  )
}

function Tile({ icon, label, value, sub }: { icon: string; label: string; value: React.ReactNode; sub?: React.ReactNode }) {
  return (
    <div style={{ ...card, padding: '12px 14px', minWidth: 0 }}>
      <div style={{ fontFamily: F, fontSize: 7, color: 'var(--text-3)', marginBottom: 8, lineHeight: 1.6 }}>{icon} {label.toUpperCase()}</div>
      <div className="body-text" style={{ fontSize: 20, fontWeight: 700, color: 'var(--text-1)', lineHeight: 1.2 }}>{value}</div>
      {sub && <div className="body-text" style={{ fontSize: 12, color: 'var(--text-2)', marginTop: 4, lineHeight: 1.4 }}>{sub}</div>}
    </div>
  )
}

function SectionTitle({ children, note }: { children: React.ReactNode; note?: React.ReactNode }) {
  return (
    <div style={{ marginBottom: 10 }}>
      <h2 style={{ fontFamily: F, fontSize: 10, color: 'var(--gold)', margin: 0, lineHeight: 1.6 }}>{children}</h2>
      {note && <p className="body-text" style={{ fontSize: 12, color: 'var(--text-3)', margin: '6px 0 0' }}>{note}</p>}
    </div>
  )
}

function pressureTrend(c: number | null): { arrow: string; text: string } {
  if (c === null) return { arrow: '→', text: 'trend unavailable' }
  if (c <= -1) return { arrow: '↓', text: 'Falling' }
  if (c <= -0.3) return { arrow: '↘', text: 'Slowly falling' }
  if (c < 0.3) return { arrow: '→', text: 'Steady' }
  if (c < 1.5) return { arrow: '↗', text: 'Slowly rising' }
  return { arrow: '↑', text: 'Rising fast' }
}

/**
 * Live fishing conditions. Used on the Fishing page (embedded) and on the standalone
 * /skills/fishing/conditions page. `basePath` is the page the area/day links point back to.
 */
export default async function ConditionsSection({
  areaParam, dayParam, basePath, standalone = false,
}: { areaParam?: string; dayParam?: string; basePath: string; standalone?: boolean }) {
  const area = getArea(areaParam)
  const now = Date.now()
  const today = dayStartOf(now)
  let report: Report | null = null
  try {
    const data = await getAreaData(area, today, nextDayStart(today + 6 * 24 * HOUR))
    report = buildReport(area, data, now)
  } catch (err) {
    console.error('fishing conditions failed:', err)
  }

  const dayIdx = Math.min(6, Math.max(0, parseInt(dayParam ?? '0', 10) || 0))

  return (
    <section id="conditions" className="space-y-6" style={{ ...DARK_THEME, scrollMarginTop: 80 }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
        {standalone ? (
          <Link href="/skills/fishing" style={{ fontSize: 8, fontFamily: F, color: 'var(--text-3)', textDecoration: 'none' }}>← Back to Fishing</Link>
        ) : (
          <span style={{ fontFamily: F, fontSize: 11, color: 'var(--gold)', lineHeight: 1.5 }}>🌊 FISHING CONDITIONS</span>
        )}
        <span className="body-text" style={{ fontSize: 12, color: 'var(--text-3)' }}>
          {report ? `Updated ${fmtTime(report.fetchedAt)} · refreshes every 15 min` : ''}
        </span>
      </div>

      <div>
        {standalone && <h1 style={{ fontFamily: F, fontSize: 16, color: 'var(--gold)', margin: '0 0 8px', lineHeight: 1.5 }}>🎣 Fishing Conditions</h1>}
        <p className="body-text" style={{ fontSize: 14, color: 'var(--text-2)', margin: 0 }}>
          A live bite forecast built from NOAA tides, the National Weather Service forecast, moon periods, light, wind and barometer.
        </p>
      </div>

      {/* area picker */}
      <nav aria-label="Fishing area" style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
        {AREAS.map((a) => {
          const on = a.id === area.id
          return (
            <Link
              key={a.id}
              href={href(basePath, a.id, 0)}
              className="body-text"
              style={{
                textDecoration: 'none', fontSize: 13, fontWeight: 600, padding: '8px 14px', borderRadius: 999,
                border: `1px solid ${on ? 'var(--gold)' : 'var(--border)'}`,
                background: on ? 'rgba(200,155,60,0.16)' : 'var(--bg-card)',
                color: on ? 'var(--gold)' : 'var(--text-2)',
              }}
            >
              {a.kind === 'fresh' ? '🏞️' : '🌊'} {a.label}
            </Link>
          )
        })}
      </nav>
      <p className="body-text" style={{ fontSize: 12, color: 'var(--text-3)', margin: 0 }}>{area.blurb}</p>

      {!report ? (
        <div className="rp-card" style={{ padding: 28, textAlign: 'center' }}>
          <p className="body-text" style={{ color: 'var(--text-2)', margin: 0 }}>
            Could not load fishing data right now. NOAA or the National Weather Service may be down, so try again in a few minutes.
          </p>
        </div>
      ) : (
        <Body report={report} dayIdx={dayIdx} basePath={basePath} />
      )}
    </section>
  )
}

function Body({ report, dayIdx, basePath }: { report: Report; dayIdx: number; basePath: string }) {
  const day = report.days[dayIdx]
  const salt = report.area.kind === 'salt'
  const isToday = dayIdx === 0
  const ev = dayEvents(report, day)
  const plan = planFor(report, dayIdx)
  const species = speciesFor(report, dayIdx)
  const nowHour = report.days[0].hours.find((h) => report.now >= h.t && report.now < h.t + HOUR)
  const o = report.obs
  const firstWx = report.days[0].hours.find((h) => h.wx && h.t <= report.now && h.t + HOUR > report.now)?.wx
  const press = pressureTrend(o.pressureChange3h)
  const windNow = o.windMph ?? firstWx?.windMph ?? null
  const airNow = o.airTempF ?? (firstWx && Number.isFinite(firstWx.tempF) ? firstWx.tempF : null)
  const tn = report.tideNow
  const missing: string[] = []
  if (!report.ok.forecast) missing.push('the weather forecast')
  if (salt && !report.ok.tides) missing.push('tide predictions')
  if (!report.ok.obs) missing.push('live buoy readings')

  return (
    <>
      {missing.length > 0 && (
        <div className="body-text" style={{ ...card, padding: '10px 14px', fontSize: 13, color: '#fbbf24', borderColor: 'rgba(251,191,36,0.4)' }}>
          Couldn&apos;t reach {missing.join(' and ')}. Scores are using the remaining data plus moon and light, so treat them as rough.
        </div>
      )}

      {/* ── hero ── */}
      <section className="rp-card" style={{ padding: 20, display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 280px), 1fr))', gap: 24, alignItems: 'center' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 18, flexWrap: 'wrap' }}>
          <Gauge score={day.score} />
          <div style={{ minWidth: 0 }}>
            <div style={{ fontFamily: F, fontSize: 7, color: 'var(--text-3)', lineHeight: 1.6 }}>
              {isToday ? 'TODAY' : fmtWeekdayLong(day.start).toUpperCase()} · {fmtDate(day.start).toUpperCase()}
            </div>
            <div style={{ fontFamily: F, fontSize: 15, color: scoreColor(day.score), margin: '8px 0', lineHeight: 1.4 }}>{day.label.toUpperCase()}</div>
            {isToday && nowHour && (
              <div className="body-text" style={{ fontSize: 13, color: 'var(--text-2)' }}>
                Right now: <b style={{ color: scoreColor(nowHour.score) }}>{nowHour.score}</b> ({scoreLabel(nowHour.score).toLowerCase()})
              </div>
            )}
            {day.best && (
              <div className="body-text" style={{ fontSize: 13, color: 'var(--text-2)', marginTop: 4 }}>
                Best window: <b style={{ color: 'var(--text-1)' }}>{fmtTime(day.best.start)} – {fmtTime(day.best.end)}</b>
              </div>
            )}
            {report.nextBest && (
              <div className="body-text" style={{ fontSize: 12, color: 'var(--text-3)', marginTop: 8 }}>
                Best of the week: {fmtDateTime(report.nextBest.start)} ({report.nextBest.score})
              </div>
            )}
          </div>
        </div>
        <GearUp kind={report.area.kind} lat={report.area.lat} lon={report.area.lon} tideStation={report.area.tideStation} tideName={report.area.tideName} />
        <div style={{ minWidth: 0 }}>
          <div style={{ fontFamily: F, fontSize: 8, color: 'var(--gold)', marginBottom: 10, lineHeight: 1.6 }}>GAME PLAN</div>
          <ul className="body-text" style={{ margin: 0, padding: '0 0 0 18px', display: 'flex', flexDirection: 'column', gap: 7, fontSize: 14, color: 'var(--text-1)', lineHeight: 1.5 }}>
            {plan.map((p, i) => <li key={i}>{p}</li>)}
          </ul>
        </div>
      </section>

      {/* ── right now ── */}
      <section>
        <SectionTitle>RIGHT NOW</SectionTitle>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(135px, 1fr))', gap: 10 }}>
          <Tile icon="🌡️" label="Air" value={airNow !== null ? `${Math.round(airNow)}°F` : '—'} sub={firstWx?.short} />
          <Tile
            icon="💨" label="Wind"
            value={
              windNow !== null ? (
                <>
                  {o.windDirDeg !== null && (
                    <span style={{ display: 'inline-block', transform: `rotate(${o.windDirDeg + 180}deg)`, marginRight: 6 }}>↑</span>
                  )}
                  {Math.round(windNow)} mph
                </>
              ) : '—'
            }
            sub={`${o.windDirTxt ? `from the ${o.windDirTxt}` : (firstWx?.windDir ? `from the ${firstWx.windDir}` : '')}${o.gustMph ? ` · gusts ${Math.round(o.gustMph)}` : ''}`}
          />
          <Tile
            icon="🌊" label={report.waterTempEstimated ? 'Water (est.)' : 'Water'}
            value={report.waterTempF !== null ? `${Math.round(report.waterTempF)}°F` : '—'}
            sub={report.waterTempEstimated ? 'estimated from air temps' : `${o.stationName} buoy`}
          />
          <Tile
            icon="🧭" label="Barometer"
            value={o.pressureHpa !== null ? `${(o.pressureHpa * 0.02953).toFixed(2)} in` : '—'}
            sub={`${press.arrow} ${press.text}${o.pressureChange3h !== null ? ` (${o.pressureChange3h > 0 ? '+' : ''}${o.pressureChange3h.toFixed(1)} hPa/3h)` : ''}`}
          />
          {salt ? (
            <Tile
              icon="🌗" label="Tide"
              value={tn ? (tn.dir === 'slack' ? 'Slack' : tn.dir === 'rising' ? '↑ Rising' : '↓ Falling') : '—'}
              sub={tn ? `${tn.h.toFixed(1)} ft · next ${tn.next.type === 'H' ? 'high' : 'low'} ${tn.next.v.toFixed(1)} ft at ${fmtTime(tn.next.t)}` : undefined}
            />
          ) : (
            <Tile icon="🏞️" label="Water type" value="Freshwater" sub="No tide effect" />
          )}
          <Tile
            icon={report.moonNow.emoji} label="Moon"
            value={report.moonNow.name}
            sub={`${Math.round(report.moonNow.fraction * 100)}% lit${report.nextFull ? ` · full ${fmtDate(report.nextFull)}` : ''}`}
          />
        </div>
      </section>

      {/* ── 7 day ── */}
      <section>
        <SectionTitle note="Tap a day to see its hourly timeline, game plan and species ratings.">7-DAY OUTLOOK</SectionTitle>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(118px, 1fr))', gap: 10 }}>
          {report.days.map((d) => <DayCard key={d.index} d={d} selected={d.index === dayIdx} areaId={report.area.id} salt={salt} basePath={basePath} />)}
        </div>
      </section>

      {/* ── timeline ── */}
      <section className="rp-card" style={{ padding: 16 }}>
        <SectionTitle note={`${fmtWeekdayLong(day.start)}, ${fmtDate(day.start)}${salt ? ` · tides at ${report.area.tideName}` : ''}`}>
          HOUR BY HOUR
        </SectionTitle>
        <div style={{ overflowX: 'auto', WebkitOverflowScrolling: 'touch' }}>
          <div style={{ minWidth: 720 }}>
            <DayChart report={report} day={day} />
          </div>
        </div>
      </section>

      {/* ── species ── */}
      <section>
        <SectionTitle note="How each target looks for the best window of the selected day, based on water temperature and conditions.">
          WHAT&apos;S BITING
        </SectionTitle>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 290px), 1fr))', gap: 12 }}>
          {species.map((s) => (
            <div key={s.id} className="rp-card" style={{ padding: 16, minWidth: 0 }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginBottom: 8 }}>
                <span className="body-text" style={{ fontSize: 16, fontWeight: 700, color: 'var(--text-1)' }}>{s.emoji} {s.name}</span>
                <span style={{ fontFamily: F, fontSize: 9, color: scoreColor(s.rating) }}>{s.rating}</span>
              </div>
              <div style={{ height: 8, background: 'rgba(0,0,0,0.5)', borderRadius: 4, overflow: 'hidden', border: '1px solid var(--border)' }}>
                <div style={{ width: `${s.rating}%`, height: '100%', background: scoreColor(s.rating) }} />
              </div>
              <div className="body-text" style={{ fontSize: 12, color: scoreColor(s.rating), margin: '6px 0 10px', fontWeight: 600 }}>{s.label}</div>
              {s.notes.map((n) => (
                <p key={n} className="body-text" style={{ fontSize: 13, color: 'var(--text-1)', margin: '0 0 6px', lineHeight: 1.45 }}>• {n}</p>
              ))}
              <p className="body-text" style={{ fontSize: 13, color: 'var(--text-2)', margin: '6px 0 0', lineHeight: 1.5 }}><b style={{ color: 'var(--text-1)' }}>Try:</b> {s.baits}</p>
              <p className="body-text" style={{ fontSize: 13, color: 'var(--text-2)', margin: '6px 0 0', lineHeight: 1.5 }}><b style={{ color: 'var(--text-1)' }}>Where:</b> {s.where}</p>
            </div>
          ))}
        </div>
      </section>

      {/* ── almanac ── */}
      <section style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 300px), 1fr))', gap: 12 }}>
        <div className="rp-card" style={{ padding: 16 }}>
          <SectionTitle>SUN &amp; MOON</SectionTitle>
          <Rows rows={[
            ['First light', ev.dawn ? fmtTime(ev.dawn) : '—'],
            ['Sunrise', ev.sunrise ? fmtTime(ev.sunrise) : '—'],
            ['Sunset', ev.sunset ? fmtTime(ev.sunset) : '—'],
            ['Last light', ev.dusk ? fmtTime(ev.dusk) : '—'],
            ['Moonrise', ev.moonrise ? fmtTime(ev.moonrise) : 'none today'],
            ['Moonset', ev.moonset ? fmtTime(ev.moonset) : 'none today'],
            ['Moon overhead', ev.transit ? fmtTime(ev.transit) : '—'],
            ['Moon underfoot', ev.underfoot ? fmtTime(ev.underfoot) : '—'],
            ['Phase', `${day.moon.emoji} ${day.moon.name} (${Math.round(day.moon.fraction * 100)}%)`],
            ['Next new / full', `${report.nextNew ? fmtDate(report.nextNew) : '—'} / ${report.nextFull ? fmtDate(report.nextFull) : '—'}`],
          ]} />
        </div>
        <div className="rp-card" style={{ padding: 16 }}>
          <SectionTitle note="Fish tend to feed harder during the moon periods.">MOON FEEDING PERIODS</SectionTitle>
          <Rows rows={ev.solunar.map((s) => [
            `${s.kind === 'major' ? '★ Major' : '☆ Minor'} · ${s.label}`,
            `${fmtTime(s.start)} – ${fmtTime(s.end)}`,
          ])} empty="No moon periods today." />
        </div>
        <div className="rp-card" style={{ padding: 16 }}>
          <SectionTitle note={salt ? report.area.tideName : undefined}>{salt ? 'TIDE TABLE' : 'DAY SNAPSHOT'}</SectionTitle>
          {salt ? (
            <Rows rows={ev.tides.map((t) => [t.type === 'H' ? '▲ High' : '▼ Low', `${t.v.toFixed(2)} ft at ${fmtTime(t.t)}`])} empty="No tide data for this day." />
          ) : (
            <Rows rows={[
              ['High / low', day.hiF !== null ? `${Math.round(day.hiF)}° / ${Math.round(day.loF ?? 0)}°F` : '—'],
              ['Wind', day.windAvg !== null ? `${Math.round(day.windAvg)} mph avg, ${Math.round(day.windMax ?? 0)} max` : '—'],
              ['Rain chance', day.hasForecast ? `${Math.round(day.popMax)}%` : '—'],
              ['Sky', day.short || '—'],
            ]} />
          )}
        </div>
      </section>

      <details className="rp-card" style={{ padding: 16 }}>
        <summary className="body-text" style={{ cursor: 'pointer', fontWeight: 700, color: 'var(--gold)', fontSize: 14 }}>How the score works</summary>
        <div className="body-text" style={{ fontSize: 13, color: 'var(--text-2)', lineHeight: 1.6, marginTop: 10 }}>
          <p style={{ margin: '0 0 8px' }}>Each hour gets 0–100 from these factors{salt ? ' (tide counts the most on the coast)' : ''}:</p>
          <ul style={{ margin: 0, paddingLeft: 18 }}>
            {salt && <li><b>Tide movement</b>: moving water beats slack, and bigger swings beat small ones.</li>}
            <li><b>Light</b>: the hour around sunrise and sunset scores highest; midday heat scores lowest.</li>
            <li><b>Moon periods</b>: the hour or two when the moon is overhead or underfoot, plus a small bonus near a new or full moon.</li>
            <li><b>Wind</b>: calm to light is best; gusty or strong wind drags the score down.</li>
            <li><b>Weather</b>: storms cap the score, and rain chance and extreme temperatures reduce it.</li>
            <li><b>Barometer</b>: a falling barometer helps and a quick rise after a front hurts. This fades out over about a day, since the trend is only measured now.</li>
          </ul>
          <p style={{ margin: '10px 0 0' }}>
            A day&apos;s score blends its best 3-hour window with the average over the fishing hours. Water temperature isn&apos;t in the hourly number. It only changes the species ratings.
            Future days use today&apos;s water temperature.
          </p>
        </div>
      </details>

      <p className="body-text" style={{ fontSize: 12, color: 'var(--text-3)', lineHeight: 1.6 }}>
        Data: tides and buoy readings from NOAA CO-OPS ({salt ? `${report.area.tideName} tides; ` : ''}{o.stationName} buoy), forecast from the National Weather Service, moon and sun calculated on the page.
        This is a fun guide based on general patterns and is not a safety forecast. Always check the official marine forecast and conditions before heading out, and follow current{' '}
        <a href="https://tpwd.texas.gov/fishboat/fish/recreational/" target="_blank" rel="noopener noreferrer" style={{ color: 'var(--gold)' }}>TPWD fishing regulations</a>{' '}
        (seasons, size and bag limits).
      </p>
    </>
  )
}

function Rows({ rows, empty }: { rows: [string, string][]; empty?: string }) {
  if (!rows.length) return <p className="body-text" style={{ fontSize: 13, color: 'var(--text-3)', margin: 0 }}>{empty ?? '—'}</p>
  return (
    <div style={{ display: 'flex', flexDirection: 'column' }}>
      {rows.map(([k, v], i) => (
        <div
          key={`${k}${i}`}
          className="body-text"
          style={{ display: 'flex', justifyContent: 'space-between', gap: 12, padding: '7px 0', borderTop: i ? '1px solid var(--border-dim)' : 'none', fontSize: 13 }}
        >
          <span style={{ color: 'var(--text-2)' }}>{k}</span>
          <span style={{ color: 'var(--text-1)', fontWeight: 600, textAlign: 'right' }}>{v}</span>
        </div>
      ))}
    </div>
  )
}

function DayCard({ d, selected, areaId, salt, basePath }: { d: DaySummary; selected: boolean; areaId: string; salt: boolean; basePath: string }) {
  const col = scoreColor(d.score)
  return (
    <Link
      href={href(basePath, areaId, d.index)}
      aria-current={selected ? 'true' : undefined}
      style={{
        textDecoration: 'none', display: 'block', padding: '12px 10px', borderRadius: 12, textAlign: 'center',
        background: selected ? 'rgba(200,155,60,0.12)' : 'var(--bg-card)',
        border: `1px solid ${selected ? 'var(--gold)' : 'var(--border)'}`,
      }}
    >
      <div style={{ fontFamily: F, fontSize: 8, color: 'var(--text-1)', lineHeight: 1.6 }}>{d.index === 0 ? 'TODAY' : fmtWeekday(d.start).toUpperCase()}</div>
      <div className="body-text" style={{ fontSize: 11, color: 'var(--text-3)' }}>{fmtDate(d.start)}</div>
      <div style={{ fontSize: 20, margin: '6px 0 2px' }} aria-label={d.moon.name}>{d.moon.emoji}</div>
      <div style={{ fontFamily: F, fontSize: 16, color: col, margin: '4px 0' }}>{d.score}</div>
      <div className="body-text" style={{ fontSize: 12, color: col, fontWeight: 700 }}>{d.label}</div>
      <div className="body-text" style={{ fontSize: 11, color: 'var(--text-2)', marginTop: 8, lineHeight: 1.5 }}>
        {d.hiF !== null ? `${Math.round(d.hiF)}° / ${Math.round(d.loF ?? 0)}°` : '—'}
        <br />
        {d.windAvg !== null ? `💨 ${Math.round(d.windAvg)} mph` : ''}
        {d.popMax >= 30 ? <><br />🌧 {Math.round(d.popMax)}%</> : null}
        {salt && d.tideRange !== null ? <><br />〰 {d.tideRange.toFixed(1)} ft</> : null}
      </div>
      {d.best && <div className="body-text" style={{ fontSize: 11, color: 'var(--text-3)', marginTop: 6 }}>★ {fmtTime(d.best.start).replace(':00', '')}</div>}
    </Link>
  )
}
