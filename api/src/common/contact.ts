// True when the text gives out contact details: a phone-like number, a link or handle, or a social app name.
// Shared by the demo-reply guard and the review comment guard.
export const containsContactDetails = (text: string) =>
  /\d(?:[\s-]*\d){6}/.test(text) || // a phone-like run of 7+ digits; dates and prices pass
  /@|http|www/i.test(text) ||
  /whats\s?app|\binsta(gram)?\b|telegram|snapchat|facebook/i.test(text);
