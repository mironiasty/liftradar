// finder.html: the resorts we follow ranked for a trip, by when and how long it is, who skis, where, and what matters
// most (DEVELOPMENT.md "Resort finder"). A draft, drawn in the browser only: json/index.json, json/groups.json and
// the ski tiles' elevations.json for the resorts' slopes, then the forecast of the best few, when the trip is last
// minute or starts within the forecast's days. Each criterion scores 0 to 1; a resort's score is their mean, weighed
// by what the visitor asked for.

const page = /** @type {HTMLElement} */ (document.getElementById("page"));

/**
 * The ski tiles' elevations of a resort's downhill runs (ski/v1/elevations.json, DEVELOPMENT.md "Ski tiles").
 * @typedef {{
 *   median: number, km: number, km_by_band: Record<string, number>, km_by_aspect?: Record<string, number>,
 *   gradient?: { median: number, p90: number, km_by_band: Record<string, number> },
 *   gradient_by_difficulty?: Record<string, { median: number, p90: number, km: number }>
 * }} Runs
 * @typedef {{ bottom?: number[], top?: number[], runs?: Runs }} Elevations
 * @typedef {{ name: string, km: number, members: number }} Linked
 * @typedef {{ r: IndexResort, e: Elevations | undefined, km: number | null, linked: Linked | null }} Candidate
 * @typedef {{ score: number | null, why?: string }} Part
 * @typedef {{ tempC: number | null, gusts: number | null, rainMm: number | null, sunHours: number | null }} Mild
 * @typedef {{
 *   start: string, end: string, snowCm: number, sunHours: number | null, gusts: number, top: number, mild: Mild
 * }} Weather
 * @typedef {{ c: Candidate, score: number, parts: Record<string, Part>, unknown: boolean, weather?: Weather }} Ranked
 * @typedef {{
 *   soon: boolean, from: string, days: number, levels: string[], countries: string[], regions: string[],
 *   weights: Record<string, number>, size: string, kids: boolean, weekend: boolean, open: boolean
 * }} Trip
 */

// What a priority's choice weighs: doesn't matter, matters, very important.
const WEIGHTS = [0, 1, 2.5];
const DEFAULT_WEIGHTS = { snow: 1, powder: 1, sun: 0 };
// The size the visitor wants: a cozy resort, enough for the trip (the default), or a big one. It weighs 1, and 1.5 when
// chosen, which is a wish of its own.
const SIZE_WEIGHT = { small: 1.5, any: 1, big: 1.5 };
// With kids: away from high resorts, and in mild weather, when the forecast is read.
const HIGH_WEIGHT = 1.5;
const MILD_WEIGHT = 1.5;
// The criteria the visitor doesn't weigh: how well the slopes suit who skis, and, close to the trip, what's open
// and the forecast, which a last-minute trip is chosen by.
const LEVEL_WEIGHT = 1.5;
// What is open now weighs most for a trip that starts within two days, less for one later in the week.
const NOW_WEIGHT = { soon: 2, week: 1 };
// The wind counts for everyone, once the forecast is read: a little, so it only tips the scale.
const WIND_WEIGHT = 1;
// A criterion without data counts as a little under average, so a resort isn't ranked high on what we don't know.
const UNKNOWN = 0.4;
// The km of slopes a trip of so many days wants, so as not to ski the same runs over and over.
// 20 km for a day, 50 for two or three, 100 for four and more.
const sizeNeeded = (/** @type {number} */ days) => (days <= 1 ? 20 : days <= 3 ? 50 : 100);
// The longest range of dates.
const MAX_DAYS = 14;
// How many of the best get their forecast read, and how many are shown.
// All of them, when the places chosen leave no more than ALL_FORECASTS (a region or two, a small country).
const FORECAST_FOR = { lastMinute: 100, date: 60 };
const ALL_FORECASTS = 150;
// The forecast's days, today among them.
const FORECAST_DAYS = 14;
// The season the resort announced: how much of the trip it covers weighs a lot, and a resort closed on all the trip's
// days is left out.
const SEASON_WEIGHT = 2;
const SHOWN = 20;

const CRITERIA = {
  level: t("Slopes for you"),
  snow: t("Sure snow"),
  size: t("Size"),
  sun: t("Sunshine"),
  powder: t("Fresh snow"),
  wind: t("Wind"),
  now: t("Open now"),
  season: t("Season"),
  high: t("Not too high"),
  mild: t("Weather for kids"),
};

// --- helpers ------------------------------------------------------------------------------------------------------

const clamp = (/** @type {number} */ v) => Math.max(0, Math.min(1, v));
const sum = (/** @type {Record<string, number> | undefined} */ o, /** @type {string[]} */ keys) =>
  keys.reduce((total, key) => total + (o?.[key] ?? 0), 0);
const all = (/** @type {Record<string, number> | undefined} */ o) => Object.values(o ?? {}).reduce((a, b) => a + b, 0);
const number = (/** @type {number} */ n) => n.toLocaleString(DATE_LOCALE, { maximumFractionDigits: 0 });

/** A day as yyyy-mm-dd, in the visitor's time. @param {Date} d */
const isoDay = (d) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const today = () => isoDay(new Date());
/** @param {string} day @param {number} n */
const addDays = (day, n) => {
  const d = new Date(`${day}T12:00:00`);
  d.setDate(d.getDate() + n);
  return isoDay(d);
};
/** Days from one day to another. @param {string} a @param {string} b */
const daysBetween = (a, b) => Math.round((Date.parse(`${b}T12:00:00`) - Date.parse(`${a}T12:00:00`)) / 864e5);
/** Days from today to the day. @param {string} day */
const daysAhead = (day) => Math.round((Date.parse(`${day}T12:00:00`) - Date.parse(`${today()}T12:00:00`)) / 864e5);
/** A day as "Sat 12 Dec". @param {string} day */
const dayName = (day) =>
  dateFormat(DATE_LOCALE, { weekday: "short", day: "numeric", month: "short" }).format(new Date(`${day}T12:00:00`));

/** A trip's days: "Sat 12 Dec", or "Sat 12 Dec – Mon 14 Dec". @param {{ start: string, end: string }} w */
const daysName = (w) => (w.end > w.start ? `${dayName(w.start)} – ${dayName(w.end)}` : dayName(w.start));

/** The next Saturday, or today on a Saturday. */
function nextSaturday() {
  const d = new Date();
  d.setDate(d.getDate() + ((6 - d.getDay() + 7) % 7));
  return isoDay(d);
}
// The nearest weekend, as its first day and how many days of it are left: Saturday and Sunday; on a Sunday, today.
/** @returns {[string, number]} */
function nearestWeekend() {
  return new Date().getDay() === 0 ? [today(), 1] : [nextSaturday(), 2];
}

// --- the data -----------------------------------------------------------------------------------------------------

/** @param {string} url */
async function json(url) {
  const response = await fetch(url);
  return response.ok ? response.json() : null;
}

/** @type {Map<string, Promise<Resort | null>>} */
const resorts = new Map();
// A resort's own file, for the season it announced (index.json doesn't have it).
/** @param {IndexResort} r */
function resortOf(r) {
  const key = resortKey(r);
  if (!resorts.has(key))
    resorts.set(
      key,
      json(resortPath(r)).catch(() => null),
    );
  return /** @type {Promise<Resort | null>} */ (resorts.get(key));
}

/** @type {Map<string, Promise<ResortWeather | null>>} */
const forecasts = new Map();
/** @param {IndexResort} r */
function forecastOf(r) {
  const key = resortKey(r);
  if (!forecasts.has(key))
    forecasts.set(
      key,
      json(weatherPath(r)).catch(() => null),
    );
  return /** @type {Promise<ResortWeather | null>} */ (forecasts.get(key));
}

// Each resort with its slopes on the map and, for a member of a linked ski area, the whole area's size: a week in
// Les 3 Vallées is a week on all of its slopes.
/** @param {Index} index @param {Record<string, Elevations>} elevations @param {Groups["groups"]} groups */
function candidates(index, elevations, groups) {
  const byKey = new Map(index.resorts.map((r) => [resortKey(r), r]));
  /** @param {IndexResort} r */
  const kmOf = (r) => r.slopes?.total_km ?? elevations[resortKey(r)]?.runs?.km ?? null;
  /** @type {Map<string, Linked>} */
  const linked = new Map();
  for (const group of Object.values(groups)) {
    if (group.kind !== "linked") continue;
    const members = group.members.map((key) => byKey.get(key)).filter(present);
    const area = {
      name: group.name,
      km: members.reduce((total, r) => total + (kmOf(r) ?? 0), 0),
      members: members.length,
    };
    for (const r of members) linked.set(resortKey(r), area);
  }
  return index.resorts.map((r) => ({
    r,
    e: elevations[resortKey(r)],
    km: kmOf(r),
    linked: linked.get(resortKey(r)) ?? null,
  }));
}

