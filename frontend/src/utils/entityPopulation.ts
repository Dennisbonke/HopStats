import { validDay } from "../pages/explorerState";

export const DEFAULT_REPORTING_TIMEZONE = "Europe/Amsterdam";

export const discoveryLabels = {
  all: "All encountered",
  new: "Newly discovered",
  previous: "Previously discovered",
};
type Discovery = keyof typeof discoveryLabels;
export type EntityScope = {
  start?: string;
  end?: string;
  timezone?: string;
  discovery?: Discovery;
};
export const entityScopeKeys = [
  "start",
  "end",
  "timezone",
  "discovery",
] as const;
export const emptyEntityFilters = () => ({
  start: "",
  end: "",
  timezone: "",
  discovery: "",
});
export function validDiscovery(value: string): value is Discovery {
  return Object.hasOwn(discoveryLabels, value);
}

export function readEntityScope(params: URLSearchParams): EntityScope | null {
  if (entityScopeKeys.some((key) => params.getAll(key).length > 1)) return null;
  const start = params.get("start") ?? "";
  const end = params.get("end") ?? "";
  const timezone = params.get("timezone") || DEFAULT_REPORTING_TIMEZONE;
  const discovery = params.get("discovery") || "all";
  if (
    [start, end].some((day) => day && (!validDay(day) || day >= "9999")) ||
    (start && end && start > end) ||
    timezone.length > 100 ||
    !/^[A-Za-z][A-Za-z0-9_+/-]*$/.test(timezone) ||
    !validDiscovery(discovery)
  )
    return null;
  try {
    new Intl.DateTimeFormat("en", { timeZone: timezone });
  } catch {
    return null;
  }
  return {
    ...(start && { start }),
    ...(end && { end }),
    ...(timezone !== DEFAULT_REPORTING_TIMEZONE && { timezone }),
    ...(discovery !== "all" && { discovery }),
  };
}
