// The resort finder's ranking (DEVELOPMENT.md "Resort finder"), on its own so the apps can run the same file and get
// the same results: no page, no fetching, no clock and no language. It takes the data (json/index.json, json/groups.json,
// the ski tiles' elevations.json, and for the best few their forecast and resort file) and the trip, today's date
// among it (Vienna's, as the Today page), and gives the resorts ranked, each criterion's score and why. The whys are
// {key, params}: key is the English the site's translations know (i18n/<language>.json), the params numbers (to
// format), days as yyyy-mm-dd (to name) or whys of their own. It sets one name, FinderCore; finder.js is its page,
// and scripts/finder-core.test.mjs checks it against the cases in scripts/finder-cases/ (their expected results are
// what the apps check too).

/**
 * The ski tiles' elevations of a resort's downhill runs (ski/v1/elevations.json, DEVELOPMENT.md "Ski tiles").
 * @typedef {{
 *   median: number, km: number, km_by_band: Record<string, number>, km_by_aspect?: Record<string, number>,
 *   gradient?: { median: number, p90: number, km_by_band: Record<string, number> },
 *   gradient_by_difficulty?: Record<string, { median: number, p90: number, km: number }>
 * }} Runs
 * @typedef {{ bottom?: number[], top?: number[], runs?: Runs }} Elevations
 * @typedef {{ name: string, km: number, members: number }} Linked
 * @typedef {{ key: string, r: IndexResort, e: Elevations | undefined, km: number | null, linked: Linked | null }} Candidate
 * @typedef {{ key: string, params: Record<string, any> }} Why
 * @typedef {{ score: number | null, why?: Why[] }} Part
 * @typedef {{ tempC: number | null, gusts: number | null, rainMm: number | null, sunHours: number | null }} Mild
 * @typedef {{
 *   start: string, end: string, snowCm: number, sunHours: number | null, gusts: number, top: number, mild: Mild
 * }} Weather
 * @typedef {{ c: Candidate, score: number, parts: Record<string, Part>, unknown: boolean, weather?: Weather }} Ranked
 * The visitor's answers: last minute (soon) for a day, a weekend or a week (days 1, 3, 7), or from one day to another;
 * the levels; the places ("<country>:<region>" for a region); the priorities as the choice's index in WEIGHTS; the size
 * (small, any, big); with kids; only the resorts open now.
 * @typedef {{
 *   soon: boolean, from: string, to: string, days: number, levels: string[], countries: string[], regions: string[],
 *   weights: Record<string, number>, size: string, kids: boolean, open: boolean
 * }} TripAnswers
 * @typedef {{
 *   today: string, soon: boolean, from: string, days: number, levels: string[], countries: string[],
 *   regions: string[], weights: Record<string, number>, size: string, kids: boolean, weekend: boolean, open: boolean
 * }} Trip
 */

