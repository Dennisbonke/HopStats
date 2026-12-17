import { useEffect, useState } from "react";
import {
  type CheckinOption,
  fetchCheckinOptions,
} from "../api/checkinExplorer";
import { Button, FormField } from "../components/ui";
import {
  type CheckinScope,
  scopeLabels,
  localHourRange,
  weekdayNames,
} from "../utils/checkinDrilldown";
import { DEFAULT_REPORTING_TIMEZONE } from "../utils/explorer";

import type { OptionDimension } from "./useCheckinEntityLabels";
type Change = <K extends keyof CheckinScope>(
  key: K,
  value: CheckinScope[K],
) => void;

function OptionPicker({
  dimension,
  value,
  selectedName,
  onName,
  select,
}: {
  dimension: OptionDimension;
  value: string;
  selectedName: string;
  onName: (dimension: OptionDimension, option: CheckinOption) => void;
  select: (option: CheckinOption | undefined) => void;
}) {
  const label = scopeLabels[dimension];
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState("");
  const [search, setSearch] = useState("");
  const [offset, setOffset] = useState(0);
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<{
    key: string;
    items: CheckinOption[];
    more: boolean;
    error?: boolean;
  }>();
  const query = new URLSearchParams({ search, offset: String(offset) });
  const key = `${query}:${attempt}`;
  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    fetchCheckinOptions(
      dimension,
      new URLSearchParams({ search, offset: String(offset) }),
      controller.signal,
    ).then(
      (data) => {
        if (!controller.signal.aborted)
          setResult({ key, items: data.items, more: data.has_more });
      },
      () => {
        if (!controller.signal.aborted)
          setResult({ key, items: [], more: false, error: true });
      },
    );
    return () => controller.abort();
  }, [open, key, dimension, search, offset]);

  const selectedOption =
    open && result?.key === key
      ? result.items.find((item) => item.value === value)
      : undefined;
  useEffect(() => {
    if (selectedOption) onName(dimension, selectedOption);
  }, [dimension, onName, selectedOption]);

  function submitSearch() {
    setSearch(draft.trim());
    setOffset(0);
  }

  return (
    <details
      className="checkin-option-picker"
      onToggle={(event) => setOpen(event.currentTarget.open)}
    >
      <summary>
        {label}
        {value && `: ${selectedName}`}
      </summary>
      {open && (
        <div className="checkin-picker-controls">
          <FormField
            id={`checkin-option-search-${dimension}`}
            label={`Find ${label.toLowerCase()}`}
          >
            <input
              maxLength={200}
              type="search"
              value={draft}
              onChange={(event) => setDraft(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  submitSearch();
                }
              }}
            />
          </FormField>
          <Button type="button" variant="secondary" onClick={submitSearch}>
            Find options
          </Button>
          {result?.key !== key ? (
            <p role="status">Loading options…</p>
          ) : result.error ? (
            <p role="alert">
              Options could not be loaded.{" "}
              <Button
                type="button"
                variant="secondary"
                onClick={() => setAttempt((previous) => previous + 1)}
              >
                Retry options
              </Button>
            </p>
          ) : (
            <>
              <FormField id={`checkin-option-${dimension}`} label={label}>
                <select
                  value={value}
                  onChange={(event) => {
                    const picked = result.items.find(
                      (item) => item.value === event.target.value,
                    );
                    select(picked);
                  }}
                >
                  <option value="">Any</option>
                  {value &&
                    !result.items.some((item) => item.value === value) && (
                      <option value={value}>{selectedName}</option>
                    )}
                  {result.items.map((item) => (
                    <option key={item.value} value={item.value}>
                      {item.value === value ? selectedName : item.label}
                    </option>
                  ))}
                </select>
              </FormField>
              {!result.items.length && <p>No matching options.</p>}
              {(offset > 0 || result.more) && (
                <div className="checkin-actions">
                  <Button
                    type="button"
                    variant="secondary"
                    disabled={offset === 0}
                    onClick={() => setOffset(offset - 25)}
                  >
                    Previous options
                  </Button>
                  <Button
                    type="button"
                    variant="secondary"
                    disabled={!result.more}
                    onClick={() => setOffset(offset + 25)}
                  >
                    More options
                  </Button>
                </div>
              )}
            </>
          )}
        </div>
      )}
    </details>
  );
}

