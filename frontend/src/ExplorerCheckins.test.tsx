import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import {
  type Location,
  Link,
  MemoryRouter,
  Route,
  Routes,
  useLocation,
  useNavigate,
} from "react-router-dom";
import { afterEach, expect, test, vi } from "vitest";
import {
  checkinBeer,
  checkinRecords,
  checkinResults,
  longComment,
} from "../responsive-tests/checkin-explorer-fixtures";
import ExplorerCheckins from "./pages/ExplorerCheckins";
import ExplorerLayout from "./pages/ExplorerLayout";
import { fetchCheckinResults } from "./api/checkinExplorer";
import {
  readCheckinUrl,
  drilldownLink,
  type DrilldownSelection,
} from "./utils/checkinDrilldown";
import {
  CHECKIN_EXPLORER_PATH,
  checkinDate,
  detailBackState,
  detailReturn,
} from "./utils/explorer";
import { readFileSync } from "node:fs";

const base = CHECKIN_EXPLORER_PATH;
const selection: DrilldownSelection = {
  source: "analytics",
  label: "December repeats",
  scope: {
    end: "2025-12-31",
    rating_min: "0",
    rating_max: "2.50",
    rating_max_exclusive: "true",
  },
  metric: "repeats",
  range: "cumulative",
  view: "beers",
  returnTo: "/analytics?period=custom&start=2025-12-01&zoom=month%3A2025-12",
};

test("uses a readable filter error when validation details are malformed", async () => {
  vi.stubGlobal(
    "fetch",
    vi
      .fn()
      .mockResolvedValue(
        Response.json(
          { detail: [{ loc: {}, msg: "Value error, Dates are reversed." }] },
          { status: 422 },
        ),
      ),
  );
  await expect(
    fetchCheckinResults("", new AbortController().signal),
  ).rejects.toMatchObject({ status: 422, message: "Dates are reversed." });
});

function RoutesState() {
  const location: Location<unknown> = useLocation();
  const navigate = useNavigate();
  return (
    <>
      <output aria-label="URL">{location.pathname + location.search}</output>
      <button onClick={() => navigate(-1)}>Browser back</button>
      <button onClick={() => navigate(1)}>Browser forward</button>
    </>
  );
}
function BeerDetail() {
  const location: Location<unknown> = useLocation();
  const to = detailReturn(
    new URLSearchParams(location.search),
    location.state,
    "/explore/beers",
  );
  return (
    <Link to={to} state={detailBackState(location.state)}>
      Back to filtered check-ins
    </Link>
  );
}
function show(path = base, previous?: string) {
  return render(
    <MemoryRouter initialEntries={previous ? [previous, path] : [path]}>
      <Routes>
        <Route path="/analytics" element={<p>Analytics origin</p>} />
        <Route path="/explore" element={<ExplorerLayout />}>
          <Route path="beers" element={<p>Beer catalogue</p>} />
          <Route path="beers/:id" element={<BeerDetail />} />
          <Route path="checkins" element={<ExplorerCheckins />} />
        </Route>
      </Routes>
      <RoutesState />
    </MemoryRouter>,
  );
}

const optionFixtures = {
  beers: [
    { id: checkinBeer.id, name: checkinBeer.name },
    { id: 2, name: "Apricot Saison" },
  ],
  breweries: [checkinBeer.brewery],
  styles: [checkinBeer.style],
};

function stubResults(
  respond?: (
    query: URLSearchParams,
    signal: AbortSignal,
  ) => Response | Promise<Response>,
  options?: (
    target: URL,
    signal: AbortSignal,
  ) => Response | Promise<Response> | undefined,
) {
  const requests = vi.fn((url: string, init: RequestInit) => {
    const target = new URL(url, "http://localhost");
    if (target.pathname.startsWith("/api/v1/explore/filter-options/")) {
      const result = options?.(target, init.signal!);
      if (result) return Promise.resolve(result);
      const dimension = target.pathname
        .split("/")
        .at(-1) as keyof typeof optionFixtures;
      const selected = target.searchParams.get("selected_id");
      return Promise.resolve(
        Response.json({
          items: optionFixtures[dimension].filter(
            (option) => !selected || String(option.id) === selected,
          ),
          has_more: false,
        }),
      );
    }
    expect(target.pathname).toBe("/api/v1/explore/checkins");
    return Promise.resolve(
      respond?.(target.searchParams, init.signal!) ??
        Response.json(checkinResults(target.searchParams)),
    );
  });
  vi.stubGlobal("fetch", requests);
  return requests;
}
const currentUrl = () =>
  new URL(screen.getByLabelText("URL").textContent, "http://localhost");
