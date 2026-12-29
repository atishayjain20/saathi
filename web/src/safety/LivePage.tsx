import { useEffect, useState } from 'react'
import { BASE_URL } from '../api'
import { SharedLocation } from './LiveLocationCard'

const POLL_MS = 30_000
const ENDED = 'This live location has ended or the link is not valid.'

interface LinkShare {
  firstName: string
  lat: number | null
  lng: number | null
  accuracyM: number | null
  pointAt: string | null
  expiresAt: string
}

type View = { kind: 'loading' } | { kind: 'ended' } | { kind: 'shown'; share: LinkShare; trouble: boolean } | { kind: 'trouble' }

/**
 * What a family member sees from a link: one person's live location, first name only. The token comes from the part of
 * the address after #, which browsers never send to a server, and goes to the API in a header. No login, no app promotion.
 */
export default function LivePage() {
  const [token] = useState(() => window.location.hash.slice(1))
  const [view, setView] = useState<View>(token ? { kind: 'loading' } : { kind: 'ended' })

  useEffect(() => {
    if (!token) return
    let stopped = false
    async function load() {
      try {
        const response = await fetch(`${BASE_URL}/location-shares/link`, { headers: { 'X-Link-Token': token } })
        if (stopped) return
        if (response.status === 404) {
          clearInterval(timer) // ended, expired or never valid: asking again cannot change that
          return setView({ kind: 'ended' })
        }
        if (!response.ok) throw new Error(String(response.status))
        const share = (await response.json()) as LinkShare
        if (!stopped) setView({ kind: 'shown', share, trouble: false })
      } catch {
        // Keep the last location on screen and say we are trying again.
        if (!stopped) setView((current) => (current.kind === 'shown' ? { ...current, trouble: true } : { kind: 'trouble' }))
      }
    }
    const timer = setInterval(load, POLL_MS)
    void load()
    return () => {
      stopped = true
      clearInterval(timer)
    }
  }, [token])

  return (
    <main className="mx-auto min-h-screen max-w-xl space-y-3 px-5 py-6">
      <meta name="robots" content="noindex" />
      {view.kind === 'loading' && <p role="status">Waking up… this can take up to a minute.</p>}
      {view.kind === 'trouble' && <p role="status">Could not reach Saathi. Trying again…</p>}
      {view.kind === 'ended' && <p role="status" className="rounded-2xl bg-surface-muted p-4 font-medium">{ENDED}</p>}
      {view.kind === 'shown' && (
        <>
          <section aria-label="Live location" className="rounded-3xl bg-surface p-5 text-sm">
            <SharedLocation name={view.share.firstName} share={view.share} />
          </section>
          {view.trouble && <p role="status" className="text-sm font-medium">Could not reach Saathi. Trying again…</p>}
          <p>
            If you think {view.share.firstName} is in danger, call <a href="tel:112" className="font-bold text-link underline">112</a>.
          </p>
        </>
      )}
    </main>
  )
}
