import { isProfileComplete, maskIdLast4 } from './user-view';

describe('maskIdLast4', () => {
  it('formats the last four characters as XXXX-XXXX-1234', () => {
    expect(maskIdLast4('1234')).toBe('XXXX-XXXX-1234');
  });

  it('upper-cases letters (passport and licence numbers end in letters)', () => {
    expect(maskIdLast4('12ab')).toBe('XXXX-XXXX-12AB');
  });
});

describe('isProfileComplete', () => {
  const complete = {
    name: 'Asha',
    dob: new Date('1995-01-01'),
    gender: 'FEMALE',
    homeCityId: 4,
    photoKey: 'photos/u/x.jpg',
    languages: ['English'],
  };

  it('is true when name, dob, gender, home city, photo and a language are all set', () => {
    expect(isProfileComplete(complete)).toBe(true);
  });

  it.each(['name', 'dob', 'gender', 'homeCityId', 'photoKey'] as const)('is false when %s is missing', (field) => {
    expect(isProfileComplete({ ...complete, [field]: null })).toBe(false);
  });

  it('is false without at least one language', () => {
    expect(isProfileComplete({ ...complete, languages: [] })).toBe(false);
  });

  it('does not require a bio', () => {
    expect(isProfileComplete(complete)).toBe(true);
  });
});
