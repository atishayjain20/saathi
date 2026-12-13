import { addDays, daysBetween, formatDate, formatDateRangeShort, ageFrom, todayIST } from './dates'

describe('dates', () => {
  it('formats a date-only value as "20 Jan 2027", ignoring any time part', () => {
    expect(formatDate('2027-01-20')).toBe('20 Jan 2027')
    expect(formatDate('2027-09-05T00:00:00.000Z')).toBe('5 Sep 2027')
  })

  it('shortens a date range, showing both ends when the month or year differs', () => {
    expect(formatDateRangeShort('2027-01-20', '2027-01-24')).toBe('20–24 Jan 2027')
    expect(formatDateRangeShort('2027-01-20', '2027-01-20')).toBe('20 Jan 2027')
    expect(formatDateRangeShort('2027-01-28', '2027-02-02')).toBe('28 Jan 2027 – 2 Feb 2027')
    expect(formatDateRangeShort('2026-12-28', '2027-01-02')).toBe('28 Dec 2026 – 2 Jan 2027')
  })

  it('counts whole years of age: one less the day before the birthday, the full number on it', () => {
    expect(ageFrom('2000-06-15', '2027-06-14')).toBe(26)
    expect(ageFrom('2000-06-15', '2027-06-15')).toBe(27)
    expect(ageFrom('2000-06-15', '2027-12-31')).toBe(27)
  })

  it('uses the India calendar day for "today", whatever the browser time zone', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2027-01-01T19:00:00Z')) // 00:30 on 2 Jan in India, still 1 Jan in UTC
    expect(todayIST()).toBe('2027-01-02')
    vi.setSystemTime(new Date('2027-01-01T18:00:00Z')) // 23:30 on 1 Jan in India
    expect(todayIST()).toBe('2027-01-01')
  })

  it('adds days to a date-only value', () => {
    expect(addDays('2027-01-20', 365)).toBe('2028-01-20')
    expect(addDays('2027-12-31', 1)).toBe('2028-01-01')
  })

  it('counts days between two date-only values', () => {
    expect(daysBetween('2027-01-20', '2027-01-20')).toBe(0)
    expect(daysBetween('2027-01-20', '2027-02-19')).toBe(30)
    expect(daysBetween('2027-03-27', '2027-03-29')).toBe(2)
  })
})
