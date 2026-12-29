import { act, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { API, chatMessage, completeUser, groupDetail, renderApp, requestItem, signedInAs } from '../test/utils'
import { connectedSocket } from '../test/fakeSocket'
import { server } from '../test/setup'

vi.mock('./LiveMap', () => ({ default: ({ lat, lng, className }: { lat: number; lng: number; className?: string }) => <div data-testid="map" data-at={`${lat},${lng}`} className={className} /> }))

const minutesAgo = (n: number) => new Date(Date.now() - n * 60_000).toISOString()
const inOneHour = () => new Date(Date.now() + 3_600_000).toISOString()
const viewerShare = (over: Record<string, unknown> = {}) => ({ id: 'v1', ownerId: 'o1', lat: 12.9716, lng: 77.5946, accuracyM: 20.4, pointAt: minutesAgo(1), expiresAt: inOneHour(), ...over })

function serveChat(shares: () => unknown[]) {
  const asked: string[] = []
  server.use(
    http.get(`${API}/location-shares/config`, () => HttpResponse.json({ enabled: true })),
    http.get(`${API}/location-shares/mine`, () => HttpResponse.json([])),
    http.get(`${API}/location-shares`, ({ request }) => (asked.push(new URL(request.url).search), HttpResponse.json(shares()))),
    http.get(`${API}/requests/r1`, () => HttpResponse.json({ ...requestItem('r1'), phoneSharedByMe: false, phoneSharedByOther: false, otherPhone: null })),
    http.get(`${API}/requests/r1/messages`, () => HttpResponse.json([chatMessage('m1', 'Hi')])),
  )
  return asked
}
const openChat = async () => {
  renderApp('/chat/r1')
  await screen.findByRole('heading', { name: /meera nair/i })
}
const card = () => screen.findByRole('region', { name: 'Meera Nair live location' })
const serverSends = async (event: string, payload: unknown) => {
  const socket = await connectedSocket()
  await act(async () => socket.emit(event, payload))
}

describe('live location card in a chat', () => {
  beforeEach(() => signedInAs(completeUser))

  it('asks for the shares of this chat and shows who, how old, how accurate, when it ends, the map and a Google Maps link', async () => {
    const asked = serveChat(() => [viewerShare()])
    await openChat()
    const c = within(await card())
    expect(asked).toEqual(['?requestId=r1'])
    expect(c.getByText('Meera Nair is sharing live location')).toBeInTheDocument()
    expect(c.getByText(/updated 1 min ago/)).toBeInTheDocument()
    expect(c.getByText(/accurate to about 20 m/)).toBeInTheDocument()
    expect(c.getByText(/ends \d\d:\d\d/)).toBeInTheDocument()
    expect(c.getByTestId('map')).toHaveAttribute('data-at', '12.9716,77.5946')
    expect(c.getByRole('link', { name: 'Open in Google Maps' })).toHaveAttribute('href', 'https://www.google.com/maps/search/?api=1&query=12.97160,77.59460')
    expect(c.getByRole('link', { name: 'Open in Google Maps' })).toHaveAttribute('target', '_blank')
    expect(c.queryByText(/out of date/)).not.toBeInTheDocument()
  })

  it('says the location may be out of date after 5 minutes, and greys the map after 15', async () => {
    serveChat(() => [viewerShare({ pointAt: minutesAgo(6) })])
    const { unmount } = (await openChat(), { unmount: () => {} })
    const stale = within(await card())
    expect(stale.getByText('Location may be out of date')).toBeInTheDocument()
    expect(stale.getByTestId('map').className).not.toMatch(/grayscale/)
    unmount()
  })

  it('greys the map after 15 minutes', async () => {
    serveChat(() => [viewerShare({ pointAt: minutesAgo(16) })])
    await openChat()
    const c = within(await card())
    expect(c.getByText(/updated 16 min ago/)).toBeInTheDocument()
    expect(c.getByTestId('map').className).toMatch(/grayscale/)
  })

  it('waits for the first point when there is none yet, with no map', async () => {
    serveChat(() => [viewerShare({ lat: null, lng: null, accuracyM: null, pointAt: null })])
    await openChat()
    const c = within(await card())
    expect(c.getByText('Waiting for the first location…')).toBeInTheDocument()
    expect(c.queryByTestId('map')).not.toBeInTheDocument()
    expect(c.queryByRole('link', { name: 'Open in Google Maps' })).not.toBeInTheDocument()
  })

  it('shows nothing when a share already ran out', async () => {
    const asked = serveChat(() => [viewerShare({ expiresAt: minutesAgo(1) })])
    await openChat()
    await vi.waitFor(() => expect(asked).toHaveLength(1))
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(screen.queryByRole('region', { name: /live location/ })).not.toBeInTheDocument()
  })

  it('does not ask the server at all while the feature is off', async () => {
    const asked = serveChat(() => [viewerShare()])
    server.use(http.get(`${API}/location-shares/config`, () => HttpResponse.json({ enabled: false })))
    await openChat()
    await new Promise((resolve) => setTimeout(resolve, 100))
    expect(asked).toEqual([])
    expect(screen.queryByRole('region', { name: /live location/ })).not.toBeInTheDocument()
  })

  it('updates when the server sends a new point, and starts showing a new sharer', async () => {
    const asked = serveChat(() => [])
    await openChat()
    await vi.waitFor(() => expect(asked).toHaveLength(1))
    await serverSends('location-updated', { share: viewerShare({ lat: 12.9, lng: 77.5 }), requestId: 'r1', tripId: null })
    expect(within(await card()).getByTestId('map')).toHaveAttribute('data-at', '12.9,77.5')
    await serverSends('location-updated', { share: viewerShare({ lat: 13, lng: 77.7 }), requestId: 'r1', tripId: null })
    expect(within(await card()).getByTestId('map')).toHaveAttribute('data-at', '13,77.7')
    expect(screen.getAllByRole('region', { name: /live location/ })).toHaveLength(1)
  })

  it('ignores a point for another chat', async () => {
    const asked = serveChat(() => [])
    await openChat()
    await vi.waitFor(() => expect(asked).toHaveLength(1))
    await serverSends('location-updated', { share: viewerShare(), requestId: 'other', tripId: null })
    expect(screen.queryByRole('region', { name: /live location/ })).not.toBeInTheDocument()
  })

  it('removes the card when the share ends', async () => {
    serveChat(() => [viewerShare()])
    await openChat()
    await card()
    await serverSends('location-ended', { shareId: 'v1', requestId: 'r1', tripId: null })
    await vi.waitFor(() => expect(screen.queryByRole('region', { name: /live location/ })).not.toBeInTheDocument())
  })

  it('asks again when the chat changes and when the socket reconnects', async () => {
    let shares = [viewerShare()]
    const asked = serveChat(() => shares)
    await openChat()
    await card()
    shares = []
    await serverSends('request-updated', { requestId: 'r1', status: 'ACCEPTED' })
    await vi.waitFor(() => expect(screen.queryByRole('region', { name: /live location/ })).not.toBeInTheDocument())
    expect(asked.length).toBeGreaterThanOrEqual(2)
    shares = [viewerShare()]
    const socket = await connectedSocket()
    await act(async () => {
      socket.emit('connect')
      socket.emit('connect')
    })
    await card()
  })

  it('lets the viewer hide and show the map', async () => {
    serveChat(() => [viewerShare()])
    const user = userEvent.setup()
    await openChat()
    const c = within(await card())
    await user.click(c.getByRole('button', { name: 'Hide map' }))
    expect(c.queryByTestId('map')).not.toBeInTheDocument()
    await user.click(c.getByRole('button', { name: 'Show map' }))
    expect(c.getByTestId('map')).toBeInTheDocument()
  })
})

describe('live location card in a group', () => {
  it('asks by trip and names each sharer from the member list', async () => {
    signedInAs(completeUser)
    const asked: string[] = []
    server.use(
      http.get(`${API}/location-shares/config`, () => HttpResponse.json({ enabled: true })),
      http.get(`${API}/location-shares/mine`, () => HttpResponse.json([])),
      http.get(`${API}/location-shares`, ({ request }) => (asked.push(new URL(request.url).search), HttpResponse.json([viewerShare({ ownerId: 'm3', id: 'v3' }), viewerShare({ ownerId: 'h1' })]))),
      http.get(`${API}/groups/g1`, () => HttpResponse.json(groupDetail('g1'))),
      http.get(`${API}/groups/g1/messages`, () => HttpResponse.json([])),
    )
    renderApp('/groups/g1')
    await screen.findByRole('heading', { name: 'Manali group' })
    expect(await screen.findByRole('region', { name: 'Kabir Shah live location' })).toBeInTheDocument()
    expect(screen.getByRole('region', { name: 'Meera Nair live location' })).toBeInTheDocument()
    expect(asked).toEqual(['?tripId=g1'])
  })
})
