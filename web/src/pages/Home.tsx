import { Link } from 'react-router-dom'
import { useAuth } from '../auth'

const bannerText = {
  NONE: 'You are not verified yet. Verify your ID to send and accept requests.',
  PENDING: 'Your ID is under review. We will finish within 24 hours.',
  APPROVED: 'You are verified.',
  REJECTED: 'Your ID was rejected. Please try again with a clearer image or a different ID.',
}

export default function Home() {
  const { user } = useAuth()
  const status = user!.verificationStatus
  const firstName = user!.name?.split(' ')[0]

  return (
    <div className="space-y-5">
      <h1 className="text-2xl font-bold">Hi, {firstName}</h1>
      <div role="status" className="card">
        <p>{bannerText[status]}</p>
        {(status === 'NONE' || status === 'REJECTED') && (
          <Link to="/verify" className="btn mt-3 w-full">Verify my ID</Link>
        )}
      </div>
      <div className="grid gap-3">
        {['Post a trip', 'Find travellers'].map((label) => (
          <button key={label} type="button" disabled className="btn flex-col">
            {label}
            <span className="text-sm font-normal">Coming soon</span>
          </button>
        ))}
      </div>
    </div>
  )
}
