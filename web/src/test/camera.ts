import { vi } from 'vitest'

/**
 * Replaces navigator.mediaDevices (setup.ts removes it after each test). `error` makes getUserMedia fail with that DOMException name.
 * jsdom reports a 0x0 video, so the video size is faked too.
 */
export function stubCamera(options: { error?: string } = {}) {
  const track = Object.assign(new EventTarget(), { stop: vi.fn() }) // an EventTarget, so tests can fire `ended`
  const stream = { getTracks: () => [track] } as unknown as MediaStream
  const getUserMedia = vi.fn(async () => {
    if (options.error) throw new DOMException('camera problem', options.error)
    return stream
  })
  Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia } })
  vi.spyOn(HTMLVideoElement.prototype, 'videoWidth', 'get').mockReturnValue(1280)
  vi.spyOn(HTMLVideoElement.prototype, 'videoHeight', 'get').mockReturnValue(720)
  return { getUserMedia, track, stream }
}
