import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";
import type { CheckinExportFreshness } from "../api/analytics";
import CalendarHeatmap from "./CalendarHeatmap";
import type { DailyActivity } from "../utils/calendar";

beforeEach(() => vi.setSystemTime(new Date("2026-12-13T12:00:00Z")));
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

function day(
  date: string,
  total = 0,
  discoveries = 0,
  repeats = total - discoveries,
): DailyActivity {
  return { date, total, discoveries, repeats };
}

test("renders a partial leap-year calendar with unavailable dates and accessible details", () => {
  render(
    <CalendarHeatmap
      year={2024}
      reportingRange={{ start: "2024-02-29", end: "2024-03-01" }}
      daily={[day("2024-02-29", 2, 1, 1), day("2024-03-01", 1, 0, 1)]}
      metric="total"
    />,
  );

  const grid = screen.getByRole("grid", { name: /2024 daily activity/ });
  expect(grid).toBeInTheDocument();
  expect(screen.getByText("Feb")).toBeInTheDocument();
  expect(screen.getByText("Mar")).toBeInTheDocument();
  const leapDay = screen.getByRole("gridcell", {
    name: "Thursday, 29 February 2024: 2 recorded check-ins, 1 discoveries, 1 repeats · Unknown export coverage",
  });
  expect(leapDay).toHaveClass("calendar-level-1");
  expect(
    screen.getByRole("gridcell", {
      name: "Wednesday, 28 February 2024: outside the reporting period",
    }),
  ).toHaveClass("calendar-unavailable");
  const legend = screen.getByLabelText(
    "Activity intensity and export coverage",
  );
  for (const label of [
    "0 recorded",
    "1–2",
    "3–5",
    "6–9",
    "10+",
    "Outside period",
  ]) {
    expect(within(legend).getByText(label)).toBeInTheDocument();
  }
  expect(within(grid).getAllByRole("row")).toHaveLength(7);
  expect(
    within(grid)
      .getAllByRole("gridcell")
      .filter((cell) => cell.getAttribute("tabindex") === "0"),
  ).toHaveLength(1);

  fireEvent.keyDown(leapDay, { key: "ArrowDown" });
  const nextDay = screen.getByRole("gridcell", {
    name: "Friday, 1 March 2024: 1 recorded check-ins, 0 discoveries, 1 repeats · Unknown export coverage",
  });
  expect(nextDay).toHaveFocus();
  expect(
    screen.getByRole("heading", { name: "Friday, 1 March 2024" }),
  ).toBeInTheDocument();
  expect(screen.getByText("All check-ins")).toBeInTheDocument();
  expect(screen.getByText("Repeat check-ins")).toBeInTheDocument();
  expect(
    screen.getByText("Selected metric · All check-ins"),
  ).toBeInTheDocument();
  fireEvent.pointerEnter(leapDay);
  expect(
    screen.getByRole("heading", { name: "Thursday, 29 February 2024" }),
  ).toBeInTheDocument();
  fireEvent.click(nextDay);
  expect(
    screen.getByRole("heading", { name: "Friday, 1 March 2024" }),
  ).toBeInTheDocument();
});

test("metric changes update intensity without changing the daily counts", () => {
  const props = {
    year: 2026,
    reportingRange: { start: "2026-01-01", end: "2026-01-01" },
    daily: [day("2026-01-01", 10, 1, 9)],
  };
  const { rerender } = render(<CalendarHeatmap {...props} metric="total" />);
  const date = screen.getByRole("gridcell", {
    name: /1 January 2026: 10 recorded check-ins, 1 discoveries, 9 repeats/,
  });
  expect(date).toHaveClass("calendar-level-4");

  rerender(<CalendarHeatmap {...props} metric="discoveries" />);
  expect(date).toHaveClass("calendar-level-1");
  expect(screen.getByText("Daily new discoveries")).toBeInTheDocument();
});