const choose = (label: string, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
const open = (label: string) =>
  fireEvent.click(screen.getByText(label, { selector: "summary" }));
const click = (name: string) =>
  fireEvent.click(screen.getByRole("button", { name }));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

test.each([
  [undefined, "Europe/Amsterdam", "2026-07-12", "6", "0"],
  ["UTC", "UTC", "2026-07-11", "5", "22"],
  ["America/New_York", "America/New_York", "2026-07-11", "5", "18"],
])(
  "uses the reporting timezone %s for rows and scoped beer timestamps",
  async (timezone, displayZone, day, weekday, hour) => {
    const first = "2026-07-11T22:15:00+00:00";
    const last = "2026-07-11T22:45:00+00:00";
    const format = new Intl.DateTimeFormat(undefined, {
      timeZone: displayZone,
      dateStyle: "medium",
      timeStyle: "short",
    });
    const filters = new URLSearchParams({
      start: day,
      end: day,
      weekday,
      hour,
    });
    if (timezone) filters.set("timezone", timezone);
    stubResults((query) => {
      for (const [key, value] of filters) expect(query.get(key)).toBe(value);
      expect(query.get("timezone")).toBe(timezone ?? null);
      const results = checkinResults(query);
      return Response.json({
        ...results,
        items:
          results.view === "checkins"
            ? [{ ...checkinRecords[0], occurred_at_utc: first }]
            : [
                {
                  ...results.items[0],
                  first_checked_in_at: first,
                  last_checked_in_at: last,
                },
              ],
      });
    });
    show(`${base}?${filters}`);
    expect(
      screen.getByText(`Reporting timezone · ${displayZone}.`, {
        exact: false,
      }),
    ).toBeInTheDocument();
    expect(
      await screen.findByText(format.format(new Date(first)), {
        selector: "time",
      }),
    ).toHaveAttribute("datetime", first);
    if (!timezone)
      expect(checkinDate(first, true)).toBe(format.format(new Date(first)));
    fireEvent.click(screen.getByRole("link", { name: "Matching beers" }));
    expect(
      await screen.findByText(format.format(new Date(first)), {
        selector: "dd",
      }),
    ).toBeInTheDocument();
    expect(
      screen.getByText(format.format(new Date(last)), { selector: "dd" }),
    ).toBeInTheDocument();
  },
);

test("serializes exact cumulative drill-down boundaries with an independent representation and safe return", () => {
  const url = new URL(drilldownLink(selection), "http://localhost");
  const parsed = readCheckinUrl(url.searchParams);
  expect(url.pathname).toBe(base);
  expect(parsed.error).toBeNull();
  expect(parsed.view).toBe("beers");
  expect(parsed.scope).toEqual({ ...selection.scope, activity: "repeats" });
  expect(parsed.scope.start).toBeUndefined();
  expect(parsed.drilldown).toMatchObject({ ...selection, scope: parsed.scope });
  for (const unsafe of [
    "//evil.test/analytics",
    "https://evil.test/",
    "/imports",
    "/analytics#zoom",
    "/analytics?returnTo=%2Fanalytics",
  ]) {
    expect(() => drilldownLink({ ...selection, returnTo: unsafe })).toThrow(
      "Invalid drill-down origin",
    );
    url.searchParams.set("from", unsafe);
    expect(readCheckinUrl(url.searchParams).drilldown).toBeNull();
  }
  expect(
    readCheckinUrl(new URLSearchParams("beer_id=1&beer_id=2")).error,
  ).toMatch(/one value/);
  expect(
    readCheckinUrl(new URLSearchParams("page=0&page_size=101")).error,
  ).toMatch(/page/);
});

test("browses individual rows and preserves filters through sorting, pagination, and history", async () => {
  stubResults();
  show("/explore/beers");
  const sections = screen.getByRole("navigation", {
    name: "Explorer sections",
  });
  fireEvent.click(within(sections).getByRole("link", { name: "Check-ins" }));
  expect(
    within(sections).getByRole("link", { name: "Check-ins" }),
  ).toHaveAttribute("aria-current", "page");
  const summary = await screen.findByRole("region", {
    name: "Filtered check-in summary",
  });
  expect(within(summary).getByText("28")).toBeVisible();
  expect(within(summary).getByText("0.00")).toBeVisible();
  const listing = screen.getByRole("list", { name: "Matching check-ins" });
  expect(within(listing).getAllByRole("listitem")).toHaveLength(25);
  expect(
    within(listing).getAllByText("Venue unavailable").length,
  ).toBeGreaterThan(0);
  expect(within(listing).getAllByText("Not rated").length).toBeGreaterThan(0);
  const first = within(listing).getAllByRole("listitem")[0];
  expect(within(first).queryByText(longComment)).not.toBeInTheDocument();
  fireEvent.click(
    within(first).getByText("Check-in details", {
      exact: false,
      selector: "summary",
    }),
  );
  expect(within(first).getByText(longComment)).toBeVisible();
  expect(within(first).getByText("Local bottle shop")).toBeVisible();
  expect(
    within(first).getByRole("link", { name: /original check-in/ }),
  ).toHaveAttribute("href", checkinRecords[0].untappd_url);

  click("Next");
  expect(await screen.findByText("Page 2 of 2")).toBeVisible();
  expect(currentUrl().searchParams.get("page")).toBe("2");
  choose("Sort by", "oldest");
  expect(await screen.findByText("Page 1 of 2")).toBeVisible();
  expect(currentUrl().searchParams.get("page")).toBeNull();
  click("Browser back");
  expect(await screen.findByText("Page 2 of 2")).toBeVisible();
  click("Browser forward");
  expect(await screen.findByText("Page 1 of 2")).toBeVisible();
});

test("applies and removes direct and looked-up filters", async () => {
  const calls = stubResults();
  show(`${base}?beer_id=1&page_size=10&page=2`);
  await screen.findByText("Page 2 of 2");
  click("Remove Beer filter");
  await screen.findByText("Page 1 of 3");
  open("More check-in filters");
  for (const [group, min, max] of [
    ["Individual rating", "Minimum rating", "Maximum rating"],
    ["Beer ABV", "Minimum ABV", "Maximum ABV"],
  ]) {
    const fields = screen.getByRole("group", { name: group });
    const first = within(fields).getByLabelText(min);
    const last = within(fields).getByLabelText(max);
    expect(first.closest(".ui-form-stack")).toBe(
      last.closest(".ui-form-stack"),
    );
    expect(first.closest(".ui-form-stack")).toBeInTheDocument();
    expect(last).toHaveAttribute("type", "number");
  }
  open("Observed style");
  const style = await screen.findByRole("combobox", { name: "Observed style" });
  fireEvent.change(style, { target: { value: "7" } });
  click("Apply filters");
  expect(await screen.findByText("Page 1 of 2")).toBeVisible();
  expect(currentUrl().searchParams.get("style_id")).toBe("7");
  expect(
    calls.mock.calls.some(([url]) => url.includes("filter-options/styles")),
  ).toBe(true);
  expect(
    screen.getByRole("button", { name: "Remove Observed style filter" }),
  ).toHaveTextContent(checkinBeer.style.name);
  click("Clear all filters");
  expect(currentUrl().search).toBe("?page_size=10");
});

test("returns from Beer Detail to a scoped drill-down and back to the exact Analytics URL", async () => {
  stubResults();
  const path = drilldownLink(selection);
  show(path);
  const list = await screen.findByRole("list", { name: "Matching beers" });
  expect(within(list).getAllByText("Scoped average rating")).toHaveLength(2);
  expect(
    screen.getByText(/Beer Detail shows your lifetime history/),
  ).toBeVisible();
  fireEvent.click(within(list).getByRole("link", { name: checkinBeer.name }));
  const back = screen.getByRole("link", { name: "Back to filtered check-ins" });
  expect(back).toHaveAttribute("href", path);
  fireEvent.click(back);
  expect(
    await screen.findByRole("list", { name: "Matching beers" }),
  ).toBeVisible();
  fireEvent.click(screen.getByRole("link", { name: "Matching check-ins" }));
  await screen.findByRole("list", { name: "Matching check-ins" });
  expect(currentUrl().searchParams.get("activity")).toBe("repeats");
  fireEvent.click(screen.getByRole("link", { name: /Back to Analytics/ }));
  expect(screen.getByText("Analytics origin")).toBeVisible();
  expect(currentUrl().pathname + currentUrl().search).toBe(selection.returnTo);
});

test("recovers from invalid URLs and failed requests and shows an empty population", async () => {
  let request = 0;
  const calls = stubResults((params) => {
    request++;
    return request === 1
      ? new Response(null, { status: 503 })
      : Response.json(checkinResults(params));
  });
  show(`${base}?page_size=1000`);
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "Invalid page or page size",
  );
  expect(calls).not.toHaveBeenCalled();
  click("Reset check-in URL");
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "temporarily unavailable",
  );
  click("Retry check-in results");
  await screen.findByRole("list", { name: "Matching check-ins" });
  choose("Search beer and brewery names", "Not in the list");
  click("Apply filters");
  expect(
    await screen.findByText("No check-ins match these filters."),
  ).toBeVisible();
  expect(
    within(
      screen.getByRole("region", { name: "Filtered check-in summary" }),
    ).getByText("Unavailable"),
  ).toBeVisible();
});

