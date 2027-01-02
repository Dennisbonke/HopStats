import { fetchInputUrl } from "./testUtils";
import { asArray, asRecord } from "./utils/unknown";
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
  MemoryRouter,
  Route,
  Routes,
  useLocation,
  useNavigate,
} from "react-router-dom";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import Analytics from "./pages/Analytics";
import ExplorerCheckins from "./pages/ExplorerCheckins";
import { checkinResults } from "../responsive-tests/checkin-explorer-fixtures";
import { weekdayAxisLabel } from "./pages/DrinkingTrends";

let originalClipboardDescriptor: PropertyDescriptor | undefined;

const sample = {
  start: "2026-01-01",
  end: "2026-01-02",
  timezone: "Europe/Amsterdam",
  granularity: "day",
  summary: {
    total_checkins: 3,
    new_discoveries: 2,
    repeat_checkins: 1,
    distinct_beers: 2,
  },
  breweries: { distinct: 2, new: 1, previously_discovered: 1 },
  styles: { distinct: 3, new: 1, previously_discovered: 2 },
  cumulative_baseline_checkins: 4,
  cumulative_baseline_discoveries: 3,
  buckets: [
    {
      key: "2026-01-01",
      label: "01 Jan 2026",
      start: "2026-01-01",
      end: "2026-01-01",
      new_discoveries: 1,
      repeat_checkins: 1,
      total_checkins: 2,
      cumulative_checkins: 6,
      cumulative_discoveries: 4,
    },
    {
      key: "2026-01-02",
      label: "02 Jan 2026",
      start: "2026-01-02",
      end: "2026-01-02",
      new_discoveries: 1,
      repeat_checkins: 0,
      total_checkins: 1,
      cumulative_checkins: 7,
      cumulative_discoveries: 5,
    },
  ],
};

const trendsSample = {
  start: "2026-01-01",
  end: "2026-01-02",
  timezone: "Europe/Amsterdam",
  checkin_freshness: {
    export_generated_at: "2026-01-02T10:00:00Z",
    latest_imported_at: "2026-01-02T11:00:00Z",
    undated_export_upper_bound: null,
    latest_checkin_at: "2026-01-01T22:00:00Z",
  },
  daily: [
    { date: "2026-01-01", total: 2, discoveries: 1, repeats: 1 },
    { date: "2026-01-02", total: 0, discoveries: 0, repeats: 0 },
  ],
  weekday: Array.from({ length: 7 }, (_, weekday) => ({
    weekday,
    total: 0,
    discoveries: 0,
    repeats: 0,
    days_in_period: weekday < 2 ? 1 : 0,
  })),
  hourly: Array.from({ length: 24 }, (_, hour) => ({
    hour,
    total: 0,
    discoveries: 0,
    repeats: 0,
  })),
  weekday_hour: Array.from({ length: 168 }, (_, index) => ({
    weekday: Math.floor(index / 24),
    hour: index % 24,
    total: 0,
    discoveries: 0,
    repeats: 0,
  })),
};

function QueryView() {
  const location = useLocation();
  return <output aria-label="Current query">{location.search}</output>;
}

function HistoryControls() {
  const navigate = useNavigate();
  return (
    <>
      <button onClick={() => navigate(-1)}>Browser back</button>
      <button onClick={() => navigate(1)}>Browser forward</button>
    </>
  );
}

function LayoutDebugControls() {
  const navigate = useNavigate();
  return (
    <>
      <button
        onClick={() =>
          navigate(
            "/analytics?period=custom&start=2026-01-01&end=2026-01-02&granularity=week&debugLayout=1",
          )
        }
      >
        Enable layout diagnostics
      </button>
      <button
        onClick={() =>
          navigate(
            "/analytics?period=custom&start=2026-01-01&end=2026-01-02&granularity=week",
          )
        }
      >
        Disable layout diagnostics
      </button>
    </>
  );
}

function renderAnalytics(
  url = "/analytics?period=custom&start=2026-01-01&end=2026-01-02&granularity=day&timezone=Europe%2FAmsterdam",
  includeLayoutDebugControls = false,
) {
  return render(
    <MemoryRouter initialEntries={[url]}>
      <QueryView />
      {includeLayoutDebugControls && <LayoutDebugControls />}
      <Analytics />
    </MemoryRouter>,
  );
}

beforeEach(() => {
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValue({ ok: true, json: async () => sample }),
  );
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  if (originalClipboardDescriptor) {
    Object.defineProperty(navigator, "clipboard", originalClipboardDescriptor);
    originalClipboardDescriptor = undefined;
  } else if (Object.prototype.hasOwnProperty.call(navigator, "clipboard")) {
    Reflect.deleteProperty(navigator, "clipboard");
  }
  vi.restoreAllMocks();
});

test("loads one shared aggregate, renders summary, and preserves URL filters", async () => {
  renderAnalytics();
  expect(await screen.findByText("Check-in Breakdown")).toBeInTheDocument();
  expect(screen.getByLabelText("Check-in summary")).toHaveTextContent("3");
  expect(screen.getByLabelText("Check-in summary")).toHaveTextContent("2");
  expect(screen.getByLabelText("Current query")).toHaveTextContent(
    "period=custom",
  );
  for (const [kind, counts] of [
    ["breweries", [2, 1, 1]],
    ["styles", [3, 1, 2]],
  ] as const) {
    for (const [i, label, discovery] of [
      [0, "Distinct", "all"],
      [1, "New", "new"],
      [2, "Previously discovered", "previous"],
    ] as const) {
      const row = screen.getByRole("link", { name: `${label} ${kind}` });
      const url = new URL(
        row.getAttribute("href") ?? "",
        window.location.origin,
      );
      expect(url.pathname).toBe(`/explore/${kind}`);
      expect(url.searchParams.get("start")).toBe("2026-01-01");
      expect(url.searchParams.get("end")).toBe("2026-01-02");
      expect(url.searchParams.get("timezone")).toBe("Europe/Amsterdam");
      expect(url.searchParams.get("discovery")).toBe(discovery);
      expect(url.searchParams.get("from")).toContain("granularity=day");
      expect(row.closest("dt")?.nextElementSibling).toHaveTextContent(
        String(counts[i]),
      );
    }
  }
  expect(globalThis.fetch).toHaveBeenCalledTimes(1);
  expect(fetchInputUrl(vi.mocked(globalThis.fetch).mock.calls[0][0])).toContain(
    "granularity=day",
  );
  vi.mocked(globalThis.fetch).mockResolvedValueOnce(
    Response.json({
      ...sample,
      start: "2026-01-02",
      buckets: sample.buckets.slice(1),
      summary: {
        total_checkins: 1,
        new_discoveries: 1,
        repeat_checkins: 0,
        distinct_beers: 1,
      },
      breweries: { distinct: 1, new: 0, previously_discovered: 1 },
      styles: { distinct: 1, new: 1, previously_discovered: 0 },
    }),
  );
  fireEvent.change(screen.getByLabelText("Start date"), {
    target: { value: "2026-01-02" },
  });
  await waitFor(() => {
    const link = screen.getByRole("link", {
      name: "Previously discovered breweries",
    });
    expect(link).toHaveAttribute(
      "href",
      expect.stringContaining("start=2026-01-02"),
    );
  });
  expect(
    screen.queryByRole("link", { name: "New breweries" }),
  ).not.toBeInTheDocument();
  expect(globalThis.fetch).toHaveBeenCalledTimes(2);
});

test("layout diagnostics are opt-in and available with debugLayout=1", async () => {
  const { unmount } = renderAnalytics();
  expect(
    screen.queryByRole("complementary", { name: "Layout diagnostics" }),
  ).not.toBeInTheDocument();
  unmount();

  renderAnalytics(
    "/analytics?period=custom&start=2026-01-01&end=2026-01-02&granularity=week&debugLayout=1",
  );
  expect(
    await screen.findByRole("complementary", { name: "Layout diagnostics" }),
  ).toBeInTheDocument();
  expect(screen.getByText(/No overflow captured/)).toBeInTheDocument();
  expect(
    screen.getByRole("button", { name: "Pause capture" }),
  ).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Clear" })).toBeInTheDocument();
  expect(
    screen.getByRole("button", { name: "Copy / export JSON" }),
  ).toBeInTheDocument();
});

test("layout diagnostics react to query changes and survive filter canonicalization", async () => {
  renderAnalytics(undefined, true);
  expect(
    screen.queryByRole("complementary", { name: "Layout diagnostics" }),
  ).not.toBeInTheDocument();

  fireEvent.click(
    screen.getByRole("button", { name: "Enable layout diagnostics" }),
  );
  expect(
    await screen.findByRole("complementary", { name: "Layout diagnostics" }),
  ).toBeInTheDocument();
  await waitFor(() =>
    expect(screen.getByLabelText("Current query")).toHaveTextContent(
      "debugLayout=1",
    ),
  );

  fireEvent.click(
    screen.getByRole("button", { name: "Disable layout diagnostics" }),
  );
  await waitFor(() =>
    expect(
      screen.queryByRole("complementary", { name: "Layout diagnostics" }),
    ).not.toBeInTheDocument(),
  );
});

test("capture controls pause and resume recording; JSON export includes incidents", async () => {
  const writeText = vi
    .fn<Clipboard["writeText"]>()
    .mockResolvedValue(undefined);
  originalClipboardDescriptor = Object.getOwnPropertyDescriptor(
    navigator,
    "clipboard",
  );
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: { writeText },
  });
  vi.spyOn(window, "scrollX", "get").mockReturnValue(4);

  renderAnalytics(
    "/analytics?period=custom&start=2026-01-01&end=2026-01-02&granularity=week&debugLayout=1",
  );
  await screen.findByRole("complementary", { name: "Layout diagnostics" });
  fireEvent.click(screen.getByRole("button", { name: "Pause capture" }));
  const output = screen.getByText(/samples · .* incidents/);
  const pausedOutput = output.textContent;
  window.dispatchEvent(new Event("resize"));
  expect(output).toHaveTextContent(pausedOutput ?? "");

  fireEvent.click(screen.getByRole("button", { name: "Start capture" }));
  expect(await screen.findByText("OVERFLOW CAPTURED")).toBeInTheDocument();

  fireEvent.click(screen.getByRole("button", { name: "Copy / export JSON" }));
  await waitFor(() => expect(writeText).toHaveBeenCalledOnce());
  const exported = asRecord(JSON.parse(writeText.mock.calls[0][0]));
  const incidents = asArray(exported?.incidents);
  expect(incidents).toHaveLength(1);
  const samples = asArray(asRecord(incidents?.[0])?.samples);
  expect(samples?.some((entry) => Boolean(asRecord(entry)?.anomaly))).toBe(
    true,
  );
});

