import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { API, completeUser, mockImageProcessing, mockStorage, newUser, renderApp, signedInAs } from '../test/utils'
import { server } from '../test/setup'

const save = () => screen.getByRole('button', { name: /save profile/i })

function yearsAgo(years: number) {
  const date = new Date()
  date.setFullYear(date.getFullYear() - years)
  return date.toISOString().slice(0, 10)
}

describe('Profile setup', () => {
  it('refuses a date of birth under 18 and sends nothing', async () => {
    const patch = vi.fn()
    signedInAs(newUser)
    server.use(http.patch(`${API}/me`, () => (patch(), HttpResponse.json(newUser))))
    const user = userEvent.setup()
    renderApp('/profile')

    await user.type(await screen.findByLabelText(/^name/i), 'Asha Rao')
    await user.type(screen.getByLabelText(/date of birth/i), yearsAgo(17))
    await user.click(screen.getByRole('radio', { name: 'Female' }))
    await user.click(save())

    expect(await screen.findByText(/at least 18/i)).toBeInTheDocument()
    expect(patch).not.toHaveBeenCalled()
  })

  it('shows the bio counter', async () => {
    signedInAs(newUser)
    const user = userEvent.setup()
    renderApp('/profile')
    await user.type(await screen.findByLabelText(/bio/i), 'Hello')
    expect(screen.getByText('5 / 500')).toBeInTheDocument()
  })

  it('clears a field error as soon as the field is fixed', async () => {
    signedInAs(newUser)
    const user = userEvent.setup()
    renderApp('/profile')
    await user.click(await screen.findByRole('button', { name: /save profile/i }))
    expect(screen.getByText('Enter your name.')).toBeInTheDocument()
    await user.type(screen.getByLabelText(/^name/i), 'Asha')
    expect(screen.queryByText('Enter your name.')).not.toBeInTheDocument()
  })

  it('needs a name of 2 to 60 characters', async () => {
    signedInAs(newUser)
    const user = userEvent.setup()
    renderApp('/profile')
    const name = await screen.findByLabelText(/^name/i)
    expect(name).toHaveAttribute('maxlength', '60')
    await user.type(name, 'A')
    await user.click(save())
    expect(await screen.findByText(/2 to 60 characters/i)).toBeInTheDocument()
  })

  it('lets the user pick at most 10 languages', async () => {
    signedInAs(newUser)
    const user = userEvent.setup()
    renderApp('/profile')
    const chips = (await screen.findAllByRole('button', { pressed: false })).filter((b) =>
      ['English', 'Hindi', 'Bengali', 'Marathi', 'Telugu', 'Tamil', 'Gujarati', 'Urdu', 'Kannada', 'Malayalam', 'Odia'].includes(b.textContent ?? ''),
    )
    for (const chip of chips) await user.click(chip)
    expect(screen.getAllByRole('button', { pressed: true })).toHaveLength(10)
    expect(screen.getByRole('button', { name: 'Odia' })).toBeDisabled()
    expect(screen.getByText(/up to 10/i)).toBeInTheDocument()
    // un-picking one frees a slot
    await user.click(screen.getByRole('button', { name: 'English' }))
    expect(screen.getByRole('button', { name: 'Odia' })).toBeEnabled()
  })

  it('gives every gender radio its label as accessible name and a real value', async () => {
    signedInAs(newUser)
    renderApp('/profile')
    for (const [name, value] of [['Male', 'MALE'], ['Female', 'FEMALE'], ['Other / prefer not to say', 'OTHER']]) {
      expect(await screen.findByRole('radio', { name })).toHaveAttribute('value', value)
    }
  })

  describe('the photo card at the top', () => {
    it('shows the live name, the age and the city over the photo', async () => {
      signedInAs(completeUser)
      const user = userEvent.setup()
      renderApp('/profile')
      const hero = await screen.findByRole('region', { name: 'Profile preview' })
      expect(within(hero).getByText('Asha Rao')).toBeInTheDocument()
      expect(hero).toHaveTextContent(/^.*\d{2}, Jaipur, Rajasthan/)
      expect(within(hero).getByRole('img', { name: 'Your profile photo' })).toBeInTheDocument()
      await user.clear(screen.getByLabelText(/^name/i))
      await user.type(screen.getByLabelText(/^name/i), 'Asha R')
      expect(within(hero).getByText('Asha R')).toBeInTheDocument()
    })

    it('shows the Verified badge only once the ID is approved', async () => {
      signedInAs({ ...completeUser, verificationStatus: 'NONE' })
      const { unmount } = renderApp('/profile')
      await screen.findByRole('region', { name: 'Profile preview' })
      expect(screen.queryByRole('img', { name: 'Verified' })).not.toBeInTheDocument()
      unmount()
      signedInAs({ ...completeUser, verificationStatus: 'APPROVED' })
      renderApp('/profile')
      expect(await screen.findByRole('img', { name: 'Verified' })).toBeInTheDocument()
    })
  })

  describe('failed submit', () => {
    it('moves focus to the first invalid field, then to the next one that is wrong', async () => {
      signedInAs({ ...newUser, photoUrl: 'http://localhost:3000/photo.jpg' }) // with a photo, the name is the first thing missing
      const user = userEvent.setup()
      renderApp('/profile')
      await user.click(await screen.findByRole('button', { name: /save profile/i }))
      expect(screen.getByLabelText(/^name/i)).toHaveFocus()

      await user.type(screen.getByLabelText(/^name/i), 'Asha Rao')
      await user.type(screen.getByLabelText(/date of birth/i), yearsAgo(17))
      await user.click(save())
      expect(screen.getByLabelText(/date of birth/i)).toHaveFocus()
    })

    it('focuses the photo first when it is missing, because it is the first thing on screen', async () => {
      signedInAs(newUser)
      const user = userEvent.setup()
      renderApp('/profile')
      await user.click(await screen.findByRole('button', { name: /save profile/i }))
      expect(screen.getByLabelText('Photo')).toHaveFocus()
    })

    it('points aria-describedby at both the hint and the error', async () => {
      signedInAs(newUser)
      const user = userEvent.setup()
      renderApp('/profile')
      await user.click(await screen.findByRole('button', { name: /save profile/i }))
      expect(screen.getByLabelText('Photo')).toHaveAccessibleDescription(/JPEG, PNG or WebP.*Add a photo/)
    })
  })

  it('saves only real values: no nulls, numeric homeCityId, and no photoKey when the photo is unchanged', async () => {
    signedInAs(completeUser)
    let body: unknown
    server.use(
      http.patch(`${API}/me`, async ({ request }) => {
        body = await request.json()
        return HttpResponse.json(completeUser)
      }),
    )
    const user = userEvent.setup()
    renderApp('/profile')
    const name = await screen.findByLabelText(/^name/i)
    await user.clear(name)
    await user.type(name, 'Asha R')
    await user.click(save())
    expect(await screen.findByText(/hi, asha/i)).toBeInTheDocument()
    expect(body).toEqual({
      name: 'Asha R',
      dob: '1995-04-12',
      gender: 'FEMALE',
      homeCityId: 1,
      languages: ['English', 'Hindi'],
      bio: '',
    })
    expect(Object.values(body as object)).not.toContain(null)
  })

  it('uploads a new photo first, sends its key, and releases the preview URL', async () => {
    signedInAs(completeUser)
    const { previews } = mockImageProcessing()
    const sent = mockStorage('/me/photo-upload-url', 'photo-key')
    let body: Record<string, unknown> = {}
    server.use(
      http.patch(`${API}/me`, async ({ request }) => {
        body = (await request.json()) as Record<string, unknown>
        return HttpResponse.json(completeUser)
      }),
    )
    const user = userEvent.setup()
    renderApp('/profile')
    const photo = await screen.findByLabelText('Photo')
    await user.upload(photo, new File(['x'], 'a.png', { type: 'image/png' }))
    await user.upload(photo, new File(['y'], 'b.png', { type: 'image/png' }))
    expect(previews.revoke).toHaveBeenCalledTimes(1) // the first preview, once replaced
    await user.click(save())
    expect(await screen.findByText(/hi, asha/i)).toBeInTheDocument()
    expect(body.photoKey).toBe('photo-key')
    expect(sent.urlRequestContentType).toBe(sent.putContentType)
    await vi.waitFor(() => expect(previews.revoke).toHaveBeenCalledTimes(2)) // and the last one when leaving the page (cleanup runs just after the new page shows)
  })

  describe('re-check warning while an ID is pending or approved', () => {
    const warning = /sends your id for re-check/i

    it.each(['PENDING', 'APPROVED'] as const)('warns when the name changes and status is %s', async (verificationStatus) => {
      signedInAs({ ...completeUser, verificationStatus })
      const user = userEvent.setup()
      renderApp('/profile')
      const name = await screen.findByLabelText(/^name/i)
      expect(screen.queryByText(warning)).not.toBeInTheDocument()
      await user.type(name, 'x')
      expect(screen.getByText(warning)).toBeInTheDocument()
    })

    it('does not warn when only the bio changes', async () => {
      signedInAs({ ...completeUser, verificationStatus: 'APPROVED' })
      const user = userEvent.setup()
      renderApp('/profile')
      await user.type(await screen.findByLabelText(/bio/i), 'Hi')
      expect(screen.queryByText(warning)).not.toBeInTheDocument()
    })

    it.each(['NONE', 'REJECTED'] as const)('does not warn when status is %s', async (verificationStatus) => {
      signedInAs({ ...completeUser, verificationStatus })
      const user = userEvent.setup()
      renderApp('/profile')
      await user.type(await screen.findByLabelText(/^name/i), 'x')
      expect(screen.queryByText(warning)).not.toBeInTheDocument()
    })
  })
})
