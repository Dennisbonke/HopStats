import type {
  CompletionPayloads,
  CompletionResponse,
  CompletionStyle,
} from "../src/api/styleCompletion";

export const longStyleName = "Long " + "UnbrokenStyleName".repeat(7);

const missing = {
  completed: false,
  unique_beer_count: 0,
  checkin_count: 0,
  first_checked_in_at: null,
  last_checked_in_at: null,
  observed_style_ids: [],
  aliases: [],
} satisfies Partial<CompletionStyle>;

const catalogue = {
  version: "2026-01-15.1",
  checksum: "fixture-checksum",
  source_name: "Untappd",
  source_url: "https://example.test/fixture-style-catalogue",
  source_provenance: null,
  verified_at: "2026-01-14",
};

export const completionFixtures = {
  summary: {
    available: true,
    catalogue,
    eligible: 4,
    completed: 2,
    missing: 2,
    percentage: 50,
    families: [
      { family: "Ales", eligible: 3, completed: 2, missing: 1 },
      { family: "Cider", eligible: 1, completed: 0, missing: 1 },
    ],
    diagnostics: { unmapped: { unique_beer_count: 1, checkin_count: 2 } },
  },
  styles: {
    available: true,
    catalogue,
    styles: [
      {
        ...missing,
        key: "amber",
        name: "Amber Ale",
        family: "Ales",
        category: "beer",
        completed: true,
        aliases: ["Old Amber"],
        observed_style_ids: [1, 2],
        unique_beer_count: 2,
        checkin_count: 2,
        first_checked_in_at: "2026-11-01T10:00:00Z",
        last_checked_in_at: "2026-11-05T10:00:00Z",
      },
      {
        ...missing,
        key: "black",
        name: "Black Ale",
        family: "Ales",
        category: "beer",
        completed: true,
        observed_style_ids: [3],
        unique_beer_count: 2,
        checkin_count: 4,
        first_checked_in_at: "2026-11-02T10:00:00Z",
        last_checked_in_at: "2026-11-06T10:00:00Z",
      },
      {
        ...missing,
        key: "long",
        name: longStyleName,
        family: "Ales",
        category: "beer",
      },
      {
        ...missing,
        key: "dry",
        name: "Dry Cider",
        family: "Cider",
        category: "cider",
      },
    ],
  },
  diagnostics: {
    available: true,
    catalogue,
    observations: [
      {
        kind: "unmapped",
        observed_style_id: 7,
        observed_name: "Imported Unknown",
        reference_keys: [],
        unique_beer_count: 1,
        checkin_count: 2,
      },
    ],
  },
} satisfies {
  [K in keyof CompletionPayloads]: CompletionResponse<CompletionPayloads[K]>;
};