// --- the criteria -------------------------------------------------------------------------------------------------

// The snow line: the height above which the snow is sure, by latitude (1500 m in the middle of the Alps, at 46°;
// 100 m lower for each degree north, so 1200 m in the Tatras, 300 m at the least in Scandinavia; higher to the south,
// 1850 m in the Pyrenees, 2400 m in the Sierra Nevada), and by month: as it is in January and February, higher
// towards the ends of the season (150 m in December and March, 450 m in November and April, 800 m in October and
// May).
/** @type {Record<number, number>} */
const SEASON_LINE = {
  1: 0,
  2: 0,
  3: 150,
  4: 450,
  5: 800,
  6: 1000,
  7: 1000,
  8: 1000,
  9: 1000,
  10: 800,
  11: 450,
  12: 150,
};
/** @param {IndexResort} r @param {number} month */
function snowLine(r, month) {
  const lat = r.location?.lat ?? 46;
  const line = Math.max(300, Math.min(2600, 1500 - 100 * (lat - 46)));
  return 50 * Math.round(line / 50) + SEASON_LINE[month];
}
// The km of runs above a height, from the 500 m bands: a band the line crosses counts for its part above it.
/** @param {Record<string, number>} bands @param {number} line */
function kmAbove(bands, line) {
  let km = 0;
  for (const [band, value] of Object.entries(bands)) {
    const low = Number(band);
    km += value * clamp((low + 500 - line) / 500);
  }
  return km;
}

// Sure snow: how much of the slopes lie high, as a share and in km (a big area with a third of it high still has
// more to ski on good snow than a small one all high; 60 km is the most), more so at the ends of the season, when
// north-facing slopes keep their snow too; close to the trip, the snow there is now counts as much.
/** @param {Candidate} c @param {Trip} trip @returns {Part} */
function snow(c, trip) {
  const runs = c.e?.runs;
  const month = Number(trip.from.slice(5, 7));
  const edge = SEASON_LINE[month] >= 450;
  const line = snowLine(c.r, month);
  /** @type {string[]} */
  const why = [];
  let score = /** @type {number | null} */ (null);
  if (runs?.km) {
    const highKm = kmAbove(runs.km_by_band, line);
    const high = highKm / runs.km;
    score = 0.35 * high + 0.35 * clamp(highKm / 60) + 0.3 * clamp((runs.median - line + 500) / 1500);
    why.push(
      t("{km} km of slopes above {line} m ({share}%)", { km: number(highKm), line, share: Math.round(100 * high) }),
    );
    const aspects = runs.km_by_aspect;
    if (edge && aspects && all(aspects)) {
      const north = (sum(aspects, ["n"]) + 0.5 * sum(aspects, ["ne", "nw"])) / all(aspects);
      score = 0.8 * score + 0.2 * clamp(north / 0.5);
      if (north >= 0.4) why.push(t("mostly north-facing"));
    }
  }
  const cm = c.r.snow.mountain_cm;
  if (daysAhead(trip.from) <= 14 && present(cm)) {
    score = score === null ? clamp(cm / 120) : 0.5 * score + 0.5 * clamp(cm / 120);
    why.push(t("{cm} cm of snow now", { cm }));
  }
  return { score, why: why.join(", ") };
}

// Size, the whole linked area's for one of its members. Enough for the trip (any): the km of slopes the trip's length
// wants, then a little more for more. Big: the more the better, 10 km none of it, 100 km two thirds, 300 km all.
// Cozy (small): up to 40 km, though not a single slope (5 km is half of it), then less, none from 150 km.
/** @param {Candidate} c @param {Trip} trip @returns {Part} */
function size(c, trip) {
  const km = c.linked?.km || c.km;
  if (!km) return { score: null };
  const why = c.linked
    ? t("{km} km in {name}", { km: number(km), name: c.linked.name })
    : t("{km} km of slopes", { km: number(km) });
  if (trip.size === "big") return { score: clamp(Math.log(km / 10) / Math.log(30)), why };
  if (trip.size === "small")
    return { score: km <= 40 ? Math.min(1, 0.5 + km / 10 / 2) : clamp(1 - (km - 40) / 110), why };
  const need = sizeNeeded(trip.days);
  return { score: 0.8 * Math.min(1, km / need) + 0.2 * Math.min(1, km / (3 * need)), why };
}

// Sunshine: the hours of sun forecast for the trip, when it's read, and a little the share of slopes facing south;
// further ahead, only that share.
/** @param {Candidate} c @param {number | null} sunHours @returns {Part} */
function sun(c, sunHours) {
  const aspects = c.e?.runs?.km_by_aspect;
  const south =
    aspects && all(aspects) ? (sum(aspects, ["s"]) + 0.5 * sum(aspects, ["se", "sw"])) / all(aspects) : null;
  const facing = south === null ? null : clamp(south / 0.5);
  const forecast = sunHours === null ? null : clamp(sunHours / 8);
  const score = forecast !== null && facing !== null ? 0.75 * forecast + 0.25 * facing : (forecast ?? facing ?? null);
  if (score === null) return { score: null };
  const why = [
    sunHours !== null ? t("{hours} h of sun a day", { hours: number(sunHours) }) : "",
    south !== null && south >= 0.35 ? t("{share}% facing south", { share: Math.round(100 * south) }) : "",
  ];
  return { score, why: why.filter(Boolean).join(", ") };
}

// How well the slopes suit one level, from the map's km of each difficulty and how steep they are.
/** @param {Runs} runs @param {string} level */
function levelFit(runs, level) {
  const gbd = runs.gradient_by_difficulty ?? {};
  /** @param {string[]} difficulties */
  const km = (...difficulties) => difficulties.reduce((total, d) => total + (gbd[d]?.km ?? 0), 0);
  const steep = runs.gradient?.km_by_band ?? {};
  switch (level) {
    case "beginner": {
      const p90 = gbd.easy?.p90;
      const gentle = present(p90) ? clamp((40 - p90) / 15) : 0.5;
      return 0.6 * Math.min(1, km("novice", "easy") / 15) + 0.4 * gentle;
    }
    case "intermediate":
      return 0.7 * Math.min(1, km("intermediate") / 25) + 0.3 * Math.min(1, km("easy") / 15);
    case "advanced":
      return 0.6 * Math.min(1, km("advanced", "expert") / 12) + 0.4 * Math.min(1, sum(steep, ["25", "40"]) / 15);
    default:
      return (
        0.4 * Math.min(1, km("advanced", "expert", "freeride", "extreme") / 15) +
        0.6 * Math.min(1, (steep["40"] ?? 0) / 4)
      );
  }
}

const LEVEL_NAMES = /** @type {Record<string, string>} */ ({
  beginner: t("beginners"),
  intermediate: t("intermediates"),
  advanced: t("advanced skiers"),
  expert: t("experts"),
});

// Slopes for you: a mixed group needs a resort that suits each of them, so the level it suits least counts.
/** @param {Candidate} c @param {Trip} trip @returns {Part} */
function level(c, trip) {
  const runs = c.e?.runs;
  if (!runs?.gradient_by_difficulty || !trip.levels.length) return { score: null };
  const fits = trip.levels.map((l) => /** @type {[string, number]} */ ([l, levelFit(runs, l)]));
  const [worst, score] = fits.reduce((a, b) => (b[1] < a[1] ? b : a));
  const gbd = runs.gradient_by_difficulty;
  const easy = (gbd.novice?.km ?? 0) + (gbd.easy?.km ?? 0);
  const hard = (gbd.advanced?.km ?? 0) + (gbd.expert?.km ?? 0);
  const why = [
    t("{km} km easy", { km: number(easy) }),
    t("{km} km intermediate", { km: number(gbd.intermediate?.km ?? 0) }),
    t("{km} km difficult", { km: number(hard) }),
  ].join(", ");
  return {
    score,
    why: fits.length > 1 && score < 0.6 ? `${why}; ${t("least for {who}", { who: LEVEL_NAMES[worst] })}` : why,
  };
}

