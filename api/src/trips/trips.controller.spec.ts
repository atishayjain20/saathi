import { IS_PUBLIC_KEY } from '../auth/public.decorator';
import { TripsController } from './trips.controller';

describe('share routes', () => {
  const proto = TripsController.prototype;
  const meta = (key: string, name: keyof TripsController) => Reflect.getMetadata(key, proto[name]);

  it('only browse/public and the shared card skip the login', () => {
    const names = Object.getOwnPropertyNames(proto).filter((name) => name !== 'constructor') as (keyof TripsController)[];
    expect(names.filter((name) => meta(IS_PUBLIC_KEY, name) === true).sort()).toEqual(['browsePublic', 'sharedPublic']);
  });

  it('the shared card allows 30 requests a minute and is never cached or indexed', () => {
    expect({ limit: meta('THROTTLER:LIMITdefault', 'sharedPublic'), ttl: meta('THROTTLER:TTLdefault', 'sharedPublic') }).toEqual({ limit: 30, ttl: 60_000 });
    expect(meta('__headers__', 'sharedPublic')).toEqual(
      expect.arrayContaining([
        { name: 'Cache-Control', value: 'no-store' },
        { name: 'X-Robots-Tag', value: 'noindex, nofollow' },
      ]),
    );
  });

  it('share answers 200 and stop-sharing answers 204', () => {
    expect(meta('__httpCode__', 'share')).toBe(200);
    expect(meta('__httpCode__', 'stopSharing')).toBe(204);
  });

  it('the shared routes are declared before the :id routes, so "shared" is never read as a trip id', () => {
    const routes = Object.getOwnPropertyNames(proto).filter((name) => name !== 'constructor');
    const path = (name: string) => Reflect.getMetadata('path', (proto as never)[name]) as string;
    const firstId = routes.findIndex((name) => path(name).startsWith(':id'));
    for (const name of ['sharedPublic', 'sharedMember']) expect(routes.indexOf(name)).toBeLessThan(firstId);
  });
});
