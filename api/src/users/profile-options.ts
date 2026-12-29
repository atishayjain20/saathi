// Keys of the optional profile choices. The web mirrors them in web/src/labels.ts, so keep both in step.
export const INTERESTS = [
  'TREKKING',
  'FOOD',
  'PHOTOGRAPHY',
  'CULTURE_HISTORY',
  'BEACHES',
  'NIGHTLIFE',
  'SPIRITUAL',
  'ROAD_TRIPS',
  'WILDLIFE',
  'ADVENTURE_SPORTS',
  'FESTIVALS',
  'CAMPING',
] as const;
export const PROMPTS = [
  'DREAM_TRIP',
  'EVERY_TRIP',
  'NEVER_WITHOUT',
  'BEST_TRIP',
  'TRAVEL_BUDDY',
  'HIDDEN_GEM',
  'DISH_WORTH_IT',
  'PET_PEEVE',
  'ASK_ME',
] as const;
export const MAX_INTERESTS = 5;
export const MAX_PROMPTS = 3;
export const PROMPT_ANSWER_MAX = 150;
// Instagram rules: 1-30 of a-z 0-9 . _, not starting or ending with ".", no "..".
export const INSTAGRAM_HANDLE = /^(?!\.)(?!.*\.\.)(?!.*\.$)[a-z0-9._]{1,30}$/;
