import { screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { loadGuestTrips } from './guestTrips'
import { completeUser, dateInDays, mockCities, renderApp, signedInAs } from './test/utils'

const FEMALE = completeUser
const MALE = { ...completeUser, gender: 'MALE' as const }
const OTHER = { ...completeUser, gender: 'OTHER' as const }
const womenLink = () => screen.queryByRole('link', { name: 'Post a women-only trip' })

describe('Landing: women-only section', () => {
  it('explains the option accurately and links a guest to a women-only trip form', async () => {
    renderApp('/')
    expect(await screen.findByRole('heading', { name: 'Travel with women only' })).toBeInTheDocument()
    expect(screen.getByText(/only women see it/i)).toBeInTheDocument()
    expect(screen.getByText(/hand-checked ID/i)).toBeInTheDocument()
    expect(womenLink()).toHaveAttribute('href', '/trips/new?for=women')
    expect(screen.queryByText(/women-only app/i)).not.toBeInTheDocument()
  })
})

describe('Home: women-only card', () => {
  it('shows a female member a button that opens the trip form with Women only', async () => {
    signedInAs(FEMALE)
    renderApp('/home')
    expect(await screen.findByText(/hi, asha/i)).toBeInTheDocument()
    expect(womenLink()).toHaveAttribute('href', '/trips/new?for=women')
  })

  it.each([['a male member', MALE], ['an other member', OTHER]])('does not show it to %s', async (_name, member) => {
    signedInAs(member)
    renderApp('/home')
    expect(await screen.findByText(/hi, asha/i)).toBeInTheDocument()
    expect(womenLink()).not.toBeInTheDocument()
  })

  it('does not show it to a guest', async () => {
    renderApp('/home')
    expect(await screen.findByRole('heading', { name: /plan your trip/i })).toBeInTheDocument()
    expect(womenLink()).not.toBeInTheDocument()
  })
})

describe('New trip: Looking for default', () => {
  beforeEach(() => mockCities())

  it.each([['a female member', FEMALE, 'Women only'], ['a male member', MALE, 'Anyone'], ['an other member', OTHER, 'Anyone']])('defaults for %s', async (_name, member, label) => {
    signedInAs(member)
    renderApp('/trips/new')
    expect(await screen.findByLabelText('Looking for')).toHaveDisplayValue(label)
  })

  it('ignores ?for=women for a male member: Women only is for trips posted by women', async () => {
    signedInAs(MALE)
    renderApp('/trips/new?for=women')
    expect(await screen.findByLabelText('Looking for')).toHaveDisplayValue('Anyone')
  })

  it('keeps Women only for a guest, who saves the trip on this phone with it', async () => {
    const user = userEvent.setup()
    renderApp('/trips/new?for=women')
    expect(await screen.findByLabelText('Looking for')).toHaveDisplayValue('Women only')
    await user.type(screen.getByLabelText('Leaving from'), 'Ja')
    await user.click(await screen.findByRole('option', { name: 'Jaipur, Rajasthan' }))
    await user.type(screen.getByLabelText('Going to'), 'Ma')
    await user.click(await screen.findByRole('option', { name: 'Manali, Himachal Pradesh' }))
    await user.type(screen.getByLabelText('Start date'), dateInDays(10))
    await user.type(screen.getByLabelText('End date'), dateInDays(14))
    await user.click(screen.getByRole('button', { name: /post trip/i }))
    expect(await screen.findByRole('heading', { name: /my trips/i })).toBeInTheDocument()
    expect(loadGuestTrips()).toMatchObject([{ lookingFor: 'WOMEN' }])
  })

  it('does not undo a choice the user made when the query is ?for=women', async () => {
    signedInAs(FEMALE)
    renderApp('/trips/new?for=women')
    const select = await screen.findByLabelText('Looking for')
    await userEvent.setup().selectOptions(select, 'Men only')
    expect(select).toHaveDisplayValue('Men only')
  })
})
