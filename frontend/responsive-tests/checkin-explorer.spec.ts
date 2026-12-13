import { expect } from "@playwright/test";
import {
  checkinBeer,
  checkinResults,
  longComment,
} from "./checkin-explorer-fixtures";
import { stubStyles, test } from "./style-fixtures";

test("Check-in Explorer supports mobile keyboard browsing and scoped desktop results", async ({
  page,
  apiErrors,
}) => {
  await page.setViewportSize({ width: 320, height: 740 });
  await page.emulateMedia({ colorScheme: "dark" });
  await stubStyles(page);
  const api = /\/api\/v1\/explore\/checkins\?/;
  await page.context().route(api, (route) =>
    route.fulfill({
      json: checkinResults(new URL(route.request().url()).searchParams),
    }),
  );
  await page.route(api, (route) =>
    route.fulfill({
      json: checkinResults(new URL(route.request().url()).searchParams),
    }),
  );
  await page.goto("/explore/styles");
  const catalogueCard = page
    .locator(".explorer-entity-card, .explorer-beer-card")
    .first();
  await expect(catalogueCard).toHaveCSS("text-decoration-line", "none");
  const sections = page.getByRole("navigation", { name: "Explorer sections" });
  const checkins = sections.getByRole("link", { name: "Check-ins" });
  await checkins.focus();
  await page.keyboard.press("Enter");
  await expect(checkins).toHaveAttribute("aria-current", "page");
  await expect(checkins).toHaveCSS("color", "rgb(99, 207, 160)");
  const styles = sections.getByRole("link", { name: "Styles" });
  await expect(styles).toHaveCSS("color", "rgb(193, 204, 216)");

  const list = page.getByRole("list", { name: "Matching check-ins" });
  const first = list.getByRole("listitem").first();
  const beer = first.getByRole("link", { name: checkinBeer.name });
  await expect(beer).toHaveCSS("color", "rgb(134, 197, 255)");
  await expect(beer).toHaveCSS("text-decoration-line", "underline");
  const details = first.locator("summary");
  await details.focus();
  await expect(details).toHaveCSS("outline-width", "3px");
  await page.keyboard.press("Enter");
  await expect(first.getByText(longComment, { exact: true })).toBeVisible();
  const overflow = () =>
    page.evaluate(
      () =>
        document.documentElement.scrollWidth -
        document.documentElement.clientWidth,
    );
  expect(await overflow()).toBeLessThanOrEqual(1);

  await page.getByText("More check-in filters", { exact: true }).click();
  for (const [label, minLabel, maxLabel] of [
    ["Individual rating", "Minimum rating", "Maximum rating"],
    ["Beer ABV", "Minimum ABV", "Maximum ABV"],
  ]) {
    const group = page.getByRole("group", { name: label });
    const first = await group.getByLabel(minLabel).boundingBox();
    const secondLabel = await group
      .locator("label")
      .filter({ hasText: maxLabel })
      .boundingBox();
    const second = await group.getByLabel(maxLabel).boundingBox();
    expect(secondLabel!.y - (first!.y + first!.height)).toBeGreaterThan(
      second!.y - (secondLabel!.y + secondLabel!.height),
    );
  }
  expect(await overflow()).toBeLessThanOrEqual(1);
  await page.getByText("More check-in filters", { exact: true }).click();

  await page.getByLabel("Results per page").selectOption("10");
  const paging = page.getByRole("navigation", {
    name: "Check-in Explorer pagination",
  });
  await expect(paging).toContainText("Page 1 of 3");
  await paging.getByRole("button", { name: "Next" }).click();
  await expect(paging).toContainText("Page 2 of 3");
  await page.getByLabel("Search beer and brewery names").fill("Midnight");
  await page.getByRole("button", { name: "Apply filters" }).click();
  await expect(paging).toContainText("Page 1 of 2");

  await page.setViewportSize({ width: 1280, height: 900 });
  await page.emulateMedia({ colorScheme: "light" });
  const resultViews = page.getByRole("navigation", {
    name: "Check-in result views",
  });
  await resultViews.getByRole("link", { name: "Matching beers" }).click();
  const beerList = page.getByRole("list", { name: "Matching beers" });
  await expect(beerList.getByRole("listitem")).toHaveCount(1);
  await expect(beerList.getByText("Scoped average rating")).toBeVisible();
  await expect(
    beerList.getByRole("link", { name: checkinBeer.name }),
  ).toHaveCSS("color", "rgb(21, 88, 166)");
  await expect(
    resultViews.getByRole("link", { name: "Matching beers" }),
  ).toHaveAttribute("aria-current", "page");
  await expect(
    resultViews.getByRole("link", { name: "Matching check-ins" }),
  ).toHaveCSS("color", "rgb(71, 85, 105)");
  expect(await overflow()).toBeLessThanOrEqual(1);
  expect(apiErrors).toEqual([]);
});