// Not too high, for a trip with kids: high up it's cold and windy, and on glaciers and the slopes under them it's no
// place for them. By the share of the runs' km above 2500 m: up to 20% is fine, 60% none of it; and the share above
// 3000 m, half as much again for each 10% (glaciers, mostly).
/** @param {Candidate} c @returns {Part} */
function high(c) {
  const runs = c.e?.runs;
  if (!runs?.km) return { score: null };
  const above2500 = kmAbove(runs.km_by_band, 2500) / runs.km;
  const above3000 = kmAbove(runs.km_by_band, 3000) / runs.km;
  const risk = clamp((above2500 - 0.2) / 0.4) + 0.5 * clamp(above3000 / 0.2);
  const why = [
    t("{share}% of slopes above 2500 m", { share: Math.round(100 * above2500) }),
    above3000 >= 0.05 ? t("{share}% above 3000 m", { share: Math.round(100 * above3000) }) : "",
  ];
  return { score: 1 - clamp(risk), why: why.filter(Boolean).join(", ") };
}

// Weather for kids: mild days, from the forecast: warm enough by day (the mean of the highest temperatures at the
// bottom and the top: -2 °C is fine, -12 °C none of it), little wind (the mean of the days' strongest gusts at the
// top: 30 km/h is fine, 70 km/h none of it), dry (10 mm of rain or snow a day is none of it), and some sun (6 h).
/** @param {Weather} w @returns {Part} */
function mild(w) {
  const { tempC, gusts, rainMm, sunHours } = w.mild;
  const scored = /** @type {[number, number | null][]} */ ([
    [0.35, tempC === null ? null : clamp((tempC + 12) / 10)],
    [0.25, gusts === null ? null : clamp(1 - (gusts - 30) / 40)],
    [0.25, rainMm === null ? null : clamp(1 - rainMm / 10)],
    [0.15, sunHours === null ? null : clamp(sunHours / 6)],
  ]);
  const weight = scored.reduce((total, [k, v]) => total + (v === null ? 0 : k), 0);
  if (!weight) return { score: null };
  const why = [
    tempC !== null ? t("{c} °C by day", { c: number(Math.round(tempC)) }) : "",
    gusts !== null ? t("gusts around {kmh} km/h", { kmh: number(Math.round(gusts)) }) : "",
    rainMm !== null && rainMm >= 1 ? t("{mm} mm of rain or snow a day", { mm: number(Math.round(rainMm)) }) : "",
  ];
  return {
    score: scored.reduce((total, [k, v]) => total + k * (v ?? 0), 0) / weight,
    why: why.filter(Boolean).join(", "),
  };
}

// Season: the share of the trip's days within the season the resort announced (its first and last day, either
// unknown left open); none of them, and the resort is left out. Without the dates it doesn't count.
/** @param {Resort | null} resort @param {string} from @param {number} days @returns {Part | null} */
function season(resort, from, days) {
  const opens = resort?.season?.opens?.date;
  const closes = resort?.season?.closes?.date;
  if (!opens && !closes) return null;
  const end = addDays(from, days - 1);
  let inside = 0;
  for (let i = 0; i < days; i++) {
    const day = addDays(from, i);
    if ((!opens || day >= opens) && (!closes || day <= closes)) inside++;
  }
  const why =
    opens && opens > from
      ? t("the season opens on {day}", { day: dayName(opens) })
      : closes && closes < end
        ? t("the season ends on {day}", { day: dayName(closes) })
        : closes
          ? t("open until {day}", { day: dayName(closes) })
          : t("the season has begun");
  return { score: inside / days, why };
}

// Open now, for a trip within the week: the share of lifts running and of the slopes open (in km, else counted), as
// much each, none when it's closed.
/** @param {Candidate} c @returns {Part} */
function now(c) {
  // No report from the resort: most often not open yet, or not following its lifts; little better than closed.
  if (c.r.status === "no_report") return { score: 0.15, why: t("no report from the resort") };
  if (c.r.status !== "open") return { score: 0, why: t("closed now") };
  const { lifts, slopes } = c.r;
  /** @type {[number, string][]} */
  const shares = [];
  if (lifts?.total) shares.push([lifts.open / lifts.total, t("{open} of {total} lifts open", lifts)]);
  if (slopes?.total_km && present(slopes.open_km))
    shares.push([
      slopes.open_km / slopes.total_km,
      t("{open} of {total} km of slopes open", { open: number(slopes.open_km), total: number(slopes.total_km) }),
    ]);
  else if (slopes?.total && present(slopes.open))
    shares.push([slopes.open / slopes.total, t("{open} of {total} slopes open", slopes)]);
  if (!shares.length) return { score: 0.7, why: t("open now") };
  return {
    score: shares.reduce((total, [share]) => total + share, 0) / shares.length,
    why: shares.map(([, why]) => why).join(", "),
  };
}

// The forecast at the top for the days from start: the snow in the 3 days before and on them, the mean hours of
// sun, and the strongest gusts.
// For kids, the mild weather of those days too, at the bottom and the top.
/** @param {WeatherPoint} point @param {WeatherPoint | undefined} bottom @param {string} start @param {number} days @returns {Weather | null} */
function forecastFrom(point, bottom, start, days) {
  const end = addDays(start, days - 1);
  const before = point.days.filter((d) => d.date >= addDays(start, -3) && d.date <= end);
  const during = point.days.filter((d) => d.date >= start && d.date <= end);
  if (!during.length) return null;
  const suns = during.map((d) => d.sunshine_h).filter(present);
  /** @param {(number | null | undefined)[]} values */
  const mean = (values) => {
    const known = /** @type {number[]} */ (values.filter(present));
    return known.length ? known.reduce((a, b) => a + b) / known.length : null;
  };
  const both = [...during, ...(bottom?.days ?? []).filter((d) => d.date >= start && d.date <= end)];
  return {
    start,
    end: during[during.length - 1].date,
    snowCm: before.reduce((total, d) => total + (d.snowfall_cm ?? 0), 0),
    sunHours: suns.length ? suns.reduce((a, b) => a + b) / suns.length : null,
    gusts: Math.max(0, ...during.map((d) => d.wind_gusts_max_kmh ?? 0)),
    top: point.elevation_m,
    mild: {
      tempC: mean(both.map((d) => d.temperature_max_c)),
      gusts: mean(during.map((d) => d.wind_gusts_max_kmh)),
      rainMm: mean(both.map((d) => d.precipitation_mm)),
      sunHours: suns.length ? suns.reduce((a, b) => a + b) / suns.length : null,
    },
  };
}

// Fresh snow, for those who want powder: the snow forecast at the top in the 3 days before the trip and on it, and
// for a trip that starts today or tomorrow, the fresh snow the resort reports now. Every cm counts, each a little
// less than the one before: 20 cm is half of it, 40 cm three quarters, 80 cm nearly all.
/** @param {Candidate} c @param {Weather} w @returns {Part} */
function powder(c, w) {
  const fresh = daysAhead(w.start) <= 1 ? (c.r.snow.fresh_cm ?? 0) : 0;
  const why = [
    w.snowCm >= 1 ? t("{cm} cm of new snow forecast", { cm: number(w.snowCm) }) : t("no new snow forecast"),
    fresh ? t("{cm} cm fresh now", { cm: fresh }) : "",
  ];
  return { score: 1 - 2 ** (-(w.snowCm + fresh) / 20), why: why.filter(Boolean).join(", ") };
}

// Wind: gusts from 50 km/h shut lifts more and more, up to 100 km/h; a high resort, whose top is in the wind, more
// than a low one (a third as much at 1000 m and under, all of it from 2500 m).
/** @param {Weather} w @returns {Part} */
function wind(w) {
  const strength = clamp((w.gusts - 50) / 50);
  const exposed = 0.3 + 0.7 * clamp((w.top - 1000) / 1500);
  const risk = strength * exposed;
  const why =
    risk >= 0.25
      ? t("gusts up to {kmh} km/h at {m} m: the upper lifts may stop", { kmh: number(w.gusts), m: number(w.top) })
      : t("gusts up to {kmh} km/h", { kmh: number(w.gusts) });
  return { score: 1 - risk, why };
}

