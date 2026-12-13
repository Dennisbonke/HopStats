import { useEffect, useMemo, useRef, useState } from "react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
  type Coordinate,
} from "recharts";
import type { RefObject } from "react";
import ActivityMetricSelector from "../components/ActivityMetricSelector";
import { Button, Card } from "../components/ui";
import AnalyticsSelectionSummary from "../components/AnalyticsSelectionSummary";
import type { AnalyticsSelection } from "../utils/analyticsSelection";
import { weekdayNames, localHourRange } from "../utils/checkinDrilldown";
import ChartBucketSelection from "../components/ChartBucketSelection";
import AnalyticsChartTooltip, {
  ANALYTICS_TOOLTIP_WRAPPER_STYLE,
} from "../components/AnalyticsChartTooltip";
import { useChartTooltipInteraction } from "../components/useChartTooltipInteraction";
import { fetchDrinkingTrends } from "../api/analytics";
import CalendarHeatmap, { selectableCalendarDate } from "./CalendarHeatmap";
import WeekdayHourHeatmap from "./WeekdayHourHeatmap";
import { yearIntersection } from "../utils/calendar";
import type { ActivityMetric, ReportingRange } from "../utils/calendar";
import type { DrinkingTrends } from "../api/analytics";

type Props = {
  active: boolean;
  selection: AnalyticsSelection | null;
  onSelectionChange: (
    selection: AnalyticsSelection | null,
    replace?: boolean,
  ) => void;
  metric: ActivityMetric;
  onMetricChange: (metric: ActivityMetric) => void;
  range: ReportingRange | null;
  year: number | null;
  availableYears: number[];
  onYearChange: (year: number) => void;
  resolvingAllTime: boolean;
  allTimeEmpty: boolean;
  resolveError: string | null;
  periodValidationError: string | null;
  distribution: "total" | "average";
  onDistributionChange: (value: "total" | "average") => void;
};

const TIMEZONE = "Europe/Amsterdam";
type TrendResult = { key: string; data: DrinkingTrends };
type TrendFailure = { key: string; message: string };

// Keep display text separate from the full weekday value. This makes it easy
// to pass the app's configured locale here when localization is introduced.
export function weekdayAxisLabel(weekday: number, locale = "en-US") {
  const date = new Date(Date.UTC(2024, 0, 1 + weekday)); // 2024-01-01 is Monday.
  return new Intl.DateTimeFormat(locale, {
    weekday: "short",
    timeZone: "UTC",
  }).format(date);
}

