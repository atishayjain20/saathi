import { SetMetadata } from '@nestjs/common';

export const ADMIN_ONLY_KEY = 'adminOnly';
// The route (or whole controller) is for admins; everyone else gets 403.
export const AdminOnly = () => SetMetadata(ADMIN_ONLY_KEY, true);
