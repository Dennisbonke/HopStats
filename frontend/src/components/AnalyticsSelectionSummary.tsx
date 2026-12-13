import { asRecord } from "../utils/unknown";
import { useEffect, useState, type ReactNode } from "react";
import {
  type Location,
  NavigationType,
  Link,
  useLocation,
  useNavigationType,
} from "react-router-dom";
import { fetchCheckinSummary } from "../api/checkinExplorer";
import {
  drilldownLink,
  scopeParams,
  safeDrilldownReturn,
  type CheckinScope,
} from "../utils/checkinDrilldown";
import {
  readExplorerSavedKey,
  explorerEntryKey,
  readExplorerScroll,
  saveExplorerScroll,
} from "../utils/explorer";
import type { ActivityMetric } from "../utils/calendar";
import { Button } from "./ui";

const metricLabels: Record<ActivityMetric, string> = {
  total: "All check-ins",
  discoveries: "New discoveries",
  repeats: "Repeat check-ins",
};

function MatchingBeerCount({ query }: { query: string }) {
  const [beers, setBeers] = useState<number | null>();
  useEffect(() => {
    const controller = new AbortController();
    fetchCheckinSummary(query, controller.signal).then(
      (summary) => {
        if (!controller.signal.aborted) setBeers(summary.distinct_beers);
      },
      () => {
        if (!controller.signal.aborted) setBeers(null);
      },
    );
    return () => controller.abort();
  }, [query]);
  return beers === undefined ? "Loading…" : (beers ?? "Unavailable");
}

export default function AnalyticsSelectionSummary({
  label,
  scope,
  count,
  metric,
  cumulative = false,
  denominator,
  denominatorLabel,
  onZoom,
  onClear,
  context,
  children,
}: {
  label: string;
  scope: CheckinScope;
  count: number;
  metric: ActivityMetric;
  cumulative?: boolean;
  denominator?: number;
  denominatorLabel?: string;
  onZoom?: () => void;
  onClear: () => void;
  context?: ReactNode;
  children?: ReactNode;
}) {
  const location: Location<unknown> = useLocation();
  const navigationType = useNavigationType();
  useEffect(() => {
    const saved = readExplorerScroll(
      asRecord(location.state)?.analyticsReturnKey ??
        (navigationType === NavigationType.Pop
          ? readExplorerSavedKey()
          : undefined),
      location.search,
      location.pathname,
    );
    if (saved !== null) window.scrollTo(0, saved);
  }, [
    location.key,
    location.pathname,
    location.search,
    location.state,
    navigationType,
  ]);
  const population = {
    ...scope,
    activity: metric === "total" ? undefined : metric,
  };
  const summaryQuery =
    count === 0 || metric === "discoveries"
      ? null
      : scopeParams(population).toString();
  const returnTo = "/analytics" + location.search;
  const returnReady = safeDrilldownReturn("analytics", returnTo) !== null;
  const descriptor = {
    source: "analytics" as const,
    label,
    scope: population,
    metric: metric === "total" ? ("checkins" as const) : metric,
    range: cumulative ? ("cumulative" as const) : ("period" as const),
    returnTo,
  };
  const saveScroll = () =>
    saveExplorerScroll(
      explorerEntryKey(location.key),
      location.search,
      location.pathname,
    );
  return (
    <section className="analytics-selection" aria-label="Chart selection">
      <h4>{label}</h4>
      <p>
        {cumulative
          ? `Cumulative through ${scope.end}`
          : scope.start === scope.end
            ? scope.start
            : `${scope.start}–${scope.end}`}
        {" · "}
        {scope.timezone}
        {" · "}
        {metricLabels[metric]}
      </p>
      {context}
      <dl>
        <div>
          <dt>Matching check-ins</dt>
          <dd>{count}</dd>
        </div>
        <div>
          <dt>Distinct matching beers</dt>
          <dd aria-live="polite">
            {summaryQuery === null ? (
              count
            ) : (
              <MatchingBeerCount key={summaryQuery} query={summaryQuery} />
            )}
          </dd>
        </div>
        {denominator !== undefined && (
          <>
            <div>
              <dt>{denominatorLabel}</dt>
              <dd>{denominator}</dd>
            </div>
            <div>
              <dt>Average</dt>
              <dd>
                {denominator > 0
                  ? (count / denominator).toFixed(2)
                  : "Unavailable (no occurrences)"}
              </dd>
            </div>
          </>
        )}
        {children}
      </dl>
      {count === 0 && <p>No matching check-ins for this selection.</p>}
      <div className="analytics-selection-actions">
        {(["checkins", "beers"] as const).map((view) => {
          const text =
            view === "checkins"
              ? "Explore check-ins"
              : "Explore matching beers";
          return count === 0 || !returnReady ? (
            <Button key={view} variant="secondary" disabled>
              {text}
            </Button>
          ) : (
            <Link
              key={view}
              to={drilldownLink({ ...descriptor, view })}
              state={{ analyticsReturnKey: explorerEntryKey(location.key) }}
              onClick={saveScroll}
              className="ui-button ui-button--secondary"
            >
              {text}
            </Link>
          );
        })}
        {onZoom && (
          <Button variant="secondary" onClick={onZoom}>
            Zoom into {label}
          </Button>
        )}
        <Button variant="ghost" onClick={onClear}>
          Clear selection
        </Button>
      </div>
    </section>
  );
}
