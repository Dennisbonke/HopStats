import { recurringValue } from "./checkinDrilldown";
import { validDay } from "../pages/explorerState";

export type AnalyticsSelection =
  | { chart: "activity" | "cumulative"; bucket: string }
  | { chart: "calendar"; date: string }
  | { chart: "weekday"; weekday: number }
  | { chart: "hour"; hour: number }
  | { chart: "weekday_hour"; weekday: number; hour: number };

const keys = [
  "selection_chart",
  "selection_bucket",
  "selection_date",
  "selection_weekday",
  "selection_hour",
];

export function writeAnalyticsSelection(
  params: URLSearchParams,
  selection: AnalyticsSelection | null,
) {
  for (const key of keys) params.delete(key);
  if (!selection) return;
  for (const [key, value] of Object.entries(selection)) {
    params.set(`selection_${key}`, String(value));
  }
}

export function readAnalyticsSelection(
  params: URLSearchParams,
  view: "overview" | "trends",
  mode: "activity" | "cumulative",
): AnalyticsSelection | null {
  const chart = params.get("selection_chart");
  const fields = keys.filter((key) => params.has(key));
  const size = fields.length;
  if (fields.some((key) => params.getAll(key).length !== 1)) return null;
  if (view === "overview") {
    const bucket = params.get("selection_bucket");
    if (
      size === 2 &&
      chart === mode &&
      bucket &&
      /^(?:[0-9]{4})(?:-(?:0[1-9]|1[0-2])(?:-[0-9]{2})?|-W(?:0[1-9]|[1-4][0-9]|5[0-3]))?$/.test(
        bucket,
      )
    ) {
      return { chart, bucket };
    }
    return null;
  }
  const date = params.get("selection_date");
  if (chart === "calendar" && size === 2 && date && validDay(date))
    return { chart, date };
  const weekday = recurringValue("weekday", params.get("selection_weekday"));
  const hour = recurringValue("hour", params.get("selection_hour"));
  if (chart === "weekday" && size === 2 && weekday !== undefined)
    return { chart, weekday };
  if (chart === "hour" && size === 2 && hour !== undefined)
    return { chart, hour };
  if (
    chart === "weekday_hour" &&
    size === 3 &&
    weekday !== undefined &&
    hour !== undefined
  )
    return { chart, weekday, hour };
  return null;
}
