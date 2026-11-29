import { expect, type Page } from "@playwright/test";
import { beer } from "./landscape-beer-fixtures";
import { brewery, style, stubStyles, test } from "./style-fixtures";
async function noOverflow(page: Page) {
  expect(
    await page.evaluate(
      () =>
        document.documentElement.scrollWidth -
        document.documentElement.clientWidth,
    ),
  ).toBeLessThanOrEqual(1);
}
const desktopTest = test;
const touchTest = test.extend({ hasTouch: true });

for (const viewport of [
  { width: 1440, height: 900, theme: "light" },
  { width: 390, height: 844, theme: "dark" },
  { width: 320, height: 740, theme: "light" },
  { width: 844, height: 390, theme: "dark" },
] as const) {
  const mobile = viewport.width <= 700 || viewport.height < 500;
  const test = mobile ? touchTest : desktopTest;
  test(`Styles catalogue and detail ${viewport.width}x${viewport.height}`, async ({
    page,
    apiErrors,
  }, testInfo) => {
    await page.setViewportSize(viewport);
    await page.emulateMedia({ colorScheme: viewport.theme });
    await stubStyles(page);
    await page.goto("/explore/styles");
    await expect(
      page.getByRole("link", { name: "Styles", exact: true }),
    ).toHaveAttribute("aria-current", "page");
    await expect(page.locator(".explorer-beer-table-wrap")).toBeVisible({
      visible: !mobile,
    });
    await expect(page.locator(".explorer-beer-cards")).toBeVisible({
      visible: mobile,
    });
    await noOverflow(page);
    if (mobile) {
      await page
        .getByRole("button", { name: "Filters (0)", exact: true })
        .click();
      const dialog = page.getByRole("dialog");
      await dialog.getByText("Exploration", { exact: true }).click();
      await dialog.getByLabel("Minimum distinct breweries").fill("0");
      await dialog.getByText("Average ABV", { exact: true }).click();
      await dialog
        .getByRole("spinbutton", { name: "Average ABV minimum" })
        .fill("0");
      await dialog
        .getByRole("spinbutton", { name: "Average ABV minimum" })
        .blur();
      await noOverflow(page);
      await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
      await expect(page).toHaveURL(/\/explore\/styles$/);
      await page
        .getByRole("button", { name: "Filters (0)", exact: true })
        .click();
      await page
        .getByRole("dialog")
        .getByText("Exploration", { exact: true })
        .click();
      await page.getByLabel("Minimum distinct breweries").fill("0");
      await page
        .getByRole("dialog")
        .getByRole("button", { name: "Apply filters" })
        .click();
    } else {
      await page.getByLabel("Minimum distinct breweries").fill("0");
      await page.getByLabel("Minimum distinct breweries").blur();
    }
    await expect(page).toHaveURL(/min_breweries=0/);
    await page.getByLabel("Search styles", { exact: true }).fill("Imperial");
    await page.getByRole("button", { name: "Search", exact: true }).click();
    await expect(page).toHaveURL(/search=Imperial/);
    const first = mobile
      ? page.getByRole("link").filter({
          has: page.getByRole("heading", { name: style.name, exact: true }),
        })
      : page.getByRole("link", { name: style.name, exact: true });
    await expect(first).toBeVisible();
    if (testInfo.project.name === "chromium" && viewport.width === 390)
      await page.screenshot({
        path: testInfo.outputPath("styles-catalogue.png"),
        fullPage: true,
      });
    await first.click();
    await expect(
      page.getByRole("heading", { name: style.name, exact: true }),
    ).toBeVisible();
    await expect(
      page.getByRole("link", { name: "Styles", exact: true }),
    ).toHaveAttribute("aria-current", "page");
    await expect(page.getByText("10.00%", { exact: true })).toBeVisible();
    await expect(page.getByText(/based on 2 distinct beers/)).toBeVisible();
    const chart = page.getByRole("group", {
      name: "Personal check-in rating distribution",
    });
    const plot = chart.locator('[data-chart-bucket="9"]');
    // Move the native pointer off the chart before touch input.
    await page.mouse.move(0, 0);
    if (mobile) {
      // The bucket overlay is geometric only. Tap its midpoint with native
      // touch input after the chart is in view.
      await chart.evaluate(async (element) => {
        element.scrollIntoView({ block: "center" });
        await new Promise<void>((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
        );
      });
      await expect(plot).toBeInViewport({ ratio: 0.9 });
      const box = (await plot.boundingBox())!;
      await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
    } else {
      await plot.scrollIntoViewIfNeeded();
      const box = (await plot.boundingBox())!;
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    }
    await expect(page.locator(".analytics-tooltip").first()).toBeVisible();
    await chart.locator("svg.recharts-surface").focus();
    await page.keyboard.press("ArrowRight");
    await expect(page.locator(".analytics-tooltip").first()).toBeVisible();
    await page
      .getByText("View rating distribution data", { exact: true })
      .click();
    await expect(
      page.getByText("4.50–5.00: 1 check-ins", { exact: true }),
    ).toBeVisible();
    await noOverflow(page);
    if (testInfo.project.name === "chromium" && viewport.width === 390)
      await page.screenshot({
        path: testInfo.outputPath("style-detail.png"),
        fullPage: true,
      });
    await page.getByRole("link", { name: beer.name, exact: true }).click();
    await expect(
      page.getByRole("heading", { name: beer.name, exact: true }),
    ).toBeVisible();
    await page
      .getByRole("link", { name: "← Back to style", exact: true })
      .click();
    await expect(
      page.getByRole("heading", { level: 1, name: style.name, exact: true }),
    ).toBeVisible();
    await page
      .getByRole("link", { name: "← Back to styles", exact: true })
      .click();
    await expect(page).toHaveURL(/min_breweries=0.*search=Imperial/);
    await expect(first).toBeVisible();
    expect(apiErrors).toEqual([]);
  });
}

test("cross-entity round trips preserve catalogue identity, scroll, back and forward", async ({
  page,
  apiErrors,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await stubStyles(page);
  const names = {
    styles: style.name,
    beers: beer.name,
    breweries: brewery.name,
  };
  const detailHeading = (entity: keyof typeof names) =>
    page.getByRole("heading", { level: 1, name: names[entity], exact: true });
  for (const [origin, destination] of [
    ["styles", "breweries"],
    ["beers", "styles"],
    ["breweries", "styles"],
  ] as const) {
    const url = `/explore/${origin}?search=${origin === "styles" ? "Imperial" : ""}&sort=${origin === "beers" ? "rating_desc" : "unique_beers_desc"}`;
    await page.goto(url);
    const first = page.locator(".explorer-beer-link").first();
    await expect(first).toBeVisible();
    await page.evaluate(() => window.scrollTo(0, 180));
    const saved = await page.evaluate(() => window.scrollY);
    const originId =
      origin === "beers"
        ? beer.id
        : origin === "styles"
          ? style.id
          : brewery.id;
    const originDetail = new RegExp(`/explore/${origin}/${originId}(?:\\?|$)`);
    await first.click();
    await expect(page).toHaveURL(originDetail);
    await expect(detailHeading(origin)).toBeVisible();
    const cross =
      origin === "styles"
        ? page.getByRole("link", {
            name: `${beer.brewery.name}: 2 unique beers`,
            exact: true,
          })
        : origin === "beers"
          ? page.getByRole("link", { name: style.name, exact: true })
          : page.getByRole("link", {
              name: `${style.name}: 2 unique beers`,
              exact: true,
            });
    await cross.click();
    await expect(page).toHaveURL(new RegExp(`/explore/${destination}/`));
    // Wait for the loaded detail before reload cancels old-document effects.
    await expect(detailHeading(destination)).toBeVisible();
    await page.reload();
    await expect(detailHeading(destination)).toBeVisible();
    await page.locator(".beer-detail-back").first().click();
    await expect(page).toHaveURL(originDetail);
    await expect(detailHeading(origin)).toBeVisible();
    await page.locator(".beer-detail-back").first().click();
    await expect(page).toHaveURL(url);
    await expect(first).toBeVisible();
    await expect
      .poll(() => page.evaluate(() => window.scrollY))
      .toBeCloseTo(saved, 0);
    await page.goBack();
    await expect(page).toHaveURL(originDetail);
    await expect(detailHeading(origin)).toBeVisible();
    await page.goForward();
    await expect(page).toHaveURL(url);
    await expect(first).toBeVisible();
    // A catalogue shortcut creates a fresh SPA history entry; same-URL goto is a reload.
    await page.getByRole("link", { name: "Styles", exact: true }).click();
    await expect(page).toHaveURL("/explore/styles");
    await expect(page.locator(".explorer-beer-link").first()).toBeVisible();
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(0);
  }
  expect(apiErrors).toEqual([]);
});
