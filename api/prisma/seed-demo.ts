import { PrismaClient } from '@prisma/client';
import type { User } from '@prisma/client';
import { PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

// Local testing only: fake travellers and trips so search has something to show.
// Run `npm run seed` first (it creates the cities). Safe to run again.
if (process.env.NODE_ENV === 'production') {
  console.error('Refusing to create demo data when NODE_ENV=production');
  process.exit(1);
}

const prisma = new PrismaClient();

// Optional local portraits: prisma/demo-photos/<phone>.jpg (git-ignored).
// Users without a file keep a placeholder key, which shows the coloured-letter fallback.
// npm runs scripts from the api folder, so this path is relative to it.
const PHOTO_DIR = join(process.cwd(), 'prisma', 'demo-photos');
const s3 = new S3Client({
  endpoint: process.env.S3_ENDPOINT,
  region: process.env.S3_REGION,
  credentials: { accessKeyId: process.env.S3_ACCESS_KEY_ID ?? '', secretAccessKey: process.env.S3_SECRET_ACCESS_KEY ?? '' },
  forcePathStyle: true,
});

async function uploadPhoto(userId: string, phone: string) {
  const file = join(PHOTO_DIR, `${phone}.jpg`);
  if (!existsSync(file)) return { photoKey: `demo/${phone}.jpg`, photoEtag: null };
  const photoKey = `photos/${userId}/demo.jpg`;
  const put = await s3.send(
    new PutObjectCommand({ Bucket: process.env.S3_BUCKET, Key: photoKey, Body: readFileSync(file), ContentType: 'image/jpeg' }),
  );
  return { photoKey, photoEtag: put.ETag ?? null };
}

const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;
const today = new Date(Date.now() + IST_OFFSET_MS);
const dateIn = (days: number) => {
  const d = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate() + days));
  return d;
};

type Gender = 'MALE' | 'FEMALE' | 'OTHER';
type LookingFor = 'ANY' | 'WOMEN' | 'MEN';
type Mode = 'BUS' | 'TRAIN' | 'CAR' | 'BIKE' | 'FLIGHT' | 'OTHER';

// Phones +91 91000 00001 ... are fake and never receive an SMS (OTPs are logged in dev).
const USERS: { name: string; gender: Gender; home: string; languages: string[]; verified: boolean; dob: string }[] = [
  { name: 'Aarav Sharma', gender: 'MALE', home: 'Delhi', languages: ['Hindi', 'English'], verified: true, dob: '1994-03-14' },
  { name: 'Ananya Iyer', gender: 'FEMALE', home: 'Bengaluru', languages: ['English', 'Tamil'], verified: true, dob: '1996-07-22' },
  { name: 'Rohan Mehta', gender: 'MALE', home: 'Mumbai', languages: ['Hindi', 'Gujarati'], verified: false, dob: '1992-11-02' },
  { name: 'Priya Nair', gender: 'FEMALE', home: 'Jaipur', languages: ['English', 'Malayalam'], verified: true, dob: '1995-01-30' },
  { name: 'Kabir Singh', gender: 'MALE', home: 'Jaipur', languages: ['Hindi', 'Punjabi'], verified: false, dob: '1990-09-09' },
  { name: 'Meera Kapoor', gender: 'FEMALE', home: 'Jaipur', languages: ['Hindi', 'English'], verified: false, dob: '1998-05-18' },
  { name: 'Sam D\'Souza', gender: 'OTHER', home: 'Goa (Panaji)', languages: ['English', 'Konkani'], verified: true, dob: '1993-12-25' },
  { name: 'Ishaan Verma', gender: 'MALE', home: 'Delhi', languages: ['Hindi'], verified: true, dob: '1991-08-08' },
  { name: 'Tara Bose', gender: 'FEMALE', home: 'Kolkata', languages: ['Bengali', 'English'], verified: true, dob: '1997-02-11' },
  { name: 'Vikram Rao', gender: 'MALE', home: 'Hyderabad', languages: ['Telugu', 'English'], verified: false, dob: '1989-06-27' },
  { name: 'Neha Gupta', gender: 'FEMALE', home: 'Jaipur', languages: ['Hindi', 'English'], verified: true, dob: '1995-04-10' },
  { name: 'Sana Khan', gender: 'FEMALE', home: 'Jaipur', languages: ['Urdu', 'English'], verified: true, dob: '1997-09-03' },
  { name: 'Divya Reddy', gender: 'FEMALE', home: 'Jaipur', languages: ['Telugu', 'English'], verified: true, dob: '1994-12-19' },
  { name: 'Pooja Joshi', gender: 'FEMALE', home: 'Jaipur', languages: ['Hindi', 'Marathi'], verified: true, dob: '1996-02-27' },
];

