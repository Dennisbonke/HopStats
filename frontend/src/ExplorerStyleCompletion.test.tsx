import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import {
  type Location,
  MemoryRouter,
  Route,
  Routes,
  useLocation,
  useNavigate,
} from "react-router-dom";
import { afterEach, expect, test, vi } from "vitest";
import {
  completionFixture,
  diagnosticBeerFixture,
  inventoryBeerFixture,
  longStyleName,
  redditStyleSource,
  sourceChecksum,
} from "../responsive-tests/style-completion-fixtures";
import ExplorerLayout from "./pages/ExplorerLayout";
import ExplorerStyleCompletion from "./pages/ExplorerStyleCompletion";
import { MAX_BEER_STYLE_IDS, readFilters } from "./pages/explorerState";
import { completionHistory } from "./pages/styleCompletionHistory";
import { missingStyleExport } from "./pages/styleCompletionExport";
import { detailReturn } from "./utils/explorer";

// DOM tests exercise the accessible period selector. Playwright covers the real chart layout.
vi.mock("recharts", () => {
  const ChartElement = () => null;
  return {
    Bar: ChartElement,
    BarChart: ChartElement,
    CartesianGrid: ChartElement,
    ResponsiveContainer: ChartElement,
    Tooltip: ChartElement,
    XAxis: ChartElement,
    YAxis: ChartElement,
  };
});

const base = "/explore/styles/completion";
const json = (value: unknown) => Response.json(value);
const mockApi = (
  reply: (signal: AbortSignal) => Response | Promise<Response> = () =>
    json(completionFixture),
) =>
  vi.stubGlobal(
    "fetch",
    vi.fn((url: string, init: RequestInit) => {
      if (url !== "/api/v1/explore/style-completion")
        throw new Error(`Unexpected request ${url}`);
      return Promise.resolve(reply(init.signal!));
    }),
  );

function Navigation() {
  const navigate = useNavigate();
  const location: Location<unknown> = useLocation();
  return (
    <>
      <output aria-label="URL">{location.pathname + location.search}</output>
      <button onClick={() => navigate(-1)}>Browser back</button>
      <button onClick={() => navigate(1)}>Browser forward</button>
    </>
  );
}

function Detail() {
  const location: Location<unknown> = useLocation();
  return (
    <p>
      {detailReturn(
        new URLSearchParams(location.search),
        location.state,
        "/explore/styles",
      )}
    </p>
  );
}

function show(url = base) {
  return render(
    <MemoryRouter initialEntries={[url]}>
      <Routes>
        <Route path="/explore" element={<ExplorerLayout />}>
          <Route path="styles" element={<p>Observed style catalogue</p>} />
          <Route
            path="styles/completion"
            element={<ExplorerStyleCompletion />}
          />
          <Route path="styles/:styleId" element={<Detail />} />
          <Route path="beers" element={<p>Beer Explorer</p>} />
          <Route path="beers/:beerId" element={<Detail />} />
        </Route>
      </Routes>
      <Navigation />
    </MemoryRouter>,
  );
}

const familyButton = (family: string) =>
  screen.getByRole("button", { name: new RegExp(`^${family} `) });
