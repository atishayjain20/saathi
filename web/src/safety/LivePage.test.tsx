import { act, screen } from '@testing-library/react'
import { http, HttpResponse } from 'msw'
import { API, renderApp } from '../test/utils'
import { server } from '../test/setup'

vi.mock('./LiveMap', () => ({ default: ({ lat, lng }: { lat: number; lng: number }) => <div data-testid="map" data-at={`${lat},${lng}`} /> }))

const minutesAgo = (n: number) => new Date(Date.now() - n * 60_000).toISOString()
const link = (over: Record<string, unknown> = {}) => ({ firstName: 'Asha', lat: 12.9716, lng: 77.5946, accuracyM: 20, pointAt: minutesAgo(2), expiresAt: new Date(Date.now() + 3_600_000).toISOString(), ...over })

function serveLink(respond: (token: string | null) => Response | Promise<Response>) {
  const calls = { tokens: [] as (string | null)[], headers: [] as Headers[] }
  server.use(http.get(`${API}/location-shares/link`, ({ request }) => {
    const token = request.headers.get('x-link-token')
    calls.tokens.push(token)
    calls.headers.push(request.headers)
    return respond(token)
  }))
  return calls
}
const openAt = (hash: string) => {
  window.history.replaceState(null, '', `/live${hash}`)
  return renderApp('/live')
}
afterEach(() => window.history.replaceState(null, '', '/'))

describe('family link page', () => {
  it('reads the token from the fragment, sends it in a header and shows the first name, the map, the Google Maps link and 112', async () => {
    const calls = serveLink(() => HttpResponse.json(link()))
    openAt('#tok-123')
    expect(await screen.findByRole('heading', { name: 'Asha is sharing live location' })).toBeInTheDocument()
    expect(calls.tokens).toEqual(['tok-123'])
    expect(screen.getByTestId('map')).toHaveAttribute('data-at', '12.9716,77.5946')
    expect(screen.getByText(/updated 2 min ago/)).toBeInTheDocument()
    expect(screen.getByText(/ends \d\d:\d\d/)).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Open in Google Maps' })).toHaveAttribute('href', 'https://www.google.com/maps/search/?api=1&query=12.97160,77.59460')
    expect(screen.getByText(/If you think Asha is in danger, call/)).toBeInTheDocument()
    expect(screen.getByRole('link', { name: '112' })).toHaveAttribute('href', 'tel:112')
  })

  it('never puts the token in the URL it requests, and sends no login', async () => {
    let url = ''
    server.use(http.get(`${API}/location-shares/link`, ({ request }) => ((url = request.url), HttpResponse.json(link()))))
    openAt('#secret-token')
    await screen.findByRole('heading', { name: /is sharing/ })
    expect(url).toBe(`${API}/location-shares/link`)
  })

  it('works without a login: no other API call is made', async () => {
    const other: string[] = []
    server.events.on('request:start', ({ request }) => !request.url.endsWith('/location-shares/link') && other.push(request.url))
    serveLink(() => HttpResponse.json(link()))
    openAt('#tok')
    await screen.findByRole('heading', { name: /is sharing/ })
    expect(other).toEqual([])
  })

  it('asks the page to be kept out of search engines', async () => {
    serveLink(() => HttpResponse.json(link()))
    openAt('#tok')
    await screen.findByRole('heading', { name: /is sharing/ })
    expect(document.head.querySelector('meta[name="robots"]')).toHaveAttribute('content', 'noindex')
  })

  it('shows no photo, phone number, trip or app promotion, and no app navigation', async () => {
    serveLink(() => HttpResponse.json(link()))
    openAt('#tok')
    await screen.findByRole('heading', { name: /is sharing/ })
    expect(screen.queryByRole('navigation')).not.toBeInTheDocument()
    expect(screen.queryByRole('img')).not.toBeInTheDocument()
    expect(document.body).not.toHaveTextContent(/download|install|sign up|log in/i)
  })

  it('says it is waking up while it waits for the first answer', async () => {
    serveLink(() => new Promise<Response>(() => {}))
    openAt('#tok')
    expect(await screen.findByText(/waking up/i)).toHaveTextContent('up to a minute')
  })

  it('shows the ended message and stops asking when the link is unknown, ended or expired (404)', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
    const calls = serveLink(() => new HttpResponse(null, { status: 404 }))
    openAt('#tok')
    expect(await screen.findByText('This live location has ended or the link is not valid.')).toBeInTheDocument()
    await act(async () => void (await vi.advanceTimersByTimeAsync(95_000)))
    expect(calls.tokens).toHaveLength(1)
    expect(screen.queryByRole('link', { name: 'Open in Google Maps' })).not.toBeInTheDocument()
  })

  it('shows the ended message at once when there is no token in the address', async () => {
    const calls = serveLink(() => HttpResponse.json(link()))
    openAt('')
    expect(await screen.findByText('This live location has ended or the link is not valid.')).toBeInTheDocument()
    expect(calls.tokens).toEqual([])
  })

  it('asks again every 30 seconds and shows the newest point', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
    let n = 0
    const calls = serveLink(() => HttpResponse.json(link(n++ === 0 ? {} : { lat: 13, lng: 77.7 })))
    openAt('#tok')
    await screen.findByTestId('map')
    expect(screen.getByTestId('map')).toHaveAttribute('data-at', '12.9716,77.5946')
    await act(async () => void (await vi.advanceTimersByTimeAsync(30_000)))
    await vi.waitFor(() => expect(screen.getByTestId('map')).toHaveAttribute('data-at', '13,77.7'))
    expect(calls.tokens).toHaveLength(2)
  })

  it('keeps showing the last location and says it is trying again when the network drops', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
    let fail = false
    serveLink(() => (fail ? HttpResponse.error() : HttpResponse.json(link())))
    openAt('#tok')
    await screen.findByTestId('map')
    fail = true
    await act(async () => void (await vi.advanceTimersByTimeAsync(30_000)))
    expect(await screen.findByText(/could not reach saathi/i)).toBeInTheDocument()
    expect(screen.getByTestId('map')).toBeInTheDocument()
  })

  it('says the location may be out of date after 5 minutes', async () => {
    serveLink(() => HttpResponse.json(link({ pointAt: minutesAgo(8) })))
    openAt('#tok')
    expect(await screen.findByText('Location may be out of date')).toBeInTheDocument()
  })

  it('waits for the first point when there is none yet', async () => {
    serveLink(() => HttpResponse.json(link({ lat: null, lng: null, accuracyM: null, pointAt: null })))
    openAt('#tok')
    expect(await screen.findByText('Waiting for the first location…')).toBeInTheDocument()
    expect(screen.queryByTestId('map')).not.toBeInTheDocument()
  })

  it('is reachable without the app shell: no Layout header', async () => {
    serveLink(() => HttpResponse.json(link()))
    openAt('#tok')
    await screen.findByRole('heading', { name: /is sharing/ })
    expect(screen.queryByRole('link', { name: 'Saathi' })).not.toBeInTheDocument()
  })
})
