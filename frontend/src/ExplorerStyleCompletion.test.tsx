import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import {
  MemoryRouter,
  Route,
  Routes,
  useLocation,
  useNavigate,
} from "react-router-dom";
import { afterEach, expect, test, vi } from "vitest";
import {
  completionFixtures,
  longStyleName,
} from "../responsive-tests/style-completion-fixtures";
import ExplorerLayout from "./pages/ExplorerLayout";
import ExplorerStyleCompletion from "./pages/ExplorerStyleCompletion";
import { readFilters } from "./pages/explorerState";
import { detailReturn } from "./utils/explorer";

const base = "/explore/styles/completion";
type Endpoint = keyof typeof completionFixtures;
type ApiMock = (endpoint: Endpoint) => Response | Promise<Response>;
const json = (value: unknown) => Response.json(value);
const mockApi = (
  reply: ApiMock = (endpoint) => json(completionFixtures[endpoint]),
) =>
  vi.stubGlobal(
    "fetch",
    vi.fn((url: string) => {
      const endpoint = url.split("/").at(-1) as Endpoint;
      if (!Object.hasOwn(completionFixtures, endpoint))
        throw new Error(`Unexpected request ${url}`);
      return Promise.resolve(reply(endpoint));
    }),
  );

function Navigation() {
  const navigate = useNavigate();
  const location = useLocation();
  return (
    <>
      <output aria-label="URL">{location.pathname + location.search}</output>
      <button onClick={() => navigate(-1)}>Browser back</button>
      <button onClick={() => navigate(1)}>Browser forward</button>
    </>
  );
}

function Detail() {
  const location = useLocation();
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
  expect(screen.getByRole("link", { name: "Untappd" })).toHaveAttribute(
    "href",
    "https://example.test/fixture-style-catalogue",
  );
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
  expect(fetch).toHaveBeenCalledTimes(3);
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
  mockApi((endpoint) => {
    const { summary, styles, diagnostics } = completionFixtures;
    if (endpoint === "summary")
      return json({
        ...summary,
        completed: 0,
        missing: 4,
        percentage: 0,
        families: summary.families.map((row) => ({
          ...row,
          completed: 0,
          missing: row.eligible,
        })),
      });
    if (endpoint === "styles")
      return json({
        ...styles,
        styles: styles.styles.map((style) => ({
          ...style,
          completed: false,
          unique_beer_count: 0,
          checkin_count: 0,
          observed_style_ids: [],
          first_checked_in_at: null,
          last_checked_in_at: null,
        })),
      });
    return json(diagnostics);
  });
  show();
  expect(await screen.findByText("0 of 4 styles completed")).toBeVisible();
  expect(
    screen.getByText(
      "Your check-ins have not completed any eligible styles yet.",
    ),
  ).toBeVisible();
});

test("retries failures and rejects mixed catalogue revisions before showing any progress", async () => {
  let state = "failure";
  mockApi((endpoint) => {
    const fixture = completionFixtures[endpoint];
    if (endpoint !== "styles") return json(fixture);
    if (state === "failure") return new Response(null, { status: 503 });
    if (state === "mismatch")
      return json({
        ...fixture,
        catalogue: { ...fixture.catalogue, checksum: "different" },
      });
    return json(fixture);
  });
  show();
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "could not be loaded",
  );
  state = "mismatch";
  fireEvent.click(screen.getByRole("button", { name: "Try again" }));
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "changed while loading",
  );
  expect(screen.queryByRole("progressbar")).toBeNull();
  state = "ready";
  fireEvent.click(screen.getByRole("button", { name: "Try again" }));
  expect(await screen.findByText("2 of 4 styles completed")).toBeVisible();
});

test("Beer Explorer preserves every observed style ID in a completion link", () => {
  const params = new URLSearchParams();
  const ids = Array.from({ length: 101 }, (_, index) => String(index + 1));
  ids.forEach((id) => params.append("style_id", id));
  expect(readFilters(params).style_id).toEqual(ids);
});
