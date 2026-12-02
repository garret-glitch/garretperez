import { auth } from '@/auth'
import { prisma } from '@/lib/prisma'
import { getCommunityXpForSkill } from '@/lib/community-xp'
import { getSkillBySlug } from '@/lib/skills'
import { SkillType } from '@prisma/client'
import SkillHeroBar from '@/components/SkillHeroBar'
import PostForm from '@/components/PostForm'
import SkillVisitTracker from '@/components/SkillVisitTracker'
import UpvoteButton from '@/components/UpvoteButton'
import ReplyForm from '@/components/ReplyForm'
import Link from 'next/link'
import nextDynamic from 'next/dynamic'
import AdventureRoller from './AdventureRoller'
import AdventureWheel from './AdventureWheel'
import SubmitAdventure from './SubmitAdventure'
import AdventureSecrets from './AdventureSecrets'
import { CampProvider, CampCanvas, CampLinks } from './CampsiteHub'
import { computeStreak } from '@/lib/adventure-roll'
import { centralDateStr } from '@/lib/sun'
import { serializeQuest, type QuestDTO } from '@/lib/adventure-quest'
import { loadApprovedAdventures } from '@/lib/adventure-community'
import { registerCommunityAdventures, type Adventure } from '@/lib/adventures'

export const dynamic = 'force-dynamic'

const TravelMapClient = nextDynamic(() => import('./TravelMapClient'), { ssr: false })