test("supports cumulative/activity controls and period changes", async () => {
  renderAnalytics();
  await screen.findByText("Check-in Breakdown");
  fireEvent.click(screen.getByRole("button", { name: "Cumulative" }));
  expect(screen.getByRole("button", { name: "Cumulative" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  fireEvent.click(screen.getByLabelText("Cumulative discoveries"));
  fireEvent.change(screen.getByLabelText("Reporting period"), {
    target: { value: "last_30" },
  });
  await waitFor(() => expect(globalThis.fetch).toHaveBeenCalledTimes(2));
  expect(screen.getByLabelText("Current query")).toHaveTextContent(
    "period=last_30",
  );
});

test("drills from both charts through shared annual, monthly, and daily views", async () => {
  const bucket = (key: string, label: string, start: string, end: string) => ({
    ...sample.buckets[0],
    key,
    label,
    start,
    end,
  });
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL) => {
      const url = new URL(fetchInputUrl(input), "http://localhost");
      const granularity = url.searchParams.get("granularity");
      const result =
        granularity === "year"
          ? {
              ...sample,
              start: "2024-01-01",
              end: "2025-12-31",
              granularity: "year",
              summary: { ...sample.summary, total_checkins: 40 },
              buckets: [
                bucket("2024", "2024", "2024-01-01", "2024-12-31"),
                bucket("2025", "2025", "2025-01-01", "2025-12-31"),
              ],
            }
          : granularity === "month"
            ? {
                ...sample,
                start: "2025-01-01",
                end: "2025-12-31",
                granularity: "month",
                summary: { ...sample.summary, total_checkins: 20 },
                buckets: [
                  bucket("2025-03", "Mar 2025", "2025-03-01", "2025-03-31"),
                ],
              }
            : {
                ...sample,
                start: "2025-03-01",
                end: "2025-03-31",
                summary: { ...sample.summary, total_checkins: 3 },
              };
      return { ok: true, json: async () => result };
    }),
  );
  renderAnalytics(
    "/analytics?period=custom&start=2024-01-01&end=2025-12-31&granularity=auto&timezone=Europe%2FAmsterdam",
  );
  expect(await screen.findByText("40")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Open 2025" }));
  expect(await screen.findByText("20")).toBeInTheDocument();
  expect(screen.getByLabelText("Analytics drilldown")).toHaveTextContent(
    "2025",
  );
  fireEvent.click(screen.getByRole("button", { name: "Open Mar 2025" }));
  await waitFor(() =>
    expect(
      within(screen.getByLabelText("Check-in summary")).getByText("3"),
    ).toBeInTheDocument(),
  );
  expect(screen.getByLabelText("Analytics drilldown")).toHaveTextContent(
    "March",
  );
  expect(screen.getByText("Daily detail · deepest level")).toBeInTheDocument();
  const requests = vi
    .mocked(globalThis.fetch)
    .mock.calls.map(
      ([input]) => new URL(fetchInputUrl(input), "http://localhost"),
    );
  expect(requests).toHaveLength(3);
  expect(requests[1].searchParams.get("granularity")).toBe("month");
  expect(requests[1].searchParams.get("start")).toBe("2025-01-01");
  expect(requests[2].searchParams.get("granularity")).toBe("day");
  expect(requests[2].searchParams.get("start")).toBe("2025-03-01");
  expect(requests[2].searchParams.get("end")).toBe("2025-03-31");
});

test("keeps partial reporting boundaries through drilldown and restores URL history", async () => {
  const monthly = {
    ...sample,
    granularity: "month",
    buckets: [
      {
        ...sample.buckets[0],
        key: "2025-03",
        label: "Mar 2025",
        start: "2025-03-15",
        end: "2025-03-31",
      },
      {
        ...sample.buckets[0],
        key: "2025-08",
        label: "Aug 2025",
        start: "2025-08-01",
        end: "2025-08-20",
      },
    ],
  };
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL) => {
      const url = new URL(fetchInputUrl(input), "http://localhost");
      const result =
        url.searchParams.get("granularity") === "month" ? monthly : sample;
      return { ok: true, json: async () => result };
    }),
  );
  render(
    <MemoryRouter
      initialEntries={[
        "/analytics?period=custom&start=2025-03-15&end=2025-08-20&granularity=auto&timezone=Europe%2FAmsterdam",
      ]}
    >
      <HistoryControls />
      <QueryView />
      <Analytics />
    </MemoryRouter>,
  );
  expect(await screen.findAllByText("Mar 2025")).toHaveLength(2);
  fireEvent.click(screen.getAllByRole("button", { name: "Open Mar 2025" })[0]);
  await screen.findByText("Daily detail · deepest level");
  await waitFor(() =>
    expect(screen.getByLabelText("Current query")).toHaveTextContent(
      "zoom=month%3A2025-03",
    ),
  );
  expect(screen.getByLabelText("Current query")).toHaveTextContent(
    "start=2025-03-15",
  );
  const dailyUrl = new URL(
    fetchInputUrl(vi.mocked(globalThis.fetch).mock.calls.at(-1)?.[0]),
    "http://localhost",
  );
  expect(dailyUrl.searchParams.get("start")).toBe("2025-03-15");
  expect(dailyUrl.searchParams.get("end")).toBe("2025-03-31");

  fireEvent.click(screen.getByRole("button", { name: "2025" }));
  await waitFor(() =>
    expect(screen.getByLabelText("Current query")).toHaveTextContent(
      "zoom=year%3A2025",
    ),
  );
  fireEvent.click(screen.getByRole("button", { name: "Browser back" }));
  await waitFor(() =>
    expect(screen.getByLabelText("Current query")).toHaveTextContent(
      "zoom=month%3A2025-03",
    ),
  );
  fireEvent.click(screen.getByRole("button", { name: "Browser forward" }));
  await waitFor(() =>
    expect(screen.getByLabelText("Current query")).toHaveTextContent(
      "zoom=year%3A2025",
    ),
  );
});

test("pages full-year Daily windows without changing the reporting range", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL) => {
      const url = new URL(fetchInputUrl(input), "http://localhost");
      const total = url.searchParams.get("start") === "2025-01-01" ? 3 : 7;
      return {
        ok: true,
        json: async () => ({
          ...sample,
          start: url.searchParams.get("start"),
          end: url.searchParams.get("end"),
          granularity: "day",
          summary: { ...sample.summary, total_checkins: total },
        }),
      };
    }),
  );
  renderAnalytics(
    "/analytics?period=custom&start=2025-01-01&end=2025-12-31&granularity=day&timezone=Europe%2FAmsterdam",
  );
  expect(
    await screen.findByLabelText("Visible bucket window"),
  ).toHaveTextContent("page 1 of 9");
  const first = new URL(
    fetchInputUrl(vi.mocked(globalThis.fetch).mock.calls[0][0]),
    "http://localhost",
  );
  expect(first.searchParams.get("start")).toBe("2025-01-01");
  expect(first.searchParams.get("end")).toBe("2025-02-14");

  fireEvent.click(screen.getByRole("button", { name: "Next 45 days" }));
  expect(await screen.findByText("7")).toBeInTheDocument();
  expect(screen.getByLabelText("Current query")).toHaveTextContent(
    "start=2025-01-01",
  );
  expect(screen.getByLabelText("Current query")).toHaveTextContent(
    "end=2025-12-31",
  );
  expect(screen.getByLabelText("Current query")).toHaveTextContent("window=1");
  await waitFor(() => expect(globalThis.fetch).toHaveBeenCalledTimes(2));
  const next = new URL(
    fetchInputUrl(vi.mocked(globalThis.fetch).mock.calls[1][0]),
    "http://localhost",
  );
  expect(next.searchParams.get("granularity")).toBe("day");
  expect(next.searchParams.get("start")).toBe("2025-02-15");
  expect(next.searchParams.get("end")).toBe("2025-03-31");
  expect(
    screen.getByText(/Daily buckets · 2025-02-15–2025-03-31/),
  ).toBeInTheDocument();
});

test("bounds multi-year Weekly selections to navigable windows", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL) => {
      const url = new URL(fetchInputUrl(input), "http://localhost");
      return {
        ok: true,
        json: async () => ({
          ...sample,
          start: url.searchParams.get("start"),
          end: url.searchParams.get("end"),
          granularity: "week",
        }),
      };
    }),
  );
  renderAnalytics(
    "/analytics?period=custom&start=2023-01-01&end=2025-12-31&granularity=week&timezone=Europe%2FAmsterdam",
  );
  expect(
    await screen.findByLabelText("Visible bucket window"),
  ).toHaveTextContent("page 1 of 4");
  const first = new URL(
    fetchInputUrl(vi.mocked(globalThis.fetch).mock.calls[0][0]),
    "http://localhost",
  );
  expect(first.searchParams.get("granularity")).toBe("week");
  expect(first.searchParams.get("start")).toBe("2023-01-01");
  expect(first.searchParams.get("end")).toBe("2023-11-05");
  fireEvent.click(screen.getByRole("button", { name: "Next 45 weeks" }));
  await waitFor(() => expect(globalThis.fetch).toHaveBeenCalledTimes(2));
  const next = new URL(
    fetchInputUrl(vi.mocked(globalThis.fetch).mock.calls[1][0]),
    "http://localhost",
  );
  expect(next.searchParams.get("granularity")).toBe("week");
  expect(next.searchParams.get("start")).toBe("2023-11-06");
  expect(next.searchParams.get("end")).toBe("2024-09-15");
  expect(screen.getByLabelText("Current query")).toHaveTextContent(
    "start=2023-01-01",
  );
  expect(screen.getByLabelText("Current query")).toHaveTextContent(
    "end=2025-12-31",
  );
});

test("normalizes malformed zoom URL parameters", async () => {
  renderAnalytics(
    "/analytics?period=custom&start=2025-01-01&end=2025-12-31&granularity=auto&zoom=month%3A2025-99&timezone=Europe%2FAmsterdam",
  );
  expect(
    await screen.findByText(/Invalid analytics URL filters or drilldown/),
  ).toHaveTextContent("Invalid analytics URL filters or drilldown");
  await waitFor(() =>
    expect(screen.getByLabelText("Current query")).not.toHaveTextContent(
      "zoom=",
    ),
  );
});

async function verifyAllTimeManualPaging(
  granularity: "day" | "week",
  expectedFirstEnd: string,
  expectedNextStart: string,
) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL) => {
      const url = new URL(fetchInputUrl(input), "http://localhost");
      const requestStart = url.searchParams.get("start");
      const requestEnd = url.searchParams.get("end");
      const bootstrap = !requestStart && !requestEnd;
      const pageOne = requestStart === "2024-01-01";
      return {
        ok: true,
        json: async () => ({
          ...sample,
          start: bootstrap ? "2024-01-01" : requestStart,
          end: bootstrap ? "2025-12-31" : requestEnd,
          granularity: bootstrap ? "year" : granularity,
          summary: {
            ...sample.summary,
            total_checkins: bootstrap ? 500 : pageOne ? 31 : 47,
          },
          cumulative_baseline_checkins: bootstrap ? 0 : pageOne ? 12 : 43,
          cumulative_baseline_discoveries: bootstrap ? 0 : pageOne ? 8 : 19,
        }),
      };
    }),
  );

  renderAnalytics(
    `/analytics?period=all&granularity=${granularity}&timezone=Europe%2FAmsterdam`,
  );
  expect(
    await screen.findByLabelText("Visible bucket window"),
  ).toHaveTextContent("page 1 of");
  await waitFor(() => expect(globalThis.fetch).toHaveBeenCalledTimes(2));

  const bootstrap = new URL(
    fetchInputUrl(vi.mocked(globalThis.fetch).mock.calls[0][0]),
    "http://localhost",
  );
  expect(bootstrap.searchParams.get("granularity")).toBe("auto");
  expect(bootstrap.searchParams.has("start")).toBe(false);
  expect(bootstrap.searchParams.has("end")).toBe(false);
  const firstPage = new URL(
    fetchInputUrl(vi.mocked(globalThis.fetch).mock.calls[1][0]),
    "http://localhost",
  );
  expect(firstPage.searchParams.get("granularity")).toBe(granularity);
  expect(firstPage.searchParams.get("start")).toBe("2024-01-01");
  expect(firstPage.searchParams.get("end")).toBe(expectedFirstEnd);
  expect(screen.getByLabelText("Current query")).toHaveTextContent(
    "period=all",
  );
  expect(screen.getByLabelText("Current query")).not.toHaveTextContent(
    "start=",
  );
  expect(screen.getByLabelText("Current query")).not.toHaveTextContent("end=");
  expect(screen.getByLabelText("Check-in summary")).toHaveTextContent("31");
  expect(document.querySelector(".analytics-footnote")).toHaveTextContent(
    "Cumulative baseline before range: 12 check-ins and 8 discoveries",
  );

  fireEvent.click(
    screen.getByRole("button", {
      name: granularity === "day" ? "Next 45 days" : "Next 45 weeks",
    }),
  );
  await waitFor(() => expect(globalThis.fetch).toHaveBeenCalledTimes(3));
  const nextPage = new URL(
    fetchInputUrl(vi.mocked(globalThis.fetch).mock.calls[2][0]),
    "http://localhost",
  );
  expect(nextPage.searchParams.get("granularity")).toBe(granularity);
  expect(nextPage.searchParams.get("start")).toBe(expectedNextStart);
  expect(nextPage.searchParams.has("end")).toBe(true);
  expect(screen.getByLabelText("Check-in summary")).toHaveTextContent("47");
  expect(document.querySelector(".analytics-footnote")).toHaveTextContent(
    "Cumulative baseline before range: 43 check-ins and 19 discoveries",
  );
  expect(screen.getByLabelText("Current query")).toHaveTextContent(
    "period=all",
  );
  expect(screen.getByLabelText("Current query")).toHaveTextContent("window=1");
  expect(screen.getByLabelText("Current query")).not.toHaveTextContent(
    "start=",
  );
  expect(screen.getByLabelText("Current query")).not.toHaveTextContent("end=");
}

