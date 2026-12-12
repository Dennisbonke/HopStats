import type {
  CheckinResults,
  PopulationCheckin,
} from "../src/api/checkinExplorer";
import type { ExploreBeer } from "../src/api/explore";

export const checkinBeer = {
  id: 1,
  name: "Midnight Stout with an Exceptionally Long Imported Beer Name",
  brewery: {
    id: 3,
    name: "A Very Long Brewery Name From The Other Side Of Town",
  },
  style: { id: 7, name: "Imperial Stout With A Long Imported Style Label" },
  abv: 0,
  photo_url: null,
};
const otherBeer = {
  id: 2,
  name: "Apricot Saison",
  brewery: null,
  style: null,
  abv: null,
  photo_url: null,
};
export const longComment =
  "This is an imported personal comment. " + "LongUnbrokenWord".repeat(12);

export const checkinRecords: PopulationCheckin[] = Array.from(
  { length: 28 },
  (_, index) => {
    const featured = index % 2 === 0;
    const day = String(28 - index).padStart(2, "0");
    return {
      id: 120 - index,
      beer: featured ? checkinBeer : otherBeer,
      occurred_at_utc: `2025-12-${day}T13:00:00Z`,
      rating: featured ? 0 : null,
      comment: featured ? longComment : null,
      photo_url: null,
      serving_type: featured ? "Draft" : null,
      purchase_venue: featured ? "Local bottle shop" : null,
      venue: featured
        ? {
            id: 11,
            name: "A Taproom With A Particularly Long Imported Venue Name",
            country: "Netherlands",
            city: "Amsterdam",
            state: null,
          }
        : null,
      untappd_url: featured ? `https://untappd.com/c/${120 - index}` : null,
    };
  },
);

export function checkinResults(params = new URLSearchParams()): CheckinResults {
  const filtered = checkinRecords.filter(
    (row) =>
      (!params.has("beer_id") ||
        String(row.beer.id) === params.get("beer_id")) &&
      (!params.has("style_id") ||
        String(row.beer.style?.id) === params.get("style_id")) &&
      [row.beer.name, row.beer.brewery?.name ?? ""].some((text) =>
        text.toLowerCase().includes((params.get("search") ?? "").toLowerCase()),
      ),
  );
  const summary = {
    total_checkins: filtered.length,
    distinct_beers: new Set(filtered.map((row) => row.beer.id)).size,
    rated_checkins: filtered.filter((row) => row.rating !== null).length,
    average_rating: filtered.some((row) => row.rating !== null) ? 0 : null,
  };
  const pageSize = Number(params.get("page_size") ?? 25);
  const requested = Number(params.get("page") ?? 1);
  if (params.get("view") === "beers") {
    const beers: ExploreBeer[] = [];
    for (const beer of [checkinBeer, otherBeer]) {
      const rows = filtered.filter((row) => row.beer.id === beer.id);
      if (!rows.length) continue;
      const rated = rows.filter((row) => row.rating !== null).length;
      beers.push({
        ...beer,
        ibu: null,
        checkin_count: rows.length,
        rated_checkin_count: rated,
        personal_average_rating: rated ? 0 : null,
        first_checked_in_at: rows.at(-1)!.occurred_at_utc,
        last_checked_in_at: rows[0].occurred_at_utc,
      });
    }
    const totalPages = Math.ceil(beers.length / pageSize);
    const page = Math.min(requested, totalPages || 1);
    return {
      view: "beers",
      summary,
      page,
      page_size: pageSize,
      total: beers.length,
      total_pages: totalPages,
      items: beers.slice((page - 1) * pageSize, page * pageSize),
    };
  }
  const totalPages = Math.ceil(filtered.length / pageSize);
  const page = Math.min(requested, totalPages || 1);
  const sorted =
    params.get("sort") === "oldest" ? [...filtered].reverse() : filtered;
  return {
    view: "checkins",
    summary,
    page,
    page_size: pageSize,
    total: filtered.length,
    total_pages: totalPages,
    items: sorted.slice((page - 1) * pageSize, page * pageSize),
  };
}
