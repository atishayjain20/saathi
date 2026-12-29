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
      interests: [],
      prompts: [],
      instagram: '',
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

  describe('travel style, habits, interests, prompts and Instagram', () => {
    function serveSave(saved = completeUser) {
      const sent: { body: Record<string, unknown> } = { body: {} }
      server.use(
        http.patch(`${API}/me`, async ({ request }) => {
          sent.body = (await request.json()) as Record<string, unknown>
          return HttpResponse.json(saved)
        }),
      )
      return sent
    }
    const chipNamed = (name: string) => screen.getByRole('button', { name })

    it('shows travel style and habits as chips that clear on a second tap', async () => {
      signedInAs(completeUser)
      const user = userEvent.setup()
      renderApp('/profile')
      await screen.findByRole('region', { name: 'Profile preview' })
      for (const legend of ['Travel style', 'Sleep', 'Smoking', 'Drinking']) expect(screen.getByRole('group', { name: legend })).toBeInTheDocument()
      const budget = chipNamed('Budget')
      expect(budget).toHaveAttribute('aria-pressed', 'false')
      await user.click(budget)
      expect(budget).toHaveAttribute('aria-pressed', 'true')
      await user.click(chipNamed('Luxury'))
      expect(budget).toHaveAttribute('aria-pressed', 'false') // one choice per group
      expect(chipNamed('Luxury')).toHaveAttribute('aria-pressed', 'true')
      await user.click(chipNamed('Luxury'))
      expect(chipNamed('Luxury')).toHaveAttribute('aria-pressed', 'false')
    })

    it('sends a chosen single choice, and null only when a saved one was cleared', async () => {
      signedInAs({ ...completeUser, smoking: 'NO' })
      const sent = serveSave()
      const user = userEvent.setup()
      renderApp('/profile')
      await screen.findByRole('region', { name: 'Profile preview' })
      await user.click(chipNamed('Night owl'))
      await user.click(chipNamed("Doesn't smoke")) // clears the saved value
      await user.click(save())
      await screen.findByText(/hi, asha/i)
      expect(sent.body).toMatchObject({ sleepHabit: 'NIGHT_OWL', smoking: null })
      expect(sent.body).not.toHaveProperty('travelStyle')
      expect(sent.body).not.toHaveProperty('drinking')
    })

    it('lets a person pick up to 5 interests and disables the rest', async () => {
      signedInAs(completeUser)
      const sent = serveSave()
      const user = userEvent.setup()
      renderApp('/profile')
      await screen.findByRole('region', { name: 'Profile preview' })
      expect(screen.getByText('Pick up to 5 (0 picked).')).toBeInTheDocument()
      for (const label of ['Trekking', 'Food', 'Photography', 'Culture & history', 'Beaches']) await user.click(chipNamed(label))
      expect(screen.getByText('Pick up to 5 (5 picked).')).toBeInTheDocument()
      expect(chipNamed('Nightlife')).toBeDisabled()
      expect(chipNamed('Trekking')).toBeEnabled() // a picked one can still be removed
      await user.click(chipNamed('Beaches'))
      expect(chipNamed('Nightlife')).toBeEnabled()
      await user.click(save())
      await screen.findByText(/hi, asha/i)
      expect(sent.body.interests).toEqual(['TREKKING', 'FOOD', 'PHOTOGRAPHY', 'CULTURE_HISTORY'])
    })

    it('adds up to 3 prompts, each with a 150-character counter, and removes one', async () => {
      signedInAs(completeUser)
      const sent = serveSave()
      const user = userEvent.setup()
      renderApp('/profile')
      await screen.findByRole('region', { name: 'Profile preview' })
      const add = screen.getByRole('button', { name: 'Add a prompt' })
      await user.click(add)
      await user.selectOptions(screen.getByLabelText('Prompt 1'), 'ASK_ME')
      await user.type(screen.getByLabelText('Answer 1'), 'Spiti in winter')
      expect(screen.getByText('15 / 150')).toBeInTheDocument()
      expect(screen.getByLabelText('Answer 1')).toHaveAttribute('maxlength', '150')
      await user.click(add)
      await user.click(add)
      expect(add).toBeDisabled()
      // A prompt already used by another row is not offered again.
      expect(within(screen.getByLabelText('Prompt 2')).queryByRole('option', { name: 'Ask me about…' })).not.toBeInTheDocument()
      await user.click(screen.getByRole('button', { name: 'Remove prompt 3' }))
      await user.click(screen.getByRole('button', { name: 'Remove prompt 2' }))
      expect(add).toBeEnabled()
      await user.click(save())
      await screen.findByText(/hi, asha/i)
      expect(sent.body.prompts).toEqual([{ promptId: 'ASK_ME', answer: 'Spiti in winter' }])
    })

    it('refuses to save a prompt with no answer and says so', async () => {
      signedInAs(completeUser)
      const sent = serveSave()
      const patch = vi.fn()
      server.use(http.patch(`${API}/me`, () => (patch(), HttpResponse.json(completeUser))))
      const user = userEvent.setup()
      renderApp('/profile')
      await screen.findByRole('region', { name: 'Profile preview' })
      await user.click(screen.getByRole('button', { name: 'Add a prompt' }))
      await user.click(save())
      expect(await screen.findByText('Write an answer or remove this prompt.')).toBeInTheDocument()
      expect(screen.getByLabelText('Answer 1')).toHaveFocus()
      expect(patch).not.toHaveBeenCalled()
      expect(sent.body).toEqual({})
    })

    it('shows an Instagram field with an @ prefix and sends the trimmed username, or an empty string to clear it', async () => {
      signedInAs({ ...completeUser, instagram: 'asha.r' })
      const sent = serveSave()
      const user = userEvent.setup()
      renderApp('/profile')
      const field = await screen.findByLabelText(/instagram/i)
      expect(field).toHaveValue('asha.r')
      expect(field).toHaveAttribute('autocapitalize', 'none')
      expect(screen.getByText('@')).toBeInTheDocument()
      expect(field).toHaveAccessibleDescription(/only people you match with see your username/i)
      await user.clear(field)
      await user.type(field, '  saathi.travels ')
      await user.click(save())
      await screen.findByText(/hi, asha/i)
      expect(sent.body.instagram).toBe('saathi.travels')
    })

    it('shows the server message when it refuses the bio or a prompt, and stays on the page', async () => {
      signedInAs(completeUser)
      server.use(http.patch(`${API}/me`, () => HttpResponse.json({ statusCode: 400, message: ['Your bio cannot include phone numbers, links or social media handles'] }, { status: 400 })))
      const user = userEvent.setup()
      renderApp('/profile')
      await user.type(await screen.findByLabelText(/bio/i), 'insta asha.r')
      await user.click(save())
      expect(await screen.findByRole('alert')).toHaveTextContent('Your bio cannot include phone numbers, links or social media handles')
      expect(screen.getByRole('heading', { name: 'Edit your profile' })).toBeInTheDocument()
    })

    it('starts from the saved profile', async () => {
      signedInAs({
        ...completeUser,
        travelStyle: 'MID_RANGE',
        interests: ['FOOD'],
        prompts: [{ promptId: 'DREAM_TRIP', answer: 'Ladakh' }],
      })
      renderApp('/profile')
      await screen.findByRole('region', { name: 'Profile preview' })
      expect(chipNamed('Mid-range')).toHaveAttribute('aria-pressed', 'true')
      expect(chipNamed('Food')).toHaveAttribute('aria-pressed', 'true')
      expect(screen.getByLabelText('Answer 1')).toHaveValue('Ladakh')
    })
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
