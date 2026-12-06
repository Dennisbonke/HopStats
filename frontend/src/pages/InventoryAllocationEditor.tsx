import { FormEvent, useState } from "react";
import {
  AllocationInput,
  fetchInventoryItem,
  InventoryItem,
  updateInventoryAllocations,
} from "../api/inventory";
import { ApiError } from "../api/client";
import { LocationNode } from "../api/locations";
import { Button, FormField } from "../components/ui";

export type LocationOptionsStatus = "loading" | "ready" | "error";

function draftOf(item: InventoryItem) {
  return item.allocations.map(({ location, quantity }) => ({
    location,
    quantity: String(quantity),
  }));
}

const statusLabel: Record<string, string> = {
  resolved: "Matched",
  partial: "Partial",
  ambiguous: "Ambiguous",
  unresolved: "Unmatched",
};

export default function InventoryAllocationEditor({
  item,
  locations,
  locationStatus,
  refreshLocations,
  onChange,
}: {
  item: InventoryItem;
  locations: LocationNode[];
  locationStatus: LocationOptionsStatus;
  refreshLocations: () => Promise<void>;
  onChange: (item: InventoryItem) => void;
}) {
  const [draft, setDraft] = useState(() => draftOf(item));
  const [search, setSearch] = useState("");
  const [selected, setSelected] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState("");
  const [stale, setStale] = useState(false);
  const quantities = draft.map((row) => Number(row.quantity));
  const valid = quantities.every(
    (quantity) => Number.isSafeInteger(quantity) && quantity > 0,
  );
  const total = quantities.reduce((sum, quantity) => sum + quantity, 0);
  const validation = !valid
    ? "Enter a positive whole number for each location."
    : total > item.quantity
      ? "Allocated quantity exceeds the imported quantity."
      : null;
  const candidates = (locationStatus === "ready" ? locations : []).filter(
    (location) =>
      !draft.some((row) => row.location.id === location.id) &&
      location.path.toLowerCase().includes(search.trim().toLowerCase()),
  );
  const candidate = candidates.find(
    (location) => String(location.id) === selected,
  );

  async function run(operation: () => Promise<InventoryItem>, message: string) {
    setPending(true);
    setError(null);
    setFeedback("");
    try {
      const updated = await operation();
      onChange(updated);
      setDraft(draftOf(updated));
      setSelected("");
      setSearch("");
      setStale(false);
      setFeedback(message);
    } catch (reason) {
      if (reason instanceof ApiError && reason.status === 409) setStale(true);
      setError(
        reason instanceof Error
          ? reason.message
          : "Unable to update allocations.",
      );
    } finally {
      setPending(false);
    }
  }

  async function reloadAllocations() {
    const [updated] = await Promise.all([
      fetchInventoryItem(item.id),
      refreshLocations(),
    ]);
    return updated;
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    if (pending || stale || validation) return;
    const allocations: AllocationInput[] = draft.map((row, index) => ({
      location_id: row.location.id,
      quantity: quantities[index],
    }));
    void run(
      () => updateInventoryAllocations(item, allocations),
      "Allocations saved.",
    );
  }

  return (
    <form className="inventory-allocation-editor" onSubmit={submit} noValidate>
      <h3>Storage allocations</h3>
      <p>
        {statusLabel[item.location_resolution_status]} ·{" "}
        {item.allocation_method === "manual" ? "Manual" : "Automatic"}
      </p>
      {item.location_resolution_detail && (
        <p>{item.location_resolution_detail}</p>
      )}
      <p aria-live="polite">
        {item.quantity} imported · {valid ? total : "—"} allocated ·{" "}
        {validation ? "—" : item.quantity - total} unallocated
      </p>
      <fieldset disabled={pending || stale} aria-label="Location quantities">
        {draft.map(({ location, quantity }) => {
          const path =
            locations.find(({ id }) => id === location.id)?.path ??
            location.path;
          return (
            <div className="inventory-allocation-row" key={location.id}>
              <FormField id={`allocation-${location.id}`} label={path}>
                <input
                  type="number"
                  aria-label={`Quantity at ${path}`}
                  inputMode="numeric"
                  min={1}
                  step={1}
                  value={quantity}
                  onChange={(event) => {
                    const value = event.target.value;
                    setDraft((rows) =>
                      rows.map((row) =>
                        row.location.id === location.id
                          ? { ...row, quantity: value }
                          : row,
                      ),
                    );
                    setFeedback("");
                  }}
                />
              </FormField>
              <Button
                type="button"
                variant="secondary"
                aria-label={`Remove ${path}`}
                onClick={() => {
                  setDraft((rows) =>
                    rows.filter((row) => row.location.id !== location.id),
                  );
                  setFeedback("");
                }}
              >
                Remove
              </Button>
            </div>
          );
        })}
        {locationStatus === "ready" && locations.length > 0 && (
          <div className="inventory-allocation-picker">
            <FormField id="allocation-search" label="Find storage location">
              <input
                type="search"
                value={search}
                onChange={(event) => {
                  setSearch(event.target.value);
                  setSelected("");
                }}
              />
            </FormField>
            <FormField id="allocation-location" label="Location to add">
              <select
                value={candidate ? selected : ""}
                onChange={(event) => setSelected(event.target.value)}
              >
                <option value="">
                  {candidates.length
                    ? "Choose a location"
                    : "No available locations"}
                </option>
                {candidates.map((location) => (
                  <option value={location.id} key={location.id}>
                    {location.path}
                  </option>
                ))}
              </select>
            </FormField>
            <Button
              type="button"
              variant="secondary"
              disabled={!candidate || !valid || total >= item.quantity}
              onClick={() => {
                if (!candidate) return;
                setDraft((rows) => [
                  ...rows,
                  { location: candidate, quantity: "1" },
                ]);
                setSelected("");
                setSearch("");
                setFeedback("");
              }}
            >
              Add location
            </Button>
          </div>
        )}
      </fieldset>
      {locationStatus === "loading" && (
        <p role="status">Loading storage locations…</p>
      )}
      {locationStatus === "error" && !stale && (
        <div>
          <p role="alert">Storage locations are temporarily unavailable.</p>
          <Button
            type="button"
            variant="secondary"
            onClick={() => {
              setSelected("");
              void refreshLocations().catch(() => undefined);
            }}
          >
            Retry locations
          </Button>
        </div>
      )}
      {validation && <p role="alert">{validation}</p>}
      {error && <p role="alert">{error}</p>}
      {feedback && <p role="status">{feedback}</p>}
      <div className="inventory-allocation-actions">
        <Button
          type="submit"
          disabled={pending || stale || Boolean(validation)}
        >
          Save allocations
        </Button>
        <Button
          type="button"
          variant="secondary"
          disabled={pending || stale}
          onClick={() =>
            void run(
              () => updateInventoryAllocations(item),
              "Automatic matching restored.",
            )
          }
        >
          Reset to automatic
        </Button>
        {stale && (
          <Button
            type="button"
            variant="secondary"
            disabled={pending}
            onClick={() => void run(reloadAllocations, "Allocations reloaded.")}
          >
            Reload allocations
          </Button>
        )}
      </div>
    </form>
  );
}
