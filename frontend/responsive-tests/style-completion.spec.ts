import { expect } from "@playwright/test";
import { completionFixtures, longStyleName } from "./style-completion-fixtures";
import { stubStyles, test } from "./style-fixtures";

test("Style completion navigation, keyboard controls and narrow layout in both themes", async ({
  page,
  apiErrors,
}) => {
  await page.setViewportSize({ width: 320, height: 740 });
  await page.emulateMedia({ colorScheme: "light" });
  await stubStyles(page);
  for (const [endpoint, json] of Object.entries(completionFixtures)) {
    const path = `**/api/v1/explore/style-completion/${endpoint}`;
    await page.context().route(path, (route) => route.fulfill({ json }));
    await page.route(path, (route) => route.fulfill({ json }));
  }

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

  await page.getByLabel("Status", { exact: true }).selectOption("missing");
  await expect(page).toHaveURL(/status=missing/);
  await expect(page.getByText(longStyleName, { exact: true })).toBeVisible();
  await expect(page.getByText("Amber Ale", { exact: true })).toHaveCount(0);
  await expect(
    page.getByRole("progressbar", { name: "Ales completion" }),
  ).toHaveAttribute("aria-valuetext", "2 of 3 styles completed");
  await views.getByRole("link", { name: "Catalogue" }).click();
  await expect(page).toHaveURL(/\/explore\/styles$/);
  await expect(page.locator(".explorer-beer-cards")).toBeVisible();
  expect(apiErrors).toEqual([]);
});
