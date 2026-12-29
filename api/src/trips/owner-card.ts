import { City, User } from '@prisma/client';
import { Rating } from '../reviews/reviews.service';
import { StorageService } from '../storage/storage.service';
import { ageOn } from '../users/age';

export const cityView = (city: City) => ({ id: city.id, name: city.name, state: city.state });

// The profile a traveller sees of a trip owner, and the host sees of a join request. Never add phone, the Instagram handle or any swipe information here.
export async function ownerCard(storage: Pick<StorageService, 'createViewUrl'>, user: User & { homeCity: City | null }, rating: Rating | null) {
  return {
    id: user.id,
    name: user.name,
    age: user.dob ? ageOn(user.dob) : null,
    gender: user.gender,
    homeCity: user.homeCity && cityView(user.homeCity),
    languages: user.languages,
    bio: user.bio,
    photoUrl: await storage.createViewUrl(user.photoKey, user.photoEtag),
    verified: user.verificationStatus === 'APPROVED',
    rating,
    travelStyle: user.travelStyle,
    sleepHabit: user.sleepHabit,
    smoking: user.smoking,
    drinking: user.drinking,
    interests: user.interests,
    prompts: user.prompts,
    // The handle itself goes only to a match (GET /requests/:id).
    instagramLinked: Boolean(user.instagram),
  };
}
