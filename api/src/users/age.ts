// dob is a YYYY-MM-DD string. Compared in UTC so the result does not depend on the server timezone.
export function isAtLeast18(dob: string, today = new Date()) {
  const [year, month, day] = dob.split('-').map(Number);
  const eighteenthBirthday = Date.UTC(year + 18, month - 1, day);
  const startOfToday = Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate());
  return eighteenthBirthday <= startOfToday;
}

export function ageOn(dob: Date, today = new Date()) {
  const years = today.getUTCFullYear() - dob.getUTCFullYear();
  const hadBirthday =
    today.getUTCMonth() > dob.getUTCMonth() ||
    (today.getUTCMonth() === dob.getUTCMonth() && today.getUTCDate() >= dob.getUTCDate());
  return hadBirthday ? years : years - 1;
}
