// True when the text gives out contact details: a phone-like number, a link or handle, or a social app name.
// Shared by the demo-reply guard and the review comment guard.
// Year ranges (2019-2020) and dates (12-01-2024) are removed first so travel dates are not mistaken for phone numbers.
const withoutDates = (text: string) =>
  text
    .replace(/(?<!\d[\s-]*)\b(?:19|20)\d\d\s*[-–]\s*(?:(?:19|20)\d\d|\d\d)\b(?![\s-]*\d)/g, ' ')
    .replace(/(?<!\d[\s-]*)\b\d{1,2}[-/.]\d{1,2}[-/.](?:\d{4}|\d{2})\b(?![\s-]*\d)/g, ' '); // only a date with no digits around it, so "98-76-54-32-10" stays a phone

export const containsContactDetails = (text: string) =>
  /\d(?:[\s-]*\d){6}/.test(withoutDates(text)) || // a phone-like run of 7+ digits
  /@|http|www/i.test(text) ||
  /whats\s?app|\binsta(gram)?\b|telegram|snapchat|facebook/i.test(text);
