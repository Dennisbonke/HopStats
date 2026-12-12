import {
  type CompletionStyle,
  type InventoryCoverage,
  inventoryCountsFor,
} from "../api/styleCompletion";

export function inventoryCountLabel(counts: {
  unique_beer_count: number;
  unit_count: number;
}) {
  const { unique_beer_count: beers, unit_count: units } = counts;
  return `${beers.toLocaleString()} confirmed ${beers === 1 ? "beer" : "beers"} · ${units.toLocaleString()} ${units === 1 ? "unit" : "units"}`;
}

export function inventoryLabel(key: string, inventory?: InventoryCoverage) {
  if (inventory?.status !== "known") return "Inventory availability unknown";
  return `${inventoryCountLabel(inventoryCountsFor(inventory, key) ?? { unique_beer_count: 0, unit_count: 0 })} in inventory`;
}

function csvCell(value: string | number) {
  if (typeof value === "number") return String(value);
  // Whitespace or control characters can hide a formula marker from cursory inspection.
  const text = /^[\t\r\n]|^\s*[=+\-@＝＋－＠]/u.test(value)
    ? `'${value}`
    : value;
  return `"${text.replaceAll('"', '""')}"`;
}

export function missingStyleExport(
  styles: CompletionStyle[],
  version: string,
  scope: "all" | "filtered",
  format: "csv" | "txt",
  includeInventory: boolean,
  inventory?: InventoryCoverage,
): string | null {
  const missing = styles.filter((style) => !style.completed);
  if (!missing.length) return null;
  if (format === "csv") {
    const headers = [
      "canonical_style_key",
      "canonical_style_name",
      "family",
      "category",
      "catalogue_version",
    ];
    if (includeInventory)
      headers.push(
        "confirmed_unique_beers",
        "confirmed_units",
        "inventory_availability",
      );
    const rows = missing.map((style) => {
      const row: (number | string)[] = [
        style.key,
        style.name,
        style.family,
        style.category,
        version,
      ];
      if (includeInventory) {
        const counts = inventoryCountsFor(inventory, style.key);
        if (inventory?.status !== "known") row.push("", "", "unknown");
        else
          row.push(
            counts?.unique_beer_count ?? 0,
            counts?.unit_count ?? 0,
            counts ? "available" : "unavailable",
          );
      }
      return row;
    });
    return `\uFEFF${[headers, ...rows].map((row) => row.map(csvCell).join(",")).join("\r\n")}\r\n`;
  }

  const families = new Map<string, string[]>();
  for (const style of missing) {
    const names = families.get(style.family) ?? [];
    names.push(
      `- ${style.name}${includeInventory ? ` (${inventoryLabel(style.key, inventory)})` : ""}`,
    );
    families.set(style.family, names);
  }
  return [
    "HopStats missing-style export",
    `Catalogue version: ${version}`,
    `Export scope: ${scope === "all" ? "All missing styles" : "Current Progress filters"}`,
    ...Array.from(families, ([family, names]) =>
      ["", family, ...names].join("\n"),
    ),
    "",
  ].join("\n");
}
