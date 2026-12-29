import type { DeckItem, Gender, HabitFrequency, IdType, LookingFor, RequestStatus, SleepHabit, TravelStyle, TripMode } from './api'

export const GENDER_LABEL: Record<Gender, string> = { MALE: 'Male', FEMALE: 'Female', OTHER: 'Other / prefer not to say' }

export const ID_TYPES: { value: IdType; label: string }[] = [
  { value: 'AADHAAR_MASKED', label: 'Masked Aadhaar' },
  { value: 'DRIVING_LICENCE', label: 'Driving licence' },
  { value: 'PASSPORT', label: 'Passport' },
  { value: 'VOTER_ID', label: 'Voter ID' },
]
export const ID_TYPE_LABEL = Object.fromEntries(ID_TYPES.map((t) => [t.value, t.label])) as Record<IdType, string>

export const TRIP_MODES: { value: TripMode; label: string }[] = [
  { value: 'BUS', label: 'Bus' },
  { value: 'TRAIN', label: 'Train' },
  { value: 'CAR', label: 'Car' },
  { value: 'BIKE', label: 'Bike' },
  { value: 'FLIGHT', label: 'Flight' },
  { value: 'OTHER', label: 'Other' },
]
export const MODE_LABEL = Object.fromEntries(TRIP_MODES.map((m) => [m.value, m.label])) as Record<TripMode, string>

export const LOOKING_FOR: { value: LookingFor; label: string }[] = [
  { value: 'ANY', label: 'Anyone' },
  { value: 'WOMEN', label: 'Women only' },
  { value: 'MEN', label: 'Men only' },
]
/** The trip form with Women only preselected; NewTrip reads `for`. */
export const WOMEN_ONLY_TRIP_PATH = '/trips/new?for=women'
export const LOOKING_FOR_LABEL = Object.fromEntries(LOOKING_FOR.map((l) => [l.value, l.label])) as Record<LookingFor, string>

export const REQUEST_STATUS_LABEL: Record<RequestStatus, string> = { ACCEPTED: 'Matched', CANCELLED: 'Cancelled' }

export const REPORT_REASONS = [
  { value: 'FAKE_PROFILE', label: 'Fake profile' },
  { value: 'HARASSMENT', label: 'Harassment' },
  { value: 'SAFETY', label: 'I feel unsafe' },
  { value: 'SPAM', label: 'Spam' },
  { value: 'OTHER', label: 'Something else' },
]

export const isGroupFull = (group: { memberCount: number; maxMembers: number }) => group.memberCount >= group.maxMembers

const MIX_LABEL: Record<Gender, [one: string, many: string]> = { FEMALE: ['woman', 'women'], MALE: ['man', 'men'], OTHER: ['other', 'others'] }

/** "Group · 3 of 6 · 2 women, 1 man": how big the group is and its gender mix as counts, never names. A full group says "Group full". */
export function groupLine(group: NonNullable<DeckItem['group']>) {
  const mix = (Object.keys(MIX_LABEL) as Gender[])
    .filter((gender) => group.genderCounts[gender] > 0)
    .map((gender) => `${group.genderCounts[gender]} ${MIX_LABEL[gender][group.genderCounts[gender] === 1 ? 0 : 1]}`)
  return [isGroupFull(group) ? 'Group full' : 'Group', `${group.memberCount} of ${group.maxMembers}`, ...(mix.length > 0 ? [mix.join(', ')] : [])].join(' · ')
}

/** The host plus up to 5 more; the server enforces it and sends it on cards and groups, but a trip only carries the count. */
export const MAX_GROUP_MEMBERS = 6

// Keys and limits must match api/src/users/profile-options.ts and the API's enums. The server rejects more than the maximums.
export const MAX_INTERESTS = 5
export const MAX_PROMPTS = 3
export const PROMPT_ANSWER_MAX = 150

export const TRAVEL_STYLES: { value: TravelStyle; label: string }[] = [
  { value: 'BUDGET', label: 'Budget' },
  { value: 'MID_RANGE', label: 'Mid-range' },
  { value: 'LUXURY', label: 'Luxury' },
]
export const SLEEP_HABITS: { value: SleepHabit; label: string }[] = [
  { value: 'EARLY_RISER', label: 'Early riser' },
  { value: 'NIGHT_OWL', label: 'Night owl' },
]
export const SMOKING: { value: HabitFrequency; label: string }[] = [
  { value: 'NO', label: "Doesn't smoke" },
  { value: 'SOMETIMES', label: 'Smokes sometimes' },
  { value: 'YES', label: 'Smokes' },
]
export const DRINKING: { value: HabitFrequency; label: string }[] = [
  { value: 'NO', label: "Doesn't drink" },
  { value: 'SOMETIMES', label: 'Drinks sometimes' },
  { value: 'YES', label: 'Drinks' },
]
const labelsOf = (list: { value: string; label: string }[]) => Object.fromEntries(list.map((item) => [item.value, item.label])) as Record<string, string>
export const TRAVEL_STYLE_LABEL = labelsOf(TRAVEL_STYLES)
export const SLEEP_HABIT_LABEL = labelsOf(SLEEP_HABITS)
export const SMOKING_LABEL = labelsOf(SMOKING)
export const DRINKING_LABEL = labelsOf(DRINKING)

export const INTERESTS = [
  { value: 'TREKKING', label: 'Trekking' },
  { value: 'FOOD', label: 'Food' },
  { value: 'PHOTOGRAPHY', label: 'Photography' },
  { value: 'CULTURE_HISTORY', label: 'Culture & history' },
  { value: 'BEACHES', label: 'Beaches' },
  { value: 'NIGHTLIFE', label: 'Nightlife' },
  { value: 'SPIRITUAL', label: 'Spiritual' },
  { value: 'ROAD_TRIPS', label: 'Road trips' },
  { value: 'WILDLIFE', label: 'Wildlife' },
  { value: 'ADVENTURE_SPORTS', label: 'Adventure sports' },
  { value: 'FESTIVALS', label: 'Festivals' },
  { value: 'CAMPING', label: 'Camping' },
]
/** A key this build does not know (a newer server) shows as the raw key, so an old app never crashes. */
export const INTEREST_LABEL = labelsOf(INTERESTS)

export const PROMPTS = [
  { value: 'DREAM_TRIP', label: 'My dream trip is…' },
  { value: 'EVERY_TRIP', label: 'On every trip I always…' },
  { value: 'NEVER_WITHOUT', label: 'I never travel without…' },
  { value: 'BEST_TRIP', label: 'The best trip I have taken…' },
  { value: 'TRAVEL_BUDDY', label: 'The perfect travel buddy…' },
  { value: 'HIDDEN_GEM', label: 'A hidden gem I would recommend…' },
  { value: 'DISH_WORTH_IT', label: 'A dish worth travelling for…' },
  { value: 'PET_PEEVE', label: 'My travel pet peeve…' },
  { value: 'ASK_ME', label: 'Ask me about…' },
]
/** An unknown prompt key has no label: the prompt is left out. */
export const PROMPT_LABEL = labelsOf(PROMPTS)
