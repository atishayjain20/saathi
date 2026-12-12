import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { API, completeUser, renderApp, signedInAs } from '../test/utils'
import { server } from '../test/setup'

const searchUrl =
  '/search?sourceCityId=1&sourceCityName=Jaipur&sourceCityState=Rajasthan&destCityId=2&destCityName=Manali&destCityState=Himachal+Pradesh&dateFrom=2027-01-20&dateTo=2027-01-25&lookingFor=ANY'

const result = {
  id: 's1',
  sourceCity: { id: 1, name: 'Jaipur', state: 'Rajasthan' },
  destCity: { id: 2, name: 'Manali', state: 'Himachal Pradesh' },
  dateFrom: '2027-01-20',
  dateTo: '2027-01-24',
  mode: 'BUS',
  lookingFor: 'ANY',
  note: null,
  owner: { id: 'o1', name: 'Meera Nair', age: 29, gender: 'FEMALE', homeCity: null, languages: [], photoUrl: null, verified: true },
}

async function openReport(user: ReturnType<typeof userEvent.setup>) {
  signedInAs(completeUser)
  server.use(http.get(`${API}/trips/search`, () => HttpResponse.json({ items: [result], page: 1, hasMore: false })))
  renderApp(searchUrl)
  const card = await screen.findByRole('article', { name: 'Meera Nair' })
  await user.click(within(card).getByRole('button', { name: 'More' }))
  await user.click(within(card).getByRole('button', { name: 'Report' }))
  return screen.findByRole('dialog', { name: /report meera nair/i })
}

describe('Report dialog (opened from the More menu on a search result)', () => {
  it('lists the reasons, takes optional details of up to 1000 characters, and posts the report', async () => {
    let body: unknown
    server.use(http.post(`${API}/reports`, async ({ request }) => ((body = await request.json()), new HttpResponse(null, { status: 201 }))))
    const user = userEvent.setup()
    const dialog = await openReport(user)
    expect(within(dialog).getByLabelText(/details/i)).toHaveAttribute('maxlength', '1000')
    const reasons = within(dialog).getAllByRole('option').map((option) => option.getAttribute('value'))
    expect(reasons).toEqual(['', 'FAKE_PROFILE', 'HARASSMENT', 'SAFETY', 'SPAM', 'OTHER'])
    await user.selectOptions(within(dialog).getByLabelText('Reason'), 'HARASSMENT')
    await user.type(within(dialog).getByLabelText(/details/i), 'Sent rude messages')
    await user.click(within(dialog).getByRole('button', { name: 'Send report' }))
    expect(await within(dialog).findByRole('status')).toHaveTextContent(/thank you.*review/i)
    expect(body).toEqual({ reportedUserId: 'o1', reason: 'HARASSMENT', details: 'Sent rude messages' })
    await user.click(within(dialog).getByRole('button', { name: 'Close' }))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('needs a reason before anything is sent', async () => {
    const posted = vi.fn()
    server.use(http.post(`${API}/reports`, () => (posted(), new HttpResponse(null, { status: 201 }))))
    const user = userEvent.setup()
    const dialog = await openReport(user)
    await user.click(within(dialog).getByRole('button', { name: 'Send report' }))
    expect(await within(dialog).findByRole('alert')).toHaveTextContent(/choose a reason/i)
    expect(within(dialog).getByLabelText('Reason')).toHaveFocus()
    expect(posted).not.toHaveBeenCalled()
  })

  it('shows the server message when the daily limit is reached', async () => {
    server.use(http.post(`${API}/reports`, () => HttpResponse.json({ statusCode: 429, message: 'You can send 5 reports a day' }, { status: 429 })))
    const user = userEvent.setup()
    const dialog = await openReport(user)
    await user.selectOptions(within(dialog).getByLabelText('Reason'), 'SPAM')
    await user.click(within(dialog).getByRole('button', { name: 'Send report' }))
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('You can send 5 reports a day')
  })
})
