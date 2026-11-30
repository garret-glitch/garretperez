import type { Metadata } from 'next'
import Link from 'next/link'
import MedalMaker from './MedalMaker'

export const metadata: Metadata = {
  title: "Medal Maker | Garret's World",
  description: 'Design a custom two-tone "Medal of the Month" coin and download it as a 3D-printable STL.',
}

export default function MedalMakerPage() {
  return (
    <div className="space-y-6">
      <Link
        href="/skills/projects"
        style={{ fontSize: 8, fontFamily: "'Press Start 2P', monospace", color: 'var(--text-3)', textDecoration: 'none' }}
      >
        ← Back to Projects
      </Link>
      <div>
        <div style={{ fontSize: 8, letterSpacing: '0.28em', color: 'var(--gold)', fontFamily: "'Press Start 2P', monospace" }}>
          RECOGNITION PROGRAM
        </div>
        <h1 style={{ fontFamily: "'Press Start 2P', monospace", fontSize: 16, color: 'var(--gold)', marginTop: 10, lineHeight: 1.5 }}>
          Medal of the Month Maker
        </h1>
        <p className="body-text" style={{ fontSize: 14, color: 'var(--text-2)', marginTop: 8 }}>
          Type the title and winner, preview the coin, download the STL for your 3D printer.
        </p>
      </div>
      <MedalMaker />
    </div>
  )
}
