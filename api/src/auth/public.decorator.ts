import { SetMetadata } from '@nestjs/common';

export const IS_PUBLIC_KEY = 'isPublic';
// Every route needs a valid access token unless it carries this decorator.
export const Public = () => SetMetadata(IS_PUBLIC_KEY, true);
