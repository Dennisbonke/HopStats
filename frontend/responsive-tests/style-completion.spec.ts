import { expect } from "@playwright/test";
import {
  completionFixture,
  inventoryBeerFixture,
  longStyleName,
  redditStyleSource,
  sourceChecksum,
} from "./style-completion-fixtures";
import { stubStyles, test } from "./style-fixtures";

test("Style completion navigation, keyboard controls and narrow layout in both themes", async ({
  page,
  apiErrors,
}) => {
  await page.clock.setFixedTime(new Date("2026-12-11T12:00:00Z"));
  await page.setViewportSize({ width: 320, height: 740 });
  await page.emulateMedia({ colorScheme: "light" });
  await stubStyles(page);
  const path = "**/api/v1/explore/style-completion";
  await page
    .context()
    .route(path, (route) => route.fulfill({ json: completionFixture }));
  await page.route(path, (route) => route.fulfill({ json: completionFixture }));

  const inventoryPath =
    /\/api\/v1\/explore\/style-completion\/inventory\/beers\?/;
  await page
    .context()
    .route(inventoryPath, (route) =>
      route.fulfill({ json: inventoryBeerFixture }),
    );
  await page.route(inventoryPath, (route) =>
    route.fulfill({ json: inventoryBeerFixture }),
  );

  await page.goto("/explore/styles");
  const views = page.getByRole("navigation", { name: "Styles views" });
  await expect(views.getByRole("link", { name: "Catalogue" })).toHaveAttribute(
    "aria-current",
    "page",
  );
  await views.getByRole("link", { name: "Completion" }).click();
  await expect(page).toHaveURL(/\/explore\/styles\/completion$/);
  await expect(
    page.getByText("2 of 4 styles completed", { exact: true }),
  ).toBeVisible();
  const provenance = page.locator("details.style-completion-provenance");
  const disclosure = provenance.locator("summary");
  await expect(provenance).not.toHaveAttribute("open");
  await page.keyboard.press("Tab");
  await disclosure.focus();
  await expect(disclosure).toHaveCSS("outline-width", "3px");
  await page.keyboard.press("Enter");
  await expect(provenance).toHaveAttribute("open", "");
  const redditLink = provenance.getByRole("link", {
    name: "Reddit legacy styles announcement",
  });
  await expect(redditLink).toHaveAttribute("href", redditStyleSource);
  await expect(redditLink).toHaveCSS("text-decoration-line", "underline");
  const snapshot = provenance.getByText(sourceChecksum, { exact: false });
  await expect(snapshot).toHaveCSS("overflow-wrap", "anywhere");
  await expect(provenance.getByRole("link", { name: "Untappd" })).toBeVisible();
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(321);
  await disclosure.click();
  await expect(redditLink).toBeHidden();
  const ales = page.getByRole("button", { name: /^Ales / });
  await expect(ales).toHaveAttribute("aria-expanded", "false");
  await ales.focus();
  await expect(ales).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(ales).toHaveAttribute("aria-expanded", "true");
  await expect(page.getByText(longStyleName, { exact: true })).toBeVisible();

  const layout = () =>
    page.evaluate(() => ({
      overflow:
        document.documentElement.scrollWidth -
        document.documentElement.clientWidth,
      surface: getComputedStyle(
        document.querySelector(".style-completion-overview")!,
      ).backgroundColor,
    }));
  const light = await layout();
  expect(light.overflow).toBeLessThanOrEqual(1);
  await page.emulateMedia({ colorScheme: "dark" });
  await expect
    .poll(async () => (await layout()).surface)
    .not.toBe(light.surface);
  expect((await layout()).overflow).toBeLessThanOrEqual(1);

  await disclosure.click();
  await expect(redditLink).toHaveCSS("color", "rgb(134, 197, 255)");
  expect((await layout()).overflow).toBeLessThanOrEqual(1);
  await disclosure.click();

  await page.getByLabel("Status", { exact: true }).selectOption("missing");
  await expect(page).toHaveURL(/status=missing/);
  await expect(page.getByText(longStyleName, { exact: true })).toBeVisible();
  await expect(page.getByText("Amber Ale", { exact: true })).toHaveCount(0);
  await expect(
    page.getByRole("progressbar", { name: "Ales completion" }),
  ).toHaveAttribute("aria-valuetext", "2 of 3 styles completed");
  const completionViews = page.getByRole("navigation", {
    name: "Completion views",
  });
  const progress = completionViews.getByRole("link", { name: "Progress" });
  await expect(progress).toHaveCSS("color", "rgb(99, 207, 160)");
  const history = completionViews.getByRole("link", { name: "History" });
  await history.focus();
  await page.keyboard.press("Enter");
  await expect(history).toHaveAttribute("aria-current", "page");
  await expect(history).toHaveCSS("color", "rgb(99, 207, 160)");
  await expect(progress).toHaveCSS("color", "rgb(193, 204, 216)");
  await page.getByLabel("Discoveries by period").selectOption("2026-11-01");
  await expect(
    page.getByRole("region", { name: "Styles discovered in 2026-11" }),
  ).toBeVisible();
  expect((await layout()).overflow).toBeLessThanOrEqual(1);

  await completionViews.getByRole("link", { name: "Inventory" }).click();
  const dry = page.getByRole("button", { name: "Dry Cider" });
  await dry.focus();
  await page.keyboard.press("Enter");
  await expect(dry).toHaveAttribute("aria-expanded", "true");
  await expect(page.getByText("Cellar → Shelf A · 3")).toBeVisible();
  expect((await layout()).overflow).toBeLessThanOrEqual(1);

  await page.setViewportSize({ width: 1280, height: 900 });
  await page.emulateMedia({ colorScheme: "light" });
  await expect.poll(async () => (await layout()).surface).toBe(light.surface);
  await expect(
    page.getByRole("link", { name: "Orchard reserve" }),
  ).toBeVisible();
  expect((await layout()).overflow).toBeLessThanOrEqual(1);
  await page.setViewportSize({ width: 320, height: 740 });
  await views.getByRole("link", { name: "Catalogue" }).click();
  await expect(page).toHaveURL(/\/explore\/styles$/);
  await expect(page.locator(".explorer-beer-cards")).toBeVisible();
  expect(apiErrors).toEqual([]);
});
