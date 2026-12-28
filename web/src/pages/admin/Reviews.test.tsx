import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { adminUser, API, renderApp, signedInAs } from '../../test/utils'
import { server } from '../../test/setup'

const review = (id: string, revieweeName: string | null, over: Record<string, unknown> = {}) => ({
  id,
  stars: 1,
  comment: 'Cancelled at the last minute and was rude',
  createdAt: '2027-01-30T08:30:00.000Z',
  trip: { destCity: 'Manali', dateFrom: '2027-01-20', dateTo: '2027-01-24' },
  reviewer: { id: 'r1', name: 'Reviewer Ravi' },
  reviewee: { id: `bad-${id}`, name: revieweeName, photoUrl: null, verificationStatus: 'APPROVED', bannedAt: null },
  revieweeReportedReviewer: false,
  ...over,
})

function listReviews(items = [review('rv1', 'Rude Rohan'), review('rv2', 'Other Om', { stars: 2, comment: null })]) {
  server.use(http.get(`${API}/admin/reviews`, () => HttpResponse.json(items)))
}
function serveResolve() {
  const calls: { id: string; body: unknown }[] = []
  server.use(
    http.post(`${API}/admin/reviews/:id/resolve`, async ({ request, params }) => {
      calls.push({ id: String(params.id), body: await request.json() })
      return new HttpResponse(null, { status: 204 })
    }),
  )
  return calls
}

describe('Admin: low ratings', () => {
  beforeEach(() => signedInAs(adminUser))

  it('has a "Low ratings" tab', async () => {
    listReviews()
    renderApp('/admin/reviews')
    expect(await screen.findByRole('link', { name: 'Low ratings' })).toHaveAttribute('href', '/admin/reviews')
  })

  it('lists each low rating with stars, comment, reviewer, date and trip', async () => {
    listReviews()
    renderApp('/admin/reviews')
    const card = await screen.findByRole('article', { name: /rude rohan/i })
    expect(card).toHaveTextContent('1 of 5 stars')
    expect(card).toHaveTextContent('Cancelled at the last minute and was rude')
    expect(card).toHaveTextContent('By Reviewer Ravi on')
    expect(card).toHaveTextContent('Manali')
    expect(card).toHaveTextContent('ID status: approved')
    expect(screen.getByRole('article', { name: /other om/i })).toHaveTextContent('No comment')
  })

  it('warns when the rated person has reported this reviewer', async () => {
    listReviews([review('rv1', 'Rude Rohan', { revieweeReportedReviewer: true }), review('rv2', 'Other Om')])
    renderApp('/admin/reviews')
    expect(await screen.findByRole('article', { name: /rude rohan/i })).toHaveTextContent('Rude Rohan has reported this reviewer')
    expect(screen.getByRole('article', { name: /other om/i })).not.toHaveTextContent('has reported this reviewer')
  })

  it.each([
    ['Keep', 'KEEP'],
    ['Hide rating', 'HIDE'],
  ])('%s sends %s and removes the card', async (button, action) => {
    listReviews()
    const calls = serveResolve()
    renderApp('/admin/reviews')
    await userEvent.click(within(await screen.findByRole('article', { name: /rude rohan/i })).getByRole('button', { name: button }))
    await vi.waitFor(() => expect(screen.queryByRole('article', { name: /rude rohan/i })).not.toBeInTheDocument())
    expect(calls).toEqual([{ id: 'rv1', body: { action } }])
  })

  it('asks for confirmation before banning, and sends the optional note', async () => {
    listReviews()
    const calls = serveResolve()
    const user = userEvent.setup()
    renderApp('/admin/reviews')
    const rohan = await screen.findByRole('article', { name: /rude rohan/i })
    await user.click(within(rohan).getByRole('button', { name: /^ban$/i }))
    expect(calls).toHaveLength(0)
    expect(within(rohan).getByText(/ban rude rohan/i)).toBeInTheDocument()
    expect(within(rohan).getByLabelText(/note/i)).toHaveAttribute('maxlength', '500')
    await user.type(within(rohan).getByLabelText(/note/i), 'Clear abuse')
    await user.click(within(rohan).getByRole('button', { name: /confirm ban/i }))
    await vi.waitFor(() => expect(screen.queryByRole('article', { name: /rude rohan/i })).not.toBeInTheDocument())
    expect(calls).toEqual([{ id: 'rv1', body: { action: 'BAN', note: 'Clear abuse' } }])
  })

  it('lets the admin back out of a ban', async () => {
    listReviews()
    const user = userEvent.setup()
    renderApp('/admin/reviews')
    const rohan = await screen.findByRole('article', { name: /rude rohan/i })
    await user.click(within(rohan).getByRole('button', { name: /^ban$/i }))
    await user.click(within(rohan).getByRole('button', { name: /cancel/i }))
    expect(within(rohan).getByRole('button', { name: /^ban$/i })).toBeInTheDocument()
  })

  it('shows a 409 inside the card and keeps the card', async () => {
    listReviews()
    server.use(http.post(`${API}/admin/reviews/:id/resolve`, () => HttpResponse.json({ statusCode: 409, message: 'Review is already checked' }, { status: 409 })))
    renderApp('/admin/reviews')
    const rohan = await screen.findByRole('article', { name: /rude rohan/i })
    await userEvent.click(within(rohan).getByRole('button', { name: 'Keep' }))
    expect(await within(rohan).findByRole('alert')).toHaveTextContent('Review is already checked')
  })

  it('shows "Unnamed user" for null names', async () => {
    listReviews([review('rv1', null)])
    renderApp('/admin/reviews')
    expect(await screen.findByRole('article', { name: /unnamed user/i })).toBeInTheDocument()
  })

  it('says when there is nothing to check, and shows an error with Try again when loading fails', async () => {
    listReviews([])
    const { unmount } = renderApp('/admin/reviews')
    expect(await screen.findByText('No low ratings to check.')).toBeInTheDocument()
    unmount()
    server.use(http.get(`${API}/admin/reviews`, () => HttpResponse.error()))
    renderApp('/admin/reviews')
    expect(await screen.findByRole('button', { name: 'Try again' })).toBeInTheDocument()
  })
})
