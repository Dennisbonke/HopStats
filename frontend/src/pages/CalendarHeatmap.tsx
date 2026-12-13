import { useEffect, useMemo, useState } from "react";
import { Button } from "../components/ui";
import type { CheckinExportFreshness } from "../api/analytics";
import AnalyticsSelectionSummary from "../components/AnalyticsSelectionSummary";
import type { KeyboardEvent as ReactKeyboardEvent } from "react";
import {
  ACTIVITY_BANDS,
  activityLevel,
  activityValue,
  calendarCoverage,
  calendarMonthLabels,
  calendarWeeks,
  isFutureDate,
  localToday,
  shiftCalendarDate,
} from "../utils/calendar";
import type {
  ActivityMetric,
  CalendarCoverage,
  CalendarWeekStart,
  DailyActivity,
  ReportingRange,
} from "../utils/calendar";

type Props = {
  year: number;
  reportingRange: ReportingRange;
  daily: DailyActivity[];
  metric: ActivityMetric;
  freshness?: CheckinExportFreshness | null;
  weekStart?: CalendarWeekStart;
  timezone?: string;
  committedDate?: string | null;
  onSelect?: (date: string) => void;
  onClear?: () => void;
};

const WEEKDAY_LABELS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

const METRIC_LABELS: Record<ActivityMetric, string> = {
  total: "All check-ins",
  discoveries: "New discoveries",
  repeats: "Repeat check-ins",
};

const COVERAGE_LABELS: Record<CalendarCoverage, string> = {
  covered: "Within known export cutoff",
  incomplete: "Incomplete export day",
  uncovered: "Not covered by export",
  unknown: "Unknown export coverage",
  future: "Future date",
};

const COVERAGE_MESSAGES: Record<CalendarCoverage, string> = {
  covered:
    "Counts reflect imported records. The export cutoff does not establish complete historical coverage.",
  incomplete:
    "Export generated partway through this day. Additional check-ins may not be included.",
  uncovered: "This date is beyond the available export coverage bounds.",
  unknown: "Exact export coverage is unknown for this date.",
  future: "This date is in the future.",
};

function CoverageDetails({
  coverage,
  freshness,
  timezone,
  hasRecords,
}: {
  coverage: CalendarCoverage;
  freshness?: CheckinExportFreshness | null;
  timezone: string;
  hasRecords: boolean;
}) {
  const cutoff = freshness?.export_generated_at;
  return (
    <div className="calendar-coverage-details">
      <p>
        <strong>{COVERAGE_LABELS[coverage]}</strong>
      </p>
      <p>{COVERAGE_MESSAGES[coverage]}</p>
      {cutoff ? (
        <p>
          Latest known export generated{" "}
          <time dateTime={cutoff}>
            {new Intl.DateTimeFormat(undefined, {
              timeZone: timezone,
              dateStyle: "medium",
              timeStyle: "long",
            }).format(new Date(cutoff))}
          </time>
        </p>
      ) : (
        <p>
          {freshness?.latest_imported_at === null
            ? "No successful check-in import is available."
            : "Export generation time is unknown."}
        </p>
      )}
      {hasRecords && coverage !== "covered" && coverage !== "future" && (
        <p>Exploration uses the available imported check-ins only.</p>
      )}
    </div>
  );
}

export function selectableCalendarDate(
  date: string,
  year: number,
  range: ReportingRange,
  timezone = "Europe/Amsterdam",
) {
  return (
    date.startsWith(`${year}-`) &&
    date >= range.start &&
    date <= range.end &&
    !isFutureDate(date, localToday(timezone))
  );
}

function dailyStats(activity: DailyActivity) {
  return (
    <>
      <div>
        <dt>All check-ins</dt>
        <dd>{activity.total}</dd>
      </div>
      <div>
        <dt>New discoveries</dt>
        <dd>{activity.discoveries}</dd>
      </div>
      <div>
        <dt>Repeat check-ins</dt>
        <dd>{activity.repeats}</dd>
      </div>
    </>
  );
}

const calendarDateFormatter = new Intl.DateTimeFormat("en-GB", {
  weekday: "long",
  day: "numeric",
  month: "long",
  year: "numeric",
  timeZone: "UTC",
});

function formatDate(date: string): string {
  return calendarDateFormatter.format(new Date(`${date}T12:00:00Z`));
}

function weekdayIndex(date: string): number {
  return (new Date(`${date}T12:00:00Z`).getUTCDay() + 6) % 7;
}

