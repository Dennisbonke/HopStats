import type { CompletionStyle } from "../api/styleCompletion";
import { amsterdamDay } from "./explorerState";

export type HistoryGranularity = "month" | "quarter" | "year";
export type HistoryBucket = {
  key: string;
  label: string;
  partial: boolean;
  discoveries: { style: CompletionStyle; day: string }[];
  cumulative: number;
  percentage: number;
  newStyles: number;
};

function isDay(value: string) {
  const date = new Date(value);
  return (
    /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    value >= "1900-01-01" &&
    Number.isFinite(date.getTime()) &&
    date.toISOString().slice(0, 10) === value
  );
}

function monthIndex(day: string) {
  return Number(day.slice(0, 4)) * 12 + Number(day.slice(5, 7)) - 1;
}

// UTC dates here are arithmetic on already-local calendar labels.
function monthStart(index: number) {
  return new Date(Date.UTC(Math.floor(index / 12), index % 12, 1))
    .toISOString()
    .slice(0, 10);
}

function previousDay(day: string) {
  return new Date(Date.parse(day) - 86_400_000).toISOString().slice(0, 10);
}

function rollingStart(today: string) {
  const lastYear = `${Number(today.slice(0, 4)) - 1}${today.slice(4)}`;
  const day = isDay(lastYear) ? lastYear : `${lastYear.slice(0, 8)}28`;
  return new Date(Date.parse(day) + 86_400_000).toISOString().slice(0, 10);
}

export function completionHistory(
  styles: CompletionStyle[],
  params: URLSearchParams,
  today = amsterdamDay(),
) {
  const selectedFamily = params.get("history_family") ?? "";
  const eligible = styles.filter(
    (style) => !selectedFamily || style.family === selectedFamily,
  );
  const events = eligible
    .flatMap((style) =>
      style.completed && style.first_checked_in_at
        ? [{ style, day: amsterdamDay(new Date(style.first_checked_in_at)) }]
        : [],
    )
    .sort(
      (a, b) =>
        a.day.localeCompare(b.day) || a.style.name.localeCompare(b.style.name),
    );
  const range = params.get("history_range");
  let start = events[0]?.day ?? today;
  let end = today;
  if (range === "year") start = `${today.slice(0, 4)}-01-01`;
  if (range === "rolling") start = rollingStart(today);
  if (range === "custom") {
    start = params.get("history_start") ?? "";
    end = params.get("history_end") ?? "";
    if (!isDay(start) || !isDay(end) || start > end || start > today)
      return {
        error:
          "Select a valid start and end date with a start date no later than today.",
      } as const;
    if (monthIndex(end) - monthIndex(start) >= 240)
      return {
        error: "Choose a custom range of up to 240 calendar months.",
      } as const;
    if (end > today) end = today;
  }
  if (start > end || (!events.length && !range))
    return {
      buckets: [],
      baseline: 0,
      eligible: eligible.length,
      granularity: "month",
    } as const;

  const months = monthIndex(end) - monthIndex(start) + 1;
  const requested = params.get("history_granularity");
  const granularity =
    requested === "month" || requested === "quarter" || requested === "year"
      ? requested
      : months <= 24
        ? "month"
        : months <= 96
          ? "quarter"
          : "year";
  const step = { month: 1, quarter: 3, year: 12 }[granularity];
  const bucketMonth = (day: string) =>
    Math.floor(monthIndex(day) / step) * step;
  const first = bucketMonth(start);
  const last = bucketMonth(end);
  if ((last - first) / step >= 600)
    return {
      error: "Choose a shorter date range or a coarser granularity.",
    } as const;

  const baseline = events.filter((event) => event.day < start).length;
  let cumulative = baseline;
  let cursor = baseline;
  const buckets: HistoryBucket[] = [];
  for (let month = first; month <= last; month += step) {
    const key = monthStart(month);
    const naturalEnd = previousDay(monthStart(month + step));
    const bucketEnd = naturalEnd < end ? naturalEnd : end;
    const year = key.slice(0, 4);
    const label =
      granularity === "year"
        ? year
        : granularity === "quarter"
          ? `Q${Math.floor((month % 12) / 3) + 1} ${year}`
          : key.slice(0, 7);
    const from = cursor;
    while (cursor < events.length && events[cursor].day <= bucketEnd) cursor++;
    const discoveries = events.slice(from, cursor);
    cumulative += discoveries.length;
    buckets.push({
      key,
      label,
      partial: key < start || naturalEnd > end,
      discoveries,
      cumulative,
      newStyles: discoveries.length,
      percentage: eligible.length
        ? Math.round((cumulative * 10_000) / eligible.length) / 100
        : 0,
    });
  }
  return { buckets, baseline, eligible: eligible.length, granularity } as const;
}
