import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { CreateReviewDto } from './dto';

async function errorsFor(body: object) {
  const errors = await validate(plainToInstance(CreateReviewDto, body), { whitelist: true, forbidNonWhitelisted: true });
  return errors.map((e) => e.property).sort();
}

describe('CreateReviewDto', () => {
  it.each([1, 2, 3, 4, 5])('accepts %i stars', async (stars) => expect(await errorsFor({ stars })).toEqual([]));

  it.each([0, 6, -1, 3.5, '4', null, undefined])('rejects stars %p', async (stars) => expect(await errorsFor({ stars })).toEqual(['stars']));

  it('comment is optional, up to 300 characters after trimming, and cannot be null or a number', async () => {
    expect(await errorsFor({ stars: 5 })).toEqual([]);
    expect(await errorsFor({ stars: 5, comment: '' })).toEqual([]);
    expect(await errorsFor({ stars: 5, comment: 'a'.repeat(300) })).toEqual([]);
    expect(await errorsFor({ stars: 5, comment: ` ${'a'.repeat(300)} ` })).toEqual([]);
    expect(await errorsFor({ stars: 5, comment: 'a'.repeat(301) })).toEqual(['comment']);
    expect(await errorsFor({ stars: 5, comment: null })).toEqual(['comment']);
    expect(await errorsFor({ stars: 5, comment: 7 })).toEqual(['comment']);
  });

  it('trims the comment, and rejects unknown fields', async () => {
    expect(plainToInstance(CreateReviewDto, { stars: 5, comment: '  nice  ' }).comment).toBe('nice');
    expect(await errorsFor({ stars: 5, revieweeId: 'x' })).toEqual(['revieweeId']);
  });
});
