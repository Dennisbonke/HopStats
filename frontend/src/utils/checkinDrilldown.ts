import { CHECKIN_EXPLORER_PATH, DEFAULT_REPORTING_TIMEZONE } from "./explorer";
import { validDay, validThreshold } from "../pages/explorerState";

export const scopeLabels = {
  search: "Beer or brewery",
  start: "Start date",
  end: "End date",
  timezone: "Timezone",
  weekday: "Weekday",
  hour: "Local hour",
  start_at: "From timestamp",
  end_before: "Before timestamp",
  beer_id: "Beer",
  brewery_id: "Brewery",
  style_id: "Observed style",
  brewery_missing: "Missing brewery",
  style_missing: "Missing observed style",
  rating_min: "Minimum rating",
  rating_max: "Maximum rating",
  rating_min_exclusive: "Exclude minimum rating",
  rating_max_exclusive: "Exclude maximum rating",
  unrated: "Unrated",
  abv_min: "Minimum ABV",
  abv_max: "Maximum ABV",
  abv_min_exclusive: "Exclude minimum ABV",
  abv_max_exclusive: "Exclude maximum ABV",
  abv_missing: "Unknown ABV",
  serving_type: "Serving type",
  serving_missing: "Unknown serving type",
  brewery_country: "Brewery country",
  brewery_country_missing: "Unknown brewery country",
  venue_country: "Venue country",
  venue_country_state: "Venue country availability",
  activity: "Activity",
} as const;

export const weekdayNames = [
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
  "Sunday",
];

export function localHourRange(hour: number) {
  const clock = (value: number) => `${String(value % 24).padStart(2, "0")}:00`;
  return `${clock(hour)}–${clock(hour + 1)}`;
}

export function recurringValue(key: "weekday" | "hour", raw: string | null) {
  if (raw === null || !/^[0-9]{1,2}$/.test(raw)) return undefined;
  const value = Number(raw);
  return value <= (key === "weekday" ? 6 : 23) ? value : undefined;
}

export type Activity = "all" | "discoveries" | "repeats";
export type CheckinView = "checkins" | "beers";
export type CheckinSort = "newest" | "oldest" | "rating_desc" | "rating_asc";
export type ScopeKey = keyof typeof scopeLabels;
type ScopeFlag = (typeof scopeFlags)[number];

export type CheckinScope = Partial<
  Record<
    Exclude<
      ScopeKey,
      ScopeFlag | "activity" | "venue_country_state" | "weekday" | "hour"
    >,
    string
  >
> &
  Partial<Record<ScopeFlag, "true">> & {
    activity?: Activity;
    weekday?: number;
    hour?: number;
    venue_country_state?: "unknown" | "no_venue";
  };

const scopeFlags = [
  "brewery_missing",
  "style_missing",
  "rating_min_exclusive",
  "rating_max_exclusive",
  "unrated",
  "abv_min_exclusive",
  "abv_max_exclusive",
  "abv_missing",
  "serving_missing",
  "brewery_country_missing",
] as const;
const scopeKeys = Object.keys(scopeLabels) as ScopeKey[];

const originKeys = ["source", "label", "metric", "range", "from"] as const;
const resultKeys = ["page", "page_size", "view", "sort"] as const;
const checkinKeys = new Set<string>([
  ...scopeKeys,
  ...originKeys,
  "original",
  ...resultKeys,
]);

export type DrilldownSource =
  "analytics" | "dashboard" | "beer" | "brewery" | "style";
export type DrilldownSelection = {
  source: DrilldownSource;
  label: string;
  scope: CheckinScope;
  metric: "checkins" | "beers" | "discoveries" | "repeats";
  range: "period" | "cumulative";
  view?: CheckinView;
  returnTo: string;
};

const originPaths: Record<DrilldownSource, RegExp> = {
  analytics: /^\/analytics$/,
  dashboard: /^\/$/,
  beer: /^\/explore\/beers\/[1-9][0-9]{0,18}$/,
  brewery: /^\/explore\/breweries\/[1-9][0-9]{0,18}$/,
  style: /^\/explore\/styles\/[1-9][0-9]{0,18}$/,
};

