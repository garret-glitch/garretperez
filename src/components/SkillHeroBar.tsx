import Link from 'next/link'
import { xpProgress } from '@/lib/xp'
import type { SkillMeta } from '@/lib/skills'
import {
  Heart, Hammer, Briefcase, Users, Fish, Wine, Leaf, Compass, Gamepad2,
  Diamond, Star,
} from 'lucide-react'
import type { LucideIcon } from 'lucide-react'

const SKILL_ICONS: Record<string, LucideIcon> = {
  health:        Heart,
  projects:      Hammer,
  business:      Briefcase,
  community:     Users,
  fishing:       Fish,
  food:          Wine,
  gardening:     Leaf,
  travel:        Compass,
  fun:           Gamepad2,
  'cool-items':  Diamond,
  'cool-people': Star,
}

interface Props {
  skill: SkillMeta
  communityXp: number
  memberCount: number
  postCount?: number
  isLoggedIn: boolean
  /** Optional animated scene drawn behind the content (fills the panel; content stays on top). */
  backdrop?: React.ReactNode
  /** Optional row rendered inside the content block, e.g. quick links. */
  belowContent?: React.ReactNode
  /** Bottom space (CSS length) kept clear of text so a backdrop's interactive area stays reachable. */
  reserveBottom?: string
  /** Half-height banner: no guest CTA row, links sit in the main row. */
  slim?: boolean
}

function StatChip({ value, label, highlight, compact, className }: { value: string | number; label: string; highlight?: boolean; compact?: boolean; className?: string }) {
  return (
    <div className={className} style={{
      display: 'flex', flexDirection: 'column', alignItems: 'center',
      padding: compact ? '6px 11px' : '9px 16px', minWidth: compact ? 56 : 68,
      background: compact ? (highlight ? 'rgba(48,36,12,0.75)' : 'rgba(13,11,8,0.6)') : highlight ? 'rgba(200,155,60,0.13)' : 'rgba(200,155,60,0.06)',
      border: `1px solid rgba(200,155,60,${highlight ? '0.5' : '0.22'})`,
      boxShadow: highlight ? '0 0 10px rgba(200,155,60,0.12)' : 'none',
    }}>
      <span className="body-text" style={{ fontSize: compact ? 15 : 17, fontWeight: 700, color: '#c89b3c', lineHeight: 1, marginBottom: compact ? 4 : 6 }}>
        {value}
      </span>
      <span style={{ fontFamily: "'Press Start 2P', monospace", fontSize: '5.5px', color: compact ? '#d8bc84' : '#7a6040', textTransform: 'uppercase', letterSpacing: '0.12em' }}>
        {label}
      </span>
    </div>
  )
}

