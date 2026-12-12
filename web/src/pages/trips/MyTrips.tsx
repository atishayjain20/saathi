import { useState } from 'react'
import { Link } from 'react-router-dom'
import { api, errorMessages, type Trip } from '../../api'
import { Card, LoadFailed } from '../../components'
import { formatDateRange, isOpenTrip } from '../../dates'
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

  return (
    <Card title={title}>
      <h2 className="text-lg font-semibold">{title}</h2>
      <p>{formatDateRange(trip.dateFrom, trip.dateTo)}</p>
      <p>{MODE_LABEL[trip.mode]}, looking for: {LOOKING_FOR_LABEL[trip.lookingFor]}</p>
      {trip.note && <p className="mt-1">{trip.note}</p>}
      <p className="mt-1 font-medium">{trip.status === 'OPEN' ? 'Open' : 'Closed'}</p>
      {errors.length > 0 && <div role="alert" className="error">{errors.map((message) => <p key={message}>{message}</p>)}</div>}
      {trip.status === 'OPEN' && (confirming ? (
        <div className="mt-3">
          <p className="font-medium">Close this trip? Travellers will no longer find it.</p>
          <div className="mt-2 flex flex-wrap gap-2">
            <button type="button" className="btn" disabled={busy} onClick={close}>Yes, close trip</button>
            <button type="button" className="btn-secondary" disabled={busy} onClick={() => setConfirming(false)}>Cancel</button>
          </div>
        </div>
      ) : (
        <div className="mt-3 flex flex-wrap gap-2">
          {isOpenTrip(trip) && <Link to={`/search?trip=${trip.id}`} className="btn">Find companions</Link>}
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
        {data && data.length === 0 && <p>You have not posted any trips yet.</p>}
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
