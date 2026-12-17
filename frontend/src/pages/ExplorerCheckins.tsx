import { asRecord } from "../utils/unknown";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  type Location,
  NavigationType,
  Link,
  useLocation,
  useNavigationType,
  useSearchParams,
} from "react-router-dom";
import { ApiError } from "../api/client";
import {
  type CheckinBeer,
  type CheckinResults,
  type PopulationCheckin,
  fetchCheckinResults,
} from "../api/checkinExplorer";
import BeerArtwork from "../components/BeerArtwork";
import { CheckinDetails } from "../components/CheckinDetails";
import { Button, Card, FormField } from "../components/ui";
import {
  type CheckinScope,
  type ScopeKey,
  clearCheckinUrl,
  readCheckinUrl,
  scopeLabels,
  localHourRange,
  weekdayNames,
  scopeParams,
  updateCheckinScope,
} from "../utils/checkinDrilldown";
import {
  readExplorerSavedKey,
  CHECKIN_EXPLORER_PATH,
  checkinDate,
  detailLink,
  explorerEntryKey,
  personalRating,
  readExplorerScroll,
  saveExplorerScroll,
} from "../utils/explorer";
import CheckinExplorerFilters from "./CheckinExplorerFilters";
import {
  type OptionDimension,
  useCheckinEntityLabels,
} from "./useCheckinEntityLabels";
import "./CheckinExplorer.css";

function BeerIdentity({ beer }: { beer: CheckinBeer }) {
  const location: Location<unknown> = useLocation();
  const entry = explorerEntryKey(location.key);
  const link = detailLink("beers", beer.id, {
    ...location,
    state: { ...asRecord(location.state), explorerEntryKey: entry },
  });
  return (
    <div className="checkin-beer-identity">
      <BeerArtwork key={beer.photo_url} beer={beer} />
      <div>
        <Link
          {...link}
          onClick={() =>
            saveExplorerScroll(entry, location.search, CHECKIN_EXPLORER_PATH)
          }
        >
          {beer.name}
        </Link>
        <div className="checkin-secondary">
          {beer.brewery?.name ?? "Brewery unavailable"} ·{" "}
          {beer.style?.name ?? "Style unavailable"}
        </div>
      </div>
    </div>
  );
}

function CheckinRow({
  item,
  timezone,
}: {
  item: PopulationCheckin;
  timezone?: string;
}) {
  const [open, setOpen] = useState(false);
  return (
    <li className="ui-card ui-card--standard checkin-result">
      <BeerIdentity beer={item.beer} />
      <div>
        <time dateTime={item.occurred_at_utc}>
          {checkinDate(item.occurred_at_utc, true, timezone)}
        </time>
        <div>
          <strong>{personalRating(item.rating)}</strong>
        </div>
      </div>
      <div className="checkin-secondary">
        <div>{item.venue?.name ?? "Venue unavailable"}</div>
        <div>{item.serving_type || "Serving type unavailable"}</div>
      </div>
      <details
        className="checkin-row-details"
        onToggle={(event) => setOpen(event.currentTarget.open)}
      >
        <summary>
          Check-in details<span className="sr-only"> for {item.beer.name}</span>
        </summary>
        {open &&
          (item.comment ||
          item.photo_url ||
          item.untappd_url ||
          item.venue ||
          item.purchase_venue ||
          item.serving_type ? (
            <CheckinDetails item={item} />
          ) : (
            <p>No additional check-in details are available.</p>
          ))}
      </details>
    </li>
  );
}

function Results({
  data,
  timezone,
}: {
  data: CheckinResults;
  timezone?: string;
}) {
  if (!data.total)
    return (
      <p className="explorer-state" role="status">
        No check-ins match these filters.
      </p>
    );
  return data.view === "checkins" ? (
    <ul className="checkin-result-list" aria-label="Matching check-ins">
      {data.items.map((item) => (
        <CheckinRow key={item.id} item={item} timezone={timezone} />
      ))}
    </ul>
  ) : (
    <>
      <p className="checkin-secondary">
        Beer statistics use the matching check-ins. Beer Detail shows your
        lifetime history.
      </p>
      <ul className="checkin-result-list" aria-label="Matching beers">
        {data.items.map((beer) => (
          <li
            key={beer.id}
            className="ui-card ui-card--standard checkin-result"
          >
            <BeerIdentity beer={beer} />
            <dl className="checkin-scoped-stats">
              <div>
                <dt>Matching check-ins</dt>
                <dd>{beer.checkin_count.toLocaleString()}</dd>
              </div>
              <div>
                <dt>Matching rated check-ins</dt>
                <dd>{beer.rated_checkin_count.toLocaleString()}</dd>
              </div>
              <div>
                <dt>Scoped average rating</dt>
                <dd>
                  {beer.personal_average_rating === null
                    ? "Unavailable"
                    : personalRating(beer.personal_average_rating)}
                </dd>
              </div>
              <div>
                <dt>First matching check-in</dt>
                <dd>{checkinDate(beer.first_checked_in_at, true, timezone)}</dd>
              </div>
              <div>
                <dt>Last matching check-in</dt>
                <dd>{checkinDate(beer.last_checked_in_at, true, timezone)}</dd>
              </div>
            </dl>
          </li>
        ))}
      </ul>
    </>
  );
}

