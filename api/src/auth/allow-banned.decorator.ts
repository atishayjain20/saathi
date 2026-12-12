import { SetMetadata } from '@nestjs/common';

export const ALLOW_BANNED_KEY = 'allowBanned';

// For routes a banned user must still reach (deleting their own account). The ban itself stays enforced everywhere else.
export const AllowBanned = () => SetMetadata(ALLOW_BANNED_KEY, true);
