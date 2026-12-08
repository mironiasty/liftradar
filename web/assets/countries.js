// Each country's page, by language: liftradar.eu/austria, /de/oesterreich, /fr/autriche… (DEVELOPMENT.md "Country pages").
// The pages link to them (countryPagePath in pages.js); scripts/countries.mjs reads this file to build them, so it
// holds only this one value. A country without its line here has no page: add one with the country.
/** @type {Record<string, Record<string, string>>} */
export const COUNTRY_SLUGS = {
  ad: { en: "andorra", cs: "andorra", de: "andorra", fr: "andorre", it: "andorra", pl: "andora" },
  at: { en: "austria", cs: "rakousko", de: "oesterreich", fr: "autriche", it: "austria", pl: "austria" },
  bg: { en: "bulgaria", cs: "bulharsko", de: "bulgarien", fr: "bulgarie", it: "bulgaria", pl: "bulgaria" },
  ch: { en: "switzerland", cs: "svycarsko", de: "schweiz", fr: "suisse", it: "svizzera", pl: "szwajcaria" },
  cz: { en: "czechia", cs: "cesko", de: "tschechien", fr: "tchequie", it: "cechia", pl: "czechy" },
  de: { en: "germany", cs: "nemecko", de: "deutschland", fr: "allemagne", it: "germania", pl: "niemcy" },
  es: { en: "spain", cs: "spanelsko", de: "spanien", fr: "espagne", it: "spagna", pl: "hiszpania" },
  fi: { en: "finland", cs: "finsko", de: "finnland", fr: "finlande", it: "finlandia", pl: "finlandia" },
  fr: { en: "france", cs: "francie", de: "frankreich", fr: "france", it: "francia", pl: "francja" },
  gr: { en: "greece", cs: "recko", de: "griechenland", fr: "grece", it: "grecia", pl: "grecja" },
  it: { en: "italy", cs: "italie", de: "italien", fr: "italie", it: "italia", pl: "wlochy" },
  no: { en: "norway", cs: "norsko", de: "norwegen", fr: "norvege", it: "norvegia", pl: "norwegia" },
  pl: { en: "poland", cs: "polsko", de: "polen", fr: "pologne", it: "polonia", pl: "polska" },
  ro: { en: "romania", cs: "rumunsko", de: "rumaenien", fr: "roumanie", it: "romania", pl: "rumunia" },
  se: { en: "sweden", cs: "svedsko", de: "schweden", fr: "suede", it: "svezia", pl: "szwecja" },
  si: { en: "slovenia", cs: "slovinsko", de: "slowenien", fr: "slovenie", it: "slovenia", pl: "slowenia" },
  sk: { en: "slovakia", cs: "slovensko", de: "slowakei", fr: "slovaquie", it: "slovacchia", pl: "slowacja" },
};
