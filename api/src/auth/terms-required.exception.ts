import { BadRequestException } from '@nestjs/common';

// The website reads the code to show the "accept the terms" step and then sends the same OTP code again.
export class TermsRequiredException extends BadRequestException {
  constructor() {
    super({ statusCode: 400, message: 'Accept the terms to continue', error: 'Bad Request', code: 'TERMS_REQUIRED' });
  }
}
