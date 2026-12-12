import { isAdult, isValidIndianMobile, sanitizeLast4 } from './validation'

describe('isValidIndianMobile', () => {
  it.each(['9876543210', '6000000000', '7123456789', '8123456789'])('accepts %s', (n) => {
    expect(isValidIndianMobile(n)).toBe(true)
  })
  it.each(['5876543210', '0876543210', '987654321', '98765432100', '98765abcde', ''])(
    'rejects %s',
    (n) => {
      expect(isValidIndianMobile(n)).toBe(false)
    },
  )
})

describe('isAdult', () => {
  const today = new Date(2026, 11, 12) // 12 Dec 2026
  it('accepts someone who turns 18 today', () => {
    expect(isAdult('2008-12-12', today)).toBe(true)
  })
  it('rejects someone who turns 18 tomorrow', () => {
    expect(isAdult('2008-12-13', today)).toBe(false)
  })
  it('rejects a future date and an empty or malformed value', () => {
    expect(isAdult('2030-01-01', today)).toBe(false)
    expect(isAdult('', today)).toBe(false)
    expect(isAdult('12/12/1990', today)).toBe(false)
  })
})

describe('sanitizeLast4', () => {
  it('keeps at most 4 letters or digits, upper-cased', () => {
    expect(sanitizeLast4('12345678')).toBe('1234')
    expect(sanitizeLast4('ab-12 xyz')).toBe('AB12')
  })
})
