import { screen, act } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { API, newUser, renderApp } from '../test/utils'
import { server } from '../test/setup'

async function enterPhone(user: ReturnType<typeof userEvent.setup>, digits: string) {
  await user.type(screen.getByLabelText(/mobile number/i), digits)
  await user.click(screen.getByRole('button', { name: /send otp/i }))
}

describe('Login', () => {
  it('rejects a phone number that is not 10 digits starting 6-9 and sends nothing', async () => {
    const otpRequest = vi.fn()
    server.use(http.post(`${API}/auth/otp/request`, () => (otpRequest(), new HttpResponse(null, { status: 204 }))))
    const user = userEvent.setup()
    renderApp('/login')
    expect(await screen.findByText('+91')).toBeInTheDocument()

    await enterPhone(user, '5123456789')
    expect(await screen.findByRole('alert')).toHaveTextContent(/10-digit.*starting with 6, 7, 8 or 9/i)
    expect(otpRequest).not.toHaveBeenCalled()
  })

  it('sends the OTP with the +91 prefix and shows the code step', async () => {
    let body: unknown
    server.use(
      http.post(`${API}/auth/otp/request`, async ({ request }) => {
        body = await request.json()
        return new HttpResponse(null, { status: 204 })
      }),
    )
    const user = userEvent.setup()
    renderApp('/login')
    await enterPhone(user, '9876543210')
    expect(await screen.findByLabelText(/6-digit code/i)).toBeInTheDocument()
    expect(body).toEqual({ phone: '+919876543210' })
  })

  it.each([
    [429, /too many requests/i],
    [403, /can.?t be used/i],
  ])('shows a clear message when sending the OTP returns %i', async (status, message) => {
    server.use(
      http.post(`${API}/auth/otp/request`, () => HttpResponse.json({ statusCode: status, message: 'x' }, { status })),
    )
    const user = userEvent.setup()
    renderApp('/login')
    await enterPhone(user, '9876543210')
    expect(await screen.findByRole('alert')).toHaveTextContent(message)
  })

  it('shows only the suspended message when the number belongs to a suspended account', async () => {
    server.use(
      http.post(`${API}/auth/otp/request`, () =>
        HttpResponse.json({ statusCode: 403, message: 'Account suspended', code: 'ACCOUNT_SUSPENDED' }, { status: 403 }),
      ),
    )
    const user = userEvent.setup()
    renderApp('/login')
    await enterPhone(user, '9876543210')
    expect(await screen.findByRole('alert')).toHaveTextContent('Your account has been suspended')
    expect(screen.queryByText(/can.?t be used/i)).not.toBeInTheDocument()
  })

  async function reachCodeStep(user: ReturnType<typeof userEvent.setup>) {
    server.use(http.post(`${API}/auth/otp/request`, () => new HttpResponse(null, { status: 204 })))
    renderApp('/login')
    await enterPhone(user, '9876543210')
    await screen.findByLabelText(/6-digit code/i)
  }

  it('shows "wrong code" on 401 and keeps the user on the code step', async () => {
    server.use(http.post(`${API}/auth/otp/verify`, () => HttpResponse.json({ message: 'bad' }, { status: 401 })))
    const user = userEvent.setup()
    await reachCodeStep(user)
    await user.type(screen.getByLabelText(/6-digit code/i), '123456')
    await user.click(screen.getByRole('button', { name: /verify/i }))
    expect(await screen.findByRole('alert')).toHaveTextContent(/wrong or has expired/i)
    expect(screen.getByLabelText(/6-digit code/i)).toBeInTheDocument()
  })

  it('does not call verify until the code has 6 digits', async () => {
    const verify = vi.fn()
    server.use(http.post(`${API}/auth/otp/verify`, () => (verify(), HttpResponse.json({}, { status: 401 }))))
    const user = userEvent.setup()
    await reachCodeStep(user)
    await user.type(screen.getByLabelText(/6-digit code/i), '12345')
    await user.click(screen.getByRole('button', { name: /verify/i }))
    expect(await screen.findByRole('alert')).toHaveTextContent(/6-digit code/i)
    expect(verify).not.toHaveBeenCalled()
  })

  it('signs in and sends a new user to profile setup', async () => {
    server.use(
      http.post(`${API}/auth/otp/verify`, () =>
        HttpResponse.json({ accessToken: 'a', refreshToken: 'r', user: newUser, isNewUser: true }),
      ),
    )
    const user = userEvent.setup()
    await reachCodeStep(user)
    await user.type(screen.getByLabelText(/6-digit code/i), '123456')
    await user.click(screen.getByRole('button', { name: /verify/i }))
    expect(await screen.findByRole('heading', { name: /set up your profile/i })).toBeInTheDocument()
    expect(localStorage.getItem('saathi.refreshToken')).toBe('r')
  })

  it('offers "Resend OTP" only after 30 seconds', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    await reachCodeStep(user)
    expect(screen.queryByRole('button', { name: /resend otp/i })).not.toBeInTheDocument()
    expect(screen.getByText(/resend in 30 ?s/i)).toBeInTheDocument()
    await act(async () => {
      vi.advanceTimersByTime(30_000)
    })
    expect(await screen.findByRole('button', { name: /resend otp/i })).toBeInTheDocument()
  })
})
