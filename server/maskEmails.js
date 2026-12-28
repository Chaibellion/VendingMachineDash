'use strict';

// Hides e-mail addresses in the bot's text, for the shipper (before anything is sent) and the
// dashboard (before anything is shown). One rule for both, so they can't drift apart.
//
// Bot 1.1.2 and later shorten an address themselves ("jo…@provider"), which still shows the
// first letters and the provider, so that form is hidden too.
//
// The text is cut into words first and each word is looked at once, so a very long line stays
// fast. "2.60GHz", "127.0.0.1" and a farm called "Me@Home" are left alone: the part after the @
// has to hold a dot followed by a letter, or be shortened itself.

const WORD_RE = /[^\s"<>()[\],;:=|]+/g;
const QUOTES = "'‘’`";

function maskWord(word) {
  const at = word.indexOf('@');
  if (at < 1) return word;
  let start = 0;
  while (start < at && QUOTES.includes(word[start])) start++;
  if (start === at) return word;
  const lastAt = word.lastIndexOf('@');
  const slash = word.indexOf('/', lastAt);
  let end = slash < 0 ? word.length : slash;
  while (end > lastAt && ('.!?' + QUOTES).includes(word[end - 1])) end--;
  const domain = word.slice(lastAt + 1, end);
  if (!/[\p{L}\p{N}-]\.\p{L}/u.test(domain) && !domain.includes('…')) return word;
  return `${word.slice(0, start)}<email>${word.slice(end)}`;
}

function maskEmails(text) {
  return text.includes('@') ? text.replace(WORD_RE, maskWord) : text;
}

module.exports = { maskEmails };
