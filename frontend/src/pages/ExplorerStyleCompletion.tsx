import { useEffect, useMemo, useState } from "react";
import { Link, useLocation, useSearchParams } from "react-router-dom";
import {
  type CompletionStyle,
  type CompletionView,
  type DiagnosticKind,
  fetchCompletionView,
} from "../api/styleCompletion";
import { Button, FormField } from "../components/ui";
import { checkinDate, detailLink, safeImageUrl } from "../utils/explorer";
import "./StyleCompletion.css";

const sortLabels = {
  name_asc: "Name A–Z",
  unique_beers_desc: "Most unique beers",
  checkins_desc: "Most check-ins",
  first_tried_asc: "First discovery",
  last_tried_desc: "Most recent check-in",
};
const statusLabels = { completed: "Completed", missing: "Missing" };
const diagnosticLabels: Record<DiagnosticKind, string> = {
  unmapped: "Unmapped style",
  conflict: "Conflicting style identity",
  excluded: "Excluded style",
  retired: "Retired style",
  missing_metadata: "Missing style metadata",
  unclassified: "Unverified eligibility",
};
const nameOrder = new Intl.Collator(undefined, { sensitivity: "base" });
const searchTerm = (text: string) =>
  text.normalize("NFC").trim().replace(/\s+/gu, " ").toLowerCase();

function dateOrder(a: string | null, b: string | null, descending = false) {
  if (a === null) return b === null ? 0 : 1;
  if (b === null) return -1;
  return (Date.parse(a) - Date.parse(b)) * (descending ? -1 : 1);
}

function styleOrder(a: CompletionStyle, b: CompletionStyle, sort: string) {
  switch (sort) {
    case "unique_beers_desc":
      return b.unique_beer_count - a.unique_beer_count;
    case "checkins_desc":
      return b.checkin_count - a.checkin_count;
    case "first_tried_asc":
      return dateOrder(a.first_checked_in_at, b.first_checked_in_at);
    case "last_tried_desc":
      return dateOrder(a.last_checked_in_at, b.last_checked_in_at, true);
    default:
      return 0;
  }
}

function historyCounts(beers: number, checkins: number) {
  return `${beers.toLocaleString()} ${beers === 1 ? "beer" : "beers"} · ${checkins.toLocaleString()} ${checkins === 1 ? "check-in" : "check-ins"}`;
}

function Progress({
  label,
  completed,
  eligible,
}: {
  label: string;
  completed: number;
  eligible: number;
}) {
  return (
    <progress
      className="style-completion-progress"
      aria-label={label}
      aria-valuetext={`${completed} of ${eligible} styles completed`}
      value={completed}
      max={eligible}
    />
  );
}

function StyleRow({ style }: { style: CompletionStyle }) {
  const location = useLocation();
  const ids = style.observed_style_ids;
  const beerFilters = new URLSearchParams(
    ids.map((id) => ["style_id", String(id)]),
  );
  return (
    <li className="style-completion-row">
      <div>
        {ids.length === 1 ? (
          <Link
            className="explorer-beer-link"
            {...detailLink("styles", ids[0], location)}
          >
            {style.name}
          </Link>
        ) : ids.length > 1 ? (
          <Link
            className="explorer-beer-link"
            to={`/explore/beers?${beerFilters}`}
          >
            {style.name}
          </Link>
        ) : (
          <strong>{style.name}</strong>
        )}
        <div className="style-completion-secondary">{style.category}</div>
      </div>
      <div>
        <strong>{style.completed ? "Completed" : "Missing"}</strong>
        <div className="style-completion-secondary">
          {historyCounts(style.unique_beer_count, style.checkin_count)}
          {style.first_checked_in_at && style.last_checked_in_at && (
            <div>
              First {checkinDate(style.first_checked_in_at)} · Last{" "}
              {checkinDate(style.last_checked_in_at)}
            </div>
          )}
        </div>
      </div>
    </li>
  );
}

function FilterSelect({
  name,
  label,
  value,
  options,
  onChange,
}: {
  name: string;
  label: string;
  value: string;
  options: [string, string][];
  onChange: (value: string) => void;
}) {
  return (
    <FormField id={`completion-${name}`} label={label}>
      <select value={value} onChange={(event) => onChange(event.target.value)}>
        {options.map(([key, text]) => (
          <option key={key} value={key}>
            {text}
          </option>
        ))}
      </select>
    </FormField>
  );
}

