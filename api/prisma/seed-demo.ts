import { PrismaClient } from '@prisma/client';
import type { User } from '@prisma/client';

// Local testing only: fake travellers and trips so search has something to show.
// Run `npm run seed` first (it creates the cities). Safe to run again.
if (process.env.NODE_ENV === 'production') {
  console.error('Refusing to create demo data when NODE_ENV=production');
  process.exit(1);
}

const prisma = new PrismaClient();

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
];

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
      // Not a real file: demo users show no photo, but count as having one for profileComplete.
      photoKey: `demo/${phone}.jpg`,
      verificationStatus: u.verified ? ('APPROVED' as const) : ('NONE' as const),
    };
    users.push(await prisma.user.upsert({ where: { phone }, create: { phone, ...data }, update: data }));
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
  console.log(`Demo data ready: ${users.length} users (+919100000001 to +919100000010) and ${TRIPS.length} trips`);
}

main().finally(() => prisma.$disconnect());
