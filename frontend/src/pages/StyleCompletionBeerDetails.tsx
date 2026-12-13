import { useEffect, useState, type ReactNode } from "react";
import { Link, useLocation } from "react-router-dom";
import { ApiError } from "../api/client";
import {
  type AvailableCompletion,
  type CompletionBeer,
  type DiagnosticKind,
  type InventoryCounts,
  type StyleDiagnostic,
  fetchCompletionBeers,
  inventoryCountsFor,
} from "../api/styleCompletion";
import { Button } from "../components/ui";
import { checkinDate, detailLink } from "../utils/explorer";
import { inventoryCountLabel } from "./styleCompletionExport";
import { completionBeerListLink } from "./StyleCompletionControls";

const diagnosticLabels: Record<DiagnosticKind, string> = {
  unmapped: "Unmapped style",
  conflict: "Conflicting style identity",
  excluded: "Excluded style",
  retired: "Retired style",
  missing_metadata: "Missing style metadata",
  unclassified: "Unverified eligibility",
};
const PAGE_SIZE = 25;

type DetailProps = {
  checksum: string;
  identity: string;
  total: number;
  page: number;
  onPage: (page: number) => void;
  refresh: () => void;
} & (
  | { kind: "diagnostics"; checkins: number; observedName: string | null }
  | { kind: "inventory"; source: number; units: number }
);

function BeerName({
  beer,
  inventory,
}: {
  beer: CompletionBeer;
  inventory: boolean;
}) {
  const location = useLocation();
  const link = detailLink("beers", beer.id, location);
  return (
    <div>
      <Link
        className="content-link explorer-beer-link"
        {...link}
        to={link.to + (inventory ? "&inventory=true" : "")}
      >
        {beer.name}
      </Link>
      <div className="style-completion-secondary">
        {beer.brewery ?? "Brewery unavailable"}
      </div>
    </div>
  );
}

function BeerDetails(props: DetailProps) {
  const { kind, checksum, identity, total, page, onPage, refresh } = props;
  const query = new URLSearchParams({
    [kind === "diagnostics" ? "diagnostic" : "style_key"]: identity,
    catalogue_checksum: checksum,
    page: String(page),
    page_size: String(PAGE_SIZE),
  }).toString();
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<{
    query: string;
    attempt: number;
    data?: Awaited<ReturnType<typeof fetchCompletionBeers>>;
    error?: unknown;
  }>();
  useEffect(() => {
    const controller = new AbortController();
    fetchCompletionBeers(kind, query, controller.signal).then(
      (data) => {
        if (!controller.signal.aborted) setResult({ query, attempt, data });
      },
      (error: unknown) => {
        if (!controller.signal.aborted) setResult({ query, attempt, error });
      },
    );
    return () => controller.abort();
  }, [kind, query, attempt]);

  if (result?.query !== query || result.attempt !== attempt)
    return <p role="status">Loading beers…</p>;
  const { data, error } = result;
  const stale = error instanceof ApiError && error.status === 409;
  let rows: ReactNode[] | undefined;
  if (!stale && data?.total === total && data.catalogue_checksum === checksum) {
    if (
      props.kind === "diagnostics" &&
      "checkin_count" in data &&
      data.checkin_count === props.checkins &&
      data.observed_name === props.observedName
    ) {
      rows = data.items.map((beer) => (
        <li className="style-completion-row" key={beer.id}>
          <BeerName beer={beer} inventory={false} />
          <div>
            <div>{beer.observed_name ?? "Missing style metadata"}</div>
            <div>
              {beer.checkin_count} affected{" "}
              {beer.checkin_count === 1 ? "check-in" : "check-ins"}
            </div>
            <div>
              First {checkinDate(beer.first_checked_in_at, true)} · Last{" "}
              {checkinDate(beer.last_checked_in_at, true)}
            </div>
          </div>
        </li>
      ));
    } else if (
      props.kind === "inventory" &&
      "source_id" in data &&
      data.source_id === props.source &&
      data.unit_count === props.units
    ) {
      rows = data.items.map((beer) => (
        <li className="style-completion-row" key={beer.id}>
          <BeerName beer={beer} inventory />
          <div>
            <div>
              {beer.unit_count} {beer.unit_count === 1 ? "unit" : "units"}
            </div>
            <ul className="style-completion-detail-list">
              {beer.allocations.map(({ location, quantity }) => (
                <li key={location.id}>
                  {location.path} · {quantity}
                </li>
              ))}
              {beer.unallocated_units > 0 && (
                <li>Unallocated · {beer.unallocated_units}</li>
              )}
            </ul>
          </div>
        </li>
      ));
    }
  }

  if (stale || (data && !rows)) {
    return (
      <div role="status">
        <p>These details have changed since style completion was loaded.</p>
        <Button type="button" variant="secondary" onClick={refresh}>
          Refresh style completion
        </Button>
      </div>
    );
  }
  if (!rows) {
    return (
      <div role="alert">
        <p>Could not load beers.</p>
        <Button
          type="button"
          variant="secondary"
          onClick={() => setAttempt((value) => value + 1)}
        >
          Retry beer details
        </Button>
      </div>
    );
  }
  const totalPages = Math.ceil(total / PAGE_SIZE);
  return (
    <>
      {rows.length ? (
        <ul className="style-completion-detail-list">{rows}</ul>
      ) : (
        <p role="status">No beers on this page.</p>
      )}
      {totalPages > 1 && (
        <nav
          className="pagination explorer-pagination"
          aria-label="Completion beers pagination"
        >
          <Button
            type="button"
            variant="secondary"
            disabled={page <= 1}
            onClick={() => onPage(page - 1)}
          >
            Previous
          </Button>
          <span>
            Page {page} of {totalPages}
          </span>
          <Button
            type="button"
            variant="secondary"
            disabled={page >= totalPages}
            onClick={() => onPage(page + 1)}
          >
            Next
          </Button>
        </nav>
      )}
    </>
  );
}

