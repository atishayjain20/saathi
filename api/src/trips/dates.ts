// Trip dates are calendar dates written as YYYY-MM-DD. "Today" is the Indian date, whatever the server timezone.
const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

export const todayIST = (now = new Date()) => new Date(now.getTime() + IST_OFFSET_MS).toISOString().slice(0, 10);

// "12 Jan": a trip date as the push text shows it.
export const shortDate = (date: Date) => date.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });

export const toDate = (date: string) => new Date(`${date}T00:00:00Z`);

export function addDays(date: string, days: number) {
  const result = toDate(date);
  result.setUTCDate(result.getUTCDate() + days);
  return result.toISOString().slice(0, 10);
}

export const daysBetween = (from: string, to: string) => Math.round((toDate(to).getTime() - toDate(from).getTime()) / DAY_MS);

// Midnight in India, as an instant.
export const startOfTodayIST = (now = new Date()) => new Date(`${todayIST(now)}T00:00:00+05:30`);

// True when any day from `from` to `to` is a Saturday or a Sunday. A range of 6 days or more always has one.
export function hasWeekend(from: string, to: string) {
  const last = Math.min(daysBetween(from, to), 6);
  for (let i = 0; i <= last; i++) {
    const day = toDate(addDays(from, i)).getUTCDay();
    if (day === 0 || day === 6) return true;
  }
  return false;
}