test("all-time Daily pagination sends bounded dates and preserves cumulative totals", async () => {
  await verifyAllTimeManualPaging("day", "2024-02-14", "2024-02-15");
});

test("all-time Weekly pagination sends bounded dates and preserves cumulative totals", async () => {
  await verifyAllTimeManualPaging("week", "2024-11-10", "2024-11-11");
});

test("ignores out-of-order responses and stale loading/error handlers", async () => {
  type FakeResponse = { ok: boolean; json: () => Promise<unknown> };
  function deferred<T>() {
    let resolve!: (value: T) => void;
    let reject!: (error: Error) => void;
    const promise = new Promise<T>((resolvePromise, rejectPromise) => {
      resolve = resolvePromise;
      reject = rejectPromise;
    });
    return { promise, resolve, reject };
  }
  const pending: ReturnType<typeof deferred<FakeResponse>>[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(() => {
      const request = deferred<FakeResponse>();
      pending.push(request);
      return request.promise;
    }),
  );
  renderAnalytics();
  await waitFor(() => expect(pending).toHaveLength(1));
  fireEvent.change(screen.getByLabelText("Granularity"), {
    target: { value: "week" },
  });
  await waitFor(() => expect(pending).toHaveLength(2));
  fireEvent.change(screen.getByLabelText("Granularity"), {
    target: { value: "month" },
  });
  await waitFor(() => expect(pending).toHaveLength(3));

  // An old completion must neither replace current results nor clear loading.
  pending[0].resolve({ ok: true, json: async () => sample });
  expect(await screen.findByText("Loading analytics…")).toBeInTheDocument();

  const latest = {
    ...sample,
    summary: { ...sample.summary, total_checkins: 99 },
    styles: { distinct: 867, new: 0, previously_discovered: 867 },
  };
  pending[2].resolve({ ok: true, json: async () => latest });
  expect(await screen.findByText("99")).toBeInTheDocument();
  expect(screen.getByRole("region", { name: "Styles" })).toHaveTextContent(
    "867",
  );
  expect(
    screen.queryByRole("link", { name: "New styles" }),
  ).not.toBeInTheDocument();

  // A stale request failure must not replace the successful newest response.
  pending[1].reject(new Error("stale request failure"));
  await waitFor(() => {
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.queryByText("Loading analytics…")).not.toBeInTheDocument();
  });
  expect(screen.getByLabelText("Check-in summary")).toHaveTextContent("99");
});

test("validates reversed custom dates without requesting stale ranges", async () => {
  renderAnalytics();
  await screen.findByText("Check-in Breakdown");
  const before = vi.mocked(globalThis.fetch).mock.calls.length;
  fireEvent.change(screen.getByLabelText("Start date"), {
    target: { value: "2026-02-01" },
  });
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "Start date must be on or before end date",
  );
  await waitFor(() =>
    expect(vi.mocked(globalThis.fetch).mock.calls.length).toBe(before),
  );
});

test("shows fetch errors and empty data feedback", async () => {
  vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("network")));
  renderAnalytics();
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "Analytics are temporarily unavailable",
  );

  cleanup();
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValue({
      ok: false,
      status: 422,
      json: async () => ({ detail: "Choose a coarser granularity." }),
    }),
  );
  renderAnalytics();
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "Choose a coarser granularity.",
  );

  cleanup();
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        ...sample,
        summary: { ...sample.summary, total_checkins: 0 },
        buckets: [],
      }),
    }),
  );
  cleanup();
  renderAnalytics();
  expect(
    await screen.findByText(
      "No check-ins to display for this reporting period.",
    ),
  ).toBeInTheDocument();
});

test("Overview remains the default and explicit overview is canonicalized", async () => {
  renderAnalytics("/analytics");
  expect(await screen.findByText("Check-in Breakdown")).toBeInTheDocument();
  expect(screen.getByRole("tab", { name: "Overview" })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  expect(
    screen.queryByRole("heading", { name: "Drinking Trends" }),
  ).not.toBeInTheDocument();
  await waitFor(() =>
    expect(screen.getByLabelText("Current query")).not.toHaveTextContent(
      "view=",
    ),
  );

  cleanup();
  renderAnalytics("/analytics?view=overview");
  expect(await screen.findByText("Check-in Breakdown")).toBeInTheDocument();
  await waitFor(() =>
    expect(screen.getByLabelText("Current query")).not.toHaveTextContent(
      "view=",
    ),
  );
});

test("invalid view and metric values fall back and are removed from the URL", async () => {
  renderAnalytics(
    "/analytics?period=custom&start=2026-01-01&end=2026-01-02&view=charts&metric=wat",
  );
  expect(await screen.findByText("Check-in Breakdown")).toBeInTheDocument();
  expect(
    await screen.findByText(/Invalid analytics URL filters or drilldown/),
  ).toBeInTheDocument();
  await waitFor(() => {
    expect(screen.getByLabelText("Current query")).not.toHaveTextContent(
      "view=",
    );
    expect(screen.getByLabelText("Current query")).not.toHaveTextContent(
      "metric=",
    );
  });
});

test("invalid trends metric falls back to total without changing the selected view", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => ({ ok: true, json: async () => trendsSample })),
  );
  renderAnalytics(
    "/analytics?period=custom&start=2026-01-01&end=2026-01-02&view=trends&metric=unknown",
  );
  expect(
    await screen.findByRole("grid", { name: /daily activity/ }),
  ).toBeInTheDocument();
  expect(
    screen.getByRole("tabpanel", { name: "Drinking Trends" }),
  ).toHaveAttribute("data-metric", "total");
  await waitFor(() => {
    expect(screen.getByLabelText("Current query")).toHaveTextContent(
      "view=trends",
    );
    expect(screen.getByLabelText("Current query")).not.toHaveTextContent(
      "metric=",
    );
  });
});

test("tabs preserve shared filters and metric, use keyboard navigation, and restore history", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL) =>
      fetchInputUrl(input).includes("drinking-trends")
        ? { ok: true, json: async () => trendsSample }
        : { ok: true, json: async () => sample },
    ),
  );
  render(
    <MemoryRouter
      initialEntries={[
        "/analytics?period=custom&start=2026-01-01&end=2026-01-02&granularity=week&timezone=Europe%2FAmsterdam&metric=discoveries&debugLayout=1",
      ]}
    >
      <HistoryControls />
      <QueryView />
      <Analytics />
    </MemoryRouter>,
  );
  await screen.findByText("Check-in Breakdown");
  const overview = screen.getByRole("tab", { name: "Overview" });
  const trends = screen.getByRole("tab", { name: "Drinking Trends" });
  expect(vi.mocked(globalThis.fetch).mock.calls).toHaveLength(1);

  fireEvent.keyDown(overview, { key: "ArrowRight" });
  expect(trends).toHaveFocus();
  expect(
    await screen.findByRole("grid", { name: /daily activity/ }),
  ).toBeInTheDocument();
  expect(trends).toHaveAttribute("aria-selected", "true");
  expect(
    screen.getByRole("tabpanel", { name: "Drinking Trends" }),
  ).toHaveAttribute("data-metric", "discoveries");
  expect(screen.getByLabelText("Current query")).toHaveTextContent(
    "view=trends",
  );
  expect(screen.getByLabelText("Current query")).toHaveTextContent(
    "metric=discoveries",
  );
  expect(screen.getByLabelText("Current query")).toHaveTextContent(
    "granularity=week",
  );
  expect(screen.getByLabelText("Current query")).toHaveTextContent(
    "debugLayout=1",
  );
  expect(
    screen.getByRole("complementary", { name: "Layout diagnostics" }),
  ).toBeInTheDocument();
  const trendRequest = vi
    .mocked(globalThis.fetch)
    .mock.calls.map(
      ([input]) => new URL(fetchInputUrl(input), "http://localhost"),
    )
    .find(
      (url) =>
        url.pathname.endsWith("drinking-trends") &&
        url.searchParams.get("daily") === "false",
    )!;
  expect(trendRequest.pathname).toBe("/api/v1/analytics/drinking-trends");
  expect(trendRequest.searchParams.get("start")).toBe("2026-01-01");
  expect(trendRequest.searchParams.get("end")).toBe("2026-01-02");
  expect(trendRequest.searchParams.get("timezone")).toBe("Europe/Amsterdam");

  fireEvent.click(screen.getByRole("button", { name: "Browser back" }));
  await waitFor(() =>
    expect(overview).toHaveAttribute("aria-selected", "true"),
  );
  expect(screen.getByLabelText("Current query")).not.toHaveTextContent(
    "view=trends",
  );
  fireEvent.click(screen.getByRole("button", { name: "Browser forward" }));
  await waitFor(() => expect(trends).toHaveAttribute("aria-selected", "true"));

  fireEvent.click(overview);
  expect(await screen.findByText("Check-in Breakdown")).toBeInTheDocument();
  expect(screen.getByLabelText("Granularity")).toHaveValue("week");
  expect(screen.getByLabelText("Current query")).toHaveTextContent(
    "metric=discoveries",
  );
});

test("Back and Forward restore reporting period, custom dates, and granularity from the URL", async () => {
  render(
    <MemoryRouter
      initialEntries={[
        "/analytics?period=last_30&start=2026-05-01&end=2026-05-30&granularity=month&timezone=Europe%2FAmsterdam",
        "/analytics?period=custom&start=2026-03-10&end=2026-04-20&granularity=week&timezone=Europe%2FAmsterdam",
      ]}
      initialIndex={1}
    >
      <HistoryControls />
      <QueryView />
      <Analytics />
    </MemoryRouter>,
  );
  expect(await screen.findByText("Check-in Breakdown")).toBeInTheDocument();
  expect(screen.getByLabelText("Reporting period")).toHaveValue("custom");
  expect(screen.getByLabelText("Start date")).toHaveValue("2026-03-10");
  expect(screen.getByLabelText("Granularity")).toHaveValue("week");

  fireEvent.click(screen.getByRole("button", { name: "Browser back" }));
  await waitFor(() => {
    expect(screen.getByLabelText("Reporting period")).toHaveValue("last_30");
    expect(screen.getByLabelText("Start date")).toHaveValue("2026-05-01");
    expect(screen.getByLabelText("End date")).toHaveValue("2026-05-30");
    expect(screen.getByLabelText("Granularity")).toHaveValue("month");
  });
  let query = new URLSearchParams(
    screen.getByLabelText("Current query").textContent ?? "",
  );
  expect(query.get("period")).toBe("last_30");
  expect(query.get("start")).toBe("2026-05-01");

  fireEvent.click(screen.getByRole("button", { name: "Browser forward" }));
  await waitFor(() => {
    expect(screen.getByLabelText("Reporting period")).toHaveValue("custom");
    expect(screen.getByLabelText("Start date")).toHaveValue("2026-03-10");
    expect(screen.getByLabelText("End date")).toHaveValue("2026-04-20");
    expect(screen.getByLabelText("Granularity")).toHaveValue("week");
  });
  query = new URLSearchParams(
    screen.getByLabelText("Current query").textContent ?? "",
  );
  expect(query.get("period")).toBe("custom");
  expect(query.get("end")).toBe("2026-04-20");
});

