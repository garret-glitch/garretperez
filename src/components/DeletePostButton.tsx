'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'

export default function DeletePostButton({ postId }: { postId: string }) {
  const router = useRouter()
  const [busy, setBusy] = useState(false)

  async function del() {
    if (busy || !confirm('Delete this post? This cannot be undone.')) return
    setBusy(true)
    try {
      const res = await fetch('/api/admin/delete-post', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ postId }),
      })
      if (!res.ok) throw new Error()
      router.refresh()
    } catch {
      alert('Could not delete the post.')
      setBusy(false)
    }
  }

  return (
    <button
      onClick={del}
      disabled={busy}
      title="Delete post"
      className="rounded border border-[#8a4a4a] text-[#e09090] hover:bg-[#3a1a1a] shrink-0"
      style={{ fontSize: 7, padding: '3px 6px', cursor: 'pointer', background: 'none' }}
    >
      {busy ? '…' : '🗑 Delete'}
    </button>
  )
}