// How good the weather of some days is for this trip, by what the visitor weighed: powder, sun, and the wind for
// everyone. Last minute goes by it to choose the days.
/** @param {Candidate} c @param {Weather} w @param {Trip} trip */
function weatherScore(c, w, trip) {
  const scored = /** @type {[number, number | null][]} */ ([
    [trip.weights.powder ?? 0, powder(c, w).score],
    [trip.weights.sun ?? 0, w.sunHours === null ? null : clamp(w.sunHours / 8)],
    [WIND_WEIGHT, wind(w).score],
    [trip.kids ? MILD_WEIGHT : 0, mild(w).score],
  ]);
  const weight = scored.reduce((total, [k, s]) => total + (s === null ? 0 : k), 0);
  return weight ? scored.reduce((total, [k, s]) => total + k * (s ?? 0), 0) / weight : 0;
}

// The forecast for the trip: on its days for a date, or for last minute on the days of the forecast still ahead
// whose weather suits the trip best (the earliest of equals), starting today at the earliest.
/** @param {Candidate} c @param {ResortWeather} weather @param {Trip} trip @returns {Weather | null} */
function forecastOfTrip(c, weather, trip) {
  const point = weather.points.find((p) => p.name === "top") ?? weather.points[0];
  const bottom = weather.points.find((p) => p.name === "bottom");
  if (!trip.soon || trip.weekend) return forecastFrom(point, bottom, trip.from, trip.days);
  const first = today();
  const starts = point.days.map((d) => d.date).filter((day) => day >= first);
  // A start that leaves the whole trip in the forecast, else today: a week is longer than what's left.
  const fitting = starts.filter((day) => starts.includes(addDays(day, trip.days - 1)));
  const options = (fitting.length ? fitting : starts.slice(0, 1))
    .map((day) => forecastFrom(point, bottom, day, trip.days))
    .filter(present)
    .map((w) => /** @type {[Weather, number]} */ ([w, weatherScore(c, w, trip)]));
  if (!options.length) return null;
  return options.reduce((a, b) => (b[1] > a[1] ? b : a))[0];
}

// --- ranking ------------------------------------------------------------------------------------------------------

/** @param {Candidate} c @param {Trip} trip @param {Weather | null} [weather] @param {Resort | null} [resort] @returns {Ranked} */
function rank(c, trip, weather, resort) {
  // Last minute, from the days chosen for the resort: what is open now matters less for Friday than for today.
  const ahead = daysAhead(weather?.start ?? trip.from);
  /** @type {Record<string, Part>} */
  const parts = {
    level: level(c, trip),
    snow: snow(c, trip),
    size: size(c, trip),
    sun: sun(c, weather?.sunHours ?? null),
  };
  if (trip.kids) parts.high = high(c);
  /** @type {Record<string, number>} */
  const weights = {
    ...trip.weights,
    level: trip.levels.length ? LEVEL_WEIGHT : 0,
    size: SIZE_WEIGHT[trip.size],
    high: trip.kids ? HIGH_WEIGHT : 0,
  };
  if (ahead <= 7) {
    parts.now = now(c);
    weights.now = ahead <= 2 ? NOW_WEIGHT.soon : NOW_WEIGHT.week;
  }
  // Powder and wind only by the forecast: without it, they don't count.
  if (weather) {
    parts.powder = powder(c, weather);
    parts.wind = wind(weather);
    weights.wind = WIND_WEIGHT;
    if (trip.kids) {
      parts.mild = mild(weather);
      weights.mild = MILD_WEIGHT;
    }
  } else weights.powder = 0;
  // The season, on the days chosen for the resort (last minute) or the trip's.
  const inSeason = season(resort ?? null, weather?.start ?? trip.from, trip.days);
  if (inSeason) {
    parts.season = inSeason;
    weights.season = SEASON_WEIGHT;
  }
  let total = 0;
  let weight = 0;
  let unknown = false;
  for (const [key, part] of Object.entries(parts)) {
    const w = weights[key] ?? 0;
    if (!w) continue;
    if (part.score === null) unknown = true;
    total += w * (part.score ?? UNKNOWN);
    weight += w;
  }
  return { c, score: weight ? total / weight : 0, parts, unknown, weather: weather ?? undefined };
}

// --- the filters --------------------------------------------------------------------------------------------------

// The trip's questions start unanswered (no days, no levels: 0 and empty), and no resort is ranked until they are.
// The filters as the map has them (map.js): the countries chosen whole, and some regions of others,
// "<country>:<region>"; and in the address by the same names, finder.html?country=at&region=fr:Savoie&status=open.
/**
 * @typedef {{
 *   soon: boolean, from: string, to: string, days: number, levels: Set<string>, countries: Set<string>,
 *   regions: Set<string>,
 *   weights: Record<string, number>, size: string, kids: boolean, open: boolean
 * }} TripFilter
 */

/** @param {IndexResort} r */
const regionKey = (r) => `${r.country}:${r.region ?? ""}`;

/** @param {TripFilter} filter @param {IndexResort} r */
const inPlace = (filter, r) =>
  !(filter.countries.size || filter.regions.size) ||
  filter.countries.has(r.country) ||
  filter.regions.has(regionKey(r));

/** @param {TripFilter} filter @returns {Trip} */
function tripOf(filter) {
  // Last minute: a day or a week on the best days of the forecast; a weekend, the nearest.
  const weekend = filter.soon && filter.days === 3;
  const [saturday, weekendDays] = nearestWeekend();
  /** @type {Record<string, number>} */
  const weights = {};
  for (const key of Object.keys(DEFAULT_WEIGHTS)) weights[key] = WEIGHTS[filter.weights[key]] ?? 0;
  return {
    soon: filter.soon,
    from: weekend ? saturday : filter.soon ? today() : filter.from,
    days: weekend
      ? weekendDays
      : filter.soon
        ? filter.days
        : Math.min(MAX_DAYS, daysBetween(filter.from, filter.to) + 1),
    weekend,
    levels: [...filter.levels],
    countries: [...filter.countries],
    regions: [...filter.regions],
    weights,
    size: filter.size,
    kids: filter.kids,
    open: filter.open,
  };
}

/** @param {Candidate[]} all @param {TripFilter} filter */
function shortlist(all, filter) {
  const trip = tripOf(filter);
  const ranked = all
    .filter((c) => inPlace(filter, c.r))
    .filter((c) => !filter.open || c.r.status === "open")
    .map((c) => rank(c, trip))
    .sort((a, b) => b.score - a.score);
  // One resort for each linked area: the best of its members, which the area's size counts for.
  const seen = new Set();
  return ranked.filter((x) => {
    if (!x.c.linked) return true;
    if (seen.has(x.c.linked.name)) return false;
    seen.add(x.c.linked.name);
    return true;
  });
}

const DAYS = /** @type {[number, string][]} */ ([
  [1, t("A day")],
  [3, t("A weekend")],
  [7, t("A week")],
]);
const LEVEL_LABELS = /** @type {Record<string, string>} */ ({
  beginner: t("Beginners"),
  intermediate: t("Intermediates"),
  advanced: t("Advanced"),
  expert: t("Experts"),
});
const SIZES = /** @type {[string, string, string][]} */ ([
  ["small", t("Cozy"), t("Up to about 40 km of slopes")],
  ["any", t("Enough"), t("As much as the trip's length wants")],
  ["big", t("Big"), t("The more km of slopes, the better")],
]);
// Who's going: a choice of the levels, the size and what matters, for a kind of trip; then each can be changed.
// One is pressed while the levels and the size are its own; "with kids" while the trip is with kids (kids=1), which
// also ranks glaciers low, and pressed again is no longer.
/**
 * @type {{
 *   key: string, label: string, about: string, levels: string[], size: string, kids: boolean,
 *   weights: Record<string, number>
 * }[]}
 */
const GROUPS = [
  {
    key: "kids",
    label: t("With kids"),
    about: t("Beginners and intermediates: smaller resorts, not too high, in mild weather"),
    levels: ["beginner", "intermediate"],
    size: "small",
    kids: true,
    weights: { snow: 1, powder: 0, sun: 1 },
  },
  {
    key: "mixed",
    label: t("Mixed group"),
    about: t("From beginners to advanced: as many km as the trip wants"),
    levels: ["beginner", "intermediate", "advanced"],
    size: "any",
    kids: false,
    weights: { snow: 1, powder: 1, sun: 1 },
  },
  {
    key: "friends",
    label: t("Advanced friends"),
    about: t("Advanced and experts: big resorts and fresh snow"),
    levels: ["advanced", "expert"],
    size: "big",
    kids: false,
    weights: { snow: 1, powder: 2, sun: 0 },
  },
];
// The kind of trip the filter is: with kids while it's set, else the one whose levels and size it has.
/** @param {TripFilter} filter */
const groupOf = (filter) =>
  GROUPS.find((group) =>
    group.kids
      ? filter.kids
      : !filter.kids &&
        filter.size === group.size &&
        filter.levels.size === group.levels.length &&
        group.levels.every((l) => filter.levels.has(l)),
  );
