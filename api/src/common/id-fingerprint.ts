import { createHmac } from 'node:crypto';

// Keyed hash of the ID details an admin compares: ID type, masked number (last 4) and date of birth.
// Returns null when any part is missing, such as for a deleted account.
export const idFingerprint = (
  secret: string,
  user: { idType: string | null; idNumberMasked: string | null; dob: Date | null },
) =>
  user.idType && user.idNumberMasked && user.dob
    ? createHmac('sha256', secret).update(`${user.idType}|${user.idNumberMasked}|${user.dob.toISOString().slice(0, 10)}`).digest('hex')
    : null;