test("cancels obsolete results and ignores a late response", async () => {
  let signal: AbortSignal | undefined;
  let finish: ((response: Response) => void) | undefined;
  stubResults((params, requested) => {
    if (!params.has("search")) {
      signal = requested;
      return new Promise((resolve) => {
        finish = resolve;
      });
    }
    return Response.json(checkinResults(params));
  });
  show();
  expect(screen.getByText("Loading check-in results…")).toBeVisible();
  choose("Search beer and brewery names", "Apricot");
  click("Apply filters");
  await screen.findByRole("list", { name: "Matching check-ins" });
  expect(signal?.aborted).toBe(true);
  await act(async () => finish?.(Response.json(checkinResults())));
  await waitFor(() =>
    expect(
      screen.queryByRole("link", { name: checkinBeer.name }),
    ).not.toBeInTheDocument(),
  );
});

test("uses a separate native visited color and scopes shared navigation and focus styles", () => {
  const linkStyles = readFileSync("src/styles/links.css", "utf8");
  expect(linkStyles).toMatch(
    /:visited\s*\{\s*color: var\(--color-link-visited\);\s*\}/,
  );
  expect(linkStyles).toMatch(/:link\s*\{\s*color: var\(--color-link\)/);
  expect(linkStyles).toMatch(/a:not\(\[class\], \[role\]\)/);
  expect(linkStyles).toMatch(
    /\.section-nav a\[aria-current="page"\][^}]+--color-nav-current/,
  );
  expect(linkStyles).toMatch(/:focus-visible[^}]+--color-focus/);
  expect(linkStyles).toMatch(
    /\.return-link:any-link\s*\{[^}]+--color-nav-inactive/,
  );
  expect(linkStyles).toMatch(/\.return-link:focus-visible,[^}]+--color-focus/);
  const visited = linkStyles.match(/[^{}]+:visited\s*\{[^}]+\}/g) ?? [];
  expect(visited).toHaveLength(1);
  expect(visited[0]).toContain("a.content-link");
  const shellStyles = readFileSync("src/styles/components.css", "utf8");
  expect(shellStyles).toContain(
    '.app-header nav a:not([aria-current="page"]):hover',
  );
  expect(shellStyles).not.toContain(":visited");
});