/** @param {TripFilter} filter @param {(typeof GROUPS)[number]} group */
function chooseGroup(filter, group) {
  filter.levels = new Set(group.levels);
  filter.size = group.size;
  filter.kids = group.kids;
  Object.assign(filter.weights, group.weights);
}

// The priorities and size for levels picked one by one, as the kind of trip they're nearest: beginners without the
// advanced, as with kids (sunshine, a cozy resort); the advanced without beginners, as advanced friends (fresh snow,
// a big one); else as a mixed group.
/** @param {TripFilter} filter */
function levelDefaults(filter) {
  const low = filter.levels.has("beginner");
  const high = filter.levels.has("advanced") || filter.levels.has("expert");
  const like = low && !high ? "kids" : high && !low && !filter.levels.has("intermediate") ? "friends" : "mixed";
  const group = /** @type {(typeof GROUPS)[number]} */ (GROUPS.find((g) => g.key === like));
  filter.size = group.size;
  Object.assign(filter.weights, group.weights);
}

const WEIGHT_CRITERIA = /** @type {Record<string, string>} */ ({
  snow: t("Sure snow"),
  powder: t("Fresh snow"),
  sun: t("Sunshine"),
});
// The choices of a priority, short enough for a row: doesn't matter, matters, very important.
const WEIGHT_CHOICES = [
  ["–", t("doesn't matter")],
  [t("matters"), t("matters")],
  [t("a lot"), t("very important")],
];

/** @returns {TripFilter} */
function readFilter() {
  const params = new URLSearchParams(location.search);
  const list = (/** @type {string} */ name) => (params.get(name) ?? "").split(",").filter(Boolean);
  const from = params.get("from") ?? "";
  /** @type {Record<string, number>} */
  const weights = {};
  for (const [key, fallback] of Object.entries(DEFAULT_WEIGHTS)) {
    const value = Number(params.get(key) ?? fallback);
    weights[key] = value >= 0 && value < WEIGHTS.length ? value : fallback;
  }
  const days = Number(params.get("days"));
  const levels = list("level").filter((level) => LEVEL_LABELS[level]);
  const isDay = (/** @type {string} */ day) => /^\d{4}-\d{2}-\d{2}$/.test(day);
  const start = isDay(from) ? from : nextSaturday();
  const to = params.get("to") ?? "";
  return {
    soon: !isDay(from),
    from: start,
    // A weekend at first; at most MAX_DAYS.
    to: isDay(to) && to >= start && to <= addDays(start, MAX_DAYS - 1) ? to : addDays(start, 1),
    days: DAYS.some(([n]) => n === days) ? days : 0,
    levels: new Set(levels),
    // Country codes only: anything else would stop the page in countryName().
    countries: new Set(list("country").filter((c) => /^[a-z]{2}$/.test(c))),
    regions: new Set(params.getAll("region")),
    weights,
    size: SIZES.some(([key]) => key === params.get("size")) ? /** @type {string} */ (params.get("size")) : "any",
    kids: params.get("kids") === "1",
    open: params.get("status") === "open",
  };
}

/** @param {TripFilter} filter */
function writeFilter(filter) {
  const params = new URLSearchParams();
  if (filter.soon) {
    if (filter.days) params.set("days", String(filter.days));
  } else {
    params.set("from", filter.from);
    params.set("to", filter.to);
  }
  if (filter.levels.size) params.set("level", [...filter.levels].join(","));
  if (filter.countries.size) params.set("country", [...filter.countries].join(","));
  for (const region of filter.regions) params.append("region", region);
  for (const key of Object.keys(DEFAULT_WEIGHTS)) params.set(key, String(filter.weights[key]));
  if (filter.size !== "any") params.set("size", filter.size);
  if (filter.kids) params.set("kids", "1");
  if (filter.open) params.set("status", "open");
  history.replaceState(history.state, "", `${location.pathname}?${params}`);
}

/** @param {string} className @param {any} text @param {() => void} onClick */
function button(className, text, onClick) {
  const node = el("button", { type: "button", class: className }, text);
  node.addEventListener("click", onClick);
  return node;
}

// A row of buttons, one pressed: the choices as [value, label, title?].
/** @param {HTMLElement} group @param {[any, string, string?][]} choices @param {() => any} current @param {(value: any) => void} choose */
function segment(group, choices, current, choose) {
  const buttons = choices.map(([value, label, title]) => {
    const node = button("", label, () => choose(value));
    if (title) node.title = title;
    group.append(node);
    return /** @type {[any, HTMLElement]} */ ([value, node]);
  });
  return () => {
    for (const [value, node] of buttons) node.setAttribute("aria-pressed", String(value === current()));
  };
}