test.each(["overview", "trends"])(
  "%s reporting edits clear zoom and pagination without restoring stale URL state",
  async (view) => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => ({
        ok: true,
        json: async () =>
          fetchInputUrl(input).includes("drinking-trends")
            ? trendsSample
            : sample,
      })),
    );
    renderAnalytics(
      `/analytics?period=custom&start=2026-01-01&end=2026-12-31&granularity=auto&zoom=month:2026-08&window=1&view=${view}`,
    );
    await waitFor(() => expect(globalThis.fetch).toHaveBeenCalled());
    fireEvent.change(screen.getByLabelText("Reporting period"), {
      target: { value: "last_30" },
    });
    await waitFor(() => {
      const query = new URLSearchParams(
        screen.getByLabelText("Current query").textContent ?? "",
      );
      expect(query.get("period")).toBe("last_30");
      expect(query.has("zoom")).toBe(false);
      expect(query.has("window")).toBe(false);
    });
    for (const [label, value] of [
      ["Start date", "2026-08-01"],
      ["End date", "2026-08-31"],
    ]) {
      fireEvent.change(screen.getByLabelText(label), { target: { value } });
      await waitFor(() => {
        const query = new URLSearchParams(
          screen.getByLabelText("Current query").textContent ?? "",
        );
        expect(query.get("period")).toBe("custom");
        expect(query.get(label === "Start date" ? "start" : "end")).toBe(value);
        expect(query.has("zoom")).toBe(false);
        expect(query.has("window")).toBe(false);
      });
    }
  },
  15_000,
);

test("trends fetch is scoped to its active view and custom date changes preserve view and metric", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL) =>
      fetchInputUrl(input).includes("drinking-trends")
        ? { ok: true, json: async () => trendsSample }
        : { ok: true, json: async () => sample },
    ),
  );
  renderAnalytics(
    "/analytics?period=custom&start=2026-01-01&end=2026-01-02&view=trends&metric=repeats",
  );
  expect(
    await screen.findByRole("grid", { name: /daily activity/ }),
  ).toBeInTheDocument();
  expect(vi.mocked(globalThis.fetch).mock.calls).toHaveLength(2);
  fireEvent.change(screen.getByLabelText("Start date"), {
    target: { value: "2026-01-02" },
  });
  await waitFor(() => expect(globalThis.fetch).toHaveBeenCalledTimes(4));
  expect(screen.getByLabelText("Current query")).toHaveTextContent(
    "view=trends",
  );
  expect(screen.getByLabelText("Current query")).toHaveTextContent(
    "metric=repeats",
  );
  expect(screen.getByLabelText("Current query")).toHaveTextContent(
    "start=2026-01-02",
  );
});

test("distribution tables expose ordered buckets, exact normalization, URL state, and local metric changes", async () => {
  const weekdayCounts = [10, 8, 3, 4, 5, 2, 7];
  const weekdayDiscoveries = [2, 4, 1, 1, 3, 0, 5];
  const trends = {
    ...trendsSample,
    start: "2026-01-05",
    end: "2026-01-12",
    weekday: weekdayCounts.map((total, weekday) => ({
      weekday,
      total,
      discoveries: weekdayDiscoveries[weekday],
      repeats: total - weekdayDiscoveries[weekday],
      days_in_period: [2, 2, 1, 1, 1, 1, 1][weekday],
    })),
    hourly: Array.from({ length: 24 }, (_, hour) => ({
      hour,
      total: hour === 12 ? 12 : hour === 23 ? 4 : 0,
      discoveries: hour === 12 ? 3 : hour === 23 ? 1 : 0,
      repeats: hour === 12 ? 9 : hour === 23 ? 3 : 0,
    })),
    weekday_hour: Array.from({ length: 168 }, (_, index) => ({
      weekday: Math.floor(index / 24),
      hour: index % 24,
      total: index === 4 * 24 + 20 ? 12 : index === 4 * 24 + 23 ? 4 : 0,
      discoveries: index === 4 * 24 + 20 ? 3 : index === 4 * 24 + 23 ? 1 : 0,
      repeats: index === 4 * 24 + 20 ? 9 : index === 4 * 24 + 23 ? 3 : 0,
    })),
  };
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL) =>
      fetchInputUrl(input).includes("drinking-trends")
        ? { ok: true, json: async () => trends }
        : { ok: true, json: async () => sample },
    ),
  );
  render(
    <MemoryRouter
      initialEntries={[
        "/analytics?period=custom&start=2026-01-05&end=2026-01-12&view=trends&year=2026&metric=total&distribution=average&debugLayout=1",
      ]}
    >
      <HistoryControls />
      <QueryView />
      <Analytics />
    </MemoryRouter>,
  );

  const weekdays = await screen.findByRole("table", {
    name: /Check-ins by Weekday.*All check-ins.*Averages/,
  });
  const hours = screen.getByRole("table", {
    name: /Check-ins by Hour of Day.*All check-ins.*Averages/,
  });
  const weekdayRows = within(weekdays).getAllByRole("row");
  expect(weekdayRows).toHaveLength(8);
  expect(
    weekdayRows.slice(1).map((row) => row.querySelector("th")?.textContent),
  ).toEqual([
    "Monday",
    "Tuesday",
    "Wednesday",
    "Thursday",
    "Friday",
    "Saturday",
    "Sunday",
  ]);
  expect(
    within(weekdays).getByRole("row", { name: /Monday/ }),
  ).toHaveTextContent("Monday102 occurrences5.00");
  expect(within(hours).getAllByRole("row")).toHaveLength(25);
  expect(within(hours).getByRole("row", { name: /00:00/ })).toHaveTextContent(
    "00:0008 calendar days0.00",
  );
  expect(within(hours).getByRole("row", { name: /12:00/ })).toHaveTextContent(
    "12:00128 calendar days1.50",
  );
  const heatmap = screen.getByRole("grid", {
    name: /Check-in Activity by Weekday and Hour.*2026-01-05/,
  });
  expect(within(heatmap).getAllByRole("gridcell")).toHaveLength(168);
  expect(
    within(heatmap).getByRole("gridcell", {
      name: /Friday, 20:00–20:59, 12 all check-ins/,
    }),
  ).toBeInTheDocument();

  const callCount = vi.mocked(globalThis.fetch).mock.calls.length;
  fireEvent.change(screen.getByLabelText("Activity metric"), {
    target: { value: "discoveries" },
  });
  const discoveries = await screen.findByRole("table", {
    name: /Check-ins by Weekday.*New discoveries.*Averages/,
  });
  expect(
    within(discoveries).getByRole("row", { name: /Monday/ }),
  ).toHaveTextContent("Monday22 occurrences1.00");
  const discoveryHours = screen.getByRole("table", {
    name: /Check-ins by Hour of Day.*New discoveries.*Averages/,
  });
  expect(
    within(discoveryHours).getByRole("row", { name: /12:00/ }),
  ).toHaveTextContent("12:0038 calendar days0.38");
  fireEvent.change(screen.getByLabelText("Activity metric"), {
    target: { value: "repeats" },
  });
  const repeats = await screen.findByRole("table", {
    name: /Check-ins by Weekday.*Repeat check-ins.*Averages/,
  });
  expect(
    within(repeats).getByRole("row", { name: /Monday/ }),
  ).toHaveTextContent("Monday82 occurrences4.00");
  const repeatHours = screen.getByRole("table", {
    name: /Check-ins by Hour of Day.*Repeat check-ins.*Averages/,
  });
  expect(
    within(repeatHours).getByRole("row", { name: /12:00/ }),
  ).toHaveTextContent("12:0098 calendar days1.13");
  expect(
    within(heatmap).getByRole("gridcell", {
      name: /Friday, 20:00–20:59, 9 repeat check-ins/,
    }),
  ).toBeInTheDocument();
  fireEvent.change(screen.getByLabelText("Distribution display mode"), {
    target: { value: "total" },
  });
  expect(
    await screen.findAllByRole("table", { name: /Repeat check-ins.*Totals/ }),
  ).toHaveLength(2);
  expect(screen.getByLabelText("Current query")).toHaveTextContent(
    "metric=repeats",
  );
  expect(screen.getByLabelText("Current query")).toHaveTextContent(
    "start=2026-01-05",
  );
  expect(screen.getByLabelText("Current query")).toHaveTextContent(
    "end=2026-01-12",
  );
  expect(screen.getByLabelText("Current query")).toHaveTextContent("year=2026");
  expect(screen.getByLabelText("Current query")).toHaveTextContent(
    "debugLayout=1",
  );
  expect(screen.getByLabelText("Current query")).toHaveTextContent(
    "granularity=auto",
  );
  expect(screen.getByLabelText("Current query")).toHaveTextContent(
    "timezone=Europe%2FAmsterdam",
  );
  expect(vi.mocked(globalThis.fetch).mock.calls).toHaveLength(callCount);

  fireEvent.click(screen.getByRole("button", { name: "Browser back" }));
  expect(
    await screen.findAllByRole("table", { name: /Repeat check-ins.*Averages/ }),
  ).toHaveLength(2);
  expect(screen.getByLabelText("Distribution display mode")).toHaveValue(
    "average",
  );
  expect(vi.mocked(globalThis.fetch).mock.calls).toHaveLength(callCount);
  fireEvent.click(screen.getByRole("button", { name: "Browser forward" }));
  expect(
    await screen.findAllByRole("table", { name: /Repeat check-ins.*Totals/ }),
  ).toHaveLength(2);
  expect(screen.getByLabelText("Distribution display mode")).toHaveValue(
    "total",
  );
  expect(vi.mocked(globalThis.fetch).mock.calls).toHaveLength(callCount);
});

test("weekday axis abbreviations are locale-formatted independently from full names", () => {
  expect(
    Array.from({ length: 7 }, (_, weekday) => weekdayAxisLabel(weekday)),
  ).toEqual(["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]);
  expect(weekdayAxisLabel(0, "fr-FR")).not.toBe("Mon");
});

test("invalid distribution URL state canonicalizes while preserving analytics filters", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL) =>
      fetchInputUrl(input).includes("drinking-trends")
        ? { ok: true, json: async () => trendsSample }
        : { ok: true, json: async () => sample },
    ),
  );
  renderAnalytics(
    "/analytics?period=custom&start=2026-01-01&end=2026-01-02&view=trends&metric=discoveries&distribution=invalid&year=2026&debugLayout=1",
  );
  expect(
    await screen.findByRole("grid", { name: /daily activity/ }),
  ).toBeInTheDocument();
  await waitFor(() =>
    expect(screen.getByLabelText("Current query")).not.toHaveTextContent(
      "distribution=invalid",
    ),
  );
  expect(screen.getByLabelText("Distribution display mode")).toHaveValue(
    "total",
  );
  expect(screen.getByLabelText("Current query")).toHaveTextContent(
    "period=custom",
  );
  expect(screen.getByLabelText("Current query")).toHaveTextContent(
    "view=trends",
  );
  expect(screen.getByLabelText("Current query")).toHaveTextContent(
    "metric=discoveries",
  );
  expect(screen.getByLabelText("Current query")).toHaveTextContent("year=2026");
  expect(screen.getByLabelText("Current query")).toHaveTextContent(
    "debugLayout=1",
  );
});

