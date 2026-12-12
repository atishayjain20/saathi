import { Gender, LookingFor, Prisma } from '@prisma/client';
import { notBlockedWith } from '../blocks/block-filter';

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

// Owners a viewer may see trips of: not banned, not deleted, no block in either direction. Search and new requests both use it.
export const ownerVisibleTo = (viewerId: string): Prisma.UserWhereInput => ({
  bannedAt: null,
  deletedAt: null,
  ...notBlockedWith(viewerId),
});