// The panel, drawn once; each change calls apply, and what it returns redraws the panel's state.
/** @param {TripFilter} filter @param {Candidate[]} all @param {() => void} apply */
function filterPanel(filter, all, apply) {
  /** @type {(() => void)[]} */
  const updates = [];
  const byId = (/** @type {string} */ id) => /** @type {HTMLElement} */ (document.getElementById(id));

  // When: last minute, for so many days; or from one day to another. Each end keeps the other on its side: a start
  // after the end moves the end, and the other way round.
  const from = /** @type {HTMLInputElement} */ (byId("from"));
  const to = /** @type {HTMLInputElement} */ (byId("to"));
  from.addEventListener("change", () => {
    if (from.value) filter.from = from.value;
    if (filter.to < filter.from) filter.to = filter.from;
    apply();
  });
  to.addEventListener("change", () => {
    if (to.value) filter.to = to.value;
    if (filter.to < filter.from) filter.from = filter.to;
    apply();
  });
  updates.push(() => {
    from.value = filter.from;
    to.value = filter.to;
    to.min = filter.from;
    byId("days-row").hidden = !filter.soon;
  });
  updates.push(
    segment(
      byId("when"),
      [
        [true, t("Last minute")],
        [false, t("Dates")],
      ],
      () => filter.soon,
      (soon) => {
        filter.soon = soon;
        apply();
      },
    ),
    () => {
      byId("date-row").hidden = filter.soon;
      byId("when-hint").hidden = !filter.soon;
    },
  );

  // How long.
  updates.push(
    segment(
      byId("days"),
      DAYS,
      () => filter.days,
      (days) => {
        filter.days = days;
        apply();
      },
    ),
  );

  // Who's going: a kind of trip sets the levels, the size and what matters.
  const groups = byId("groups");
  for (const group of GROUPS) {
    const pressed = () => (group.kids ? filter.kids : groupOf(filter) === group);
    const chip = button("chip", group.label, () => {
      if (group.kids && filter.kids) filter.kids = false;
      else chooseGroup(filter, group);
      apply();
    });
    groups.append(chip);
    updates.push(() => chip.setAttribute("aria-pressed", String(pressed())));
  }

  // Who's skiing: any of the levels (none is the question unanswered).
  const levels = byId("levels");
  for (const [level, label] of Object.entries(LEVEL_LABELS)) {
    const chip = button("chip", label, () => {
      if (filter.levels.has(level)) filter.levels.delete(level);
      else filter.levels.add(level);
      apply();
    });
    levels.append(chip);
    updates.push(() => chip.setAttribute("aria-pressed", String(filter.levels.has(level))));
  }

  // Countries, each with its regions under it, as on the map: a country chosen whole is in filter.countries; some
  // of its regions, in filter.regions (a country with all its regions chosen goes back to being chosen whole). The
  // counts are of the resorts the other filters leave.
  /** @type {Map<string, Candidate[]>} */
  const byCountry = new Map();
  for (const c of all) byCountry.set(c.r.country, [...(byCountry.get(c.r.country) ?? []), c]);
  const countries = [...byCountry.keys()].sort((a, b) => countryName(a).localeCompare(countryName(b), LANG));
  const counted = (/** @type {Candidate} */ c) => !filter.open || c.r.status === "open";
  const places = byId("places");
  const search = /** @type {HTMLInputElement} */ (byId("place-search"));
  /** @type {{ row: HTMLElement, text: string, regions: { row: HTMLElement, text: string }[], open: (on?: boolean) => void }[]} */
  const rows = [];
  for (const country of countries) {
    const members = byCountry.get(country) ?? [];
    const regions = [...new Set(members.map((c) => c.r.region ?? ""))].sort((a, b) => a.localeCompare(b, LANG));
    const regionKeys = regions.map((region) => `${country}:${region}`);
    const box = /** @type {HTMLInputElement} */ (el("input", { type: "checkbox" }));
    const count = el("span", { class: "count" });
    const expand = el("button", {
      type: "button",
      class: "expand",
      "aria-expanded": "false",
      "aria-label": t("Regions of {country}", { country: countryName(country) }),
    });
    const list = el("ul", { class: "regions" });
    list.hidden = true;
    /** @param {boolean} [on] */
    const open = (on = list.hidden) => {
      list.hidden = !on;
      expand.setAttribute("aria-expanded", String(on));
    };
    expand.addEventListener("click", () => {
      open();
      if (!list.hidden) places.scrollTo({ top: row.offsetTop - places.offsetTop, behavior: "smooth" });
    });
    box.addEventListener("change", () => {
      for (const key of regionKeys) filter.regions.delete(key);
      box.checked ? filter.countries.add(country) : filter.countries.delete(country);
      apply();
    });
    const regionRows = regions.map((region, i) => {
      const key = regionKeys[i];
      const regionBox = /** @type {HTMLInputElement} */ (el("input", { type: "checkbox" }));
      const regionCount = el("span", { class: "count" });
      regionBox.addEventListener("change", () => {
        if (filter.countries.delete(country)) for (const other of regionKeys) filter.regions.add(other);
        regionBox.checked ? filter.regions.add(key) : filter.regions.delete(key);
        if (regionKeys.every((k) => filter.regions.has(k))) {
          for (const k of regionKeys) filter.regions.delete(k);
          filter.countries.add(country);
        }
        apply();
      });
      const regionRow = el(
        "li",
        {},
        el("label", {}, regionBox, el("span", { class: "name" }, region || t("Other"))),
        regionCount,
      );
      list.append(regionRow);
      updates.push(() => {
        regionBox.checked = filter.countries.has(country) || filter.regions.has(key);
        regionCount.textContent = String(members.filter((c) => (c.r.region ?? "") === region && counted(c)).length);
      });
      return { row: regionRow, text: fold(region) };
    });
    const row = el(
      "li",
      {},
      el(
        "div",
        { class: "place" },
        el(
          "label",
          {},
          box,
          el("span", { class: "flag", "data-country": country, "aria-hidden": "true" }),
          el("span", { class: "name" }, countryName(country)),
        ),
        count,
        expand,
      ),
      list,
    );
    places.append(row);
    rows.push({ row, text: fold(countryName(country)), regions: regionRows, open });
    updates.push(() => {
      const some = regionKeys.some((k) => filter.regions.has(k));
      box.checked = filter.countries.has(country);
      box.indeterminate = !box.checked && some;
      count.textContent = String(members.filter(counted).length);
      if (some) open(true);
    });
  }
  // The search narrows the list: a country that matches with all its regions (closed), otherwise the regions that
  // match, under their country.
  search.addEventListener("input", () => {
    const wanted = fold(search.value.trim());
    for (const { row, text, regions, open } of rows) {
      const whole = !wanted || text.includes(wanted);
      let any = false;
      for (const region of regions) {
        const match = whole || region.text.includes(wanted);
        region.row.hidden = !match;
        any ||= match;
      }
      row.hidden = !any;
      open(Boolean(wanted) && !whole);
    }
    if (!wanted) for (const update of updates) update();
  });

  // The size of the resort.
  updates.push(
    segment(
      byId("size"),
      SIZES,
      () => filter.size,
      (value) => {
        filter.size = value;
        apply();
      },
    ),
  );

  // What matters: a row for each, with its three choices.
  const weights = byId("weights");
  for (const [key, label] of Object.entries(WEIGHT_CRITERIA)) {
    const group = el("div", { class: "seg", role: "group", "aria-label": label });
    weights.append(el("div", { class: "weight" }, el("span", {}, label), group));
    updates.push(
      segment(
        group,
        WEIGHT_CHOICES.map(([short, title], i) => /** @type {[number, string, string]} */ ([i, short, title])),
        () => filter.weights[key],
        (value) => {
          filter.weights[key] = value;
          apply();
        },
      ),
    );
  }

  // Status: only the resorts open now.
  const openChip = button("chip", "", () => {
    filter.open = !filter.open;
    apply();
  });
  openChip.append(el("span", { class: "dot", style: "--c: var(--open)" }), t("Open now"));
  byId("status").append(openChip);
  updates.push(() => openChip.setAttribute("aria-pressed", String(filter.open)));

  // The answers on the panel's button (a phone's): when, who, where.
  const summary = byId("trip-summary");
  updates.push(() => {
    const when = filter.soon
      ? (DAYS.find(([n]) => n === filter.days)?.[1] ?? "")
      : daysName({ start: filter.from, end: filter.to });
    const who = groupOf(filter)?.label ?? [...filter.levels].map((level) => LEVEL_LABELS[level]).join(", ");
    const places = [
      ...[...filter.countries].map((country) => countryName(country)),
      ...[...filter.regions].map((key) => key.slice(key.indexOf(":") + 1) || t("Other")),
    ];
    const where = places.length > 2 ? `${places[0]} +${places.length - 1}` : places.join(", ");
    summary.textContent = [when, who, where].filter(Boolean).join(" · ");
  });

  // "Clear" and the count on the panel's button, while a place or the status is chosen.
  const placed = () => filter.countries.size > 0 || filter.regions.size > 0 || filter.open;
  const clear = byId("clear");
  clear.addEventListener("click", () => {
    filter.countries.clear();
    filter.regions.clear();
    filter.open = false;
    apply();
  });
  const shown = byId("shown");
  updates.push(() => {
    shown.textContent = t("{shown} of {total}", {
      shown: all.filter((c) => counted(c) && inPlace(filter, c.r)).length,
      total: all.length,
    });
    shown.hidden = clear.hidden = !placed();
  });

  // The places and the status chosen, over the results, each with a button to remove it.
  const bar = byId("active-filters");
  /** @param {string} text @param {() => void} remove @param {string} [flag] */
  const removable = (text, remove, flag = "") => {
    const chip = button("chip on", "", () => {
      remove();
      apply();
    });
    chip.setAttribute("aria-label", t("Remove filter: {name}", { name: text }));
    if (flag) chip.append(el("span", { class: "flag", "data-country": flag, "aria-hidden": "true" }));
    chip.append(text, el("span", { class: "x", "aria-hidden": "true" }, "×"));
    return chip;
  };
  updates.push(() => {
    const chips = [];
    if (filter.open) chips.push(removable(t("Open now"), () => (filter.open = false)));
    for (const country of filter.countries)
      chips.push(removable(countryName(country), () => filter.countries.delete(country), country));
    for (const key of filter.regions) {
      const at = key.indexOf(":");
      chips.push(removable(key.slice(at + 1) || t("Other"), () => filter.regions.delete(key), key.slice(0, at)));
    }
    bar.replaceChildren(...chips);
    bar.hidden = !chips.length;
  });

  return () => {
    for (const update of updates) update();
  };
}

// --- the results --------------------------------------------------------------------------------------------------

/** @param {number} score */
const bar = (score) => {
  const node = el("span", { class: "bar" }, el("span"));
  /** @type {HTMLElement} */ (node.firstChild).style.width = `${Math.round(100 * score)}%`;
  return node;
};

// The score in a ring that fills as far as it goes.
/** @param {number} score */
function ring(score) {
  const points = Math.round(100 * score);
  const node = el("span", { class: "score", title: t("How well it suits the trip") }, el("b", {}, String(points)));
  node.style.setProperty("--p", `${points}%`);
  return node;
}

