import { NavLink, Outlet } from 'react-router-dom'

const tabs = [
  ['/admin/verifications', 'ID checks'],
  ['/admin/reports', 'Reports'],
  ['/admin/banned', 'Banned'],
  ['/admin/audit-log', 'Audit log'],
]

export default function AdminLayout() {
  return (
    <div>
      <h1 className="text-2xl font-bold">Admin</h1>
      <nav aria-label="Admin" className="mt-3 flex flex-wrap gap-2">
        {tabs.map(([to, label]) => (
          <NavLink
            key={to}
            to={to}
            className={({ isActive }) =>
              `inline-flex min-h-11 items-center rounded-lg border px-4 font-medium ${isActive ? 'border-primary bg-primary text-on-primary' : 'border-line-strong bg-surface text-ink'}`
            }
          >
            {label}
          </NavLink>
        ))}
      </nav>
      <div className="mt-5">
        <Outlet />
      </div>
    </div>
  )
}
