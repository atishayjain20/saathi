import { isAtLeast18 } from './age';

describe('isAtLeast18', () => {
  const today = new Date('2026-12-12T10:00:00Z');

  it('accepts someone who turns 18 today', () => {
    expect(isAtLeast18('2008-12-12', today)).toBe(true);
  });

  it('rejects someone who turns 18 tomorrow', () => {
    expect(isAtLeast18('2008-12-13', today)).toBe(false);
  });

  it('accepts clearly older people and rejects clearly younger ones', () => {
    expect(isAtLeast18('1990-05-20', today)).toBe(true);
    expect(isAtLeast18('2015-01-01', today)).toBe(false);
  });

  it('rejects a date in the future', () => {
    expect(isAtLeast18('2030-01-01', today)).toBe(false);
  });

  it('handles a 29 February birthday', () => {
    expect(isAtLeast18('2008-02-29', new Date('2026-02-28T00:00:00Z'))).toBe(false);
    expect(isAtLeast18('2008-02-29', new Date('2026-03-01T00:00:00Z'))).toBe(true);
  });
});
