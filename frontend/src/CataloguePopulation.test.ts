import { expect, test } from "vitest";
import { cataloguePopulationModified } from "./utils/cataloguePopulation";
import {
  type CatalogueView,
  drilldownLink,
  readDrilldown,
  safeDrilldownCatalogue,
  safeDrilldownReturn,
} from "./utils/checkinDrilldown";
import { detailReturn } from "./utils/explorer";

const query = (value: string) => new URLSearchParams(value);
function modified(
  destination: CatalogueView,
  original: string | null,
  current: string,
) {
  return cataloguePopulationModified(
    destination,
    original === null ? null : query(original),
    query(current),
  );
}

test.each([
  [
    "beers",
    "brewery_id=7&brewery_id=12&style_id=9223372036854775807&style_id=10&rating_min=2&abv_max=8.50",
    "abv_max=8.5&style_id=10&style_id=9223372036854775807&brewery_id=12&brewery_id=7&brewery_id=7&rating_min=2.0",
  ],
  [
    "breweries",
    "start=2026-03-29&country=NL&country=BE&rating_max=2",
    "discovery=all&start=2026-03-29&timezone=Europe%2FAmsterdam&country=BE&country=NL&rating_max=2e0&unknown_country=false",
  ],
  [
    "styles",
    "abv_min=2&rating_max=4&min_breweries=0",
    "rating_max=4.00&abv_min=2.0&min_breweries=0&timezone=Europe%2FAmsterdam&discovery=all",
  ],
  [
    "beers",
    "search=%20IPA%20",
    "search=ipa&sort=abv_desc&page=2&page_size=100&source=dashboard",
  ],
] as const)(
  "%s compares supported equivalent filters",
  (destination, original, current) => {
    expect(modified(destination, original, current)).toBe(false);
    expect(modified(destination, current, original)).toBe(false);
  },
);

test.each([
  ["beers", "brewery_id=7", "brewery_id=8"],
  ["beers", "style_id=7", "style_id=8"],
  ["beers", "search=stout", "search=porter"],
  ["beers", "rating_min=0", ""],
  ["beers", "reference_style=stout", "reference_style=porter"],
  [
    "breweries",
    "start=2026-03-29&end=2026-03-30",
    "start=2026-03-29&end=2026-03-31",
  ],
  [
    "styles",
    "start=2026-03-29&discovery=new",
    "start=2026-03-29&discovery=previous",
  ],
  ["styles", "start=2026-03-29", "start=2026-03-29&timezone=UTC"],
  ["breweries", "country=NL", "country=NL&unknown_country=true"],
  ["styles", "min_breweries=2", "min_breweries=3"],
] as const)(
  "%s detects predicate changes and restoration",
  (destination, original, changed) => {
    expect(modified(destination, original, changed)).toBe(true);
    expect(modified(destination, original, original)).toBe(false);
  },
);

test.each([
  ["beers", "brewery_id=01"],
  ["beers", "brewery_id=1e0"],
  ["beers", "style_id=9223372036854775808"],
  ["beers", "rating_min=invalid"],
  ["beers", "rating_min=4&rating_max=2"],
  ["beers", "rating_min=2&rating_min=2"],
  ["beers", "diagnostic=unmapped:not-an-id"],
  ["breweries", "min_checkins=2.0"],
  ["breweries", "unknown_country=maybe"],
  ["styles", "start=2026-02-31"],
  ["styles", "timezone=Invalid%2FZone"],
  ["styles", "timezone=%2B01%3A00"],
  ["styles", "discovery="],
] as const)(
  "%s rejects malformed filter representations in comparisons",
  (destination, invalid) => {
    expect(modified(destination, null, "")).toBeNull();
    expect(modified(destination, invalid, "")).toBeNull();
    expect(modified(destination, "", invalid)).toBe(true);
  },
);

const brewery = "/explore/breweries/7";
const style = "/explore/styles/8";
const beer = "/explore/beers/12";
const brewerySelection = {
  source: "brewery",
  destination: "beers",
  metric: "beers",
  label: "Unique beers",
  range: "cumulative",
  scope: { brewery_id: "7" },
} as const;
const beers = drilldownLink({ ...brewerySelection, returnTo: brewery });
const detail = (
  path: string,
  key: "catalogueReturn" | "returnTo",
  parent: string,
) => `${path}?${new URLSearchParams({ [key]: parent })}`;
function change(url: string, key: string, value: string, append = false) {
  const parsed = new URL(url, "https://hopstats.invalid");
  if (append) parsed.searchParams.append(key, value);
  else parsed.searchParams.set(key, value);
  return parsed.pathname + parsed.search;
}

