import type { Metadata, Viewport } from 'next'
import './globals.css'

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  maximumScale: 5,
}
import { auth } from '@/auth'
import SkillsPanel from '@/components/SkillsPanel'
import SiteHeader from '@/components/SiteHeader'
import Footer from '@/components/Footer'
import SessionProvider from '@/components/SessionProvider'
import AdminFloatingBar from '@/components/AdminFloatingBar'
import XpTracker from '@/components/XpTracker'
import XpToast from '@/components/XpToast'

const FONTS_URL =
  'https://fonts.googleapis.com/css2?family=Press+Start+2P&family=Inter:wght@400;500;600;700&family=Cinzel:wght@400;600;700;900&family=Crimson+Pro:ital,wght@0,400;0,600;0,700;1,400&family=Rajdhani:wght@400;500;600;700&family=Playfair+Display:wght@400;600;700&display=swap'

const DESCRIPTION = 'Sales professional, builder, creator — personal hub and community platform.'

export const metadata: Metadata = {
  metadataBase: new URL('https://www.garretperez.com'),
  title: 'Garret Perez',
  description: DESCRIPTION,
  verification: { google: 'ZZPwnczcsbpi7NEpLhC7aGMnkTvZsFlSd-I8MHFzkOY' },
  openGraph: {
    type: 'website',
    siteName: "Garret's World",
    title: 'Garret Perez',
    description: DESCRIPTION,
    url: '/',
    images: [{ url: '/og.png', width: 1200, height: 630, alt: 'Garret Perez — Garret’s World' }],
  },
  twitter: {
    card: 'summary_large_image', title: 'Garret Perez', description: DESCRIPTION,
    images: ['/og.png'],
  },
}

export default async function RootLayout({
  children,
}: {
  children: React.ReactNode
}) {
  const session = await auth()

  return (
    <html lang="en">
      <head>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="" />
        <link rel="stylesheet" href={FONTS_URL} />
      </head>
      <body>
        <SessionProvider session={session}>
          <XpTracker />
          <XpToast />
          <AdminFloatingBar isAdmin={session?.user?.role === 'ADMIN'} />
          <div className="flex flex-col min-h-screen" style={{
            background: 'var(--bg-page)',
            paddingTop: session?.user?.role === 'ADMIN' ? 38 : 0,
          }}>
            <a href="#main-content" className="skip-link">Skip to main content</a>
            <SiteHeader />
            <div className="flex flex-1 min-h-0">
              {/* Sidebar — hidden on mobile, shown on md+ */}
              <div className="hidden md:flex md:flex-col md:shrink-0 md:self-stretch">
                <SkillsPanel />
              </div>

              <main id="main-content" tabIndex={-1} className="flex-1 min-w-0 px-4 py-4 sm:px-5 sm:py-5" style={{ outline: 'none' }}>
                {children}
              </main>
            </div>
            <Footer />
          </div>
        </SessionProvider>
      </body>
    </html>
  )
}
