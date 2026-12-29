import { PrismaClient } from '@prisma/client';

// Five clearly labelled demo travellers for the live app (founder decision, 2026-12-28).
// Each has one open trip to every city for the next year, looking for anyone, so every deck shows them.
// Their phones start with 5, which the login form rejects, so nobody can sign in as them. No photos (letter avatar).
// Add or refresh:  DATABASE_URL='<live url>' node prisma/seed-demo-profiles.ts
// Remove all:      DATABASE_URL='<live url>' node prisma/seed-demo-profiles.ts --remove   (cascades their trips, swipes and chats)

const prisma = new PrismaClient();

const PROFILES = [
  { phone: '+915000000001', name: 'Priya (Demo)', gender: 'FEMALE', home: 'Delhi', languages: ['Hindi', 'English'], dob: '1996-04-12', travelStyle: 'MID_RANGE', sleepHabit: 'EARLY_RISER', interests: ['TREKKING', 'FOOD', 'PHOTOGRAPHY'] },
  { phone: '+915000000002', name: 'Ananya (Demo)', gender: 'FEMALE', home: 'Bengaluru', languages: ['English', 'Kannada'], dob: '1995-09-03', travelStyle: 'BUDGET', sleepHabit: 'NIGHT_OWL', interests: ['FOOD', 'NIGHTLIFE', 'FESTIVALS'] },
  { phone: '+915000000003', name: 'Meera (Demo)', gender: 'FEMALE', home: 'Mumbai', languages: ['Hindi', 'Marathi'], dob: '1998-01-21', travelStyle: 'LUXURY', sleepHabit: 'EARLY_RISER', interests: ['BEACHES', 'CULTURE_HISTORY', 'FOOD'] },
  { phone: '+915000000004', name: 'Aarav (Demo)', gender: 'MALE', home: 'Jaipur', languages: ['Hindi', 'English'], dob: '1994-06-30', travelStyle: 'MID_RANGE', sleepHabit: 'NIGHT_OWL', interests: ['ROAD_TRIPS', 'TREKKING', 'WILDLIFE'] },
  { phone: '+915000000005', name: 'Rohan (Demo)', gender: 'MALE', home: 'Kolkata', languages: ['Bengali', 'English'], dob: '1993-11-15', travelStyle: 'BUDGET', sleepHabit: 'EARLY_RISER', interests: ['CAMPING', 'TREKKING', 'ADVENTURE_SPORTS'] },
] as const;
const phones = PROFILES.map((p) => p.phone);

const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;
const now = new Date(Date.now() + IST_OFFSET_MS);
const dateIn = (days: number) => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + days));

async function main() {
  if (process.argv.includes('--remove')) {
    const { count } = await prisma.user.deleteMany({ where: { phone: { in: phones } } });
    console.log(`Removed ${count} demo profiles and everything linked to them.`);
    return;
  }

  const cities = await prisma.city.findMany();
  const cityId = (name: string) => {
    const city = cities.find((c) => c.name === name);
    if (!city) throw new Error(`City "${name}" is missing.`);
    return city.id;
  };

  for (const p of PROFILES) {
    const data = {
      name: p.name,
      dob: new Date(`${p.dob}T00:00:00Z`),
      gender: p.gender,
      homeCityId: cityId(p.home),
      languages: [...p.languages],
      // No bio (founder decision, 2026-12-28): the "(Demo)" name and the AI note in chat say what they are.
      bio: null,
      // Choices only, so "N in common" varies across the demo travellers. No prompts, habits or Instagram: free text and handles stay off demo profiles.
      travelStyle: p.travelStyle,
      sleepHabit: p.sleepHabit,
      interests: [...p.interests],
    };
    const user = await prisma.user.upsert({ where: { phone: p.phone }, create: { phone: p.phone, ...data }, update: data });
    // Refresh: drop the old trips so the year window starts today.
    await prisma.trip.deleteMany({ where: { ownerId: user.id } });
    const home = cityId(p.home);
    const { count } = await prisma.trip.createMany({
      data: cities.map((dest) => ({
        ownerId: user.id,
        // A trip to the home city starts from another city.
        sourceCityId: dest.id === home ? cities.find((c) => c.id !== home)!.id : home,
        destCityId: dest.id,
        dateFrom: dateIn(0),
        dateTo: dateIn(365),
        mode: 'OTHER' as const,
        lookingFor: 'ANY' as const,
        note: 'Demo trip',
      })),
    });
    console.log(`${p.name}: ${count} trips`);
  }
}

main().finally(() => prisma.$disconnect());