export default function SkillHeroBar({
  skill, communityXp, memberCount, postCount, isLoggedIn, backdrop, belowContent, reserveBottom, slim,
}: Props) {
  const p = xpProgress(communityXp)
  const SkillIcon = SKILL_ICONS[skill.slug] ?? Gamepad2
  const xpRemaining = p.neededXp - p.currentXp
  const compact = !!backdrop // smaller layout when the hero carries a scene

  const body = (
    <>

      {/* ── Main row: identity | stats | level ── */}
      <div className={compact ? 'hero-compact-main' : undefined} style={{ display: 'flex', alignItems: 'center', gap: compact ? 14 : 20, flexWrap: 'wrap' }}>

        {/* LEFT: icon + skill name + description */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 14, flex: 1, minWidth: 200 }}>
          <div style={{
            width: compact ? 44 : 64, height: compact ? 44 : 64, flexShrink: 0,
            background: skill.color,
            borderRadius: 12,
            border: '1px solid rgba(200,155,60,0.28)',
            display: 'flex', alignItems: 'center', justifyContent: 'center',
          }}>
            <SkillIcon size={compact ? 20 : 28} color="#dcc898" strokeWidth={1.5} />
          </div>
          <div style={{ minWidth: 0 }}>
            <h1 style={{
              fontFamily: "'Cinzel', serif",
              fontSize: compact ? 17 : 20, fontWeight: 700, color: 'var(--text-1)',
              margin: 0, letterSpacing: '0.04em', lineHeight: 1.2,
            }}>
              {skill.label}
            </h1>
            {!compact && (
              <p className="body-text" style={{ fontSize: 12, color: 'var(--text-2)', margin: '5px 0 0', lineHeight: 1.5 }}>
                {skill.description}
              </p>
            )}
          </div>
        </div>

        {/* MIDDLE: stat chips */}
        <div className={compact ? 'hero-chips' : undefined} style={{ display: 'flex', gap: 8, flexShrink: 0, flexWrap: 'wrap' }}>
          <StatChip value={memberCount} label="Members" compact={compact} />
          {postCount !== undefined && <StatChip value={postCount} label="Posts" compact={compact} />}
          <StatChip value="+50 XP" label="Per Post" highlight compact={compact} className={compact ? 'hero-chip-xp' : undefined} />
        </div>
        {slim && belowContent && <div className="hero-slim-links" style={{ flexShrink: 0 }}>{belowContent}</div>}

        {/* RIGHT: community level box */}
        <div className={compact ? 'hero-level' : undefined} style={{ flexShrink: 0, minWidth: compact ? 100 : 118, display: 'flex', flexDirection: 'column', alignItems: 'stretch' }}>
          <div style={{
            padding: compact ? '5px 14px' : '10px 18px', textAlign: 'center',
            background: compact ? 'rgba(13,11,8,0.55)' : 'rgba(200,155,60,0.1)',
            border: '1px solid rgba(200,155,60,0.42)',
          }}>
            <div className="body-text" style={{ fontSize: compact ? 24 : 34, fontWeight: 800, color: '#c89b3c', lineHeight: 1 }}>
              {p.level}
            </div>
            <div style={{ fontFamily: "'Press Start 2P', monospace", fontSize: 6, color: compact ? '#d8bc84' : '#7a6040', letterSpacing: '0.14em', marginTop: 5 }}>
              COMMUNITY
            </div>
          </div>
          <div style={{ height: 7, background: 'rgba(0,0,0,0.45)', border: '1px solid rgba(200,155,60,0.18)', borderTop: 'none', overflow: 'hidden' }}>
            <div style={{ height: '100%', width: `${p.percent}%`, background: 'linear-gradient(90deg, #2a5a18, #4a9a28)' }} />
          </div>
          <div className="body-text" style={{ fontSize: 9, color: compact ? '#e0c890' : 'var(--text-3)', marginTop: 5, textAlign: 'center', ...(compact ? { background: 'rgba(13,11,8,0.6)', padding: '2px 6px', borderRadius: 4 } : null) }}>
            {p.currentXp.toLocaleString()} XP &middot; {xpRemaining.toLocaleString()} TO LV {p.level + 1}
          </div>
        </div>

      </div>

      {/* Guest CTA */}
      {!isLoggedIn && !slim && (
        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center', marginTop: compact ? 10 : 14, paddingTop: compact ? 10 : 14, borderTop: '1px solid rgba(200,155,60,0.12)' }}>
          <Link href="/login" style={{
            padding: '8px 18px', background: compact ? 'rgba(13,11,8,0.6)' : 'transparent',
            border: '1px solid rgba(200,155,60,0.4)', color: '#c89b3c',
            fontSize: 12, fontWeight: 600, textDecoration: 'none', fontFamily: 'Inter, sans-serif',
          }}>
            Log In
          </Link>
          <Link href="/register" style={{
            padding: '8px 18px',
            background: 'linear-gradient(135deg, #c89b3c 0%, #9a7428 100%)',
            color: '#0a0600', fontSize: 12, fontWeight: 700,
            textDecoration: 'none', fontFamily: 'Inter, sans-serif',
          }}>
            🛡 Join &amp; Earn XP
          </Link>
          {belowContent && <div style={{ marginLeft: 'auto' }}>{belowContent}</div>}
        </div>
      )}

      {isLoggedIn && !slim && belowContent && <div style={{ marginTop: 10 }}>{belowContent}</div>}

    </>
  )

  if (!backdrop) return <div className="hero-panel">{body}</div>

  // With a backdrop the panel becomes a clipped, relative box; the container lets the reserved
  // bottom space scale with the panel width (cqw) so the scene's clickable area is never covered.
  return (
    <div style={{ containerType: 'inline-size' }}>
      <div
        className="hero-panel"
        style={{
          position: 'relative', overflow: 'hidden',
          paddingBottom: `calc(${reserveBottom ?? '0px'} + 14px)`,
        }}
      >
        {backdrop}
        <div style={{ position: 'relative', zIndex: 1 }}>{body}</div>
      </div>
    </div>
  )
}