import { apiFetch } from "./client";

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
    }
  | { available: false; reason: "catalogue_unavailable" };

export async function fetchCompletionView(signal: AbortSignal) {
  const response = await apiFetch("/api/v1/explore/style-completion", {
    signal,
  });
  if (!response.ok) throw new Error("Unable to load style completion");
  const result: CompletionResponse = await response.json();
  return result.available
    ? { ...result, state: "available" as const }
    : { state: "unavailable" as const };
}

export type CompletionView = Awaited<ReturnType<typeof fetchCompletionView>>;
