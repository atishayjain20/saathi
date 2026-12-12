import { gendersAllowedBy, lookingForAllows, lookingForsAllowing } from './matching';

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
