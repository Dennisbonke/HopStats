import { CHECKIN_EXPLORER_PATH } from "./explorer";

export const scopeLabels = {
  search: "Beer or brewery",
  start: "Start date",
  end: "End date",
  timezone: "Timezone",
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

export type Activity = "all" | "discoveries" | "repeats";
export type CheckinView = "checkins" | "beers";
export type CheckinSort = "newest" | "oldest" | "rating_desc" | "rating_asc";
export type ScopeKey = keyof typeof scopeLabels;
type ScopeFlag = (typeof scopeFlags)[number];

export type CheckinScope = Partial<
  Record<
    Exclude<ScopeKey, ScopeFlag | "activity" | "venue_country_state">,
    string
  >
> &
  Partial<Record<ScopeFlag, "true">> & {
    activity?: Activity;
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

function safeDrilldownReturn(source: DrilldownSource, destination: string) {
  if (
    destination.length > 2000 ||
    !destination.startsWith("/") ||
    destination.startsWith("//") ||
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
    if (value) params.set(key, value);
  }
  return params;
}

export function drilldownLink(selection: DrilldownSelection) {
  const destination = safeDrilldownReturn(selection.source, selection.returnTo);
  if (!destination || !selection.label.trim() || selection.label.length > 160)
    throw new Error("Invalid drill-down origin");
  const scope = { ...selection.scope };
  if (selection.metric === "discoveries" || selection.metric === "repeats")
    scope.activity = selection.metric;
  const params = scopeParams(scope);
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
  return `${CHECKIN_EXPLORER_PATH}?${params}`;
}

export function readDrilldown(
  params: URLSearchParams,
  scope: CheckinScope,
): DrilldownSelection | null {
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
  const view = params.get("view") === "beers" ? "beers" : "checkins";
  return returnTo
    ? { source, label, scope, metric, range, view, returnTo }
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

export function readCheckinUrl(params: URLSearchParams) {
  const scope: CheckinScope = {};
  let error: string | null = null;
  const returnQuery = new URLSearchParams({
    returnTo: `${CHECKIN_EXPLORER_PATH}?${params}`,
  });
  if (returnQuery.toString().length > 7800)
    error = "The check-in filter URL is too long.";
  else if ([...params.keys()].some((key) => !checkinKeys.has(key)))
    error = "The URL contains an unknown check-in filter.";
  for (const key of [...scopeKeys, ...resultKeys]) {
    if (params.getAll(key).length > 1)
      error = "Use one value per check-in filter.";
  }
  for (const key of scopeKeys) {
    const value = params.get(key)?.trim();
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
    view: (view === "beers" ? "beers" : "checkins") as CheckinView,
    sort: sort as CheckinSort,
    drilldown: readDrilldown(params, scope),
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
  return clean;
}
