import { http, HttpResponse } from 'msw'
import { api, ApiError, saveTokens, getRefreshToken, setOnSessionExpired, webRoot } from './api'
import { API } from './test/utils'
import { server } from './test/setup'

describe('api fetch wrapper', () => {
  it('attaches the access token', async () => {
    saveTokens({ accessToken: 'tok', refreshToken: 'ref' })
    let auth: string | null = null
    server.use(
      http.get(`${API}/me`, ({ request }) => {
        auth = request.headers.get('authorization')
        return HttpResponse.json({ ok: true })
      }),
    )
    await api('/me')
    expect(auth).toBe('Bearer tok')
  })

  it.each([204, 201])('returns undefined for a %i answer with no body', async (status) => {
    server.use(http.post(`${API}/reports`, () => new HttpResponse(null, { status })))
    await expect(api('/reports', { method: 'POST', body: {} })).resolves.toBeUndefined()
  })

  it('on 401 refreshes once, stores the new tokens and retries the request', async () => {
    saveTokens({ accessToken: 'expired', refreshToken: 'ref-1' })
    let refreshCalls = 0
    server.use(
      http.get(`${API}/me`, ({ request }) =>
        request.headers.get('authorization') === 'Bearer fresh'
          ? HttpResponse.json({ id: 'u1' })
          : HttpResponse.json({ statusCode: 401, message: 'Unauthorized' }, { status: 401 }),
      ),
      http.post(`${API}/auth/refresh`, async ({ request }) => {
        refreshCalls++
        expect(await request.json()).toEqual({ refreshToken: 'ref-1' })
        return HttpResponse.json({ accessToken: 'fresh', refreshToken: 'ref-2' })
      }),
    )
    await expect(api('/me')).resolves.toEqual({ id: 'u1' })
    expect(refreshCalls).toBe(1)
    expect(getRefreshToken()).toBe('ref-2')
  })

  it('does not loop: a second 401 after refreshing is returned as an error', async () => {
    saveTokens({ accessToken: 'expired', refreshToken: 'ref-1' })
    let meCalls = 0
    let refreshCalls = 0
    server.use(
      http.get(`${API}/me`, () => {
        meCalls++
        return HttpResponse.json({ statusCode: 401, message: 'Unauthorized' }, { status: 401 })
      }),
      http.post(`${API}/auth/refresh`, () => {
        refreshCalls++
        return HttpResponse.json({ accessToken: 'fresh', refreshToken: 'ref-2' })
      }),
    )
    await expect(api('/me')).rejects.toMatchObject({ status: 401 })
    expect(meCalls).toBe(2)
    expect(refreshCalls).toBe(1)
  })

  it('logs out when the refresh fails', async () => {
    saveTokens({ accessToken: 'expired', refreshToken: 'ref-1' })
    const expired = vi.fn()
    setOnSessionExpired(expired)
    server.use(
      http.get(`${API}/me`, () => HttpResponse.json({ message: 'Unauthorized' }, { status: 401 })),
      http.post(`${API}/auth/refresh`, () =>
        HttpResponse.json({ message: 'Unauthorized' }, { status: 401 }),
      ),
    )
    await expect(api('/me')).rejects.toBeInstanceOf(ApiError)
    expect(expired).toHaveBeenCalledOnce()
    expect(getRefreshToken()).toBeNull()
  })

  it('turns an array message into an ApiError with every message', async () => {
    server.use(
      http.patch(`${API}/me`, () =>
        HttpResponse.json(
          { statusCode: 400, message: ['name too short', 'bio too long'], error: 'Bad Request' },
          { status: 400 },
        ),
      ),
    )
    const error = await api('/me', { method: 'PATCH', body: {} }).catch((e) => e)
    expect(error.status).toBe(400)
    expect(error.messages).toEqual(['name too short', 'bio too long'])
  })

  it('turns a nested validation path such as "prompts.0." into a readable "Prompt 1: "', async () => {
    server.use(http.patch(`${API}/me`, () => HttpResponse.json({ statusCode: 400, message: ['prompts.1.Answers cannot include links'] }, { status: 400 })))
    const error = await api('/me', { method: 'PATCH', body: {} }).catch((e) => e)
    expect(error.messages).toEqual(['Prompt 2: Answers cannot include links'])
  })

  it('does not try to refresh when the OTP verify call itself returns 401', async () => {
    saveTokens({ accessToken: 'a', refreshToken: 'r' })
    let refreshCalls = 0
    server.use(
      http.post(`${API}/auth/otp/verify`, () => HttpResponse.json({ message: 'bad' }, { status: 401 })),
      http.post(`${API}/auth/refresh`, () => {
        refreshCalls++
        return HttpResponse.json({ accessToken: 'x', refreshToken: 'y' })
      }),
    )
    await expect(api('/auth/otp/verify', { method: 'POST', body: {} })).rejects.toMatchObject({
      status: 401,
    })
    expect(refreshCalls).toBe(0)
  })

  it.each([401, 403])('logs out when the refresh endpoint answers %i', async (status) => {
    saveTokens({ accessToken: 'expired', refreshToken: 'ref-1' })
    const expired = vi.fn()
    setOnSessionExpired(expired)
    server.use(
      http.get(`${API}/me`, () => HttpResponse.json({ message: 'x' }, { status: 401 })),
      http.post(`${API}/auth/refresh`, () => HttpResponse.json({ message: 'x' }, { status })),
    )
    await expect(api('/me')).rejects.toBeInstanceOf(ApiError)
    expect(expired).toHaveBeenCalledOnce()
    expect(getRefreshToken()).toBeNull()
  })

  it.each([
    ['a network error', () => HttpResponse.error()],
    ['a 500', () => HttpResponse.json({ message: 'boom' }, { status: 500 })],
    ['a 503', () => new HttpResponse(null, { status: 503 })],
  ])('keeps the session and throws a retryable error when refresh gets %s', async (_name, refreshResponse) => {
    saveTokens({ accessToken: 'expired', refreshToken: 'ref-1' })
    const expired = vi.fn()
    setOnSessionExpired(expired)
    server.use(
      http.get(`${API}/me`, () => HttpResponse.json({ message: 'x' }, { status: 401 })),
      http.post(`${API}/auth/refresh`, refreshResponse),
    )
    const error = await api('/me').catch((e) => e)
    expect(error).toBeInstanceOf(ApiError)
    expect(error.status).toBe(0)
    expect(error.messages[0]).toMatch(/could not reach saathi/i)
    expect(expired).not.toHaveBeenCalled()
    expect(getRefreshToken()).toBe('ref-1')
  })

  it('turns a network error on a normal request into the same retryable error', async () => {
    server.use(http.get(`${API}/me`, () => HttpResponse.error()))
    await expect(api('/me')).rejects.toMatchObject({ status: 0 })
  })

  it('gives up with the same retryable error when the caller aborts', async () => {
    server.use(http.get(`${API}/slow`, async () => (await new Promise(() => {}), HttpResponse.json({}))))
    const controller = new AbortController()
    const result = api('/slow', { signal: controller.signal })
    controller.abort()
    await expect(result).rejects.toMatchObject({ status: 0 })
  })

  describe('with several tabs open', () => {
    function fakeLocks() {
      const request = vi.fn(async (_name: string, callback: () => Promise<unknown>) => {
        // Another tab rotated the refresh token while we waited for the lock.
        localStorage.setItem('saathi.refreshToken', 'rotated-by-other-tab')
        return callback()
      })
      Object.defineProperty(navigator, 'locks', { value: { request }, configurable: true })
      return request
    }

    it('refreshes inside the "saathi-refresh" lock and sends the token read inside the lock', async () => {
      saveTokens({ accessToken: 'expired', refreshToken: 'ref-1' })
      const locks = fakeLocks()
      let sentToken: string | undefined
      server.use(
        http.get(`${API}/me`, ({ request }) =>
          request.headers.get('authorization') === 'Bearer fresh'
            ? HttpResponse.json({ id: 'u1' })
            : HttpResponse.json({ message: 'x' }, { status: 401 }),
        ),
        http.post(`${API}/auth/refresh`, async ({ request }) => {
          sentToken = ((await request.json()) as { refreshToken: string }).refreshToken
          return HttpResponse.json({ accessToken: 'fresh', refreshToken: 'ref-3' })
        }),
      )
      await expect(api('/me')).resolves.toEqual({ id: 'u1' })
      expect(locks).toHaveBeenCalledOnce()
      expect(locks.mock.calls[0][0]).toBe('saathi-refresh')
      expect(sentToken).toBe('rotated-by-other-tab')
    })
  })

  describe('403 responses', () => {
    const suspended = { statusCode: 403, message: 'Account suspended', code: 'ACCOUNT_SUSPENDED' }

    it('logs out with a message only when the body says ACCOUNT_SUSPENDED', async () => {
      saveTokens({ accessToken: 'a', refreshToken: 'r' })
      const expired = vi.fn()
      setOnSessionExpired(expired)
      server.use(http.get(`${API}/trips/mine`, () => HttpResponse.json(suspended, { status: 403 })))
      await expect(api('/trips/mine')).rejects.toMatchObject({ status: 403 })
      expect(expired).toHaveBeenCalledWith('Your account has been suspended')
      expect(getRefreshToken()).toBeNull()
    })

    it('treats any other 403 as a normal error and keeps the session', async () => {
      saveTokens({ accessToken: 'a', refreshToken: 'r' })
      const expired = vi.fn()
      setOnSessionExpired(expired)
      server.use(http.get(`${API}/trips/mine`, () => HttpResponse.json({ statusCode: 403, message: 'Complete your profile first' }, { status: 403 })))
      await expect(api('/trips/mine')).rejects.toMatchObject({ status: 403, messages: ['Complete your profile first'] })
      expect(expired).not.toHaveBeenCalled()
      expect(getRefreshToken()).toBe('r')
    })

    it('logs out with the message when the refresh itself answers ACCOUNT_SUSPENDED', async () => {
      saveTokens({ accessToken: 'expired', refreshToken: 'r' })
      const expired = vi.fn()
      setOnSessionExpired(expired)
      server.use(
        http.get(`${API}/me`, () => HttpResponse.json({ message: 'x' }, { status: 401 })),
        http.post(`${API}/auth/refresh`, () => HttpResponse.json(suspended, { status: 403 })),
      )
      await api('/me').catch(() => {})
      expect(expired).toHaveBeenCalledWith('Your account has been suspended')
      expect(getRefreshToken()).toBeNull()
    })

    it('also applies to the OTP endpoints', async () => {
      const expired = vi.fn()
      setOnSessionExpired(expired)
      server.use(http.post(`${API}/auth/otp/request`, () => HttpResponse.json(suspended, { status: 403 })))
      await expect(api('/auth/otp/request', { method: 'POST', body: {} })).rejects.toMatchObject({ status: 403, code: 'ACCOUNT_SUSPENDED' })
      expect(expired).toHaveBeenCalledWith('Your account has been suspended')
    })
  })
})

describe('webRoot', () => {
  afterEach(() => vi.unstubAllEnvs())

  it('is this site\'s own root, ending in a slash, when VITE_WEB_URL is not set', () => {
    expect(webRoot()).toBe(`${window.location.origin}/`)
  })

  it.each(['https://example.com/saathi', 'https://example.com/saathi/'])('uses VITE_WEB_URL (%s) with exactly one trailing slash', (url) => {
    vi.stubEnv('VITE_WEB_URL', url)
    expect(webRoot()).toBe('https://example.com/saathi/')
  })
})
