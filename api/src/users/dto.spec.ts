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

  it('takes notifyNewTravellers as a boolean only', async () => {
    expect(await errorsFor(UpdateMeDto, { notifyNewTravellers: false })).toEqual([]);
    for (const value of ['false', 0, null]) expect(await errorsFor(UpdateMeDto, { notifyNewTravellers: value })).toEqual(['notifyNewTravellers']);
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

  it('passes a body without selfieKey (an old app) so the service can answer with the update message, and takes a string selfieKey', async () => {
    expect(await errorsFor(IdVerificationDto, valid)).toEqual([]);
    expect(await errorsFor(IdVerificationDto, { ...valid, selfieKey: 'selfies/u/x.jpg' })).toEqual([]);
    expect(await errorsFor(IdVerificationDto, { ...valid, selfieKey: 42 })).toEqual(['selfieKey']);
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

describe('UpdateMeDto profile details', () => {
  const errorsOf = (body: object) => errorsFor(UpdateMeDto, body);

  it('accepts every new field set and cleared the documented way', async () => {
    expect(
      await errorsOf({
        travelStyle: 'MID_RANGE',
        sleepHabit: 'EARLY_RISER',
        smoking: 'NO',
        drinking: 'SOMETIMES',
        interests: ['TREKKING', 'FOOD'],
        instagram: 'asha.r',
        prompts: [{ promptId: 'DREAM_TRIP', answer: 'Spiti in winter' }],
      }),
    ).toEqual([]);
    expect(await errorsOf({ travelStyle: null, sleepHabit: null, smoking: null, drinking: null, interests: [], instagram: '', prompts: [] })).toEqual([]);
  });

  it.each(['travelStyle', 'sleepHabit', 'smoking', 'drinking'])('rejects an unknown %s value', async (field) => {
    expect(await errorsOf({ [field]: 'MAYBE' })).toEqual([field]);
  });

  it.each(['interests', 'instagram', 'prompts'])('rejects an explicit null for %s (it would erase data by accident)', async (field) => {
    expect(await errorsOf({ [field]: null })).toEqual([field]);
  });

  describe('interests', () => {
    it('allows up to 5 known, distinct keys', async () => {
      expect(await errorsOf({ interests: ['TREKKING', 'FOOD', 'BEACHES', 'CAMPING', 'WILDLIFE'] })).toEqual([]);
    });
    it('rejects a 6th, an unknown key and a duplicate', async () => {
      expect(await errorsOf({ interests: ['TREKKING', 'FOOD', 'BEACHES', 'CAMPING', 'WILDLIFE', 'FESTIVALS'] })).toEqual(['interests']);
      expect(await errorsOf({ interests: ['KNITTING'] })).toEqual(['interests']);
      expect(await errorsOf({ interests: ['FOOD', 'FOOD'] })).toEqual(['interests']);
      expect(await errorsOf({ interests: 'FOOD' })).toEqual(['interests']);
    });
  });

  describe('instagram', () => {
    it('normalises @, spaces and capitals, so "@Asha.R" is stored as asha.r', async () => {
      const dto = plainToInstance(UpdateMeDto, { instagram: '  @Asha.R ' }) as { instagram?: string };
      await validate(dto);
      expect(dto.instagram).toBe('asha.r');
    });
    it('treats a lone @ or spaces as an empty handle, which clears it', async () => {
      expect(await errorsOf({ instagram: '@' })).toEqual([]);
      expect(await errorsOf({ instagram: '   ' })).toEqual([]);
    });
    it.each(['asha.r', 'a', 'a_b.c9', 'x'.repeat(30)])('accepts %s', async (instagram) => {
      expect(await errorsOf({ instagram })).toEqual([]);
    });
    it.each([
      'https://instagram.com/asha',
      'instagram.com/asha',
      'asha..r',
      'asha.',
      '.asha',
      'x'.repeat(31),
      'asha r',
      '@@asha',
      'asha@x',
      'ashá',
    ])('rejects %p with a message that says what to enter', async (instagram) => {
      const [error] = await validate(plainToInstance(UpdateMeDto, { instagram }));
      expect(error.property).toBe('instagram');
      expect(Object.values(error.constraints ?? {})).toContain('Enter only your Instagram username, like @saathi.travels');
    });
  });

  describe('prompts', () => {
    const answer = (text: string, promptId = 'DREAM_TRIP') => ({ promptId, answer: text });
    it('allows up to 3 prompts, each used once', async () => {
      expect(await errorsOf({ prompts: [answer('a', 'DREAM_TRIP'), answer('b', 'EVERY_TRIP'), answer('c', 'ASK_ME')] })).toEqual([]);
    });
    it('rejects a 4th prompt, a repeated prompt, an unknown prompt id and a non-object entry', async () => {
      expect(await errorsOf({ prompts: [answer('a', 'DREAM_TRIP'), answer('b', 'EVERY_TRIP'), answer('c', 'ASK_ME'), answer('d', 'BEST_TRIP')] })).toEqual(['prompts']);
      expect(await errorsOf({ prompts: [answer('a'), answer('b')] })).toEqual(['prompts']);
      expect(await errorsOf({ prompts: [answer('a', 'MY_SECRET')] })).toEqual(['prompts']);
      expect(await errorsOf({ prompts: [null] })).toEqual(['prompts']);
    });
    it('trims the answer and accepts 150 characters but not 151 or an empty one', async () => {
      expect(await errorsOf({ prompts: [answer('x'.repeat(150))] })).toEqual([]);
      expect(await errorsOf({ prompts: [answer('x'.repeat(151))] })).toEqual(['prompts']);
      expect(await errorsOf({ prompts: [answer('   ')] })).toEqual(['prompts']);
    });
    it.each(['call me on 98765 43210', 'my insta is asha', 'see www.asha.com', 'mail me@x.com', 'text me on WhatsApp', 'https://x.io', 'Instagram-worthy sunsets'])(
      'rejects contact details: %s',
      async (text) => {
        const [error] = await validate(plainToInstance(UpdateMeDto, { prompts: [answer(text)] }));
        expect(error.property).toBe('prompts');
        expect(JSON.stringify(error)).toContain('Answers cannot include phone numbers, links or social media handles');
      },
    );
    it('allows prices and dates that are not phone numbers', async () => {
      expect(await errorsOf({ prompts: [answer('Spiti in Jan 2027, about 12000 rupees')] })).toEqual([]);
    });
  });

  describe('bio', () => {
    it('rejects contact details with a message of its own', async () => {
      const [error] = await validate(plainToInstance(UpdateMeDto, { bio: 'insta: asha.r' }));
      expect(error.property).toBe('bio');
      expect(Object.values(error.constraints ?? {})).toContain('Your bio cannot include phone numbers, links or social media handles');
    });
    it('still accepts a normal bio and an empty bio (clears it)', async () => {
      expect(await errorsOf({ bio: 'Loves the hills' })).toEqual([]);
      expect(await errorsOf({ bio: '' })).toEqual([]);
    });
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
