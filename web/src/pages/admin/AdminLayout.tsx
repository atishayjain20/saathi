import { NavLink, Outlet } from 'react-router-dom'

const tabs = [
  ['/admin/verifications', 'ID checks'],
  ['/admin/reports', 'Reports'],
  ['/admin/reviews', 'Low ratings'],
  ['/admin/banned', 'Banned'],
  ['/admin/audit-log', 'Audit log'],
]

export default function AdminLayout() {
  return (
    <div>
      <h1 className="h1">Admin</h1>
      <nav aria-label="Admin" className="mt-3 flex gap-1 overflow-x-auto border-b border-line">
        {tabs.map(([to, label]) => (
          <NavLink
            key={to}
            to={to}
            className={({ isActive }) =>
              `inline-flex min-h-11 shrink-0 items-center border-b-[3px] px-4 ${isActive ? 'border-primary font-bold text-primary' : 'border-transparent font-medium text-ink'}`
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
