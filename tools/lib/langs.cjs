'use strict';
// The UI languages EEM can ship, shared by tools/gen_i18n.cjs (fn_tr, fn_langList) and
// tools/gen_dock.cjs (addon/stringtable.xml).
//
// A language is shipped when i18n/strings.json has its table (a top-level "xx" object) and its
// native name ("lang.xx"). This file only says how Arma names it and how it counts:
//   game    the name Arma's `language` command returns, which is also the stringtable.xml tag
//   plural  "one": singular only for 1 (English, German...); "fr": singular for 0 and 1;
//           "none": no plural form (Japanese, Korean, Chinese)
// Every Arma 3 language is listed already, so adding one is: its table in strings.json, its
// "lang.xx" name, and nothing here.
const ARMA = {
  en: { game: 'English', plural: 'one' },
  fr: { game: 'French', plural: 'fr' },
  de: { game: 'German', plural: 'one' },
  it: { game: 'Italian', plural: 'one' },
  es: { game: 'Spanish', plural: 'one' },
  pt: { game: 'Portuguese', plural: 'fr' },
  cs: { game: 'Czech', plural: 'one' },
  pl: { game: 'Polish', plural: 'one' },
  ru: { game: 'Russian', plural: 'one' },
  tr: { game: 'Turkish', plural: 'one' },
  ja: { game: 'Japanese', plural: 'none' },
  ko: { game: 'Korean', plural: 'none' },
  zh: { game: 'Chinesesimp', plural: 'none' }
};

/** The shipped languages of a parsed strings.json, English first, in file order. */
function shipped(src) {
  const out = Object.keys(src).filter((k) => /^[a-z]{2}$/.test(k) && src[k] && typeof src[k] === 'object');
  for (const l of out) {
    if (!ARMA[l]) throw new Error(`langs: "${l}" is not an Arma language (tools/lib/langs.cjs)`);
    if (typeof src['lang.' + l] !== 'string' || !src['lang.' + l]) throw new Error(`langs: i18n/strings.json has no native name "lang.${l}"`);
  }
  if (out[0] !== 'en') throw new Error('langs: the English table must come first in i18n/strings.json');
  return out;
}

module.exports = { ARMA, shipped };