type ViewProps = {
  data: AvailableCompletion;
  params: URLSearchParams;
  update: (key: string, value: string) => void;
  refresh: () => void;
};

// Each panel can restore one URL-validated identity and its page.
function expansion(
  params: URLSearchParams,
  key: "diagnostic" | "inventory_style",
  update: ViewProps["update"],
) {
  const value = params.get(key) ?? "";
  const pattern =
    key === "diagnostic"
      ? /^(?:unmapped|conflict|excluded|retired|missing_metadata|unclassified):(?:null|[1-9][0-9]{0,18})$/
      : /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
  const [identity, rawPage = "1", extra] =
    value.length <= 111 ? value.split("~") : [];
  const page = /^[1-9][0-9]{0,9}$/.test(rawPage) ? Number(rawPage) : 1;
  return {
    id:
      identity && identity.length <= 100 && !extra && pattern.test(identity)
        ? identity
        : "",
    page: (total: number) =>
      Math.max(1, Math.min(page, Math.ceil(total / PAGE_SIZE))),
    select: (id: string, page = 1) =>
      update(key, id && page > 1 ? `${id}~${page}` : id),
  };
}

function diagnosticIdentity(item: StyleDiagnostic) {
  return (
    item.diagnostic_id ?? `${item.kind}:${item.observed_style_id ?? "null"}`
  );
}

