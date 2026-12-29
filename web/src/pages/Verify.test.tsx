import { act, cleanup, fireEvent, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { API, completeUser, mockImageProcessing, mockStorage, renderApp, signedInAs } from '../test/utils'
import { server } from '../test/setup'
import { stubCamera } from '../test/camera'
import { servePush, stubPushBrowser } from '../test/push'

const submit = () => screen.getByRole('button', { name: /submit for verification/i })
const idFile = () => new File(['x'], 'id.png', { type: 'image/png' })

const POSES = ['Show two fingers beside your face', 'Give a thumbs up beside your face']

/** The server hands out the poses in order, one per call. */
function servePoses(poses = POSES) {
  const calls = { count: 0 }
  server.use(
    http.post(`${API}/me/id-verification/selfie-pose`, () => {
      const text = poses[Math.min(calls.count++, poses.length - 1)]
      return HttpResponse.json({ pose: 'TWO_FINGERS', text })
    }),
  )
  return calls
}

const startCamera = (user: ReturnType<typeof userEvent.setup>) => user.click(screen.getByRole('button', { name: /start camera/i }))

/** Start the camera, let the (fake) video report its size, and take the photo. */
async function takeSelfie(user: ReturnType<typeof userEvent.setup>) {
  await startCamera(user)
  const capture = await screen.findByRole('button', { name: /take photo/i })
  fireEvent.loadedMetadata(document.querySelector('video')!)
  await vi.waitFor(() => expect(capture).toBeEnabled())
  await user.click(capture)
  await screen.findByRole('img', { name: /your selfie/i })
}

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

  it('uploads the selfie and the ID, submits type, last 4 and both keys, then shows the pending status', async () => {
    signedInAs(completeUser)
    mockImageProcessing()
    const { getUserMedia } = stubCamera()
    servePoses()
    const sent = mockStorage('/me/id-verification/upload-url', 'id-key')
    const selfieSent = mockStorage('/me/id-verification/selfie-upload-url', 'selfie-key')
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
    await takeSelfie(user)
    expect(getUserMedia).toHaveBeenCalledWith({ video: expect.objectContaining({ facingMode: 'user' }), audio: false })
    await user.click(submit())
    expect(await screen.findByText(/under review/i)).toBeInTheDocument()
    expect(body).toEqual({ idType: 'PASSPORT', idLast4: 'A123', idImageKey: 'id-key', selfieKey: 'selfie-key' })
    expect(sent.urlRequestContentType).toBe('image/jpeg')
    expect(sent.putContentType).toBe('image/jpeg')
    expect(selfieSent.urlRequestContentType).toBe('image/jpeg')
    expect(selfieSent.putContentType).toBe('image/jpeg')
  })

  it('shows the server message and keeps the input when the server answers 409', async () => {
    signedInAs(completeUser)
    mockImageProcessing()
    mockStorage('/me/id-verification/upload-url', 'id-key')
    mockStorage('/me/id-verification/selfie-upload-url', 'selfie-key')
    stubCamera()
    servePoses()
    server.use(
      http.post(`${API}/me/id-verification`, () =>
        HttpResponse.json({ statusCode: 409, message: 'ID verification is already pending', error: 'Conflict' }, { status: 409 }),
      ),
    )
    const user = userEvent.setup()
    renderApp('/verify')
    await user.upload(await screen.findByLabelText(/photo or scan/i), idFile())
    await user.type(screen.getByLabelText(/last 4 characters/i), '1234')
    await takeSelfie(user)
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

      await user.type(screen.getByLabelText(/last 4 characters/i), '1234')
      await user.click(submit())
      expect(screen.getByRole('button', { name: /start camera/i })).toHaveFocus()
      expect(screen.getByRole('region', { name: /live selfie/i })).toHaveTextContent('Take a live selfie')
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

  describe('live selfie', () => {
    const region = () => screen.getByRole('region', { name: /live selfie/i })
    async function open() {
      signedInAs(completeUser)
      mockImageProcessing()
      const user = userEvent.setup()
      renderApp('/verify')
      await screen.findByRole('region', { name: /live selfie/i })
      return user
    }

    it('explains the selfie before the camera starts, and starts nothing until the user taps Start camera', async () => {
      const { getUserMedia } = stubCamera()
      await open()
      for (const text of ['live photo of you', 'Only our admins', 'while your account is active', 'check you are the person on your ID and profile', 'no software matches faces', 'deleted when you delete your account']) {
        expect(region()).toHaveTextContent(text)
      }
      expect(within(region()).getByRole('link', { name: /privacy policy/i })).toHaveAttribute('href', '/privacy')
      expect(getUserMedia).not.toHaveBeenCalled()
    })

    it('shows the pose from the server above a mirrored video preview, with no way to pick a file', async () => {
      stubCamera()
      servePoses()
      const user = await open()
      await startCamera(user)
      expect(await within(region()).findByText(POSES[0])).toBeInTheDocument()
      expect(document.querySelector('video')).toHaveAttribute('playsinline')
      expect(document.querySelector('video')).toHaveClass('-scale-x-100')
      expect(region().querySelector('input')).toBeNull()
      expect(document.querySelectorAll('input[type=file]')).toHaveLength(1) // the ID image only
    })

    it('keeps Take photo disabled until the video has a picture, then moves focus to it', async () => {
      stubCamera()
      servePoses()
      const user = await open()
      await startCamera(user)
      const capture = await screen.findByRole('button', { name: /take photo/i })
      expect(capture).toBeDisabled()
      fireEvent.loadedMetadata(document.querySelector('video')!)
      await vi.waitFor(() => expect(capture).toBeEnabled())
      expect(capture).toHaveFocus()
    })

    it('stops the camera after the photo is taken, and Retake asks for a new pose and starts the camera again', async () => {
      const { track, getUserMedia } = stubCamera()
      const poses = servePoses()
      const user = await open()
      await takeSelfie(user)
      expect(track.stop).toHaveBeenCalledTimes(1)
      expect(document.querySelector('video')).toBeNull()
      expect(screen.getByRole('button', { name: /retake/i })).toHaveFocus()

      await user.click(screen.getByRole('button', { name: /retake/i }))
      expect(await within(region()).findByText(POSES[1])).toBeInTheDocument()
      expect(poses.count).toBe(2)
      expect(getUserMedia).toHaveBeenCalledTimes(2)
      expect(screen.queryByRole('img', { name: /your selfie/i })).not.toBeInTheDocument()
    })

    it('disables Take photo and offers Start camera again when the camera stops while the preview is live', async () => {
      const { track, getUserMedia } = stubCamera()
      servePoses()
      const user = await open()
      await startCamera(user)
      const capture = await screen.findByRole('button', { name: /take photo/i })
      fireEvent.loadedMetadata(document.querySelector('video')!)
      await vi.waitFor(() => expect(capture).toBeEnabled())

      act(() => { track.dispatchEvent(new Event('ended')) })

      expect(await within(region()).findByRole('alert')).toHaveTextContent(/camera stopped/i)
      expect(screen.queryByRole('button', { name: /take photo/i })).not.toBeInTheDocument()
      await user.click(screen.getByRole('button', { name: /start camera/i }))
      expect(getUserMedia).toHaveBeenCalledTimes(2)
    })

    it('stops the camera when the page is left while it is on', async () => {
      const { track } = stubCamera()
      servePoses()
      const user = await open()
      await startCamera(user)
      await screen.findByRole('button', { name: /take photo/i })
      cleanup()
      expect(track.stop).toHaveBeenCalledTimes(1)
    })

    it('does not keep a camera that arrives after the page was left', async () => {
      const { track } = stubCamera()
      servePoses()
      const user = await open()
      await startCamera(user)
      cleanup()
      await vi.waitFor(() => expect(track.stop).toHaveBeenCalledTimes(1))
    })

    it.each([
      ['NotAllowedError', /allow camera access.*settings > apps > saathi > permissions > camera/i],
      ['NotFoundError', /no camera was found/i],
      ['NotReadableError', /could not start the camera/i],
    ])('says what to do when the camera fails with %s, and lets the user try again', async (error, message) => {
      stubCamera({ error })
      servePoses()
      const user = await open()
      await startCamera(user)
      expect(await within(region()).findByRole('alert')).toHaveTextContent(message)
      expect(screen.getByRole('button', { name: /start camera/i })).toBeEnabled()
      expect(region().querySelector('input')).toBeNull()
    })

    it('explains an insecure page (no camera API) instead of failing silently', async () => {
      vi.stubGlobal('isSecureContext', false)
      const user = await open()
      await startCamera(user)
      expect(await within(region()).findByRole('alert')).toHaveTextContent(/needs a secure connection \(https\)/i)
    })

    it('says there is no camera when the browser has no camera API on a secure page', async () => {
      vi.stubGlobal('isSecureContext', true)
      const user = await open()
      await startCamera(user)
      expect(await within(region()).findByRole('alert')).toHaveTextContent(/no camera was found/i)
    })

    it('shows the server message when the pose cannot be issued, and does not open the camera', async () => {
      const { getUserMedia } = stubCamera()
      server.use(http.post(`${API}/me/id-verification/selfie-pose`, () => HttpResponse.json({ statusCode: 409, message: 'ID verification is already pending' }, { status: 409 })))
      const user = await open()
      await startCamera(user)
      expect(await within(region()).findByRole('alert')).toHaveTextContent('ID verification is already pending')
      expect(getUserMedia).not.toHaveBeenCalled()
    })

    it('keeps the captured selfie when the submit fails for another reason', async () => {
      stubCamera()
      servePoses()
      mockStorage('/me/id-verification/upload-url', 'id-key')
      mockStorage('/me/id-verification/selfie-upload-url', 'selfie-key')
      server.use(http.post(`${API}/me/id-verification`, () => HttpResponse.json({ statusCode: 400, message: 'Upload the image first' }, { status: 400 })))
      const user = await open()
      await user.upload(screen.getByLabelText(/photo or scan/i), idFile())
      await user.type(screen.getByLabelText(/last 4 characters/i), '1234')
      await takeSelfie(user)
      await user.click(submit())
      expect(await screen.findByRole('alert')).toHaveTextContent('Upload the image first')
      expect(screen.getByRole('img', { name: /your selfie/i })).toBeInTheDocument()
    })

    it('goes back to the pose step when the server answers 409 "Take your selfie again", and asks for a new pose', async () => {
      stubCamera()
      const poses = servePoses()
      mockStorage('/me/id-verification/upload-url', 'id-key')
      mockStorage('/me/id-verification/selfie-upload-url', 'selfie-key')
      server.use(http.post(`${API}/me/id-verification`, () => HttpResponse.json({ statusCode: 409, message: 'Take your selfie again' }, { status: 409 })))
      const user = await open()
      await user.upload(screen.getByLabelText(/photo or scan/i), idFile())
      await user.type(screen.getByLabelText(/last 4 characters/i), '1234')
      await takeSelfie(user)
      await user.click(submit())
      expect(await screen.findByText('Take your selfie again')).toBeInTheDocument()
      expect(screen.queryByRole('img', { name: /your selfie/i })).not.toBeInTheDocument()
      expect(screen.getByLabelText(/last 4 characters/i)).toHaveValue('1234')
      await startCamera(user)
      expect(await within(region()).findByText(POSES[1])).toBeInTheDocument()
      expect(poses.count).toBe(2)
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