/** @param {Ranked} x @param {number} place @param {Trip} trip */
function card(x, place, trip) {
  const { r } = x.c;
  const where = [countryName(r.country), r.region].filter(Boolean).join(" · ");
  const rows = Object.entries(x.parts)
    .filter(
      ([key]) =>
        key === "level" ||
        key === "size" ||
        key === "high" ||
        key === "mild" ||
        key === "season" ||
        key === "now" ||
        key === "wind" ||
        trip.weights[key],
    )
    .map(([key, part]) =>
      el(
        "li",
        {},
        el("span", { class: "label" }, CRITERIA[/** @type {keyof typeof CRITERIA} */ (key)]),
        part.score === null ? el("span", { class: "bar none" }) : bar(part.score),
        el("span", { class: "why" }, part.score === null ? t("no data") : (part.why ?? "")),
      ),
    );
  return el(
    "li",
    { class: "result card" },
    el(
      "div",
      { class: "result-head" },
      el("span", { class: "place" }, String(place)),
      el(
        "div",
        { class: "result-name" },
        el("a", { href: resortPage(r) }, r.name),
        el("small", {}, el("span", { class: "flag", "data-country": r.country, "aria-hidden": "true" }), where),
      ),
      trip.soon && x.weather ? el("span", { class: "best-day" }, daysName(x.weather)) : "",
      ring(x.score),
    ),
    x.c.linked
      ? el(
          "p",
          { class: "hint" },
          t("Part of {name}: {n} resorts on one pass", { name: x.c.linked.name, n: x.c.linked.members }),
        )
      : "",
    el("ul", { class: "parts" }, ...rows),
    x.unknown ? el("p", { class: "hint" }, t("Some of it isn't on the map: ranked a little lower for it.")) : "",
  );
}

/** @param {Ranked[]} list @param {Trip} trip @param {boolean} checking @param {() => void} more @param {number} [closed] */
function render(list, trip, checking, more, closed = 0) {
  const shown = list.slice(0, showing);
  const top = shown.slice(0, 3).map((x) => resortKey(x.c.r));
  const rest = Math.min(SHOWN, list.length - shown.length);
  page.replaceChildren(
    el(
      "div",
      { class: "results-head" },
      el(
        "p",
        { class: "muted" },
        t("{shown} of {n} resorts", { shown: shown.length, n: list.length }),
        checking ? ` · ${t("checking the forecast and the season…")}` : "",
        closed ? ` · ${t("{n} closed on those days left out", { n: closed })}` : "",
      ),
      top.length > 1
        ? el("a", { class: "pill", href: comparePage(top) }, t("Compare the top {n}", { n: top.length }))
        : "",
    ),
    shown.length
      ? el("ol", { class: "results" }, ...shown.map((x, i) => card(x, i + 1, trip)))
      : el("p", {}, t("No resort matches: try more countries or regions.")),
    rest > 0 ? button("pill more", t("Show {n} more", { n: rest }), more) : "",
  );
}

// The questions a trip needs answered before the resorts are ranked for it, each with whether it is.
/** @param {TripFilter} filter @returns {[string, boolean][]} */
const questions = (filter) => [
  [t("When, and for how long"), !filter.soon || filter.days > 0],
  [t("Who's skiing"), filter.levels.size > 0],
];
const answered = (/** @type {TripFilter} */ filter) => questions(filter).every(([, done]) => done);

// In the results' place until then: the questions, those answered ticked.
/** @param {TripFilter} filter */
function ask(filter) {
  page.replaceChildren(
    el(
      "div",
      { class: "ask" },
      el("h2", {}, t("A few questions first")),
      el("p", { class: "muted" }, t("Answer them in “Your trip”, and we rank the resorts for it.")),
      el(
        "ul",
        {},
        ...questions(filter).map(([question, done]) =>
          el("li", done ? { class: "done" } : {}, el("span", { class: "tick", "aria-hidden": "true" }), question),
        ),
      ),
    ),
  );
}

// --- the questions first ------------------------------------------------------------------------------------------

