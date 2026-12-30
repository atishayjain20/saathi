import { addDays, todayIST } from '../dates';
import { PnrClient, PnrError, PnrTicket } from './pnr-client';

// No network. The first digit picks the answer: 9 unavailable, 8 not found, 5 busy, 7 waitlisted (no coach), 6 cancelled, anything else confirmed.
// The journey date is today in India plus the last two digits as days, so a test can aim at a trip's dates.
export class FakePnrClient extends PnrClient {
  async lookup(pnr: string): Promise<PnrTicket> {
    const first = pnr[0];
    if (first === '9') throw new PnrError('UNAVAILABLE');
    if (first === '8') throw new PnrError('NOT_FOUND');
    if (first === '5') throw new PnrError('BUSY');
    const ticket = { trainNumber: '12951', trainName: 'Mumbai Central - New Delhi Rajdhani Express', journeyDate: addDays(todayIST(), Number(pnr.slice(-2))) };
    if (first === '7') return { ...ticket, coach: null, status: 'WAITLISTED' };
    if (first === '6') return { ...ticket, coach: null, status: 'CANCELLED' };
    return { ...ticket, coach: 'B4', status: 'CONFIRMED' };
  }
}
