'use client'
import { useSession } from 'next-auth/react'
import GodModeToggle, { useGodMode } from '@/components/GodModeToggle'
import BossHunterGame from '@/components/boss-hunter/BossHunterGame'

// The game itself lives in a shared component so the standalone Android app (mobile/boss-hunter)
// runs the exact same code. The website adds login-based unlocks, God Mode, and the online boards,
// and a logged-in player's gear + times sync to their account (the app uses the same API with a token).
export default function BossHunterPage() {
  const { data: session } = useSession()
  const isAdmin = (session?.user as { role?: string } | undefined)?.role === 'ADMIN'
  const { on: godOn } = useGodMode()
  const username = session?.user?.name
  return (
    <BossHunterGame
      isAdmin={isAdmin}
      godOn={godOn}
      godToggle={<GodModeToggle style={{ fontSize: 7, padding: '4px 10px' }} />}
      online
      account={username ? { username } : null}
    />
  )
}