// A visitor without answers (no when, no levels in the address) gets the questions one at a time, in place of the
// panel and the results: when, who, where. Then done() shows the results, and the panel changes the answers.
/** @param {TripFilter} filter @param {Candidate[]} all @param {() => void} done */
function questionsFirst(filter, all, done) {
  const box = /** @type {HTMLElement} */ (document.getElementById("wizard"));
  const layout = /** @type {HTMLElement} */ (document.getElementById("finder-layout"));
  const STEPS = 4;
  let first = true;
  /** @param {number} n @param {(() => void) | null} back @param {string} title @param {...any} body */
  const show = (n, back, title, ...body) => {
    const heading = el("h2", { tabindex: "-1" }, title);
    box.replaceChildren(
      el("p", { class: "step" }, t("Question {n} of {total}", { n, total: STEPS })),
      heading,
      ...body,
      back ? button("back", t("← Back"), back) : "",
    );
    // After an answer the next question takes the focus, and comes into view on a phone.
    if (!first) {
      heading.focus({ preventScroll: true });
      if (box.getBoundingClientRect().top < 0) box.scrollIntoView({ block: "start" });
    }
    first = false;
  };
  /** @param {string} label @param {string} about @param {() => void} pick */
  const option = (label, about, pick) => {
    const node = button("option", "", pick);
    node.append(el("b", {}, label), about ? el("span", {}, about) : "");
    return node;
  };
  /** @param {string} label @param {() => void} next */
  const nextButton = (label, next) => button("next", label, next);

  const when = () =>
    show(
      1,
      null,
      t("When are you going?"),
      el(
        "div",
        { class: "options" },
        ...[
          [1, t("For a day"), t("The best day of the next two weeks, by the forecast")],
          [3, t("For the weekend"), t("The nearest one")],
          [7, t("For a week"), t("The best days of the next two weeks, by the forecast")],
        ].map(([days, label, about]) =>
          option(/** @type {string} */ (label), /** @type {string} */ (about), () => {
            filter.soon = true;
            filter.days = /** @type {number} */ (days);
            who();
          }),
        ),
        option(t("I have dates"), t("Up to two weeks"), dates),
      ),
    );

  const dates = () => {
    const from = /** @type {HTMLInputElement} */ (el("input", { type: "date", value: filter.from, min: today() }));
    const to = /** @type {HTMLInputElement} */ (el("input", { type: "date", value: filter.to, min: filter.from }));
    // Each end keeps the other on its side, and the trip within MAX_DAYS.
    from.addEventListener("change", () => {
      if (!from.value) return;
      to.min = from.value;
      if (to.value < from.value) to.value = from.value;
      if (to.value > addDays(from.value, MAX_DAYS - 1)) to.value = addDays(from.value, MAX_DAYS - 1);
    });
    to.addEventListener("change", () => {
      if (to.value && to.value < from.value) from.value = to.value;
    });
    show(
      1,
      when,
      t("When are you going?"),
      el(
        "div",
        { class: "dates" },
        el("label", {}, el("span", {}, t("From")), from),
        el("label", {}, el("span", {}, t("To")), to),
      ),
      nextButton(t("Next"), () => {
        if (!from.value || !to.value) return;
        filter.soon = false;
        filter.from = from.value;
        filter.to = to.value > addDays(from.value, MAX_DAYS - 1) ? addDays(from.value, MAX_DAYS - 1) : to.value;
        who();
      }),
    );
  };

  const who = () =>
    show(
      2,
      when,
      t("Who's going?"),
      el(
        "div",
        { class: "options" },
        ...GROUPS.map((group) =>
          option(group.label, group.about, () => {
            chooseGroup(filter, group);
            matters();
          }),
        ),
        option(t("I'll pick the levels"), t("Who's skiing, from beginners to experts"), levels),
      ),
    );

  const levels = () => {
    filter.kids = false;
    const next = nextButton(t("Next"), () => {
      levelDefaults(filter);
      matters();
    });
    const chips = Object.entries(LEVEL_LABELS).map(([level, label]) => {
      const chip = button("chip", label, () => {
        if (filter.levels.has(level)) filter.levels.delete(level);
        else filter.levels.add(level);
        draw();
      });
      return /** @type {[string, HTMLElement]} */ ([level, chip]);
    });
    const draw = () => {
      for (const [level, chip] of chips) chip.setAttribute("aria-pressed", String(filter.levels.has(level)));
      /** @type {HTMLButtonElement} */ (next).disabled = !filter.levels.size;
    };
    show(
      2,
      who,
      t("Who's skiing?"),
      el("p", { class: "muted" }, t("Pick more than one for a mixed group: a resort then has to suit everyone.")),
      el("div", { class: "chips" }, ...chips.map(([, chip]) => chip)),
      next,
    );
    draw();
  };

  // What matters: the priorities, the resort's size and whether it's open now, as the panel has them, already set by
  // who's going (chooseGroup() or levelDefaults()).
  const matters = () => {
    /** @type {(() => void)[]} */
    const draws = [];
    /** @param {string} label @param {[any, string, string?][]} choices @param {() => any} current @param {(value: any) => void} choose */
    const row = (label, choices, current, choose) => {
      const group = el("div", { class: "seg", role: "group", "aria-label": label });
      draws.push(
        segment(group, choices, current, (value) => {
          choose(value);
          draw();
        }),
      );
      return el("div", { class: "weight" }, el("span", {}, label), group);
    };
    const sizeAbout = el("p", { class: "hint" });
    const openChip = button("chip", "", () => {
      filter.open = !filter.open;
      draw();
    });
    openChip.append(el("span", { class: "dot", style: "--c: var(--open)" }), t("Only the resorts open now"));
    const draw = () => {
      for (const update of draws) update();
      sizeAbout.textContent = SIZES.find(([key]) => key === filter.size)?.[2] ?? "";
      openChip.setAttribute("aria-pressed", String(filter.open));
    };
    show(
      3,
      who,
      t("What matters?"),
      el("p", { class: "muted" }, t("Set by who's going: change what you like.")),
      el(
        "div",
        { class: "weights" },
        ...Object.entries(WEIGHT_CRITERIA).map(([key, label]) =>
          row(
            label,
            WEIGHT_CHOICES.map(([, title], i) => /** @type {[number, string]} */ ([i, title])),
            () => filter.weights[key],
            (value) => {
              filter.weights[key] = value;
            },
          ),
        ),
        row(
          t("Resort size"),
          SIZES.map(([key, label]) => /** @type {[string, string]} */ ([key, label])),
          () => filter.size,
          (value) => {
            filter.size = value;
          },
        ),
      ),
      sizeAbout,
      el("div", { class: "chips" }, openChip),
      nextButton(t("Next"), where),
    );
    draw();
  };

  // Where: the countries, and under each one picked its regions, as the panel keeps them: a country whole in
  // filter.countries, some of its regions in filter.regions ("<country>:<region>"), all of them back to whole.
  const where = () => {
    /** @type {Map<string, Map<string, number>>} */
    const counts = new Map();
    for (const c of all) {
      const regions = counts.get(c.r.country) ?? new Map();
      regions.set(c.r.region ?? "", (regions.get(c.r.region ?? "") ?? 0) + 1);
      counts.set(c.r.country, regions);
    }
    const countries = [...counts.keys()].sort((a, b) => countryName(a).localeCompare(countryName(b), LANG));
    const go = nextButton("", () => {
      box.hidden = true;
      layout.hidden = false;
      done();
    });
    /** @param {string} country */
    const regionsOf = (country) => [...filter.regions].filter((key) => key.startsWith(`${country}:`));
    /** @param {string} country */
    const picked = (country) => filter.countries.has(country) || regionsOf(country).length > 0;
    /** @type {(() => void)[]} */
    const draws = [];
    const blocks = [];
    const chips = countries.map((country) => {
      const regions = /** @type {Map<string, number>} */ (counts.get(country));
      const chip = button("chip", "", () => {
        if (picked(country)) {
          filter.countries.delete(country);
          for (const key of regionsOf(country)) filter.regions.delete(key);
        } else filter.countries.add(country);
        draw();
      });
      chip.append(
        el("span", { class: "flag", "data-country": country, "aria-hidden": "true" }),
        countryName(country),
        el("span", { class: "count" }, String([...regions.values()].reduce((x, y) => x + y, 0))),
      );
      draws.push(() => chip.setAttribute("aria-pressed", String(picked(country))));
      // Its regions, once it's picked: the whole country, or the regions pressed.
      if (regions.size > 1) {
        const keys = [...regions.keys()].sort((x, y) => x.localeCompare(y, LANG));
        const whole = button("chip", t("The whole country"), () => {
          for (const key of regionsOf(country)) filter.regions.delete(key);
          filter.countries.add(country);
          draw();
        });
        const regionChips = keys.map((region) => {
          const key = `${country}:${region}`;
          const regionChip = button("chip", "", () => {
            if (filter.regions.has(key)) {
              filter.regions.delete(key);
              if (!regionsOf(country).length) filter.countries.add(country);
            } else {
              filter.countries.delete(country);
              filter.regions.add(key);
              if (regionsOf(country).length === keys.length) {
                for (const k of regionsOf(country)) filter.regions.delete(k);
                filter.countries.add(country);
              }
            }
            draw();
          });
          regionChip.append(region || t("Other"), el("span", { class: "count" }, String(regions.get(region))));
          draws.push(() => regionChip.setAttribute("aria-pressed", String(filter.regions.has(key))));
          return regionChip;
        });
        const block = el(
          "div",
          { class: "regions-of" },
          el(
            "p",
            {},
            el("span", { class: "flag", "data-country": country, "aria-hidden": "true" }),
            t("Regions of {country}", { country: countryName(country) }),
          ),
          el(
            "div",
            {
              class: "chips",
              role: "group",
              "aria-label": t("Regions of {country}", { country: countryName(country) }),
            },
            whole,
            ...regionChips,
          ),
        );
        draws.push(() => {
          block.hidden = !picked(country);
          whole.setAttribute("aria-pressed", String(filter.countries.has(country)));
        });
        blocks.push(block);
      }
      return chip;
    });
    const draw = () => {
      for (const update of draws) update();
      go.textContent =
        filter.countries.size || filter.regions.size ? t("Show the resorts") : t("Show the resorts of all of Europe");
    };
    show(
      4,
      matters,
      t("Where?"),
      el("p", { class: "muted" }, t("All of Europe, or only the countries you pick, and in them the regions.")),
      el("div", { class: "chips countries" }, ...chips),
      ...blocks,
      go,
    );
    draw();
  };

  layout.hidden = true;
  box.hidden = false;
  when();
}

/** @type {Candidate[]} */
let pool = [];
let run = 0;
// How many results are shown: SHOWN more at each "Show more", SHOWN again when a filter changes.
let showing = SHOWN;

/** @param {TripFilter} filter */
async function update(filter) {
  writeFilter(filter);
  const ready = answered(filter);
  /** @type {HTMLButtonElement} */ (document.getElementById("show-results")).disabled = !ready;
  if (!ready) {
    run++;
    ask(filter);
    return;
  }
  const trip = tripOf(filter);
  const mine = ++run;
  const list = shortlist(pool, filter);
  const more = () => {
    showing += SHOWN;
    update(filter);
  };
  const ahead = daysAhead(trip.from);
  const withForecast = trip.soon || (ahead >= 0 && ahead < FORECAST_DAYS);
  render(list, trip, true, more);
  // The forecast (within its days) and the season of the best few, and of all those shown, then those ranked again
  // with them, the ones closed on all the trip's days left out; the ones further down, without them, stay after them.
  const best =
    list.length <= ALL_FORECASTS
      ? list
      : list.slice(0, Math.max(showing, trip.soon ? FORECAST_FOR.lastMinute : FORECAST_FOR.date));
  const [weathers, files] = await Promise.all([
    Promise.all(best.map((x) => (withForecast ? forecastOf(x.c.r) : null))),
    Promise.all(best.map((x) => resortOf(x.c.r))),
  ]);
  if (mine !== run) return;
  const checked = best.map((x, i) => {
    const w = weathers[i];
    return rank(x.c, trip, w ? forecastOfTrip(x.c, w, trip) : null, files[i]);
  });
  const again = checked.filter((x) => x.parts.season?.score !== 0).sort((a, b) => b.score - a.score);
  render([...again, ...list.slice(best.length)], trip, false, more, checked.length - again.length);
}

async function start() {
  const [index, elevations, groups] = await Promise.all([
    loadIndex(),
    /** @type {Promise<Record<string, Elevations>>} */ (loadElevations().catch(() => ({}))),
    loadGroups(),
  ]);
  pool = candidates(index, elevations, groups);
  const filter = readFilter();
  /** @type {() => void} */
  let redraw = () => {};
  const apply = () => {
    showing = SHOWN;
    redraw();
    update(filter);
  };
  redraw = filterPanel(filter, pool, apply);
  // On a phone the panel is closed over the results, as the map's, its button showing the answers; its last button
  // closes it and goes to the results.
  const panel = /** @type {HTMLDetailsElement} */ (document.getElementById("panel"));
  if (matchMedia("(max-width: 800px)").matches) panel.open = false;
  document.getElementById("show-results")?.addEventListener("click", () => {
    panel.open = false;
    panel.scrollIntoView({ behavior: "smooth", block: "start" });
  });
  // The questions first, without answers in the address.
  if (answered(filter)) apply();
  else questionsFirst(filter, pool, apply);
}

start().catch((error) => page.replaceChildren(el("p", {}, t("Could not load the data ({message})", error))));