export default function DrinkingTrendsView({
  active,
  selection,
  onSelectionChange,
  metric,
  onMetricChange,
  range,
  year,
  availableYears,
  onYearChange,
  resolvingAllTime,
  allTimeEmpty,
  resolveError,
  periodValidationError,
  distribution,
  onDistributionChange,
}: Props) {
  const [result, setResult] = useState<TrendResult | null>(null);
  const [failure, setFailure] = useState<TrendFailure | null>(null);
  const [loading, setLoading] = useState(false);
  const [distributionResult, setDistributionResult] =
    useState<TrendResult | null>(null);
  const [distributionFailure, setDistributionFailure] =
    useState<TrendFailure | null>(null);
  const requestedRange = useMemo(
    () => (range && year !== null ? yearIntersection(range, year) : null),
    [range?.start, range?.end, year],
  );
  const requestKey = requestedRange
    ? `${requestedRange.start}/${requestedRange.end}`
    : null;
  const data = result?.key === requestKey ? result.data : null;
  const error = failure?.key === requestKey ? failure.message : null;

  useEffect(() => {
    if (!active || !requestKey) {
      setResult(null);
      setFailure(null);
      setLoading(false);
      return;
    }
    const [requestStart, requestEnd] = requestKey.split("/");

    const controller = new AbortController();
    let current = true;
    setFailure(null);
    setLoading(true);
    fetchDrinkingTrends(requestStart, requestEnd, TIMEZONE, controller.signal)
      .then(
        (response) => current && setResult({ key: requestKey, data: response }),
      )
      .catch((requestError: unknown) => {
        if (!current || controller.signal.aborted) return;
        setFailure({
          key: requestKey ?? "",
          message:
            requestError instanceof Error
              ? requestError.message
              : "Analytics are temporarily unavailable. Please try again.",
        });
      })
      .finally(() => current && setLoading(false));

    return () => {
      current = false;
      controller.abort();
    };
  }, [active, requestKey]);

  const distributionKey = range ? `${range.start}/${range.end}` : null;
  const currentDistribution =
    distributionResult?.key === distributionKey
      ? distributionResult.data
      : null;
  const distributionError =
    distributionFailure?.key === distributionKey
      ? distributionFailure.message
      : null;
  const distributionLoading = Boolean(
    active &&
    distributionKey &&
    distributionResult?.key !== distributionKey &&
    distributionFailure?.key !== distributionKey,
  );
  useEffect(() => {
    if (!active || !distributionKey) {
      setDistributionResult(null);
      setDistributionFailure(null);
      return;
    }
    const [requestStart, requestEnd] = distributionKey.split("/");
    const controller = new AbortController();
    let current = true;
    setDistributionFailure(null);
    fetchDrinkingTrends(
      requestStart,
      requestEnd,
      TIMEZONE,
      controller.signal,
      false,
    )
      .then(
        (response) =>
          current &&
          setDistributionResult({ key: distributionKey, data: response }),
      )
      .catch((requestError: unknown) => {
        if (!current || controller.signal.aborted) return;
        setDistributionFailure({
          key: distributionKey,
          message:
            requestError instanceof Error
              ? requestError.message
              : "Unable to load distributions.",
        });
      });
    return () => {
      current = false;
      controller.abort();
    };
  }, [active, distributionKey]);

  const selectedDate = selection?.chart === "calendar" ? selection.date : null;
  const validCalendarSelection = !!(
    selectedDate &&
    data &&
    year !== null &&
    requestedRange &&
    selectableCalendarDate(selectedDate, year, requestedRange) &&
    selectedDate >= data.start &&
    selectedDate <= data.end
  );
  useEffect(() => {
    if (!active || !selection) return;
    if (
      selection.chart === "calendar" &&
      year !== null &&
      data &&
      !validCalendarSelection
    )
      onSelectionChange(null, true);
    if (
      selection.chart === "weekday" &&
      currentDistribution &&
      !currentDistribution.weekday.some(
        (row) => row.weekday === selection.weekday,
      )
    )
      onSelectionChange(null, true);
    if (
      selection.chart === "hour" &&
      currentDistribution &&
      !currentDistribution.hourly.some((row) => row.hour === selection.hour)
    )
      onSelectionChange(null, true);
  }, [
    active,
    selection,
    year,
    data,
    validCalendarSelection,
    currentDistribution,
    onSelectionChange,
  ]);

  const overLimit =
    !!error && /range creates more than .* buckets/i.test(error);
  return (
    <section
      id="analytics-trends-panel"
      className="drinking-trends-view"
      role="tabpanel"
      aria-labelledby="analytics-trends-tab"
      tabIndex={0}
      hidden={!active}
      data-metric={metric}
      aria-busy={loading || resolvingAllTime}
    >
      <header className="page-heading">
        <h2>Drinking Trends</h2>
        <p>
          Explore daily check-in activity for a calendar year within the
          selected reporting period.
        </p>
      </header>

      <div className="trends-controls" aria-label="Drinking Trends controls">
        <ActivityMetricSelector value={metric} onChange={onMetricChange} />
        <label className="filter-control distribution-control">
          Distribution
          <select
            aria-label="Distribution display mode"
            value={distribution}
            onChange={(event) =>
              onDistributionChange(event.target.value as "total" | "average")
            }
          >
            <option value="total">Total check-ins</option>
            <option value="average">Average per day / weekday</option>
          </select>
        </label>
        <label className="filter-control">
          Calendar year
          <select
            aria-label="Calendar year"
            value={year ?? ""}
            disabled={!availableYears.length}
            onChange={(event) => onYearChange(Number(event.target.value))}
          >
            {availableYears.map((option) => (
              <option key={option} value={option}>
                {option}
              </option>
            ))}
          </select>
        </label>
      </div>

      {range && year !== null && (
        <p
          className="analytics-scope"
          aria-label="Drinking Trends reporting period"
        >
          Reporting period · {range.start}–{range.end} · {TIMEZONE}
          <span className="calendar-displayed-year">
            Calendar year · {year}
          </span>
        </p>
      )}

      {resolvingAllTime && (
        <p className="analytics-state" role="status">
          Resolving your full check-in history…
        </p>
      )}
      {!resolvingAllTime && resolveError && (
        <div className="analytics-state error-state" role="alert">
          <p>
            Unable to determine the full-history reporting period:{" "}
            {resolveError}
          </p>
        </div>
      )}
      {!resolvingAllTime && !resolveError && allTimeEmpty && (
        <p className="analytics-state" role="status">
          No check-ins are available for All time.
        </p>
      )}
      {periodValidationError && (
        <p className="analytics-warning" role="alert">
          {periodValidationError}
        </p>
      )}
      {loading && (
        <p className="analytics-state" role="status">
          Loading calendar activity…
        </p>
      )}
      {!loading && overLimit && (
        <div className="analytics-state error-state" role="alert">
          This calendar-year intersection exceeds the configured daily activity
          limit. Choose a shorter shared reporting period. {error}
        </div>
      )}
      {!loading && error && !overLimit && (
        <div className="analytics-state error-state" role="alert">
          <p>{error}</p>
        </div>
      )}
      {active && !loading && !error && data && year !== null && range && (
        <CalendarHeatmap
          year={year}
          reportingRange={range}
          daily={data.daily}
          metric={metric}
          timezone={data.timezone}
          committedDate={validCalendarSelection ? selectedDate : null}
          onSelect={(date) => onSelectionChange({ chart: "calendar", date })}
          onClear={() => onSelectionChange(null)}
        />
      )}
      <section
        className="distribution-grid"
        aria-label="Check-in distributions"
        aria-busy={distributionLoading}
      >
        {distributionLoading && (
          <p className="analytics-state" role="status">
            Loading distributions…
          </p>
        )}
        {distributionError && (
          <p className="analytics-state error-state" role="alert">
            {distributionError}
          </p>
        )}
        {active && currentDistribution && !distributionError && (
          <>
            <DistributionChart
              active={active}
              title="Check-ins by Weekday"
              description="Monday through Sunday check-in distribution for the complete reporting period."
              reportingPeriod={`${currentDistribution.start}–${currentDistribution.end}`}
              rows={currentDistribution.weekday.map((row) => ({
                ...row,
                id: row.weekday,
                label: weekdayNames[row.weekday],
                axisLabel: weekdayAxisLabel(row.weekday),
                denominator: row.days_in_period,
              }))}
              chart="weekday"
              scope={{
                start: currentDistribution.start,
                end: currentDistribution.end,
                timezone: currentDistribution.timezone,
              }}
              selected={
                selection?.chart === "weekday" ? selection.weekday : undefined
              }
              onSelect={(weekday) =>
                onSelectionChange({ chart: "weekday", weekday })
              }
              onClear={() => onSelectionChange(null)}
              metric={metric}
              mode={distribution}
            />
            <DistributionChart
              active={active}
              title="Check-ins by Hour of Day"
              description="Local check-in clock hour (00:00 to 23:00), aggregated across the complete reporting period."
              reportingPeriod={`${currentDistribution.start}–${currentDistribution.end}`}
              rows={currentDistribution.hourly.map((row) => ({
                ...row,
                id: row.hour,
                label: `${String(row.hour).padStart(2, "0")}:00`,
                denominator: inclusiveDays(
                  currentDistribution.start,
                  currentDistribution.end,
                ),
              }))}
              chart="hour"
              scope={{
                start: currentDistribution.start,
                end: currentDistribution.end,
                timezone: currentDistribution.timezone,
              }}
              selected={
                selection?.chart === "hour" ? selection.hour : undefined
              }
              onSelect={(hour) => onSelectionChange({ chart: "hour", hour })}
              onClear={() => onSelectionChange(null)}
              metric={metric}
              mode={distribution}
            />
          </>
        )}
      </section>
      {active &&
        currentDistribution &&
        !distributionError &&
        distributionKey && (
          <WeekdayHourHeatmap
            key={distributionKey}
            trends={currentDistribution}
            committed={selection?.chart === "weekday_hour" ? selection : null}
            onSelect={(weekday, hour) =>
              onSelectionChange({ chart: "weekday_hour", weekday, hour })
            }
            onClear={() => onSelectionChange(null)}
            metric={metric}
            mode={distribution}
            reportingPeriod={`${currentDistribution.start}–${currentDistribution.end}`}
          />
        )}
    </section>
  );
}

