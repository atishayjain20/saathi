// "Nearby destinations" (founder decision, 2026-12-30): a trip also meets trips to places within 50 km, straight-line.
export const NEARBY_KM = 50;

export type CityPoint = { id: number; lat: number | null; lng: number | null };

const EARTH_RADIUS_KM = 6371;
const rad = (degrees: number) => (degrees * Math.PI) / 180;

// Great-circle distance between two points, in km.
export const haversineKm = (a: { lat: number; lng: number }, b: { lat: number; lng: number }) => {
  const h = Math.sin(rad(b.lat - a.lat) / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(rad(b.lng - a.lng) / 2) ** 2;
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.sqrt(h));
};

// Null when either city has no coordinates: such a city has no nearby cities.
export const distanceKm = (a: CityPoint, b: CityPoint) =>
  a.lat === null || a.lng === null || b.lat === null || b.lng === null ? null : haversineKm({ lat: a.lat, lng: a.lng }, { lat: b.lat, lng: b.lng });

// The other cities within NEARBY_KM of `cityId`. The rule is symmetric, because the distance is.
export const nearbyCityIds = (cities: CityPoint[], cityId: number) => {
  const origin = cities.find((city) => city.id === cityId);
  if (!origin) return [];
  return cities.filter((city) => city.id !== cityId && (distanceKm(origin, city) ?? Infinity) <= NEARBY_KM).map((city) => city.id);
};
