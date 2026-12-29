import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { AuthProvider } from '../auth'
import { position, stubGeolocation } from '../test/geolocation'
import { saveContacts } from './contacts'
import { markDisclosureSeen } from './location'
import { SosSheet } from './SosButton'
import { saveLastFix } from './sos'

const opened = vi.hoisted(() => vi.fn())
vi.mock('./sos', async (original) => ({ ...(await original<typeof import('./sos')>()), openUri: opened }))

const NOW = new Date(2027, 0, 6, 10, 45).getTime()
const contacts = [{ name: 'Ravi', phone: '+919812345678' }, { name: 'Meera', phone: '+919876543210' }]
const onClose = vi.fn()

function openSheet() {
  render(
    <MemoryRouter>
      <AuthProvider>
        <SosSheet onClose={onClose} />
      </AuthProvider>
    </MemoryRouter>,
  )
}
const settle = () => act(async () => void (await vi.advanceTimersByTimeAsync(0)))
const wait = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)))
const body = (uri: string) => decodeURIComponent(uri.split('body=')[1])

describe('SOS sheet', () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: NOW, toFake: ['setTimeout', 'clearTimeout', 'Date'] })
    opened.mockReset()
    onClose.mockReset()
    saveContacts({ senderName: 'Asha', contacts })
    markDisclosureSeen()
  })

  describe('with no emergency contacts', () => {
    it('offers Call 112 and a way to add contacts, and sends nothing', async () => {
      localStorage.clear()
      stubGeolocation({ permission: 'granted' })
      openSheet()
      await settle()
      const dialog = screen.getByRole('dialog', { name: 'SOS' })
      expect(within(dialog).getByRole('link', { name: 'Call 112' })).toHaveAttribute('href', 'tel:112')
      expect(within(dialog).getByRole('link', { name: 'Add emergency contacts' })).toHaveAttribute('href', '/settings')
      await wait(10_000)
      expect(opened).not.toHaveBeenCalled()
    })
  })

  describe('with contacts', () => {
    it('shows at once that it is finding the location, with Send without location, Call 112 and Cancel', async () => {
      stubGeolocation({ permission: 'granted', fix: null })
      openSheet()
      await settle()
      const dialog = screen.getByRole('dialog', { name: 'SOS' })
      expect(dialog).toHaveTextContent('Getting your location…')
      expect(within(dialog).getByRole('button', { name: 'Send without location' })).toBeInTheDocument()
      expect(within(dialog).getByRole('link', { name: 'Call 112' })).toHaveAttribute('href', 'tel:112')
      expect(within(dialog).getByRole('button', { name: 'Cancel' })).toBeInTheDocument()
    })

    it('waits 3 seconds before opening the messages app, so a stray tap can be cancelled, then sends the fix to every contact', async () => {
      const geo = stubGeolocation({ permission: 'granted', fix: position(12.9716, 77.5946, 20, NOW - 30_000) })
      openSheet()
      await settle()
      expect((geo.geolocation.getCurrentPosition.mock.calls[0] as unknown[])[2]).toEqual({ enableHighAccuracy: true, timeout: 8000, maximumAge: 300000 })
      await wait(2500)
      expect(opened).not.toHaveBeenCalled()
      await wait(600)
      expect(opened).toHaveBeenCalledTimes(1)
      const uri = opened.mock.calls[0][0] as string
      expect(uri).toMatch(/^sms:\+919812345678,\+919876543210\?body=/)
      expect(body(uri)).toMatch(/^SOS from Asha \(Saathi app\)\. I need help\. My location: https:\/\/www\.google\.com\/maps\/search\/\?api=1&query=12\.97160,77\.59460 \(accurate to 20 m, at \d\d:\d\d\)\. Please call me\.$/)
      expect(screen.getByRole('dialog', { name: 'SOS' })).toHaveTextContent('Your messages app should open now')
    })

    it('cancel closes the sheet and nothing is ever sent', async () => {
      stubGeolocation({ permission: 'granted' })
      openSheet()
      await settle()
      fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
      expect(onClose).toHaveBeenCalled()
    })

    it('Send without location sends at once, with a message that says the location is not available', async () => {
      stubGeolocation({ permission: 'granted', fix: null })
      openSheet()
      await settle()
      fireEvent.click(screen.getByRole('button', { name: 'Send without location' }))
      expect(opened).toHaveBeenCalledTimes(1)
      expect(body(opened.mock.calls[0][0])).toBe('SOS from Asha (Saathi app). I need help. My location is not available. Please call me.')
    })

    it('after the GPS limit with no fix it sends the last known location, labelled with its age', async () => {
      stubGeolocation({ permission: 'granted', fix: null, errorCode: 3 })
      saveLastFix({ lat: 12.9716, lng: 77.5946, accuracyM: 30, at: NOW - 25 * 60_000 })
      openSheet()
      await settle()
      await wait(3100)
      expect(body(opened.mock.calls[0][0])).toContain('My last known location (25 min ago): https://www.google.com/maps/search/?api=1&query=12.97160,77.59460')
    })

    it('with no fix and no last known location it sends without a location, when the GPS gives up', async () => {
      stubGeolocation({ permission: 'granted', fix: null })
      // The phone never answers at all.
      ;(navigator.geolocation.getCurrentPosition as ReturnType<typeof vi.fn>).mockImplementation(() => {})
      openSheet()
      await settle()
      await wait(8500)
      expect(opened).not.toHaveBeenCalled() // still waiting for the GPS
      await wait(1000)
      expect(body(opened.mock.calls[0][0])).toContain('My location is not available')
    })

    it('remembers a fresh fix as the last known location', async () => {
      stubGeolocation({ permission: 'granted', fix: position(12.9, 77.5, 10, NOW - 1000) })
      openSheet()
      await settle()
      expect(JSON.parse(localStorage.getItem('saathi.lastFix')!)).toMatchObject({ v: 1, lat: 12.9, lng: 77.5 })
    })

    it('uses the iPhone link format on an iPhone', async () => {
      vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) Safari')
      stubGeolocation({ permission: 'granted' })
      openSheet()
      await settle()
      await wait(3100)
      expect(opened.mock.calls[0][0]).toMatch(/^sms:\/open\?addresses=\+919812345678,\+919876543210&body=/)
    })

    it('offers to send again, to send on WhatsApp, and to call 112 after the messages app opened', async () => {
      stubGeolocation({ permission: 'granted' })
      openSheet()
      await settle()
      await wait(3100)
      opened.mockReset()
      fireEvent.click(screen.getByRole('button', { name: 'Open messages again' }))
      expect(opened.mock.calls[0][0]).toMatch(/^sms:/)
      fireEvent.click(screen.getByRole('button', { name: 'Send on WhatsApp' }))
      expect(opened.mock.calls[1][0]).toMatch(/^https:\/\/wa\.me\/\?text=/) // two contacts: WhatsApp's own picker
    })
  })

  describe('location permission', () => {
    it('shows the disclosure before the system prompt the first time, and Not now sends without location', async () => {
      localStorage.removeItem('saathi.locationDisclosure')
      const geo = stubGeolocation({ permission: 'prompt' })
      openSheet()
      await settle()
      const dialog = screen.getByRole('dialog', { name: 'Saathi uses your location' })
      expect(geo.geolocation.getCurrentPosition).not.toHaveBeenCalled()
      fireEvent.click(within(dialog).getByRole('button', { name: 'Not now' }))
      expect(geo.geolocation.getCurrentPosition).not.toHaveBeenCalled()
      expect(body(opened.mock.calls[0][0])).toContain('My location is not available')
    })

    it('Continue then asks for the location', async () => {
      localStorage.removeItem('saathi.locationDisclosure')
      const geo = stubGeolocation({ permission: 'prompt' })
      openSheet()
      await settle()
      fireEvent.click(screen.getByRole('button', { name: 'Continue' }))
      expect(geo.geolocation.getCurrentPosition).toHaveBeenCalledTimes(1)
      await wait(100)
      expect(screen.getByRole('dialog', { name: 'SOS' })).toBeInTheDocument()
    })

    it('when location is blocked it does not ask, says how to turn it on and sends without it', async () => {
      const geo = stubGeolocation({ permission: 'denied' })
      openSheet()
      await settle()
      expect(screen.getByRole('dialog', { name: 'SOS' })).toHaveTextContent(/Location is blocked for Saathi/)
      await wait(3100)
      expect(geo.geolocation.getCurrentPosition).not.toHaveBeenCalled()
      expect(body(opened.mock.calls[0][0])).toContain('My location is not available')
    })
  })
})
