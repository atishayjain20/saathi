import { distanceKm, haversineKm, nearbyCityIds, NEARBY_KM } from './nearby';

// The same coordinates as the seed list.
const MANALI = { id: 1, lat: 32.2396, lng: 77.1887 };
const KULLU = { id: 2, lat: 31.9592, lng: 77.1089 };
const KASOL = { id: 3, lat: 32.01, lng: 77.315 };
const SHIMLA = { id: 4, lat: 31.1048, lng: 77.1734 };
const NO_COORDINATES = { id: 5, lat: null, lng: null };
const CITIES = [MANALI, KULLU, KASOL, SHIMLA, NO_COORDINATES];

describe('haversineKm', () => {
  it('is 0 between a point and itself', () => {
    expect(haversineKm(MANALI, MANALI)).toBe(0);
  });

  it('is the straight-line distance over the earth: Delhi to Mumbai is about 1150 km', () => {
    const km = haversineKm({ lat: 28.6139, lng: 77.209 }, { lat: 19.076, lng: 72.8777 });
    expect(km).toBeGreaterThan(1140);
    expect(km).toBeLessThan(1160);
  });

  it('is one degree of latitude, about 111.2 km, on a meridian', () => {
    expect(haversineKm({ lat: 10, lng: 77 }, { lat: 11, lng: 77 })).toBeCloseTo(111.19, 1);
  });

  it('is the same from both sides', () => {
    expect(haversineKm(MANALI, KASOL)).toBe(haversineKm(KASOL, MANALI));
  });

  it('shrinks east-west with latitude: one degree of longitude is shorter at 32 degrees north than at the equator', () => {
    expect(haversineKm({ lat: 32, lng: 77 }, { lat: 32, lng: 78 })).toBeCloseTo(94.3, 0);
    expect(haversineKm({ lat: 0, lng: 77 }, { lat: 0, lng: 78 })).toBeCloseTo(111.19, 1);
  });
});

describe('distanceKm', () => {
  it('is the haversine distance of two cities', () => {
    expect(distanceKm(MANALI, KULLU)).toBeCloseTo(32.1, 0);
    expect(distanceKm(MANALI, KASOL)).toBeCloseTo(28.2, 0);
  });

  it('is null when either city has no coordinates', () => {
    expect(distanceKm(MANALI, NO_COORDINATES)).toBeNull();
    expect(distanceKm(NO_COORDINATES, MANALI)).toBeNull();
  });
});

describe('nearbyCityIds', () => {
  it('is within 50 km of Manali: Kullu and Kasol in, Shimla (about 120 km) out', () => {
    expect(NEARBY_KM).toBe(50);
    expect(distanceKm(MANALI, SHIMLA)).toBeGreaterThan(100);
    expect(nearbyCityIds(CITIES, MANALI.id).sort()).toEqual([KULLU.id, KASOL.id]);
  });

  it('does not list the city itself', () => {
    expect(nearbyCityIds(CITIES, MANALI.id)).not.toContain(MANALI.id);
  });

  it('is symmetric: if Kasol is near Manali, Manali is near Kasol', () => {
    expect(nearbyCityIds(CITIES, KASOL.id)).toContain(MANALI.id);
    expect(nearbyCityIds(CITIES, KULLU.id)).toContain(MANALI.id);
    expect(nearbyCityIds(CITIES, KULLU.id)).toContain(KASOL.id);
  });

  it('is empty for a city without coordinates, and never lists one', () => {
    expect(nearbyCityIds(CITIES, NO_COORDINATES.id)).toEqual([]);
    expect(nearbyCityIds(CITIES, MANALI.id)).not.toContain(NO_COORDINATES.id);
  });

  it('is empty for an unknown city id', () => {
    expect(nearbyCityIds(CITIES, 999)).toEqual([]);
  });

  it('includes a city just inside 50 km and leaves out one just beyond it', () => {
    // One degree of latitude is 111.195 km.
    const origin = { id: 10, lat: 0, lng: 0 };
    const inside = { id: 11, lat: 49.9 / 111.195, lng: 0 };
    const beyond = { id: 12, lat: 50.1 / 111.195, lng: 0 };
    expect(nearbyCityIds([origin, inside, beyond], origin.id)).toEqual([inside.id]);
  });
});
