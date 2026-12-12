import { screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { API, completeUser, mockImageProcessing, mockStorage, renderApp, signedInAs } from '../test/utils'
import { server } from '../test/setup'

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
})