function Range({
  prefix,
  draft,
  change,
}: {
  prefix: "rating" | "abv";
  draft: CheckinScope;
  change: Change;
}) {
  const unknown = prefix === "rating" ? "unrated" : "abv_missing";
  return (
    <fieldset className="checkin-range">
      <legend>{prefix === "rating" ? "Individual rating" : "Beer ABV"}</legend>
      <div className="ui-form-stack">
        {(["min", "max"] as const).map((suffix) => {
          const key = `${prefix}_${suffix}` as const;
          const exclusive = `${key}_exclusive` as const;
          return (
            <div key={key}>
              <FormField
                id={`checkin-${key}`}
                label={scopeLabels[key]}
                disabled={Boolean(draft[unknown])}
              >
                <input
                  type="number"
                  step="0.01"
                  min={0}
                  max={prefix === "rating" ? 5 : 999.99}
                  value={draft[key] ?? ""}
                  onChange={(event) => {
                    change(key, event.target.value || undefined);
                    if (!event.target.value) change(exclusive, undefined);
                  }}
                />
              </FormField>
              {draft[key] && (
                <label className="checkin-checkbox">
                  <input
                    type="checkbox"
                    checked={Boolean(draft[exclusive])}
                    onChange={(event) =>
                      change(
                        exclusive,
                        event.target.checked ? "true" : undefined,
                      )
                    }
                  />
                  {scopeLabels[exclusive]}
                </label>
              )}
            </div>
          );
        })}
        <label className="checkin-checkbox">
          <input
            type="checkbox"
            checked={Boolean(draft[unknown])}
            onChange={(event) => {
              change(unknown, event.target.checked ? "true" : undefined);
              if (event.target.checked) {
                change(`${prefix}_min`, undefined);
                change(`${prefix}_max`, undefined);
                change(`${prefix}_min_exclusive`, undefined);
                change(`${prefix}_max_exclusive`, undefined);
              }
            }}
          />
          {scopeLabels[unknown]}
        </label>
      </div>
    </fieldset>
  );
}

const dimensions = [
  ["beer_id", undefined],
  ["brewery_id", "brewery_missing"],
  ["style_id", "style_missing"],
  ["serving_type", "serving_missing"],
  ["brewery_country", "brewery_country_missing"],
  ["venue_country", undefined],
] as const;

