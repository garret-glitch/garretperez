'use client'
import { useState } from 'react'
import { useRouter } from 'next/navigation'

export default function DeleteRecipeButton({ id, title }: { id: string; title: string }) {
  const router = useRouter()
  const [busy, setBusy] = useState(false)
  return (
    <button
      disabled={busy}
      onClick={async () => {
        if (!window.confirm(`Delete "${title}" permanently?`)) return
        setBusy(true)
        const res = await fetch('/api/recipes', { method: 'DELETE', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id }) })
        if (res.ok) router.refresh(); else { setBusy(false); window.alert('Could not delete.') }
      }}
      style={{
        background: 'transparent', border: '1px solid rgba(224,122,95,0.5)', color: '#e07a5f', padding: '8px 12px',
        borderRadius: 6, fontSize: 13, cursor: 'pointer', fontFamily: 'Inter, sans-serif', whiteSpace: 'nowrap',
      }}
    >{busy ? 'Deleting…' : '🗑 Delete'}</button>
  )
}