type DistributionRow = {
  id: number;
  label: string;
  axisLabel?: string;
  total: number;
  discoveries: number;
  repeats: number;
  denominator: number;
};

type DistributionDatum = DistributionRow & {
  count: number;
  average: number | null;
  value: number;
};

function DistributionTooltip({
  active,
  coordinate,
  payload,
  chartRef,
  mode,
  isHourly,
}: {
  active?: boolean;
  coordinate?: Coordinate;
  payload?: Array<{ payload?: DistributionDatum }>;
  chartRef: RefObject<HTMLElement | null>;
  mode: "total" | "average";
  isHourly: boolean;
}) {
  const row = payload?.[0]?.payload;
  if (!active || !row) return null;

  return (
    <AnalyticsChartTooltip
      active={active}
      coordinate={coordinate}
      chartRef={chartRef}
    >
      <strong>{row.label}</strong>
      <div>
        {mode === "total" ? "Total" : "Average"}:{" "}
        {mode === "total"
          ? row.count
          : (row.average?.toFixed(2) ?? "Unavailable")}
      </div>
      <div>Selected count: {row.count}</div>
      <div>
        Denominator: {row.denominator}
        {isHourly ? " calendar days" : " occurrences of this weekday"}
      </div>
      <div>
        Average: {row.average?.toFixed(2) ?? "Unavailable (no occurrences)"}
      </div>
    </AnalyticsChartTooltip>
  );
}

