import '@testing-library/jest-dom/vitest'
import { cleanup, configure } from '@testing-library/react'
import { setupServer } from 'msw/node'
import { clearTokens } from '../api'
import { sockets } from './fakeSocket'

// CI runners are slower than a laptop: give findBy/waitFor 3 s instead of 1 s before failing.
configure({ asyncUtilTimeout: 3000 })

vi.mock('socket.io-client', async () => await import('./fakeSocket'))

export const server = setupServer()

beforeAll(() => server.listen({ onUnhandledFrame: 'error' }))
afterEach(() => {
  cleanup()
  server.resetHandlers()
  clearTokens()
  localStorage.clear() // guest trips and other stored values must not leak into the next test
  sockets.length = 0
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  Reflect.deleteProperty(navigator, 'locks')
  Reflect.deleteProperty(navigator, 'serviceWorker')
  Reflect.deleteProperty(navigator, 'geolocation')
  Reflect.deleteProperty(navigator, 'permissions')
  Reflect.deleteProperty(navigator, 'mediaDevices')
})
afterAll(() => server.close())