function BasicSummary({ summary }: { summary: CheckinResults["summary"] }) {
  return (
    <Card as="section" aria-label="Filtered check-in summary">
      <dl className="checkin-summary">
        <div>
          <dt>Matching check-ins</dt>
          <dd>{summary.total_checkins.toLocaleString()}</dd>
        </div>
        <div>
          <dt>Distinct matching beers</dt>
          <dd>{summary.distinct_beers.toLocaleString()}</dd>
        </div>
        <div>
          <dt>Rated check-ins</dt>
          <dd>{summary.rated_checkins.toLocaleString()}</dd>
        </div>
        <div>
          <dt>Average personal rating</dt>
          <dd>
            {summary.average_rating === null
              ? "Unavailable"
              : personalRating(summary.average_rating)}
          </dd>
        </div>
      </dl>
    </Card>
  );
}

const returnLabels = {
  analytics: "Analytics",
  dashboard: "Dashboard",
  beer: "beer detail",
  brewery: "brewery detail",
  style: "style detail",
};
const availabilityLabels = {
  no_venue: "No imported venue",
  unknown: "Venue with unknown country",
};

export default function ExplorerCheckins() {
  const location: Location<unknown> = useLocation();
  const navigationType = useNavigationType();
  const [params, setParams] = useSearchParams();
  const {
    scope,
    error,
    view,
    sort,
    page,
    pageSize,
    drilldown,
    populationModified,
  } = useMemo(() => readCheckinUrl(params), [params]);
  const names = useCheckinEntityLabels(scope);
  const filters = scopeParams(scope);
  const filterKey = filters.toString();
  const query = new URLSearchParams(filters);
  query.set("view", view);
  query.set("sort", sort);
  query.set("page", String(page));
  query.set("page_size", String(pageSize));
  const queryKey = query.toString();
  const [attempt, setAttempt] = useState(0);
  const key = `${queryKey}:${attempt}`;
  const [response, setResponse] = useState<{
    key: string;
    data?: CheckinResults;
    error?: unknown;
  }>();
  const current = response?.key === key ? response : undefined;
  const data = current?.data;
  const restored = useRef<string | null>(null);
  const [formReset, setFormReset] = useState(0);

  useEffect(() => {
    if (error) return;
    const controller = new AbortController();
    fetchCheckinResults(queryKey, controller.signal).then(
      (data) => {
        if (!controller.signal.aborted) setResponse({ key, data });
      },
      (reason: unknown) => {
        if (!controller.signal.aborted) setResponse({ key, error: reason });
      },
    );
    return () => controller.abort();
  }, [error, key, queryKey]);

  useEffect(() => {
    if (!data || data.page === page) return;
    const next = new URLSearchParams(params);
    if (data.page > 1) next.set("page", String(data.page));
    else next.delete("page");
    setParams(next, { replace: true, state: location.state });
  }, [data, location.state, page, params, setParams]);

  useEffect(() => {
    if (!data || restored.current === location.key) return;
    const saved = readExplorerScroll(
      navigationType === NavigationType.Pop
        ? (readExplorerSavedKey() ??
            asRecord(location.state)?.explorerReturnKey)
        : asRecord(location.state)?.explorerReturnKey,
      location.search,
      CHECKIN_EXPLORER_PATH,
    );
    const enteredFromAnalytics =
      restored.current === null &&
      navigationType === NavigationType.Push &&
      typeof asRecord(location.state)?.analyticsReturnKey === "string";
    restored.current = location.key;
    if (saved === null && enteredFromAnalytics) window.scrollTo(0, 0);
    if (saved !== null) window.scrollTo(0, saved);
  }, [data, location, navigationType]);

  function update(next: URLSearchParams) {
    if (next.toString() !== params.toString())
      setParams(next, { state: location.state });
  }
  function scopeChange(nextScope: CheckinScope) {
    update(updateCheckinScope(params, nextScope));
  }
  function clearFilters() {
    scopeChange({});
    setFormReset((previous) => previous + 1);
  }
  function resetUrl() {
    update(clearCheckinUrl(params, drilldown !== null));
    setFormReset((previous) => previous + 1);
  }
  function remove(key: ScopeKey) {
    const next = { ...scope };
    delete next[key];
    if (
      key === "rating_min" ||
      key === "rating_max" ||
      key === "abv_min" ||
      key === "abv_max"
    )
      delete next[`${key}_exclusive`];
    scopeChange(next);
  }
  function changeResult(
    key: "view" | "sort" | "page" | "page_size",
    value: string,
  ) {
    const next = new URLSearchParams(params);
    if (key !== "page") next.delete("page");
    next.set(key, value);
    update(next);
  }

  const invalid =
    current?.error instanceof ApiError && current.error.status === 422
      ? current.error.message
      : error;
  return (
    <section className="checkin-explorer" aria-labelledby="checkin-title">
      <h3 id="checkin-title">Check-in Explorer</h3>
      {drilldown && (
        <div className="checkin-origin">
          <Link
            className="return-link"
            to={drilldown.returnTo}
            state={{
              analyticsReturnKey: asRecord(location.state)?.analyticsReturnKey,
            }}
          >
            ← Back to {returnLabels[drilldown.source]}
          </Link>
          <p>
            Original{" "}
            {drilldown.range === "cumulative"
              ? "cumulative selection"
              : "selection"}{" "}
            · {drilldown.label}
          </p>
          {populationModified === true && (
            <p role="status">
              Current filters differ from the original selection.
            </p>
          )}
          {populationModified === null && (
            <p>Original filters are unavailable for comparison.</p>
          )}
        </div>
      )}
      <CheckinExplorerFilters
        key={`${filterKey}:${formReset}`}
        scope={scope}
        apply={scopeChange}
        optionName={names.label}
        onName={names.remember}
      />
      {filters.size > 0 && (
        <div
          className="checkin-actions"
          role="group"
          aria-label="Active check-in filters"
        >
          {[...filters].map(([rawKey, value]) => {
            const filter = rawKey as ScopeKey;
            const label = scopeLabels[filter];
            const display =
              filter === "venue_country_state"
                ? availabilityLabels[value as keyof typeof availabilityLabels]
                : filter === "weekday"
                  ? weekdayNames[Number(value)]
                  : filter === "hour"
                    ? localHourRange(Number(value))
                    : names.label(filter as OptionDimension, value);
            return (
              <button
                key={filter}
                type="button"
                className="explorer-chip"
                aria-label={`Remove ${label} filter`}
                onClick={() => remove(filter)}
              >
                {label}
                {value !== "true" && ` · ${display}`} ×
              </button>
            );
          })}
          <Button type="button" variant="secondary" onClick={clearFilters}>
            Clear all filters
          </Button>
        </div>
      )}
      <nav className="section-nav" aria-label="Check-in result views">
        {(["checkins", "beers"] as const).map((value) => {
          const next = new URLSearchParams(params);
          if (value !== view) next.delete("page");
          if (value === "beers") next.set("view", value);
          else next.delete("view");
          return (
            <Link
              key={value}
              aria-current={view === value ? "page" : undefined}
              to={`?${next}`}
              state={location.state}
            >
              {value === "checkins" ? "Matching check-ins" : "Matching beers"}
            </Link>
          );
        })}
      </nav>
      <div className="checkin-controls">
        <FormField id="checkin-sort" label="Sort by">
          <select
            value={sort}
            onChange={(event) => changeResult("sort", event.target.value)}
          >
            <option value="newest">Newest first</option>
            <option value="oldest">Oldest first</option>
            <option value="rating_desc">
              Highest {view === "checkins" ? "individual" : "scoped average"}{" "}
              rating
            </option>
            <option value="rating_asc">
              Lowest {view === "checkins" ? "individual" : "scoped average"}{" "}
              rating
            </option>
          </select>
        </FormField>
        <FormField id="checkin-page-size" label="Results per page">
          <select
            value={pageSize}
            onChange={(event) => changeResult("page_size", event.target.value)}
          >
            {[...new Set([10, 25, 50, 100, pageSize])]
              .sort((a, b) => a - b)
              .map((size) => (
                <option key={size}>{size}</option>
              ))}
          </select>
        </FormField>
      </div>
      {invalid ? (
        <div className="explorer-state error-state" role="alert">
          <p>Invalid check-in filters. {invalid}</p>
          <Button type="button" variant="secondary" onClick={resetUrl}>
            Reset check-in URL
          </Button>
        </div>
      ) : current?.error ? (
        <div className="explorer-state error-state" role="alert">
          <p>Check-in results are temporarily unavailable.</p>
          <Button
            type="button"
            variant="secondary"
            onClick={() => setAttempt((previous) => previous + 1)}
          >
            Retry check-in results
          </Button>
        </div>
      ) : !data ? (
        <p role="status">Loading check-in results…</p>
      ) : (
        <>
          <BasicSummary summary={data.summary} />
          <Results data={data} timezone={scope.timezone} />
          {data.total_pages > 1 && (
            <nav
              className="pagination explorer-pagination"
              aria-label="Check-in Explorer pagination"
            >
              <Button
                type="button"
                variant="secondary"
                disabled={data.page <= 1}
                onClick={() => changeResult("page", String(data.page - 1))}
              >
                Previous
              </Button>
              <span>
                Page {data.page} of {data.total_pages}
              </span>
              <Button
                type="button"
                variant="secondary"
                disabled={data.page >= data.total_pages}
                onClick={() => changeResult("page", String(data.page + 1))}
              >
                Next
              </Button>
            </nav>
          )}
        </>
      )}
    </section>
  );
}
