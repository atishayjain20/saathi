import { Injectable } from '@nestjs/common';
import { UsersService } from '../users/users.service';
import { OtpService } from './otp.service';
import { TokenService } from './token.service';

@Injectable()
export class AuthService {
  constructor(
    private readonly otp: OtpService,
    private readonly users: UsersService,
    private readonly tokens: TokenService,
  ) {}

  async verifyOtp(phone: string, code: string) {
    await this.otp.verify(phone, code);
    const found = await this.users.findOrCreateByPhone(phone);
    const user = { ...found.user, role: await this.users.syncAdminRole(found.user) };
    const tokens = await this.tokens.issue(user);
    return { ...tokens, user: await this.users.toView(user), isNewUser: found.isNewUser };
  }
}
