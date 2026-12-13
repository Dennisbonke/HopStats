import { lazy, Suspense, useEffect, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import {
  type CompletionStyle,
  type CompletionView,
  type AvailableCompletion,
  type InventoryCoverage,
  fetchCompletionView,
  inventoryCountsFor,
} from "../api/styleCompletion";
import { Button, FormField } from "../components/ui";
import { checkinDate, safeImageUrl } from "../utils/explorer";
import {
  CompletionStyleLink,
  FilterSelect,
  Progress,
} from "./StyleCompletionControls";
import {
  CompletionDiagnostics,
  CompletionInventoryView,
} from "./StyleCompletionBeerDetails";
import StyleCompletionExport from "./StyleCompletionExport";
import { inventoryLabel } from "./styleCompletionExport";

import "./StyleCompletion.css";

const StyleCompletionHistory = lazy(() => import("./StyleCompletionHistory"));

const redditLegacyReference =
  /https:\/\/www\.reddit\.com\/r\/Untappd\/comments\/[a-z0-9]+\/[a-z0-9_]+\/(?=\s|$|[.,;)])/;

function CatalogueProvenance({
  catalogue,
}: {
  catalogue: AvailableCompletion["catalogue"];
}) {
  const source = safeImageUrl(catalogue.source_url);
  const provenance = catalogue.source_provenance;
  const reference = provenance?.match(redditLegacyReference);
  return (
    <details className="style-completion-provenance">
      <summary>Catalogue provenance</summary>
      <div className="style-completion-provenance-content">
        <p>
          Source ·{" "}
          {source ? (
            <a
              className="content-link"
              href={source}
              target="_blank"
              rel="noopener noreferrer"
            >
              {catalogue.source_name}
            </a>
          ) : (
            catalogue.source_name
          )}
        </p>
        <p>
          Verified{" "}
          <time dateTime={catalogue.verified_at}>{catalogue.verified_at}</time>
        </p>
        {provenance && (
          <p>
            {reference?.index !== undefined ? (
              <>
                {provenance.slice(0, reference.index)}
                <a
                  className="content-link"
                  href={reference[0]}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  Reddit legacy styles announcement
                </a>
                {provenance.slice(reference.index + reference[0].length)}
              </>
            ) : (
              provenance
            )}
          </p>
        )}
        <p>
          Catalogue SHA-256 <code>{catalogue.checksum}</code>
        </p>
        <p>
          HopStats reconstructed the eligibility baseline from the available
          sources. Untappd has not certified this classification.
        </p>
      </div>
    </details>
  );
}

const sortLabels = {
  name_asc: "Name A–Z",
  unique_beers_desc: "Most unique beers",
  checkins_desc: "Most check-ins",
  first_tried_asc: "First discovery",
  last_tried_desc: "Most recent check-in",
};
const statusLabels = { completed: "Completed", missing: "Missing" };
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

function StyleRow({
  style,
  inventory,
}: {
  style: CompletionStyle;
  inventory?: InventoryCoverage;
}) {
  return (
    <li className="style-completion-row">
      <div>
        <CompletionStyleLink style={style} />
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
          {!style.completed && (
            <div>{inventoryLabel(style.key, inventory)}</div>
          )}
        </div>
      </div>
    </li>
  );
}

