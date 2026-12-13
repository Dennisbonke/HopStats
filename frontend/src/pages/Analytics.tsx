import { DrilldownLink, useDrilldownScroll } from "../components/Drilldown";
import { useEffect, useMemo, useRef, useState } from "react";
import type {
  CSSProperties,
  KeyboardEvent as ReactKeyboardEvent,
  RefObject,
  ReactNode,
} from "react";
import {
  type Location,
  NavigationType,
  useLocation,
  useNavigationType,
  useSearchParams,
} from "react-router-dom";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
  type Coordinate,
} from "recharts";
import LayoutDiagnostics from "../components/LayoutDiagnostics";
import AnalyticsSelectionSummary from "../components/AnalyticsSelectionSummary";
import ActivityMetricSelector from "../components/ActivityMetricSelector";
import {
  readAnalyticsSelection,
  writeAnalyticsSelection,
  type AnalyticsSelection,
} from "../utils/analyticsSelection";
import ChartBucketSelection from "../components/ChartBucketSelection";
import AnalyticsChartTooltip, {
  ANALYTICS_TOOLTIP_WRAPPER_STYLE,
} from "../components/AnalyticsChartTooltip";
import { useChartTooltipInteraction } from "../components/useChartTooltipInteraction";
import { Button, Card } from "../components/ui";
import {
  AnalyticsApiError,
  AnalyticsBucket,
  CheckinAnalytics,
  type EntityDiscoverySummary,
  fetchCheckinAnalytics,
} from "../api/analytics";
import { validDay } from "./explorerState";
import type { ActivityMetric } from "../utils/calendar";
import DrinkingTrendsView from "./DrinkingTrends";
import { selectableCalendarDate } from "./CalendarHeatmap";
import "./Analytics.css";

const TIMEZONE = "Europe/Amsterdam";
type Period =
  "all" | "this_year" | "last_year" | "last_30" | "last_90" | "custom";
type Granularity = "auto" | "day" | "week" | "month";
type ApiGranularity = Granularity | "year";
type AnalyticsView = "overview" | "trends";
type Metric = ActivityMetric;
type Zoom = { kind: "year" | "month"; value: string } | null;
type DateRange = { start: string; end: string };
const MAX_VISIBLE_BUCKETS = 45;

