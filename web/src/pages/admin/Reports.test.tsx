import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { adminUser, API, renderApp, signedInAs } from '../../test/utils'
import { server } from '../../test/setup'

const report = (id: string, reportedName: string | null, reporterName: string | null = 'Reporter Ravi') => ({
  id,
  reason: 'Harassment',
  details: 'Sent rude messages',
  createdAt: '2027-01-03T08:30:00.000Z',
  reporter: { id: 'r1', name: reporterName },
  reported: { id: `bad-${id}`, name: reportedName, photoUrl: null, verificationStatus: 'APPROVED', bannedAt: null },
})

function listReports() {
  let url = ''
  server.use(
    http.get(`${API}/admin/reports`, ({ request }) => {
      url = request.url
      return HttpResponse.json([report('rep1', 'Rude Rohan'), report('rep2', 'Other Om')])
    }),
  )
  return () => url
}

describe('Admin: reports', () => {
  it('lists open reports with reporter, reason and details', async () => {
    signedInAs(adminUser)
    const url = listReports()
    renderApp('/admin/reports')
    const first = await screen.findByRole('article', { name: /rude rohan/i })
    expect(url()).toContain('status=OPEN')
    expect(first).toHaveTextContent('Reporter Ravi')
    expect(first).toHaveTextContent('Harassment')
    expect(first).toHaveTextContent('Sent rude messages')
  })

  it('shows the reported album photo, and nothing extra when the report is not about a photo', async () => {
    signedInAs(adminUser)
    server.use(
      http.get(`${API}/admin/reports`, () => HttpResponse.json([{ ...report('rep1', 'Rude Rohan'), albumPhotoUrl: 'https://files.test/p1.jpg' }, report('rep2', 'Other Om')])),
    )
    renderApp('/admin/reports')
    const first = await screen.findByRole('article', { name: /rude rohan/i })
    expect(within(first).getByRole('img', { name: 'Reported album photo' })).toHaveAttribute('src', 'https://files.test/p1.jpg')
    const second = screen.getByRole('article', { name: /other om/i })
    expect(within(second).queryByRole('img', { name: 'Reported album photo' })).not.toBeInTheDocument()
  })

  it('dismisses a report and removes the card', async () => {
    signedInAs(adminUser)
    listReports()
    let body: unknown
    server.use(
      http.post(`${API}/admin/reports/rep1/resolve`, async ({ request }) => {
        body = await request.json()
        return new HttpResponse(null, { status: 204 })
      }),
    )
    renderApp('/admin/reports')
    await userEvent.click(within(await screen.findByRole('article', { name: /rude rohan/i })).getByRole('button', { name: /dismiss/i }))
    await vi.waitFor(() => expect(screen.queryByRole('article', { name: /rude rohan/i })).not.toBeInTheDocument())
    expect(body).toEqual({ action: 'DISMISS' })
  })

  it('asks for confirmation before banning, and sends the optional note', async () => {
    signedInAs(adminUser)
    listReports()
    const resolve = vi.fn()
    server.use(
      http.post(`${API}/admin/reports/rep1/resolve`, async ({ request }) => {
        resolve(await request.json())
        return new HttpResponse(null, { status: 204 })
      }),
    )
    const user = userEvent.setup()
    renderApp('/admin/reports')
    const rohan = await screen.findByRole('article', { name: /rude rohan/i })
    await user.click(within(rohan).getByRole('button', { name: /^ban$/i }))
    expect(resolve).not.toHaveBeenCalled()
    expect(within(rohan).getByText(/ban rude rohan/i)).toBeInTheDocument()
    await user.type(within(rohan).getByLabelText(/note/i), 'Clear abuse')
    await user.click(within(rohan).getByRole('button', { name: /confirm ban/i }))
    await vi.waitFor(() => expect(screen.queryByRole('article', { name: /rude rohan/i })).not.toBeInTheDocument())
    expect(resolve).toHaveBeenCalledWith({ action: 'BAN', note: 'Clear abuse' })
  })

  it('lets the admin back out of a ban', async () => {
    signedInAs(adminUser)
    listReports()
    const user = userEvent.setup()
    renderApp('/admin/reports')
    const rohan = await screen.findByRole('article', { name: /rude rohan/i })
    await user.click(within(rohan).getByRole('button', { name: /^ban$/i }))
    await user.click(within(rohan).getByRole('button', { name: /cancel/i }))
    expect(within(rohan).getByRole('button', { name: /^ban$/i })).toBeInTheDocument()
  })

  it('lets the note be up to 500 characters', async () => {
    signedInAs(adminUser)
    listReports()
    const user = userEvent.setup()
    renderApp('/admin/reports')
    const rohan = await screen.findByRole('article', { name: /rude rohan/i })
    await user.click(within(rohan).getByRole('button', { name: /^ban$/i }))
    expect(within(rohan).getByLabelText(/note/i)).toHaveAttribute('maxlength', '500')
  })

  it('shows "Unnamed user" for null names', async () => {
    signedInAs(adminUser)
    server.use(http.get(`${API}/admin/reports`, () => HttpResponse.json([report('rep1', null, null)])))
    renderApp('/admin/reports')
    const card = await screen.findByRole('article', { name: /unnamed user/i })
    expect(card).toHaveTextContent('Reported by Unnamed user')
  })

  it('moves focus to the next report, and to the list heading after the last one', async () => {
    signedInAs(adminUser)
    listReports()
    server.use(http.post(`${API}/admin/reports/:id/resolve`, () => new HttpResponse(null, { status: 204 })))
    const user = userEvent.setup()
    renderApp('/admin/reports')
    await user.click(within(await screen.findByRole('article', { name: /rude rohan/i })).getByRole('button', { name: /dismiss/i }))
    await vi.waitFor(() => expect(screen.queryByRole('article', { name: /rude rohan/i })).not.toBeInTheDocument())
    expect(screen.getByRole('article', { name: /other om/i }).closest('li')).toHaveFocus()
    await user.click(within(screen.getByRole('article', { name: /other om/i })).getByRole('button', { name: /dismiss/i }))
    await vi.waitFor(() => expect(screen.queryByRole('article', { name: /other om/i })).not.toBeInTheDocument())
    expect(screen.getByRole('heading', { name: /open reports/i })).toHaveFocus()
  })

  it('says when there are no open reports', async () => {
    signedInAs(adminUser)
    server.use(http.get(`${API}/admin/reports`, () => HttpResponse.json([])))
    renderApp('/admin/reports')
    expect(await screen.findByText(/no open reports/i)).toBeInTheDocument()
  })
})