export function safeDrilldownReturn(
  source: DrilldownSource,
  destination: string,
) {
  if (
    destination.length > 2000 ||
    !destination.startsWith("/") ||
    destination.startsWith("//") ||
    // eslint-disable-next-line no-control-regex -- Reject control characters before URL normalization.
    /[\\\u0000-\u0020\u007f]/u.test(destination)
  )
    return null;
  try {
    const url = new URL(destination, "https://hopstats.invalid");
    if (
      url.origin !== "https://hopstats.invalid" ||
      url.hash ||
      !originPaths[source].test(url.pathname)
    )
      return null;
    // Keep filters and zoom but reject embedded return-navigation trails.
    if (
      ["returnTo", "catalogueReturn", "from"].some((key) =>
        url.searchParams.has(key),
      )
    )
      return null;
    return url.pathname + url.search;
  } catch {
    return null;
  }
}

export function scopeParams(scope: CheckinScope) {
  const params = new URLSearchParams();
  for (const key of scopeKeys) {
    const value = scope[key];
    if (value !== undefined && value !== "") params.set(key, String(value));
  }
  return params;
}

const MAX_ORIGINAL_LENGTH = 4500;
const maxEntityId = "9223372036854775807";

function canonicalTimezone(timezone = DEFAULT_REPORTING_TIMEZONE) {
  try {
    return new Intl.DateTimeFormat("en", {
      timeZone: timezone,
    }).resolvedOptions().timeZone;
  } catch {
    return null;
  }
}

export function validCheckinEntityId(id: string) {
  return (
    /^[1-9][0-9]{0,18}$/.test(id) &&
    (id.length < maxEntityId.length || id <= maxEntityId)
  );
}

function normalizedScope(scope: CheckinScope) {
  const values = scopeParams(scope);
  for (const key of ["weekday", "hour"] as const) {
    const value = scope[key];
    if (value !== undefined && recurringValue(key, String(value)) === undefined)
      return null;
  }
  if (scope.activity === "all") values.delete("activity");
  if (scope.search) {
    // SQLite's literal name search folds ASCII case.
    values.set(
      "search",
      scope.search.replace(/[A-Z]/g, (letter) => letter.toLowerCase()),
    );
  }
  for (const id of [scope.beer_id, scope.brewery_id, scope.style_id]) {
    if (id && !validCheckinEntityId(id)) return null;
  }

  if (
    [scope.start, scope.end].some((day) => day && !validDay(day)) ||
    (scope.start && scope.end && scope.start > scope.end) ||
    ((scope.start || scope.end) && (scope.start_at || scope.end_before))
  )
    return null;
  const zone = canonicalTimezone(scope.timezone);
  if (!zone) return null;
  if (
    (scope.start ||
      scope.end ||
      scope.weekday !== undefined ||
      scope.hour !== undefined) &&
    zone !== DEFAULT_REPORTING_TIMEZONE
  )
    values.set("timezone", zone);
  else values.delete("timezone");
  for (const key of ["start_at", "end_before"] as const) {
    const value = scope[key];
    if (!value) continue;
    const match =
      /^(\d{4}-\d{2}-\d{2})(T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d)(?:\.(\d{1,6}))?(Z|[+-]\d{2}:\d{2})$/.exec(
        value,
      );
    if (!match || !validDay(match[1])) return null;
    const second = Date.parse(match[1] + match[2] + match[4]);
    if (!Number.isFinite(second)) return null;
    // Keep SQLite's microsecond boundary when normalizing offset timestamps.
    values.set(
      key,
      new Date(second).toISOString().slice(0, -5) +
        "." +
        (match[3] ?? "").padEnd(6, "0") +
        "Z",
    );
  }
  const exactStart = values.get("start_at");
  const exactEnd = values.get("end_before");
  if (exactStart && exactEnd && exactStart >= exactEnd) return null;

  for (const dimension of ["rating", "abv"] as const) {
    const low = scope[`${dimension}_min`];
    const high = scope[`${dimension}_max`];
    const excludeLow = scope[`${dimension}_min_exclusive`];
    const excludeHigh = scope[`${dimension}_max_exclusive`];
    const missing = dimension === "rating" ? scope.unrated : scope.abv_missing;
    if (
      (missing && (low || high)) ||
      (excludeLow && !low) ||
      (excludeHigh && !high)
    )
      return null;
    for (const key of [`${dimension}_min`, `${dimension}_max`] as const) {
      const bound = scope[key];
      if (!bound) continue;
      const number = Number(bound);
      if (
        !validThreshold(bound.replace(/^\+/, ""), dimension === "rating") ||
        number > 999.99
      )
        return null;
      values.set(key, number.toFixed(2));
    }
    if (
      low &&
      high &&
      (Number(low) > Number(high) ||
        (Number(low) === Number(high) && (excludeLow || excludeHigh)))
    )
      return null;
  }
  if (
    (scope.brewery_missing && (scope.brewery_id || scope.brewery_country)) ||
    (scope.style_missing && scope.style_id) ||
    (scope.serving_missing && scope.serving_type) ||
    (scope.brewery_country_missing && scope.brewery_country) ||
    (scope.venue_country_state && scope.venue_country)
  )
    return null;
  values.sort();
  return values.toString();
}