test("distribution data is keyed to its active reporting range and stale requests cannot replace it", async () => {
  const pending: Array<{
    start: string;
    end: string;
    resolve: (response: { ok: boolean; json: () => Promise<unknown> }) => void;
    reject: (reason: Error) => void;
    signal?: AbortSignal;
  }> = [];
  const aggregateFor = (start: string, end: string, count: number) => ({
    ...trendsSample,
    start,
    end,
    weekday: trendsSample.weekday.map((row, weekday) => ({
      ...row,
      total: weekday === 0 ? count : 0,
      discoveries: weekday === 0 ? count : 0,
      repeats: 0,
      days_in_period: weekday === 0 ? 1 : 0,
    })),
  });
  vi.stubGlobal(
    "fetch",
    vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(fetchInputUrl(input), "http://localhost");
      if (
        url.pathname.endsWith("drinking-trends") &&
        url.searchParams.get("daily") === "false"
      ) {
        return new Promise((resolve, reject) =>
          pending.push({
            start: url.searchParams.get("start")!,
            end: url.searchParams.get("end")!,
            resolve,
            reject,
            signal: init?.signal as AbortSignal | undefined,
          }),
        );
      }
      return Promise.resolve({
        ok: true,
        json: async () =>
          url.pathname.endsWith("drinking-trends") ? trendsSample : sample,
      });
    }),
  );
  renderAnalytics(
    "/analytics?period=custom&start=2026-01-05&end=2026-01-12&view=trends",
  );
  await waitFor(() => expect(pending).toHaveLength(1));
  expect(
    await screen.findByRole("grid", { name: /daily activity/ }),
  ).toBeInTheDocument();
  pending[0].resolve({
    ok: true,
    json: async () => aggregateFor("2026-01-05", "2026-01-12", 5),
  });
  expect(
    await screen.findByRole("table", {
      name: /Check-ins by Weekday.*2026-01-05–2026-01-12/,
    }),
  ).toBeInTheDocument();
  expect(
    screen.getByRole("table", {
      name: /Check-ins by Hour of Day.*2026-01-05–2026-01-12/,
    }),
  ).toBeInTheDocument();

  fireEvent.change(screen.getByLabelText("Start date"), {
    target: { value: "2026-01-06" },
  });
  await waitFor(() => expect(pending).toHaveLength(2));
  expect(pending[0].signal?.aborted).toBe(true);
  expect(
    screen.queryByRole("table", { name: /Check-ins by Weekday/ }),
  ).not.toBeInTheDocument();
  expect(
    screen.queryByRole("table", { name: /Check-ins by Hour of Day/ }),
  ).not.toBeInTheDocument();
  expect(
    screen.getByRole("grid", { name: /daily activity/ }),
  ).toBeInTheDocument();

  fireEvent.change(screen.getByLabelText("Start date"), {
    target: { value: "2026-01-07" },
  });
  await waitFor(() => expect(pending).toHaveLength(3));
  pending[1].resolve({
    ok: true,
    json: async () => aggregateFor("2026-01-06", "2026-01-12", 99),
  });
  expect(
    screen.queryByRole("table", { name: /Check-ins by Weekday/ }),
  ).not.toBeInTheDocument();
  expect(
    screen.queryByRole("table", { name: /Check-ins by Hour of Day/ }),
  ).not.toBeInTheDocument();
  pending[2].resolve({
    ok: true,
    json: async () => aggregateFor("2026-01-07", "2026-01-12", 7),
  });
  const current = await screen.findByRole("table", {
    name: /Check-ins by Weekday.*2026-01-07–2026-01-12/,
  });
  expect(
    within(current).getByRole("row", { name: /Monday/ }),
  ).toHaveTextContent("Monday7");
  expect(screen.queryByText(/99/)).not.toBeInTheDocument();

  fireEvent.change(screen.getByLabelText("Start date"), {
    target: { value: "2026-01-08" },
  });
  await waitFor(() => expect(pending).toHaveLength(4));
  expect(
    screen.queryByRole("table", { name: /Check-ins by Weekday/ }),
  ).not.toBeInTheDocument();
  expect(
    screen.queryByRole("table", { name: /Check-ins by Hour of Day/ }),
  ).not.toBeInTheDocument();
  pending[3].reject(new Error("Distribution service unavailable"));
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "Distribution service unavailable",
  );
  expect(screen.queryByRole("table")).not.toBeInTheDocument();
  expect(
    screen.getByRole("grid", { name: /daily activity/ }),
  ).toBeInTheDocument();
});

test("single-day averages mark weekdays without occurrences as unavailable", async () => {
  const oneDay = {
    ...trendsSample,
    start: "2026-01-05",
    end: "2026-01-05",
    weekday: trendsSample.weekday.map((row, weekday) => ({
      ...row,
      total: weekday === 0 ? 2 : 0,
      discoveries: weekday === 0 ? 1 : 0,
      repeats: weekday === 0 ? 1 : 0,
      days_in_period: weekday === 0 ? 1 : 0,
    })),
  };
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL) =>
      fetchInputUrl(input).includes("drinking-trends")
        ? { ok: true, json: async () => oneDay }
        : { ok: true, json: async () => sample },
    ),
  );
  renderAnalytics(
    "/analytics?period=custom&start=2026-01-05&end=2026-01-05&view=trends&distribution=average",
  );
  const weekdays = await screen.findByRole("table", {
    name: /Check-ins by Weekday.*Averages/,
  });
  expect(
    within(weekdays).getByRole("row", { name: /Monday/ }),
  ).toHaveTextContent("Monday21 occurrences2.00");
  expect(
    within(weekdays).getByRole("row", { name: /Tuesday/ }),
  ).toHaveTextContent("Tuesday00 occurrencesUnavailable (no occurrences)");
});

test("calendar year and metric URL state drive one-year requests without refetching on metric changes", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL) =>
      fetchInputUrl(input).includes("drinking-trends")
        ? { ok: true, json: async () => trendsSample }
        : { ok: true, json: async () => sample },
    ),
  );
  render(
    <MemoryRouter
      initialEntries={[
        "/analytics?period=custom&start=2023-04-15&end=2025-09-30&granularity=week&timezone=Europe%2FAmsterdam&view=trends&year=2024&metric=discoveries&debugLayout=1",
      ]}
    >
      <HistoryControls />
      <QueryView />
      <Analytics />
    </MemoryRouter>,
  );
  expect(
    await screen.findByRole("grid", { name: /daily activity/ }),
  ).toBeInTheDocument();
  expect(screen.getByLabelText("Calendar year")).toHaveValue("2024");
  expect(screen.getByLabelText("Activity metric")).toHaveValue("discoveries");
  expect(screen.getByLabelText("Current query")).toHaveTextContent(
    "granularity=week",
  );
  expect(screen.getByLabelText("Current query")).toHaveTextContent(
    "debugLayout=1",
  );
  const initialRequest = new URL(
    fetchInputUrl(vi.mocked(globalThis.fetch).mock.calls[0][0]),
    "http://localhost",
  );
  expect(initialRequest.pathname).toBe("/api/v1/analytics/drinking-trends");
  expect(initialRequest.searchParams.get("start")).toBe("2024-01-01");
  expect(initialRequest.searchParams.get("end")).toBe("2024-12-31");
  expect(initialRequest.searchParams.get("timezone")).toBe("Europe/Amsterdam");

  fireEvent.change(screen.getByLabelText("Activity metric"), {
    target: { value: "repeats" },
  });
  expect(screen.getByLabelText("Current query")).toHaveTextContent(
    "metric=repeats",
  );
  expect(
    screen.getByRole("tabpanel", { name: "Drinking Trends" }),
  ).toHaveAttribute("data-metric", "repeats");
  expect(globalThis.fetch).toHaveBeenCalledTimes(2);

  fireEvent.change(screen.getByLabelText("Calendar year"), {
    target: { value: "2023" },
  });
  await waitFor(() => expect(globalThis.fetch).toHaveBeenCalledTimes(3));
  const nextRequest = vi
    .mocked(globalThis.fetch)
    .mock.calls.map(
      ([input]) => new URL(fetchInputUrl(input), "http://localhost"),
    )
    .find(
      (url) =>
        url.pathname.endsWith("drinking-trends") &&
        url.searchParams.get("daily") !== "false" &&
        url.searchParams.get("start") === "2023-04-15",
    )!;
  expect(nextRequest.searchParams.get("start")).toBe("2023-04-15");
  expect(nextRequest.searchParams.get("end")).toBe("2023-12-31");
  expect(screen.getByLabelText("Current query")).toHaveTextContent(
    "metric=repeats",
  );
  expect(screen.getByLabelText("Current query")).toHaveTextContent("year=2023");
  expect(screen.getByLabelText("Current query")).toHaveTextContent(
    "debugLayout=1",
  );
  expect(screen.getByLabelText("Current query")).toHaveTextContent(
    "granularity=week",
  );

  fireEvent.click(screen.getByRole("button", { name: "Browser back" }));
  await waitFor(() =>
    expect(screen.getByLabelText("Calendar year")).toHaveValue("2024"),
  );
  expect(screen.getByLabelText("Activity metric")).toHaveValue("repeats");
  fireEvent.click(screen.getByRole("button", { name: "Browser forward" }));
  await waitFor(() =>
    expect(screen.getByLabelText("Calendar year")).toHaveValue("2023"),
  );
  fireEvent.click(screen.getByRole("tab", { name: "Overview" }));
  expect(await screen.findByText("Check-in Breakdown")).toBeInTheDocument();
  expect(screen.getByLabelText("Current query")).toHaveTextContent("year=2023");
  fireEvent.click(screen.getByRole("tab", { name: "Drinking Trends" }));
  expect(
    await screen.findByRole("grid", { name: /daily activity/ }),
  ).toBeInTheDocument();
  expect(screen.getByLabelText("Calendar year")).toHaveValue("2023");
});

test("invalid ineligible calendar year safely falls back and is canonicalized", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => ({ ok: true, json: async () => trendsSample })),
  );
  renderAnalytics(
    "/analytics?period=custom&start=2023-01-01&end=2025-12-31&view=trends&year=1999",
  );
  expect(
    await screen.findByRole("grid", { name: /daily activity/ }),
  ).toBeInTheDocument();
  expect(screen.getByLabelText("Calendar year")).toHaveValue("2025");
  await waitFor(() =>
    expect(screen.getByLabelText("Current query")).not.toHaveTextContent(
      "year=",
    ),
  );
  const request = new URL(
    fetchInputUrl(vi.mocked(globalThis.fetch).mock.calls[0][0]),
    "http://localhost",
  );
  expect(request.searchParams.get("start")).toBe("2025-01-01");
  expect(request.searchParams.get("end")).toBe("2025-12-31");
});

