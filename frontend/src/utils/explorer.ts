import { asArray, asRecord } from "./unknown";

export function safeImageUrl(value: string | null): string | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    return ["https:", "http:"].includes(url.protocol) &&
      !url.username &&
      !url.password
      ? url.href
      : null;
  } catch {
    return null;
  }
}

export const CHECKIN_EXPLORER_PATH = "/explore/checkins";
export const STYLE_COMPLETION_PATH = "/explore/styles/completion";

export function safeExplorerReturn(
  value: string | null,
  fallback = "/explore/beers",
): string {
  if (!value) return fallback;
  try {
    const url = new URL(value, window.location.origin);
    return url.origin === window.location.origin &&
      !url.hash &&
      (url.pathname === STYLE_COMPLETION_PATH ||
        url.pathname === CHECKIN_EXPLORER_PATH ||
        /^\/explore\/(beers|breweries|styles)(\/[1-9][0-9]*)?$/.test(
          url.pathname,
        ))
      ? `${url.pathname}${url.search}`
      : fallback;
  } catch {
    return fallback;
  }
}
export const explorerReturnUrl = (value: string | null) =>
  safeExplorerReturn(value);
export const styleReturnUrl = (value: string | null) =>
  safeExplorerReturn(value, "/explore/styles");
export function styleDetailUrl(id: number, search: string): string {
  return `/explore/styles/${id}?${new URLSearchParams({ returnTo: `/explore/styles${search}` })}`;
}
// Only catalogue URLs may carry the independent new-tab fallback.
export function safeCatalogueReturn(value: unknown): string | null {
  if (
    typeof value !== "string" ||
    !/^\/explore\/(beers|breweries|checkins|styles(?:\/completion)?)(?:\?|$)/.test(
      value,
    ) ||
    value.length > 8192 ||
    !value.startsWith("/explore/")
  )
    return null;
  try {
    const url = new URL(value, window.location.origin);
    return url.origin === window.location.origin &&
      !url.hash &&
      /^\/explore\/(beers|breweries|checkins|styles(?:\/completion)?)$/.test(
        url.pathname,
      ) &&
      !url.searchParams.has("returnTo") &&
      !url.searchParams.has("catalogueReturn")
      ? url.pathname + url.search
      : null;
  } catch {
    return null;
  }
}
export function isExplorerDetail(value: string) {
  return /^\/explore\/(beers|breweries|styles)\/[1-9][0-9]*(?:\?|$)/.test(
    value,
  );
}
function catalogueDestination(
  params: URLSearchParams,
  state: Record<string, unknown> | null,
  fallback: string,
) {
  return (
    safeCatalogueReturn(state?.explorerCatalogueReturn) ??
    safeCatalogueReturn(params.get("catalogueReturn")) ??
    safeCatalogueReturn(params.get("returnTo")) ??
    fallback
  );
}
// Keep the same-tab trail in bounded history state and just one catalogue URL in links.
export function detailLink(
  entity: "beers" | "breweries" | "styles",
  id: number,
  location: {
    pathname: string;
    search: string;
    state: unknown;
  },
) {
  const query = new URLSearchParams(location.search);
  const state = asRecord(location.state);
  const catalogue =
    location.pathname === CHECKIN_EXPLORER_PATH
      ? (safeCatalogueReturn(location.pathname + location.search) ??
        CHECKIN_EXPLORER_PATH)
      : catalogueDestination(
          query,
          state,
          location.pathname === STYLE_COMPLETION_PATH
            ? location.pathname + location.search
            : `/explore/${location.pathname.split("/")[2]}`,
        );
  query.delete("returnTo");
  query.delete("catalogueReturn");
  const previous = location.pathname + (query.size ? `?${query}` : "");
  const parents = asArray(state?.explorerParents) ?? [];
  const destinations = new URLSearchParams({ returnTo: previous });
  if (location.pathname !== CHECKIN_EXPLORER_PATH || previous !== catalogue)
    destinations.set("catalogueReturn", catalogue);
  return {
    to: `/explore/${entity}/${id}?${destinations}`,
    state: {
      ...state,
      explorerCatalogueReturn: catalogue,
      explorerParents: [...parents, location.pathname + location.search].slice(
        -16,
      ),
    },
  };
}
export function detailReturn(
  params: URLSearchParams,
  locationState: unknown,
  fallback: string,
) {
  const state = asRecord(locationState);
  const parents = asArray(state?.explorerParents) ?? [];
  const parent = parents.at(-1);
  if (parents.length)
    return safeExplorerReturn(
      typeof parent === "string" ? parent : null,
      fallback,
    );
  const catalogue = catalogueDestination(params, state, fallback);
  const immediate = safeExplorerReturn(params.get("returnTo"), "");
  if (isExplorerDetail(immediate)) {
    const url = new URL(immediate, window.location.origin);
    url.searchParams.delete("returnTo");
    url.searchParams.delete("catalogueReturn");
    if (
      safeCatalogueReturn(state?.explorerCatalogueReturn) ||
      safeCatalogueReturn(params.get("catalogueReturn"))
    )
      url.searchParams.set("catalogueReturn", catalogue);
    return url.pathname + (url.searchParams.size ? `?${url.searchParams}` : "");
  }
  return safeCatalogueReturn(immediate) ?? catalogue;
}
export function detailBackState(locationState: unknown) {
  const state = asRecord(locationState);
  const parents = asArray(state?.explorerParents) ?? [];
  return {
    ...state,
    explorerParents: parents.slice(0, -1),
    explorerReturnKey: state?.explorerEntryKey,
  };
}
export function beerDetailUrl(id: number, search: string): string {
  return `/explore/beers/${id}?${new URLSearchParams({ returnTo: `/explore/beers${search}` })}`;
}
// Router's initial "default" key repeats in new documents. The opaque marker
// identifies the actual saved entry across reloads without sharing that default.
const documentScrollKey = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
export function explorerEntryKey(routerKey: string): string {
  const marked = readExplorerSavedKey();
  return typeof marked === "string" && marked.length <= 128
    ? marked
    : `${documentScrollKey}:${routerKey}`;
}
export function readExplorerSavedKey() {
  return asRecord(window.history.state)?.hopstatsExplorerSavedKey;
}
export function saveExplorerScroll(
  entryKey: string,
  search: string,
  catalogue = "/explore/beers",
  alternateUrl?: string,
) {
  try {
    sessionStorage.setItem(
      `explorer-entry:${entryKey}`,
      JSON.stringify({
        url: `${catalogue}${search}`,
        alternateUrl,
        y: window.scrollY,
      }),
    );
    window.history.replaceState(
      { ...asRecord(window.history.state), hopstatsExplorerSavedKey: entryKey },
      "",
    );
  } catch {
    /* Storage is optional. */
  }
}
export function readExplorerScroll(
  entryKey: unknown,
  search: string,
  catalogue = "/explore/beers",
): number | null {
  if (typeof entryKey !== "string" || entryKey.length > 128) return null;
  try {
    const saved = asRecord(
      JSON.parse(
        sessionStorage.getItem(`explorer-entry:${entryKey}`) ?? "null",
      ),
    );
    return (saved?.url === `${catalogue}${search}` ||
      saved?.alternateUrl === `${catalogue}${search}`) &&
      typeof saved.y === "number" &&
      Number.isFinite(saved.y) &&
      saved.y >= 0
      ? saved.y
      : null;
  } catch {
    return null;
  }
}
export const DEFAULT_REPORTING_TIMEZONE = "Europe/Amsterdam";

export function checkinDate(
  value: string,
  time = false,
  timezone = DEFAULT_REPORTING_TIMEZONE,
) {
  return new Date(value).toLocaleString(undefined, {
    timeZone: timezone,
    dateStyle: "medium",
    ...(time ? { timeStyle: "short" as const } : {}),
  });
}
export function personalRating(value: number | null) {
  return value === null ? "Not rated" : value.toFixed(2);
}

export function breweryDetailUrl(id: number, search: string): string {
  return `/explore/breweries/${id}?${new URLSearchParams({ returnTo: `/explore/breweries${search}` })}`;
}
export const breweryReturnUrl = (value: string | null) =>
  safeExplorerReturn(value, "/explore/breweries");
export function breweryLocation(value: {
  city: string | null;
  state: string | null;
  country: string | null;
}) {
  return (
    [value.city, value.state, value.country]
      .filter((v) => v?.trim())
      .join(", ") || "Location unavailable"
  );
}
