// Strings, not a database enum, so the list can change without a migration. The stored value is the key.
// No left/right poses: the front-camera preview is mirrored. The hand stays beside the face, never over it.
export const SELFIE_POSES = {
  TWO_FINGERS: 'Show two fingers beside your face',
  THREE_FINGERS: 'Show three fingers beside your face',
  THUMBS_UP: 'Give a thumbs up beside your face',
  OPEN_PALM: 'Hold up an open hand beside your face',
  POINT_UP: 'Point one finger up beside your face',
  TOUCH_EAR: 'Touch one ear, keeping your face uncovered',
} as const;

export type SelfiePose = keyof typeof SELFIE_POSES;

// Text for a stored pose key; a key dropped from the list later still shows as itself.
export const selfiePoseText = (pose: string) => (SELFIE_POSES as Record<string, string>)[pose] ?? pose;
