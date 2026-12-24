import { useState } from 'react'
import { Link } from 'react-router-dom'
import { api, errorMessages, type Trip } from '../../api'
import { Card, LoadFailed } from '../../components'
import { formatDateRangeShort, isOpenTrip } from '../../dates'
import { LOOKING_FOR_LABEL, MODE_LABEL } from '../../labels'
import { useApiData } from '../../useApiData'

function MyTripCard({ trip, onClosed }: { trip: Trip; onClosed: () => void }) {
  const [errors, setErrors] = useState<string[]>([])
  const [confirming, setConfirming] = useState(false)
  const [busy, setBusy] = useState(false)
  const title = `${trip.sourceCity.name} → ${trip.destCity.name}`

  async function close() {
    setBusy(true)
    setErrors([])
    try {
      await api(`/trips/${trip.id}/close`, { method: 'POST' })
      onClosed()
    } catch (error) {
      setErrors(errorMessages(error))
      setBusy(false)
    }
  }

  const open = trip.status === 'OPEN'
  const chip = 'rounded-full bg-surface-muted px-3 py-1 text-sm font-medium'
  return (
    <Card title={title}>
      <div className={`-mx-4 -mt-4 mb-3 flex items-start justify-between gap-3 rounded-t-2xl bg-linear-to-br p-4 text-white ${open ? 'from-pop-from to-pop-to' : 'from-stone-600 to-stone-700'}`}>
        <div>
          <h2 className="text-2xl font-extrabold tracking-tight">{title}</h2>
          <p className="mt-1">{formatDateRangeShort(trip.dateFrom, trip.dateTo)}</p>
        </div>
        <p className={`shrink-0 rounded-full px-3 py-1 text-sm font-semibold ${open ? 'bg-primary-soft text-link' : 'bg-surface-muted text-muted'}`}>{open ? 'Open' : 'Closed'}</p>
      </div>
      <div className="flex flex-wrap gap-2">
        <span className={chip}>{MODE_LABEL[trip.mode]}</span>
        <span className={chip}>Looking for: {LOOKING_FOR_LABEL[trip.lookingFor]}</span>
      </div>
      {trip.note && <p className="mt-3">{trip.note}</p>}
      {errors.length > 0 && <div role="alert" className="error">{errors.map((message) => <p key={message}>{message}</p>)}</div>}
      {open && (confirming ? (
        <div className="mt-3 rounded-xl bg-primary-soft p-3">
          <p className="font-medium">Close this trip? Travellers will no longer find it.</p>
          <div className="mt-2 flex flex-wrap gap-2">
            <button type="button" className="btn" disabled={busy} onClick={close}>Yes, close trip</button>
            <button type="button" className="btn-secondary" disabled={busy} onClick={() => setConfirming(false)}>Cancel</button>
          </div>
        </div>
      ) : (
        <div className="mt-3 flex flex-wrap gap-2">
          {isOpenTrip(trip) && <Link to={`/search?trip=${trip.id}`} className="btn grow">Find companions</Link>}
          <button type="button" className="btn-secondary" onClick={() => setConfirming(true)}>Close trip</button>
        </div>
      ))}
    </Card>
  )
}

export default function MyTrips() {
  const { data, error, loading, setData, retry } = useApiData<Trip[]>('/trips/mine')

  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-2xl font-bold">My trips</h1>
        <Link to="/trips/new" className="btn">Post a trip</Link>
      </div>
      <div className="mt-4">
        {loading && <p role="status">Loading…</p>}
        {error && <LoadFailed messages={error} onRetry={retry} />}
        {data && data.length === 0 && (
          <div className="card text-center">
            <p className="font-medium">You have not posted any trips yet.</p>
            <p className="mt-1 text-muted">Post where and when you are going, and travellers going to the same place on those dates can find you.</p>
          </div>
        )}
        {data && data.length > 0 && (
          <ul className="space-y-4">
            {data.map((trip) => (
              <li key={trip.id}>
                <MyTripCard trip={trip} onClosed={() => setData(data.map((t) => (t.id === trip.id ? { ...t, status: 'CLOSED' } : t)))} />
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  )
}
