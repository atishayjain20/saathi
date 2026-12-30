import { Logger } from '@nestjs/common';
import { PnrClient, PnrError, PnrStatus, PnrTicket } from './pnr-client';

// RailRadar PNR status: https://railradar.in/docs/pnr-status
// The PNR is in the path of this call and in the answer, so this class never logs the URL or the body, and never passes on an error that may name them.
const ENDPOINT = 'https://api.railradar.in/v1/pnr/';
const DEFAULT_TIMEOUT_MS = 10_000;
const LOW_QUOTA = 50;

export interface RailRadarOptions {
  apiKey: string;
  timeoutMs?: number;
  fetch?: typeof fetch;
}

interface Passenger {
  coach?: unknown;
  isConfirmed?: unknown;
  isRAC?: unknown;
  isWaitlisted?: unknown;
  isCancelled?: unknown;
}

const text = (value: unknown, pattern: RegExp) => (typeof value === 'string' && pattern.test(value.trim()) ? value.trim() : null);

const isRealDate = (date: string) => !Number.isNaN(Date.parse(date)) && new Date(date).toISOString().slice(0, 10) === date;

export class RailRadarPnrClient extends PnrClient {
  private readonly logger = new Logger('PNR');

  constructor(private readonly options: RailRadarOptions) {
    super();
  }

  async lookup(pnr: string): Promise<PnrTicket> {
    const { apiKey, timeoutMs = DEFAULT_TIMEOUT_MS, fetch: doFetch = fetch } = this.options;
    if (!/^\d{10}$/.test(pnr)) throw new PnrError('NOT_FOUND');

    let response: Response;
    try {
      response = await doFetch(`${ENDPOINT}${pnr}`, { method: 'GET', headers: { Authorization: `Bearer ${apiKey}`, accept: 'application/json' }, signal: AbortSignal.timeout(timeoutMs) });
    } catch (error) {
      const timedOut = (error as Error)?.name === 'TimeoutError' || (error as Error)?.name === 'AbortError';
      this.logger.error(timedOut ? `RailRadar did not answer within ${timeoutMs} ms` : 'RailRadar request failed (network error)');
      throw new PnrError('UNAVAILABLE');
    }

    // Counts of requests left in the month; a warning while there is still time to upgrade the plan.
    const left = response.headers.get('X-RateLimit-Remaining-Month');
    if (left !== null && Number(left) < LOW_QUOTA) this.logger.warn(`RailRadar quota left < 50 for this month (${Number(left)})`);

    if ([400, 404, 422].includes(response.status)) throw new PnrError('NOT_FOUND');
    if (response.status === 429) {
      this.logger.warn('RailRadar answered 429 (per-minute limit or monthly quota)');
      throw new PnrError('BUSY');
    }
    if (!response.ok) {
      // 401 and 403 mean our key is wrong or switched off: the operator must see it.
      this.logger.error(`RailRadar answered HTTP ${response.status}`);
      throw new PnrError('UNAVAILABLE');
    }

    const body: unknown = await response.json().catch(() => null);
    const ticket = this.toTicket(body);
    if (!ticket) {
      this.logger.error('RailRadar answered 200 with a body we do not understand');
      throw new PnrError('UNAVAILABLE');
    }
    return ticket;
  }

  private toTicket(body: unknown): PnrTicket | null {
    const root = body as { success?: unknown; data?: { train?: { number?: unknown; name?: unknown }; journey?: { date?: unknown }; passengers?: unknown } } | null;
    if (root?.success !== true || !root.data) return null;
    const trainNumber = text(root.data.train?.number, /^[A-Za-z0-9]{3,8}$/);
    const trainName = text(root.data.train?.name, /^.{1,100}$/s);
    const journeyDate = text(root.data.journey?.date, /^\d{4}-\d{2}-\d{2}$/);
    if (!trainNumber || !trainName || !journeyDate || !isRealDate(journeyDate)) return null;
    const passengers = root.data.passengers;
    if (!Array.isArray(passengers) || passengers.length === 0) return null;

    // The first passenger who still travels speaks for the booking.
    const first = (passengers as Passenger[]).find((passenger) => passenger?.isCancelled !== true);
    if (!first) return { trainNumber, trainName, journeyDate, coach: null, status: 'CANCELLED' };
    const status: PnrStatus | null = first.isConfirmed === true ? 'CONFIRMED' : first.isRAC === true ? 'RAC' : first.isWaitlisted === true ? 'WAITLISTED' : null;
    if (!status) return null;
    return { trainNumber, trainName, journeyDate, coach: status === 'CONFIRMED' ? text(first.coach, /^[A-Za-z0-9]{1,6}$/) : null, status };
  }
}