const FinderCore = (() => {
  // A why: the English the translations know, and its values.
  const t = (/** @type {string} */ key, /** @type {Record<string, any>} */ params = {}) => ({ key, params });

  // What a priority's choice weighs: doesn't matter, matters, very important.
  const WEIGHTS = [0, 1, 2.5];
  const DEFAULT_WEIGHTS = { snow: 1, powder: 1, sun: 0 };
  // The size the visitor wants: a cozy resort, enough for the trip (the default), or a big one. It weighs 1, and 1.5
  // when chosen, which is a wish of its own.
  const SIZE_WEIGHT = /** @type {Record<string, number>} */ ({ small: 1.5, any: 1, big: 1.5 });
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
  // How many of the best get their forecast and resort file read (and all of those shown): all of them, when the
  // places chosen leave no more than ALL_FORECASTS (a region or two, a small country).
  const FORECAST_FOR = { lastMinute: 100, date: 60 };
  const ALL_FORECASTS = 150;
  // The forecast's days, today among them.
  const FORECAST_DAYS = 14;
  // The season the resort announced: how much of the trip it covers weighs a lot, and a resort closed on all the
  // trip's days is left out.
  const SEASON_WEIGHT = 2;

  // --- helpers ----------------------------------------------------------------------------------------------------

  /** @template T @param {T} v @returns {v is NonNullable<T>} */
  const present = (v) => v !== null && v !== undefined;
  const clamp = (/** @type {number} */ v) => Math.max(0, Math.min(1, v));
  const sum = (/** @type {Record<string, number> | undefined} */ o, /** @type {string[]} */ keys) =>
    keys.reduce((total, key) => total + (o?.[key] ?? 0), 0);
  const all = (/** @type {Record<string, number> | undefined} */ o) =>
    Object.values(o ?? {}).reduce((a, b) => a + b, 0);
  const keyOf = (/** @type {IndexResort} */ r) => `${r.country}/${r.id}`;

  // Days as yyyy-mm-dd, counted in UTC so that every engine and time zone counts them alike.
  /** @param {string} day @param {number} n */
  const addDays = (day, n) => {
    const d = new Date(`${day}T12:00:00Z`);
    d.setUTCDate(d.getUTCDate() + n);
    return d.toISOString().slice(0, 10);
  };
  /** Days from one day to another. @param {string} a @param {string} b */
  const daysBetween = (a, b) => Math.round((Date.parse(`${b}T12:00:00Z`) - Date.parse(`${a}T12:00:00Z`)) / 864e5);
  // A trip starts tomorrow at the earliest: nobody looks for today any more.
  const firstDay = (/** @type {string} */ today) => addDays(today, 1);
  // The nearest weekend not yet begun: its Saturday (and Sunday). On a Saturday or a Sunday, the next one.
  /** @param {string} today */
  function nextSaturday(today) {
    const day = new Date(`${today}T12:00:00Z`).getUTCDay();
    return addDays(today, day === 6 ? 7 : day === 0 ? 6 : 6 - day);
  }

  // --- the data ---------------------------------------------------------------------------------------------------

  // Each resort with its slopes on the map and, for a member of a linked ski area, the whole area's size: a week in
  // Les 3 Vallées is a week on all of its slopes.
  /** @param {Index} index @param {Record<string, Elevations>} elevations @param {Groups["groups"]} groups @returns {Candidate[]} */
  function candidates(index, elevations, groups) {
    const byKey = new Map(index.resorts.map((r) => [keyOf(r), r]));
    /** @param {IndexResort} r */
    const kmOf = (r) => r.slopes?.total_km ?? elevations[keyOf(r)]?.runs?.km ?? null;
    /** @type {Map<string, Linked>} */
    const linked = new Map();
    for (const group of Object.values(groups)) {
      if (group.kind !== "linked") continue;
      const members = /** @type {IndexResort[]} */ (group.members.map((key) => byKey.get(key)).filter(present));
      const area = {
        name: group.name,
        km: members.reduce((total, r) => total + (kmOf(r) ?? 0), 0),
        members: members.length,
      };
      for (const r of members) linked.set(keyOf(r), area);
    }
    return index.resorts.map((r) => ({
      key: keyOf(r),
      r,
      e: elevations[keyOf(r)],
      km: kmOf(r),
      linked: linked.get(keyOf(r)) ?? null,
    }));
  }

  // --- the criteria -----------------------------------------------------------------------------------------------

  // The snow line: the height above which the snow is sure, by latitude (1500 m in the middle of the Alps, at 46°;
  // 100 m lower for each degree north, so 1200 m in the Tatras, 300 m at the least in Scandinavia; higher to the
  // south, 1850 m in the Pyrenees, 2400 m in the Sierra Nevada), and by month: as it is in January and February,
  // higher towards the ends of the season (150 m in December and March, 450 m in November and April, 800 m in October
  // and May).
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
    for (const [band, value] of Object.entries(bands)) km += value * clamp((Number(band) + 500 - line) / 500);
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
    /** @type {Why[]} */
    const why = [];
    let score = /** @type {number | null} */ (null);
    if (runs?.km) {
      const highKm = kmAbove(runs.km_by_band, line);
      const high = highKm / runs.km;
      score = 0.35 * high + 0.35 * clamp(highKm / 60) + 0.3 * clamp((runs.median - line + 500) / 1500);
      why.push(
        t("{km} km of slopes above {line} m ({share}%)", {
          km: Math.round(highKm),
          line,
          share: Math.round(100 * high),
        }),
      );
      const aspects = runs.km_by_aspect;
      if (edge && aspects && all(aspects)) {
        const north = (sum(aspects, ["n"]) + 0.5 * sum(aspects, ["ne", "nw"])) / all(aspects);
        score = 0.8 * score + 0.2 * clamp(north / 0.5);
        if (north >= 0.4) why.push(t("mostly north-facing"));
      }
    }
    const cm = c.r.snow.mountain_cm;
    if (daysBetween(trip.today, trip.from) <= 14 && present(cm)) {
      score = score === null ? clamp(cm / 120) : 0.5 * score + 0.5 * clamp(cm / 120);
      why.push(t("{cm} cm of snow now", { cm }));
    }
    return { score, why };
  }

  // Size, the whole linked area's for one of its members. Enough for the trip (any): the km of slopes the trip's
  // length wants, then a little more for more. Big: the more the better, 10 km none of it, 100 km two thirds, 300 km
  // all. Cozy (small): up to 40 km, though not a single slope (5 km is half of it), then less, none from 150 km.
  /** @param {Candidate} c @param {Trip} trip @returns {Part} */
  function size(c, trip) {
    const km = c.linked?.km || c.km;
    if (!km) return { score: null };
    const why = [
      c.linked
        ? t("{km} km in {name}", { km: Math.round(km), name: c.linked.name })
        : t("{km} km of slopes", { km: Math.round(km) }),
    ];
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
    /** @type {Why[]} */
    const why = [];
    if (sunHours !== null) why.push(t("{hours} h of sun a day", { hours: Math.round(sunHours) }));
    if (south !== null && south >= 0.35) why.push(t("{share}% facing south", { share: Math.round(100 * south) }));
    return { score, why };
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

  const LEVEL_NAMES = /** @type {Record<string, Why>} */ ({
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
      t("{km} km easy", { km: Math.round(easy) }),
      t("{km} km intermediate", { km: Math.round(gbd.intermediate?.km ?? 0) }),
      t("{km} km difficult", { km: Math.round(hard) }),
    ];
    if (fits.length > 1 && score < 0.6) why.push(t("least for {who}", { who: LEVEL_NAMES[worst] }));
    return { score, why };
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
    const why = [t("{share}% of slopes above 2500 m", { share: Math.round(100 * above2500) })];
    if (above3000 >= 0.05) why.push(t("{share}% above 3000 m", { share: Math.round(100 * above3000) }));
    return { score: 1 - clamp(risk), why };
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
    /** @type {Why[]} */
    const why = [];
    if (tempC !== null) why.push(t("{c} °C by day", { c: Math.round(tempC) }));
    if (gusts !== null) why.push(t("gusts around {kmh} km/h", { kmh: Math.round(gusts) }));
    if (rainMm !== null && rainMm >= 1) why.push(t("{mm} mm of rain or snow a day", { mm: Math.round(rainMm) }));
    return { score: scored.reduce((total, [k, v]) => total + k * (v ?? 0), 0) / weight, why };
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
        ? t("the season opens on {day}", { day: opens })
        : closes && closes < end
          ? t("the season ends on {day}", { day: closes })
          : closes
            ? t("open until {day}", { day: closes })
            : t("the season has begun");
    return { score: inside / days, why: [why] };
  }

  // Open now, for a trip within the week: the share of lifts running and of the slopes open (in km, else counted), as
  // much each, none when it's closed.
  /** @param {Candidate} c @returns {Part} */
  function now(c) {
    // No report from the resort: most often not open yet, or not following its lifts; little better than closed.
    if (c.r.status === "no_report") return { score: 0.15, why: [t("no report from the resort")] };
    if (c.r.status !== "open") return { score: 0, why: [t("closed now")] };
    const { lifts, slopes } = c.r;
    /** @type {[number, Why][]} */
    const shares = [];
    if (lifts?.total)
      shares.push([
        lifts.open / lifts.total,
        t("{open} of {total} lifts open", { open: lifts.open, total: lifts.total }),
      ]);
    if (slopes?.total_km && present(slopes.open_km))
      shares.push([
        slopes.open_km / slopes.total_km,
        t("{open} of {total} km of slopes open", {
          open: Math.round(slopes.open_km),
          total: Math.round(slopes.total_km),
        }),
      ]);
    else if (slopes?.total && present(slopes.open))
      shares.push([
        slopes.open / slopes.total,
        t("{open} of {total} slopes open", { open: slopes.open, total: slopes.total }),
      ]);
    if (!shares.length) return { score: 0.7, why: [t("open now")] };
    return {
      score: shares.reduce((total, [share]) => total + share, 0) / shares.length,
      why: shares.map(([, why]) => why),
    };
  }

  // The forecast at the top for the days from start: the snow in the 3 days before and on them, the mean hours of
  // sun, and the strongest gusts. For kids, the mild weather of those days too, at the bottom and the top.
  /** @param {WeatherPoint} point @param {WeatherPoint | undefined} bottom @param {string} start @param {number} days @returns {Weather | null} */
  function forecastFrom(point, bottom, start, days) {
    const end = addDays(start, days - 1);
    const before = point.days.filter((d) => d.date >= addDays(start, -3) && d.date <= end);
    const during = point.days.filter((d) => d.date >= start && d.date <= end);
    if (!during.length) return null;
    const suns = /** @type {number[]} */ (during.map((d) => d.sunshine_h).filter(present));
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
  // for a trip that starts tomorrow, the fresh snow the resort reports now. Every cm counts, each a little less than
  // the one before: 20 cm is half of it, 40 cm three quarters, 80 cm nearly all.
  /** @param {Candidate} c @param {Weather} w @param {Trip} trip @returns {Part} */
  function powder(c, w, trip) {
    const fresh = daysBetween(trip.today, w.start) <= 1 ? (c.r.snow.fresh_cm ?? 0) : 0;
    const why = [
      w.snowCm >= 1 ? t("{cm} cm of new snow forecast", { cm: Math.round(w.snowCm) }) : t("no new snow forecast"),
    ];
    if (fresh) why.push(t("{cm} cm fresh now", { cm: fresh }));
    return { score: 1 - 2 ** (-(w.snowCm + fresh) / 20), why };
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
        ? t("gusts up to {kmh} km/h at {m} m: the upper lifts may stop", {
            kmh: Math.round(w.gusts),
            m: Math.round(w.top),
          })
        : t("gusts up to {kmh} km/h", { kmh: Math.round(w.gusts) });
    return { score: 1 - risk, why: [why] };
  }

  // How good the weather of some days is for this trip, by what the visitor weighed: powder, sun, and the wind for
  // everyone. Last minute goes by it to choose the days.
  /** @param {Candidate} c @param {Weather} w @param {Trip} trip */
  function weatherScore(c, w, trip) {
    const scored = /** @type {[number, number | null][]} */ ([
      [trip.weights.powder ?? 0, powder(c, w, trip).score],
      [trip.weights.sun ?? 0, w.sunHours === null ? null : clamp(w.sunHours / 8)],
      [WIND_WEIGHT, wind(w).score],
      [trip.kids ? MILD_WEIGHT : 0, mild(w).score],
    ]);
    const weight = scored.reduce((total, [k, s]) => total + (s === null ? 0 : k), 0);
    return weight ? scored.reduce((total, [k, s]) => total + k * (s ?? 0), 0) / weight : 0;
  }

  // The forecast for the trip: on its days for a date or a weekend, or for last minute on the days of the forecast
  // still ahead whose weather suits the trip best (the earliest of equals), from tomorrow, among those the resort is
  // open on all of by the season it announced, else on some of.
  /** @param {Candidate} c @param {ResortWeather} weather @param {Trip} trip @param {Resort | null} [resort] @returns {Weather | null} */
  function forecastOfTrip(c, weather, trip, resort = null) {
    const point = weather.points.find((p) => p.name === "top") ?? weather.points[0];
    const bottom = weather.points.find((p) => p.name === "bottom");
    if (!trip.soon || trip.weekend) return forecastFrom(point, bottom, trip.from, trip.days);
    const first = firstDay(trip.today);
    const starts = point.days.map((d) => d.date).filter((day) => day >= first);
    // A start that leaves the whole trip in the forecast, else the first: a week is longer than what's left.
    const fitting = starts.filter((day) => starts.includes(addDays(day, trip.days - 1)));
    const open = (/** @type {string} */ day) => season(resort, day, trip.days)?.score ?? 1;
    const inSeason = [fitting.filter((day) => open(day) === 1), fitting.filter((day) => open(day) > 0)];
    const chosen = inSeason[0].length ? inSeason[0] : inSeason[1].length ? inSeason[1] : fitting;
    const options = /** @type {Weather[]} */ (
      (chosen.length ? chosen : starts.slice(0, 1))
        .map((day) => forecastFrom(point, bottom, day, trip.days))
        .filter(present)
    ).map((w) => /** @type {[Weather, number]} */ ([w, weatherScore(c, w, trip)]));
    if (!options.length) return null;
    return options.reduce((a, b) => (b[1] > a[1] ? b : a))[0];
  }

  // --- ranking ----------------------------------------------------------------------------------------------------

  /** @param {Candidate} c @param {Trip} trip @param {Weather | null} [weather] @param {Resort | null} [resort] @returns {Ranked} */
  function rank(c, trip, weather, resort) {
    // Last minute, from the days chosen for the resort: what is open now matters less for Friday than for tomorrow.
    const ahead = daysBetween(trip.today, weather?.start ?? trip.from);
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
      size: SIZE_WEIGHT[trip.size] ?? 1,
      high: trip.kids ? HIGH_WEIGHT : 0,
    };
    if (ahead <= 7) {
      parts.now = now(c);
      weights.now = ahead <= 2 ? NOW_WEIGHT.soon : NOW_WEIGHT.week;
    }
    // Powder and wind only by the forecast: without it, they don't count.
    if (weather) {
      parts.powder = powder(c, weather, trip);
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

  // Best first; equals by their key, so that every engine sorts them alike.
  /** @param {Ranked} a @param {Ranked} b */
  const byScore = (a, b) => b.score - a.score || (a.c.key < b.c.key ? -1 : a.c.key > b.c.key ? 1 : 0);

  // --- the trip ---------------------------------------------------------------------------------------------------

  // The trip the answers describe, on today's date (yyyy-mm-dd, Vienna's): last minute, a day or a week on the best
  // days of the forecast from tomorrow, a weekend the next one not yet begun; else the dates, MAX_DAYS at most.
  /** @param {TripAnswers} answers @param {string} today @returns {Trip} */
  function tripOf(answers, today) {
    const weekend = answers.soon && answers.days === 3;
    /** @type {Record<string, number>} */
    const weights = {};
    for (const key of Object.keys(DEFAULT_WEIGHTS)) weights[key] = WEIGHTS[answers.weights[key]] ?? 0;
    return {
      today,
      soon: answers.soon,
      from: weekend ? nextSaturday(today) : answers.soon ? firstDay(today) : answers.from,
      days: weekend ? 2 : answers.soon ? answers.days : Math.min(MAX_DAYS, daysBetween(answers.from, answers.to) + 1),
      weekend,
      levels: [...answers.levels],
      countries: [...answers.countries],
      regions: [...answers.regions],
      weights,
      size: answers.size,
      kids: answers.kids,
      open: answers.open,
    };
  }

  // In the places chosen: none chosen is all of them; a country chosen whole, or the resort's region.
  /** @param {Trip | TripAnswers} trip @param {IndexResort} r */
  const inPlace = (trip, r) =>
    !(trip.countries.length || trip.regions.length) ||
    trip.countries.includes(r.country) ||
    trip.regions.includes(`${r.country}:${r.region ?? ""}`);

  // The first ranking, from the index and the ski tiles alone: the resorts in the places (open now, if asked), one for
  // each linked area (the best of its members, which the area's size counts for).
  /** @param {Candidate[]} pool @param {Trip} trip @returns {Ranked[]} */
  function shortlist(pool, trip) {
    const ranked = pool
      .filter((c) => inPlace(trip, c.r))
      .filter((c) => !trip.open || c.r.status === "open")
      .map((c) => rank(c, trip))
      .sort(byScore);
    const seen = new Set();
    return ranked.filter((x) => {
      if (!x.c.linked) return true;
      if (seen.has(x.c.linked.name)) return false;
      seen.add(x.c.linked.name);
      return true;
    });
  }

  // The resorts of the first ranking whose forecast (when the trip is within its days) and resort file (for the
  // season) are read before ranking them again: the best FORECAST_FOR, all of them up to ALL_FORECASTS, and at least
  // the shown first ones.
  /** @param {Ranked[]} list @param {Trip} trip @param {number} shown @returns {{ check: Ranked[], forecast: boolean }} */
  function toCheck(list, trip, shown) {
    const ahead = daysBetween(trip.today, trip.from);
    return {
      check:
        list.length <= ALL_FORECASTS
          ? list
          : list.slice(0, Math.max(shown, trip.soon ? FORECAST_FOR.lastMinute : FORECAST_FOR.date)),
      forecast: trip.soon || (ahead >= 0 && ahead < FORECAST_DAYS),
    };
  }

  // The ranking again with the files read for toCheck()'s resorts (by key; a missing one is null): those closed on
  // all the trip's days left out (how many in closed), the ones further down, unchecked, after them.
  /**
   * @param {Ranked[]} list @param {Trip} trip @param {Ranked[]} checked
   * @param {Record<string, ResortWeather | null>} weathers @param {Record<string, Resort | null>} files
   * @returns {{ list: Ranked[], closed: number }}
   */
  function rankAgain(list, trip, checked, weathers, files) {
    const again = checked.map((x) => {
      const w = weathers[x.c.key];
      const file = files[x.c.key] ?? null;
      return rank(x.c, trip, w ? forecastOfTrip(x.c, w, trip, file) : null, file);
    });
    const open = again.filter((x) => x.parts.season?.score !== 0).sort(byScore);
    return { list: [...open, ...list.slice(checked.length)], closed: again.length - open.length };
  }

  // --- who's going ------------------------------------------------------------------------------------------------

  // A kind of trip sets the levels, the size and what matters (the choices' indexes in WEIGHTS); with kids also kids,
  // which ranks high resorts low and goes by mild weather.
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

  // The kind of trip levels picked one by one are nearest, for its size and priorities: beginners without the
  // advanced, as with kids (sunshine, a cozy resort); the advanced without beginners, as advanced friends (fresh snow,
  // a big one); else as a mixed group.
  /** @param {string[]} levels */
  function nearestGroup(levels) {
    const low = levels.includes("beginner");
    const highUp = levels.includes("advanced") || levels.includes("expert");
    const like = low && !highUp ? "kids" : highUp && !low && !levels.includes("intermediate") ? "friends" : "mixed";
    return /** @type {(typeof GROUPS)[number]} */ (GROUPS.find((g) => g.key === like));
  }

  return {
    WEIGHTS,
    DEFAULT_WEIGHTS,
    MAX_DAYS,
    GROUPS,
    addDays,
    daysBetween,
    firstDay,
    nextSaturday,
    candidates,
    tripOf,
    inPlace,
    shortlist,
    toCheck,
    rankAgain,
    rank,
    forecastOfTrip,
    nearestGroup,
  };
})();