export function CompletionDiagnostics({
  data,
  params,
  update,
  refresh,
}: ViewProps) {
  const location = useLocation();
  const expanded = expansion(params, "diagnostic", update);
  const { diagnostics, catalogue } = data;
  const selection = diagnostics.some(
    (item) => diagnosticIdentity(item) === expanded.id,
  )
    ? expanded.id
    : "";
  const [panel, setPanel] = useState({ selection, open: Boolean(selection) });
  // A new observation can open the panel. Page and view changes keep its state.
  if (panel.selection !== selection) {
    setPanel({ selection, open: Boolean(selection) || panel.open });
  }

  return (
    <details
      className="ui-card ui-card--standard style-completion-diagnostics"
      open={panel.open}
      onToggle={(event) => {
        const open = event.currentTarget.open;
        setPanel((current) =>
          current.open === open ? current : { ...current, open },
        );
      }}
    >
      <summary>Style diagnostics ({diagnostics.length})</summary>
      {diagnostics.length ? (
        <ul>
          {diagnostics.map((item, index) => {
            const id = diagnosticIdentity(item);
            const open = expanded.id === id;
            const controls = `completion-diagnostic-${index}`;
            const beers = item.unique_beer_count;
            const count = item.checkin_count;
            return (
              <li key={id} className="style-completion-detail-item">
                <div className="style-completion-row">
                  <div>
                    <button
                      className="style-completion-disclosure"
                      type="button"
                      aria-expanded={open}
                      aria-controls={controls}
                      onClick={() => expanded.select(open ? "" : id)}
                    >
                      <span aria-hidden="true">{open ? "▾" : "▸"}</span>{" "}
                      <strong>{diagnosticLabels[item.kind]}</strong>
                      {item.observed_name && <> · {item.observed_name}</>}
                    </button>
                    {item.kind === "conflict" && (
                      <div>Matches {item.reference_keys.join(", ")}</div>
                    )}
                  </div>
                  <span>
                    {beers} {beers === 1 ? "beer" : "beers"} · {count}{" "}
                    {count === 1 ? "check-in" : "check-ins"}
                  </span>
                </div>
                <div id={controls} hidden={!open}>
                  {panel.open && open && (
                    <>
                      <Link
                        {...completionBeerListLink(
                          new URLSearchParams({ diagnostic: id }),
                          location,
                        )}
                      >
                        View affected beers in Beer Explorer
                      </Link>
                      <BeerDetails
                        key={id}
                        kind="diagnostics"
                        checksum={catalogue.checksum}
                        identity={id}
                        total={beers}
                        checkins={count}
                        observedName={item.observed_name}
                        page={expanded.page(beers)}
                        onPage={(page) => expanded.select(id, page)}
                        refresh={refresh}
                      />
                    </>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      ) : (
        <p>No style discrepancies in your check-ins.</p>
      )}
    </details>
  );
}

export function CompletionInventoryView({
  data,
  params,
  update,
  refresh,
}: ViewProps) {
  const { inventory, styles, catalogue } = data;
  const expanded = expansion(params, "inventory_style", update);
  const groups = new Map<
    string,
    { key: string; name: string; counts: InventoryCounts }[]
  >();
  if (inventory?.status === "known") {
    for (const style of styles) {
      const counts = inventoryCountsFor(inventory, style.key);
      if (style.completed || !counts) continue;
      const group = groups.get(style.family) ?? [];
      group.push({ key: style.key, name: style.name, counts });
      groups.set(style.family, group);
    }
  }
  return (
    <section
      className="style-completion-overview"
      aria-label="Missing styles in inventory"
    >
      <div className="ui-card ui-card--standard style-completion-overview">
        <h4>Missing styles in inventory</h4>
        {inventory?.status === "known" ? (
          <>
            <dl className="style-completion-metrics">
              <div>
                <dt>Missing styles represented</dt>
                <dd>{inventory.represented_styles.toLocaleString()}</dd>
              </div>
              <div>
                <dt>Confirmed unique beers</dt>
                <dd>{inventory.unique_beer_count.toLocaleString()}</dd>
              </div>
              <div>
                <dt>Confirmed inventory units</dt>
                <dd>{inventory.unit_count.toLocaleString()}</dd>
              </div>
            </dl>
            {!groups.size && (
              <p>No missing styles are represented in confirmed inventory.</p>
            )}
          </>
        ) : (
          <p>
            Inventory availability is unknown without an authoritative inventory
            source.
          </p>
        )}
        <Link to="/inventory">Open Inventory</Link>
      </div>
      {[...groups].map(([family, rows]) => (
        <section
          key={family}
          className="ui-card ui-card--standard style-completion-family"
        >
          <h4>{family}</h4>
          <ul>
            {rows.map(({ key, name, counts }) => {
              const open = expanded.id === key;
              const controls = `completion-inventory-style-${key}`;
              return (
                <li key={key} className="style-completion-detail-item">
                  <div className="style-completion-row">
                    <button
                      className="style-completion-disclosure"
                      type="button"
                      aria-expanded={open}
                      aria-controls={controls}
                      onClick={() => expanded.select(open ? "" : key)}
                    >
                      <span aria-hidden="true">{open ? "▾" : "▸"}</span> {name}
                    </button>
                    <span>{inventoryCountLabel(counts)}</span>
                  </div>
                  <div id={controls} hidden={!open}>
                    {open && inventory?.source_id != null && (
                      <BeerDetails
                        key={key}
                        kind="inventory"
                        checksum={catalogue.checksum}
                        identity={key}
                        total={counts.unique_beer_count}
                        source={inventory.source_id}
                        units={counts.unit_count}
                        page={expanded.page(counts.unique_beer_count)}
                        onPage={(page) => expanded.select(key, page)}
                        refresh={refresh}
                      />
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        </section>
      ))}
    </section>
  );
}
