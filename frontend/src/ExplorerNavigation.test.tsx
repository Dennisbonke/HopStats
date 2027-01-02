import { fetchExploreBeers } from "./api/explore";
import { fetchInputUrl } from "./testUtils";
import { DrilldownLink } from "./components/Drilldown";
import ExplorerCheckins from "./pages/ExplorerCheckins";
import { drilldownLink } from "./utils/checkinDrilldown";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import {
  MemoryRouter,
  Route,
  Routes,
  useLocation,
  useNavigate,
} from "react-router-dom";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import ExplorerStyles from "./pages/ExplorerStyles";
import ExplorerBeers from "./pages/ExplorerBeers";
import ExplorerBreweries from "./pages/ExplorerBreweries";
import ExplorerStyleDetail from "./pages/ExplorerStyleDetail";
import ExplorerBeerDetail from "./pages/ExplorerBeerDetail";
import ExplorerBreweryDetail from "./pages/ExplorerBreweryDetail";
import {
  style,
  styleDetail,
  styledBeer,
  brewery,
  breweryDetail,
} from "../responsive-tests/style-fixtures";
import { detailLink, detailReturn, detailBackState } from "./utils/explorer";
import { asRecord } from "./utils/unknown";
vi.mock("./components/BreweryRatingChart", () => ({
  default: () => <p>Distribution</p>,
}));
vi.mock("./components/BeerRatingChart", () => ({
  default: () => <p>History</p>,
}));
vi.mock("./api/explore", async (original) => ({
  ...(await original<typeof import("./api/explore")>()),
  fetchExploreStyles: async () => ({
    items: [style],
    page: 2,
    page_size: 25,
    total: 26,
    total_pages: 2,
  }),
  fetchExploreBreweries: async () => ({
    items: [brewery],
    page: 2,
    page_size: 25,
    total: 26,
    total_pages: 2,
  }),
  fetchExploreBeers: vi.fn(async (params: URLSearchParams) => ({
    items: [styledBeer],
    page: Number(params.get("page") ?? 1),
    page_size: 25,
    total: 26,
    total_pages: 2,
  })),
  fetchStyleDetail: async () => styleDetail,
  fetchBreweryDetail: async () => breweryDetail,
  fetchBeerDetail: async () => styledBeer,
  fetchBeerHistory: async () => ({
    items: [],
    page: 1,
    page_size: 25,
    total: 0,
    total_pages: 0,
  }),
  fetchExploreBounds: async () => ({ abv_max: 20 }),
  fetchStyleBounds: async () => ({ abv_max: 10 }),
  fetchExploreOptions: async (category: string) => ({
    items: category === "styles" ? [style] : [brewery],
    has_more: false,
  }),
  fetchBreweryCountries: async () => ({
    items: ["Netherlands"],
    unknown_available: false,
    has_more: false,
  }),
}));
function State() {
  const location = useLocation();
  return (
    <output aria-label="navigation state">{JSON.stringify(location)}</output>
  );
}
beforeEach(() => {
  vi.stubGlobal(
    "matchMedia",
    vi.fn(() => ({
      matches: false,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    })),
  );
  vi.stubGlobal("scrollTo", vi.fn());
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
test.each([
  ["styles", "beers"],
  ["styles", "breweries"],
  ["beers", "styles"],
  ["breweries", "styles"],
  ["beers", "breweries"],
] as const)(
  "%s catalogue via detail to %s retains the original return identity",
  async (origin, destination) => {
    const url = `/explore/${origin}?search=IPA&sort=rating_desc&page=2&rating_min=0`;
    render(
      <MemoryRouter initialEntries={[url]}>
        <Routes>
          <Route path="/explore/styles" element={<ExplorerStyles />} />
          <Route path="/explore/beers" element={<ExplorerBeers />} />
          <Route path="/explore/breweries" element={<ExplorerBreweries />} />
          <Route
            path="/explore/styles/:styleId"
            element={<ExplorerStyleDetail />}
          />
          <Route
            path="/explore/beers/:beerId"
            element={<ExplorerBeerDetail />}
          />
          <Route
            path="/explore/breweries/:breweryId"
            element={<ExplorerBreweryDetail />}
          />
        </Routes>
        <State />
      </MemoryRouter>,
    );
    const name =
      origin === "styles"
        ? style.name
        : origin === "beers"
          ? styledBeer.name
          : brewery.name;
    fireEvent.click((await screen.findAllByRole("link", { name }))[0]);
    await screen.findByRole("heading", { level: 1, name });
    const ownNavigation = screen.getByRole("navigation", {
      name: "Detail navigation",
    });
    expect(within(ownNavigation).getAllByRole("link")).toHaveLength(1);
    expect(within(ownNavigation).getByRole("link")).toHaveAttribute(
      "href",
      url,
    );
    const navigationSnapshot = () =>
      asRecord(
        JSON.parse(screen.getByLabelText("navigation state").textContent),
      );
    const navigationState = () => asRecord(navigationSnapshot()?.state);
    const originalKey = navigationState()?.explorerEntryKey;
    expect(originalKey).toEqual(expect.any(String));
    const crossName =
      destination === "beers"
        ? styledBeer.name
        : destination === "breweries"
          ? origin === "beers"
            ? brewery.name
            : `${brewery.name}: 2 unique beers`
          : origin === "beers"
            ? style.name
            : `${style.name}: 2 unique beers`;
    fireEvent.click(screen.getByRole("link", { name: crossName }));
    await screen.findByRole("heading", {
      level: 1,
      name:
        destination === "styles"
          ? style.name
          : destination === "beers"
            ? styledBeer.name
            : brewery.name,
    });
    expect(navigationState()?.explorerEntryKey).toBe(originalKey);
    const navigation = screen.getByRole("navigation", {
      name: "Detail navigation",
    });
    const links = within(navigation).getAllByRole("link");
    expect(links).toHaveLength(2);
    expect(links[0]).toHaveAttribute(
      "href",
      expect.stringContaining(`/explore/${origin}/`),
    );
    expect(links[1]).toHaveAttribute("href", `/explore/${destination}`);
    fireEvent.click(
      screen.getByRole("link", { name: /← Back to (style|beer|brewery)$/ }),
    );
    await screen.findByRole("heading", { level: 1, name });
    const back = screen.getByRole("link", {
      name: /← Back to (styles|Beer Explorer|breweries)$/,
    });
    expect(back).toHaveAttribute("href", url);
    fireEvent.click(back);
    await waitFor(() =>
      expect(navigationSnapshot()?.pathname).toBe(`/explore/${origin}`),
    );
    expect(navigationState()?.explorerReturnKey).toBe(originalKey);
  },
);
test("detail trail stays flat and bounded and rejects external return destinations", () => {
  let location = {
    pathname: "/explore/styles/3",
    search: "?returnTo=%2Fexplore%2Fstyles%3Fpage%3D2",
    state: { explorerEntryKey: "original" } as Record<string, unknown>,
  };
  for (let i = 0; i < 50; i++) {
    const link = detailLink("beers", i + 1, location);
    const next = new URL(link.to, "http://localhost");
    expect(link.to.length).toBeLessThan(150);
    expect(link.state.explorerParents.length).toBeLessThanOrEqual(16);
    location = {
      pathname: next.pathname,
      search: next.search,
      state: link.state,
    };
  }
  expect(detailBackState(location.state).explorerReturnKey).toBe("original");
  expect(
    detailReturn(
      new URLSearchParams("returnTo=https://evil.test/explore/styles"),
      null,
      "/explore/styles",
    ),
  ).toBe("/explore/styles");
});

test("cross-entity URLs recover the original catalogue without router state and remain flat", () => {
  const catalogue =
    "/explore/styles?search=IPA&rating_min=0&sort=name_asc&page=3";
  let location = {
    pathname: "/explore/styles/3",
    search: `?${new URLSearchParams({ returnTo: catalogue })}`,
    state: null,
  };
  let firstLength = 0;
  for (let i = 0; i < 50; i++) {
    const link = detailLink("beers", 1, location);
    const next = new URL(link.to, window.location.origin);
    const returnTo = detailReturn(next.searchParams, null, "/explore/beers");
    const parent = new URL(returnTo, window.location.origin);
    expect(parent.pathname).toBe(location.pathname);
    expect(detailReturn(parent.searchParams, null, "/explore/styles")).toBe(
      catalogue,
    );
    expect(next.searchParams.get("catalogueReturn")).toBe(catalogue);
    expect(next.searchParams.get("returnTo")).not.toContain("returnTo");
    expect(next.searchParams.get("returnTo")).not.toContain("catalogueReturn");
    if (!i) firstLength = link.to.length;
    expect(link.to.length).toBeLessThanOrEqual(firstLength);
    location = { pathname: next.pathname, search: next.search, state: null };
  }
});

test.each([
  "https://evil.test/explore/styles",
  "//evil.test/explore/styles",
  "/explore/styles/3",
  "/explore/styles#fragment",
  "/explore/styles?returnTo=/explore/beers",
  "/explore/styles?catalogueReturn=/explore/beers",
  "/other",
  "/explore/styles/../styles",
])("catalogue fallback rejects %s", (invalid) => {
  // Normalized dot segments are rejected before accepting the route.
  const destination = detailReturn(
    new URLSearchParams({ catalogueReturn: invalid }),
    null,
    "/explore/beers",
  );
  expect(destination).toBe("/explore/beers");
});

test("returns from Check-in Explorer through a brewery detail to the original Analytics population", async () => {
  const analytics =
    "/analytics?period=custom&start=2026-03-29&end=2026-03-30&granularity=day&selection=bucket";
  const descriptor = {
    source: "analytics",
    destination: "breweries",
    metric: "breweries",
    label: "New breweries",
    range: "period",
    scope: { start: "2026-03-29", end: "2026-03-30", discovery: "new" },
  } as const;
  const catalogue = drilldownLink({ ...descriptor, returnTo: analytics });
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => ({
      ok: true,
      json: async () => ({
        view: "checkins",
        items: [],
        total: 0,
        total_pages: 0,
        page: 1,
        page_size: 25,
        summary: {
          total_checkins: 0,
          distinct_beers: 0,
          rated_checkins: 0,
          average_rating: null,
        },
      }),
    })),
  );
  render(
    <MemoryRouter initialEntries={[analytics]}>
      <Routes>
        <Route path="/explore/breweries" element={<ExplorerBreweries />} />
        <Route
          path="/explore/breweries/:breweryId"
          element={<ExplorerBreweryDetail />}
        />
        <Route path="/explore/checkins" element={<ExplorerCheckins />} />
        <Route
          path="/analytics"
          element={
            <>
              <h1>Analytics overview</h1>
              <DrilldownLink selection={descriptor} count={1}>
                New breweries
              </DrilldownLink>
            </>
          }
        />
      </Routes>
      <State />
      <HistoryButtons />
    </MemoryRouter>,
  );
  fireEvent.click(screen.getByRole("link", { name: "New breweries" }));
  expect(
    await screen.findByText("Original selection · New breweries"),
  ).toBeVisible();
  expect(screen.queryByText(/Current filters differ/)).not.toBeInTheDocument();
  fireEvent.click(
    (await screen.findAllByRole("link", { name: brewery.name }))[0],
  );
  const checkins = await screen.findByRole("link", {
    name: "Explore total check-ins",
  });
  fireEvent.click(checkins);
  const detail = await screen.findByRole("link", {
    name: /Back to brewery detail/,
  });

  fireEvent.click(screen.getByRole("button", { name: "Browser back" }));
  await screen.findByRole("heading", { name: brewery.name, level: 1 });
  fireEvent.click(screen.getByRole("button", { name: "Browser forward" }));
  expect(
    await screen.findByRole("link", { name: /Back to brewery detail/ }),
  ).toHaveAttribute("href", detail.getAttribute("href"));
  fireEvent.click(screen.getByRole("link", { name: /Back to brewery detail/ }));
  const back = await screen.findByRole("link", { name: /Back to breweries/ });
  expect(back).toHaveAttribute("href", catalogue);
  fireEvent.click(back);
  const overview = await screen.findByRole("link", {
    name: /Back to Analytics/,
  });
  expect(overview).toHaveAttribute("href", analytics);
  expect(screen.getByLabelText("Discovery")).toHaveValue("new");
  fireEvent.click(overview);
  expect(
    await screen.findByRole("heading", { name: "Analytics overview" }),
  ).toBeVisible();
  expect(screen.getByLabelText("navigation state")).toHaveTextContent(
    /"drilldownRestoredKey":"[^"]+"/,
  );
});