test("preserves classic Analytics and Dashboard catalogue origins as nested fallbacks", () => {
  const analytics = drilldownLink({
    source: "analytics",
    destination: "breweries",
    metric: "breweries",
    label: "New breweries",
    range: "period",
    scope: { start: "2026-03-29", discovery: "new" },
    returnTo: "/analytics?period=last_year",
  });
  const breweryDetail = detail(brewery, "catalogueReturn", analytics);
  const nestedBeers = drilldownLink({
    ...brewerySelection,
    returnTo: breweryDetail,
  });
  const beerDetail = detail(beer, "catalogueReturn", nestedBeers);
  expect(safeDrilldownReturn("beer", beerDetail)).toBe(beerDetail);
  const dashboard = drilldownLink({
    source: "dashboard",
    destination: "beers",
    metric: "beers",
    label: "Unique beers",
    range: "cumulative",
    scope: {},
    returnTo: "/",
  });
  expect(safeDrilldownCatalogue(dashboard)).toBe(dashboard);
  expect(
    safeDrilldownReturn("beer", detail(beer, "catalogueReturn", dashboard)),
  ).not.toBeNull();

  const parent = detail(beer, "returnTo", style);
  const withBoth = change(parent, "catalogueReturn", nestedBeers);
  const validated = safeDrilldownReturn("beer", withBoth);
  expect(validated).toBe(withBoth);
  expect(
    detailReturn(
      new URL(withBoth, "https://hopstats.invalid").searchParams,
      null,
      "/explore/beers",
    ),
  ).toBe(detail(style, "catalogueReturn", nestedBeers));
});

test.each([
  "https://evil.test/explore/beers",
  "//evil.test/explore/beers",
  "/explore/../explore/beers",
  "/explore/%62eers",
  "/explore/beers?search=%no",
  "/explore/beers?search=x#",
  "/explore/beers?label=orphan",
  "/explore/beers?original=",
  change(beers, "from", "https://evil.test/explore/breweries/7"),
  change(beers, "from", "/explore/breweries/%37"),
  change(beers, "from", "/explore/breweries/8"),
  change(beers, "source", "style"),
  change(beers, "metric", "styles"),
  change(beers, "range", "unknown"),
  change(beers, "source", "brewery", true),
  change(beers, "original", "brewery_id=7", true),
  change(beers, "original", "brewery_id="),
  change(beers, "original", "brewery_id=8"),
  change(beers, "from", detail(brewery, "catalogueReturn", beers)),
  change(
    beers,
    "from",
    change(brewery, "returnTo", style, true) + "&returnTo=" + style,
  ),
  change(beers, "search", "x".repeat(1500)),
])("rejects unsafe or inconsistent catalogue fallbacks %s", (url) => {
  expect(safeDrilldownCatalogue(url)).toBeNull();
  expect(
    safeDrilldownReturn("beer", detail(beer, "catalogueReturn", url)),
  ).toBeNull();
});

test("rejects excessive nesting even when detail identities do not recur", () => {
  const first = drilldownLink({ ...brewerySelection, returnTo: brewery });
  const second = drilldownLink({
    ...brewerySelection,
    source: "style",
    scope: { style_id: "8" },
    returnTo: detail(style, "catalogueReturn", first),
  });
  const third = drilldownLink({
    ...brewerySelection,
    scope: { brewery_id: "9" },
    returnTo: detail("/explore/breweries/9", "catalogueReturn", second),
  });
  expect(safeDrilldownCatalogue(third)).toBe(third);
  expect(
    safeDrilldownReturn("beer", detail(beer, "catalogueReturn", third)),
  ).toBeNull();
});

test("keeps the original-population unavailable state on directly visited legacy or malformed links", () => {
  const url = new URL(beers, "https://hopstats.invalid");
  for (const original of [
    null,
    "brewery_id=",
    "brewery_id=bad",
    "brewery_id=8",
  ]) {
    if (original === null) url.searchParams.delete("original");
    else url.searchParams.set("original", original);
    const origin = readDrilldown(url.searchParams, "beers");
    expect(origin?.returnTo).toBe(brewery);
    expect(origin?.original).toBeNull();
  }
});
