import { Gender, LookingFor, Prisma, Trip, User } from '@prisma/client';
import { notBlockedWith } from '../blocks/block-filter';
import { toDate, todayIST } from './dates';

// The two-way gender rule (product doc, section 5). "Other" is only ever allowed by ANY.
export const lookingForAllows = (lookingFor: LookingFor, gender: Gender) =>
  lookingFor === LookingFor.ANY ||
  (lookingFor === LookingFor.WOMEN && gender === Gender.FEMALE) ||
  (lookingFor === LookingFor.MEN && gender === Gender.MALE);

// The search query is built from these two lists, so it cannot drift from lookingForAllows.
export const lookingForsAllowing = (gender: Gender) =>
  Object.values(LookingFor).filter((lookingFor) => lookingForAllows(lookingFor, gender));

export const gendersAllowedBy = (lookingFor: LookingFor) =>
  Object.values(Gender).filter((gender) => lookingForAllows(lookingFor, gender));

// The viewer of the logged-out browse list (BR-20d). Gender Other is accepted only by Any trips, so Women-only and Men-only trips stay hidden.
// The nil id owns no trip and has no block rows, so deckWhere's own-trip and block rules match nothing.
export const ANONYMOUS_VIEWER = { id: '00000000-0000-0000-0000-000000000000', gender: Gender.OTHER };

// Owners a viewer may see trips of: not banned, not deleted, no block in either direction.
export const ownerVisibleTo = (viewerId: string): Prisma.UserWhereInput => ({
  bannedAt: null,
  deletedAt: null,
  ...notBlockedWith(viewerId),
});

// Which trips may be shown to, liked by, matched with or asked to join by the owner `me` of `myTrip` (rules 1-4 of the deck rule).
// The deck and every swipe check use this one function, so they cannot drift. Rule 5 (not swiped yet) is the deck listing's own filter.
// `nearbyIds` are the cities within 50 km of my destination (nearbyCityIds); the caller loads them, so this stays a pure function.
export const deckWhere = (
  myTrip: Pick<Trip, 'destCityId' | 'dateFrom' | 'dateTo' | 'lookingFor' | 'includeNearby'>,
  me: { id: string; gender: Gender },
  nearbyIds: number[],
  now = new Date(),
): Prisma.TripWhereInput => {
  const today = toDate(todayIST(now));
  // Same destination from any starting city (founder decision, 2026-12-24): travellers meet at the destination.
  // A nearby destination (founder decision, 2026-12-30) needs the switch on in both trips, so the rule is the same from either side.
  // It is under AND, not OR, because the deck listing has an OR of its own.
  // shortcut: the trip index leads with sourceCityId, so this filter scans more rows; add a destCityId index when trips grow.
  const destination: Prisma.TripWhereInput =
    myTrip.includeNearby && nearbyIds.length > 0
      ? { AND: { OR: [{ destCityId: myTrip.destCityId }, { includeNearby: true, destCityId: { in: nearbyIds } }] } }
      : { destCityId: myTrip.destCityId };
  return {
    ...destination,
    status: 'OPEN',
    ownerId: { not: me.id },
    // Dates overlap, and the trip has not ended yet.
    dateFrom: { lte: myTrip.dateTo },
    dateTo: { gte: myTrip.dateFrom > today ? myTrip.dateFrom : today },
    // The trip accepts my gender ...
    lookingFor: { in: lookingForsAllowing(me.gender) },
    // ... and my trip's preference accepts the owner's gender.
    owner: { ...ownerVisibleTo(me.id), gender: { in: gendersAllowedBy(myTrip.lookingFor) } },
    // Group trips only; a solo trip has no member rows, so this is true for it. I have no row in the group (every outcome is final),
    // no current member has a block with me, and every current member (the host included) fits my trip's preference.
    members: {
      none: {
        OR: [
          { userId: me.id },
          {
            status: 'MEMBER',
            user: {
              OR: [
                { blocksMade: { some: { blockedId: me.id } } },
                { blocksReceived: { some: { blockerId: me.id } } },
                { gender: { notIn: gendersAllowedBy(myTrip.lookingFor) } },
              ],
            },
          },
        ],
      },
    },
  };
};

export type Traits = Pick<User, 'interests' | 'travelStyle' | 'sleepHabit' | 'smoking' | 'drinking'>;
// Habits count too: two non-smokers have that in common.
const SINGLE_CHOICES = ['travelStyle', 'sleepHabit', 'smoking', 'drinking'] as const;

// Shared interests, plus each single choice both people set to the same value. An unset value never counts.
export const inCommon = (a: Traits, b: Traits) =>
  a.interests.filter((interest) => b.interests.includes(interest)).length + SINGLE_CHOICES.filter((key) => a[key] !== null && a[key] === b[key]).length;

// Deck order: the same destination before a nearby one, then more in common, then the earlier trip, then id (so the cursor is stable).
export const deckOrder = (x: { nearby: boolean; inCommon: number; dateFrom: Date; id: string }, y: typeof x) =>
  Number(x.nearby) - Number(y.nearby) ||
  y.inCommon - x.inCommon || x.dateFrom.getTime() - y.dateFrom.getTime() || (x.id < y.id ? -1 : x.id > y.id ? 1 : 0);
