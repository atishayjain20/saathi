import { deckOrder, deckWhere, gendersAllowedBy, inCommon, lookingForAllows, lookingForsAllowing } from './matching';

type Gender = 'MALE' | 'FEMALE' | 'OTHER';
type LookingFor = 'ANY' | 'WOMEN' | 'MEN';
const GENDERS: Gender[] = ['MALE', 'FEMALE', 'OTHER'];
const LOOKING_FOR: LookingFor[] = ['ANY', 'WOMEN', 'MEN'];

// The rule written out as data, independent of the code under test.
const WHO_IS_ALLOWED: Record<LookingFor, Gender[]> = {
  ANY: ['MALE', 'FEMALE', 'OTHER'],
  WOMEN: ['FEMALE'],
  MEN: ['MALE'],
};

describe('lookingForAllows', () => {
  it.each(LOOKING_FOR.flatMap((lf) => GENDERS.map((g) => [lf, g] as const)))('%s vs %s', (lookingFor, gender) => {
    expect(lookingForAllows(lookingFor, gender)).toBe(WHO_IS_ALLOWED[lookingFor].includes(gender));
  });
});

describe('the two lists the search query is built from', () => {
  it('lists the trip preferences that accept a searcher gender', () => {
    expect(lookingForsAllowing('MALE').sort()).toEqual(['ANY', 'MEN']);
    expect(lookingForsAllowing('FEMALE').sort()).toEqual(['ANY', 'WOMEN']);
    expect(lookingForsAllowing('OTHER')).toEqual(['ANY']);
  });

  it('lists the owner genders a searcher preference accepts', () => {
    expect(gendersAllowedBy('ANY').sort()).toEqual(['FEMALE', 'MALE', 'OTHER']);
    expect(gendersAllowedBy('WOMEN')).toEqual(['FEMALE']);
    expect(gendersAllowedBy('MEN')).toEqual(['MALE']);
  });
});

describe('two-way gender filter as the search query applies it, every combination', () => {
  const all = GENDERS.flatMap((searcherGender) =>
    LOOKING_FOR.flatMap((searcherPreference) =>
      GENDERS.flatMap((ownerGender) =>
        LOOKING_FOR.map((tripLookingFor) => ({ searcherGender, searcherPreference, ownerGender, tripLookingFor })),
      ),
    ),
  );

  // Same two conditions the where clause uses: owner.gender in gendersAllowedBy(preference) AND trip.lookingFor in lookingForsAllowing(searcher gender).
  const queryShows = (c: (typeof all)[number]) =>
    gendersAllowedBy(c.searcherPreference).includes(c.ownerGender) && lookingForsAllowing(c.searcherGender).includes(c.tripLookingFor);

  it('covers all 81 combinations', () => expect(all).toHaveLength(81));

  it.each(all)('searcher %o', (combo) => {
    const expected =
      WHO_IS_ALLOWED[combo.searcherPreference].includes(combo.ownerGender) &&
      WHO_IS_ALLOWED[combo.tripLookingFor].includes(combo.searcherGender);
    expect(queryShows(combo)).toBe(expected);
  });

  it('example from the product doc: a woman searching "women only" sees a woman\'s women-only trip', () => {
    expect(queryShows({ searcherGender: 'FEMALE', searcherPreference: 'WOMEN', ownerGender: 'FEMALE', tripLookingFor: 'WOMEN' })).toBe(true);
  });

  it('a man never sees a women-only trip, even when he searches "any"', () => {
    expect(queryShows({ searcherGender: 'MALE', searcherPreference: 'ANY', ownerGender: 'FEMALE', tripLookingFor: 'WOMEN' })).toBe(false);
  });

  it('"Other" matches only "Any" on both sides', () => {
    const other = { searcherGender: 'OTHER', searcherPreference: 'ANY', ownerGender: 'FEMALE', tripLookingFor: 'ANY' } as const;
    expect(queryShows(other)).toBe(true);
    expect(queryShows({ ...other, tripLookingFor: 'WOMEN' })).toBe(false); // trip does not allow OTHER
    expect(queryShows({ ...other, ownerGender: 'OTHER', searcherPreference: 'WOMEN' })).toBe(false); // searcher does not allow OTHER
    expect(queryShows({ ...other, ownerGender: 'OTHER' })).toBe(true);
  });
});

const blocksWithMe = [{ blocksMade: { some: { blockedId: 'me' } } }, { blocksReceived: { some: { blockerId: 'me' } } }];

