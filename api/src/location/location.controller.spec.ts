import { ConfigService } from '@nestjs/config';
import { IS_PUBLIC_KEY } from '../auth/public.decorator';
import { LocationConfigController, LocationController, LocationEnabledGuard } from './location.controller';

const config = (value?: string) => ({ get: (key: string) => (key === 'LIVE_LOCATION_ENABLED' ? value : undefined) }) as unknown as ConfigService;

describe('the feature flag', () => {
  it.each([undefined, '', 'false', 'TRUE', '1'])('%j is off: the guard answers 404 and config says enabled false', (value) => {
    expect(() => new LocationEnabledGuard(config(value)).canActivate()).toThrow(expect.objectContaining({ status: 404 }));
    expect(new LocationConfigController(config(value)).get()).toEqual({ enabled: false });
  });

  it('"true" is on', () => {
    expect(new LocationEnabledGuard(config('true')).canActivate()).toBe(true);
    expect(new LocationConfigController(config('true')).get()).toEqual({ enabled: true });
  });

  it('guards every route of the main controller, and the config route sits on its own controller without the guard', () => {
    expect(Reflect.getMetadata('__guards__', LocationController)).toEqual([LocationEnabledGuard]);
    expect(Reflect.getMetadata('__guards__', LocationConfigController)).toBeUndefined();
  });
});

describe('route protection', () => {
  const proto = LocationController.prototype;
  const meta = (key: string, name: keyof LocationController) => Reflect.getMetadata(key, proto[name]);

  it('only the device and the family page skip the login: points, end and link', () => {
    const open = (['start', 'mine', 'link', 'list', 'stop', 'point', 'end'] as const).filter((name) => meta(IS_PUBLIC_KEY, name) === true);
    expect(open).toEqual(['link', 'point', 'end']);
  });

  it('the public routes allow 30 requests a minute', () => {
    for (const name of ['link', 'point', 'end'] as const) {
      expect({ name, limit: meta('THROTTLER:LIMITdefault', name), ttl: meta('THROTTLER:TTLdefault', name) }).toEqual({ name, limit: 30, ttl: 60_000 });
    }
  });

  it('the family page is never cached and never indexed', () => {
    const headers = meta('__headers__', 'link');
    expect(headers).toHaveLength(2);
    expect(headers).toEqual(expect.arrayContaining([{ name: 'Cache-Control', value: 'no-store' }, { name: 'X-Robots-Tag', value: 'noindex, nofollow' }]));
  });
});
