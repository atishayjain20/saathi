import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { API, completeUser, mockImageProcessing, mockStorage, renderApp, signedInAs } from '../test/utils'
import { server } from '../test/setup'
import { servePush, stubPushBrowser } from '../test/push'

const submit = () => screen.getByRole('button', { name: /submit for verification/i })
const idFile = () => new File(['x'], 'id.png', { type: 'image/png' })

describe('ID verification', () => {
  it('never lets more than 4 characters of the ID number into the field', async () => {
    signedInAs(completeUser)
    const user = userEvent.setup()
    renderApp('/verify')
    const field = await screen.findByLabelText(/last 4 characters/i)
    await user.type(field, '123456789')
    expect(field).toHaveValue('1234')
    await user.clear(field)
    await user.click(field)
    await user.paste('9876 5432 1098')
    expect(field).toHaveValue('9876')
  })

  it.each([
    ['PENDING', /under review/i],
    ['APPROVED', /verified/i],
    ['REJECTED', /rejected/i],
  ] as const)('shows the %s status', async (verificationStatus, text) => {
    signedInAs({ ...completeUser, verificationStatus, idType: 'PASSPORT', idNumberMasked: 'XXXX-1234' })
    renderApp('/verify')
    await screen.findByRole('heading', { name: /verify your id/i })
    expect(screen.getByRole('status')).toHaveTextContent(text)
  })

  it('uploads the image, submits type, last 4 and key, then shows the pending status', async () => {
    signedInAs(completeUser)
    mockImageProcessing()
    const sent = mockStorage('/me/id-verification/upload-url', 'id-key')
    let body: unknown
    server.use(
      http.post(`${API}/me/id-verification`, async ({ request }) => {
        body = await request.json()
        return HttpResponse.json({ ...completeUser, verificationStatus: 'PENDING', idType: 'PASSPORT', idNumberMasked: 'XXXX-XXXX-1234' })
      }),
    )
    const user = userEvent.setup()
    renderApp('/verify')
    await user.selectOptions(await screen.findByLabelText(/id type/i), 'PASSPORT')
    await user.upload(screen.getByLabelText(/photo or scan/i), idFile())
    await user.type(screen.getByLabelText(/last 4 characters/i), 'a123')
    await user.click(submit())
    expect(await screen.findByText(/under review/i)).toBeInTheDocument()
    expect(body).toEqual({ idType: 'PASSPORT', idLast4: 'A123', idImageKey: 'id-key' })
    expect(sent.urlRequestContentType).toBe('image/jpeg')
    expect(sent.putContentType).toBe('image/jpeg')
  })

  it('shows the server message and keeps the input when the server answers 409', async () => {
    signedInAs(completeUser)
    mockImageProcessing()
    mockStorage('/me/id-verification/upload-url', 'id-key')
    server.use(
      http.post(`${API}/me/id-verification`, () =>
        HttpResponse.json({ statusCode: 409, message: 'ID verification is already pending', error: 'Conflict' }, { status: 409 }),
      ),
    )
    const user = userEvent.setup()
    renderApp('/verify')
    await user.upload(await screen.findByLabelText(/photo or scan/i), idFile())
    await user.type(screen.getByLabelText(/last 4 characters/i), '1234')
    await user.click(submit())
    expect(await screen.findByRole('alert')).toHaveTextContent('ID verification is already pending')
    expect(screen.getByLabelText(/last 4 characters/i)).toHaveValue('1234')
  })

  it('shows why the ID was rejected and still offers the form to submit again', async () => {
    signedInAs({ ...completeUser, verificationStatus: 'REJECTED', rejectionReason: 'The photo is blurry' })
    renderApp('/verify')
    expect(await screen.findByText('The photo is blurry')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /submit for verification/i })).toBeInTheDocument()
  })

  describe('failed submit', () => {
    it('focuses the first invalid field', async () => {
      signedInAs(completeUser)
      const user = userEvent.setup()
      renderApp('/verify')
      await screen.findByLabelText(/photo or scan/i)
      await user.click(submit())
      expect(screen.getByLabelText(/photo or scan/i)).toHaveFocus()

      await user.upload(screen.getByLabelText(/photo or scan/i), idFile())
      await user.click(submit())
      expect(screen.getByLabelText(/last 4 characters/i)).toHaveFocus()
    })

    it('points aria-describedby at both the hint and the error', async () => {
      signedInAs(completeUser)
      const user = userEvent.setup()
      renderApp('/verify')
      await screen.findByLabelText(/photo or scan/i)
      await user.click(submit())
      expect(screen.getByLabelText(/last 4 characters/i)).toHaveAccessibleDescription(/never store your full ID number.*exactly the last 4/i)
    })
  })

  describe('notifications card', () => {
    const pending = { ...completeUser, verificationStatus: 'PENDING' as const, idType: 'PASSPORT' as const, idNumberMasked: 'XXXX-1234' }
    const card = () => screen.findByRole('region', { name: 'Notifications' })

    it('offers to turn notifications on while the ID is pending, and asks the browser only after "Turn on"', async () => {
      signedInAs(pending)
      const { notification } = stubPushBrowser()
      const calls = servePush()
      const user = userEvent.setup()
      renderApp('/verify')
      const region = await card()
      expect(region).toHaveTextContent('Get notified when your ID is checked?')
      expect(notification.requestPermission).not.toHaveBeenCalled()
      await user.click(within(region).getByRole('button', { name: 'Turn on' }))
      await vi.waitFor(() => expect(screen.queryByRole('region', { name: 'Notifications' })).not.toBeInTheDocument())
      expect(calls.registered).toHaveLength(1)
    })

    it('"Not now" hides it and it stays hidden on the next visit', async () => {
      signedInAs(pending)
      stubPushBrowser()
      servePush()
      const user = userEvent.setup()
      const { unmount } = renderApp('/verify')
      await user.click(within(await card()).getByRole('button', { name: 'Not now' }))
      expect(screen.queryByRole('region', { name: 'Notifications' })).not.toBeInTheDocument()
      expect(localStorage.getItem('saathi.pushPromptDismissed')).toBe('yes')
      unmount()
      renderApp('/verify')
      await screen.findByText(/under review/i)
      expect(screen.queryByRole('region', { name: 'Notifications' })).not.toBeInTheDocument()
    })

    it.each([
      ['the ID is not pending', { ...completeUser }],
      ['the ID is already approved', { ...completeUser, verificationStatus: 'APPROVED' as const }],
    ])('is not shown when %s', async (_name, user) => {
      signedInAs(user)
      stubPushBrowser()
      servePush()
      renderApp('/verify')
      await screen.findByRole('heading', { name: /verify your id/i })
      await new Promise((resolve) => setTimeout(resolve, 50))
      expect(screen.queryByRole('region', { name: 'Notifications' })).not.toBeInTheDocument()
    })

    it.each([
      ['the permission is already blocked', { permission: 'denied' as const }],
      ['this device already has it on', { permission: 'granted' as const }],
    ])('is not shown when %s', async (_name, options) => {
      signedInAs(pending)
      stubPushBrowser(options)
      servePush()
      localStorage.setItem('saathi.pushEndpoint', 'https://fcm.googleapis.com/fcm/send/abc')
      renderApp('/verify')
      await screen.findByText(/under review/i)
      await new Promise((resolve) => setTimeout(resolve, 50))
      expect(screen.queryByRole('region', { name: 'Notifications' })).not.toBeInTheDocument()
    })

    it('is not shown when the server has push off or the browser cannot do push', async () => {
      signedInAs(pending)
      stubPushBrowser()
      servePush({ webPushKey: null, fcm: false })
      renderApp('/verify')
      await screen.findByText(/under review/i)
      await new Promise((resolve) => setTimeout(resolve, 50))
      expect(screen.queryByRole('region', { name: 'Notifications' })).not.toBeInTheDocument()
    })

    it('is not shown on an iPhone Safari tab (Settings explains the Home Screen step)', async () => {
      signedInAs(pending)
      stubPushBrowser()
      vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15')
      vi.stubGlobal('matchMedia', () => ({ matches: false }))
      servePush()
      renderApp('/verify')
      await screen.findByText(/under review/i)
      await new Promise((resolve) => setTimeout(resolve, 50))
      expect(screen.queryByRole('region', { name: 'Notifications' })).not.toBeInTheDocument()
    })
  })
})
