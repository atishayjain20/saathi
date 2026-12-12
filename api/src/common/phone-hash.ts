import { createHmac } from 'node:crypto';

// Keyed hash of a phone number. The key is PHONE_HASH_SECRET, so a leaked table of hashes cannot be reversed
// by trying the roughly 4 billion Indian mobile numbers.
export const hashPhone = (secret: string, phone: string) => createHmac('sha256', secret).update(phone).digest('hex');
