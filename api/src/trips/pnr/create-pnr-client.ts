import { FakePnrClient } from './fake-pnr-client';
import { PnrClient } from './pnr-client';
import { RailRadarPnrClient } from './railradar-pnr-client';

// Tests always get the fake (no network, even with a key). A key means RailRadar. Without a key, development gets the fake, and production gets none (the feature is off).
// Render's trial deploy runs with NODE_ENV=development, and the fake would hand real users made-up trains, so there a missing key also means off.
export function createPnrClient(env: Record<string, string | undefined>): PnrClient | null {
  if (env.NODE_ENV === 'test') return new FakePnrClient();
  if (env.RAILRADAR_API_KEY) return new RailRadarPnrClient({ apiKey: env.RAILRADAR_API_KEY });
  return env.NODE_ENV === 'development' && !env.RENDER ? new FakePnrClient() : null;
}
