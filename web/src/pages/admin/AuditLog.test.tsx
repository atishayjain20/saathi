import { screen, within } from '@testing-library/react'
import { http, HttpResponse } from 'msw'
import { adminUser, API, renderApp, signedInAs } from '../../test/utils'
import { server } from '../../test/setup'

const entry = (id: string, over = {}) => ({
  id,
  action: 'ID_APPROVED',
  admin: { id: 'admin1', name: 'Founder One', deleted: false },
  target: { id: 'user-42', name: 'Asha Rao' },
  details: null,
  createdAt: '2027-01-03T08:30:00.000Z',
  ...over,
})

describe('Admin: audit log', () => {
  it('shows the latest 100 entries in a table, with the target user by name', async () => {
    signedInAs(adminUser)
    let url = ''
    server.use(
      http.get(`${API}/admin/audit-log`, ({ request }) => {
        url = request.url
        return HttpResponse.json([entry('a1'), entry('a2', { action: 'ID_REJECTED', details: { reason: 'blurry' } })])
      }),
    )
    renderApp('/admin/audit-log')
    const table = await screen.findByRole('table')
    expect(url).toContain('limit=100')
    const rows = within(table).getAllByRole('row')
    expect(rows).toHaveLength(3) // header + 2
    expect(rows[1]).toHaveTextContent('ID_APPROVED')
    expect(rows[1]).toHaveTextContent('Founder One')
    expect(rows[1]).toHaveTextContent('Asha Rao')
    expect(rows[2]).toHaveTextContent('blurry')
  })

  it('has fallbacks for a target without a name, no target, a deleted admin, and an admin without a name', async () => {
    signedInAs(adminUser)
    server.use(
      http.get(`${API}/admin/audit-log`, () =>
        HttpResponse.json([
          entry('a1', { target: { id: 'user-9', name: null } }),
          entry('a2', { target: null, action: 'LOGIN' }),
          entry('a3', { admin: { id: 'gone', name: null, deleted: true } }),
          entry('a4', { admin: { id: 'admin2', name: null, deleted: false } }),
        ]),
      ),
    )
    renderApp('/admin/audit-log')
    const rows = within(await screen.findByRole('table')).getAllByRole('row')
    expect(rows[1]).toHaveTextContent('Unknown user')
    expect(rows[2]).not.toHaveTextContent('Unknown user')
    expect(rows[3]).toHaveTextContent('Deleted admin')
    expect(rows[4]).toHaveTextContent('Admin (no profile name)')
    expect(rows[4]).not.toHaveTextContent('Deleted admin')
  })

  it('shows an error with a retry when loading fails', async () => {
    signedInAs(adminUser)
    server.use(http.get(`${API}/admin/audit-log`, () => HttpResponse.error()))
    renderApp('/admin/audit-log')
    expect(await screen.findByRole('alert')).toHaveTextContent(/could not reach saathi/i)
    expect(screen.getByRole('button', { name: /try again/i })).toBeInTheDocument()
  })
})
