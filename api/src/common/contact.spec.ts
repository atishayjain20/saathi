import { containsContactDetails } from './contact';

describe('containsContactDetails', () => {
  it.each(['my number is 98765 43210', 'mine is 98765-43210', '98-76-54-32-10', '98-76-5432 10', '98-76-54 32-10', '9876 54-32-10', '9-8-76 543210', '9876543210', 'reach me @handle', 'a@b.com', 'see http://x', 'visit www.x.com', 'whatsapp me', 'WhatsApp', 'Insta: foo', 'instagram', 'telegram', 'snapchat', 'facebook'])(
    'flags %p',
    (text) => expect(containsContactDetails(text)).toBe(true),
  );

  it.each(['Lovely trip, great company!', 'We paid 1200 for 3 days', 'Met on 12-12', 'Ladakh 2019-2020 was magic', 'Spiti 2023 - 2024', 'from 12-01-2024 to 15/01/2024', 'Great planner, very kind', ''])('passes %p', (text) =>
    expect(containsContactDetails(text)).toBe(false),
  );
});
