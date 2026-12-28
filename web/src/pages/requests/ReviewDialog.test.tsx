import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { delay, http, HttpResponse } from 'msw'
import { API } from '../../test/utils'
import { server } from '../../test/setup'
import ReviewDialog from './ReviewDialog'

function open(over: Partial<Parameters<typeof ReviewDialog>[0]> = {}) {
  const props = { requestId: 'r1', name: 'Meera Nair', onSaved: vi.fn(), onClose: vi.fn(), ...over }
  render(<ReviewDialog {...props} />)
  return props
}
const answer = (status: number, message: string) => HttpResponse.json({ statusCode: status, message }, { status })

describe('Review dialog', () => {
  it('asks "How was your trip with {name}?" with five star choices, and says only the Saathi team reads the comment', () => {
    open()
    const group = screen.getByRole('group', { name: 'How was your trip with Meera Nair?' })
    expect(screen.getAllByRole('radio').map((r) => r.closest('label')!.textContent?.replace(/^[★☆]/, ''))).toEqual(['1 star – Poor', '2 stars – Fair', '3 stars – Good', '4 stars – Very good', '5 stars – Great'])
    expect(group).toBeInTheDocument()
    expect(screen.getByText(/only the saathi team reads this/i)).toBeInTheDocument()
    expect(screen.getByLabelText(/comment/i)).toHaveAttribute('maxlength', '300')
  })

  it('keeps Send disabled until a star is chosen, and the stars work with the keyboard', async () => {
    open()
    const user = userEvent.setup()
    const send = screen.getByRole('button', { name: 'Send rating' })
    expect(send).toBeDisabled()
    expect(screen.getByRole('radio', { name: '1 star – Poor' })).toHaveFocus() // the dialog puts focus on its first control
    await user.keyboard('{ArrowRight}{ArrowRight}')
    expect(screen.getByRole('radio', { name: '3 stars – Good' })).toBeChecked()
    expect(send).toBeEnabled()
  })

  it('sends the stars and the trimmed comment, then reports the stars saved', async () => {
    let body: unknown
    server.use(http.post(`${API}/requests/r1/review`, async ({ request }) => ((body = await request.json()), HttpResponse.json({ stars: 4 }, { status: 201 }))))
    const props = open()
    const user = userEvent.setup()
    await user.click(screen.getByRole('radio', { name: '4 stars – Very good' }))
    await user.type(screen.getByLabelText(/comment/i), '  Great company  ')
    await user.click(screen.getByRole('button', { name: 'Send rating' }))
    await vi.waitFor(() => expect(props.onSaved).toHaveBeenCalledWith(4))
    expect(body).toEqual({ stars: 4, comment: 'Great company' })
  })

  it('leaves the comment out when it is empty, and disables the buttons while sending', async () => {
    let body: unknown
    server.use(http.post(`${API}/requests/r1/review`, async ({ request }) => ((body = await request.json()), await delay(50), HttpResponse.json({ stars: 5 }, { status: 201 }))))
    const props = open()
    const user = userEvent.setup()
    await user.click(screen.getByRole('radio', { name: '5 stars – Great' }))
    await user.click(screen.getByRole('button', { name: 'Send rating' }))
    expect(screen.getByRole('button', { name: 'Send rating' })).toBeDisabled()
    await vi.waitFor(() => expect(props.onSaved).toHaveBeenCalledWith(5))
    expect(body).toEqual({ stars: 5 })
  })

  it('shows the server message (contact details, closed window) and lets the person fix it and try again', async () => {
    server.use(http.post(`${API}/requests/r1/review`, () => answer(400, 'Comments cannot include phone numbers, links or social media handles')))
    const props = open()
    const user = userEvent.setup()
    await user.click(screen.getByRole('radio', { name: '2 stars – Fair' }))
    await user.click(screen.getByRole('button', { name: 'Send rating' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Comments cannot include phone numbers, links or social media handles')
    expect(props.onSaved).not.toHaveBeenCalled()
    expect(screen.getByRole('button', { name: 'Send rating' })).toBeEnabled()
  })

  it('on 409 shows the message, then treats the review as saved when the dialog is closed', async () => {
    server.use(http.post(`${API}/requests/r1/review`, () => answer(409, 'You have already reviewed this trip')))
    const props = open()
    const user = userEvent.setup()
    await user.click(screen.getByRole('radio', { name: '3 stars – Good' }))
    await user.click(screen.getByRole('button', { name: 'Send rating' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('You have already reviewed this trip')
    expect(screen.queryByRole('button', { name: 'Send rating' })).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Close' }))
    expect(props.onSaved).toHaveBeenCalledWith()
  })

  it('Cancel closes without sending', async () => {
    const props = open()
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(props.onClose).toHaveBeenCalled()
    expect(props.onSaved).not.toHaveBeenCalled()
  })
})