test("explicit calendar years survive overlapping period edits and fall back only when excluded", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL) =>
      fetchInputUrl(input).includes("drinking-trends")
        ? { ok: true, json: async () => trendsSample }
        : { ok: true, json: async () => sample },
    ),
  );
  renderAnalytics(
    "/analytics?period=custom&start=2023-01-01&end=2025-12-31&view=trends&metric=discoveries&granularity=week&debugLayout=1",
  );
  expect(
    await screen.findByRole("grid", { name: /daily activity/ }),
  ).toBeInTheDocument();
  expect(screen.getByLabelText("Calendar year")).toHaveValue("2025");

  // Explicitly select the current default year; its presence now means user-selected.
  fireEvent.change(screen.getByLabelText("Calendar year"), {
    target: { value: "2025" },
  });
  await waitFor(() =>
    expect(screen.getByLabelText("Current query")).toHaveTextContent(
      "year=2025",
    ),
  );
  fireEvent.change(screen.getByLabelText("Start date"), {
    target: { value: "2024-06-01" },
  });
  await waitFor(() => {
    expect(screen.getByLabelText("Calendar year")).toHaveValue("2025");
    expect(screen.getByLabelText("Current query")).toHaveTextContent(
      "year=2025",
    );
  });

  // A historical selection remains explicit even when the period's default differs.
  fireEvent.change(screen.getByLabelText("Calendar year"), {
    target: { value: "2024" },
  });
  await waitFor(() =>
    expect(screen.getByLabelText("Current query")).toHaveTextContent(
      "year=2024",
    ),
  );
  fireEvent.change(screen.getByLabelText("End date"), {
    target: { value: "2025-02-01" },
  });
  await waitFor(() => {
    expect(screen.getByLabelText("Calendar year")).toHaveValue("2024");
    expect(screen.getByLabelText("Current query")).toHaveTextContent(
      "year=2024",
    );
  });

  fireEvent.change(screen.getByLabelText("Start date"), {
    target: { value: "2025-01-01" },
  });
  await waitFor(() => {
    expect(screen.getByLabelText("Calendar year")).toHaveValue("2025");
    expect(screen.getByLabelText("Current query")).not.toHaveTextContent(
      "year=",
    );
  });
  const requests = vi
    .mocked(globalThis.fetch)
    .mock.calls.map(
      ([input]) => new URL(fetchInputUrl(input), "http://localhost"),
    )
    .filter((url) => url.pathname.endsWith("drinking-trends"));
  expect(requests.at(-1)?.searchParams.get("start")).toBe("2025-01-01");
  expect(requests.at(-1)?.searchParams.get("end")).toBe("2025-02-01");
  expect(screen.getByLabelText("Current query")).toHaveTextContent(
    "metric=discoveries",
  );
  expect(screen.getByLabelText("Current query")).toHaveTextContent(
    "granularity=week",
  );
  expect(screen.getByLabelText("Current query")).toHaveTextContent(
    "debugLayout=1",
  );
});

test("Back and Forward restore reporting periods and explicit calendar years together", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => ({ ok: true, json: async () => trendsSample })),
  );
  render(
    <MemoryRouter
      initialEntries={[
        "/analytics?period=custom&start=2024-06-01&end=2025-02-01&view=trends&year=2024&metric=discoveries",
        "/analytics?period=last_year&start=2025-01-01&end=2025-12-31&view=trends&metric=discoveries",
      ]}
      initialIndex={1}
    >
      <HistoryControls />
      <QueryView />
      <Analytics />
    </MemoryRouter>,
  );
  await waitFor(() => {
    expect(
      screen.getByRole("grid", { name: /daily activity/ }),
    ).toBeInTheDocument();
    expect(screen.getByLabelText("Reporting period")).toHaveValue("last_year");
    expect(screen.getByLabelText("Calendar year")).toHaveValue("2025");
    expect(screen.getByLabelText("Current query")).not.toHaveTextContent(
      "year=",
    );
  });

  fireEvent.click(screen.getByRole("button", { name: "Browser back" }));
  await waitFor(() => {
    expect(screen.getByLabelText("Reporting period")).toHaveValue("custom");
    expect(screen.getByLabelText("Start date")).toHaveValue("2024-06-01");
    expect(screen.getByLabelText("End date")).toHaveValue("2025-02-01");
    expect(screen.getByLabelText("Calendar year")).toHaveValue("2024");
  });
  expect(screen.getByLabelText("Current query")).toHaveTextContent("year=2024");

  fireEvent.click(screen.getByRole("button", { name: "Browser forward" }));
  await waitFor(() => {
    expect(screen.getByLabelText("Reporting period")).toHaveValue("last_year");
    expect(screen.getByLabelText("Start date")).toHaveValue("2025-01-01");
    expect(screen.getByLabelText("End date")).toHaveValue("2025-12-31");
    expect(screen.getByLabelText("Calendar year")).toHaveValue("2025");
  });
  expect(screen.getByLabelText("Current query")).not.toHaveTextContent("year=");
});

test("all time uses M7 bounds but requests only the selected calendar-year intersection", async () => {
  vi.setSystemTime(new Date("2026-12-13T12:00:00Z"));
  let historyBoundsRequests = 0;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL) => {
      const url = new URL(fetchInputUrl(input), "http://localhost");
      if (url.pathname.endsWith("drinking-trends")) {
        return { ok: true, json: async () => trendsSample };
      }
      historyBoundsRequests++;
      return {
        ok: true,
        json: async () => ({
          ...sample,
          start: historyBoundsRequests === 1 ? "2019-01-01" : "2020-06-01",
          end: "2026-12-31",
          granularity: "year",
          buckets: [
            {
              ...sample.buckets[0],
              key: historyBoundsRequests === 1 ? "2024" : "2025",
              label: historyBoundsRequests === 1 ? "2024" : "2025",
              start: historyBoundsRequests === 1 ? "2024-01-01" : "2025-01-01",
              end: historyBoundsRequests === 1 ? "2024-12-31" : "2025-12-31",
              total_checkins: 10,
            },
          ],
        }),
      };
    }),
  );
  renderAnalytics("/analytics?period=all&view=trends&metric=total&year=2024");
  expect(
    await screen.findByRole("grid", { name: /daily activity/ }),
  ).toBeInTheDocument();
  const requests = vi
    .mocked(globalThis.fetch)
    .mock.calls.map(
      ([input]) => new URL(fetchInputUrl(input), "http://localhost"),
    );
  expect(requests).toHaveLength(3);
  expect(requests[0].pathname).toBe("/api/v1/analytics/checkins");
  expect(requests[0].searchParams.has("start")).toBe(false);
  expect(requests[1].pathname).toBe("/api/v1/analytics/drinking-trends");
  expect(screen.getByLabelText("Calendar year")).toHaveValue("2024");
  expect(screen.getByLabelText("Current query")).toHaveTextContent("year=2024");
  expect(requests[1].searchParams.get("start")).toBe("2024-01-01");
  expect(requests[1].searchParams.get("end")).toBe("2024-12-31");
  expect(requests[2].searchParams.get("daily")).toBe("false");
  expect(requests[2].searchParams.get("start")).toBe("2019-01-01");
  expect(requests[2].searchParams.get("end")).toBe("2026-12-31");
  expect(
    screen.getByLabelText("Drinking Trends reporting period"),
  ).toHaveTextContent("2019-01-01–2026-12-31");
  fireEvent.change(screen.getByLabelText("Calendar year"), {
    target: { value: "2025" },
  });
  await waitFor(() => expect(globalThis.fetch).toHaveBeenCalledTimes(4));
  expect(
    await screen.findByRole("grid", { name: /daily activity/ }),
  ).toBeInTheDocument();
  expect(screen.getByLabelText("Reporting period")).toHaveValue("all");
  expect(screen.getByLabelText("Calendar year")).toHaveValue("2025");
  const yearRequest = vi
    .mocked(globalThis.fetch)
    .mock.calls.map(
      ([input]) => new URL(fetchInputUrl(input), "http://localhost"),
    )
    .find(
      (url) =>
        url.pathname.endsWith("drinking-trends") &&
        url.searchParams.get("daily") !== "false" &&
        url.searchParams.get("start") === "2025-01-01",
    )!;
  expect(yearRequest.pathname).toBe("/api/v1/analytics/drinking-trends");
  expect(yearRequest.searchParams.get("start")).toBe("2025-01-01");
  expect(yearRequest.searchParams.get("end")).toBe("2025-12-31");
  expect(screen.getByLabelText("Current query")).toHaveTextContent("year=2025");

  fireEvent.change(screen.getByLabelText("Reporting period"), {
    target: { value: "this_year" },
  });
  await waitFor(() =>
    expect(screen.getByLabelText("Calendar year")).toHaveValue("2026"),
  );
  fireEvent.change(screen.getByLabelText("Reporting period"), {
    target: { value: "all" },
  });
  await waitFor(() => expect(historyBoundsRequests).toBe(2));
  await waitFor(() =>
    expect(
      screen.getByLabelText("Drinking Trends reporting period"),
    ).toHaveTextContent("2020-06-01–2026-12-31"),
  );
  const refreshedRequest = vi
    .mocked(globalThis.fetch)
    .mock.calls.map(
      ([input]) => new URL(fetchInputUrl(input), "http://localhost"),
    )
    .find(
      (url) =>
        url.pathname.endsWith("drinking-trends") &&
        url.searchParams.get("daily") === "false" &&
        url.searchParams.get("start") === "2020-06-01",
    )!;
  expect(refreshedRequest.pathname).toBe("/api/v1/analytics/drinking-trends");
  expect(screen.getByLabelText("Calendar year")).toHaveValue("2025");
  expect(refreshedRequest.searchParams.get("start")).toBe("2020-06-01");
  expect(refreshedRequest.searchParams.get("end")).toBe("2026-12-31");
  expect(screen.getByLabelText("Current query")).not.toHaveTextContent("year=");
});

test("explicit All-time year survives asynchronous M7 bounds resolution", async () => {
  let resolveHistory!: (response: {
    ok: boolean;
    json: () => Promise<unknown>;
  }) => void;
  vi.stubGlobal(
    "fetch",
    vi.fn((input: RequestInfo | URL) => {
      if (fetchInputUrl(input).includes("drinking-trends")) {
        return Promise.resolve({ ok: true, json: async () => trendsSample });
      }
      return new Promise((resolve) => {
        resolveHistory = resolve;
      });
    }),
  );
  renderAnalytics("/analytics?period=all&view=trends&year=2024");
  await waitFor(() => expect(globalThis.fetch).toHaveBeenCalledTimes(1));
  expect(screen.getByLabelText("Current query")).toHaveTextContent("year=2024");
  expect(globalThis.fetch).toHaveBeenCalledTimes(1);

  resolveHistory({
    ok: true,
    json: async () => ({
      ...sample,
      start: "2019-01-01",
      end: "2026-12-31",
      granularity: "year",
      buckets: [
        {
          ...sample.buckets[0],
          key: "2024",
          label: "2024",
          start: "2024-01-01",
          end: "2024-12-31",
          total_checkins: 3,
        },
      ],
    }),
  });

  expect(
    await screen.findByRole("grid", { name: /daily activity/ }),
  ).toBeInTheDocument();
  expect(screen.getByLabelText("Calendar year")).toHaveValue("2024");
  expect(screen.getByLabelText("Current query")).toHaveTextContent("year=2024");
  const trendRequest = new URL(
    fetchInputUrl(vi.mocked(globalThis.fetch).mock.calls.at(-1)?.[0]),
    "http://localhost",
  );
  expect(trendRequest.pathname).toBe("/api/v1/analytics/drinking-trends");
  expect(trendRequest.searchParams.get("start")).toBe("2019-01-01");
  expect(trendRequest.searchParams.get("end")).toBe("2026-12-31");
});

test("all time with empty M7 history does not call trends and explains unsupported history clearly", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => ({
      ok: true,
      json: async () => ({
        ...sample,
        start: null,
        end: null,
        summary: { ...sample.summary, total_checkins: 0 },
        buckets: [],
      }),
    })),
  );
  renderAnalytics("/analytics?period=all&view=trends");
  expect(
    await screen.findByText("No check-ins are available for All time."),
  ).toBeInTheDocument();
  expect(globalThis.fetch).toHaveBeenCalledTimes(1);
});

