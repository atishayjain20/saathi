import { ForbiddenException } from '@nestjs/common';

// Every 403 caused by a ban carries this code, so the website can show the suspended screen.
export class AccountSuspendedException extends ForbiddenException {
  constructor() {
    super({ statusCode: 403, message: 'Your account has been suspended', error: 'Forbidden', code: 'ACCOUNT_SUSPENDED' });
  }
}
