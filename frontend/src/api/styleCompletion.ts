import { ApiError, apiFetch, readApiJson } from "./client";

type Catalogue = {
  version: string;
  checksum: string;
  source_name: string;
  source_url: string | null;
  source_provenance: string | null;
  verified_at: string;
};

type Counts = { eligible: number; completed: number; missing: number };
type ObservationCounts = { unique_beer_count: number; checkin_count: number };
export type DiagnosticKind =
  | "unmapped"
  | "conflict"
  | "excluded"
  | "retired"
  | "missing_metadata"
  | "unclassified";

export type CompletionStyle = ObservationCounts & {
  key: string;
  name: string;
  family: string;
  category: string;
  aliases: string[];
  completed: boolean;
  first_checked_in_at: string | null;
  last_checked_in_at: string | null;
  observed_style_ids: number[];
};

export type StyleDiagnostic = ObservationCounts & {
  diagnostic_id?: string;
  kind: DiagnosticKind;
  observed_style_id: number | null;
  observed_name: string | null;
  reference_keys: string[];
};

export type CompletionResponse =
  | {
      available: true;
      catalogue: Catalogue;
      summary: Counts & {
        percentage: number;
        families: (Counts & { family: string })[];
        diagnostics: Partial<Record<DiagnosticKind, ObservationCounts>>;
      };
      styles: CompletionStyle[];
      diagnostics: StyleDiagnostic[];
      inventory?: InventoryCoverage;
    }
  | { available: false; reason: "catalogue_unavailable" };

export async function fetchCompletionView(signal: AbortSignal) {
  const response = await apiFetch("/api/v1/explore/style-completion", {
    signal,
  });
  if (!response.ok) throw new Error("Unable to load style completion");
  const result = await readApiJson<CompletionResponse>(response);
  return result.available
    ? { ...result, state: "available" as const }
    : { state: "unavailable" as const };
}

export type CompletionView = Awaited<ReturnType<typeof fetchCompletionView>>;

export type InventoryCounts = { unique_beer_count: number; unit_count: number };
export type InventoryCoverage = InventoryCounts & {
  status: "known" | "no_authoritative_source";
  source_id: number | null;
  represented_styles: number;
  styles: Record<string, InventoryCounts>;
};

export function inventoryCountsFor(
  inventory: InventoryCoverage | undefined,
  key: string,
) {
  return inventory?.status === "known" && Object.hasOwn(inventory.styles, key)
    ? inventory.styles[key]
    : undefined;
}

export type AvailableCompletion = Extract<
  CompletionView,
  { state: "available" }
>;

export type CompletionBeer = {
  id: number;
  name: string;
  brewery: string | null;
};
export type DiagnosticBeer = CompletionBeer & {
  observed_name: string | null;
  checkin_count: number;
  first_checked_in_at: string;
  last_checked_in_at: string;
};
export type InventoryBeer = CompletionBeer & {
  unit_count: number;
  allocations: { location: { id: number; path: string }; quantity: number }[];
  unallocated_units: number;
};

type DetailPage = {
  page: number;
  page_size: number;
  total: number;
  catalogue_checksum: string;
};
export type DiagnosticBeerPage = DetailPage & {
  observed_name: string | null;
  checkin_count: number;
  items: DiagnosticBeer[];
};
export type InventoryBeerPage = DetailPage & {
  source_id: number;
  unit_count: number;
  items: InventoryBeer[];
};

export async function fetchCompletionBeers(
  kind: "diagnostics" | "inventory",
  query: string,
  signal: AbortSignal,
): Promise<DiagnosticBeerPage | InventoryBeerPage> {
  const response = await apiFetch(
    `/api/v1/explore/style-completion/${kind}/beers?${query}`,
    { signal },
  );
  if (!response.ok) throw new ApiError(response.status);
  return readApiJson(response);
}