test("uses distinct content link colors with AA contrast on light and dark surfaces", () => {
  const tokens = readFileSync("src/styles/tokens.css", "utf8");
  const luminance = (hex: string) =>
    [0, 2, 4].reduce((sum, index, channel) => {
      const value = Number.parseInt(hex.slice(index, index + 2), 16) / 255;
      const linear =
        value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
      return sum + linear * [0.2126, 0.7152, 0.0722][channel];
    }, 0);

  for (const sheet of tokens.split("@media (prefers-color-scheme: dark)")) {
    const colors = new Map(
      Array.from(
        sheet.matchAll(/--color-([\w-]+):\s*#([0-9a-f]{6});/g),
        ([, key, color]) => [key, color],
      ),
    );
    expect(colors.get("link")).not.toBe(colors.get("link-visited"));
    for (const name of [
      "link",
      "link-visited",
      "link-hover",
      "link-pressed",
      "nav-current",
      "nav-inactive",
    ]) {
      for (const surface of [
        "canvas",
        "surface",
        "surface-raised",
        "surface-muted",
        "surface-hover",
        "surface-error",
      ]) {
        const [lighter, darker] = [
          luminance(colors.get(name)!),
          luminance(colors.get(surface)!),
        ].sort((a, b) => b - a);
        expect(
          (lighter + 0.05) / (darker + 0.05),
          `${name} on ${surface}`,
        ).toBeGreaterThanOrEqual(4.5);
      }
    }
  }
});

const modified = "Current filters differ from the original selection.";
const chip = (label: string) =>
  screen.getByRole("button", { name: `Remove ${label} filter` });
const backToAnalytics = () =>
  screen.getByRole("link", { name: /Back to Analytics/ });

test("compares normalized population predicates and safely handles older and malformed origins", () => {
  const url = new URL(
    drilldownLink({
      ...selection,
      scope: {
        ...selection.scope,
        search: "Midnight",
        timezone: "Europe/Amsterdam",
      },
    }),
    "http://localhost",
  );
  const original = url.searchParams.get("original");
  url.searchParams.delete("timezone");
  url.searchParams.delete("rating_min");
  url.searchParams.append("rating_min", "0e0");
  url.searchParams.set("rating_max", "2.5");
  url.searchParams.set("rating_min_exclusive", "false");
  url.searchParams.set("search", " midnight ");
  url.searchParams.set("sort", "oldest");
  expect(readCheckinUrl(url.searchParams).populationModified).toBe(false);
  url.searchParams.delete("rating_max_exclusive");
  expect(readCheckinUrl(url.searchParams).populationModified).toBe(true);
  url.searchParams.set("rating_max_exclusive", "true");
  url.searchParams.set("end", "2026-01-01");
  expect(readCheckinUrl(url.searchParams).populationModified).toBe(true);
  url.searchParams.set("end", "2025-12-31");
  url.searchParams.set("activity", "all");
  expect(readCheckinUrl(url.searchParams).populationModified).toBe(true);
  url.searchParams.delete("original");
  expect(readCheckinUrl(url.searchParams).drilldown?.scope).toBeNull();
  for (const bad of [
    `${original}&view=beers`,
    "beer_id=1&beer_id=2",
    "start=invalid",
    "rating_min=4&rating_max=1",
    "search=" + "a".repeat(4500),
  ]) {
    url.searchParams.set("original", bad);
    const parsed = readCheckinUrl(url.searchParams);
    expect(parsed.populationModified).toBeNull();
    expect(parsed.drilldown?.returnTo).toBe(selection.returnTo);
  }
  url.searchParams.set("from", "//evil.test/");
  expect(readCheckinUrl(url.searchParams).drilldown).toBeNull();
});

test("tracks population edits and restores the original context through history, reload and Beer Detail", async () => {
  const requests = stubResults();
  const path = drilldownLink({
    ...selection,
    scope: { ...selection.scope, beer_id: "1" },
    view: "checkins",
  });
  const view = show(path);
  expect(
    await screen.findByText(/Original cumulative selection · December repeats/),
  ).toBeVisible();
  expect(screen.queryByText(modified)).not.toBeInTheDocument();
  choose("Results per page", "10");
  await screen.findByText("Page 1 of 2");
  click("Next");
  await screen.findByText("Page 2 of 2");
  choose("Sort by", "oldest");
  await screen.findByText("Page 1 of 2");
  const row = within(
    screen.getByRole("list", { name: "Matching check-ins" }),
  ).getAllByRole("listitem")[0];
  fireEvent.click(row.querySelector("summary")!);
  expect(within(row).getByText(longComment)).toBeVisible();
  fireEvent.click(screen.getByRole("link", { name: "Matching beers" }));
  await screen.findByRole("list", { name: "Matching beers" });
  expect(screen.queryByText(modified)).not.toBeInTheDocument();

  choose("Search beer and brewery names", "Midnight");
  click("Apply filters");
  expect(screen.getByText(modified)).toBeVisible();
  const modifiedUrl = currentUrl().pathname + currentUrl().search;
  click("Remove Beer or brewery filter");
  expect(screen.queryByText(modified)).not.toBeInTheDocument();
  click("Browser back");
  expect(screen.getByText(modified)).toBeVisible();
  click("Browser forward");
  expect(screen.queryByText(modified)).not.toBeInTheDocument();
  click("Remove Beer filter");
  expect(screen.getByText(modified)).toBeVisible();
  click("Browser back");
  expect(screen.queryByText(modified)).not.toBeInTheDocument();
  click("Clear all filters");
  expect(screen.getByText(modified)).toBeVisible();
  expect(backToAnalytics()).toHaveAttribute("href", selection.returnTo);
  click("Browser back");
  expect(screen.queryByText(modified)).not.toBeInTheDocument();

  view.unmount();
  show(modifiedUrl);
  const list = await screen.findByRole("list", { name: "Matching beers" });
  expect(screen.getByText(modified)).toBeVisible();
  await waitFor(() => expect(chip("Beer")).toHaveTextContent(checkinBeer.name));
  fireEvent.click(within(list).getByRole("link", { name: checkinBeer.name }));
  const back = screen.getByRole("link", { name: "Back to filtered check-ins" });
  expect(back).toHaveAttribute("href", modifiedUrl);
  fireEvent.click(back);
  expect(await screen.findByText(modified)).toBeVisible();
  await waitFor(() => expect(chip("Beer")).toHaveTextContent(checkinBeer.name));
  expect(backToAnalytics()).toHaveAttribute("href", selection.returnTo);
  for (const [url] of requests.mock.calls.filter(([url]) =>
    url.includes("/checkins?"),
  )) {
    expect(new URL(url, "http://localhost").searchParams.has("original")).toBe(
      false,
    );
  }
});

test("resolves all URL-selected entity names and keeps full picker lists lazy", async () => {
  const calls = stubResults(undefined, (target) => {
    if (
      target.pathname.endsWith("/styles") &&
      !target.searchParams.has("selected_id")
    )
      return Response.json({ items: [], has_more: false });
  });
  const selectedRequests = () =>
    calls.mock.calls.filter(([url]) => url.includes("selected_id="));
  const path = `${base}?beer_id=1&brewery_id=3&style_id=7&page_size=10`;
  show(path);
  await waitFor(() => {
    expect(chip("Beer")).toHaveTextContent(checkinBeer.name);
    expect(chip("Brewery")).toHaveTextContent(checkinBeer.brewery.name);
    expect(chip("Observed style")).toHaveTextContent(checkinBeer.style.name);
  });
  expect(selectedRequests()).toHaveLength(3);
  expect(
    calls.mock.calls.filter(([url]) => url.includes("/filter-options/")),
  ).toHaveLength(3);
  click("Next");
  await screen.findByText("Page 2 of 2");
  choose("Sort by", "oldest");
  await screen.findByText("Page 1 of 2");
  expect(selectedRequests()).toHaveLength(3);
  open("More check-in filters");
  for (const [label, name] of [
    ["Beer", checkinBeer.name],
    ["Brewery", checkinBeer.brewery.name],
    ["Observed style", checkinBeer.style.name],
  ]) {
    expect(
      screen
        .getByText(`${label}: ${name}`, { selector: "summary" })
        .closest("details"),
    ).not.toHaveAttribute("open");
  }
  open(`Observed style: ${checkinBeer.style.name}`);
  const picker = await screen.findByRole("combobox", {
    name: "Observed style",
  });
  expect(picker).toHaveValue("7");
  expect(
    within(picker).getByRole("option", { name: checkinBeer.style.name }),
  ).toBeVisible();
  expect(
    calls.mock.calls.filter(([url]) => url.includes("/filter-options/")),
  ).toHaveLength(4);
  click("Remove Observed style filter");
  expect(
    screen.queryByRole("button", { name: "Remove Observed style filter" }),
  ).not.toBeInTheDocument();
  expect(chip("Beer")).toHaveTextContent(checkinBeer.name);
  expect(selectedRequests()).toHaveLength(3);
});

test("cancels selected-ID lookups on history changes and ignores late names", async () => {
  let obsolete: AbortSignal | undefined;
  let finish: ((response: Response) => void) | undefined;
  const calls = stubResults(undefined, (target, signal) => {
    if (target.searchParams.get("selected_id") === "1") {
      obsolete = signal;
      return new Promise((resolve) => {
        finish = resolve;
      });
    }
  });
  show(`${base}?beer_id=1`, `${base}?beer_id=2`);
  expect(chip("Beer")).toHaveTextContent("Beer #1");
  click("Browser back");
  await waitFor(() => expect(chip("Beer")).toHaveTextContent("Apricot Saison"));
  expect(obsolete?.aborted).toBe(true);
  await act(async () =>
    finish?.(
      Response.json({
        items: [{ id: 1, name: "Obsolete name" }],
        has_more: false,
      }),
    ),
  );
  expect(chip("Beer")).toHaveTextContent("Apricot Saison");
  expect(
    screen.queryByText("Obsolete name", { exact: false }),
  ).not.toBeInTheDocument();
  click("Browser forward");
  expect(chip("Beer")).toHaveTextContent("Beer #1");
  expect(
    calls.mock.calls.filter(([url]) => url.includes("selected_id=")),
  ).toHaveLength(3);
  click("Remove Beer filter");
  expect(obsolete?.aborted).toBe(true);
  expect(currentUrl().searchParams.has("beer_id")).toBe(false);
});

test("keeps unavailable entity filters removable without blocking results", async () => {
  stubResults(undefined, (target) => {
    if (target.pathname.endsWith("/breweries"))
      return new Response(null, { status: 503 });
  });
  show(`${base}?beer_id=900&brewery_id=901`);
  await screen.findByText("No check-ins match these filters.");
  await waitFor(() => {
    expect(chip("Beer")).toHaveTextContent("Beer #900 (name unavailable)");
    expect(chip("Brewery")).toHaveTextContent(
      "Brewery #901 (name unavailable)",
    );
  });
  expect(currentUrl().searchParams.get("beer_id")).toBe("900");
  expect(currentUrl().searchParams.get("brewery_id")).toBe("901");
  click("Remove Brewery filter");
  expect(currentUrl().searchParams.get("brewery_id")).toBeNull();
  expect(chip("Beer")).toHaveTextContent("Beer #900 (name unavailable)");
});

test("restores and independently edits Monday and midnight filters with original scope tracking", async () => {
  const request = stubResults();
  show(
    drilldownLink({
      ...selection,
      scope: { weekday: 0, hour: 0 },
      metric: "checkins",
      range: "period",
      view: "checkins",
    }),
  );
  const monday = await screen.findByRole("button", {
    name: "Remove Weekday filter",
  });
  expect(monday).toHaveTextContent("Monday");
  const midnight = screen.getByRole("button", {
    name: "Remove Local hour filter",
  });
  expect(midnight).toHaveTextContent("00:00–01:00");
  expect(readCheckinUrl(currentUrl().searchParams).populationModified).toBe(
    false,
  );
  fireEvent.click(monday);
  expect(currentUrl().searchParams.get("hour")).toBe("0");
  expect(currentUrl().searchParams.has("weekday")).toBe(false);
  fireEvent.click(
    screen.getByRole("button", { name: "Remove Local hour filter" }),
  );
  expect(readCheckinUrl(currentUrl().searchParams).populationModified).toBe(
    true,
  );

  open("More check-in filters");
  choose("Weekday", "0");
  choose("Local hour", "0");
  fireEvent.click(screen.getByRole("button", { name: "Apply filters" }));
  await waitFor(() =>
    expect(String(request.mock.lastCall?.[0])).toContain("weekday=0&hour=0"),
  );
  expect(readCheckinUrl(currentUrl().searchParams).populationModified).toBe(
    false,
  );
});
