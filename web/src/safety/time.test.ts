import { agoText } from './time'

describe('agoText', () => {
  const now = Date.UTC(2027, 0, 6, 10, 0, 0)
  it.each([
    [0, 'just now'],
    [59_000, 'just now'],
    [60_000, '1 min ago'],
    [25 * 60_000, '25 min ago'],
    [60 * 60_000, '1 h ago'],
    [3 * 3_600_000 + 20 * 60_000, '3 h ago'],
    [26 * 3_600_000, '1 day ago'],
    [3 * 86_400_000, '3 days ago'],
  ])('%i ms ago reads "%s"', (elapsed, text) => {
    expect(agoText(now - elapsed, now)).toBe(text)
  })

  it('treats a time slightly in the future (clock drift) as just now', () => {
    expect(agoText(now + 5000, now)).toBe('just now')
  })
})