const choose = (label: string, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
function search(value: string) {
  fireEvent.change(screen.getByLabelText("Search styles and aliases"), {
    target: { value },
  });
  fireEvent.click(screen.getByRole("button", { name: /^Search$/ }));
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

test("shows revision and full progress while status, category and family filter the grouped catalogue", async () => {
  mockApi();
  show();
  expect(await screen.findByText("2 of 4 styles completed")).toBeVisible();
  expect(screen.getByText("2 missing")).toBeVisible();
  expect(screen.getByText(/Catalogue 2026-01-15.1/)).toBeVisible();
  expect(screen.getByRole("link", { name: "Completion" })).toHaveAttribute(
    "aria-current",
    "page",
  );
  expect(familyButton("Ales")).toHaveAttribute("aria-expanded", "false");
  expect(familyButton("Cider")).toHaveAttribute("aria-expanded", "false");

  fireEvent.click(familyButton("Ales"));
  expect(screen.getByRole("link", { name: "Amber Ale" })).toHaveAttribute(
    "href",
    "/explore/beers?style_id=1&style_id=2",
  );
  expect(screen.getByRole("link", { name: "Black Ale" })).toHaveAttribute(
    "href",
    expect.stringContaining("/explore/styles/3?"),
  );
  expect(screen.getByText(longStyleName).closest("a")).toBeNull();

  choose("Status", "completed");
  choose("Sort by", "checkins_desc");
  expect(familyButton("Ales")).toHaveAttribute("aria-expanded", "true");
  expect(screen.queryByText(longStyleName)).toBeNull();
  expect(
    screen.getByRole("progressbar", { name: "Ales completion" }),
  ).toHaveAttribute("aria-valuetext", "2 of 3 styles completed");
  expect(screen.getByText("2 of 4 styles completed")).toBeVisible();

  choose("Status", "missing");
  choose("Category", "cider");
  expect(screen.queryByRole("button", { name: /^Ales / })).toBeNull();
  choose("Family", "Cider");
  expect(familyButton("Cider")).toHaveAttribute("aria-expanded", "true");
  expect(screen.getByText("Dry Cider")).toBeVisible();
  expect(screen.getByRole("status", { name: "URL" })).toHaveTextContent(
    "status=missing",
  );
  expect(fetch).toHaveBeenCalledTimes(1);
});

test("searches verified aliases and canonical names, tracks URL history and restores detail return filters", async () => {
  mockApi();
  show(`${base}?status=completed`);
  await screen.findByText("2 of 4 styles completed");
  search("old amber");
  expect(familyButton("Ales")).toHaveAttribute("aria-expanded", "true");
  expect(screen.getByRole("link", { name: "Amber Ale" })).toBeVisible();
  expect(screen.queryByRole("link", { name: "Black Ale" })).toBeNull();
  search("black");
  expect(screen.getByRole("link", { name: "Black Ale" })).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Browser back" }));
  expect(screen.getByLabelText("Search styles and aliases")).toHaveValue(
    "old amber",
  );
  expect(screen.getByRole("link", { name: "Amber Ale" })).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Browser forward" }));
  fireEvent.click(screen.getByRole("link", { name: "Black Ale" }));
  expect(
    screen.getByText(`${base}?status=completed&search=black`),
  ).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Browser back" }));
  expect(await screen.findByRole("link", { name: "Black Ale" })).toBeVisible();
  search("no such style");
  expect(screen.getByText("No styles match these filters.")).toBeVisible();
});

test("sorts within a family with deterministic ties and missing dates last, and shows diagnostics", async () => {
  mockApi();
  show(`${base}?family=Ales`);
  await screen.findByText("2 of 4 styles completed");
  const names = () =>
    within(screen.getByRole("list", { name: "Ales styles" }))
      .getAllByRole("listitem")
      .map(
        (row) =>
          within(row).queryByRole("link")?.textContent ??
          within(row).getByText(longStyleName).textContent,
      );
  expect(names()).toEqual(["Amber Ale", "Black Ale", longStyleName]);
  choose("Sort by", "unique_beers_desc");
  expect(names()).toEqual(["Amber Ale", "Black Ale", longStyleName]);
  choose("Sort by", "first_tried_asc");
  expect(names()).toEqual(["Amber Ale", "Black Ale", longStyleName]);
  choose("Sort by", "last_tried_desc");
  expect(names()).toEqual(["Black Ale", "Amber Ale", longStyleName]);
  choose("Sort by", "checkins_desc");
  expect(names()).toEqual(["Black Ale", "Amber Ale", longStyleName]);
  expect(screen.getByText("2 beers · 4 check-ins")).toBeVisible();

  const diagnostics = screen
    .getByText("Style diagnostics (1)")
    .closest("details")!;
  fireEvent.click(within(diagnostics).getByText("Style diagnostics (1)"));
  expect(diagnostics).toHaveAttribute("open");
  expect(within(diagnostics).getByText("Unmapped style")).toBeVisible();
  expect(within(diagnostics).getByText("1 beer · 2 check-ins")).toBeVisible();
});

test("distinguishes loading from unavailable and hides completion numbers", async () => {
  let release!: () => void;
  const wait = new Promise<void>((resolve) => {
    release = resolve;
  });
  mockApi(async () => {
    await wait;
    return json({ available: false, reason: "catalogue_unavailable" });
  });
  show();
  expect(screen.getByText("Loading style completion…")).toBeVisible();
  release();
  expect(
    await screen.findByText(
      /until a verified Untappd reference catalogue is installed/,
    ),
  ).toBeVisible();
  expect(screen.queryByRole("progressbar")).toBeNull();
});

test("shows a real zero for an installed catalogue whose styles are still missing", async () => {
  mockApi(() =>
    json({
      ...completionFixture,
      summary: {
        ...completionFixture.summary,
        completed: 0,
        missing: 4,
        percentage: 0,
        families: completionFixture.summary.families.map((row) => ({
          ...row,
          completed: 0,
          missing: row.eligible,
        })),
      },
      styles: completionFixture.styles.map((style) => ({
        ...style,
        completed: false,
        unique_beer_count: 0,
        checkin_count: 0,
        observed_style_ids: [],
        first_checked_in_at: null,
        last_checked_in_at: null,
      })),
    }),
  );
  show();
  expect(await screen.findByText("0 of 4 styles completed")).toBeVisible();
  expect(
    screen.getByText(
      "Your check-ins have not completed any eligible styles yet.",
    ),
  ).toBeVisible();
});

test("retries a failed snapshot with one fresh request", async () => {
  let failing = true;
  mockApi(() =>
    failing ? new Response(null, { status: 503 }) : json(completionFixture),
  );
  show();
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "could not be loaded",
  );
  expect(screen.queryByRole("progressbar")).toBeNull();
  failing = false;
  fireEvent.click(screen.getByRole("button", { name: "Try again" }));
  expect(await screen.findByText("2 of 4 styles completed")).toBeVisible();
  expect(fetch).toHaveBeenCalledTimes(2);
});

test("aborts a pending snapshot on navigation and ignores its late response", async () => {
  let pendingSignal!: AbortSignal;
  let release!: (response: Response) => void;
  let calls = 0;
  mockApi((signal) => {
    if (++calls === 1) {
      pendingSignal = signal;
      return new Promise<Response>((resolve) => {
        release = resolve;
      });
    }
    return json(completionFixture);
  });
  show();
  expect(screen.getByText("Loading style completion…")).toBeVisible();
  fireEvent.click(screen.getByRole("link", { name: "Catalogue" }));
  expect(pendingSignal.aborted).toBe(true);
  fireEvent.click(screen.getByRole("link", { name: "Completion" }));
  expect(await screen.findByText("2 of 4 styles completed")).toBeVisible();
  await act(async () =>
    release(json({ available: false, reason: "catalogue_unavailable" })),
  );
  expect(screen.getByText("2 of 4 styles completed")).toBeVisible();
});

test.each([101, MAX_BEER_STYLE_IDS, MAX_BEER_STYLE_IDS + 1])(
  "completion links represent all %i observed styles",
  async (count) => {
    const ids = Array.from({ length: count }, (_, index) => index + 10);
    mockApi(() =>
      json({
        ...completionFixture,
        styles: completionFixture.styles.map((style) =>
          style.key === "amber"
            ? {
                ...style,
                observed_style_ids: ids,
                checkin_count: count,
                unique_beer_count: count,
              }
            : style,
        ),
      }),
    );
    show(`${base}?family=Ales`);
    const link = await screen.findByRole("link", { name: "Amber Ale" });
    const target = new URL(link.getAttribute("href")!, "http://localhost");
    expect(target.pathname).toBe("/explore/beers");
    const filters = readFilters(target.searchParams);
    if (count <= MAX_BEER_STYLE_IDS) {
      expect(filters.style_id).toEqual(ids.map(String));
      expect(filters.reference_style).toBe("");
    } else {
      expect(filters.reference_style).toBe("amber");
      expect(target.searchParams.has("style_id")).toBe(false);
    }
  },
);

test("uses missing-only inventory filters and preserves global completion counts", async () => {
  mockApi();
  show(`${base}?status=completed&family=Cider`);
  await screen.findByText("2 of 4 styles completed");
  choose("Inventory availability", "available");
  expect(screen.getByText("Dry Cider")).toBeVisible();
  expect(
    screen.getByText("1 confirmed beer · 4 units in inventory"),
  ).toBeVisible();
  expect(screen.getByLabelText("Status")).toBeDisabled();
  expect(screen.getByLabelText("Status")).toHaveValue("missing");
  choose("Inventory availability", "unavailable");
  expect(screen.getByText("No styles match these filters.")).toBeVisible();
  choose("Family", "Ales");
  expect(screen.getByText(longStyleName)).toBeVisible();
  expect(
    screen.getByText("0 confirmed beers · 0 units in inventory"),
  ).toBeVisible();
  expect(screen.getByText("2 of 4 styles completed")).toBeVisible();
  choose("Inventory availability", "");
  expect(screen.getByLabelText("Status")).toHaveValue("completed");
  expect(screen.queryByText(longStyleName)).not.toBeInTheDocument();
});

test("export controls download the chosen scope and format and block empty output", async () => {
  mockApi();
  show(`${base}?family=Cider&status=completed`);
  await screen.findByText("2 of 4 styles completed");
  fireEvent.click(screen.getByText("Export missing styles"));
  expect(
    screen.getByRole("checkbox", { name: "Include inventory availability" }),
  ).toBeChecked();
  choose("Export scope", "filtered");
  expect(
    screen.getByText("No missing styles in this export scope."),
  ).toBeVisible();
  expect(screen.getByRole("button", { name: "Download" })).toBeDisabled();
  choose("Status", "missing");
  choose("Export format", "txt");
  fireEvent.click(
    screen.getByRole("checkbox", { name: "Include inventory availability" }),
  );
  const blobs: Blob[] = [];
  const create = vi.spyOn(URL, "createObjectURL").mockImplementation((blob) => {
    if (blob instanceof Blob) blobs.push(blob);
    return "blob:export";
  });
  const click = vi
    .spyOn(HTMLAnchorElement.prototype, "click")
    .mockImplementation(function (this: HTMLAnchorElement) {
      expect(this.download).toMatch(
        /^hopstats-missing-styles-2026-01-15\.1-\d{4}-\d{2}-\d{2}\.txt$/,
      );
    });
  try {
    fireEvent.click(screen.getByRole("button", { name: "Download" }));
    expect(click).toHaveBeenCalledOnce();
    expect(blobs[0].type).toBe("text/plain;charset=utf-8");
    const content = await blobs[0].text();
    expect(content).toContain("Current Progress filters\n\nCider\n- Dry Cider");
    expect(content).not.toContain("inventory");
    expect(content).not.toContain(longStyleName);
  } finally {
    create.mockRestore();
    click.mockRestore();
  }
});

test("exports UTF-8 names, escapes CSV and protects text fields from spreadsheet formulas", () => {
  const special = {
    ...completionFixture.styles[2],
    name: ' =Café, "亜"\nline',
    family: "@Family",
    category: "Épices",
  };
  const styles = [completionFixture.styles[0], special];
  const csv = missingStyleExport(styles, "2026-12-11.1", "all", "csv", true);
  expect(csv).toContain('canonical_style_key","canonical_style_name"');
  expect(csv).toContain(
    '"\' =Café, ""亜""\nline","\'@Family","Épices","2026-12-11.1","","","unknown"',
  );
  expect(csv).not.toContain("Amber Ale");
  expect(
    missingStyleExport(
      [completionFixture.styles[0]],
      "v",
      "filtered",
      "csv",
      false,
    ),
  ).toBeNull();
  const known = missingStyleExport(
    completionFixture.styles,
    "v",
    "all",
    "csv",
    true,
    completionFixture.inventory,
  );
  expect(known).toContain(',"v",1,4,"available"');
  expect(known).toContain(',"v",0,0,"unavailable"');
});

test("uses Amsterdam boundaries, opening baseline, continuous buckets and family percentages", () => {
  const styles = [
    {
      ...completionFixture.styles[0],
      first_checked_in_at: "2025-12-31T22:59:00Z",
    },
    {
      ...completionFixture.styles[1],
      first_checked_in_at: "2026-03-31T22:00:00Z",
    },
    ...completionFixture.styles.slice(2),
  ];
  const params = new URLSearchParams({
    history_range: "custom",
    history_start: "2026-01-01",
    history_end: "2026-12-31",
    history_family: "Ales",
  });
  const today = "2026-07-12";
  const monthly = completionHistory(styles, params, today);
  expect(monthly).toMatchObject({
    baseline: 1,
    granularity: "month",
    eligible: 3,
  });
  expect(monthly.buckets).toHaveLength(7);
  expect(monthly.buckets?.[0]).toMatchObject({
    cumulative: 1,
    percentage: 33.33,
    newStyles: 0,
  });
  expect(monthly.buckets?.[3]).toMatchObject({
    key: "2026-04-01",
    cumulative: 2,
    percentage: 66.67,
    newStyles: 1,
  });
  expect(monthly.buckets?.at(-1)?.partial).toBe(true);
  params.set("history_granularity", "quarter");
  expect(
    completionHistory(styles, params, today).buckets?.map(
      (row) => row.newStyles,
    ),
  ).toEqual([0, 1, 0]);
  params.set("history_granularity", "year");
  expect(
    completionHistory(styles, params, today).buckets?.map((row) => row.label),
  ).toEqual(["2026"]);
  params.delete("history_granularity");
  params.set("history_start", "2020-01-01");
  expect(completionHistory(styles, params, today).granularity).toBe("quarter");
  params.set("history_start", "2016-01-01");
  expect(completionHistory(styles, params, today).granularity).toBe("year");
  params.set("history_start", "2026-02-31");
  expect(completionHistory(styles, params, today).error).toMatch(
    /valid start and end/,
  );
  params.set("history_start", "1900-01-01");
  expect(completionHistory(styles, params, today).error).toMatch(
    /240 calendar months/,
  );
});

test("restores history selection and filters across tabs and style-detail navigation", async () => {
  mockApi();
  const start = `${base}?view=history&history_range=custom&history_start=2026-10-01&history_end=2026-11-10`;
  await import("./pages/StyleCompletionHistory");
  show(start);
  await screen.findByLabelText("Discoveries by period");
  choose("Discoveries by period", "2026-10-01");
  expect(
    screen.getByText("No styles were discovered in this period."),
  ).toBeVisible();
  choose("Discoveries by period", "2026-11-01");
  expect(
    screen.getByRole("region", { name: "Styles discovered in 2026-11" }),
  ).toBeVisible();
  fireEvent.click(screen.getByRole("link", { name: "Black Ale" }));
  expect(screen.getByText(`${start}&history_period=2026-11-01`)).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Browser back" }));
  await screen.findByRole("region", { name: "Styles discovered in 2026-11" });
  fireEvent.click(screen.getByRole("link", { name: "Inventory" }));
  expect(screen.getByRole("link", { name: "Inventory" })).toHaveAttribute(
    "aria-current",
    "page",
  );
  fireEvent.click(screen.getByRole("button", { name: "Browser back" }));
  expect(screen.getByLabelText("Discoveries by period")).toHaveValue(
    "2026-11-01",
  );
  fireEvent.click(screen.getByRole("button", { name: "Browser forward" }));
  expect(screen.getByRole("link", { name: "Inventory" })).toHaveAttribute(
    "aria-current",
    "page",
  );
  fireEvent.click(screen.getByRole("link", { name: "Progress" }));
  expect(screen.getByLabelText("Inventory availability")).toBeVisible();
});

test("lazy inventory detail supports retry and pagination, and cancels a closed request", async () => {
  const fixture = structuredClone(completionFixture);
  fixture.inventory.unique_beer_count = 26;
  fixture.inventory.unit_count = 29;
  fixture.inventory.styles.dry = { unique_beer_count: 26, unit_count: 29 };
  let request = 0;
  let nextSignal: AbortSignal | undefined;
  const fetchMock = vi.fn((url: string, init: RequestInit) => {
    if (url === "/api/v1/explore/style-completion")
      return Promise.resolve(json(fixture));
    const query = new URL(url, "http://localhost").searchParams;
    expect(query.get("style_key")).toBe("dry");
    expect(query.get("catalogue_checksum")).toBe(fixture.catalogue.checksum);
    request++;
    if (request === 1)
      return Promise.resolve(new Response(null, { status: 500 }));
    if (query.get("page") === "2") {
      nextSignal = init.signal ?? undefined;
      return new Promise<Response>(() => {});
    }
    return Promise.resolve(
      json({ ...inventoryBeerFixture, total: 26, unit_count: 29 }),
    );
  });
  vi.stubGlobal("fetch", fetchMock);
  show(`${base}?view=inventory`);
  const dry = await screen.findByRole("button", { name: "Dry Cider" });
  expect(fetchMock).toHaveBeenCalledTimes(1);
  fireEvent.click(dry);
  fireEvent.click(
    await screen.findByRole("button", { name: "Retry beer details" }),
  );
  expect(await screen.findByText("Cellar → Shelf A · 3")).toBeVisible();
  expect(screen.getByText("Unallocated · 1")).toBeVisible();
  const beer = screen.getByRole("link", { name: "Orchard reserve" });
  expect(beer).toHaveAttribute(
    "href",
    expect.stringContaining("&inventory=true"),
  );
  fireEvent.click(screen.getByRole("button", { name: "Next" }));
  expect(nextSignal?.aborted).toBe(false);
  expect(screen.getByText("Loading beers…")).toBeVisible();
  fireEvent.click(dry);
  expect(nextSignal?.aborted).toBe(true);
});

test("diagnostic URL expansion restores, preserves beer returns, and refreshes stale snapshot totals", async () => {
  let snapshotCount = 0;
  const fetchMock = vi.fn((url: string) => {
    if (url === "/api/v1/explore/style-completion") {
      snapshotCount++;
      return Promise.resolve(json(completionFixture));
    }
    expect(
      new URL(url, "http://localhost").searchParams.get("diagnostic"),
    ).toBe("unmapped:7");
    if (snapshotCount === 1)
      return Promise.resolve(
        json({ ...diagnosticBeerFixture, checkin_count: 3 }),
      );
    return Promise.resolve(json(diagnosticBeerFixture));
  });
  vi.stubGlobal("fetch", fetchMock);
  const target = `${base}?view=inventory&diagnostic=unmapped%3A7`;
  show(target);
  const refresh = await screen.findByRole("button", {
    name: "Refresh style completion",
  });
  expect(screen.queryByText("Mystery beer")).not.toBeInTheDocument();
  fireEvent.click(refresh);
  const beer = await screen.findByRole("link", { name: "Mystery beer" });
  expect(
    screen.getByRole("link", { name: "View affected beers in Beer Explorer" }),
  ).toHaveAttribute("href", "/explore/beers?diagnostic=unmapped%3A7");
  fireEvent.click(screen.getByRole("link", { name: "History" }));
  expect(fetchMock).toHaveBeenCalledTimes(4);
  fireEvent.click(beer);
  expect(
    screen.getByText(`${base}?view=history&diagnostic=unmapped%3A7`),
  ).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Browser back" }));
  expect(
    await screen.findByRole("link", { name: "Mystery beer" }),
  ).toBeVisible();
});

test("collapsing diagnostics cancels the request and reopening restores the selected page", async () => {
  const fixture = structuredClone(completionFixture);
  const counts = { unique_beer_count: 26, checkin_count: 27 };
  Object.assign(fixture.diagnostics[0], counts);
  fixture.summary.diagnostics.unmapped = counts;
  const detailRequests: { page: string | null; signal: AbortSignal }[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn((url: string, init: RequestInit) => {
      if (url === "/api/v1/explore/style-completion")
        return Promise.resolve(json(fixture));
      const { pathname, searchParams } = new URL(url, "http://localhost");
      expect(pathname).toBe(
        "/api/v1/explore/style-completion/diagnostics/beers",
      );
      expect(searchParams.get("diagnostic")).toBe("unmapped:7");
      const page = searchParams.get("page");
      detailRequests.push({ page, signal: init.signal! });
      if (detailRequests.length === 2) {
        return new Promise<Response>(() => {});
      }
      const beer = diagnosticBeerFixture.items[0];
      return Promise.resolve(
        json({
          ...diagnosticBeerFixture,
          page: Number(page),
          total: counts.unique_beer_count,
          checkin_count: counts.checkin_count,
          items:
            page === "1"
              ? [
                  beer,
                  ...Array.from({ length: 24 }, (_, index) => ({
                    ...beer,
                    id: beer.id + index + 1,
                    name: `Mystery beer ${index + 2}`,
                    checkin_count: 1,
                  })),
                ]
              : [
                  {
                    ...beer,
                    id: beer.id + 25,
                    name: "Last mystery beer",
                    checkin_count: 1,
                  },
                ],
        }),
      );
    }),
  );

  show();
  const summary = await screen.findByText("Style diagnostics (1)");
  const panel = summary.closest("details")!;
  fireEvent.click(summary);
  fireEvent.click(screen.getByRole("button", { name: /Unmapped style/ }));
  fireEvent.click(await screen.findByRole("button", { name: "Next" }));
  expect(detailRequests.map(({ page }) => page)).toEqual(["1", "2"]);
  expect(detailRequests[1].signal.aborted).toBe(false);

  fireEvent.click(summary);
  expect(panel).not.toHaveAttribute("open");
  expect(detailRequests[1].signal.aborted).toBe(true);
  expect(screen.getByLabelText("URL")).toHaveTextContent(
    `${base}?diagnostic=unmapped%3A7%7E2`,
  );

  fireEvent.click(screen.getByRole("link", { name: "Inventory" }));
  expect(panel).not.toHaveAttribute("open");
  expect(detailRequests).toHaveLength(2);
  expect(screen.getByLabelText("URL")).toHaveTextContent(
    `${base}?diagnostic=unmapped%3A7%7E2&view=inventory`,
  );

  fireEvent.click(summary);
  expect(
    await screen.findByRole("link", { name: "Last mystery beer" }),
  ).toBeVisible();
  expect(screen.getByText("Page 2 of 2")).toBeVisible();
  expect(detailRequests.map(({ page }) => page)).toEqual(["1", "2", "2"]);
});

test("preserves complete source metadata in the shared, closed-by-default disclosure", async () => {
  mockApi();
  show(`${base}?view=inventory`);
  const summary = await screen.findByText("Catalogue provenance");
  const details = summary.closest("details")!;
  expect(details).not.toHaveAttribute("open");
  expect(
    within(details).getByRole("link", { name: "Untappd" }),
  ).not.toBeVisible();
  fireEvent.click(summary);
  expect(details).toHaveAttribute("open");
  const disclosure = within(details);
  expect(disclosure.getByRole("link", { name: "Untappd" })).toHaveAttribute(
    "href",
    completionFixture.catalogue.source_url,
  );
  expect(
    disclosure.getByRole("link", { name: "Reddit legacy styles announcement" }),
  ).toHaveAttribute("href", redditStyleSource);
  expect(
    disclosure.getByRole("link", { name: "Reddit legacy styles announcement" }),
  ).toHaveClass("content-link");
  expect(details).toHaveTextContent(sourceChecksum);
  expect(details).toHaveTextContent(completionFixture.catalogue.checksum);
  expect(details).toHaveTextContent("snapshot retrieved 2026-01-14");
  expect(details).toHaveTextContent("and subsequent changes");
  expect(details).toHaveTextContent(
    "Untappd has not certified this classification.",
  );
  fireEvent.click(summary);
  expect(details).not.toHaveAttribute("open");
});

test("displays unsafe provenance metadata as text", async () => {
  mockApi(() =>
    json({
      ...completionFixture,
      catalogue: {
        ...completionFixture.catalogue,
        source_url: "javascript:alert(1)",
        source_provenance:
          "Reconstructed from https://www.reddit.com.evil.test/r/Untappd/comments/123/legacy/ and <b>other sources</b>.",
      },
    }),
  );
  show();
  const summary = await screen.findByText("Catalogue provenance");
  fireEvent.click(summary);
  const details = summary.closest("details")!;
  expect(within(details).queryByRole("link")).toBeNull();
  expect(details).toHaveTextContent("<b>other sources</b>");
});