function HistoryButtons() {
  const navigate = useNavigate();
  return (
    <>
      <button
        onClick={() => {
          void navigate(-1);
        }}
      >
        Browser back
      </button>
      <button
        onClick={() => {
          void navigate(1);
        }}
      >
        Browser forward
      </button>
    </>
  );
}

test.each([
  [
    "breweries",
    brewery.id,
    brewery.name,
    "brewery_id",
    "total",
    false,
    "brewery",
  ],
  [
    "breweries",
    brewery.id,
    brewery.name,
    "brewery_id",
    "rated",
    true,
    "brewery",
  ],
  ["styles", style.id, style.name, "style_id", "rated", false, "style"],
  ["styles", style.id, style.name, "style_id", "total", true, "style"],
] as const)(
  "restores a %s beer catalogue through %s (%s, %s, %s, direct=%s)",
  async (entity, id, entityName, filter, metric, direct, source) => {
    const parentCatalogue = `/explore/${entity}?sort=name_asc&page=2`;
    const sourcePath = `/explore/${entity}/${id}`;
    const sourceUrl = `${sourcePath}?${new URLSearchParams({ returnTo: parentCatalogue })}`;
    const requested: URL[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = new URL(fetchInputUrl(input), "https://hopstats.invalid");
        requested.push(url);
        return Response.json({
          view: "checkins",
          items: [],
          total: 0,
          total_pages: 0,
          page: 1,
          page_size: 25,
          summary: {
            total_checkins: 0,
            distinct_beers: 0,
            rated_checkins: 0,
            average_rating: null,
          },
        });
      }),
    );
    function show(url: string) {
      return render(
        <MemoryRouter initialEntries={[url]}>
          <Routes>
            <Route path="/explore/beers" element={<ExplorerBeers />} />
            <Route
              path="/explore/beers/:beerId"
              element={<ExplorerBeerDetail />}
            />
            <Route
              path="/explore/breweries/:breweryId"
              element={<ExplorerBreweryDetail />}
            />
            <Route
              path="/explore/styles/:styleId"
              element={<ExplorerStyleDetail />}
            />
            <Route path="/explore/checkins" element={<ExplorerCheckins />} />
          </Routes>
          <State />
        </MemoryRouter>,
      );
    }
    const original = show(sourceUrl);
    fireEvent.click(
      await screen.findByRole("link", { name: /Explore all .* beers/ }),
    );
    await screen.findAllByRole("link", { name: styledBeer.name });
    const beerSearch = styledBeer.name.slice(0, 8);
    fireEvent.change(screen.getByLabelText("Search beers or breweries"), {
      target: { value: beerSearch },
    });
    fireEvent.click(screen.getByRole("button", { name: "Search" }));
    fireEvent.change(screen.getByLabelText("Sort beers"), {
      target: { value: "name_asc" },
    });
    await screen.findAllByRole("link", { name: styledBeer.name });
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    await screen.findByText("Page 2 of 2");

    const beerLink = (
      await screen.findAllByRole("link", { name: styledBeer.name })
    )[0];
    const profileUrl = new URL(
      beerLink.getAttribute("href") ?? "",
      "https://hopstats.invalid",
    );
    const catalogueUrl = profileUrl.searchParams.get("returnTo");
    expect(catalogueUrl).toContain(`${filter}=${id}`);
    fireEvent.click(beerLink);
    const checkins = await screen.findByRole("link", {
      name: `Explore ${metric} check-ins`,
    });
    if (direct) {
      const href = checkins.getAttribute("href");
      expect(href).not.toBeNull();
      original.unmount();
      show(href ?? "");
      expect(screen.getByLabelText("navigation state")).toHaveTextContent(
        '"state":null',
      );
    } else {
      fireEvent.click(checkins);
      expect(screen.getByLabelText("navigation state")).toHaveTextContent(
        "drilldownOrigins",
      );
    }
    await waitFor(() => {
      const request = requested.find(
        (url) => url.pathname === "/api/v1/explore/checkins",
      );
      expect(request?.searchParams.get("beer_id")).toBe(String(styledBeer.id));
      expect(request?.searchParams.get("rating_min")).toBe(
        metric === "rated" ? "0" : null,
      );
    });
    fireEvent.click(screen.getByRole("link", { name: /Back to beer detail/ }));
    const catalogueLink = await screen.findByRole("link", {
      name: /Back to Beer Explorer/,
    });
    expect(catalogueLink).toHaveAttribute("href", catalogueUrl);
    fireEvent.click(catalogueLink);
    await screen.findByText("Page 2 of 2");
    const request = vi.mocked(fetchExploreBeers).mock.lastCall?.[0];
    expect(request?.get(filter)).toBe(String(id));
    expect(request?.get("search")).toBe(beerSearch);
    expect(request?.get("sort")).toBe("name_asc");
    expect(request?.get("page")).toBe("2");
    expect(screen.getByText(/Current filters differ/)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Search beers or breweries"), {
      target: { value: "" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Search" }));
    expect(
      screen.queryByText(/Current filters differ/),
    ).not.toBeInTheDocument();
    const parentLink = screen.getByRole("link", {
      name: `← Back to ${source} detail`,
    });
    expect(
      new URL(parentLink.getAttribute("href") ?? "", "https://hopstats.invalid")
        .pathname,
    ).toBe(sourcePath);
    fireEvent.click(parentLink);
    await screen.findByRole("heading", { name: entityName, level: 1 });
    const navigation = screen.getByRole("navigation", {
      name: "Detail navigation",
    });
    expect(within(navigation).getByRole("link")).toHaveAttribute(
      "href",
      parentCatalogue,
    );
  },
);