function Catalogue({
  data,
}: {
  data: Extract<CompletionView, { state: "available" }>;
}) {
  const { summary, styles, diagnostics } = data;
  const [params, setParams] = useSearchParams();
  const [expanded, setExpanded] = useState<
    Record<string, { open: boolean; context: string }>
  >({});
  const rawSearch = params.get("search") ?? "";
  const [searchDraft, setSearchDraft] = useState({
    origin: rawSearch,
    value: rawSearch,
  });
  if (searchDraft.origin !== rawSearch) {
    setSearchDraft({ origin: rawSearch, value: rawSearch });
  }
  const search = searchTerm(rawSearch);
  const family = params.get("family") ?? "";
  const category = params.get("category") ?? "";
  const rawStatus = params.get("status") ?? "";
  const status = Object.hasOwn(statusLabels, rawStatus) ? rawStatus : "";
  const rawSort = params.get("sort") ?? "";
  const sort = Object.hasOwn(sortLabels, rawSort) ? rawSort : "name_asc";
  const context = JSON.stringify([search, family]);
  const categories = useMemo(
    () => [...new Set(styles.map((style) => style.category))].sort(),
    [styles],
  );
  const visible = useMemo(() => {
    const groups = new Map<string, CompletionStyle[]>();
    for (const style of styles) {
      if (
        (status && style.completed !== (status === "completed")) ||
        (family && style.family !== family) ||
        (category && style.category !== category) ||
        (search &&
          ![style.name, ...style.aliases].some((name) =>
            searchTerm(name).includes(search),
          ))
      )
        continue;
      const group = groups.get(style.family);
      if (group) group.push(style);
      else groups.set(style.family, [style]);
    }
    for (const group of groups.values()) {
      group.sort(
        (a, b) =>
          styleOrder(a, b, sort) ||
          nameOrder.compare(a.name, b.name) ||
          a.key.localeCompare(b.key),
      );
    }
    return groups;
  }, [styles, status, family, category, search, sort]);

  function update(key: string, value: string) {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value);
    else next.delete(key);
    if (next.toString() !== params.toString()) setParams(next);
  }

  const source = safeImageUrl(summary.catalogue.source_url);
  return (
    <>
      <div className="ui-card ui-card--standard style-completion-overview">
        <p>
          <strong>
            {summary.completed.toLocaleString()} of{" "}
            {summary.eligible.toLocaleString()} styles completed
          </strong>{" "}
          · {summary.percentage.toLocaleString()}%
        </p>
        <Progress
          label="Overall style completion"
          completed={summary.completed}
          eligible={summary.eligible}
        />
        <p>{summary.missing.toLocaleString()} missing</p>
        {summary.completed === 0 && (
          <p>Your check-ins have not completed any eligible styles yet.</p>
        )}
        <p className="style-completion-secondary">
          Catalogue {summary.catalogue.version} ·{" "}
          {source ? (
            <a href={source}>{summary.catalogue.source_name}</a>
          ) : (
            summary.catalogue.source_name
          )}{" "}
          · Verified{" "}
          <time dateTime={summary.catalogue.verified_at}>
            {summary.catalogue.verified_at}
          </time>
          {summary.catalogue.source_provenance && (
            <> · {summary.catalogue.source_provenance}</>
          )}
        </p>
      </div>
      <div className="style-completion-filters">
        <form
          className="style-completion-search"
          onSubmit={(event) => {
            event.preventDefault();
            update("search", searchDraft.value.trim());
          }}
        >
          <FormField id="completion-search" label="Search styles and aliases">
            <input
              type="search"
              value={searchDraft.value}
              onChange={(event) =>
                setSearchDraft({ origin: rawSearch, value: event.target.value })
              }
            />
          </FormField>
          <Button type="submit" variant="secondary">
            Search
          </Button>
        </form>
        <FilterSelect
          name="status"
          label="Status"
          value={status}
          options={[["", "All statuses"], ...Object.entries(statusLabels)]}
          onChange={(value) => update("status", value)}
        />
        <FilterSelect
          name="family"
          label="Family"
          value={family}
          options={[
            ["", "All families"],
            ...summary.families.map(({ family }): [string, string] => [
              family,
              family,
            ]),
          ]}
          onChange={(value) => update("family", value)}
        />
        <FilterSelect
          name="category"
          label="Category"
          value={category}
          options={[
            ["", "All categories"],
            ...categories.map((category): [string, string] => [
              category,
              category,
            ]),
          ]}
          onChange={(value) => update("category", value)}
        />
        <FilterSelect
          name="sort"
          label="Sort by"
          value={sort}
          options={Object.entries(sortLabels)}
          onChange={(value) =>
            update("sort", value === "name_asc" ? "" : value)
          }
        />
      </div>
      {visible.size === 0 && (
        <p className="explorer-state" role="status">
          No styles match these filters.
        </p>
      )}
      <div className="style-completion-families">
        {summary.families.map((counts, index) => {
          const styles = visible.get(counts.family);
          if (!styles) return null;
          const automatic = Boolean(search) || family === counts.family;
          const manual = Object.hasOwn(expanded, counts.family)
            ? expanded[counts.family]
            : undefined;
          const open =
            automatic && manual?.context !== context
              ? true
              : (manual?.open ?? false);
          const id = `completion-family-${index}`;
          return (
            <div
              className="ui-card ui-card--standard style-completion-family"
              key={counts.family}
            >
              <h4>
                <button
                  type="button"
                  aria-expanded={open}
                  aria-controls={id}
                  onClick={() =>
                    setExpanded((previous) => ({
                      ...previous,
                      [counts.family]: { open: !open, context },
                    }))
                  }
                >
                  <span aria-hidden="true">{open ? "▾" : "▸"}</span>
                  <span>{counts.family}</span>
                  <span className="style-completion-secondary">
                    {counts.completed} of {counts.eligible} completed
                  </span>
                </button>
              </h4>
              <Progress
                label={`${counts.family} completion`}
                completed={counts.completed}
                eligible={counts.eligible}
              />
              <ul id={id} aria-label={`${counts.family} styles`} hidden={!open}>
                {open &&
                  styles.map((style) => (
                    <StyleRow key={style.key} style={style} />
                  ))}
              </ul>
            </div>
          );
        })}
      </div>
      <details className="ui-card ui-card--standard style-completion-diagnostics">
        <summary>Style diagnostics ({diagnostics.length})</summary>
        {diagnostics.length ? (
          <ul>
            {diagnostics.map((item) => (
              <li
                className="style-completion-row"
                key={`${item.kind}-${item.observed_style_id}`}
              >
                <div>
                  <strong>{diagnosticLabels[item.kind]}</strong>
                  {item.observed_name && <> · {item.observed_name}</>}
                  {item.kind === "conflict" && (
                    <div>Matches {item.reference_keys.join(", ")}</div>
                  )}
                </div>
                <span>
                  {historyCounts(item.unique_beer_count, item.checkin_count)}
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <p>No style discrepancies in your check-ins.</p>
        )}
      </details>
    </>
  );
}

export default function ExplorerStyleCompletion() {
  const [data, setData] = useState<CompletionView | { state: "error" } | null>(
    null,
  );
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    fetchCompletionView(controller.signal).then(
      (result) => {
        if (!controller.signal.aborted) setData(result);
      },
      () => {
        if (!controller.signal.aborted) setData({ state: "error" });
      },
    );
    return () => controller.abort();
  }, [attempt]);

  return (
    <section
      className="style-completion"
      aria-labelledby="style-completion-title"
    >
      <h3 id="style-completion-title">Style completion</h3>
      {data === null && <p role="status">Loading style completion…</p>}
      {data?.state === "unavailable" && (
        <p className="explorer-state" role="status">
          Style completion is unavailable until a verified Untappd reference
          catalogue is installed.
        </p>
      )}
      {(data?.state === "error" || data?.state === "revision_mismatch") && (
        <div className="explorer-state error-state" role="alert">
          <p>
            {data.state === "error"
              ? "Style completion could not be loaded."
              : "The reference catalogue changed while loading. Reload to see the current revision."}
          </p>
          <Button
            type="button"
            variant="secondary"
            onClick={() => {
              setData(null);
              setAttempt((previous) => previous + 1);
            }}
          >
            Try again
          </Button>
        </div>
      )}
      {data?.state === "available" && <Catalogue data={data} />}
    </section>
  );
}
