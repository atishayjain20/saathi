import { render, screen } from '@testing-library/react'

const calls = vi.hoisted(() => ({ map: vi.fn(), tileLayer: vi.fn(), circleMarker: vi.fn(), circle: vi.fn(), remove: vi.fn(), setView: vi.fn(), setLatLng: vi.fn(), setRadius: vi.fn(), setPrefix: vi.fn() }))
vi.mock('leaflet', () => {
  return {
    map: (...args: unknown[]) => (calls.map(...args), { remove: calls.remove, setView: calls.setView, getZoom: () => 15, attributionControl: { setPrefix: calls.setPrefix } }),
    tileLayer: (...args: unknown[]) => (calls.tileLayer(...args), { addTo: vi.fn() }),
    circleMarker: (...args: unknown[]) => (calls.circleMarker(...args), { addTo: () => ({ setLatLng: calls.setLatLng }) }),
    circle: (...args: unknown[]) => (calls.circle(...args), { addTo: () => ({ setLatLng: calls.setLatLng, setRadius: calls.setRadius }) }),
  }
})

import LiveMap from './LiveMap'

describe('LiveMap', () => {
  beforeEach(() => Object.values(calls).forEach((fn) => fn.mockReset()))

  it('loads OpenStreetMap tiles with visible attribution, a dot and an accuracy circle', async () => {
    render(<LiveMap lat={12.9716} lng={77.5946} accuracyM={25} label="Asha's location" />)
    expect(screen.getByRole('region', { name: "Asha's location" })).toBeInTheDocument()
    await vi.waitFor(() => expect(calls.tileLayer).toHaveBeenCalled())
    const [url, options] = calls.tileLayer.mock.calls[0]
    expect(url).toBe('https://tile.openstreetmap.org/{z}/{x}/{y}.png')
    expect(options.maxZoom).toBe(18)
    expect(options.attribution).toContain('OpenStreetMap')
    expect(options.attribution).toContain('contributors')
    expect(options.attribution).toContain('rel="noopener noreferrer"')
    expect(calls.circleMarker.mock.calls[0][0]).toEqual([12.9716, 77.5946])
    expect(calls.circle.mock.calls[0][1]).toMatchObject({ radius: 25 })
  })

  it('moves the dot instead of building a new map when the position changes', async () => {
    const { rerender } = render(<LiveMap lat={12.9716} lng={77.5946} accuracyM={25} label="x" />)
    await vi.waitFor(() => expect(calls.map).toHaveBeenCalledTimes(1))
    rerender(<LiveMap lat={12.98} lng={77.6} accuracyM={10} label="x" />)
    await vi.waitFor(() => expect(calls.setView).toHaveBeenCalledWith([12.98, 77.6], 15))
    expect(calls.map).toHaveBeenCalledTimes(1)
    expect(calls.setRadius).toHaveBeenCalledWith(10)
  })

  it('removes the map when it leaves the screen', async () => {
    const { unmount } = render(<LiveMap lat={1} lng={2} accuracyM={5} label="x" />)
    await vi.waitFor(() => expect(calls.map).toHaveBeenCalled())
    unmount()
    expect(calls.remove).toHaveBeenCalled()
  })

  it('does not build a map when it left the screen before the map code arrived', async () => {
    const { unmount } = render(<LiveMap lat={1} lng={2} accuracyM={5} label="x" />)
    unmount()
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(calls.map).not.toHaveBeenCalled()
  })
})
