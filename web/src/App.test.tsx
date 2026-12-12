import { screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { delay, http, HttpResponse } from 'msw'
import { server } from './test/setup'
import { API, completeUser, newUser, renderApp, signedInAs } from './test/utils'

describe('route guards', () => {
  it('sends a visitor who is not logged in to /login', async () => {
    renderApp('/home')
    expect(await screen.findByRole('heading', { name: /log in/i })).toBeInTheDocument()
  })

  it.each(['/home', '/verify'])('sends a user with an incomplete profile from %s to /profile', async (path) => {
    signedInAs(newUser)
    renderApp(path)
    expect(await screen.findByRole('heading', { name: /set up your profile/i })).toBeInTheDocument()
  })

  it('lets a user with a complete profile reach /home', async () => {
    signedInAs(completeUser)
    renderApp('/home')
    expect(await screen.findByText(/hi, asha/i)).toBeInTheDocument()
  })

  it('moves a logged-in user away from /login', async () => {
    signedInAs(completeUser)
    renderApp('/login')
    expect(await screen.findByText(/hi, asha/i)).toBeInTheDocument()
  })

  it('shows the landing page to everyone', async () => {
    renderApp('/')
    expect(await screen.findByRole('link', { name: /get started/i })).toHaveAttribute('href', '/login')
  })
})

describe('reloading with a stored session', () => {
  /** /me needs a token, so a reload (no access token in memory) has to go through refresh. */
  function meNeedsRefresh(refresh: () => Response) {
    localStorage.setItem('saathi.refreshToken', 'stored')
    server.use(
      http.get(`${API}/me`, ({ request }) =>
        request.headers.get('authorization') ? HttpResponse.json(completeUser) : HttpResponse.json({ message: 'x' }, { status: 401 }),
      ),
      http.post(`${API}/auth/refresh`, refresh),
    )
  }

  it.each([
    ['refresh has a network error', () => HttpResponse.error()],
    ['refresh answers 503', () => new HttpResponse(null, { status: 503 })],
  ])('keeps the stored session and offers a retry when %s', async (_name, refresh) => {
    meNeedsRefresh(refresh)
    renderApp('/home')
    expect(await screen.findByText(/could not reach saathi/i)).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: /log in/i })).not.toBeInTheDocument()
    expect(localStorage.getItem('saathi.refreshToken')).toBe('stored')

    server.use(http.post(`${API}/auth/refresh`, () => HttpResponse.json({ accessToken: 'a', refreshToken: 'r' })))
    await userEvent.click(screen.getByRole('button', { name: /try again/i }))
    expect(await screen.findByText(/hi, asha/i)).toBeInTheDocument()
  })

  it('keeps the stored session when /me itself cannot be reached', async () => {
    signedInAs(completeUser)
    server.use(http.get(`${API}/me`, () => HttpResponse.error()))
    renderApp('/home')
    expect(await screen.findByText(/could not reach saathi/i)).toBeInTheDocument()
    expect(localStorage.getItem('saathi.refreshToken')).toBe('old-refresh')
  })

  it('goes to /login when the server rejects the refresh token', async () => {
    meNeedsRefresh(() => HttpResponse.json({ message: 'x' }, { status: 401 }))
    renderApp('/home')
    expect(await screen.findByRole('heading', { name: /log in/i })).toBeInTheDocument()
    expect(localStorage.getItem('saathi.refreshToken')).toBeNull()
  })
})

describe('log out', () => {
  it('signs out at once, even if the server never answers, and still tells the server', async () => {
    signedInAs(completeUser)
    let logoutBody: unknown
    server.use(
      http.post(`${API}/auth/logout`, async ({ request }) => {
        logoutBody = await request.json()
        await delay('infinite')
      }),
    )
    renderApp('/home')
    await userEvent.click(await screen.findByRole('button', { name: /log out/i }))
    expect(await screen.findByRole('heading', { name: /log in/i })).toBeInTheDocument()
    expect(localStorage.getItem('saathi.refreshToken')).toBeNull()
    await vi.waitFor(() => expect(logoutBody).toEqual({ refreshToken: 'old-refresh' }))
  })
})
