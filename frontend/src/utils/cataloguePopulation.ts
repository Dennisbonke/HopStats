import * as beers from "../pages/explorerState";
import * as breweries from "../pages/breweryState";
import * as styles from "../pages/styleState";
import { type CatalogueView, validCheckinEntityId } from "./checkinDrilldown";

type CatalogueFilters<Filters> = {
  FILTER_KEYS: readonly (keyof Filters & string)[];
  readFilters: (params: URLSearchParams) => Filters;
  writeFilters: (params: URLSearchParams, filters: Filters) => void;
  sameFilters: (left: Filters, right: Filters) => boolean;
};

const repeated = new Set(["brewery_id", "style_id", "country"]);
const defaults = new Map([
  ["discovery", "all"],
  ["timezone", "Europe/Amsterdam"],
  ["unknown_country", "false"],
]);

function validCatalogueToken(key: string, value: string) {
  // These two Beer Explorer filters pass through the URL reader verbatim.
  if (key === "reference_style")
    return value.length <= 100 && /^[a-z0-9]+(-[a-z0-9]+)*$/.test(value);
  if (key === "diagnostic") {
    const match =
      /^(unmapped|conflict|excluded|retired|missing_metadata|unclassified):(null|[1-9][0-9]{0,18})$/.exec(
        value,
      );
    return (
      value.length <= 36 &&
      match !== null &&
      (match[2] === "null" || validCheckinEntityId(match[2]))
    );
  }
  return true;
}

function readPopulation<Filters>(
  catalogue: CatalogueFilters<Filters>,
  params: URLSearchParams,
) {
  const values = params.getAll("search");
  if (values.length > 1 || (values[0]?.length ?? 0) > 200) return null;
  // SQLite's literal name search folds ASCII case.
  const search = (values[0] ?? "")
    .trim()
    .replace(/[A-Z]/g, (letter) => letter.toLowerCase());
  const filters = catalogue.readFilters(params);
  const effective = new URLSearchParams();
  catalogue.writeFilters(effective, filters);

  for (const key of catalogue.FILTER_KEYS) {
    const raw = params.getAll(key);
    if (!raw.length) continue;
    if (!repeated.has(key) && raw.length !== 1) return null;
    if (raw.length === 1 && raw[0] === defaults.get(key)) continue;
    const parsed = new Set(effective.getAll(key));
    // The existing readers can omit malformed values and reset reversed ranges.
    // Check what survived before treating their parsed filters as comparable.
    if (
      raw.some(
        (value) => !parsed.has(value) || !validCatalogueToken(key, value),
      )
    )
      return null;
  }
  return { search, filters };
}

function compare<Filters>(
  catalogue: CatalogueFilters<Filters>,
  original: URLSearchParams,
  current: URLSearchParams,
) {
  const initial = readPopulation(catalogue, original);
  if (!initial) return null;
  const active = readPopulation(catalogue, current);
  return (
    !active ||
    active.search !== initial.search ||
    !catalogue.sameFilters(initial.filters, active.filters)
  );
}

export function cataloguePopulationModified(
  destination: CatalogueView,
  original: URLSearchParams | null,
  current: URLSearchParams,
) {
  if (!original) return null;
  switch (destination) {
    case "beers":
      return compare(beers, original, current);
    case "breweries":
      return compare(breweries, original, current);
    case "styles":
      return compare(styles, original, current);
  }
}
