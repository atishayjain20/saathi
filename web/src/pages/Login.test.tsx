import { screen, act, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { API, newUser, renderApp } from '../test/utils'
import { server } from '../test/setup'
import { loadContacts, saveContacts } from '../safety/contacts'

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

  it('shows the server text when the number has reached the account limit, so the user knows to contact support', async () => {
    server.use(
      http.post(`${API}/auth/otp/verify`, () =>
        HttpResponse.json(
          { statusCode: 403, message: 'We could not create an account for this number. Please contact support.', code: 'ACCOUNT_LIMIT' },
          { status: 403 },
        ),
      ),
    )
    server.use(http.post(`${API}/auth/otp/request`, () => new HttpResponse(null, { status: 204 })))
    const user = userEvent.setup()
    renderApp('/login')
    await enterPhone(user, '9876543210')
    await user.type(await screen.findByLabelText(/6-digit code/i), '123456')
    await user.click(screen.getByRole('button', { name: /verify/i }))
    expect(await screen.findByRole('alert')).toHaveTextContent('We could not create an account for this number. Please contact support.')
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

  describe('emergency contacts on a shared phone', () => {
    const asha = { userId: 'u1', senderName: 'Asha', contacts: [{ name: 'Ravi', phone: '+919812345678' }] }
    const signInAs = async (account: typeof newUser) => {
      server.use(http.post(`${API}/auth/otp/verify`, () => HttpResponse.json({ accessToken: 'a', refreshToken: 'r', user: account, isNewUser: false })))
      const user = userEvent.setup()
      await reachCodeStep(user)
      await user.type(screen.getByLabelText(/6-digit code/i), '123456')
      await user.click(screen.getByRole('button', { name: /verify/i }))
      await vi.waitFor(() => expect(localStorage.getItem('saathi.refreshToken')).toBe('r'))
    }

    it("are removed when a different person signs in (the first person's session only expired)", async () => {
      saveContacts(asha)
      await signInAs({ ...newUser, id: 'u2' })
      expect(localStorage.getItem('saathi.emergencyContacts')).toBeNull()
    })

    it('stay when the same person signs in again', async () => {
      saveContacts(asha)
      await signInAs({ ...newUser, id: 'u1' })
      expect(loadContacts().contacts).toHaveLength(1)
    })
  })

  const termsRequired = () => HttpResponse.json({ statusCode: 400, message: 'Accept the terms to continue', code: 'TERMS_REQUIRED' }, { status: 400 })

  it('first submits the code with no acceptTerms and shows no checkbox, only a line saying continuing means agreeing', async () => {
    const bodies: unknown[] = []
    server.use(http.post(`${API}/auth/otp/verify`, async ({ request }) => (bodies.push(await request.json()), HttpResponse.json({ accessToken: 'a', refreshToken: 'r', user: newUser }))))
    const user = userEvent.setup()
    await reachCodeStep(user)
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument()
    const line = screen.getByText(/by continuing you agree to the/i)
    for (const [name, href] of [['Terms', '/terms'], ['Privacy Policy', '/privacy']]) {
      const link = within(line).getByRole('link', { name })
      expect(link).toHaveAttribute('href', href)
      expect(link).toHaveAttribute('target', '_blank')
      expect(link).toHaveAttribute('rel', expect.stringContaining('noopener'))
    }
    await user.type(screen.getByLabelText(/6-digit code/i), '123456')
    await user.click(screen.getByRole('button', { name: /verify/i }))
    await screen.findByRole('heading', { name: /set up your profile/i })
    expect(bodies).toEqual([{ phone: '+919876543210', code: '123456' }])
  })

  it('for a new user (400 TERMS_REQUIRED) shows the checkbox; resubmits the same code with acceptTerms: true once ticked', async () => {
    const bodies: Record<string, unknown>[] = []
    server.use(
      http.post(`${API}/auth/otp/verify`, async ({ request }) => {
        const body = (await request.json()) as Record<string, unknown>
        bodies.push(body)
        return body.acceptTerms ? HttpResponse.json({ accessToken: 'a', refreshToken: 'r', user: newUser, isNewUser: true }) : termsRequired()
      }),
    )
    const user = userEvent.setup()
    await reachCodeStep(user)
    await user.type(screen.getByLabelText(/6-digit code/i), '123456')
    await user.click(screen.getByRole('button', { name: /verify/i }))
    const checkbox = await screen.findByRole('checkbox', { name: /18 or older and agree to the terms and privacy policy/i })
    expect(checkbox).not.toBeChecked()
    expect(screen.getByLabelText(/6-digit code/i)).toHaveValue('123456')
    expect(await screen.findByRole('alert')).toHaveTextContent(/tick the box/i)

    await user.click(checkbox)
    await user.click(screen.getByRole('button', { name: /verify/i }))
    await screen.findByRole('heading', { name: /set up your profile/i })
    expect(bodies).toEqual([{ phone: '+919876543210', code: '123456' }, { phone: '+919876543210', code: '123456', acceptTerms: true }])
  })

  it('does not resubmit while the checkbox is still unticked', async () => {
    const verify = vi.fn()
    server.use(http.post(`${API}/auth/otp/verify`, () => (verify(), termsRequired())))
    const user = userEvent.setup()
    await reachCodeStep(user)
    await user.type(screen.getByLabelText(/6-digit code/i), '123456')
    await user.click(screen.getByRole('button', { name: /verify/i }))
    await screen.findByRole('checkbox')
    await user.click(screen.getByRole('button', { name: /verify/i }))
    expect(await screen.findByRole('alert')).toHaveTextContent(/18 or older/i)
    expect(screen.getByRole('checkbox')).toBeInvalid()
    expect(verify).toHaveBeenCalledTimes(1)
  })

  it('still shows the server message for another 400', async () => {
    server.use(http.post(`${API}/auth/otp/verify`, () => HttpResponse.json({ statusCode: 400, message: 'Enter a valid code' }, { status: 400 })))
    const user = userEvent.setup()
    await reachCodeStep(user)
    await user.type(screen.getByLabelText(/6-digit code/i), '123456')
    await user.click(screen.getByRole('button', { name: /verify/i }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Enter a valid code')
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument()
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
