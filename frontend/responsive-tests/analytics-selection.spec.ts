import { expect } from "@playwright/test";
import { test } from "./api-fixtures";
import { checkinRecords } from "./checkin-explorer-fixtures";
import { stubPages } from "./landscape-fixtures";

test.use({ hasTouch: true });

test("Analytics selections support keyboard, touch and return from a filtered Explorer", async ({
  page,
}) => {
  await page.clock.setFixedTime(new Date("2026-12-13T12:00:00Z"));
  await page.setViewportSize({ width: 1280, height: 900 });
  await stubPages(page);
  const resultsSummary = {
    total_checkins: 2,
    distinct_beers: 1,
    rated_checkins: 1,
    average_rating: 0,
  };
  const rows = [checkinRecords[0], checkinRecords[2]].map((row, index) => ({
    ...row,
    occurred_at_utc: `2026-01-05T11:${index === 0 ? "30" : "10"}:00Z`,
    rating: index === 0 ? 0 : null,
  }));
  await page.route("**/api/v1/explore/checkins?*", (route) =>
    route.fulfill({
      json: {
        view: "checkins",
        summary: resultsSummary,
        total: 2,
        page_size: 25,
        page: 1,
        total_pages: 1,
        items: rows,
      },
    }),
  );
  let summaries = 0;
  await page.route("**/api/v1/explore/checkins/summary?*", (route) => {
    summaries++;
    const hour = new URL(route.request().url()).searchParams.get("hour");
    return hour === "12"
      ? route.fulfill({ status: 503, json: { detail: "Summary unavailable" } })
      : route.fulfill({ json: resultsSummary });
  });

  await page.goto(
    "/analytics?period=custom&start=2026-01-01&end=2026-12-31&granularity=month",
  );
  const selection = page.getByRole("region", { name: "Chart selection" });
  await page.getByRole("button", { name: "Select Jan 2026" }).press("Enter");
  await expect(
    selection.getByRole("link", { name: "Explore check-ins" }),
  ).toHaveAttribute("href", /start=2026-01-01&end=2026-01-31/);
  await page.getByRole("button", { name: "Cumulative" }).click();
  await page.getByRole("button", { name: "Select Jan 2026" }).click();
  await expect(selection).toContainText("Cumulative through 2026-01-31");
  await selection
    .getByRole("link", { name: "Explore check-ins" })
    .press("Enter");
  await expect(
    page.getByRole("heading", { name: "Check-in Explorer" }),
  ).toBeVisible();
  await expect(
    page
      .getByRole("list", { name: "Matching check-ins" })
      .getByRole("listitem"),
  ).toHaveCount(2);
  await page.getByRole("button", { name: "Remove End date filter" }).click();
  await expect(
    page.getByText("Current filters differ from the original selection."),
  ).toBeVisible();
  await page.getByRole("link", { name: /Back to Analytics/ }).click();
  await expect(selection).toContainText("Cumulative through 2026-01-31");

  await page.setViewportSize({ width: 320, height: 740 });
  await page.getByRole("tab", { name: "Drinking Trends" }).tap();
  const calendar = page.getByRole("grid", { name: /2026 daily activity/ });
  await calendar
    .getByRole("gridcell", {
      name: /^Thursday, 1 January 2026: 0 recorded check-ins/,
    })
    .tap();
  await expect(selection.getByRole("heading")).toHaveText(
    "Thursday, 1 January 2026",
  );
  await expect(
    selection.getByRole("button", { name: "Explore check-ins" }),
  ).toBeDisabled();

  await page.emulateMedia({ colorScheme: "dark" });
  const incompleteDay = calendar.getByRole("gridcell", {
    name: /^Monday, 5 January 2026: 2 recorded check-ins.*Incomplete export day$/,
  });
  await expect(incompleteDay).toHaveClass(/calendar-incomplete/);
  await incompleteDay.tap();
  await expect(selection).toContainText(
    "Additional check-ins may not be included.",
  );
  await expect(
    selection.getByRole("link", { name: "Explore check-ins" }),
  ).toHaveAttribute("href", /start=2026-01-05&end=2026-01-05/);
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(321);
  await calendar
    .getByRole("gridcell", {
      name: "Tuesday, 6 January 2026: Not covered by export",
      exact: true,
    })
    .tap();
  await expect(selection).toContainText(
    "beyond the available export coverage bounds",
  );
  await expect(
    selection.getByRole("link", { name: "Explore check-ins" }),
  ).toHaveCount(0);

  await page.getByRole("button", { name: "Select Monday" }).tap();
  await expect(
    selection.getByRole("link", { name: "Explore matching beers" }),
  ).toHaveAttribute("href", /weekday=0/);
  const heatmap = page.getByRole("grid", {
    name: /Check-in Activity by Weekday and Hour/,
  });
  const hourCell = heatmap.getByRole("gridcell", {
    name: /Monday, 12:00–12:59/,
  });
  await hourCell.tap();
  await expect(selection.getByRole("heading")).toHaveText(
    "Monday, 12:00–12:59",
  );
  await expect(
    selection.getByText("Unavailable", { exact: true }),
  ).toBeVisible();
  const calls = summaries;
  await hourCell.press("ArrowRight");
  await expect(
    heatmap.getByRole("gridcell", { name: /Monday, 13:00–13:59/ }),
  ).toBeFocused();
  await expect(
    selection.getByRole("link", { name: "Explore matching beers" }),
  ).toHaveAttribute("href", /weekday=0&hour=12/);
  expect(summaries).toBe(calls);
  await page.getByRole("button", { name: "Select 12:00–13:00" }).tap();
  await expect(selection.getByRole("heading")).toHaveText("12:00–13:00");
  await expect(selection).toBeVisible();
  expect(
    await page.evaluate(
      () =>
        document.documentElement.scrollWidth -
        document.documentElement.clientWidth,
    ),
  ).toBeLessThanOrEqual(1);
});
