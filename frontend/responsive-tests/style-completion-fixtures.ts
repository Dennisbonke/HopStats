import type {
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

export const redditStyleSource =
  "https://www.reddit.com/r/Untappd/comments/1qeo9zj/the_new_legacy_styles_just_went_live/";
export const sourceChecksum =
  "70a7e413ba573854f9e548649c367408096a2fba31181223f2a9469e8b4e3f8f";

const catalogue = {
  version: "2026-01-15.1",
  checksum: "a".repeat(64),
  source_name: "Untappd",
  source_url: "https://example.test/fixture-style-catalogue",
  source_provenance: `Untappd Top Rated snapshot retrieved 2026-01-14, source SHA-256 ${sourceChecksum}. Eligibility follows the approved HopStats baseline reconstructed from ${redditStyleSource} and subsequent changes.`,
  verified_at: "2026-01-14",
};

export const completionFixture = {
  available: true,
  catalogue,
  summary: {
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
  inventory: {
    status: "known",
    source_id: 8,
    represented_styles: 1,
    unique_beer_count: 1,
    unit_count: 4,
    styles: { dry: { unique_beer_count: 1, unit_count: 4 } },
  },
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
  diagnostics: [
    {
      kind: "unmapped",
      diagnostic_id: "unmapped:7",
      observed_style_id: 7,
      observed_name: "Imported Unknown",
      reference_keys: [],
      unique_beer_count: 1,
      checkin_count: 2,
    },
  ],
} satisfies CompletionResponse;

export const inventoryBeerFixture = {
  catalogue_checksum: catalogue.checksum,
  page: 1,
  page_size: 25,
  source_id: 8,
  total: 1,
  unit_count: 4,
  items: [
    {
      id: 41,
      name: "Orchard reserve",
      brewery: "Orchard House",
      unit_count: 4,
      allocations: [
        { location: { id: 1, path: "Cellar → Shelf A" }, quantity: 3 },
      ],
      unallocated_units: 1,
    },
  ],
};

export const diagnosticBeerFixture = {
  catalogue_checksum: catalogue.checksum,
  page: 1,
  page_size: 25,
  total: 1,
  checkin_count: 2,
  observed_name: "Imported Unknown",
  items: [
    {
      id: 42,
      name: "Mystery beer",
      brewery: "Orchard House",
      observed_name: "Imported Unknown",
      checkin_count: 2,
      first_checked_in_at: "2026-10-25T00:30:00Z",
      last_checked_in_at: "2026-11-06T10:00:00Z",
    },
  ],
};
