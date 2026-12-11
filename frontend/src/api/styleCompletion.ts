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

export type CompletionPayloads = {
  summary: Counts & {
    percentage: number;
    families: (Counts & { family: string })[];
    diagnostics: Partial<Record<DiagnosticKind, ObservationCounts>>;
  };
  styles: { styles: CompletionStyle[] };
  diagnostics: { observations: StyleDiagnostic[] };
};

type Available<T> = T & { available: true; catalogue: Catalogue };
export type CompletionResponse<T> =
  Available<T> | { available: false; reason: "catalogue_unavailable" };

async function fetchCompletion<K extends keyof CompletionPayloads>(
  endpoint: K,
  signal: AbortSignal,
): Promise<CompletionResponse<CompletionPayloads[K]>> {
  const response = await apiFetch(
    `/api/v1/explore/style-completion/${endpoint}`,
    { signal },
  );
  if (!response.ok)
    throw new Error(`Unable to load style completion ${endpoint}`);
  return response.json();
}

export async function fetchCompletionView(signal: AbortSignal) {
  const [summary, listing, diagnostics] = await Promise.all([
    fetchCompletion("summary", signal),
    fetchCompletion("styles", signal),
    fetchCompletion("diagnostics", signal),
  ]);
  if (summary.available && listing.available && diagnostics.available) {
    const { checksum, version } = summary.catalogue;
    if (
      [listing, diagnostics].every(
        ({ catalogue }) =>
          catalogue.checksum === checksum && catalogue.version === version,
      )
    ) {
      return {
        state: "available" as const,
        summary,
        styles: listing.styles,
        diagnostics: diagnostics.observations,
      };
    }
  } else if (
    !summary.available &&
    !listing.available &&
    !diagnostics.available
  ) {
    return { state: "unavailable" as const };
  }
  return { state: "revision_mismatch" as const };
}

export type CompletionView = Awaited<ReturnType<typeof fetchCompletionView>>;
