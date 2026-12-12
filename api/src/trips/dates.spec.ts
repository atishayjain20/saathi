import { addDays, daysBetween, startOfTodayIST, todayIST } from './dates';

describe('todayIST', () => {
  it('is still yesterday at 18:29:59 UTC and flips to the next day at 18:30:00 UTC (00:00 IST)', () => {
    expect(todayIST(new Date('2026-12-12T18:29:59Z'))).toBe('2026-12-12');
    expect(todayIST(new Date('2026-12-12T18:30:00Z'))).toBe('2026-12-13');
  });

  it('uses the Indian date in the middle of the day and just after UTC midnight', () => {
    expect(todayIST(new Date('2026-12-12T00:00:00Z'))).toBe('2026-12-12');
    expect(todayIST(new Date('2026-12-12T12:00:00Z'))).toBe('2026-12-12');
  });

  it('rolls over the new year', () => {
    expect(todayIST(new Date('2026-12-31T18:30:00Z'))).toBe('2027-01-01');
  });
});

describe('date arithmetic on YYYY-MM-DD strings', () => {
  it('adds days across month and year ends', () => {
    expect(addDays('2026-12-30', 3)).toBe('2027-01-02');
    expect(addDays('2028-02-28', 1)).toBe('2028-02-29');
    expect(addDays('2026-12-12', 0)).toBe('2026-12-12');
  });

  it('counts days between two dates', () => {
    expect(daysBetween('2026-12-12', '2026-12-12')).toBe(0);
    expect(daysBetween('2026-12-12', '2027-01-11')).toBe(30);
    expect(daysBetween('2027-01-11', '2026-12-12')).toBe(-30);
  });
});

describe('startOfTodayIST', () => {
  it('is midnight in India as an instant', () => {
    expect(startOfTodayIST(new Date('2026-12-12T18:29:59Z')).toISOString()).toBe('2026-12-11T18:30:00.000Z');
    expect(startOfTodayIST(new Date('2026-12-12T18:30:00Z')).toISOString()).toBe('2026-12-12T18:30:00.000Z');
  });
});
