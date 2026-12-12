import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { adminUser, API, renderApp, signedInAs } from '../../test/utils'
import { server } from '../../test/setup'

const banned = (id: string, name: string | null) => ({ id, name, photoUrl: null, bannedAt: '2027-01-03T08:30:00.000Z', banReason: 'Harassment' })

function listBanned(items = [banned('b1', 'Rude Rohan'), banned('b2', null)]) {
  let url = ''
  server.use(
    http.get(`${API}/admin/users`, ({ request }) => {
      url = request.url
      return HttpResponse.json(items)
    }),
  )
  return () => url
}

describe('Admin: banned users', () => {
  beforeEach(() => signedInAs(adminUser))

  it('is reachable from the admin tabs and lists banned users with the reason', async () => {
    const url = listBanned()
    renderApp('/admin/verifications')
    server.use(http.get(`${API}/admin/verifications`, () => HttpResponse.json([])))
    await userEvent.click(await screen.findByRole('link', { name: 'Banned' }))
    const rohan = await screen.findByRole('article', { name: 'Rude Rohan' })
    expect(url()).toContain('banned=true')
    expect(rohan).toHaveTextContent('Harassment')
    expect(screen.getByRole('article', { name: 'Unnamed user' })).toBeInTheDocument()
  })

  it('asks for confirmation before unbanning, then removes the user from the list', async () => {
    listBanned()
    const unban = vi.fn()
    server.use(http.post(`${API}/admin/users/b1/unban`, () => (unban(), new HttpResponse(null, { status: 204 }))))
    const user = userEvent.setup()
    renderApp('/admin/banned')
    const rohan = within(await screen.findByRole('article', { name: 'Rude Rohan' }))
    await user.click(rohan.getByRole('button', { name: /^unban$/i }))
    expect(unban).not.toHaveBeenCalled()
    expect(rohan.getByText(/unban rude rohan/i)).toBeInTheDocument()
    await user.click(rohan.getByRole('button', { name: /confirm unban/i }))
    await vi.waitFor(() => expect(screen.queryByRole('article', { name: 'Rude Rohan' })).not.toBeInTheDocument())
    expect(unban).toHaveBeenCalledOnce()
    expect(screen.getByRole('article', { name: 'Unnamed user' }).closest('li')).toHaveFocus()
  })

  it('shows the server message on 409 (not banned any more) with a Reload button', async () => {
    listBanned()
    server.use(http.post(`${API}/admin/users/b1/unban`, () => HttpResponse.json({ statusCode: 409, message: 'User is not banned' }, { status: 409 })))
    const user = userEvent.setup()
    renderApp('/admin/banned')
    const rohan = within(await screen.findByRole('article', { name: 'Rude Rohan' }))
    await user.click(rohan.getByRole('button', { name: /^unban$/i }))
    await user.click(rohan.getByRole('button', { name: /confirm unban/i }))
    expect(await rohan.findByRole('alert')).toHaveTextContent('User is not banned')
    expect(rohan.getByRole('button', { name: /reload/i })).toBeInTheDocument()
  })

  it('says when nobody is banned', async () => {
    listBanned([])
    renderApp('/admin/banned')
    expect(await screen.findByText(/no banned users/i)).toBeInTheDocument()
  })
})
