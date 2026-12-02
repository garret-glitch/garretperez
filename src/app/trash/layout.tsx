import React from 'react'

export const metadata = {
  title: 'Trash Can',
  manifest: '/trash.webmanifest',
  robots: { index: false, follow: false },
  referrer: 'no-referrer' as const,
}

export default function TrashLayout({ children }: { children: React.ReactNode }) {
  return (
    <div style={{ position: 'fixed', inset: 0, zIndex: 9999, overflowY: 'auto', background: 'var(--bg-page)' }}>
      {children}
    </div>
  )
}
