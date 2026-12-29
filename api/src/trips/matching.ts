import { Gender, LookingFor, Prisma, Trip } from '@prisma/client';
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

// Owners a viewer may see trips of: not banned, not deleted, no block in either direction.
export const ownerVisibleTo = (viewerId: string): Prisma.UserWhereInput => ({
  bannedAt: null,
  deletedAt: null,
  ...notBlockedWith(viewerId),
});

// Which trips may be shown to, liked by, matched with or asked to join by the owner `me` of `myTrip` (rules 1-4 of the deck rule).
// The deck and every swipe check use this one function, so they cannot drift. Rule 5 (not swiped yet) is the deck listing's own filter.
export const deckWhere = (
  myTrip: Pick<Trip, 'destCityId' | 'dateFrom' | 'dateTo' | 'lookingFor'>,
  me: { id: string; gender: Gender },
  now = new Date(),
): Prisma.TripWhereInput => {
  const today = toDate(todayIST(now));
  return {
    // Same destination from any starting city (founder decision, 2026-12-24): travellers meet at the destination.
    // shortcut: the trip index leads with sourceCityId, so this filter scans more rows; add a destCityId index when trips grow.
    destCityId: myTrip.destCityId,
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