function readOriginal(params: URLSearchParams) {
  const raw = params.get("original");
  if (
    params.getAll("original").length !== 1 ||
    raw === null ||
    raw.length > MAX_ORIGINAL_LENGTH ||
    /%(?![\da-f]{2})/i.test(raw)
  )
    return null;
  const original = new URLSearchParams(raw);
  if ([...original.keys()].some((key) => !Object.hasOwn(scopeLabels, key)))
    return null;
  const { scope, error } = readScope(original);
  return error || normalizedScope(scope) === null ? null : scope;
}

export function drilldownLink(selection: DrilldownSelection) {
  const destination = safeDrilldownReturn(selection.source, selection.returnTo);
  if (!destination || !selection.label.trim() || selection.label.length > 160)
    throw new Error("Invalid drill-down origin");
  const scope = { ...selection.scope };
  if (selection.metric === "discoveries" || selection.metric === "repeats")
    scope.activity = selection.metric;
  const params = scopeParams(scope);
  const original = params.toString();
  if (
    original.length > MAX_ORIGINAL_LENGTH ||
    readOriginal(new URLSearchParams({ original })) === null
  )
    throw new Error("Invalid drill-down population");
  params.set("original", original);
  if (
    (selection.view ??
      (selection.metric === "beers" ? "beers" : "checkins")) === "beers"
  )
    params.set("view", "beers");
  params.set("source", selection.source);
  params.set("label", selection.label.trim());
  params.set("metric", selection.metric);
  params.set("range", selection.range);
  params.set("from", destination);
  if (returnQueryLength(params) > 7800)
    throw new Error("Drill-down URL is too long");
  return `${CHECKIN_EXPLORER_PATH}?${params}`;
}

export function readDrilldown(
  params: URLSearchParams,
): (Omit<DrilldownSelection, "scope"> & { scope: CheckinScope | null }) | null {
  if (originKeys.some((key) => params.getAll(key).length !== 1)) return null;
  const source = params.get("source") as DrilldownSource;
  const label = params.get("label")?.trim();
  const metric = params.get("metric");
  const range = params.get("range");
  if (
    !Object.hasOwn(originPaths, source) ||
    !label ||
    label.length > 160 ||
    (metric !== "checkins" &&
      metric !== "beers" &&
      metric !== "discoveries" &&
      metric !== "repeats") ||
    (range !== "period" && range !== "cumulative")
  )
    return null;
  const returnTo = safeDrilldownReturn(source, params.get("from") ?? "");
  const scope = readOriginal(params);
  const scopeMatchesMetric =
    (metric !== "discoveries" && metric !== "repeats") ||
    scope?.activity === metric;
  const view = params.get("view") === "beers" ? "beers" : "checkins";
  return returnTo
    ? {
        source,
        label,
        scope: scopeMatchesMetric ? scope : null,
        metric,
        range,
        view,
        returnTo,
      }
    : null;
}

