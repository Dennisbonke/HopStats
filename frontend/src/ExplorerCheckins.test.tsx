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
import {
  readCheckinUrl,
  drilldownLink,
  type DrilldownSelection,
} from "./utils/checkinDrilldown";
import {
  CHECKIN_EXPLORER_PATH,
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

function RoutesState() {
  const location = useLocation();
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
  const location = useLocation();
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
function show(path = base) {
  return render(
    <MemoryRouter initialEntries={[path]}>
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

function stubResults(
  respond?: (
    query: URLSearchParams,
    signal: AbortSignal,
  ) => Response | Promise<Response>,
) {
  const requests = vi.fn((url: string, init: RequestInit) => {
    const target = new URL(url, "http://localhost");
    if (target.pathname === "/api/v1/explore/filter-options/styles")
      return Promise.resolve(
        Response.json({ items: [checkinBeer.style], has_more: false }),
      );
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
  new URL(screen.getByLabelText("URL").textContent!, "http://localhost");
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