// owner index, from, to, start offset (days from today), length (days), mode, lookingFor, note
const TRIPS: [number, string, string, number, number, Mode, LookingFor, string | null][] = [
  [3, 'Jaipur', 'Manali', 8, 6, 'BUS', 'WOMEN', 'Taking the overnight Volvo, happy to split a cab in Manali.'],
  [4, 'Jaipur', 'Manali', 9, 7, 'CAR', 'ANY', null],
  [5, 'Jaipur', 'Manali', 10, 5, 'TRAIN', 'WOMEN', 'First solo trip, looking for a calm travel partner.'],
  [0, 'Delhi', 'Rishikesh', 5, 4, 'BUS', 'ANY', 'River rafting and cafes.'],
  [7, 'Delhi', 'Rishikesh', 6, 3, 'BIKE', 'MEN', null],
  [1, 'Bengaluru', 'Gokarna', 12, 5, 'TRAIN', 'WOMEN', 'Beach and trek plan.'],
  [2, 'Mumbai', 'Goa (Panaji)', 7, 4, 'FLIGHT', 'ANY', null],
  [6, 'Mumbai', 'Goa (Panaji)', 8, 5, 'CAR', 'ANY', 'Road trip, music on.'],
  [8, 'Kolkata', 'Darjeeling', 14, 6, 'TRAIN', 'ANY', null],
  [9, 'Hyderabad', 'Leh', 30, 12, 'FLIGHT', 'ANY', 'Ladakh in summer, acclimatisation days included.'],
  [0, 'Jaipur', 'Udaipur', 4, 3, 'BUS', 'ANY', null],
  // Same destination and dates as Priya (index 3), so logging in as Priya (+919100000004) shows a full deck.
  [10, 'Jaipur', 'Manali', 8, 6, 'BUS', 'WOMEN', 'Already liked you in this demo, so a right swipe matches.'],
  [11, 'Jaipur', 'Manali', 8, 6, 'BUS', 'WOMEN', 'Already liked you in this demo, so a right swipe matches.'],
  [12, 'Jaipur', 'Manali', 8, 6, 'BUS', 'WOMEN', null],
  [13, 'Jaipur', 'Manali', 8, 6, 'BUS', 'WOMEN', null],
];

// [swiper user index, target user index]: likes on their Jaipur -> Manali trips, so a like back makes a match.
const LIKES: [number, number][] = [
  [10, 3],
  [11, 3],
];

// Optional profile details for local testing, by user index: every state shows up (none set, some set, prompts on about half).
const TRAVEL_STYLES = ['BUDGET', 'MID_RANGE', 'LUXURY'] as const;
const SLEEP_HABITS = ['EARLY_RISER', 'NIGHT_OWL', null] as const;
const HABITS = ['NO', 'SOMETIMES', 'YES', null] as const;
const INTEREST_SETS = [
  ['TREKKING', 'FOOD', 'PHOTOGRAPHY'],
  ['FOOD', 'BEACHES', 'NIGHTLIFE'],
  ['CULTURE_HISTORY', 'SPIRITUAL'],
  ['ROAD_TRIPS', 'CAMPING', 'WILDLIFE', 'ADVENTURE_SPORTS', 'TREKKING'],
  ['FESTIVALS'],
];
const PROMPT_SETS = [
  [{ promptId: 'DREAM_TRIP', answer: 'Spiti Valley in winter' }],
  [
    { promptId: 'NEVER_WITHOUT', answer: 'A good book and a power bank' },
    { promptId: 'DISH_WORTH_IT', answer: 'Thukpa in Manali' },
  ],
];
const profileDetails = (i: number) => ({
  travelStyle: TRAVEL_STYLES[i % TRAVEL_STYLES.length],
  sleepHabit: SLEEP_HABITS[i % SLEEP_HABITS.length],
  smoking: HABITS[(i + 1) % HABITS.length],
  drinking: HABITS[(i + 2) % HABITS.length],
  interests: INTEREST_SETS[i % INTEREST_SETS.length],
  // Every second user has prompts; no one has an Instagram handle here.
  prompts: i % 2 === 0 ? PROMPT_SETS[(i / 2) % PROMPT_SETS.length] : [],
});

async function main() {
  const cityIds = new Map((await prisma.city.findMany()).map((c) => [c.name, c.id]));
  const cityId = (name: string) => {
    const id = cityIds.get(name);
    if (!id) throw new Error(`City "${name}" is missing. Run "npm run seed" first.`);
    return id;
  };

  const users: User[] = [];
  for (const [i, u] of USERS.entries()) {
    const phone = `+9191000000${String(i + 1).padStart(2, '0')}`;
    const data = {
      name: u.name,
      dob: new Date(`${u.dob}T00:00:00Z`),
      gender: u.gender,
      homeCityId: cityId(u.home),
      languages: u.languages,
      verificationStatus: u.verified ? ('APPROVED' as const) : ('NONE' as const),
      ...profileDetails(i),
    };
    const user = await prisma.user.upsert({ where: { phone }, create: { phone, ...data }, update: data });
    // The key must sit under photos/<userId>/, so the user row exists before the upload.
    users.push(await prisma.user.update({ where: { id: user.id }, data: await uploadPhoto(user.id, phone) }));
  }

  await prisma.trip.deleteMany({ where: { ownerId: { in: users.map((u) => u.id) } } });
  await prisma.trip.createMany({
    data: TRIPS.map(([owner, from, to, start, length, mode, lookingFor, note]) => ({
      ownerId: users[owner].id,
      sourceCityId: cityId(from),
      destCityId: cityId(to),
      dateFrom: dateIn(start),
      dateTo: dateIn(start + length),
      mode,
      lookingFor,
      note,
    })),
  });
  const manaliTrip = async (userIndex: number) =>
    prisma.trip.findFirstOrThrow({ where: { ownerId: users[userIndex].id, destCityId: cityId('Manali') } });
  for (const [from, to] of LIKES) {
    await prisma.swipe.create({ data: { tripId: (await manaliTrip(from)).id, targetTripId: (await manaliTrip(to)).id, action: 'LIKE' } });
  }
  console.log(`Demo data ready: ${users.length} users (+919100000001 to +9191000000${users.length}) and ${TRIPS.length} trips`);
}

main().finally(() => prisma.$disconnect());
