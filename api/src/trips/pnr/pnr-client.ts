export type PnrStatus = 'CONFIRMED' | 'RAC' | 'WAITLISTED' | 'CANCELLED';

// What we keep of a ticket. The PNR is not part of it: it is sent once and dropped.
export interface PnrTicket {
  trainNumber: string;
  trainName: string;
  // YYYY-MM-DD
  journeyDate: string;
  // Only for a confirmed ticket.
  coach: string | null;
  status: PnrStatus;
}

export type PnrErrorKind = 'NOT_FOUND' | 'BUSY' | 'UNAVAILABLE';

// The message is fixed text: it never holds the PNR, the key or anything the provider sent.
export class PnrError extends Error {
  constructor(readonly kind: PnrErrorKind) {
    super(`PNR lookup failed: ${kind}`);
  }
}

export abstract class PnrClient {
  // Throws PnrError. The PNR must never reach a log line, an error message or storage.
  abstract lookup(pnr: string): Promise<PnrTicket>;
}