test("marks future dates separately and preserves included future check-ins", () => {
  render(
    <CalendarHeatmap
      year={2027}
      reportingRange={{ start: "2027-01-01", end: "2027-01-02" }}
      daily={[day("2027-01-01", 3, 2, 1), day("2027-01-02")]}
      metric="total"
    />,
  );
  const futureWithActivity = screen.getByRole("gridcell", {
    name: /1 January 2027: 3 recorded check-ins, 2 discoveries, 1 repeats · Future date/,
  });
  expect(futureWithActivity).toHaveClass("calendar-future", "calendar-level-2");
  expect(
    screen.getByRole("gridcell", {
      name: /2 January 2027: Future date/,
    }),
  ).toHaveClass("calendar-future", "calendar-level-0");
});

test("renders an empty year's available dates at zero intensity", () => {
  render(
    <CalendarHeatmap
      year={2025}
      reportingRange={{ start: "2025-06-01", end: "2025-06-03" }}
      daily={[day("2025-06-01"), day("2025-06-02"), day("2025-06-03")]}
      freshness={{
        export_generated_at: null,
        latest_imported_at: null,
        undated_export_upper_bound: null,
        latest_checkin_at: null,
      }}
      metric="repeats"
    />,
  );
  expect(screen.getByRole("status")).toHaveTextContent(
    "No recorded check-ins in 2025",
  );
  expect(
    screen.getByRole("gridcell", {
      name: "Sunday, 1 June 2025: Unknown export coverage",
    }),
  ).toHaveClass("calendar-level-0", "calendar-unknown");
  fireEvent.focus(
    screen.getByRole("gridcell", { name: /1 June 2025: Unknown export/ }),
  );
  expect(
    screen.getByText("No successful check-in import is available."),
  ).toBeVisible();
  expect(screen.queryByText("Selected metric · Repeat check-ins")).toBeNull();
});

const freshness: CheckinExportFreshness = {
  export_generated_at: "2026-12-07T17:00:00Z",
  latest_imported_at: "2026-12-07T18:00:00Z",
  undated_export_upper_bound: null,
  latest_checkin_at: "2026-12-07T12:00:00Z",
};

const december = {
  year: 2026,
  reportingRange: { start: "2026-12-01", end: "2026-12-14" },
  metric: "total" as const,
};

const cell = (date: number) =>
  screen.getByRole("gridcell", {
    name: new RegExp(String.raw`\b${date} December 2026:`),
  });

test("shows the explicit cutoff, incomplete activity, uncovered today, and future dates", () => {
  const onSelect = vi.fn();
  const onClear = vi.fn();
  const { rerender } = render(
    <CalendarHeatmap
      {...december}
      daily={[day("2026-12-07", 3, 1)]}
      freshness={freshness}
      onSelect={onSelect}
    />,
  );
  expect(cell(6)).toHaveAccessibleName(
    /0 recorded check-ins.*Within known export cutoff/,
  );
  expect(cell(7)).toHaveAccessibleName(
    /3 recorded check-ins.*Incomplete export day/,
  );
  expect(cell(7)).toHaveClass("calendar-incomplete", "calendar-level-2");
  expect(cell(8)).toHaveAccessibleName(
    /8 December 2026: Not covered by export/,
  );
  expect(cell(13)).toHaveClass("calendar-uncovered");
  expect(cell(13)).toHaveAttribute("aria-current", "date");
  expect(cell(14)).toHaveClass("calendar-future");
  expect(cell(15)).toHaveClass("calendar-unavailable");
  fireEvent.click(cell(14));
  expect(onSelect).not.toHaveBeenCalled();
  expect(screen.getByText("This date is in the future.")).toBeVisible();
  fireEvent.click(cell(13));
  expect(onSelect).toHaveBeenCalledWith("2026-12-13");
  rerender(
    <CalendarHeatmap
      {...december}
      daily={[]}
      freshness={freshness}
      committedDate="2026-12-13"
      onSelect={onSelect}
      onClear={onClear}
    />,
  );
  const selection = within(
    screen.getByRole("region", { name: "Chart selection" }),
  );
  expect(selection.getByText("Not covered by export")).toBeVisible();
  expect(
    selection.queryByRole("link", { name: "Explore check-ins" }),
  ).toBeNull();
  expect(selection.queryByText("Matching check-ins")).toBeNull();
  fireEvent.click(selection.getByRole("button", { name: "Clear selection" }));
  expect(onClear).toHaveBeenCalledOnce();
  fireEvent.focus(cell(7));
  expect(cell(7)).toHaveAccessibleName(
    /7 December 2026: Incomplete export day/,
  );
  expect(
    screen.getByText(/Export generated partway through this day/),
  ).toBeVisible();
});

