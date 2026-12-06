import Link from 'next/link'

export const metadata = {
  title: "Shared Timer — Android Tester Sign-up · Garret's World",
  description:
    'Help me launch Shared Timer on Google Play. Become an Android tester in 2 minutes — join, install, and keep it installed for 14 days.',
}

/* ───────────────────────────────────────────────────────────────
   FILL THESE IN once the Play Console closed test exists, then push.
   Leave a value as '' and its button shows "Link coming soon".
   - TESTER_GROUP_URL: the Google Group testers must join first
     (leave '' if the test uses an email list instead — step 1 hides).
   - OPT_IN_URL: the closed-test opt-in link from Play Console →
     Testing → Closed testing → Testers → "Copy link".
   ─────────────────────────────────────────────────────────────── */
const TESTER_GROUP_URL = 'https://groups.google.com/g/shared-timer-testers'
const OPT_IN_URL = 'https://play.google.com/apps/testing/com.garretperez.sharedtimer'
const WEB_APP_URL = 'https://shared-timer-garretperez.vercel.app'
const PRIVACY_URL = 'https://shared-timer-garretperez.vercel.app/privacy'

const PIXEL = "'Press Start 2P', monospace"

function LinkButton({ href, label }: { href: string; label: string }) {
  if (!href) {
    return (
      <span
        className="osrs-btn"
        style={{ fontSize: 8, padding: '10px 14px', opacity: 0.45, cursor: 'not-allowed', display: 'inline-block' }}
      >
        Link coming soon
      </span>
    )
  }
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className="osrs-btn"
      style={{ fontSize: 8, padding: '10px 14px', textDecoration: 'none', display: 'inline-block' }}
    >
      {label}
    </a>
  )
}

