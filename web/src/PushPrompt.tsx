import { useState } from 'react'
import { ErrorList } from './components'
import { PROMPT_DISMISSED_KEY, usePush } from './push'

/** Asks in the app first, so the browser's own permission dialog opens only after "Turn on". "Not now" is remembered on this device; Settings stays the way back. */
export default function PushPrompt({ question, className = '' }: { question: string; className?: string }) {
  const push = usePush()
  const [dismissed, setDismissed] = useState(() => localStorage.getItem(PROMPT_DISMISSED_KEY) === 'yes')
  // iPhone Safari tabs cannot show the permission dialog, so only Settings (which explains the Home Screen step) offers it there.
  if (dismissed || !push.available || push.support === 'ios-home-screen' || push.permission !== 'default' || push.enabled) return null
  return (
    <section aria-label="Notifications" className={`bg-primary-soft ${className}`}>
      <p className="font-medium">{question}</p>
      <ErrorList messages={push.errors} />
      <div className="flex flex-wrap gap-x-2">
        <button type="button" className="btn btn-sm" disabled={push.busy} onClick={push.enable}>Turn on</button>
        <button type="button" className="inline-flex min-h-11 items-center px-3 font-bold text-link underline" disabled={push.busy} onClick={() => (localStorage.setItem(PROMPT_DISMISSED_KEY, 'yes'), setDismissed(true))}>Not now</button>
      </div>
    </section>
  )
}
