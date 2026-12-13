import { ForbiddenException } from '@nestjs/common';

// The website shows this text as it is, so the user knows to contact support; it does not say how many accounts the number had.
export class AccountLimitException extends ForbiddenException {
  constructor() {
    super({
      statusCode: 403,
      message: 'We could not create an account for this number. Please contact support.',
      error: 'Forbidden',
      code: 'ACCOUNT_LIMIT',
    });
  }
}