function readBoundedNumber(
  params: URLSearchParams,
  key: string,
  fallback: number,
  max: number,
) {
  const raw = params.get(key);
  if (raw === null) return fallback;
  return /^[1-9][0-9]{0,9}$/.test(raw) && Number(raw) <= max
    ? Number(raw)
    : null;
}

function returnQueryLength(params: URLSearchParams) {
  return new URLSearchParams({
    returnTo: `${CHECKIN_EXPLORER_PATH}?${params}`,
  }).toString().length;
}

function readScope(params: URLSearchParams) {
  const scope: CheckinScope = {};
  let error: string | null = null;
  for (const key of scopeKeys) {
    if (params.getAll(key).length > 1)
      error = "Use one value per check-in filter.";
  }
  for (const key of scopeKeys) {
    const raw = params.get(key);
    if (key === "weekday" || key === "hour") {
      const value = recurringValue(key, raw);
      if (value !== undefined) scope[key] = value;
      else if (raw !== null) error = `Invalid ${scopeLabels[key]} filter.`;
      continue;
    }
    const value = raw?.trim();
    if (!value) continue;
    const maxLength = key === "search" ? 200 : 100;
    if (value.length > maxLength) {
      error = `${scopeLabels[key]} is too long.`;
      continue;
    }
    if (key === "activity") {
      if (value === "all" || value === "discoveries" || value === "repeats")
        scope.activity = value;
      else error = "Invalid activity filter.";
    } else if (key === "venue_country_state") {
      if (value === "unknown" || value === "no_venue") scope[key] = value;
      else error = "Invalid venue country availability.";
    } else if (scopeFlags.some((flag) => flag === key)) {
      if (value === "true") scope[key as ScopeFlag] = value;
      else if (value !== "false") error = `Invalid ${scopeLabels[key]} filter.`;
    } else {
      (scope as Partial<Record<ScopeKey, string>>)[key] = value;
    }
  }
  return { scope, error };
}

export function readCheckinUrl(params: URLSearchParams) {
  const { scope, error: scopeError } = readScope(params);
  let error = scopeError;
  if (returnQueryLength(params) > 7800)
    error = "The check-in filter URL is too long.";
  else if ([...params.keys()].some((key) => !checkinKeys.has(key)))
    error = "The URL contains an unknown check-in filter.";
  else if (scope.timezone && !canonicalTimezone(scope.timezone))
    error = "Use an IANA timezone supported by your browser.";
  for (const key of resultKeys) {
    if (params.getAll(key).length > 1)
      error = "Use one value per check-in filter.";
  }
  const drilldown = readDrilldown(params);
  const population = normalizedScope(scope);
  const original = drilldown?.scope ? normalizedScope(drilldown.scope) : null;
  const page = readBoundedNumber(params, "page", 1, 2147483647);
  const pageSize = readBoundedNumber(params, "page_size", 25, 100);
  if (page === null || pageSize === null) error = "Invalid page or page size.";
  const view = params.get("view") ?? "checkins";
  if (view !== "checkins" && view !== "beers") error = "Invalid results view.";
  const sort = params.get("sort") ?? "newest";
  if (!["newest", "oldest", "rating_desc", "rating_asc"].includes(sort))
    error = "Invalid sort order.";

  return {
    scope,
    error,
    page: page ?? 1,
    pageSize: pageSize ?? 25,
    view: view === "beers" ? ("beers" as const) : ("checkins" as const),
    sort: sort as CheckinSort,
    drilldown,
    populationModified: original === null ? null : population !== original,
  };
}

export function updateCheckinScope(
  params: URLSearchParams,
  scope: CheckinScope,
) {
  const next = new URLSearchParams(params);
  scopeKeys.forEach((key) => next.delete(key));
  next.delete("page");
  for (const [key, value] of scopeParams(scope)) next.set(key, value);
  return next;
}

export function clearCheckinUrl(
  params: URLSearchParams,
  retainOrigin: boolean,
) {
  const clean = new URLSearchParams();
  if (retainOrigin) {
    for (const key of originKeys) {
      const value = params.get(key);
      if (value) clean.set(key, value);
    }
  }
  if (retainOrigin && readOriginal(params) !== null)
    clean.set("original", params.get("original")!);
  return clean;
}