export default function CheckinExplorerFilters({
  scope,
  apply,
  optionName,
  onName,
}: {
  scope: CheckinScope;
  apply: (scope: CheckinScope) => void;
  optionName: (dimension: OptionDimension, value: string) => string;
  onName: (dimension: OptionDimension, option: CheckinOption) => void;
}) {
  const [draft, setDraft] = useState(scope);
  const [advanced, setAdvanced] = useState(false);
  const usesTimestamps = Boolean(draft.start_at || draft.end_before);
  function change<K extends keyof CheckinScope>(
    key: K,
    value: CheckinScope[K],
  ) {
    setDraft((current) => ({ ...current, [key]: value }));
  }
  return (
    <form
      className="checkin-filter-form"
      onSubmit={(event) => {
        event.preventDefault();
        apply({ ...draft, search: draft.search?.trim() || undefined });
      }}
    >
      <div className="checkin-controls">
        <FormField id="checkin-search" label="Search beer and brewery names">
          <input
            type="search"
            maxLength={200}
            value={draft.search ?? ""}
            onChange={(event) => change("search", event.target.value)}
          />
        </FormField>
        <FormField id="checkin-activity" label="Activity">
          <select
            value={draft.activity ?? "all"}
            onChange={(event) => {
              const value = event.target.value;
              change(
                "activity",
                value === "discoveries" || value === "repeats"
                  ? value
                  : undefined,
              );
            }}
          >
            <option value="all">All check-ins</option>
            <option value="discoveries">Discoveries</option>
            <option value="repeats">Repeats</option>
          </select>
        </FormField>
        {(["start", "end"] as const).map((key) => (
          <FormField
            key={key}
            id={`checkin-${key}`}
            label={scopeLabels[key]}
            disabled={usesTimestamps}
          >
            <input
              type="date"
              min="0002-01-01"
              max="9998-12-31"
              value={draft[key] ?? ""}
              onChange={(event) => change(key, event.target.value || undefined)}
            />
          </FormField>
        ))}
      </div>
      <p className="checkin-secondary">
        Reporting timezone · {scope.timezone ?? DEFAULT_REPORTING_TIMEZONE}.
        Timestamps, calendar dates, weekdays, and hours use this timezone.
      </p>
      <details
        className="checkin-more-filters"
        onToggle={(event) => setAdvanced(event.currentTarget.open)}
      >
        <summary>More check-in filters</summary>
        {advanced && (
          <>
            <div className="checkin-controls">
              {(["weekday", "hour"] as const).map((key) => (
                <FormField
                  key={key}
                  id={`checkin-${key}`}
                  label={scopeLabels[key]}
                >
                  <select
                    value={draft[key] ?? ""}
                    onChange={(event) => {
                      const value = event.target.value;
                      change(key, value === "" ? undefined : Number(value));
                    }}
                  >
                    <option value="">Any</option>
                    {(key === "weekday"
                      ? weekdayNames
                      : Array.from({ length: 24 }, (_, hour) =>
                          localHourRange(hour),
                        )
                    ).map((label, value) => (
                      <option key={value} value={value}>
                        {label}
                      </option>
                    ))}
                  </select>
                </FormField>
              ))}
              <Range prefix="rating" draft={draft} change={change} />
              <Range prefix="abv" draft={draft} change={change} />
            </div>
            <div className="checkin-controls">
              {dimensions.map(([dimension, missing]) => (
                <div key={dimension}>
                  <OptionPicker
                    dimension={dimension}
                    value={draft[dimension] ?? ""}
                    selectedName={optionName(dimension, draft[dimension] ?? "")}
                    onName={onName}
                    select={(option) => {
                      change(dimension, option?.value);
                      if (option) {
                        onName(dimension, option);
                        if (missing) change(missing, undefined);
                        if (dimension === "venue_country")
                          change("venue_country_state", undefined);
                        if (dimension === "brewery_country")
                          change("brewery_missing", undefined);
                      }
                    }}
                  />
                  {missing && (
                    <label className="checkin-checkbox">
                      <input
                        type="checkbox"
                        checked={Boolean(draft[missing])}
                        onChange={(event) => {
                          change(
                            missing,
                            event.target.checked ? "true" : undefined,
                          );
                          if (event.target.checked) {
                            change(dimension, undefined);
                            if (dimension === "brewery_id")
                              change("brewery_country", undefined);
                          }
                        }}
                      />
                      {scopeLabels[missing]}
                    </label>
                  )}
                </div>
              ))}
              <FormField
                id="checkin-venue-state"
                label="Venue country availability"
              >
                <select
                  value={draft.venue_country_state ?? ""}
                  onChange={(event) => {
                    const value = event.target.value;
                    change(
                      "venue_country_state",
                      value === "unknown" || value === "no_venue"
                        ? value
                        : undefined,
                    );
                    if (value) change("venue_country", undefined);
                  }}
                >
                  <option value="">Any</option>
                  <option value="unknown">Venue with unknown country</option>
                  <option value="no_venue">No imported venue</option>
                </select>
              </FormField>
            </div>
          </>
        )}
      </details>
      <Button type="submit" variant="secondary">
        Apply filters
      </Button>
    </form>
  );
}