test("trends handles empty aggregates and ignores stale period responses", async () => {
  const pending: Array<{
    resolve: (response: { ok: boolean; json: () => Promise<unknown> }) => void;
    signal?: AbortSignal;
  }> = [];
  vi.stubGlobal(
    "fetch",
    vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      if (!fetchInputUrl(input).includes("drinking-trends")) {
        return Promise.resolve({ ok: true, json: async () => sample });
      }
      return new Promise((resolve) =>
        pending.push({
          resolve,
          signal: init?.signal as AbortSignal | undefined,
        }),
      );
    }),
  );
  renderAnalytics(
    "/analytics?period=custom&start=2026-01-01&end=2026-01-02&view=trends",
  );
  await waitFor(() => expect(pending).toHaveLength(2));
  fireEvent.change(screen.getByLabelText("Start date"), {
    target: { value: "2026-01-02" },
  });
  await waitFor(() => expect(pending).toHaveLength(4));
  expect(pending[0].signal?.aborted).toBe(true);
  expect(pending[1].signal?.aborted).toBe(true);
  pending[0].resolve({ ok: true, json: async () => trendsSample });
  expect(screen.getByText("Loading calendar activity…")).toBeInTheDocument();
  const noActivity = {
    ...trendsSample,
    daily: trendsSample.daily.map((day) => ({
      ...day,
      total: 0,
      discoveries: 0,
      repeats: 0,
    })),
  };
  pending[1].resolve({ ok: true, json: async () => trendsSample });
  pending[2].resolve({ ok: true, json: async () => noActivity });
  pending[3].resolve({
    ok: true,
    json: async () => noActivity,
  });
  expect(
    await screen.findByText(
      /No recorded check-ins in 2026 for the selected reporting period/,
    ),
  ).toBeInTheDocument();
});

const overviewUrl =
  "/analytics?period=custom&start=2026-01-01&end=2026-01-02&granularity=day";
const trendsUrl = `${overviewUrl}&view=trends&year=2026`;
const summaryResponse = (distinct_beers: number) =>
  Response.json({
    total_checkins: 2,
    distinct_beers,
    rated_checkins: 1,
    average_rating: 4,
  });
const chartSelection = () =>
  within(screen.getByRole("region", { name: "Chart selection" }));
const click = (name: string) =>
  fireEvent.click(screen.getByRole("button", { name }));
const selectMode = (mode: string) =>
  fireEvent.change(screen.getByLabelText("Distribution display mode"), {
    target: { value: mode },
  });
const anchorParams = (name = "Explore check-ins") =>
  new URL(
    chartSelection().getByRole("link", { name }).getAttribute("href")!,
    "https://hopstats.example",
  ).searchParams;

const interactiveTrends = {
  ...trendsSample,
  weekday: trendsSample.weekday.map((row) =>
    row.weekday === 3
      ? { ...row, total: 2, discoveries: 1, repeats: 1, days_in_period: 1 }
      : { ...row, days_in_period: row.weekday === 4 ? 1 : 0 },
  ),
  hourly: trendsSample.hourly.map((row) =>
    row.hour === 0 ? { ...row, total: 2, discoveries: 1, repeats: 1 } : row,
  ),
  weekday_hour: trendsSample.weekday_hour.map((row) =>
    row.weekday === 3 && row.hour === 0
      ? { ...row, total: 2, discoveries: 1, repeats: 1 }
      : row,
  ),
};

function mockSelectionApis(
  summary: (url: URL, init: RequestInit) => Response | Promise<Response> = () =>
    summaryResponse(1),
  {
    overview = () => Response.json(sample),
    trends = () => Response.json(interactiveTrends),
  }: {
    overview?: (url: URL) => Response | Promise<Response>;
    trends?: (url: URL) => Response | Promise<Response>;
  } = {},
) {
  const summaries = vi.fn(summary);
  const scopes = vi.fn(checkinResults);
  vi.stubGlobal(
    "fetch",
    vi.fn((input: string, init: RequestInit) => {
      const url = new URL(input, "http://localhost");
      if (url.pathname.endsWith("/checkins/summary"))
        return Promise.resolve(summaries(url, init));
      if (url.pathname.endsWith("/analytics/checkins"))
        return Promise.resolve(overview(url));
      if (url.pathname.endsWith("/drinking-trends"))
        return Promise.resolve(trends(url));
      if (url.pathname.endsWith("/explore/checkins"))
        return Promise.resolve(Response.json(scopes(url.searchParams)));
      throw new Error(`Unexpected request ${url}`);
    }),
  );
  return { summaries, scopes };
}

test("activity and cumulative selections preserve their exact scopes through browser history", async () => {
  const { summaries } = mockSelectionApis();
  render(
    <MemoryRouter initialEntries={[overviewUrl]}>
      <QueryView />
      <HistoryControls />
      <Analytics />
    </MemoryRouter>,
  );
  const first = await screen.findByRole("button", {
    name: "Select 01 Jan 2026",
  });
  fireEvent.focus(first);
  expect(summaries).not.toHaveBeenCalled();
  fireEvent.click(first);
  expect(chartSelection().getByRole("heading")).toHaveTextContent(
    "01 Jan 2026",
  );
  expect(anchorParams().get("start")).toBe("2026-01-01");
  expect(anchorParams().get("end")).toBe("2026-01-01");
  const beers = anchorParams("Explore matching beers");
  expect(beers.get("view")).toBe("beers");
  expect(beers.get("original")).toBe(anchorParams().get("original"));
  click("Cumulative");
  expect(screen.queryByRole("region", { name: "Chart selection" })).toBeNull();
  click("Select 02 Jan 2026");
  expect(
    chartSelection().getByText(/Cumulative through 2026-01-02/),
  ).toBeVisible();
  expect(chartSelection().getByText("7")).toBeVisible();
  expect(anchorParams().has("start")).toBe(false);
  expect(anchorParams().get("range")).toBe("cumulative");
  expect(anchorParams().get("from")).toContain("mode=cumulative");
  click("Browser back");
  click("Browser back");
  expect(
    await screen.findByRole("region", { name: "Chart selection" }),
  ).toHaveTextContent("01 Jan 2026");
  click("Browser forward");
  click("Browser forward");
  expect(
    await screen.findByRole("region", { name: "Chart selection" }),
  ).toHaveTextContent("Cumulative through");
  click("Clear selection");
  expect(screen.getByLabelText("Current query")).not.toHaveTextContent(
    "selection_chart",
  );
});

test("calendar and recurring points commit independently of previews and average mode", async () => {
  const { summaries } = mockSelectionApis();
  renderAnalytics(trendsUrl);
  const calendar = await screen.findByRole("gridcell", {
    name: /1 January 2026: 2 recorded check-ins/,
  });
  fireEvent.focus(calendar);
  expect(summaries).not.toHaveBeenCalled();
  fireEvent.click(calendar);
  expect(anchorParams().get("start")).toBe("2026-01-01");
  expect(anchorParams().get("end")).toBe("2026-01-01");

  click("Select Thursday");
  expect(anchorParams().get("weekday")).toBe("3");
  expect(anchorParams().get("end")).toBe("2026-01-02");
  const count = summaries.mock.calls.length;
  selectMode("average");
  expect(chartSelection().getByText("2.00")).toBeVisible();
  expect(summaries).toHaveBeenCalledTimes(count);

  click("Select 00:00–01:00");
  expect(anchorParams().get("hour")).toBe("0");
  expect(anchorParams().has("weekday")).toBe(false);
  expect(chartSelection().getByText("1.00")).toBeVisible();

  const cell = screen.getByRole("gridcell", { name: /Thursday, 00:00–00:59/ });
  fireEvent.keyDown(cell, { key: "Enter" });
  expect(anchorParams().get("weekday")).toBe("3");
  expect(anchorParams().get("hour")).toBe("0");
  const selectedCalls = summaries.mock.calls.length;
  fireEvent.pointerEnter(
    screen.getByRole("gridcell", { name: /Thursday, 01:00–01:59/ }),
  );
  expect(anchorParams().get("hour")).toBe("0");
  expect(summaries).toHaveBeenCalledTimes(selectedCalls);
  fireEvent.change(screen.getByLabelText("Activity metric"), {
    target: { value: "repeats" },
  });
  expect(anchorParams().get("activity")).toBe("repeats");
  expect(anchorParams().get("hour")).toBe("0");
  expect(chartSelection().getByText("1.00")).toBeVisible();

  click("Select Monday");
  expect(
    chartSelection().getByText("Unavailable (no occurrences)"),
  ).toBeVisible();
  expect(
    chartSelection().getByRole("button", { name: "Explore check-ins" }),
  ).toBeDisabled();
  fireEvent.click(screen.getByRole("tab", { name: "Overview" }));
  expect(screen.getByLabelText("Current query")).not.toHaveTextContent(
    "selection_chart",
  );
});

test("summary requests abort on selection changes and a late response cannot replace current results", async () => {
  let finish: (value: Response) => void = () => undefined;
  const { summaries, scopes } = mockSelectionApis(() =>
    summaries.mock.calls.length === 1
      ? new Promise<Response>((resolve) => {
          finish = resolve;
        })
      : Response.json({}, { status: 503 }),
  );
  renderAnalytics(
    `${overviewUrl}&selection_chart=activity&selection_bucket=2026-01-01`,
  );
  expect(await screen.findByText("Loading…", { exact: true })).toBeVisible();
  expect(
    chartSelection().getByRole("link", { name: "Explore check-ins" }),
  ).toBeVisible();
  click("Select 02 Jan 2026");
  expect(await screen.findByText("Unavailable", { exact: true })).toBeVisible();
  expect(summaries.mock.calls[0][1].signal?.aborted).toBe(true);
  await act(async () => finish(summaryResponse(99)));
  expect(
    chartSelection().getByText("Unavailable", { exact: true }),
  ).toBeVisible();
  expect(chartSelection().queryByText("99")).toBeNull();
  expect(scopes).not.toHaveBeenCalled();
  click("Clear selection");
  expect(summaries.mock.calls[1][1].signal?.aborted).toBe(true);
});

test.each([
  "selection_chart=activity&selection_bucket=2026-01-03",
  "selection_chart=activity&selection_bucket=2026-01-01&selection_hour=0",
  "selection_chart=activity&selection_bucket=2026-01-01&selection_bucket=2026-01-02",
  "selection_chart=cumulative&selection_bucket=2026-01-01",
])(
  "discards incompatible and obsolete Analytics selection %s",
  async (metadata) => {
    const { summaries } = mockSelectionApis();
    renderAnalytics(`${overviewUrl}&${metadata}`);
    await screen.findByRole("button", { name: "Select 01 Jan 2026" });
    await waitFor(() =>
      expect(screen.getByLabelText("Current query")).not.toHaveTextContent(
        "selection_chart",
      ),
    );
    expect(summaries).not.toHaveBeenCalled();
  },
);

test("returning after modifying Explorer filters restores the original committed chart selection", async () => {
  const { scopes } = mockSelectionApis();
  render(
    <MemoryRouter
      initialEntries={[
        `${trendsUrl}&distribution=average&selection_chart=weekday_hour&selection_weekday=3&selection_hour=0`,
      ]}
    >
      <Routes>
        <Route path="/analytics" element={<Analytics />} />
        <Route path="/explore/checkins" element={<ExplorerCheckins />} />
      </Routes>
    </MemoryRouter>,
  );
  const explore = await screen.findByRole("link", {
    name: "Explore matching beers",
  });
  fireEvent.click(explore);
  await waitFor(() => expect(scopes).toHaveBeenCalled());
  click("Remove Local hour filter");
  expect(
    await screen.findByText(
      /Current filters differ from the original selection/,
    ),
  ).toBeInTheDocument();
  fireEvent.click(screen.getByRole("link", { name: /Back to Analytics/ }));
  expect(
    await screen.findByRole("heading", { name: "Thursday, 00:00–00:59" }),
  ).toBeVisible();
  expect(screen.getByLabelText("Distribution display mode")).toHaveValue(
    "average",
  );
  expect(anchorParams().get("hour")).toBe("0");
  expect(anchorParams().get("weekday")).toBe("3");
});

