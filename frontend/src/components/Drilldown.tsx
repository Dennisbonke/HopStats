import { useEffect, type ReactNode } from "react";
import {
  Link,
  type Location,
  NavigationType,
  useLocation,
  useNavigationType,
} from "react-router-dom";
import {
  drilldownLink,
  safeDrilldownCatalogue,
  safeDrilldownReturn,
  safeDrilldownParent,
  type DrilldownDescriptor,
  type readDrilldown,
} from "../utils/checkinDrilldown";
import {
  explorerEntryKey,
  readExplorerSavedKey,
  readExplorerScroll,
  saveExplorerScroll,
  uniqueReturnParam,
} from "../utils/explorer";
import { asArray, asRecord } from "../utils/unknown";

type LinkProps = {
  selection: DrilldownDescriptor;
  count: number;
  children: ReactNode;
  className?: string;
  accessibleName?: string;
};

export function DrilldownLink({
  selection,
  count,
  children,
  className = "content-link drilldown-link",
  accessibleName,
}: LinkProps) {
  const location = useLocation();
  const previous = asRecord(location.state);
  const params = new URLSearchParams(location.search);
  if (
    selection.source === "beer" ||
    selection.source === "brewery" ||
    selection.source === "style"
  ) {
    const immediate = uniqueReturnParam(params, "returnTo");
    const parent = uniqueReturnParam(params, "catalogueReturn") ?? immediate;
    params.delete("returnTo");
    params.delete("catalogueReturn");
    const fallback = parent && safeDrilldownCatalogue(parent);
    if (fallback) params.set("catalogueReturn", fallback);
    if (immediate && safeDrilldownParent(immediate))
      params.set("returnTo", immediate);
    if (
      !safeDrilldownReturn(selection.source, `${location.pathname}?${params}`)
    ) {
      params.delete("catalogueReturn");
    }
  }
  const returnTo = location.pathname + (params.size ? `?${params}` : "");
  if (!count || !safeDrilldownReturn(selection.source, returnTo))
    return children;

  const key = explorerEntryKey(location.key);
  const { drilldownOrigins, ...state } = previous ?? {};
  const origins = asArray(drilldownOrigins) ?? [];
  return (
    <Link
      className={className}
      aria-label={accessibleName}
      to={drilldownLink({ ...selection, returnTo })}
      state={{ drilldownOrigins: [...origins, { key, state }].slice(-16) }}
      onClick={() =>
        saveExplorerScroll(key, location.search, location.pathname, returnTo)
      }
    >
      {children}
    </Link>
  );
}

const returnLabels = {
  analytics: "Analytics",
  dashboard: "Dashboard",
  beer: "beer detail",
  brewery: "brewery detail",
  style: "style detail",
};

export function DrilldownOrigin({
  drilldown,
  modified,
}: {
  drilldown: ReturnType<typeof readDrilldown>;
  modified: boolean | null;
}) {
  const location = useLocation();
  if (!drilldown) return null;
  const state = asRecord(location.state);
  const trail = asArray(state?.drilldownOrigins) ?? [];
  const previous = asRecord(trail.at(-1));
  return (
    <div className="checkin-origin">
      <Link
        className="return-link"
        to={drilldown.returnTo}
        state={{
          ...asRecord(previous?.state),
          drilldownOrigins: trail.slice(0, -1),
          drilldownRestoredKey: previous?.key,
          analyticsReturnKey:
            asRecord(previous?.state)?.analyticsReturnKey ??
            state?.analyticsReturnKey,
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
      {modified === true && (
        <p role="status">Current filters differ from the original selection.</p>
      )}
      {modified === null && (
        <p>Original filters are unavailable for comparison.</p>
      )}
    </div>
  );
}

export function useDrilldownScroll(ready: boolean) {
  const location: Location<unknown> = useLocation();
  const { key, pathname, search, state } = location;
  const navigationType = useNavigationType();
  useEffect(() => {
    if (!ready) return;
    const saved = readExplorerScroll(
      navigationType === NavigationType.Pop
        ? (readExplorerSavedKey() ?? asRecord(state)?.drilldownRestoredKey)
        : asRecord(state)?.drilldownRestoredKey,
      search,
      pathname,
    );
    if (saved === null) return;
    const frame = requestAnimationFrame(() => window.scrollTo(0, saved));
    return () => cancelAnimationFrame(frame);
  }, [key, pathname, search, state, navigationType, ready]);
}
