'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { useSession } from 'next-auth/react'

interface Comment { id: string; body: string; createdAt: string; userId: string; username: string }

export default function ProjectComments({ projectId }: { projectId: string }) {
  const { data: session } = useSession()
  const [comments, setComments] = useState<Comment[]>([])
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')

  useEffect(() => {
    fetch(`/api/project-comments?projectId=${projectId}`, { cache: 'no-store' })
      .then(r => r.json())
      .then(d => setComments(d.comments ?? []))
      .catch(() => {})
  }, [projectId])

  async function submit() {
    if (!text.trim() || busy) return
    setBusy(true); setErr('')
    try {
      const res = await fetch('/api/project-comments', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ projectId, body: text }),
      })
      const d = await res.json()
      if (!res.ok) throw new Error(d.error)
      setComments(c => [d.comment, ...c])
      setText('')
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Could not post comment.')
    } finally {
      setBusy(false)
    }
  }

  async function remove(id: string) {
    const res = await fetch(`/api/project-comments?id=${id}`, { method: 'DELETE' })
    if (res.ok) setComments(c => c.filter(x => x.id !== id))
  }

  const me = session?.user as { id?: string; role?: string } | undefined

  return (
    <div className="rp-card" style={{ padding: '20px 20px 16px', marginTop: 16, borderRadius: 12 }}>
      <h2 style={{ fontFamily: "'Press Start 2P', monospace", fontSize: 9, color: 'var(--text-1)', margin: '0 0 14px' }}>
        Comments ({comments.length})
      </h2>

      {me?.id ? (
        <div style={{ marginBottom: 16 }}>
          <textarea
            className="osrs-input body-text"
            value={text}
            onChange={e => setText(e.target.value)}
            maxLength={1000}
            rows={3}
            placeholder="Leave a comment…"
            style={{ width: '100%', resize: 'vertical', fontSize: 13 }}
          />
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginTop: 8, gap: 8 }}>
            <span className="body-text" style={{ fontSize: 11, color: '#ef4444' }}>{err}</span>
            <button className="osrs-btn" onClick={submit} disabled={busy || !text.trim()}
              style={{ fontSize: 8, padding: '8px 14px', cursor: 'pointer', fontFamily: "'Press Start 2P', monospace" }}>
              {busy ? 'Posting…' : 'Post Comment'}
            </button>
          </div>
        </div>
      ) : (
        <p className="body-text" style={{ fontSize: 13, color: 'var(--text-2)', margin: '0 0 16px' }}>
          <Link href="/login" style={{ color: 'var(--gold)' }}>Log in</Link> or{' '}
          <Link href="/register" style={{ color: 'var(--gold)' }}>create an account</Link> to leave a comment.
        </p>
      )}

      {comments.length === 0 ? (
        <p className="body-text" style={{ fontSize: 12, color: 'var(--text-3)', margin: 0 }}>No comments yet. Be the first!</p>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          {comments.map(c => (
            <div key={c.id} style={{ padding: '10px 12px', background: 'rgba(0,0,0,0.25)', border: '1px solid var(--border-dim)', borderRadius: 8 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, marginBottom: 4 }}>
                <span style={{ fontFamily: "'Press Start 2P', monospace", fontSize: 7, color: 'var(--gold)' }}>{c.username}</span>
                <span className="body-text" style={{ fontSize: 10, color: 'var(--text-3)' }}>
                  {new Date(c.createdAt).toLocaleDateString()}
                  {(me?.id === c.userId || me?.role === 'ADMIN') && (
                    <button onClick={() => remove(c.id)} title="Delete"
                      style={{ marginLeft: 8, background: 'none', border: 0, color: '#ef4444', cursor: 'pointer' }}>✕</button>
                  )}
                </span>
              </div>
              <p className="body-text" style={{ fontSize: 13, color: 'var(--text-1)', margin: 0, lineHeight: 1.5, whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>{c.body}</p>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
