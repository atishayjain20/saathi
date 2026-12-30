import { screen, within } from '@testing-library/react'
import { http, HttpResponse } from 'msw'
import { adminUser, API, completeUser, deckItem, groupDetail, groupItem, myTrip, renderApp, requestItem, signedInAs } from './test/utils'
import { server } from './test/setup'

// Flexible trip dates (dateFlex) read the same on every screen that shows a trip's dates.
const WEEKENDS = { dateFlex: 'WEEKENDS', dateFrom: '2027-01-20', dateTo: '2027-02-28' }
const ANYTIME = { dateFlex: 'ANYTIME', dateFrom: '2027-01-01', dateTo: '2027-02-28' }
const WEEKEND_TEXT = 'Any weekend · till 28 Feb'
const ANYTIME_TEXT = 'Anytime · 1 Jan – 28 Feb'

describe('trip dates with flexible dates, on every screen', () => {
  beforeEach(() => signedInAs(completeUser))

  it('My trips', async () => {
    server.use(http.get(`${API}/trips/mine`, () => HttpResponse.json([myTrip('t1', { ...WEEKENDS, dateFrom: '2026-12-01', dateTo: '2099-02-28' }), myTrip('t2', ANYTIME)])))
    renderApp('/trips')
    const [first, second] = await screen.findAllByRole('article')
    expect(first).toHaveTextContent(WEEKEND_TEXT)
    expect(second).toHaveTextContent(ANYTIME_TEXT)
  })

  it('Home shows the next trip with its label', async () => {
    server.use(http.get(`${API}/trips/mine`, () => HttpResponse.json([myTrip('t1', { dateFlex: 'ANYTIME', dateFrom: '2099-01-01', dateTo: '2099-02-28' })])))
    renderApp('/home')
    expect(await screen.findByText(ANYTIME_TEXT)).toBeInTheDocument()
  })

  it('the swipe card and the trip picker', async () => {
    server.use(
      http.get(`${API}/trips/mine`, () => HttpResponse.json([myTrip('t1', { dateFlex: 'WEEKENDS', dateFrom: '2099-01-20', dateTo: '2099-02-28' }), myTrip('t2')])),
      http.get(`${API}/trips/:id/deck`, () => HttpResponse.json({ items: [deckItem('d1', WEEKENDS)], hasMore: false })),
    )
    renderApp('/search')
    const card = await screen.findByRole('article', { name: 'Meera Nair' })
    expect(card).toHaveTextContent(WEEKEND_TEXT)
    expect(screen.getByRole('option', { name: /Jaipur → Manali, Any weekend · till 28 Feb/ })).toBeInTheDocument()
  })

  it('the chats list, a chat header and a group card', async () => {
    server.use(
      http.get(`${API}/requests`, () => HttpResponse.json([requestItem('r1', { trip: { ...requestItem('r1').trip, ...ANYTIME } })])),
      http.get(`${API}/groups`, () => HttpResponse.json([groupItem('g1', { trip: { ...groupItem('g1').trip, ...WEEKENDS } })])),
    )
    renderApp('/requests')
    expect(await screen.findByRole('article', { name: 'Meera Nair' })).toHaveTextContent(ANYTIME_TEXT)
    expect(screen.getByRole('article', { name: /manali group/i })).toHaveTextContent(WEEKEND_TEXT)
  })

  it('a chat header', async () => {
    const detail = { ...requestItem('r1'), phoneSharedByMe: false, phoneSharedByOther: false, otherPhone: null, otherInstagram: null }
    server.use(
      http.get(`${API}/requests/r1`, () => HttpResponse.json({ ...detail, trip: { ...detail.trip, ...ANYTIME } })),
      http.get(`${API}/requests/r1/messages`, () => HttpResponse.json([])),
    )
    renderApp('/chat/r1')
    expect(await screen.findByText(new RegExp(ANYTIME_TEXT))).toBeInTheDocument()
  })

  it('a group page header', async () => {
    server.use(
      http.get(`${API}/groups/g1`, () => HttpResponse.json(groupDetail('g1', { trip: { ...groupItem('g1').trip, ...WEEKENDS } }))),
      http.get(`${API}/groups/g1/messages`, () => HttpResponse.json([])),
    )
    renderApp('/groups/g1')
    expect(await screen.findByText(new RegExp(WEEKEND_TEXT))).toBeInTheDocument()
  })

  it('admin low ratings', async () => {
    signedInAs(adminUser)
    server.use(http.get(`${API}/admin/reviews`, () => HttpResponse.json([{
      id: 'rv1', stars: 1, comment: null, createdAt: '2027-01-30T08:30:00.000Z',
      trip: { destCity: 'Manali', ...ANYTIME },
      reviewer: { id: 'r1', name: 'Reviewer Ravi' },
      reviewee: { id: 'b1', name: 'Rude Rohan', photoUrl: null, verificationStatus: 'APPROVED', bannedAt: null },
      revieweeReportedReviewer: false,
    }])))
    renderApp('/admin/reviews')
    const card = await screen.findByRole('article', { name: /rude rohan/i })
    expect(within(card).getByText(new RegExp(ANYTIME_TEXT))).toBeInTheDocument()
  })
})
