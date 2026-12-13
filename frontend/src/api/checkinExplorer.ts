import { ApiError, apiFetch, readApiJson } from "./client";
import type { BeerCheckin, ExploreBeer, ExploreEntity } from "./explore";
import { asArray, asRecord } from "../utils/unknown";

export type CheckinBeer = Pick<
  ExploreBeer,
  "id" | "name" | "brewery" | "style" | "abv" | "photo_url"
>;
export type PopulationCheckin = BeerCheckin & { beer: CheckinBeer };
export type CheckinSummary = {
  total_checkins: number;
  distinct_beers: number;
  rated_checkins: number;
  average_rating: number | null;
};
type Page = {
  summary: CheckinSummary;
  page: number;
  page_size: number;
  total: number;
  total_pages: number;
};
export type CheckinResults = Page &
  (
    | { view: "checkins"; items: PopulationCheckin[] }
    | { view: "beers"; items: ExploreBeer[] }
  );
export type EntityDimension = "beer_id" | "brewery_id" | "style_id";
export type TextDimension =
  "serving_type" | "brewery_country" | "venue_country";
export type CheckinOption = { value: string; label: string };

export async function fetchCheckinResults(
  query: string,
  signal: AbortSignal,
): Promise<CheckinResults> {
  const response = await apiFetch(`/api/v1/explore/checkins?${query}`, {
    signal,
  });
  if (!response.ok) {
    if (response.status === 422) {
      const problem = asRecord(await response.json().catch(() => null));
      const detail = asRecord(asArray(problem?.detail)?.[0]);
      const field = asArray(detail?.loc)?.at(-1);
      const message =
        typeof detail?.msg === "string"
          ? detail.msg.replace(/^Value error, /, "")
          : "";
      throw new ApiError(
        422,
        message
          ? `${(typeof field === "string" || typeof field === "number") && field && field !== "query" ? `${String(field).replaceAll("_", " ")}. ` : ""}${message}`
          : "Check the selected filters and try again.",
      );
    }
    throw new ApiError(response.status);
  }
  return readApiJson(response);
}

export async function fetchCheckinSummary(
  query: string,
  signal: AbortSignal,
): Promise<CheckinSummary> {
  const response = await apiFetch(`/api/v1/explore/checkins/summary?${query}`, {
    signal,
  });
  if (!response.ok) throw new ApiError(response.status);
  return readApiJson(response);
}

const entityPaths = {
  beer_id: "beers",
  brewery_id: "breweries",
  style_id: "styles",
};

export async function fetchCheckinOptions(
  dimension: EntityDimension | TextDimension,
  params: URLSearchParams,
  signal: AbortSignal,
): Promise<{ items: CheckinOption[]; has_more: boolean }> {
  const path =
    dimension in entityPaths
      ? `filter-options/${entityPaths[dimension as EntityDimension]}`
      : `checkin-options/${dimension}`;
  const response = await apiFetch(`/api/v1/explore/${path}?${params}`, {
    signal,
  });
  if (!response.ok) throw new ApiError(response.status);
  const data = await readApiJson<{
    items: (string | ExploreEntity)[];
    has_more: boolean;
  }>(response);
  return {
    has_more: data.has_more,
    items: data.items.flatMap((item) =>
      typeof item === "string"
        ? [{ value: item, label: item }]
        : Number.isSafeInteger(item.id)
          ? [{ value: String(item.id), label: item.name }]
          : [],
    ),
  };
}
