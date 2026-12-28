// Demo travellers (prisma/seed-demo-profiles.ts) have +915 phones. The login form rejects those, so no real user has one.
export const isDemoPhone = (phone: string | null | undefined) => phone?.startsWith('+915') ?? false;

// A demo traveller answers every message with the next of these, so the chat feels alive but never pretends to be a person.
export const DEMO_REPLIES = [
  "Hi! I'm a demo profile, so I can't actually travel with you. This is how chat works once you match with a real traveller.",
  'Tip: plan the details here in chat, and share your phone number only when you feel ready.',
  'Stay safe: meet in a public place first, and report or block anyone who makes you uncomfortable.',
  'This is an automatic reply. Swipe right on real travellers going to the same place to start planning!',
];