export default function CalendarHeatmap({
  year,
  reportingRange,
  daily,
  metric,
  freshness,
  weekStart = 0,
  timezone = "Europe/Amsterdam",
  committedDate,
  onSelect,
  onClear,
}: Props) {
  const [focusedDate, setFocusedDate] = useState<string | null>(null);
  const [activeDate, setActiveDate] = useState<string | null>(null);
  const weeks = useMemo(
    () => calendarWeeks(year, weekStart),
    [year, weekStart],
  );
  const months = useMemo(
    () => calendarMonthLabels(year, weekStart),
    [year, weekStart],
  );
  const activityByDate = useMemo(
    () => new Map(daily.map((item) => [item.date, item])),
    [daily],
  );
  const availableDates = useMemo(
    () =>
      weeks
        .flat()
        .filter(
          (date): date is string =>
            date !== null &&
            date >= reportingRange.start &&
            date <= reportingRange.end,
        ),
    [weeks, reportingRange.start, reportingRange.end],
  );
  const availableDateSet = useMemo(
    () => new Set(availableDates),
    [availableDates],
  );
  const tabStopDate =
    focusedDate && availableDateSet.has(focusedDate)
      ? focusedDate
      : (committedDate ?? availableDates[0] ?? null);
  const today = localToday(timezone);
  const coverageFor = useMemo(
    () => calendarCoverage(freshness, timezone, today),
    [freshness, timezone, today],
  );
  const isYearEmpty = daily.every((item) => item.total === 0);
  const monthFormatter = new Intl.DateTimeFormat("en", {
    month: "short",
    timeZone: "UTC",
  });
  const rotatedWeekdays = Array.from(
    { length: 7 },
    (_, index) => WEEKDAY_LABELS[(weekStart + index) % 7],
  );
  const selectedDate =
    activeDate && availableDateSet.has(activeDate) ? activeDate : null;
  const activityFor = (date: string) =>
    activityByDate.get(date) ?? { date, total: 0, discoveries: 0, repeats: 0 };
  const activeActivity = selectedDate ? activityFor(selectedDate) : null;
  const committedActivity =
    committedDate &&
    selectableCalendarDate(committedDate, year, reportingRange, timezone)
      ? activityFor(committedDate)
      : null;
  const showStats = (activity: DailyActivity) => {
    const coverage = coverageFor(activity.date);
    return activity.total > 0 || coverage === "covered";
  };
  const coverageDetails = (activity: DailyActivity) => (
    <CoverageDetails
      coverage={coverageFor(activity.date)}
      freshness={freshness}
      timezone={timezone}
      hasRecords={activity.total > 0}
    />
  );

  useEffect(() => {
    setFocusedDate(null);
    setActiveDate(null);
  }, [year, reportingRange.start, reportingRange.end]);

  function focusDate(date: string) {
    setFocusedDate(date);
    setActiveDate(date);
    document.getElementById(`calendar-day-${date}`)?.focus();
  }

  function handleDayKeyDown(
    event: ReactKeyboardEvent<HTMLButtonElement>,
    date: string,
  ) {
    const dayOffset = (weekdayIndex(date) - weekStart + 7) % 7;
    let offset: number | null = null;
    if (event.key === "ArrowRight") offset = 7;
    if (event.key === "ArrowLeft") offset = -7;
    if (event.key === "ArrowDown") offset = 1;
    if (event.key === "ArrowUp") offset = -1;
    if (event.key === "Home") offset = -dayOffset;
    if (event.key === "End") offset = 6 - dayOffset;
    if (offset === null) return;

    event.preventDefault();
    let next = shiftCalendarDate(date, offset);
    const direction = Math.sign(offset || 1);
    for (let attempts = 0; attempts < 370; attempts++) {
      if (!next.startsWith(`${year}-`)) return;
      if (availableDateSet.has(next)) {
        focusDate(next);
        return;
      }
      next = shiftCalendarDate(next, direction);
    }
  }

  return (
    <section
      className="calendar-heatmap"
      aria-label={`${year} daily check-in activity`}
    >
      {isYearEmpty && (
        <p className="analytics-state" role="status">
          No recorded check-ins in {year} for the selected reporting period.
        </p>
      )}

      <div
        className="calendar-scroll"
        aria-label="Scrollable yearly activity calendar"
      >
        <div className="calendar-inner">
          <div
            className="calendar-months"
            style={{
              gridTemplateColumns: `2.6rem repeat(${weeks.length}, var(--calendar-cell-size))`,
            }}
            aria-hidden="true"
          >
            <span />
            {months.map(({ month, week }) => (
              <span
                className="calendar-month-label"
                key={month}
                style={{ gridColumn: week + 2 }}
              >
                {monthFormatter.format(new Date(Date.UTC(year, month, 1)))}
              </span>
            ))}
          </div>

          <div
            className="calendar-grid"
            role="grid"
            aria-label={`${year} daily activity, ${rotatedWeekdays[0]} first`}
            aria-rowcount={7}
            aria-colcount={weeks.length + 1}
          >
            {rotatedWeekdays.map((label, rowIndex) => (
              <div
                className="calendar-row"
                role="row"
                key={label}
                style={{
                  gridTemplateColumns: `2.6rem repeat(${weeks.length}, var(--calendar-cell-size))`,
                }}
              >
                <span className="calendar-weekday" role="rowheader">
                  {label}
                </span>
                {weeks.map((week, weekIndex) => {
                  const date = week[rowIndex];
                  if (!date) {
                    return (
                      <span
                        className="calendar-alignment-cell"
                        role="gridcell"
                        aria-hidden="true"
                        key={`${weekIndex}-alignment`}
                      />
                    );
                  }
                  const inPeriod =
                    date >= reportingRange.start && date <= reportingRange.end;
                  if (!inPeriod) {
                    return (
                      <span
                        className="calendar-day calendar-unavailable"
                        role="gridcell"
                        aria-label={`${formatDate(date)}: outside the reporting period`}
                        key={date}
                      />
                    );
                  }
                  const activity = activityByDate.get(date) ?? {
                    date,
                    total: 0,
                    discoveries: 0,
                    repeats: 0,
                  };
                  const selectedValue = activityValue(activity, metric);
                  const coverage = coverageFor(date);
                  const counts = showStats(activity)
                    ? `${activity.total} recorded check-ins, ${activity.discoveries} discoveries, ${activity.repeats} repeats · `
                    : "";
                  const accessibleLabel = `${formatDate(date)}: ${counts}${COVERAGE_LABELS[coverage]}`;
                  return (
                    <button
                      id={`calendar-day-${date}`}
                      className={`calendar-day calendar-level-${activityLevel(selectedValue)}${coverage === "covered" ? "" : ` calendar-${coverage}`}${activity.total > 0 ? " calendar-recorded" : ""}${selectedDate === date ? " calendar-day-active" : ""}`}
                      type="button"
                      role="gridcell"
                      key={date}
                      tabIndex={date === tabStopDate ? 0 : -1}
                      aria-label={accessibleLabel}
                      aria-current={date === today ? "date" : undefined}
                      aria-selected={
                        (onSelect ? committedDate : selectedDate) === date
                      }
                      title={accessibleLabel}
                      data-calendar-date={date}
                      onPointerEnter={() => setActiveDate(date)}
                      onFocus={() => {
                        setFocusedDate(date);
                        setActiveDate(date);
                      }}
                      onClick={() => {
                        setActiveDate(date);
                        if (coverage !== "future") onSelect?.(date);
                      }}
                      onKeyDown={(event) => handleDayKeyDown(event, date)}
                    />
                  );
                })}
              </div>
            ))}
          </div>
        </div>
      </div>

      <div
        className="calendar-legend"
        aria-label="Activity intensity and export coverage"
      >
        <span>Daily {METRIC_LABELS[metric].toLowerCase()}</span>
        {ACTIVITY_BANDS.map(({ level, label }) => (
          <span className="calendar-legend-item" key={level}>
            <i
              className={`calendar-day calendar-level-${level}`}
              aria-hidden="true"
            />
            <span>{level === 0 ? "0 recorded" : label}</span>
          </span>
        ))}
        <span className="calendar-legend-item">
          <i className="calendar-day calendar-unavailable" aria-hidden="true" />
          <span>Outside period</span>
        </span>
        {(["incomplete", "uncovered", "unknown", "future"] as const).map(
          (coverage) => (
            <span className="calendar-legend-item" key={coverage}>
              <i
                className={`calendar-day calendar-level-0 calendar-${coverage}`}
                aria-hidden="true"
              />
              <span>{COVERAGE_LABELS[coverage]}</span>
            </span>
          ),
        )}
      </div>

      <section
        className="calendar-day-details"
        aria-live="polite"
        aria-atomic="true"
      >
        {activeActivity && activeActivity.date !== committedDate ? (
          <>
            <h3>{formatDate(activeActivity.date)}</h3>
            {committedDate && <p>Date preview</p>}
            {coverageDetails(activeActivity)}
            {showStats(activeActivity) && (
              <dl>
                {dailyStats(activeActivity)}
                <div>
                  <dt>Selected metric · {METRIC_LABELS[metric]}</dt>
                  <dd>{activityValue(activeActivity, metric)}</dd>
                </div>
              </dl>
            )}
          </>
        ) : (
          !committedActivity && (
            <p>
              Focus, hover over, or select a date to see its check-in details.
            </p>
          )
        )}
        {committedActivity &&
          onClear &&
          (showStats(committedActivity) ? (
            <AnalyticsSelectionSummary
              label={formatDate(committedActivity.date)}
              scope={{
                start: committedActivity.date,
                end: committedActivity.date,
                timezone,
              }}
              metric={metric}
              count={activityValue(committedActivity, metric)}
              onClear={onClear}
              context={coverageDetails(committedActivity)}
            >
              {dailyStats(committedActivity)}
            </AnalyticsSelectionSummary>
          ) : (
            <section
              className="analytics-selection"
              aria-label="Chart selection"
            >
              <h4>{formatDate(committedActivity.date)}</h4>
              {coverageDetails(committedActivity)}
              <Button variant="ghost" onClick={onClear}>
                Clear selection
              </Button>
            </section>
          ))}
      </section>
    </section>
  );
}