describe('deckWhere', () => {
  const myTrip = {
    id: 'm1',
    sourceCityId: 1,
    destCityId: 2,
    dateFrom: new Date('2026-12-20T00:00:00Z'),
    dateTo: new Date('2026-12-25T00:00:00Z'),
    lookingFor: 'WOMEN' as const,
  };
  const me = { id: 'me', gender: 'FEMALE' as const };

  it('builds rules 1-4: same destination from any starting city, overlapping dates, open, not mine, visible owner, two-way gender', () => {
    const where = deckWhere(myTrip, me, new Date('2026-12-12T10:00:00Z'));
    expect(where).toEqual({
      destCityId: 2,
      status: 'OPEN',
      ownerId: { not: 'me' },
      dateFrom: { lte: myTrip.dateTo },
      dateTo: { gte: myTrip.dateFrom },
      // The trip allows my gender ...
      lookingFor: { in: lookingForsAllowing('FEMALE') },
      // ... and my trip's preference (not a search query) allows the owner's gender.
      owner: {
        bannedAt: null,
        deletedAt: null,
        blocksMade: { none: { blockedId: 'me' } },
        blocksReceived: { none: { blockerId: 'me' } },
        gender: { in: ['FEMALE'] },
      },
      // Group trips only matter here: a solo trip has no member rows, so this is true for it.
      members: { none: { OR: [{ userId: 'me' }, { status: 'MEMBER', user: { OR: [...blocksWithMe, { gender: { notIn: ['FEMALE'] } }] } }] } },
    });
  });

  describe('group trips', () => {
    const memberRule = (lookingFor: 'ANY' | 'WOMEN' | 'MEN', meId = 'me') =>
      (deckWhere({ ...myTrip, lookingFor }, { id: meId, gender: 'FEMALE' }).members as { none: { OR: object[] } }).none.OR;

    it('hides a group where I have any row (pending, member, declined, left or removed): every outcome is final', () => {
      expect(memberRule('ANY')).toContainEqual({ userId: 'me' });
      expect(memberRule('ANY', 'someone-else')).toContainEqual({ userId: 'someone-else' });
    });

    it('hides a group when any current member has a block with me, in either direction', () => {
      expect(memberRule('ANY')).toContainEqual({
        status: 'MEMBER',
        user: { OR: [...blocksWithMe, { gender: { notIn: ['MALE', 'FEMALE', 'OTHER'] } }] },
      });
    });

    it('hides a group when any current member is outside my trip preference (a women-only searcher sees only all-women groups)', () => {
      const member = memberRule('WOMEN')[1] as { user: { OR: object[] } };
      expect(member.user.OR).toContainEqual({ gender: { notIn: ['FEMALE'] } });
      const men = memberRule('MEN')[1] as { user: { OR: object[] } };
      expect(men.user.OR).toContainEqual({ gender: { notIn: ['MALE'] } });
    });
  });

  it('never reaches into the past: dateTo must be at least today (IST) when my trip started earlier', () => {
    const started = { ...myTrip, dateFrom: new Date('2026-12-01T00:00:00Z') };
    expect(deckWhere(started, me, new Date('2026-12-12T10:00:00Z')).dateTo).toEqual({ gte: new Date('2026-12-12T00:00:00Z') });
  });

  it('"Other" passes only ANY in both directions', () => {
    const other = { id: 'me', gender: 'OTHER' as const };
    const where = deckWhere({ ...myTrip, lookingFor: 'ANY' }, other);
    expect(where.lookingFor).toEqual({ in: ['ANY'] });
    expect((where.owner as { gender: unknown }).gender).toEqual({ in: ['MALE', 'FEMALE', 'OTHER'] });
    expect((deckWhere({ ...myTrip, lookingFor: 'MEN' }, other).owner as { gender: unknown }).gender).toEqual({ in: ['MALE'] });
  });
});

describe('inCommon', () => {
  const nobody = { interests: [], travelStyle: null, sleepHabit: null, smoking: null, drinking: null };
  const traits = (overrides: object) => ({ ...nobody, ...overrides }) as Parameters<typeof inCommon>[0];

  it('counts each shared interest once', () => {
    expect(inCommon(traits({ interests: ['FOOD', 'TREKKING', 'CAMPING'] }), traits({ interests: ['CAMPING', 'FOOD', 'BEACHES'] }))).toBe(2);
  });

  it('counts each single choice that both people set to the same value, smoking and drinking included', () => {
    const a = traits({ travelStyle: 'LUXURY', sleepHabit: 'NIGHT_OWL', smoking: 'NO', drinking: 'YES' });
    const b = traits({ travelStyle: 'LUXURY', sleepHabit: 'EARLY_RISER', smoking: 'NO', drinking: 'SOMETIMES' });
    expect(inCommon(a, b)).toBe(2);
  });

  it('never counts a choice that is unset, even when both are unset', () => {
    expect(inCommon(nobody as never, nobody as never)).toBe(0);
    expect(inCommon(traits({ smoking: 'NO' }), nobody as never)).toBe(0);
  });

  it('adds interests and choices together and is the same from both sides', () => {
    const a = traits({ interests: ['FOOD'], travelStyle: 'BUDGET', smoking: 'YES' });
    const b = traits({ interests: ['FOOD', 'CAMPING'], travelStyle: 'BUDGET', smoking: 'NO' });
    expect(inCommon(a, b)).toBe(2);
    expect(inCommon(b, a)).toBe(2);
  });
});

describe('deckOrder', () => {
  const card = (id: string, score: number, dateFrom: string) => ({ id, inCommon: score, dateFrom: new Date(dateFrom) });

  it('puts more in common first, then the earlier trip, then the smaller id', () => {
    const cards = [card('b', 1, '2027-01-01'), card('d', 3, '2027-03-01'), card('c', 1, '2027-01-01'), card('a', 1, '2027-02-01'), card('e', 3, '2027-02-01')];
    expect([...cards].sort(deckOrder).map((c) => c.id)).toEqual(['e', 'd', 'b', 'c', 'a']);
  });

  it('is 0 only for the same card, so a cursor never repeats or skips a neighbour', () => {
    expect(deckOrder(card('a', 2, '2027-01-01'), card('a', 2, '2027-01-01'))).toBe(0);
    expect(deckOrder(card('a', 2, '2027-01-01'), card('b', 2, '2027-01-01'))).toBeLessThan(0);
  });
});