function Catalogue({
  data,
  refresh,
}: {
  data: AvailableCompletion;
  refresh: () => void;
}) {
  const { catalogue, summary, styles, inventory } = data;
  const [params, setParams] = useSearchParams();
  const [expanded, setExpanded] = useState<
    Record<string, { open: boolean; context: string }>
  >({});
  const rawView = params.get("view");
  const view =
    rawView === "history" || rawView === "inventory" ? rawView : "progress";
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
  const rawAvailability = params.get("availability");
  const availability =
    rawAvailability === "available" || rawAvailability === "unavailable"
      ? rawAvailability
      : "";
  const rawStatus = params.get("status") ?? "";
  const status = availability
    ? "missing"
    : Object.hasOwn(statusLabels, rawStatus)
      ? rawStatus
      : "";
  const rawSort = params.get("sort") ?? "";
  const sort = Object.hasOwn(sortLabels, rawSort) ? rawSort : "name_asc";
  const context = JSON.stringify([search, family]);
  const categories = useMemo(
    () => [...new Set(styles.map((style) => style.category))].sort(),
    [styles],
  );
  const sorted = useMemo(
    () =>
      [...styles].sort(
        (a, b) =>
          nameOrder.compare(a.family, b.family) ||
          styleOrder(a, b, sort) ||
          nameOrder.compare(a.name, b.name) ||
          a.key.localeCompare(b.key),
      ),
    [styles, sort],
  );
  const visible = useMemo(() => {
    const groups = new Map<string, CompletionStyle[]>();
    for (const style of sorted) {
      if (
        (status && style.completed !== (status === "completed")) ||
        (family && style.family !== family) ||
        (category && style.category !== category) ||
        (availability &&
          (inventory?.status !== "known" ||
            Boolean(inventoryCountsFor(inventory, style.key)) !==
              (availability === "available"))) ||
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
    return groups;
  }, [sorted, status, family, category, search, availability, inventory]);

  function viewParams(value: string) {
    const next = new URLSearchParams(params);
    if (value === "progress") next.delete("view");
    else next.set("view", value);
    return next;
  }

  function update(key: string, value: string) {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value);
    else next.delete(key);
    if (next.toString() !== params.toString()) setParams(next);
  }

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
          Catalogue {catalogue.version} · Verified{" "}
          <time dateTime={catalogue.verified_at}>{catalogue.verified_at}</time>
        </p>
        <CatalogueProvenance catalogue={catalogue} />
      </div>
      <nav className="section-nav" aria-label="Completion views">
        {(["progress", "history", "inventory"] as const).map((value) => (
          <Link
            key={value}
            aria-current={view === value ? "page" : undefined}
            to={`?${viewParams(value)}`}
          >
            {value[0].toUpperCase() + value.slice(1)}
          </Link>
        ))}
      </nav>
      {view === "history" && (
        <Suspense fallback={<p role="status">Loading completion history…</p>}>
          <StyleCompletionHistory data={data} params={params} update={update} />
        </Suspense>
      )}
      {view === "inventory" && (
        <CompletionInventoryView
          data={data}
          params={params}
          update={update}
          refresh={refresh}
        />
      )}
      {view === "progress" && (
        <>
          <div className="style-completion-filters">
            <form
              className="style-completion-search"
              onSubmit={(event) => {
                event.preventDefault();
                update("search", searchDraft.value.trim());
              }}
            >
              <FormField
                id="completion-search"
                label="Search styles and aliases"
              >
                <input
                  type="search"
                  value={searchDraft.value}
                  onChange={(event) =>
                    setSearchDraft({
                      origin: rawSearch,
                      value: event.target.value,
                    })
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
              disabled={Boolean(availability)}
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
              name="availability"
              label="Inventory availability"
              value={availability}
              options={[
                ["", "All styles"],
                ["available", "Available in inventory"],
                ["unavailable", "Not available in inventory"],
              ]}
              onChange={(value) => update("availability", value)}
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
          {availability && (
            <p className="style-completion-secondary">
              Availability filters show missing styles with known inventory
              counts.
              {inventory?.status !== "known" &&
                " Inventory availability is currently unknown."}
            </p>
          )}
          <StyleCompletionExport
            all={sorted}
            filtered={[...visible.values()].flat()}
            version={catalogue.version}
            inventory={inventory}
          />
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
                  <ul
                    id={id}
                    aria-label={`${counts.family} styles`}
                    hidden={!open}
                  >
                    {open &&
                      styles.map((style) => (
                        <StyleRow
                          key={style.key}
                          style={style}
                          inventory={inventory}
                        />
                      ))}
                  </ul>
                </div>
              );
            })}
          </div>
        </>
      )}
      <CompletionDiagnostics
        data={data}
        params={params}
        update={update}
        refresh={refresh}
      />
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

  function refresh() {
    setData(null);
    setAttempt((previous) => previous + 1);
  }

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
      {data?.state === "error" && (
        <div className="explorer-state error-state" role="alert">
          <p>Style completion could not be loaded.</p>
          <Button type="button" variant="secondary" onClick={refresh}>
            Try again
          </Button>
        </div>
      )}
      {data?.state === "available" && (
        <Catalogue data={data} refresh={refresh} />
      )}
    </section>
  );
}