export default function SharedTimerTestersPage() {
  const steps: { title: string; body: string; href?: string; label?: string; show: boolean }[] = [
    {
      title: 'STEP 1 (do this FIRST): Join the tester group',
      body: 'Join the Google Group first. Google only lets group members use the opt-in link. Sign in to your Google account, then tap “Join group”. If Google sends you to the Groups home page after you sign in, just tap the button below again. Don’t go to step 2 until you’ve joined.',
      href: TESTER_GROUP_URL,
      label: 'Join the group →',
      show: !!TESTER_GROUP_URL || !OPT_IN_URL,
    },
    {
      title: 'STEP 2 (ONLY AFTER step 1): Become a tester',
      body: 'Open the opt-in link on your Android phone (signed in with the same Google account) and tap “Become a tester”. If it says you can’t join, you skipped step 1. Go back and do step 1 first.',
      href: OPT_IN_URL,
      label: 'Become a tester →',
      show: true,
    },
    {
      title: 'STEP 3 (ONLY AFTER step 2): Install it from Google Play',
      body: 'After opting in, tap “Download it on Google Play” and install Shared Timer. Open it once. If the install button doesn’t appear right away, wait a few minutes (sometimes up to an hour) and check again.',
      show: true,
    },
    {
      title: 'Then leave it installed for 14 days',
      body: 'That is the whole job. Leave the app installed and don’t leave the test. You don’t need to use it every day.',
      show: true,
    },
  ]
  const visible = steps.filter((s) => s.show)

  return (
    <div style={{ maxWidth: 680, margin: '0 auto', padding: '8px 0 36px' }}>
      <Link
        href="/skills/projects"
        style={{ fontSize: 8, fontFamily: PIXEL, color: 'var(--text-3)', textDecoration: 'none' }}
      >
        ← Back to Projects
      </Link>

      <h1
        style={{
          fontFamily: PIXEL,
          fontSize: 13,
          color: 'var(--gold)',
          lineHeight: 1.6,
          margin: '18px 0 8px',
        }}
      >
        ⏱ Shared Timer — Android Testers Wanted
      </h1>
      <p className="body-text" style={{ fontSize: 14, color: 'var(--text-2)', lineHeight: 1.7, marginTop: 0 }}>
        I&apos;m about to launch Shared Timer on Google Play, and Google requires{' '}
        <strong style={{ color: 'var(--text-1)' }}>12 testers to stay opted in for 14 days</strong> before I can
        release it. If you have an Android phone, you can help in about two minutes.
      </p>

      <div className="rp-card" style={{ padding: 20, marginTop: 20 }}>
        <h2 style={{ fontFamily: PIXEL, fontSize: 9, color: 'var(--gold)', margin: '0 0 10px' }}>What is it?</h2>
        <p className="body-text" style={{ fontSize: 13, color: 'var(--text-2)', lineHeight: 1.7, margin: 0 }}>
          A countdown timer you share with other people. Make a room, send the 6-character code, and everyone sees
          the same timer. When it hits zero, every phone sounds the alarm, even with the app closed.{' '}
          <a href={WEB_APP_URL} target="_blank" rel="noopener noreferrer" style={{ color: 'var(--gold)' }}>
            Try the web version first
          </a>{' '}
          if you&apos;re curious.
        </p>
      </div>

      <h2 style={{ fontFamily: PIXEL, fontSize: 10, color: 'var(--gold)', margin: '28px 0 14px' }}>How to be a tester</h2>
      <div
        className="rp-card"
        style={{ padding: 14, marginBottom: 14, border: '1px solid rgba(239,68,68,0.55)' }}
      >
        <p className="body-text" style={{ fontSize: 14, color: 'var(--text-1)', lineHeight: 1.6, margin: 0 }}>
          <strong style={{ color: '#ef4444' }}>Do the steps IN ORDER: 1, then 2, then 3.</strong> Step 2 will not
          work until you have finished step 1, and the app will not show up if you search the Play Store. Use your
          Android phone, signed in to the Google account you want to test with.
        </p>
      </div>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        {visible.map((s, i) => (
          <div key={s.title} className="rp-card" style={{ padding: 16, display: 'flex', gap: 14, alignItems: 'flex-start' }}>
            <div
              style={{
                fontFamily: PIXEL,
                fontSize: 11,
                color: '#0d0d14',
                background: 'var(--gold)',
                minWidth: 30,
                height: 30,
                borderRadius: 6,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                flexShrink: 0,
              }}
            >
              {i + 1}
            </div>
            <div style={{ minWidth: 0 }}>
              <div style={{ fontFamily: PIXEL, fontSize: 9, color: 'var(--text-1)', lineHeight: 1.6, marginBottom: 6 }}>
                {s.title}
              </div>
              <p className="body-text" style={{ fontSize: 13, color: 'var(--text-2)', lineHeight: 1.6, margin: 0 }}>
                {s.body}
              </p>
              {s.label && (
                <div style={{ marginTop: 12 }}>
                  <LinkButton href={s.href ?? ''} label={s.label} />
                  {s.href && (
                    <div className="body-text" style={{ fontSize: 11, color: 'var(--text-3)', marginTop: 8, wordBreak: 'break-all' }}>
                      {s.href}
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        ))}
      </div>

      <div className="rp-card" style={{ padding: 20, marginTop: 24 }}>
        <h2 style={{ fontFamily: PIXEL, fontSize: 9, color: 'var(--gold)', margin: '0 0 10px' }}>Good to know</h2>
        <ul className="body-text" style={{ fontSize: 13, color: 'var(--text-2)', lineHeight: 1.8, margin: 0, paddingLeft: 18 }}>
          <li>You need an Android phone and a Google account. Nothing else.</li>
          <li>It&apos;s free. There are no purchases.</li>
          <li>Feedback is welcome but not required. A bug report or idea is a bonus.</li>
          <li>
            Read the{' '}
            <a href={PRIVACY_URL} target="_blank" rel="noopener noreferrer" style={{ color: 'var(--gold)' }}>
              privacy policy
            </a>
            .
          </li>
          <li>When the 14 days are up you can leave the test or keep the app, whichever you like.</li>
        </ul>
      </div>

      <p className="body-text" style={{ fontSize: 13, color: 'var(--text-2)', marginTop: 24, textAlign: 'center' }}>
        Thank you, this really helps. 🙏 — Garret
      </p>
    </div>
  )
}
