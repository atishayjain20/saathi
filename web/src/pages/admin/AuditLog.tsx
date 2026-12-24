import { LoadFailed } from '../../components'
import { formatDateTime } from '../../dates'
import { useApiData } from '../../useApiData'

interface Entry {
  id: string
  action: string
  admin: { id: string; name: string | null; deleted: boolean }
  target: { id: string; name: string | null } | null
  details: unknown
  createdAt: string
}

const detailsText = (details: unknown) => (details == null ? '' : typeof details === 'string' ? details : JSON.stringify(details))

export default function AuditLog() {
  const { data, error, loading, retry } = useApiData<Entry[]>('/admin/audit-log?limit=100')

  if (loading) return <p role="status">Loading…</p>
  if (error) return <LoadFailed messages={error} onRetry={retry} />
  if (data!.length === 0) return <p>Nothing has been logged yet.</p>
  return (
    // A scrollable region needs to be focusable so keyboard users can scroll the table sideways.
    <div role="region" aria-label="Audit log entries" tabIndex={0} className="overflow-x-auto">
      <table className="w-full min-w-[40rem] border-collapse text-left text-sm">
        <thead>
          <tr className="border-b border-stone-400">
            {['When', 'Action', 'Admin', 'Target user', 'Details'].map((heading) => (
              <th key={heading} scope="col" className="p-2 font-semibold">{heading}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {data!.map((entry) => (
            <tr key={entry.id} className="border-b border-stone-200 align-top">
              <td className="p-2">{formatDateTime(entry.createdAt)}</td>
              <td className="p-2 font-mono">{entry.action}</td>
              <td className="p-2">{entry.admin.name ?? (entry.admin.deleted ? 'Deleted admin' : 'Admin (no profile name)')}</td>
              <td className="p-2">{entry.target ? (entry.target.name ?? 'Unknown user') : ''}</td>
              <td className="p-2">{detailsText(entry.details)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