test("recomputes a retained bucket after reporting edits and clears on zoom or incompatible granularity", async () => {
  const requests = vi.fn((input: string) => {
    const url = new URL(input, "http://localhost");
    if (url.pathname.endsWith("/summary"))
      return Promise.resolve(summaryResponse(1));
    const { searchParams } = url;
    const start = searchParams.get("start")!;
    const end = searchParams.get("end")!;
    const granularity = searchParams.get("granularity");
    return Promise.resolve(
      Response.json({
        ...sample,
        start,
        end,
        granularity,
        buckets: [
          {
            ...sample.buckets[0],
            key: granularity === "month" ? "2026-01" : start,
            label: granularity === "month" ? "Jan 2026" : "02 Jan 2026",
            start,
            end,
          },
        ],
      }),
    );
  });
  vi.stubGlobal("fetch", requests);
  renderAnalytics(
    `${overviewUrl.replace("granularity=day", "granularity=month")}&selection_chart=activity&selection_bucket=2026-01`,
  );
  await screen.findByRole("region", { name: "Chart selection" });
  expect(anchorParams().get("start")).toBe("2026-01-01");
  fireEvent.change(screen.getByLabelText("Start date"), {
    target: { value: "2026-01-02" },
  });
  await waitFor(() => expect(anchorParams().get("start")).toBe("2026-01-02"));
  expect(anchorParams().get("end")).toBe("2026-01-02");
  click("Zoom into Jan 2026");
  await waitFor(() =>
    expect(screen.getByLabelText("Current query")).toHaveTextContent(
      "zoom=month",
    ),
  );
  expect(screen.queryByRole("region", { name: "Chart selection" })).toBeNull();
  fireEvent.click(
    await screen.findByRole("button", { name: "Select Jan 2026" }),
  );
  fireEvent.change(screen.getByLabelText("Granularity"), {
    target: { value: "day" },
  });
  await screen.findByRole("button", { name: "Select 02 Jan 2026" });
  await waitFor(() =>
    expect(screen.getByLabelText("Current query")).not.toHaveTextContent(
      "selection_chart",
    ),
  );
});

function pendingResponse() {
  let resolve!: (response: Response) => void;
  const response = new Promise<Response>((finish) => {
    resolve = finish;
  });
  return { response, resolve };
}

const januaryCalendarSelection =
  "&selection_chart=calendar&selection_date=2026-01-01";
const currentQuery = () => screen.getByLabelText("Current query");

test("clears the calendar selection when All-time bounds resolve empty and keeps it cleared on recovery", async () => {
  const bounds = pendingResponse();
  const overview = vi.fn(() => bounds.response);
  mockSelectionApis(undefined, { overview });
  render(
    <MemoryRouter initialEntries={[trendsUrl]}>
      <QueryView />
      <HistoryControls />
      <Analytics />
    </MemoryRouter>,
  );
  fireEvent.click(
    await screen.findByRole("gridcell", {
      name: /^Thursday, 1 January 2026: 2 recorded check-ins/,
    }),
  );
  expect(currentQuery()).toHaveTextContent("selection_date=2026-01-01");

  fireEvent.change(screen.getByLabelText("Reporting period"), {
    target: { value: "all" },
  });
  await waitFor(() => expect(overview).toHaveBeenCalled());
  expect(currentQuery()).toHaveTextContent("selection_date=2026-01-01");
  await act(async () =>
    bounds.resolve(
      Response.json({
        ...sample,
        start: null,
        end: null,
        buckets: [],
      }),
    ),
  );
  await screen.findByText("No check-ins are available for All time.");
  expect(currentQuery()).not.toHaveTextContent("selection_");

  fireEvent.change(screen.getByLabelText("Reporting period"), {
    target: { value: "custom" },
  });
  await screen.findByRole("grid", { name: /2026 daily activity/ });
  expect(currentQuery()).not.toHaveTextContent("selection_");
  expect(screen.queryByRole("region", { name: "Chart selection" })).toBeNull();

  click("Browser back");
  expect(currentQuery()).not.toHaveTextContent("selection_");
  expect(currentQuery()).toHaveTextContent("period=custom");
});

test("clears a calendar selection when edited dates no longer define a reporting range", async () => {
  mockSelectionApis();
  renderAnalytics(trendsUrl + januaryCalendarSelection);
  await screen.findByRole("region", { name: "Chart selection" });
  fireEvent.change(screen.getByLabelText("Start date"), {
    target: { value: "2026-01-03" },
  });
  expect(
    screen.getByText("Start date must be on or before end date."),
  ).toBeVisible();
  expect(currentQuery()).not.toHaveTextContent("selection_");
  fireEvent.change(screen.getByLabelText("Start date"), {
    target: { value: "2026-01-01" },
  });
  await screen.findByRole("grid", { name: /2026 daily activity/ });
  expect(currentQuery()).not.toHaveTextContent("selection_");
});

test.each([
  [
    "reporting range",
    trendsUrl + "&selection_chart=calendar&selection_date=2026-01-03",
  ],
  [
    "calendar year",
    trendsUrl.replace("start=2026-01-01", "start=2025-12-31") +
      "&selection_chart=calendar&selection_date=2025-12-31",
  ],
])(
  "clears a calendar selection outside the %s before chart data arrives",
  async (_, url) => {
    const chart = pendingResponse();
    const { summaries } = mockSelectionApis(undefined, {
      trends: () => chart.response,
    });
    renderAnalytics(url);
    await screen.findByText("Loading calendar activity…");
    expect(currentQuery()).not.toHaveTextContent("selection_");
    expect(summaries).not.toHaveBeenCalled();
  },
);

test("keeps a valid calendar selection while replacement chart data loads or fails", async () => {
  const replacement = pendingResponse();
  const { summaries } = mockSelectionApis(undefined, {
    trends: (url) =>
      url.searchParams.get("end") === "2026-01-03" &&
      !url.searchParams.has("daily")
        ? replacement.response
        : Response.json(interactiveTrends),
  });
  renderAnalytics(trendsUrl + januaryCalendarSelection);
  await screen.findByRole("region", { name: "Chart selection" });
  expect(summaries).toHaveBeenCalledTimes(1);

  fireEvent.change(screen.getByLabelText("End date"), {
    target: { value: "2026-01-03" },
  });
  await screen.findByText("Loading calendar activity…");
  expect(currentQuery()).toHaveTextContent("selection_date=2026-01-01");
  expect(screen.queryByRole("region", { name: "Chart selection" })).toBeNull();
  expect(summaries).toHaveBeenCalledTimes(1);

  await act(async () =>
    replacement.resolve(
      Response.json(
        { detail: "Calendar is temporarily unavailable" },
        { status: 503 },
      ),
    ),
  );
  await screen.findByText("Calendar is temporarily unavailable");
  expect(currentQuery()).toHaveTextContent("selection_date=2026-01-01");
  fireEvent.change(screen.getByLabelText("End date"), {
    target: { value: "2026-01-02" },
  });
  expect(
    await screen.findByRole("region", { name: "Chart selection" }),
  ).toHaveTextContent("1 January 2026");
});

test("Back and Forward restore calendar selections across non-overlapping reporting ranges", async () => {
  mockSelectionApis(undefined, {
    trends: (url) =>
      Response.json({
        ...interactiveTrends,
        start: url.searchParams.get("start"),
        end: url.searchParams.get("end"),
      }),
  });
  const first =
    trendsUrl.replace("end=2026-01-02", "end=2026-01-01") +
    januaryCalendarSelection;
  const second =
    trendsUrl.replace("start=2026-01-01", "start=2026-01-02") +
    januaryCalendarSelection.replace(
      "selection_date=2026-01-01",
      "selection_date=2026-01-02",
    );
  render(
    <MemoryRouter initialEntries={[first, second]}>
      <QueryView />
      <HistoryControls />
      <Analytics />
    </MemoryRouter>,
  );
  expect(
    await screen.findByRole("region", { name: "Chart selection" }),
  ).toHaveTextContent("2 January 2026");
  click("Browser back");
  await waitFor(() =>
    expect(chartSelection().getByRole("heading")).toHaveTextContent(
      "1 January 2026",
    ),
  );
  click("Browser forward");
  await waitFor(() =>
    expect(chartSelection().getByRole("heading")).toHaveTextContent(
      "2 January 2026",
    ),
  );
});

test.each([
  {
    previous: "successful",
    initial: () => summaryResponse(2),
    oldText: "2",
    current: () => summaryResponse(1),
    newText: "1",
  },
  {
    previous: "failed",
    initial: () => Response.json({}, { status: 503 }),
    oldText: "Unavailable",
    current: () => Response.json({}, { status: 503 }),
    newText: "Unavailable",
  },
])(
  "loads a fresh summary when revisiting a $previous population",
  async ({ initial, oldText, current, newText }) => {
    const b = pendingResponse();
    const newA = pendingResponse();
    const { summaries } = mockSelectionApis(() => {
      if (summaries.mock.calls.length === 1) return initial();
      return summaries.mock.calls.length === 2 ? b.response : newA.response;
    });
    renderAnalytics(overviewUrl);
    fireEvent.click(
      await screen.findByRole("button", { name: "Select 01 Jan 2026" }),
    );
    const beerCount = () =>
      chartSelection().getByText("Distinct matching beers").nextElementSibling;
    await waitFor(() => expect(beerCount()).toHaveTextContent(oldText));

    click("Select 02 Jan 2026");
    expect(beerCount()).toHaveTextContent("Loading…");
    click("Select 01 Jan 2026");
    expect(beerCount()).toHaveTextContent("Loading…");
    expect(
      chartSelection().getByText("Matching check-ins").nextElementSibling,
    ).toHaveTextContent("2");
    expect(anchorParams().get("start")).toBe("2026-01-01");
    expect(anchorParams("Explore matching beers").get("view")).toBe("beers");
    expect(summaries).toHaveBeenCalledTimes(3);
    expect(summaries.mock.calls[1][1].signal?.aborted).toBe(true);

    await act(async () => newA.resolve(current()));
    expect(beerCount()).toHaveTextContent(newText);
    await act(async () => b.resolve(summaryResponse(99)));
    expect(beerCount()).toHaveTextContent(newText);
    expect(anchorParams().get("start")).toBe("2026-01-01");
  },
);

test("shows six zero entity counts for empty all-time history without active links", async () => {
  const empty = { distinct: 0, new: 0, previously_discovered: 0 };
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        ...sample,
        start: null,
        end: null,
        buckets: [],
        breweries: empty,
        styles: empty,
        summary: {
          total_checkins: 0,
          new_discoveries: 0,
          repeat_checkins: 0,
          distinct_beers: 0,
        },
      }),
    }),
  );
  renderAnalytics("/analytics?period=all");
  for (const name of ["Breweries", "Styles"]) {
    const group = await screen.findByRole("region", { name });
    expect(within(group).getAllByText("0")).toHaveLength(3);
    expect(within(group).queryByRole("link")).not.toBeInTheDocument();
  }
  // All-time resolves its bounds before publishing the loaded overview.
  expect(globalThis.fetch).toHaveBeenCalledTimes(2);
  for (const [input] of vi.mocked(globalThis.fetch).mock.calls) {
    expect(fetchInputUrl(input)).toMatch(/^\/api\/v1\/analytics\/checkins\?/);
  }
});
