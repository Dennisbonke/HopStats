export type MatchCoverage = {
  external_id: number;
  exact: number;
  ambiguous: number;
  unmatched: number;
};

export type DashboardFreshness = {
  checkins_last_imported_at: string | null;
  inventory_last_imported_at: string | null;
  checkins_source_exported_at: string | null;
  inventory_source_exported_at: string | null;
};

export type ImportDeltas = {
  total_checkins: number | null;
  unique_beers: number | null;
  unique_breweries: number | null;
  unique_styles: number | null;
};

export type DashboardData = {
  style_completion?: {
    eligible: number;
    completed: number;
    missing: number;
    percentage: number;
    discovered_this_year: number;
    inventory_missing_styles: number | null;
  } | null;
  total_checkins: number;
  unique_beers: number;
  unique_breweries: number;
  unique_styles: number;
  average_personal_rating: number | null;
  rated_checkins: number;
  inventory_units: number;
  unique_inventory_beers: number;
  not_confirmed_checked_in: number;
  match_coverage: MatchCoverage;
  freshness: DashboardFreshness;
  import_deltas?: ImportDeltas;
};

export async function fetchDashboard(): Promise<DashboardData> {
  const response = await apiFetch("/api/v1/dashboard");
  if (!response.ok) {
    throw new Error(`Unable to load dashboard (${response.status})`);
  }
  return (await response.json()) as DashboardData;
}
import { apiFetch } from "./client";
