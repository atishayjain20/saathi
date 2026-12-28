import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'
import type { VerificationStatus } from '../api'
import { ageFrom } from '../dates'
import { useAuth } from '../auth'
import { Avatar, Verified } from '../components'

const ID_STATUS: Record<VerificationStatus, string> = { NONE: 'Not verified', PENDING: 'Under review', APPROVED: 'Verified', REJECTED: 'Rejected' }

const CHEVRON = (
  <svg aria-hidden="true" viewBox="0 0 24 24" className="size-6 shrink-0 text-muted" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><path d="M9 5l7 7-7 7" /></svg>
)

function HubRow({ to, label, status }: { to: string; label: string; status?: ReactNode }) {
  return (
    <li>
      <Link to={to} className="flex min-h-14 items-center gap-3 border-b border-line py-2 text-base font-semibold hover:bg-surface-muted">
        <span className="grow">{label}</span>
        {status && <span className="text-sm font-medium text-muted">{status}</span>}
        {CHEVRON}
      </Link>
    </li>
  )
}

/** The Profile tab: who you are, and the pages that used to sit in the header. */
export default function Me() {
  const { user, signOut } = useAuth()
  const me = user!
  const facts = [me.dob && `${ageFrom(me.dob)}`, me.homeCity?.name].filter(Boolean).join(' · ')
  return (
    <div>
      <div className="flex flex-col items-center gap-2 pt-4 text-center">
        <Avatar url={me.photoUrl} name={me.name} className="size-30 text-5xl" />
        <h1 className="h1">{me.name ?? 'Your profile'}{me.verificationStatus === 'APPROVED' && <Verified />}</h1>
        {facts && <p className="text-muted">{facts}</p>}
        {me.verificationStatus !== 'APPROVED' && me.profileComplete && <p className="text-sm font-medium text-muted">ID check: {ID_STATUS[me.verificationStatus]}</p>}
      </div>
      <ul className="mt-6 border-t border-line">
        <HubRow to="/profile" label={me.profileComplete ? 'Edit profile' : 'Set up your profile'} />
        {me.profileComplete && <HubRow to="/verify" label="ID check" status={ID_STATUS[me.verificationStatus]} />}
        {me.profileComplete && <HubRow to="/trips" label="My trips" />}
        <HubRow to="/settings" label="Settings" />
        {me.role === 'ADMIN' && <HubRow to="/admin/verifications" label="Admin" />}
      </ul>
      <button type="button" onClick={signOut} className="mt-4 inline-flex min-h-13 w-full items-center justify-center rounded-full text-base font-bold text-link hover:bg-surface-muted">Log out</button>
    </div>
  )
}
