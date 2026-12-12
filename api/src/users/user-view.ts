export const maskIdLast4 = (last4: string) => `XXXX-XXXX-${last4.toUpperCase()}`;

// Safety rule: every user has a face photo and at least one language before they can be verified.
export const isProfileComplete = (user: {
  name: string | null;
  dob: Date | null;
  gender: string | null;
  homeCityId: number | null;
  photoKey: string | null;
  languages: string[];
}) => Boolean(user.name && user.dob && user.gender && user.homeCityId && user.photoKey && user.languages.length > 0);
