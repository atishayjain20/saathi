import { fireEvent, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { adminUser, API, renderApp, signedInAs } from '../../test/utils'
import { server } from '../../test/setup'

const UPDATED_AT = '2027-01-02T11:00:00.000Z'
const pending = (userId: string, name: string | null, over = {}) => ({
  userId,
  name,
  dob: '1995-04-12',
  age: 31,
  gender: 'FEMALE',
  homeCity: { id: 1, name: 'Jaipur', state: 'Rajasthan' },
  photoUrl: `${API}/photos/${userId}.jpg`,
  idType: 'PASSPORT',
  idNumberMasked: 'XXXX-XXXX-1234',
  submittedAt: '2027-01-02T10:00:00.000Z',
  updatedAt: UPDATED_AT,
  duplicates: { sameIdAccounts: [], earlierAccountsOnNumber: 0, earlierReports: 0, matchesBannedId: false },
  selfie: { pose: 'THUMBS_UP', poseText: 'Give a thumbs up beside your face' },
  ...over,
})

function listPending(items = [pending('u1', 'Asha Rao'), pending('u2', 'Meera Nair')]) {
  const seen = { url: '', calls: 0 }
  server.use(
    http.get(`${API}/admin/verifications`, ({ request }) => {
      seen.url = request.url
      seen.calls++
      return HttpResponse.json(items)
    }),
    http.post(`${API}/admin/verifications/:id/id-image-url`, ({ params }) =>
      HttpResponse.json({ url: `${API}/id/${params.id}.jpg`, selfieUrl: `${API}/selfie/${params.id}.jpg` }),
    ),
  )
  return seen
}

const card = (name: string) => within(screen.getByRole('article', { name }))
const waitForCard = (name: string) => screen.findByRole('article', { name })

/** Open the images in the card and let them "finish loading" (jsdom never loads images itself). A card with no selfie shows only the ID. */
async function viewId(user: ReturnType<typeof userEvent.setup>, name: string) {
  await user.click(card(name).getByRole('button', { name: /view id/i }))
  const image = await card(name).findByRole('img', { name: /id document/i })
  fireEvent.load(image)
  const selfie = card(name).queryByRole('img', { name: /selfie/i })
  if (selfie) fireEvent.load(selfie)
  return image
}

describe('Admin: ID verifications', () => {
  beforeEach(() => signedInAs(adminUser))

  it('lists pending verifications with the details an admin needs', async () => {
    const seen = listPending()
    renderApp('/admin/verifications')
    const first = await waitForCard('Asha Rao')
    expect(seen.url).toContain('status=PENDING')
    for (const text of ['31', 'Female', 'Jaipur, Rajasthan', 'Passport', 'XXXX-XXXX-1234']) expect(first).toHaveTextContent(text)
    expect(within(first).getByRole('img', { name: /asha rao/i })).toHaveAttribute('src', `${API}/photos/u1.jpg`)
  })

  it('shows "Unnamed user" for a null name and "Unknown" for a missing submission date', async () => {
    listPending([pending('u1', null, { submittedAt: null })])
    renderApp('/admin/verifications')
    const unnamed = await waitForCard('Unnamed user')
    expect(unnamed).toHaveTextContent('Submitted Unknown')
  })

  it('says when there is nothing to check', async () => {
    listPending([])
    renderApp('/admin/verifications')
    expect(await screen.findByText(/no ids waiting/i)).toBeInTheDocument()
  })

  it('shows the ID image inside the card, not in a new tab', async () => {
    listPending()
    const user = userEvent.setup()
    renderApp('/admin/verifications')
    await waitForCard('Asha Rao')
    const image = await viewId(user, 'Asha Rao')
    expect(image).toHaveAttribute('src', `${API}/id/u1.jpg`)
    expect(card('Meera Nair').queryByRole('img', { name: /id document/i })).not.toBeInTheDocument()
  })

  it('shows the pose the user was asked to do, and says so when there is no selfie (submitted before selfies were required)', async () => {
    listPending([pending('u1', 'Asha Rao'), pending('u2', 'Meera Nair', { selfie: null })])
    renderApp('/admin/verifications')
    expect(await waitForCard('Asha Rao')).toHaveTextContent('Asked to: Give a thumbs up beside your face')
    expect(card('Meera Nair').getByText('No selfie (submitted before selfies were required)')).toBeInTheDocument()
    expect(card('Meera Nair').queryByText(/asked to/i)).not.toBeInTheDocument()
    expect(card('Asha Rao').queryByText(/no selfie/i)).not.toBeInTheDocument()
  })

  it('shows the selfie next to the ID image in the same card', async () => {
    listPending()
    const user = userEvent.setup()
    renderApp('/admin/verifications')
    await waitForCard('Asha Rao')
    await user.click(card('Asha Rao').getByRole('button', { name: /view id and selfie/i }))
    expect(await card('Asha Rao').findByRole('img', { name: /selfie of asha rao/i })).toHaveAttribute('src', `${API}/selfie/u1.jpg`)
    expect(card('Asha Rao').getByRole('img', { name: /id document/i })).toHaveAttribute('src', `${API}/id/u1.jpg`)
    expect(card('Meera Nair').queryByRole('img', { name: /selfie/i })).not.toBeInTheDocument()
  })

  it('keeps Approve disabled until the selfie has loaded too, not only the ID', async () => {
    listPending()
    const user = userEvent.setup()
    renderApp('/admin/verifications')
    await waitForCard('Asha Rao')
    await user.click(card('Asha Rao').getByRole('button', { name: /view id/i }))
    fireEvent.load(await card('Asha Rao').findByRole('img', { name: /id document/i }))
    expect(card('Asha Rao').getByRole('button', { name: /approve/i })).toBeDisabled() // ID loaded, selfie not yet
    fireEvent.load(card('Asha Rao').getByRole('img', { name: /selfie/i }))
    expect(card('Asha Rao').getByRole('button', { name: /approve/i })).toBeEnabled()
  })

  it('keeps Approve disabled and says why when the selfie is expected but the server sends no link', async () => {
    listPending()
    server.use(http.post(`${API}/admin/verifications/u1/id-image-url`, () => HttpResponse.json({ url: `${API}/id/u1.jpg`, selfieUrl: null })))
    const user = userEvent.setup()
    renderApp('/admin/verifications')
    await waitForCard('Asha Rao')
    await user.click(card('Asha Rao').getByRole('button', { name: /view id/i }))
    fireEvent.load(await card('Asha Rao').findByRole('img', { name: /id document/i }))
    expect(await card('Asha Rao').findByRole('alert')).toHaveTextContent(/selfie is not available/i)
    expect(card('Asha Rao').getByRole('button', { name: /approve/i })).toBeDisabled()
  })

  it('approves a request with no selfie once the ID has loaded', async () => {
    listPending([pending('u1', 'Asha Rao', { selfie: null })])
    server.use(
      http.post(`${API}/admin/verifications/u1/id-image-url`, () => HttpResponse.json({ url: `${API}/id/u1.jpg`, selfieUrl: null })),
    )
    const user = userEvent.setup()
    renderApp('/admin/verifications')
    await waitForCard('Asha Rao')
    await viewId(user, 'Asha Rao')
    expect(card('Asha Rao').queryByRole('img', { name: /selfie/i })).not.toBeInTheDocument()
    expect(card('Asha Rao').getByRole('button', { name: /approve/i })).toBeEnabled()
  })

  it('keeps Approve disabled until the ID image has really loaded (a request with no selfie needs only the ID)', async () => {
    listPending([pending('u1', 'Asha Rao', { selfie: null }), pending('u2', 'Meera Nair')])
    server.use(http.post(`${API}/admin/verifications/u1/id-image-url`, () => HttpResponse.json({ url: `${API}/id/u1.jpg`, selfieUrl: null })))
    const user = userEvent.setup()
    renderApp('/admin/verifications')
    await waitForCard('Asha Rao')
    expect(card('Asha Rao').getByRole('button', { name: /approve/i })).toBeDisabled()
    await user.click(card('Asha Rao').getByRole('button', { name: /view id/i }))
    const image = await card('Asha Rao').findByRole('img', { name: /id document/i })
    expect(card('Asha Rao').getByRole('button', { name: /approve/i })).toBeDisabled() // URL known, picture not loaded yet
    fireEvent.load(image)
    expect(card('Asha Rao').getByRole('button', { name: /approve/i })).toBeEnabled()
  })

  it('disables Approve again when a later View ID answers 409, and explains why', async () => {
    listPending()
    const user = userEvent.setup()
    renderApp('/admin/verifications')
    await waitForCard('Asha Rao')
    await viewId(user, 'Asha Rao')
    server.use(http.post(`${API}/admin/verifications/u1/id-image-url`, () => HttpResponse.json({ message: 'changed' }, { status: 409 })))
    await user.click(card('Asha Rao').getByRole('button', { name: /view id/i }))
    expect(await card('Asha Rao').findByRole('alert')).toHaveTextContent('An image changed, ask user to re-upload')
    expect(card('Asha Rao').getByRole('button', { name: /approve/i })).toBeDisabled()
  })

  it('approves with the updatedAt it saw, and removes the card', async () => {
    listPending()
    let body: unknown
    server.use(
      http.post(`${API}/admin/verifications/u1/approve`, async ({ request }) => {
        body = await request.json()
        return new HttpResponse(null, { status: 204 })
      }),
    )
    const user = userEvent.setup()
    renderApp('/admin/verifications')
    await waitForCard('Asha Rao')
    await viewId(user, 'Asha Rao')
    await user.click(card('Asha Rao').getByRole('button', { name: /approve/i }))
    await vi.waitFor(() => expect(screen.queryByRole('article', { name: 'Asha Rao' })).not.toBeInTheDocument())
    expect(body).toEqual({ seenUpdatedAt: UPDATED_AT })
    expect(screen.getByRole('article', { name: 'Meera Nair' })).toBeInTheDocument()
  })

  it('needs a reason of 3 to 300 characters to reject, sends seenUpdatedAt, then removes the card', async () => {
    listPending()
    let body: unknown
    server.use(
      http.post(`${API}/admin/verifications/u2/reject`, async ({ request }) => {
        body = await request.json()
        return new HttpResponse(null, { status: 204 })
      }),
    )
    const user = userEvent.setup()
    renderApp('/admin/verifications')
    const meera = within(await waitForCard('Meera Nair'))
    await user.click(meera.getByRole('button', { name: /^reject$/i }))
    await user.type(meera.getByLabelText(/reason/i), 'ab')
    await user.click(meera.getByRole('button', { name: /confirm reject/i }))
    expect(await meera.findByText(/write a reason of 3 to 300/i)).toBeInTheDocument()
    expect(body).toBeUndefined()

    await user.type(meera.getByLabelText(/reason/i), 'c is blurry')
    await user.click(meera.getByRole('button', { name: /confirm reject/i }))
    await vi.waitFor(() => expect(screen.queryByRole('article', { name: 'Meera Nair' })).not.toBeInTheDocument())
    expect(body).toEqual({ reason: 'abc is blurry', seenUpdatedAt: UPDATED_AT })
  })

  describe('fake-account warnings', () => {
    const duplicates = (over = {}) => ({ sameIdAccounts: [], earlierAccountsOnNumber: 0, earlierReports: 0, matchesBannedId: false, ...over })

    it('shows what looks like a duplicate: same ID details, earlier accounts on the number, and a banned ID', async () => {
      listPending([
        pending('u1', 'Asha Rao', {
          duplicates: duplicates({
            sameIdAccounts: [
              { userId: 'x1', name: 'Kiran Das', verificationStatus: 'APPROVED', banned: true },
              { userId: 'x2', name: null, verificationStatus: 'PENDING', banned: false },
            ],
            earlierAccountsOnNumber: 2,
            earlierReports: 1,
            matchesBannedId: true,
          }),
        }),
      ])
      renderApp('/admin/verifications')
      await waitForCard('Asha Rao')
      const warning = card('Asha Rao').getByRole('group', { name: /warning/i })
      expect(warning).toHaveTextContent('Same ID details as: Kiran Das (verified, banned), Unnamed user (ID pending)')
      expect(warning).toHaveTextContent('2 earlier accounts on this number, 1 report')
      expect(warning).toHaveTextContent('Matches the ID of a banned account')
    })

    it('shows no warning block when nothing looks wrong', async () => {
      listPending([pending('u1', 'Asha Rao')])
      renderApp('/admin/verifications')
      await waitForCard('Asha Rao')
      expect(card('Asha Rao').queryByRole('group', { name: /warning/i })).not.toBeInTheDocument()
    })

    it('bans from the card: the reason box is reused, the reason is posted to the ban route, and the card goes', async () => {
      listPending()
      let body: unknown
      server.use(
        http.post(`${API}/admin/users/u2/ban`, async ({ request }) => {
          body = await request.json()
          return new HttpResponse(null, { status: 204 })
        }),
      )
      const user = userEvent.setup()
      renderApp('/admin/verifications')
      const meera = within(await waitForCard('Meera Nair'))
      await user.click(meera.getByRole('button', { name: /^ban$/i }))
      await user.type(meera.getByLabelText(/reason for ban/i), 'ab')
      await user.click(meera.getByRole('button', { name: /confirm ban/i }))
      expect(await meera.findByText(/write a reason of 3 to 300/i)).toBeInTheDocument()
      expect(body).toBeUndefined()

      await user.type(meera.getByLabelText(/reason for ban/i), 'c fake account')
      await user.click(meera.getByRole('button', { name: /confirm ban/i }))
      await vi.waitFor(() => expect(screen.queryByRole('article', { name: 'Meera Nair' })).not.toBeInTheDocument())
      expect(body).toEqual({ reason: 'abc fake account' })
      expect(screen.getByRole('article', { name: 'Asha Rao' })).toBeInTheDocument()
    })
  })

  it.each(['Profile changed, reload and check again', 'View the ID before approving'])(
    'shows the server message "%s" with a Reload button that refetches the list',
    async (message) => {
      const seen = listPending()
      server.use(http.post(`${API}/admin/verifications/u1/approve`, () => HttpResponse.json({ statusCode: 409, message }, { status: 409 })))
      const user = userEvent.setup()
      renderApp('/admin/verifications')
      await waitForCard('Asha Rao')
      await viewId(user, 'Asha Rao')
      await user.click(card('Asha Rao').getByRole('button', { name: /approve/i }))
      expect(await card('Asha Rao').findByRole('alert')).toHaveTextContent(message)
      await user.click(card('Asha Rao').getByRole('button', { name: /reload/i }))
      await vi.waitFor(() => expect(seen.calls).toBe(2))
      expect(await waitForCard('Asha Rao')).toBeInTheDocument()
    },
  )

  it('disables Approve again after a 409 on approve, until the ID image is viewed again', async () => {
    listPending()
    server.use(http.post(`${API}/admin/verifications/u1/approve`, () => HttpResponse.json({ statusCode: 409, message: 'Profile changed' }, { status: 409 })))
    const user = userEvent.setup()
    renderApp('/admin/verifications')
    await waitForCard('Asha Rao')
    await viewId(user, 'Asha Rao')
    await user.click(card('Asha Rao').getByRole('button', { name: /approve/i }))
    expect(await card('Asha Rao').findByRole('alert')).toHaveTextContent('Profile changed')
    expect(card('Asha Rao').getByRole('button', { name: /approve/i })).toBeDisabled()
    await viewId(user, 'Asha Rao')
    expect(card('Asha Rao').getByRole('button', { name: /approve/i })).toBeEnabled()
  })

  describe('after a card is removed', () => {
    async function approve(user: ReturnType<typeof userEvent.setup>, name: string) {
      server.use(http.post(`${API}/admin/verifications/:id/approve`, () => new HttpResponse(null, { status: 204 })))
      await viewId(user, name)
      await user.click(card(name).getByRole('button', { name: /approve/i }))
      await vi.waitFor(() => expect(screen.queryByRole('article', { name })).not.toBeInTheDocument())
    }

    it('moves focus to the next card, and to the list heading after the last one', async () => {
      listPending()
      const user = userEvent.setup()
      renderApp('/admin/verifications')
      await waitForCard('Asha Rao')
      await approve(user, 'Asha Rao')
      expect(screen.getByRole('article', { name: 'Meera Nair' }).closest('li')).toHaveFocus()
      await approve(user, 'Meera Nair')
      expect(screen.getByRole('heading', { name: /ids waiting for review/i })).toHaveFocus()
    })
  })
})
