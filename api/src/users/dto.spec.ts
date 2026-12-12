import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { IdVerificationDto, UpdateMeDto, UploadUrlDto } from './dto';

async function errorsFor<T extends object>(cls: new () => T, body: object) {
  const errors = await validate(plainToInstance(cls, body), { whitelist: true, forbidNonWhitelisted: true });
  return errors.map((e) => e.property);
}

describe('UpdateMeDto', () => {
  it('accepts an empty patch and a full valid patch', async () => {
    expect(await errorsFor(UpdateMeDto, {})).toEqual([]);
    expect(
      await errorsFor(UpdateMeDto, {
        name: 'Asha Rao',
        dob: '1995-04-10',
        gender: 'FEMALE',
        homeCityId: 3,
        languages: ['English', 'Hindi'],
        bio: 'Loves the hills',
        photoKey: 'photos/u/x.jpg',
      }),
    ).toEqual([]);
  });

  it('rejects a name shorter than 2 or longer than 60 characters', async () => {
    expect(await errorsFor(UpdateMeDto, { name: 'A' })).toEqual(['name']);
    expect(await errorsFor(UpdateMeDto, { name: 'A'.repeat(61) })).toEqual(['name']);
    expect(await errorsFor(UpdateMeDto, { name: ' A ' })).toEqual(['name']); // trimmed first
  });

  it('rejects a dob under 18, a non-date and a non-ISO format', async () => {
    const underage = new Date();
    underage.setUTCFullYear(underage.getUTCFullYear() - 17);
    expect(await errorsFor(UpdateMeDto, { dob: underage.toISOString().slice(0, 10) })).toEqual(['dob']);
    expect(await errorsFor(UpdateMeDto, { dob: 'not-a-date' })).toEqual(['dob']);
    expect(await errorsFor(UpdateMeDto, { dob: '1995-02-30' })).toEqual(['dob']);
    expect(await errorsFor(UpdateMeDto, { dob: '10/04/1995' })).toEqual(['dob']);
  });

  it('rejects an unknown gender', async () => {
    expect(await errorsFor(UpdateMeDto, { gender: 'male' })).toEqual(['gender']);
    expect(await errorsFor(UpdateMeDto, { gender: 'ROBOT' })).toEqual(['gender']);
  });

  it('rejects more than 10 languages and over-long language strings', async () => {
    expect(await errorsFor(UpdateMeDto, { languages: Array(11).fill('Hindi') })).toEqual(['languages']);
    expect(await errorsFor(UpdateMeDto, { languages: ['x'.repeat(31)] })).toEqual(['languages']);
    expect(await errorsFor(UpdateMeDto, { languages: Array(10).fill('Hindi') })).toEqual([]);
  });

  it('rejects a bio over 500 characters', async () => {
    expect(await errorsFor(UpdateMeDto, { bio: 'b'.repeat(501) })).toEqual(['bio']);
    expect(await errorsFor(UpdateMeDto, { bio: 'b'.repeat(500) })).toEqual([]);
    expect(await errorsFor(UpdateMeDto, { bio: '' })).toEqual([]); // clears the bio
  });

  it('rejects fields it does not know, such as role', async () => {
    expect(await errorsFor(UpdateMeDto, { role: 'ADMIN' })).toEqual(['role']);
  });
});

describe('IdVerificationDto', () => {
  const valid = { idType: 'PASSPORT', idLast4: '12ab', idImageKey: 'ids/u/x.jpg' };

  it('accepts exactly four alphanumeric characters', async () => {
    expect(await errorsFor(IdVerificationDto, valid)).toEqual([]);
  });

  it('rejects a full ID number, a short value and symbols', async () => {
    expect(await errorsFor(IdVerificationDto, { ...valid, idLast4: '123456789012' })).toEqual(['idLast4']);
    expect(await errorsFor(IdVerificationDto, { ...valid, idLast4: '123' })).toEqual(['idLast4']);
    expect(await errorsFor(IdVerificationDto, { ...valid, idLast4: '12-4' })).toEqual(['idLast4']);
  });

  it('rejects an unknown idType and a smuggled full-number field', async () => {
    expect(await errorsFor(IdVerificationDto, { ...valid, idType: 'PAN' })).toEqual(['idType']);
    expect(await errorsFor(IdVerificationDto, { ...valid, idNumber: '123456789012' })).toEqual(['idNumber']);
  });
});

describe('UploadUrlDto', () => {
  const FIVE_MB = 5 * 1024 * 1024;

  it('accepts an image type with a size from 1 byte to 5 MB', async () => {
    expect(await errorsFor(UploadUrlDto, { contentType: 'image/webp', contentLength: 1 })).toEqual([]);
    expect(await errorsFor(UploadUrlDto, { contentType: 'image/jpeg', contentLength: FIVE_MB })).toEqual([]);
  });

  it.each([0, -1, FIVE_MB + 1, 1.5, '1000', null])('rejects contentLength %p', async (contentLength) => {
    expect(await errorsFor(UploadUrlDto, { contentType: 'image/png', contentLength })).toEqual(['contentLength']);
  });

  it('requires contentLength and a known image type', async () => {
    expect(await errorsFor(UploadUrlDto, { contentType: 'image/png' })).toEqual(['contentLength']);
    expect(await errorsFor(UploadUrlDto, { contentType: 'image/gif', contentLength: 10 })).toEqual(['contentType']);
  });
});