test("uses local midnight correctly and keeps later undated bounds uncertain", () => {
  const midnight = {
    ...freshness,
    export_generated_at: "2026-12-06T23:00:00Z",
  };
  const { rerender } = render(
    <CalendarHeatmap {...december} daily={[]} freshness={midnight} />,
  );
  expect(cell(6)).toHaveClass("calendar-level-0");
  expect(cell(6)).toHaveAccessibleName(/Within known export cutoff/);
  expect(cell(7)).toHaveClass("calendar-uncovered");

  rerender(
    <CalendarHeatmap
      {...december}
      daily={[]}
      freshness={{
        ...midnight,
        export_generated_at: "2026-12-06T23:00:00.000001Z",
      }}
    />,
  );
  expect(cell(7)).toHaveClass("calendar-incomplete");

  const mixed = {
    ...midnight,
    undated_export_upper_bound: "2026-12-11T12:00:00Z",
  };
  const data = [day("2026-12-08", 2, 1)];
  rerender(<CalendarHeatmap {...december} daily={data} freshness={mixed} />);
  expect(cell(6)).toHaveAccessibleName(/Within known export cutoff/);
  expect(cell(7)).toHaveClass("calendar-unknown");
  expect(cell(8)).toHaveClass("calendar-unknown", "calendar-level-1");
  expect(cell(11)).toHaveClass("calendar-unknown");
  expect(cell(12)).toHaveClass("calendar-uncovered");

  rerender(
    <CalendarHeatmap
      {...december}
      daily={data}
      freshness={{ ...mixed, export_generated_at: null }}
    />,
  );
  expect(cell(6)).toHaveClass("calendar-unknown");
  expect(cell(11)).toHaveClass("calendar-unknown");
  fireEvent.focus(cell(8));
  expect(screen.getByText("Export generation time is unknown.")).toBeVisible();
});

test("keeps drill-down and its summary request stable when only coverage changes", async () => {
  const summary = vi.fn(async () => Response.json({ distinct_beers: 2 }));
  vi.stubGlobal("fetch", summary);
  const props = {
    ...december,
    daily: [day("2026-12-07", 3, 1)],
    committedDate: "2026-12-07",
    onSelect: vi.fn(),
    onClear: vi.fn(),
  };
  const renderCalendar = (metadata: CheckinExportFreshness) => (
    <MemoryRouter initialEntries={["/analytics?view=trends"]}>
      <CalendarHeatmap {...props} freshness={metadata} />
    </MemoryRouter>
  );
  try {
    const { rerender } = render(renderCalendar(freshness));
    const selection = within(
      screen.getByRole("region", { name: "Chart selection" }),
    );
    expect(
      selection.getByText(
        /Exploration uses the available imported check-ins only/,
      ),
    ).toBeVisible();
    expect(
      selection.getByRole("link", { name: "Explore check-ins" }),
    ).toHaveAttribute(
      "href",
      expect.stringContaining("start=2026-12-07&end=2026-12-07"),
    );
    expect(
      await selection.findByText("2", { selector: "dd[aria-live]" }),
    ).toBeVisible();
    expect(summary).toHaveBeenCalledOnce();
    rerender(renderCalendar({ ...freshness, export_generated_at: null }));
    expect(selection.getByText("Unknown export coverage")).toBeVisible();
    expect(summary).toHaveBeenCalledOnce();
  } finally {
    vi.unstubAllGlobals();
  }
});
