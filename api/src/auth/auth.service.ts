import { Injectable } from '@nestjs/common';
import { UsersService } from '../users/users.service';
import { OtpService } from './otp.service';
import { TermsRequiredException } from './terms-required.exception';
import { TokenService } from './token.service';

@Injectable()
export class AuthService {
  constructor(
    private readonly otp: OtpService,
    private readonly users: UsersService,
    private readonly tokens: TokenService,
  ) {}

  async verifyOtp(phone: string, code: string, acceptTerms?: boolean) {
    // Checked once the code is proven right, before it is used up: the client can retry with acceptTerms and the same code.
    // Before the code is right, nobody learns whether the phone has an account.
    await this.otp.verify(phone, code, async () => {
      if (await this.users.isRegistered(phone)) return;
      // Before the terms check, so a refused number does not get the terms step and the code is not used up.
      await this.users.assertCanCreateAccount(phone);
      if (acceptTerms !== true) throw new TermsRequiredException();
    });
    const found = await this.users.findOrCreateByPhone(phone, acceptTerms);
    const user = { ...found.user, role: await this.users.syncAdminRole(found.user) };
    const tokens = await this.tokens.issue(user);
    return { ...tokens, user: await this.users.toView(user), isNewUser: found.isNewUser };
  }
}
