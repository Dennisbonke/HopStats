import { useState } from "react";
import type {
  CompletionStyle,
  InventoryCoverage,
} from "../api/styleCompletion";
import { Button } from "../components/ui";
import { amsterdamDay } from "./explorerState";
import { FilterSelect } from "./StyleCompletionControls";
import { missingStyleExport } from "./styleCompletionExport";

export default function StyleCompletionExport({
  all,
  filtered,
  version,
  inventory,
}: {
  all: CompletionStyle[];
  filtered: CompletionStyle[];
  version: string;
  inventory?: InventoryCoverage;
}) {
  const [scope, setScope] = useState<"all" | "filtered">("all");
  const [format, setFormat] = useState<"csv" | "txt">("csv");
  const [includeInventory, setIncludeInventory] = useState(true);
  const styles = scope === "all" ? all : filtered;
  const hasMissing = styles.some((style) => !style.completed);

  function download() {
    const content = missingStyleExport(
      styles,
      version,
      scope,
      format,
      includeInventory,
      inventory,
    );
    if (content === null) return;
    const url = URL.createObjectURL(
      new Blob([content], {
        type:
          format === "csv"
            ? "text/csv;charset=utf-8"
            : "text/plain;charset=utf-8",
      }),
    );
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `hopstats-missing-styles-${version}-${amsterdamDay()}.${format}`;
    document.body.append(anchor);
    anchor.click();
    anchor.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  return (
    <details className="ui-card ui-card--standard style-completion-diagnostics">
      <summary>Export missing styles</summary>
      <div className="style-completion-filters">
        <FilterSelect
          name="export-scope"
          label="Export scope"
          value={scope}
          options={[
            ["all", "All missing styles"],
            ["filtered", "Current Progress filters"],
          ]}
          onChange={(value) =>
            setScope(value === "filtered" ? "filtered" : "all")
          }
        />
        <FilterSelect
          name="export-format"
          label="Export format"
          value={format}
          options={[
            ["csv", "CSV"],
            ["txt", "Plain text"],
          ]}
          onChange={(value) => setFormat(value === "txt" ? "txt" : "csv")}
        />
        <label className="style-completion-checkbox">
          <input
            type="checkbox"
            checked={includeInventory}
            onChange={(event) => setIncludeInventory(event.target.checked)}
          />
          Include inventory availability
        </label>
      </div>
      {!hasMissing && (
        <p role="status">No missing styles in this export scope.</p>
      )}
      <Button
        type="button"
        variant="secondary"
        disabled={!hasMissing}
        onClick={download}
      >
        Download
      </Button>
    </details>
  );
}