function inclusiveDays(start: string, end: string) {
  return (
    Math.round(
      (Date.parse(`${end}T00:00:00Z`) - Date.parse(`${start}T00:00:00Z`)) /
        86400000,
    ) + 1
  );
}

function DistributionChart({
  active,
  title,
  description,
  reportingPeriod,
  rows,
  metric,
  mode,
  chart,
  scope,
  selected,
  onSelect,
  onClear,
}: {
  active: boolean;
  title: string;
  description: string;
  reportingPeriod: string;
  rows: DistributionRow[];
  chart: "weekday" | "hour";
  scope: ReportingRange & { timezone: string };
  selected?: number;
  onSelect: (id: number) => void;
  onClear: () => void;
  metric: ActivityMetric;
  mode: "total" | "average";
}) {
  const key =
    metric === "total"
      ? "total"
      : metric === "discoveries"
        ? "discoveries"
        : "repeats";
  const metricName =
    metric === "total"
      ? "All check-ins"
      : metric === "discoveries"
        ? "New discoveries"
        : "Repeat check-ins";
  const data = rows.map((row) => {
    const count = row[key];
    const average = row.denominator > 0 ? count / row.denominator : null;
    return {
      ...row,
      count,
      average,
      value: mode === "total" ? count : (average ?? 0),
    };
  });
  const descriptionId = `${title.replaceAll(" ", "-").toLowerCase()}-description`;
  const isHourly = chart === "hour";
  const selectedRow = data.find((row) => row.id === selected);
  const pointLabel = (row: DistributionRow) =>
    isHourly ? localHourRange(row.id) : row.label;
  const chartRef = useRef<HTMLDivElement>(null);
  const tooltipInteraction = useChartTooltipInteraction(
    chartRef,
    `${active}|${title}|${reportingPeriod}|${metric}|${mode}`,
  );
  return (
    <Card as="article" className="distribution-chart">
      <h3>{title}</h3>
      <p className="sr-only" id={descriptionId}>
        {description} Reporting period: {reportingPeriod}. Displaying{" "}
        {metricName} as {mode === "total" ? "totals" : "averages"}.
      </p>
      <div className="chart-scroll">
        <div
          style={{ minWidth: `${data.length * 36 + 80}px` }}
          className="distribution-canvas ui-chart"
          ref={chartRef}
          role="group"
          onPointerMove={tooltipInteraction.onPointerMove}
          onPointerLeave={tooltipInteraction.onPointerLeave}
          onPointerDown={tooltipInteraction.onPointerDown}
          onPointerUp={tooltipInteraction.onPointerUp}
          onPointerCancel={tooltipInteraction.onPointerCancel}
          onKeyDown={tooltipInteraction.onKeyDown}
          onFocus={tooltipInteraction.onFocus}
          onBlur={tooltipInteraction.onBlur}
          aria-label={`${title}. ${description} Reporting period: ${reportingPeriod}. ${metricName}, ${mode === "total" ? "totals" : "averages"}.`}
          aria-describedby={descriptionId}
        >
          <ResponsiveContainer width="100%" height="100%">
            <BarChart
              data={data}
              accessibilityLayer
              margin={{ top: 8, right: 12, left: 0, bottom: 8 }}
            >
              <CartesianGrid
                stroke="var(--color-chart-grid)"
                strokeDasharray="3 3"
              />
              <XAxis
                dataKey={
                  rows.some((row) => row.axisLabel) ? "axisLabel" : "label"
                }
                interval={isHourly ? 2 : 0}
                tick={{ fontSize: 12 }}
                tickFormatter={
                  isHourly ? (value: string) => value.slice(0, 2) : undefined
                }
              />
              <YAxis
                allowDecimals={mode === "average"}
                tick={{ fontSize: 12 }}
              />
              <ChartBucketSelection
                data={data}
                axisKey={
                  rows.some((row) => row.axisLabel) ? "axisLabel" : "label"
                }
                selection={tooltipInteraction.selection}
                series={[
                  {
                    key: "value",
                    name: mode === "total" ? "Check-ins" : "Average",
                    color: "var(--color-chart-primary)",
                  },
                ]}
                content={
                  <DistributionTooltip
                    chartRef={chartRef}
                    mode={mode}
                    isHourly={isHourly}
                  />
                }
              />
              <Tooltip
                active={tooltipInteraction.active}
                trigger={tooltipInteraction.trigger}
                content={
                  <DistributionTooltip
                    chartRef={chartRef}
                    mode={mode}
                    isHourly={isHourly}
                  />
                }
                portal={document.body}
                wrapperStyle={ANALYTICS_TOOLTIP_WRAPPER_STYLE}
              />
              <Bar
                dataKey="value"
                name={mode === "total" ? "Check-ins" : "Average"}
                fill="var(--color-chart-primary)"
                isAnimationActive={false}
                cursor="pointer"
                onClick={(entry, index, event) => {
                  if (
                    !tooltipInteraction.shouldIgnoreChartClick(event) &&
                    entry &&
                    data[index]
                  )
                    onSelect(data[index].id);
                }}
              />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </div>
      <div
        className={
          isHourly
            ? "bucket-actions analytics-point-options bucket-actions--hours"
            : "bucket-actions"
        }
        role="group"
        aria-label={`Select a point in ${title}`}
      >
        {data.map((row) => (
          <Button
            key={row.id}
            variant="secondary"
            aria-label={`Select ${pointLabel(row)}`}
            aria-pressed={selected === row.id}
            onClick={() => onSelect(row.id)}
          >
            {row.axisLabel ?? row.label}
          </Button>
        ))}
      </div>
      {selectedRow && (
        <AnalyticsSelectionSummary
          label={pointLabel(selectedRow)}
          scope={{ ...scope, [chart]: selectedRow.id }}
          count={selectedRow.count}
          metric={metric}
          denominator={mode === "average" ? selectedRow.denominator : undefined}
          denominatorLabel={isHourly ? "Calendar days" : "Weekday occurrences"}
          onClear={onClear}
        />
      )}
      {data.every((row) => row.count === 0) && (
        <p className="analytics-state">
          No check-ins in this reporting period.
        </p>
      )}
      <table className="sr-only distribution-data-table">
        <caption>
          {title} · {reportingPeriod} · {metricName} ·{" "}
          {mode === "total" ? "Totals" : "Averages"}
        </caption>
        <thead>
          <tr>
            <th scope="col">{isHourly ? "Local hour" : "Weekday"}</th>
            <th scope="col">{metricName}</th>
            <th scope="col">Denominator</th>
            <th scope="col">Average</th>
          </tr>
        </thead>
        <tbody>
          {data.map((row) => (
            <tr key={row.label}>
              <th scope="row">{row.label}</th>
              <td>{row.count}</td>
              <td>
                {row.denominator}
                {isHourly ? " calendar days" : " occurrences"}
              </td>
              <td>
                {row.average === null
                  ? "Unavailable (no occurrences)"
                  : row.average.toFixed(2)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="distribution-axis-label">
        {mode === "total"
          ? "Check-ins"
          : isHourly
            ? "Average check-ins per calendar day"
            : "Average check-ins per occurrence of weekday"}
      </p>
    </Card>
  );
}
