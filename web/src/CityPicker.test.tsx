import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { useState } from 'react'
import CityPicker from './CityPicker'
import type { City } from './api'
import { API } from './test/utils'
import { server } from './test/setup'

function Harness({ onPick }: { onPick: (city: City | null) => void }) {
  const [city, setCity] = useState<City | null>(null)
  return (
    <>
      <label htmlFor="city">Home city</label>
      <CityPicker id="city" value={city} onChange={(c) => { setCity(c); onPick(c) }} />
    </>
  )
}

describe('CityPicker', () => {
  it('suggests cities, picks one with the keyboard, and returns its numeric id', async () => {
    server.use(http.get(`${API}/cities`, () => HttpResponse.json([{ id: 7, name: 'Jaipur', state: 'Rajasthan' }])))
    const onPick = vi.fn()
    const user = userEvent.setup()
    render(<Harness onPick={onPick} />)
    await user.type(screen.getByLabelText('Home city'), 'Ja')
    expect(await screen.findByRole('option', { name: 'Jaipur, Rajasthan' })).toBeInTheDocument()
    await user.keyboard('{Enter}')
    expect(onPick).toHaveBeenLastCalledWith({ id: 7, name: 'Jaipur', state: 'Rajasthan' })
  })

  it('clears the suggestions when the text goes back under 2 characters', async () => {
    server.use(http.get(`${API}/cities`, () => HttpResponse.json([{ id: 7, name: 'Jaipur', state: 'Rajasthan' }])))
    const user = userEvent.setup()
    render(<Harness onPick={vi.fn()} />)
    await user.type(screen.getByLabelText('Home city'), 'Ja')
    await screen.findByRole('option')
    await user.type(screen.getByLabelText('Home city'), '{Backspace}')
    expect(screen.queryByRole('option')).not.toBeInTheDocument()
  })

  it('says when no city matches', async () => {
    server.use(http.get(`${API}/cities`, () => HttpResponse.json([])))
    const user = userEvent.setup()
    render(<Harness onPick={vi.fn()} />)
    await user.type(screen.getByLabelText('Home city'), 'Zzz')
    expect(await screen.findByText(/no cities found/i)).toBeInTheDocument()
  })
})