function todayInAmsterdam() {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: TIMEZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

function shiftDate(value: string, offset: number) {
  const day = new Date(`${value}T12:00:00Z`);
  day.setUTCDate(day.getUTCDate() + offset);
  return day.toISOString().slice(0, 10);
}

function mondayOf(value: string) {
  const day = new Date(`${value}T12:00:00Z`);
  return shiftDate(value, -((day.getUTCDay() + 6) % 7));
}

function boundedWindow(
  start: string,
  end: string,
  granularity: "day" | "week",
  page: number,
) {
  const week = granularity === "week";
  const anchor = week ? mondayOf(start) : start;
  const lastAnchor = week ? mondayOf(end) : end;
  const bucketCount =
    Math.floor(
      (Date.parse(`${lastAnchor}T00:00:00Z`) -
        Date.parse(`${anchor}T00:00:00Z`)) /
        (week ? 7 : 1) /
        86400000,
    ) + 1;
  const pageCount = Math.ceil(bucketCount / MAX_VISIBLE_BUCKETS);
  const pageIndex = Math.min(page, Math.max(0, pageCount - 1));
  const pageAnchor = shiftDate(
    anchor,
    pageIndex * MAX_VISIBLE_BUCKETS * (week ? 7 : 1),
  );
  const pageEnd = shiftDate(
    pageAnchor,
    MAX_VISIBLE_BUCKETS * (week ? 7 : 1) - 1,
  );
  return {
    start: start > pageAnchor ? start : pageAnchor,
    end: end < pageEnd ? end : pageEnd,
    pageCount,
    pageIndex,
  };
}

function currentYearPeriod(now = todayInAmsterdam()) {
  const year = now.slice(0, 4);
  return { start: `${year}-01-01`, end: `${year}-12-31` };
}

function initialParams(search: URLSearchParams) {
  const period = search.get("period") as Period | null;
  const granularity = search.get("granularity") as Granularity | null;
  const timezone = search.get("timezone");
  const start = search.get("start");
  const end = search.get("end");
  const validDate = (value: string | null) => value !== null && validDay(value);
  const validPeriod = [
    "all",
    "this_year",
    "last_year",
    "last_30",
    "last_90",
    "custom",
  ].includes(period ?? "");
  const validGranularity = ["auto", "day", "week", "month"].includes(
    granularity ?? "",
  );
  const invalid =
    (!!period && !validPeriod) ||
    (!!granularity && !validGranularity) ||
    (!!timezone && timezone !== TIMEZONE) ||
    !!start !== !!end ||
    (!!start && (!validDate(start) || !validDate(end))) ||
    (!!start && !!end && start > end);
  if (invalid)
    return {
      period: "this_year" as Period,
      granularity: "auto" as Granularity,
      ...currentYearPeriod(),
      invalid: true,
    };
  return {
    period: period ?? "this_year",
    granularity: granularity ?? "auto",
    ...(start && end ? { start, end } : currentYearPeriod()),
    invalid: false,
  };
}

function selectedView(search: URLSearchParams): AnalyticsView {
  return search.get("view") === "trends" ? "trends" : "overview";
}

function selectedMetric(search: URLSearchParams): Metric {
  const metric = search.get("metric");
  return metric === "discoveries" || metric === "repeats" ? metric : "total";
}

function suggestedGranularity(
  start: string,
  end: string,
): Exclude<ApiGranularity, "auto"> {
  const days =
    (Date.parse(`${end}T00:00:00Z`) - Date.parse(`${start}T00:00:00Z`)) /
      86400000 +
    1;
  const years = Number(end.slice(0, 4)) - Number(start.slice(0, 4));
  return days <= 45 ? "day" : years > 0 ? "year" : "month";
}

function parseZoom(value: string | null): Zoom {
  if (!value) return null;
  const year = value.match(/^year:(\d{4})$/);
  if (year) return { kind: "year", value: year[1] };
  const month = value.match(/^month:(\d{4}-(0[1-9]|1[0-2]))$/);
  if (month) return { kind: "month", value: month[1] };
  return null;
}

function parseWindowPage(value: string | null) {
  if (!value || !/^(0|[1-9]\d*)$/.test(value)) return 0;
  const page = Number(value);
  return Number.isSafeInteger(page) ? page : 0;
}

function yearsOverlapping(range: DateRange | null): number[] {
  if (!range) return [];
  const first = Number(range.start.slice(0, 4));
  const last = Number(range.end.slice(0, 4));
  if (!Number.isInteger(first) || !Number.isInteger(last) || first > last)
    return [];
  return Array.from({ length: last - first + 1 }, (_, index) => first + index);
}

function latestActiveYear(
  data: CheckinAnalytics | null,
  range: DateRange | null,
  years: number[],
): number | null {
  if (
    !data ||
    !range ||
    data.start !== range.start ||
    data.end !== range.end ||
    data.summary.total_checkins === 0
  ) {
    return null;
  }
  for (const bucket of [...data.buckets].reverse()) {
    if (bucket.total_checkins <= 0) continue;
    const keyYear = /^\d{4}$/.test(bucket.key)
      ? Number(bucket.key)
      : Number(bucket.end.slice(0, 4));
    if (years.includes(keyYear)) return keyYear;
  }
  return null;
}

function makeApiParams(
  period: Period,
  start: string,
  end: string,
  granularity: ApiGranularity,
  includeDateRange = false,
) {
  const params = new URLSearchParams({ granularity, timezone: TIMEZONE });
  if (period !== "all" || includeDateRange) {
    params.set("start", start);
    params.set("end", end);
  }
  return params;
}

function ExactTooltip({
  active,
  payload,
  label,
  showShare = false,
  coordinate,
  chartRef,
}: {
  active?: boolean;
  coordinate?: Coordinate;
  chartRef: RefObject<HTMLElement | null>;
  payload?: Array<{
    name: string;
    value: number;
    color: string;
    payload?: AnalyticsBucket;
  }>;
  label?: string;
  showShare?: boolean;
}) {
  if (!active || !payload?.length) return null;
  const bucket = payload[0].payload;
  if (!bucket) return null;
  return (
    <AnalyticsChartTooltip
      active={active}
      coordinate={coordinate}
      chartRef={chartRef}
    >
      <strong>
        {bucket.label} · {bucket.start} – {bucket.end}
      </strong>
      {showShare && <div>Total check-ins: {bucket.total_checkins}</div>}
      {payload.map((entry) => (
        <div
          key={entry.name}
          style={{ "--tooltip-series-color": entry.color } as CSSProperties}
        >
          {entry.name}: {entry.value}
        </div>
      ))}
      {showShare && bucket && bucket.total_checkins > 0 && (
        <div>
          Discovery share:{" "}
          {((bucket.new_discoveries / bucket.total_checkins) * 100).toFixed(1)}%
        </div>
      )}
      {label && <span className="sr-only">{label}</span>}
    </AnalyticsChartTooltip>
  );
}

export default function Analytics() {
  const [searchParams, setSearchParams] = useSearchParams();
  const location: Location<unknown> = useLocation();
  const navigationType = useNavigationType();
  const locationSearch = new URLSearchParams(location.search);
  const locationFilters = initialParams(locationSearch);
  const locationZoom = parseZoom(locationSearch.get("zoom"));
  const locationPage = parseWindowPage(locationSearch.get("window"));
  const view = selectedView(searchParams);
  const metric = selectedMetric(searchParams);
  const rawDistribution = searchParams.get("distribution");
  const distribution: "total" | "average" =
    rawDistribution === "average" ? "average" : "total";
  const invalidDistribution =
    !!rawDistribution && !["total", "average"].includes(rawDistribution);
  const invalidView =
    !!searchParams.get("view") &&
    !["overview", "trends"].includes(searchParams.get("view") ?? "");
  const invalidMetric =
    !!searchParams.get("metric") &&
    !["total", "discoveries", "repeats"].includes(
      searchParams.get("metric") ?? "",
    );
  const layoutDebug = searchParams.get("debugLayout") === "1";
  const [initial] = useState(() => initialParams(searchParams));
  const [period, setPeriod] = useState<Period>(initial.period);
  const [granularity, setGranularity] = useState<Granularity>(
    initial.granularity,
  );
  const [start, setStart] = useState(initial.start);
  const [end, setEnd] = useState(initial.end);
  const [urlWarning, setUrlWarning] = useState(
    initial.invalid || invalidView || invalidMetric || invalidDistribution,
  );
  const [allRange, setAllRange] = useState<DateRange | null>(null);
  const [allRangeLoaded, setAllRangeLoaded] = useState(false);
  // Bind the cached bounds to one continuous All-time selection. Leaving and
  // returning forces a fresh M7 metadata request in case imported history changed.
  const previousPeriod = useRef(period);
  const allRangeLoadedForPeriod =
    period === "all" && previousPeriod.current === "all" && allRangeLoaded;
  const allRangeForPeriod = allRangeLoadedForPeriod ? allRange : null;
  const allTimeEmpty = allRangeLoadedForPeriod && allRangeForPeriod === null;
  const [data, setData] = useState<CheckinAnalytics | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const mode =
    searchParams.get("mode") === "cumulative" ? "cumulative" : "activity";
  const selection = readAnalyticsSelection(searchParams, view, mode);

  function chooseSelection(next: AnalyticsSelection | null, replace = false) {
    const params = new URLSearchParams(searchParams);
    writeAnalyticsSelection(params, next);
    if (params.toString() !== searchParams.toString())
      setSearchParams(params, { replace, state: location.state });
  }
  function changeMode(next: typeof mode) {
    if (mode === next) return;
    const params = new URLSearchParams(searchParams);
    writeAnalyticsSelection(params, null);
    if (next === "cumulative") params.set("mode", next);
    else params.delete("mode");
    setSearchParams(params);
  }
  const [visible, setVisible] = useState({ total: true, discoveries: true });
  const breakdownChartRef = useRef<HTMLDivElement>(null);
  const trendChartRef = useRef<HTMLDivElement>(null);
  const [zoom, setZoom] = useState<Zoom>(() =>
    parseZoom(searchParams.get("zoom")),
  );
  const [pageIndex, setPageIndex] = useState(() =>
    parseWindowPage(searchParams.get("window")),
  );
  const chartContext = [
    view,
    period,
    start,
    end,
    granularity,
    zoom?.kind ?? "",
    zoom?.value ?? "",
    pageIndex,
    mode,
    visible.total,
    visible.discoveries,
    metric,
  ].join("|");
  const tooltipContext = useMemo(
    () => ({ chartContext, data }),
    [chartContext, data],
  );
  const breakdownTooltip = useChartTooltipInteraction(
    breakdownChartRef,
    tooltipContext,
  );
  const trendTooltip = useChartTooltipInteraction(
    trendChartRef,
    tooltipContext,
  );
  const overviewTabRef = useRef<HTMLButtonElement>(null);
  const trendsTabRef = useRef<HTMLButtonElement>(null);
  // React Router exposes the POP URL before the restoration effect updates the
  // controlled filters. Do not canonicalize or fetch from stale values meanwhile.
  const popFiltersPending =
    navigationType === NavigationType.Pop &&
    (period !== locationFilters.period ||
      granularity !== locationFilters.granularity ||
      start !== locationFilters.start ||
      end !== locationFilters.end ||
      JSON.stringify(zoom) !== JSON.stringify(locationZoom) ||
      pageIndex !== locationPage);

  const reportStart =
    period === "all" ? (allRange?.start ?? data?.start ?? null) : start;
  const reportEnd =
    period === "all" ? (allRange?.end ?? data?.end ?? null) : end;
  const invalidSelectedDates =
    period !== "all" && (!start || !end || start > end);
  const trendsReportingRange = useMemo<DateRange | null>(
    () =>
      period === "all"
        ? allRangeForPeriod
        : invalidSelectedDates
          ? null
          : { start, end },
    [period, allRangeForPeriod, invalidSelectedDates, start, end],
  );
  const availableCalendarYears = useMemo(
    () => yearsOverlapping(trendsReportingRange),
    [trendsReportingRange],
  );
  const defaultCalendarYear = useMemo(
    () =>
      latestActiveYear(data, trendsReportingRange, availableCalendarYears) ??
      availableCalendarYears.at(-1) ??
      null,
    [data, trendsReportingRange, availableCalendarYears],
  );
  const rawCalendarYear = searchParams.get("year");
  const requestedCalendarYear =
    rawCalendarYear && /^\d{4}$/.test(rawCalendarYear)
      ? Number(rawCalendarYear)
      : null;
  // A valid year parameter is explicit user intent, even when it matches the default.
  const explicitlySelectedCalendarYear =
    requestedCalendarYear !== null &&
    availableCalendarYears.includes(requestedCalendarYear);
  const calendarYear = explicitlySelectedCalendarYear
    ? requestedCalendarYear
    : defaultCalendarYear;
  // Unresolved All-time bounds stay pending, including after a failed request.
  const calendarSelectionInvalid =
    selection?.chart === "calendar" &&
    (invalidSelectedDates ||
      allTimeEmpty ||
      (trendsReportingRange !== null &&
        calendarYear !== null &&
        !selectableCalendarDate(
          selection.date,
          calendarYear,
          trendsReportingRange,
          TIMEZONE,
        )));
  const invalidCalendarYear =
    !!rawCalendarYear &&
    (!/^\d{4}$/.test(rawCalendarYear) ||
      (availableCalendarYears.length > 0 &&
        !availableCalendarYears.includes(Number(rawCalendarYear))) ||
      (period === "all" && allRangeLoadedForPeriod && !trendsReportingRange));
  const automaticGranularity = zoom
    ? zoom.kind === "year"
      ? "month"
      : "day"
    : period === "all" && data
      ? data.granularity
      : suggestedGranularity(start, end);
  const actualGranularity =
    granularity === "auto" ? automaticGranularity : granularity;
  const zoomRange = zoom
    ? zoom.kind === "year"
      ? { start: `${zoom.value}-01-01`, end: `${zoom.value}-12-31` }
      : {
          start: `${zoom.value}-01`,
          end: `${zoom.value}-${String(new Date(Date.UTC(Number(zoom.value.slice(0, 4)), Number(zoom.value.slice(5, 7)), 0)).getUTCDate()).padStart(2, "0")}`,
        }
    : null;
  const pageRange =
    !zoom &&
    (granularity === "day" || granularity === "week") &&
    reportStart &&
    reportEnd
      ? boundedWindow(reportStart, reportEnd, granularity, pageIndex)
      : null;
  const visibleStart = zoomRange
    ? period === "all"
      ? zoomRange.start
      : start > zoomRange.start
        ? start
        : zoomRange.start
    : (pageRange?.start ?? reportStart ?? start);
  const visibleEnd = zoomRange
    ? period === "all"
      ? zoomRange.end
      : end < zoomRange.end
        ? end
        : zoomRange.end
    : (pageRange?.end ?? reportEnd ?? end);
  const invalidZoom = !!zoom && visibleStart > visibleEnd;
  const invalidRange =
    (period !== "all" && (!start || !end || start > end)) || invalidZoom;
  const needsAllRangeBootstrap =
    period === "all" &&
    !zoom &&
    (granularity === "day" || granularity === "week") &&
    !allRange;
  const needsTrendsAllRangeBootstrap =
    view === "trends" && period === "all" && !allRangeLoadedForPeriod;
  const requestGranularity =
    needsAllRangeBootstrap || needsTrendsAllRangeBootstrap
      ? "auto"
      : period === "all" && !zoom && granularity === "auto"
        ? "auto"
        : actualGranularity;
  const requestRange =
    !needsAllRangeBootstrap && !needsTrendsAllRangeBootstrap && zoomRange
      ? { start: visibleStart, end: visibleEnd }
      : !needsAllRangeBootstrap && !needsTrendsAllRangeBootstrap && pageRange
        ? { start: pageRange.start, end: pageRange.end }
        : null;
  const requestStart = requestRange?.start;
  const requestEnd = requestRange?.end;
  const hasRequestRange = requestRange !== null;
  // The committed charts are tied to the rendering context and range phase,
  // even when a view change or the All-time bootstrap reuses the same URL.
  const request = useMemo(
    () => ({
      params: makeApiParams(
        period,
        requestStart ?? start,
        requestEnd ?? end,
        requestGranularity,
        hasRequestRange,
      ),
      view,
      allRangeLoaded,
      hasRequestRange,
    }),
    [
      period,
      start,
      end,
      requestGranularity,
      requestStart,
      requestEnd,
      hasRequestRange,
      view,
      allRangeLoaded,
    ],
  );
  const [loadedRequest, setLoadedRequest] = useState<typeof request | null>(
    null,
  );

  useEffect(() => {
    if (popFiltersPending) return;
    // Filter state can render before the router commits its URL replacement.
    // Do not resurrect the old drilldown while publishing the edited range.
    const reportingRangeChanged =
      period !== locationFilters.period ||
      (period !== "all" &&
        (start !== locationFilters.start || end !== locationFilters.end));
    const urlParams = makeApiParams(period, start, end, granularity);
    urlParams.set("period", period);
    if (view === "trends") urlParams.set("view", "trends");
    if (metric !== "total") urlParams.set("metric", metric);
    if (distribution !== "total") urlParams.set("distribution", distribution);
    if (mode === "cumulative") urlParams.set("mode", mode);
    const urlSelection = readAnalyticsSelection(searchParams, view, mode);
    const incompatibleGranularityEdit =
      granularity !== locationFilters.granularity &&
      urlSelection &&
      "bucket" in urlSelection &&
      data?.granularity !== actualGranularity;
    if (
      !locationFilters.invalid &&
      !invalidView &&
      !incompatibleGranularityEdit &&
      !calendarSelectionInvalid
    )
      writeAnalyticsSelection(urlParams, urlSelection);
    if (trendsReportingRange) {
      if (
        calendarYear !== null &&
        (explicitlySelectedCalendarYear || calendarYear !== defaultCalendarYear)
      ) {
        urlParams.set("year", String(calendarYear));
      }
    } else if (
      !(period === "all" && allRangeLoadedForPeriod) &&
      rawCalendarYear &&
      /^\d{4}$/.test(rawCalendarYear)
    ) {
      // Keep a direct All-time year link intact while M7 bounds are resolving.
      urlParams.set("year", rawCalendarYear);
    }
    if (searchParams.get("debugLayout") === "1") {
      urlParams.set("debugLayout", "1");
    }
    const currentZoom = searchParams.get("zoom");
    if (!reportingRangeChanged && currentZoom && parseZoom(currentZoom)) {
      urlParams.set("zoom", currentZoom);
    }
    const currentWindow = parseWindowPage(searchParams.get("window"));
    if (
      !reportingRangeChanged &&
      granularity === locationFilters.granularity &&
      currentWindow > 0
    ) {
      urlParams.set("window", String(currentWindow));
    }
    if (urlParams.toString() !== searchParams.toString()) {
      setSearchParams(urlParams, { replace: true, state: location.state });
    }
  }, [
    period,
    start,
    end,
    granularity,
    view,
    metric,
    distribution,
    mode,
    data?.granularity,
    actualGranularity,
    invalidView,
    calendarSelectionInvalid,
    locationFilters.invalid,
    location.state,
    trendsReportingRange,
    calendarYear,
    defaultCalendarYear,
    explicitlySelectedCalendarYear,
    allRangeLoadedForPeriod,
    rawCalendarYear,
    searchParams,
    setSearchParams,
    popFiltersPending,
    locationFilters.period,
    locationFilters.start,
    locationFilters.end,
    locationFilters.granularity,
  ]);

  useEffect(() => {
    if (navigationType !== NavigationType.Pop) return;
    const parsed = initialParams(new URLSearchParams(location.search));
    setPeriod(parsed.period);
    setGranularity(parsed.granularity);
    setStart(parsed.start);
    setEnd(parsed.end);
    setUrlWarning(
      parsed.invalid ||
        invalidView ||
        invalidMetric ||
        invalidCalendarYear ||
        invalidDistribution,
    );
  }, [
    location.search,
    navigationType,
    invalidView,
    invalidMetric,
    invalidDistribution,
    invalidCalendarYear,
  ]);

  useEffect(() => {
    if (previousPeriod.current === period) return;
    previousPeriod.current = period;
    setAllRange(null);
    setAllRangeLoaded(false);
  }, [period]);

  useEffect(() => {
    const next = parseZoom(new URLSearchParams(location.search).get("zoom"));
    if (JSON.stringify(next) !== JSON.stringify(zoom)) setZoom(next);
    setPageIndex(
      parseWindowPage(new URLSearchParams(location.search).get("window")),
    );
    // URL navigation, including browser Back/Forward, is authoritative here.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [location.search]);

  useEffect(() => {
    const rawZoom = searchParams.get("zoom");
    if (!rawZoom || parseZoom(rawZoom)) return;
    setUrlWarning(true);
    const params = new URLSearchParams(searchParams);
    params.delete("zoom");
    setSearchParams(params, { replace: true });
  }, [searchParams, setSearchParams]);

  useEffect(() => {
    if (popFiltersPending) return;
    if (!pageRange || pageRange.pageIndex === pageIndex) return;
    setPageIndex(pageRange.pageIndex);
    const params = new URLSearchParams(searchParams);
    if (pageRange.pageIndex > 0) {
      params.set("window", String(pageRange.pageIndex));
    } else {
      params.delete("window");
    }
    setSearchParams(params, { replace: true });
  }, [pageIndex, pageRange, searchParams, setSearchParams, popFiltersPending]);

  useEffect(() => {
    if (popFiltersPending) return;
    if (!invalidZoom) return;
    setZoom(null);
    setUrlWarning(true);
    const params = new URLSearchParams(searchParams);
    params.delete("zoom");
    setSearchParams(params, { replace: true });
  }, [invalidZoom, searchParams, setSearchParams, popFiltersPending]);

  useEffect(() => {
    if (popFiltersPending) return;
    if (
      request.view === "trends" &&
      (period !== "all" || allRangeLoadedForPeriod)
    ) {
      setLoading(false);
      setError(null);
      return;
    }
    if (invalidRange) {
      setData(null);
      setLoading(false);
      setError(null);
      return;
    }
    const controller = new AbortController();
    setLoading(true);
    setError(null);
    setData(null);
    fetchCheckinAnalytics(request.params, controller.signal)
      .then((result) => {
        if (!controller.signal.aborted) {
          setData(result);
          setLoadedRequest(request);
          if (period === "all" && !request.hasRequestRange) {
            setAllRangeLoaded(true);
            setAllRange(
              result.start && result.end
                ? { start: result.start, end: result.end }
                : null,
            );
          }
        }
      })
      .catch((requestError: unknown) => {
        if (!controller.signal.aborted) {
          setError(
            requestError instanceof AnalyticsApiError
              ? requestError.message
              : "Analytics are temporarily unavailable. Please try again.",
          );
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [
    period,
    start,
    end,
    invalidRange,
    request,
    allRangeLoadedForPeriod,
    popFiltersPending,
  ]);

  function choosePeriod(next: Period) {
    const today = todayInAmsterdam();
    let range = { start, end };
    if (next === "this_year") range = currentYearPeriod(today);
    if (next === "last_year") {
      const year = Number(today.slice(0, 4)) - 1;
      range = { start: `${year}-01-01`, end: `${year}-12-31` };
    }
    if (next === "last_30" || next === "last_90") {
      const days = next === "last_30" ? 30 : 90;
      range = { start: shiftDate(today, -(days - 1)), end: today };
    }
    setPeriod(next);
    if (next === "all") {
      setAllRange(null);
      setAllRangeLoaded(false);
    }
    setZoom(null);
    setPageIndex(0);
    const params = new URLSearchParams(searchParams);
    params.delete("zoom");
    params.delete("window");
    setSearchParams(params, { replace: true });
    if (next !== "all") {
      setStart(range.start);
      setEnd(range.end);
    }
  }

  function drillTo(bucket: AnalyticsBucket) {
    if (actualGranularity === "year") {
      updateZoom({ kind: "year", value: bucket.key });
    } else if (actualGranularity === "month") {
      updateZoom({ kind: "month", value: bucket.key });
    }
  }

  function updateZoom(next: Zoom) {
    setZoom(next);
    setPageIndex(0);
    const params = new URLSearchParams(searchParams);
    writeAnalyticsSelection(params, null);
    if (next) params.set("zoom", `${next.kind}:${next.value}`);
    else params.delete("zoom");
    params.delete("window");
    setSearchParams(params);
  }

  function updatePage(next: number) {
    setPageIndex(next);
    const params = new URLSearchParams(searchParams);
    if (next > 0) params.set("window", String(next));
    else params.delete("window");
    setSearchParams(params);
  }

  function drillFromChart(
    state: { activeTooltipIndex?: number | string | null } | undefined,
  ) {
    const index = state?.activeTooltipIndex;
    const numericIndex =
      typeof index === "number"
        ? index
        : typeof index === "string" && /^\d+$/.test(index)
          ? Number(index)
          : undefined;
    const bucket =
      numericIndex === undefined ? undefined : chartData[numericIndex];
    if (bucket) chooseSelection({ chart: mode, bucket: bucket.key });
  }

  const canDrill =
    actualGranularity === "year" || actualGranularity === "month";

  function changeView(next: AnalyticsView) {
    if (next === view) return;
    const params = new URLSearchParams(searchParams);
    writeAnalyticsSelection(params, null);
    if (next === "trends") params.set("view", "trends");
    else params.delete("view");
    setSearchParams(params);
  }

  function changeMetric(next: Metric) {
    const params = new URLSearchParams(searchParams);
    if (next === "total") params.delete("metric");
    else params.set("metric", next);
    setSearchParams(params);
  }

  function changeCalendarYear(next: number) {
    const params = new URLSearchParams(searchParams);
    if (
      selection?.chart === "calendar" &&
      !selection.date.startsWith(`${next}-`)
    )
      writeAnalyticsSelection(params, null);
    // Presence records an explicit user choice, even when it equals today's default.
    params.set("year", String(next));
    setSearchParams(params);
  }

  function navigateViewWithKeyboard(
    event: ReactKeyboardEvent<HTMLButtonElement>,
  ) {
    const next =
      event.key === "ArrowRight" || event.key === "ArrowLeft"
        ? view === "overview"
          ? "trends"
          : "overview"
        : event.key === "Home"
          ? "overview"
          : event.key === "End"
            ? "trends"
            : null;
    if (!next) return;
    event.preventDefault();
    changeView(next);
    (next === "overview" ? overviewTabRef : trendsTabRef).current?.focus();
  }

  const chartData = (data?.buckets ?? []).map((bucket) => ({ ...bucket }));
  const lineData = chartData.map((bucket) => ({
    ...bucket,
    activity_total: bucket.total_checkins,
    activity_discoveries: bucket.new_discoveries,
    cumulative_total: bucket.cumulative_checkins,
    cumulative_discoveries: bucket.cumulative_discoveries,
    activity_repeats: bucket.repeat_checkins,
    cumulative_repeats:
      bucket.cumulative_checkins - bucket.cumulative_discoveries,
  }));
  const totalKey = mode === "activity" ? "activity_total" : "cumulative_total";
  const discoveryKey =
    mode === "activity" ? "activity_discoveries" : "cumulative_discoveries";

  const repeatsKey =
    mode === "activity" ? "activity_repeats" : "cumulative_repeats";
  const lineSeries = [
    {
      key: totalKey,
      name: mode === "activity" ? "All check-ins" : "Cumulative check-ins",
      color: "var(--color-chart-secondary)",
      shown: visible.total,
    },
    {
      key: discoveryKey,
      name: mode === "activity" ? "New discoveries" : "Cumulative discoveries",
      color: "var(--color-chart-primary)",
      shown: visible.discoveries,
    },
    {
      key: repeatsKey,
      name: mode === "activity" ? "Repeat check-ins" : "Cumulative repeats",
      color: "var(--color-status-warning)",
      shown: metric === "repeats",
    },
  ] satisfies Array<{
    key: keyof (typeof lineData)[number];
    name: string;
    color: string;
    shown: boolean;
  }>;
  const visibleLineSeries = lineSeries.filter((series) => series.shown);
  const overviewReady =
    view === "overview" &&
    !popFiltersPending &&
    !loading &&
    !invalidRange &&
    !error &&
    data !== null &&
    loadedRequest === request &&
    !needsAllRangeBootstrap &&
    !locationFilters.invalid &&
    !invalidView;
  useDrilldownScroll(overviewReady);
  const overviewSelection =
    overviewReady && selection && "bucket" in selection
      ? lineData.find((row) => row.key === selection.bucket)
      : undefined;
  useEffect(() => {
    if (
      !overviewReady ||
      !selection ||
      !("bucket" in selection) ||
      overviewSelection
    )
      return;
    const next = new URLSearchParams(searchParams);
    writeAnalyticsSelection(next, null);
    setSearchParams(next, { replace: true, state: location.state });
  }, [
    overviewReady,
    selection,
    overviewSelection,
    searchParams,
    setSearchParams,
    location.state,
  ]);

  return (
    <div className="analytics-page">
      <div className="page-heading">
        <h2>{view === "overview" ? "Check-in Analytics" : "Analytics"}</h2>
        {view === "overview" && (
          <p>
            Explore discoveries and check-in activity over time. Dates are
            grouped in {TIMEZONE}.
          </p>
        )}
      </div>
      {(urlWarning || invalidView || invalidMetric || invalidCalendarYear) && (
        <p className="analytics-warning" role="status">
          Invalid analytics URL filters or drilldown. Using safe defaults
          instead.
        </p>
      )}
      <div
        className="analytics-view-tabs"
        role="tablist"
        aria-label="Analytics views"
      >
        <button
          ref={overviewTabRef}
          id="analytics-overview-tab"
          type="button"
          role="tab"
          aria-selected={view === "overview"}
          aria-controls="analytics-overview-panel"
          tabIndex={view === "overview" ? 0 : -1}
          onClick={() => changeView("overview")}
          onKeyDown={navigateViewWithKeyboard}
        >
          Overview
        </button>
        <button
          ref={trendsTabRef}
          id="analytics-trends-tab"
          type="button"
          role="tab"
          aria-selected={view === "trends"}
          aria-controls="analytics-trends-panel"
          tabIndex={view === "trends" ? 0 : -1}
          onClick={() => changeView("trends")}
          onKeyDown={navigateViewWithKeyboard}
        >
          Drinking Trends
        </button>
      </div>
      <Card
        as="section"
        className="analytics-filters"
        aria-label="Reporting filters"
      >
        <label className="filter-control">
          Reporting period
          <select
            className="ui-form-field__control"
            value={period}
            onChange={(event) => choosePeriod(event.target.value as Period)}
          >
            <option value="this_year">This year</option>
            <option value="last_year">Last year</option>
            <option value="last_30">Last 30 days</option>
            <option value="last_90">Last 90 days</option>
            <option value="all">All time</option>
            <option value="custom">Custom range</option>
          </select>
        </label>
        {period !== "all" && (
          <>
            <label className="filter-control">
              Start date
              <input
                className="ui-form-field__control"
                aria-label="Start date"
                type="date"
                required
                value={start}
                onChange={(event) => {
                  setStart(event.target.value);
                  setPeriod("custom");
                  setZoom(null);
                  setPageIndex(0);
                  const params = new URLSearchParams(searchParams);
                  params.delete("zoom");
                  params.delete("window");
                  setSearchParams(params, { replace: true });
                }}
              />
            </label>
            <label className="filter-control">
              End date
              <input
                className="ui-form-field__control"
                aria-label="End date"
                type="date"
                required
                value={end}
                onChange={(event) => {
                  setEnd(event.target.value);
                  setPeriod("custom");
                  setZoom(null);
                  setPageIndex(0);
                  const params = new URLSearchParams(searchParams);
                  params.delete("zoom");
                  params.delete("window");
                  setSearchParams(params, { replace: true });
                }}
              />
            </label>
          </>
        )}
        {view === "overview" && (
          <label className="filter-control">
            Granularity
            <select
              className="ui-form-field__control"
              value={granularity}
              onChange={(event) => {
                setGranularity(event.target.value as Granularity);
                setPageIndex(0);
                const params = new URLSearchParams(searchParams);
                params.delete("window");
                const nextGranularity =
                  event.target.value === "auto"
                    ? automaticGranularity
                    : event.target.value;
                if (nextGranularity !== actualGranularity)
                  writeAnalyticsSelection(params, null);
                setSearchParams(params, { replace: true });
              }}
            >
              <option value="auto">Automatic</option>
              <option value="day">Daily</option>
              <option value="week">Weekly</option>
              <option value="month">Monthly</option>
            </select>
          </label>
        )}
        <span className="analytics-timezone">Timezone: {TIMEZONE}</span>
      </Card>
      <DrinkingTrendsView
        active={view === "trends" && !popFiltersPending}
        metric={metric}
        selection={
          !locationFilters.invalid && !invalidView && !calendarSelectionInvalid
            ? selection
            : null
        }
        onSelectionChange={chooseSelection}
        onMetricChange={changeMetric}
        range={trendsReportingRange}
        year={calendarYear}
        availableYears={availableCalendarYears}
        onYearChange={changeCalendarYear}
        resolvingAllTime={period === "all" && !allRangeLoadedForPeriod}
        allTimeEmpty={allTimeEmpty && !error}
        resolveError={
          period === "all" && !allRangeLoadedForPeriod ? error : null
        }
        periodValidationError={
          invalidSelectedDates
            ? !start || !end
              ? "Enter both a start date and an end date."
              : "Start date must be on or before end date."
            : null
        }
        distribution={distribution}
        onDistributionChange={(value) => {
          const params = new URLSearchParams(searchParams);
          if (value === "total") params.delete("distribution");
          else params.set("distribution", value);
          setSearchParams(params);
        }}
      />
      <section
        id="analytics-overview-panel"
        className="analytics-overview-panel"
        role="tabpanel"
        aria-labelledby="analytics-overview-tab"
        tabIndex={0}
        hidden={view !== "overview" || popFiltersPending}
      >
        {view === "overview" && (
          <>
            <nav
              className="analytics-breadcrumb"
              aria-label="Analytics drilldown"
            >
              <Button
                variant="secondary"
                disabled={!zoom}
                onClick={() => updateZoom(null)}
              >
                Overview
              </Button>
              {zoom && (
                <>
                  <span aria-hidden="true">›</span>
                  {zoom.kind === "year" ? (
                    <strong aria-current="page">{zoom.value}</strong>
                  ) : (
                    <>
                      <Button
                        variant="secondary"
                        onClick={() =>
                          updateZoom({
                            kind: "year",
                            value: zoom.value.slice(0, 4),
                          })
                        }
                      >
                        {zoom.value.slice(0, 4)}
                      </Button>
                      <span aria-hidden="true">›</span>
                      <strong aria-current="page">
                        {new Date(`${zoom.value}-01T00:00:00Z`).toLocaleString(
                          "en",
                          {
                            month: "long",
                            timeZone: "UTC",
                          },
                        )}
                      </strong>
                    </>
                  )}
                </>
              )}
              {zoom?.kind === "month" && (
                <span className="deepest-zoom">
                  {actualGranularity === "day"
                    ? "Daily detail · deepest level"
                    : `${actualGranularity[0].toUpperCase()}${actualGranularity.slice(1)} buckets · month selected`}
                </span>
              )}
              {zoom?.kind === "year" && (
                <span className="deepest-zoom">Monthly view</span>
              )}
            </nav>
            {pageRange && pageRange.pageCount > 1 && !zoom && (
              <nav
                className="analytics-window-nav"
                aria-label="Visible bucket window"
              >
                <Button
                  variant="secondary"
                  disabled={pageRange.pageIndex === 0}
                  onClick={() => updatePage(pageRange.pageIndex - 1)}
                >
                  Previous {granularity === "day" ? "45 days" : "45 weeks"}
                </Button>
                <span>
                  Showing {visibleStart}–{visibleEnd} · page{" "}
                  {pageRange.pageIndex + 1} of {pageRange.pageCount}
                </span>
                <Button
                  variant="secondary"
                  disabled={pageRange.pageIndex + 1 >= pageRange.pageCount}
                  onClick={() => updatePage(pageRange.pageIndex + 1)}
                >
                  Next {granularity === "day" ? "45 days" : "45 weeks"}
                </Button>
              </nav>
            )}
            {invalidRange && (
              <p className="analytics-warning" role="alert">
                {invalidZoom
                  ? "This drilldown period is outside the reporting range. Showing the overview instead."
                  : !start || !end
                    ? "Enter both a start date and an end date."
                    : "Start date must be on or before end date."}
              </p>
            )}
            {loading && (
              <p className="analytics-state" role="status">
                Loading analytics…
              </p>
            )}
            {!loading && error && (
              <div className="analytics-state error-state" role="alert">
                <p>{error}</p>
                {(error.includes("coarser granularity") ||
                  error.includes("more than")) && (
                  <Button
                    variant="secondary"
                    onClick={() => setGranularity("auto")}
                  >
                    Switch to automatic overview
                  </Button>
                )}
              </div>
            )}
            {!loading &&
              !error &&
              data &&
              data.summary.total_checkins === 0 && (
                <p className="analytics-state">
                  No check-ins to display for this reporting period.
                </p>
              )}
            {!loading &&
              !error &&
              !popFiltersPending &&
              data?.buckets.length === 0 &&
              loadedRequest === request && <OverviewSummary data={data} />}
            {!loading && !error && data && data.buckets.length > 0 && (
              <>
                <p className="analytics-scope">
                  {zoom?.kind === "month"
                    ? `${new Date(`${zoom.value}-01T00:00:00Z`).toLocaleString("en", { month: "long", timeZone: "UTC" })} ${zoom.value.slice(0, 4)} · ${visibleStart}–${visibleEnd}`
                    : zoom?.kind === "year"
                      ? `${zoom.value} · ${visibleStart}–${visibleEnd}`
                      : pageRange && pageRange.pageCount > 1
                        ? `${granularity === "day" ? "Daily" : "Weekly"} buckets · ${visibleStart}–${visibleEnd} of ${reportStart}–${reportEnd}`
                        : `Reporting period · ${data.start ?? start}–${data.end ?? end}`}
                </p>
                {!popFiltersPending && loadedRequest === request && (
                  <OverviewSummary data={data} />
                )}
                {data.buckets.length === 0 ? (
                  <p className="analytics-state">
                    No check-ins to display for this reporting period.
                  </p>
                ) : (
                  <>
                    <ChartPanel
                      title="Check-in Breakdown"
                      description="Each bar decomposes check-ins into first discoveries and repeats."
                    >
                      <div
                        className="chart-scroll"
                        role="group"
                        aria-label="Stacked bar chart of new discovery and repeat check-ins"
                        onPointerMove={breakdownTooltip.onPointerMove}
                        onPointerLeave={breakdownTooltip.onPointerLeave}
                        onPointerDown={breakdownTooltip.onPointerDown}
                        onPointerCancel={breakdownTooltip.onPointerCancel}
                        onPointerUp={breakdownTooltip.onPointerUp}
                        onKeyDown={breakdownTooltip.onKeyDown}
                        onFocus={breakdownTooltip.onFocus}
                        onBlur={(event) => {
                          if (
                            !(event.relatedTarget instanceof Node) ||
                            !event.currentTarget.contains(event.relatedTarget)
                          ) {
                            breakdownTooltip.onBlur();
                          }
                        }}
                      >
                        <div
                          className="chart-canvas analytics-overview-chart ui-chart"
                          ref={breakdownChartRef}
                          style={{
                            minWidth: `${chartData.length * 36 + 80}px`,
                          }}
                        >
                          <ResponsiveContainer width="100%" height="100%">
                            <BarChart data={chartData} accessibilityLayer>
                              <ChartBucketSelection
                                data={chartData}
                                axisKey="label"
                                selection={breakdownTooltip.selection}
                                series={[
                                  {
                                    key: "new_discoveries",
                                    name: "New discoveries",
                                    color: "var(--color-chart-primary)",
                                  },
                                  {
                                    key: "repeat_checkins",
                                    name: "Repeat check-ins",
                                    color: "var(--color-chart-secondary)",
                                  },
                                ]}
                                content={
                                  <ExactTooltip
                                    chartRef={breakdownChartRef}
                                    showShare
                                  />
                                }
                              />
                              <CartesianGrid strokeDasharray="3 3" />
                              <XAxis dataKey="label" minTickGap={28} />
                              <YAxis allowDecimals={false} />
                              <Tooltip
                                active={breakdownTooltip.active}
                                trigger={breakdownTooltip.trigger}
                                content={
                                  <ExactTooltip
                                    chartRef={breakdownChartRef}
                                    showShare
                                  />
                                }
                                portal={document.body}
                                wrapperStyle={ANALYTICS_TOOLTIP_WRAPPER_STYLE}
                              />
                              <Legend />
                              <Bar
                                dataKey="new_discoveries"
                                name="New discoveries"
                                stackId="checkins"
                                fill="var(--color-chart-primary)"
                                cursor={canDrill ? "pointer" : "default"}
                                onClick={(entry, _index, event) => {
                                  if (
                                    breakdownTooltip.shouldIgnoreChartClick(
                                      event,
                                    )
                                  )
                                    return;
                                  drillTo(entry.payload as AnalyticsBucket);
                                }}
                              />
                              <Bar
                                dataKey="repeat_checkins"
                                name="Repeat check-ins"
                                stackId="checkins"
                                fill="var(--color-chart-secondary)"
                                cursor={canDrill ? "pointer" : "default"}
                                onClick={(entry, _index, event) => {
                                  if (
                                    breakdownTooltip.shouldIgnoreChartClick(
                                      event,
                                    )
                                  )
                                    return;
                                  drillTo(entry.payload as AnalyticsBucket);
                                }}
                              />
                            </BarChart>
                          </ResponsiveContainer>
                        </div>
                      </div>
                      {canDrill && (
                        <BucketActions buckets={chartData} onSelect={drillTo} />
                      )}
                    </ChartPanel>
                    <ChartPanel
                      title="Check-in Trends"
                      description="Activity is period-only; cumulative lines include your complete history before the selected range."
                    >
                      <ActivityMetricSelector
                        value={metric}
                        onChange={changeMetric}
                      />
                      <div
                        className="chart-controls"
                        role="group"
                        aria-label="Trend display mode"
                      >
                        <Button
                          variant={mode === "activity" ? "secondary" : "ghost"}
                          aria-pressed={mode === "activity"}
                          onClick={() => changeMode("activity")}
                        >
                          Activity
                        </Button>
                        <Button
                          variant={
                            mode === "cumulative" ? "secondary" : "ghost"
                          }
                          aria-pressed={mode === "cumulative"}
                          onClick={() => changeMode("cumulative")}
                        >
                          Cumulative
                        </Button>
                        <label>
                          <input
                            type="checkbox"
                            checked={visible.total}
                            onChange={(event) =>
                              setVisible({
                                ...visible,
                                total: event.target.checked,
                              })
                            }
                          />
                          {mode === "activity"
                            ? "All check-ins"
                            : "Cumulative check-ins"}
                        </label>
                        <label>
                          <input
                            type="checkbox"
                            checked={visible.discoveries}
                            onChange={(event) =>
                              setVisible({
                                ...visible,
                                discoveries: event.target.checked,
                              })
                            }
                          />
                          {mode === "activity"
                            ? "New discoveries"
                            : "Cumulative discoveries"}
                        </label>
                      </div>
                      <div
                        className="chart-scroll"
                        role="group"
                        aria-label={`${mode} line chart of check-ins and discoveries`}
                        onPointerMove={trendTooltip.onPointerMove}
                        onPointerLeave={trendTooltip.onPointerLeave}
                        onPointerDown={trendTooltip.onPointerDown}
                        onPointerCancel={trendTooltip.onPointerCancel}
                        onPointerUp={trendTooltip.onPointerUp}
                        onKeyDown={trendTooltip.onKeyDown}
                        onFocus={trendTooltip.onFocus}
                        onBlur={(event) => {
                          if (
                            !(event.relatedTarget instanceof Node) ||
                            !event.currentTarget.contains(event.relatedTarget)
                          ) {
                            trendTooltip.onBlur();
                          }
                        }}
                      >
                        <div
                          className="chart-canvas analytics-overview-chart ui-chart"
                          ref={trendChartRef}
                          style={{ minWidth: `${lineData.length * 36 + 80}px` }}
                        >
                          <ResponsiveContainer width="100%" height="100%">
                            <LineChart
                              data={lineData}
                              accessibilityLayer
                              onClick={(state, event) => {
                                if (trendTooltip.shouldIgnoreChartClick(event))
                                  return;
                                drillFromChart(state);
                              }}
                            >
                              <CartesianGrid strokeDasharray="3 3" />
                              <XAxis
                                dataKey="label"
                                minTickGap={28}
                                padding={{ left: 18, right: 18 }}
                              />
                              <YAxis allowDecimals={false} />
                              <ChartBucketSelection
                                data={lineData}
                                axisKey="label"
                                selection={trendTooltip.selection}
                                series={visibleLineSeries}
                                content={
                                  <ExactTooltip chartRef={trendChartRef} />
                                }
                              />
                              <Tooltip
                                active={trendTooltip.active}
                                trigger={trendTooltip.trigger}
                                content={
                                  <ExactTooltip chartRef={trendChartRef} />
                                }
                                portal={document.body}
                                wrapperStyle={ANALYTICS_TOOLTIP_WRAPPER_STYLE}
                              />
                              <Legend />
                              {visibleLineSeries.map(({ key, name, color }) => (
                                <Line
                                  key={key}
                                  type="linear"
                                  dataKey={key}
                                  name={name}
                                  stroke={color}
                                  dot={false}
                                  activeDot={{ r: 5 }}
                                />
                              ))}
                            </LineChart>
                          </ResponsiveContainer>
                        </div>
                      </div>
                      <div className="analytics-point-options">
                        <div
                          className={`bucket-actions${lineData.some((bucket) => bucket.label.length > 10) ? " bucket-actions--long-labels" : ""}`}
                          role="group"
                          aria-label="Select a check-in trend bucket"
                        >
                          {lineData.map((bucket) => (
                            <Button
                              key={bucket.key}
                              variant="secondary"
                              aria-label={`Select ${bucket.label}`}
                              aria-pressed={
                                overviewSelection?.key === bucket.key
                              }
                              onClick={() =>
                                chooseSelection({
                                  chart: mode,
                                  bucket: bucket.key,
                                })
                              }
                            >
                              {bucket.label}
                            </Button>
                          ))}
                        </div>
                      </div>
                      {overviewSelection && (
                        <AnalyticsSelectionSummary
                          label={overviewSelection.label}
                          count={
                            overviewSelection[
                              metric === "total"
                                ? totalKey
                                : metric === "discoveries"
                                  ? discoveryKey
                                  : repeatsKey
                            ]
                          }
                          metric={metric}
                          cumulative={mode === "cumulative"}
                          scope={{
                            start:
                              mode === "activity"
                                ? overviewSelection.start
                                : undefined,
                            end: overviewSelection.end,
                            timezone: data.timezone,
                          }}
                          onZoom={
                            canDrill
                              ? () => drillTo(overviewSelection)
                              : undefined
                          }
                          onClear={() => chooseSelection(null)}
                        />
                      )}
                    </ChartPanel>
                  </>
                )}
                <p className="analytics-footnote">
                  Distinct beers in this range: {data.summary.distinct_beers}.
                  Cumulative baseline before range:{" "}
                  {data.cumulative_baseline_checkins} check-ins and{" "}
                  {data.cumulative_baseline_discoveries} discoveries.
                </p>
              </>
            )}
          </>
        )}
      </section>
      {layoutDebug && <LayoutDiagnostics />}
    </div>
  );
}

function OverviewSummary({ data }: { data: CheckinAnalytics }) {
  const period = {
    start: data.start ?? undefined,
    end: data.end ?? undefined,
    timezone: data.timezone,
  };
  return (
    <div className="analytics-summary" aria-label="Reporting period summary">
      <Card as="section" className="metric-card" aria-label="Check-in summary">
        <h3>Check-in activity</h3>
        <dl>
          <div>
            <dt>Total check-ins</dt>
            <dd>{data.summary.total_checkins.toLocaleString()}</dd>
          </div>
          <div>
            <dt>New beer discoveries</dt>
            <dd>{data.summary.new_discoveries.toLocaleString()}</dd>
          </div>
          <div>
            <dt>Repeat check-ins</dt>
            <dd>{data.summary.repeat_checkins.toLocaleString()}</dd>
          </div>
        </dl>
      </Card>
      <EntitySummary
        destination="breweries"
        counts={data.breweries}
        period={period}
      />
      <EntitySummary
        destination="styles"
        counts={data.styles}
        period={period}
      />
    </div>
  );
}

function EntitySummary({
  destination,
  counts,
  period,
}: {
  destination: "breweries" | "styles";
  counts?: EntityDiscoverySummary;
  period: { start?: string; end?: string; timezone: string };
}) {
  const title = destination === "breweries" ? "Breweries" : "Styles";
  const metrics = [
    {
      label: `Distinct ${destination}`,
      value: counts?.distinct,
      discovery: "all",
    },
    { label: `New ${destination}`, value: counts?.new, discovery: "new" },
    {
      label: `Previously discovered ${destination}`,
      value: counts?.previously_discovered,
      discovery: "previous",
    },
  ] as const;
  return (
    <Card as="section" className="metric-card" aria-label={title}>
      <h3>{title}</h3>
      <dl>
        {metrics.map(({ label, value, discovery }) => (
          <div key={discovery}>
            <dt>
              <DrilldownLink
                count={period.start && period.end ? (value ?? 0) : 0}
                selection={{
                  source: "analytics",
                  destination,
                  metric: destination,
                  label,
                  range: "period",
                  scope: { ...period, discovery },
                }}
              >
                {label}
              </DrilldownLink>
            </dt>
            <dd>{value?.toLocaleString() ?? "Unavailable"}</dd>
          </div>
        ))}
      </dl>
    </Card>
  );
}

function BucketActions({
  buckets,
  onSelect,
}: {
  buckets: AnalyticsBucket[];
  onSelect: (bucket: AnalyticsBucket) => void;
}) {
  return (
    <div
      className={`bucket-actions${buckets.some((bucket) => bucket.label.length > 10) ? " bucket-actions--long-labels" : ""}`}
      aria-label="Available drilldown periods"
    >
      {buckets.map((bucket) => (
        <Button
          key={bucket.key}
          variant="secondary"
          onClick={() => onSelect(bucket)}
          aria-label={`Open ${bucket.label}`}
          title={`Open ${bucket.label}`}
        >
          {bucket.label}
        </Button>
      ))}
    </div>
  );
}

function ChartPanel({
  title,
  description,
  children,
}: {
  title: string;
  description: string;
  children: ReactNode;
}) {
  return (
    <Card as="section" className="analytics-chart-panel">
      <h3>{title}</h3>
      <p className="panel-explanation">{description}</p>
      {children}
    </Card>
  );
}