export default async function TravelPage() {
  const skillMeta = getSkillBySlug('travel')!

  const session = await auth()
  const userId = session?.user?.id

  let communityXp = 0
  let communityMemberCount = 0
  let posts: Array<{
    id: string; title: string; body: string; imageUrl?: string | null; createdAt: Date
    user: { username: string }
    replies: Array<{ id: string; body: string; createdAt: Date; user: { username: string } }>
    upvotes: Array<{ userId: string }>
  }> = []
  let initialPins: Array<{
    id: string; userId: string; name: string; reason: string; emoji: string; mapView: string; x: number; y: number; createdAt: string
  }> = []

  let initialQuests: QuestDTO[] = []
  let communityAdventures: Adventure[] = []

  // Approved member suggestions — separate from the main query so a missing table never blanks the page.
  try {
    communityAdventures = await loadApprovedAdventures(prisma as any)
  } catch {}
  registerCommunityAdventures(communityAdventures)

  try {
    const [communityData, postRows, pinRows, questRows] = await Promise.all([
      getCommunityXpForSkill('TRAVEL' as SkillType),
      (prisma as any).post.findMany({
        where: { skill: 'TRAVEL' },
        orderBy: { createdAt: 'desc' },
        take: 20,
        include: {
          user: { select: { username: true } },
          replies: {
            orderBy: { createdAt: 'asc' },
            include: { user: { select: { username: true } } },
          },
          upvotes: { select: { userId: true } },
        },
      }),
      userId
        ? (prisma as any).travelPin.findMany({
            where: { userId },
            orderBy: { createdAt: 'desc' },
          })
        : Promise.resolve([]),
      userId
        ? (prisma as any).adventureQuest.findMany({
            where: { userId },
            orderBy: { createdAt: 'desc' },
            take: 40,
            // never pull the photo column into the page — it is served lazily
            select: {
              id: true, adventureId: true, rarity: true, status: true, plannedFor: true,
              tasksDone: true, completedDay: true, xpAwarded: true, hasPhoto: true,
            },
          })
        : Promise.resolve([]),
    ])

    communityXp = communityData.xp
    communityMemberCount = communityData.memberCount
    posts = postRows
    initialQuests = questRows.map(serializeQuest)
    initialPins = pinRows.map((p: any) => ({
      ...p,
      createdAt: p.createdAt.toISOString(),
    }))
  } catch {
    // DB not configured
  }

  const streak = computeStreak(
    initialQuests.filter(q => q.status === 'COMPLETED' && q.completedDay).map(q => q.completedDay as string),
    centralDateStr(),
  )

  return (
    <div className="space-y-4">
      {session?.user && <SkillVisitTracker skill="TRAVEL" />}

      <CampProvider today={centralDateStr()} streak={streak}>
        <SkillHeroBar
          skill={skillMeta}
          communityXp={communityXp}
          memberCount={communityMemberCount}
          postCount={posts.length}
          isLoggedIn={!!session?.user}
          backdrop={<CampCanvas slim />}
          belowContent={<CampLinks />}
          reserveBottom="max(7cqw, 64px)"
          slim
        />
      </CampProvider>

      {/* ── ADVENTURE ROLLER ── */}
      <AdventureRoller
        today={centralDateStr()}
        isLoggedIn={!!session?.user}
        initialQuests={initialQuests}
        username={session?.user?.name ?? undefined}
        unlimitedRolls={session?.user?.role === 'ADMIN'}
        communityAdventures={communityAdventures}
      />

      {/* ── SPIN THE WHEEL (with a 1% mystery destination) ── */}
      {/* Map takes ~2/3, Quick Idea ~1/3 on wide screens; stacks on small ones. */}
      <style>{`
        .adv-split { display: grid; grid-template-columns: minmax(0, 1fr); gap: 16px; align-items: start; }
        .adv-split-wheel { position: relative; }
        .adv-wheel-zone { position: relative; height: 280px; }
        @media (min-width: 900px) { .adv-wheel-zone { height: auto; flex: 1 1 0; min-height: 170px; } }
        @media (min-width: 900px) {
          .adv-split { grid-template-columns: minmax(0, 2fr) minmax(0, 1fr); }
          .adv-split-map { grid-column: 1; grid-row: 1; }
          .adv-split-wheel { grid-column: 2; grid-row: 1; }
          /* Quick Idea is exactly as tall as the map: it fills the row instead of setting its height */
          .adv-split { align-items: stretch; }
          .adv-split-wheel > .adv-wheel-card { position: absolute; top: 0; right: 0; bottom: 0; left: 0; overflow: auto; }
        }
      `}</style>
      <div className="adv-split">
        <div className="adv-split-wheel" style={{ minWidth: 0 }}>
          <AdventureWheel today={centralDateStr()} isLoggedIn={!!session?.user} />
        </div>
        {/* ── WORLD MAP ── */}
        <div id="adv-map" className="adv-split-map" style={{ scrollMarginTop: 70, minWidth: 0 }}>
          <TravelMapClient
            initialPins={initialPins}
            isLoggedIn={!!session?.user}
            userId={userId ?? undefined}
          />
        </div>
      </div>

      {/* ── SUGGEST AN ADVENTURE (members → admin review → dice pool) ── */}
      <SubmitAdventure isLoggedIn={!!session?.user} isAdmin={session?.user?.role === 'ADMIN'} />

      {/* ── COMMUNITY POSTS ── */}
      <div id="adv-log" className="rp-card" style={{ padding: 20, borderRadius: 16, scrollMarginTop: 70 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 20, flexWrap: 'wrap' }}>
          <span style={{ fontSize: 20 }}>🗺️</span>
          <h2 style={{
            fontFamily: "'Press Start 2P', monospace",
            fontSize: 10,
            color: 'var(--text-1)',
            margin: 0,
            flex: 1,
          }}>
            Adventure Log
          </h2>
          {posts.length > 0 && (
            <span className="body-text" style={{ fontSize: 11, color: 'var(--text-3)' }}>
              {posts.length} {posts.length === 1 ? 'entry' : 'entries'}
            </span>
          )}
        </div>

        {/* Post form */}
        {session?.user && (
          <div style={{ marginBottom: 24 }}>
            <PostForm skillEnum="TRAVEL" />
          </div>
        )}

        {!session?.user && (
          <div style={{
            marginBottom: 24,
            padding: '14px 18px',
            background: 'rgba(200,155,60,0.05)',
            border: '1px dashed rgba(200,155,60,0.22)',
            borderRadius: 10,
            textAlign: 'center',
          }}>
            <span className="body-text" style={{ fontSize: 12, color: 'var(--text-3)' }}>
              <Link href="/login" style={{ color: 'var(--gold)', textDecoration: 'none' }}>Log in</Link>
              {' '}to share your adventure stories and earn XP ✈️
            </span>
          </div>
        )}

        {/* Posts list */}
        {posts.length === 0 ? (
          <div style={{ textAlign: 'center', padding: '32px 0' }}>
            <div style={{ fontSize: 40, marginBottom: 12 }}>✈️</div>
            <p className="body-text" style={{ fontSize: 13, color: 'var(--text-3)', margin: 0 }}>
              No adventure logs yet — be the first to share!
            </p>
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            {posts.map(post => (
              <div key={post.id} className="post-card" style={{ borderRadius: 12, padding: 16 }}>
                {/* Post header */}
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8 }}>
                  <span style={{
                    fontFamily: "'Press Start 2P', monospace",
                    fontSize: 7,
                    color: 'var(--gold)',
                  }}>
                    {post.user.username}
                  </span>
                  <span className="body-text" style={{ fontSize: 10, color: 'var(--text-3)' }}>
                    · {new Date(post.createdAt).toLocaleDateString('en-US', {
                      month: 'short', day: 'numeric', year: 'numeric',
                    })}
                  </span>
                </div>

                <h3 style={{
                  fontFamily: "'Press Start 2P', monospace",
                  fontSize: 8,
                  color: 'var(--text-1)',
                  margin: '0 0 8px',
                  lineHeight: 1.6,
                }}>
                  {post.title}
                </h3>

                <p className="body-text" style={{
                  fontSize: 13,
                  color: 'var(--text-2)',
                  margin: '0 0 12px',
                  lineHeight: 1.7,
                  whiteSpace: 'pre-wrap',
                }}>
                  {post.body}
                </p>

                {/* Upvote */}
                {session?.user && (
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 10 }}>
                    <UpvoteButton
                      postId={post.id}
                      count={post.upvotes.length}
                      upvoted={post.upvotes.some(u => u.userId === userId)}
                    />
                  </div>
                )}

                {/* Replies */}
                {post.replies.length > 0 && (
                  <div style={{
                    marginTop: 12,
                    borderTop: '1px solid var(--border-dim)',
                    paddingTop: 12,
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 8,
                  }}>
                    {post.replies.map(reply => (
                      <div key={reply.id} style={{
                        background: 'rgba(0,0,0,0.25)',
                        borderRadius: 8,
                        padding: '8px 12px',
                      }}>
                        <div style={{
                          fontFamily: "'Press Start 2P', monospace",
                          fontSize: 6,
                          color: 'var(--gold)',
                          marginBottom: 5,
                        }}>
                          {reply.user.username}
                        </div>
                        <p className="body-text" style={{
                          fontSize: 12,
                          color: 'var(--text-2)',
                          margin: 0,
                          lineHeight: 1.6,
                        }}>
                          {reply.body}
                        </p>
                      </div>
                    ))}
                  </div>
                )}

                {session?.user && <ReplyForm postId={post.id} />}
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Wandering critter + hidden easter eggs */}
      <AdventureSecrets isLoggedIn={!!session?.user} />
    </div>
  )
}
