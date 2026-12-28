import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { RequestOtpDto } from './dto';

const accepts = (phone: string) => validateSync(plainToInstance(RequestOtpDto, { phone })).length === 0;

describe('RequestOtpDto phone', () => {
  it('accepts an Indian mobile starting with 6-9', () => expect(accepts('+919119334159')).toBe(true));

  // Demo travellers use +915 phones and are auto-matched (trips.service.ts), so no real login may ever use one.
  it('rejects +915 demo phones', () => expect(accepts('+915000000001')).toBe(false));
});
