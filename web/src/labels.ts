import type { DeckItem, Gender, IdType, LookingFor, RequestStatus, TripMode } from './api'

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
