import { isAdult, isValidIndianMobile, sanitizeLast4, validateSearch, validateTrip } from './validation'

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

describe('validateTrip', () => {
  const today = '2027-01-10'
  const valid = { sourceCityId: 1, destCityId: 2, dateFrom: '2027-01-20', dateTo: '2027-01-25' }

  it('accepts a good trip, including starting today and a 30-day span', () => {
    expect(validateTrip(valid, today)).toEqual({})
    expect(validateTrip({ ...valid, dateFrom: today, dateTo: '2027-02-09' }, today)).toEqual({})
  })
  it('needs both cities, and they must differ', () => {
    expect(validateTrip({ ...valid, sourceCityId: null }, today).source).toBeDefined()
    expect(validateTrip({ ...valid, destCityId: null }, today).dest).toBeDefined()
    expect(validateTrip({ ...valid, destCityId: 1 }, today).dest).toMatch(/different/)
  })
  it('rejects a start date in the past', () => {
    expect(validateTrip({ ...valid, dateFrom: '2027-01-09' }, today).dateFrom).toMatch(/past/)
  })
  it('rejects an end before the start, and a span over 30 days', () => {
    expect(validateTrip({ ...valid, dateTo: '2027-01-19' }, today).dateTo).toMatch(/before/)
    expect(validateTrip({ ...valid, dateTo: '2027-02-20' }, today).dateTo).toMatch(/30 days/)
  })
  it('rejects dates more than a year ahead', () => {
    expect(validateTrip({ ...valid, dateFrom: '2028-01-11', dateTo: '2028-01-12' }, today).dateFrom).toMatch(/a year/)
    expect(validateTrip({ ...valid, dateFrom: '2028-01-10', dateTo: '2028-01-11' }, today).dateTo).toMatch(/a year/)
    expect(validateTrip({ ...valid, dateFrom: '2028-01-10', dateTo: '2028-01-10' }, today)).toEqual({})
  })
  it('needs both dates', () => {
    expect(validateTrip({ ...valid, dateFrom: '' }, today).dateFrom).toBeDefined()
    expect(validateTrip({ ...valid, dateTo: '' }, today).dateTo).toBeDefined()
  })
})

describe('validateSearch', () => {
  const valid = { sourceCityId: 1, destCityId: 2, dateFrom: '2027-01-20', dateTo: '2027-01-25' }
  it('has the same city and date-order rules, but allows long spans', () => {
    expect(validateSearch(valid)).toEqual({})
    expect(validateSearch({ ...valid, dateTo: '2027-06-25' })).toEqual({})
    expect(validateSearch({ ...valid, destCityId: 1 }).dest).toMatch(/different/)
    expect(validateSearch({ ...valid, dateTo: '2027-01-19' }).dateTo).toMatch(/before/)
  })
})
