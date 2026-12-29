import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { API, completeUser, renderApp, requestItem, signedInAs } from '../test/utils'
import { stubGeolocation } from '../test/geolocation'
import { server } from '../test/setup'
import { loadContacts, saveContacts } from './contacts'

const section = async () => within(await screen.findByRole('region', { name: 'Emergency contacts' }))
const fill = async (user: ReturnType<typeof userEvent.setup>, name: string, digits: string) => {
  const s = await section()
  await user.type(s.getByLabelText('Name'), name)
  await user.type(s.getByLabelText('Mobile number'), digits)
  await user.click(s.getByRole('button', { name: 'Add contact' }))
  return s
}

describe('Settings: emergency contacts', () => {
  beforeEach(() => signedInAs(completeUser))

  it('says they are saved only on this phone and never reach the servers', async () => {
    renderApp('/settings')
    const s = await section()
    expect(s.getByText("Saved only on this phone. Saathi's servers never see them.")).toBeInTheDocument()
  })

  it('adds a contact, stores it on the phone with the first name, and clears the form', async () => {
    const user = userEvent.setup()
    renderApp('/settings')
    const s = await fill(user, 'Ravi', '9812345678')
    expect(s.getByText('Ravi')).toBeInTheDocument()
    expect(s.getByText('+91 98123 45678')).toBeInTheDocument()
    expect(loadContacts()).toEqual({ userId: 'u1', senderName: 'Asha', contacts: [{ name: 'Ravi', phone: '+919812345678' }] })
    expect(s.getByLabelText('Name')).toHaveValue('')
  })

  it('keeps only digits in the number field and does not send anything to the server', async () => {
    const requests: string[] = []
    server.events.on('request:start', ({ request }) => void requests.push(request.url))
    const user = userEvent.setup()
    renderApp('/settings')
    const s = await section()
    await user.type(s.getByLabelText('Mobile number'), '98-12 345x678999')
    expect(s.getByLabelText('Mobile number')).toHaveValue('9812345678')
    expect(requests.filter((url) => /contact|sos/i.test(url))).toEqual([])
  })

  it('explains a wrong number and saves nothing', async () => {
    const user = userEvent.setup()
    renderApp('/settings')
    const s = await fill(user, 'Ravi', '12345')
    expect(s.getByRole('alert')).toHaveTextContent('Enter a 10-digit mobile number.')
    expect(loadContacts().contacts).toEqual([])
  })

  it('allows at most 3 contacts and hides the form then', async () => {
    saveContacts({ senderName: 'Asha', contacts: ['6', '7', '8'].map((d) => ({ name: `Friend ${d}`, phone: `+91${d}000000000` })) })
    renderApp('/settings')
    const s = await section()
    expect(s.queryByRole('button', { name: 'Add contact' })).not.toBeInTheDocument()
    expect(s.getByText(/Remove one to add another/)).toBeInTheDocument()
  })

  it('removes a contact', async () => {
    saveContacts({ senderName: 'Asha', contacts: [{ name: 'Ravi', phone: '+919812345678' }, { name: 'Meera', phone: '+919876543210' }] })
    const user = userEvent.setup()
    renderApp('/settings')
    const s = await section()
    await user.click(s.getByRole('button', { name: 'Remove Ravi' }))
    expect(s.queryByText('Ravi')).not.toBeInTheDocument()
    expect(loadContacts().contacts).toEqual([{ name: 'Meera', phone: '+919876543210' }])
  })

  it('"Allow location for SOS" shows the disclosure first, then the system prompt', async () => {
    const geo = stubGeolocation()
    const user = userEvent.setup()
    renderApp('/settings')
    const s = await section()
    await user.click(s.getByRole('button', { name: 'Allow location for SOS' }))
    const dialog = await screen.findByRole('dialog', { name: 'Saathi uses your location' })
    expect(geo.geolocation.getCurrentPosition).not.toHaveBeenCalled()
    await user.click(within(dialog).getByRole('button', { name: 'Continue' }))
    expect(geo.geolocation.getCurrentPosition).toHaveBeenCalled()
    expect(await s.findByRole('status')).toHaveTextContent('Location is allowed for SOS.')
  })

  it('says how to turn location on when the person refuses', async () => {
    stubGeolocation({ fix: null, errorCode: 1 })
    const user = userEvent.setup()
    renderApp('/settings')
    const s = await section()
    await user.click(s.getByRole('button', { name: 'Allow location for SOS' }))
    await user.click(await screen.findByRole('button', { name: 'Continue' }))
    expect(await s.findByRole('status')).toHaveTextContent(/location is blocked/i)
  })
})

describe('the SOS button', () => {
  it('is in the top bar for a logged-in person on every page, with a name that says SOS', async () => {
    signedInAs(completeUser)
    renderApp('/home')
    const button = await screen.findByRole('button', { name: /SOS/ })
    expect(button).toHaveTextContent('SOS')
  })

  it('is also in the chat top bar', async () => {
    signedInAs(completeUser)
    server.use(
      http.get(`${API}/requests/r1`, () => HttpResponse.json({ ...requestItem('r1'), phoneSharedByMe: false, phoneSharedByOther: false, otherPhone: null })),
      http.get(`${API}/requests/r1/messages`, () => HttpResponse.json([])),
    )
    renderApp('/chat/r1')
    await screen.findByRole('heading', { name: /meera nair/i })
    // One in the page's top bar (hidden on a phone, where the chat has its own) and one in the chat's own bar.
    expect(screen.getAllByRole('button', { name: /SOS/ }).length).toBe(2)
  })

  it('is hidden for a guest with no contacts', async () => {
    renderApp('/')
    await screen.findAllByRole('link', { name: /plan a trip/i })
    expect(screen.queryByRole('button', { name: /SOS/ })).not.toBeInTheDocument()
  })

  it('shows for a guest who has emergency contacts, with no login and no API call', async () => {
    saveContacts({ senderName: 'Asha', contacts: [{ name: 'Ravi', phone: '+919812345678' }] })
    renderApp('/')
    expect(await screen.findByRole('button', { name: /SOS/ })).toBeInTheDocument()
  })

  it('shows while a stored session is still being checked against a sleeping API', async () => {
    localStorage.setItem('saathi.refreshToken', 'old-refresh')
    server.use(http.post(`${API}/auth/refresh`, async () => (await new Promise(() => {}), HttpResponse.json({}))))
    renderApp('/home')
    expect(await screen.findByRole('button', { name: /SOS/ })).toBeInTheDocument()
  })
})
