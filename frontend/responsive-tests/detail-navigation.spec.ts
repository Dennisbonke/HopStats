import { expect } from "@playwright/test";
import { brewery, style, styledBeer, stubStyles, test } from "./style-fixtures";

// This fixture contract needs neither a browser nor a development server.
test("API failure expectation defaults to reporting every failure", ({
  expectedApiFailure,
}) => {
  const request = {
    method: () => "GET",
    url: () => "http://localhost/api/v1/explore/styles",
  } as import("@playwright/test").Request;
  expect(expectedApiFailure(request, "net::ERR_CONNECTION_RESET")).toBe(false);
  expect(expectedApiFailure(request, "HTTP 503")).toBe(false);
});

for (const viewport of [
  { width: 1440, height: 900, theme: "light" },
  { width: 390, height: 844, theme: "dark" },
  { width: 320, height: 740, theme: "light" },
  { width: 844, height: 390, theme: "dark" },
] as const) {
  test(`Detail navigation geometry ${viewport.width}x${viewport.height}`, async ({
    page,
    apiErrors,
  }, testInfo) => {
    await page.setViewportSize(viewport);
    await page.emulateMedia({ colorScheme: viewport.theme });
    await stubStyles(page);
    for (const [entity, id, name, parent] of [
      ["beers", styledBeer.id, styledBeer.name, `/explore/styles/${style.id}`],
      [
        "breweries",
        brewery.id,
        brewery.name,
        `/explore/beers/${styledBeer.id}`,
      ],
      ["styles", style.id, style.name, `/explore/breweries/${brewery.id}`],
    ] as const) {
      await page.goto(
        `/explore/${entity}/${id}?${new URLSearchParams({ returnTo: parent })}`,
      );
      await expect(
        page.getByRole("heading", { level: 1, name, exact: true }),
      ).toBeVisible();
      const idKey =
        entity === "breweries"
          ? "brewery_id"
          : entity === "styles"
            ? "style_id"
            : "beer_id";
      const population = page.getByRole("link", {
        name: "Explore total check-ins",
      });
      await expect(population).toHaveAttribute(
        "href",
        new RegExp(`/explore/checkins\\?${idKey}=${id}&`),
      );
      await population.focus();
      await expect(population).toBeFocused();
      expect(
        await population.evaluate(
          (node) => getComputedStyle(node).outlineStyle,
        ),
      ).toBe("solid");
      const nav = page.getByRole("navigation", { name: "Detail navigation" });
      const links = nav.getByRole("link");
      await expect(links).toHaveCount(2);
      await expect(links.nth(0)).toHaveAttribute("href", parent);
      await expect(links.nth(1)).toHaveAttribute("href", `/explore/${entity}`);
      await expect
        .poll(async () =>
          nav.evaluate((node) => {
            const [primary, secondary] = Array.from(
              node.querySelectorAll("a"),
              (link) => link.getBoundingClientRect(),
            );
            const container = node.getBoundingClientRect();
            const profile = document
              .querySelector(".beer-profile")!
              .getBoundingClientRect();
            const sameRow = Math.abs(primary.top - secondary.top) <= 1;
            return {
              separated: sameRow
                ? secondary.left - primary.right >= 16 - 1
                : secondary.top - primary.bottom >= 8 - 1,
              contained: [primary, secondary].every(
                (box) =>
                  box.left >= container.left - 1 &&
                  box.right <= container.right + 1,
              ),
              touchTargets: [primary, secondary].every(
                (box) => box.height >= 44 - 1,
              ),
              profileGap:
                profile.top - container.bottom >=
                (matchMedia(
                  "(max-width: 960px) and (orientation: landscape) and (max-height: 500px)",
                ).matches
                  ? 8
                  : 16) -
                  1,
              overflow:
                document.documentElement.scrollWidth -
                  document.documentElement.clientWidth <=
                1,
            };
          }),
        )
        .toEqual({
          separated: true,
          contained: true,
          touchTargets: true,
          profileGap: true,
          overflow: true,
        });
      await links.first().focus();
      await expect(links.first()).toBeFocused();
      expect(
        await links
          .first()
          .evaluate((node) => getComputedStyle(node).outlineStyle),
      ).toBe("solid");
      // Inspect shared CSS rather than protected browser visited state.
      await expect(links.first()).toHaveClass(/return-link/);
      await expect(links.nth(1)).toHaveClass(/return-link/);
      expect(
        await page.evaluate(() =>
          Array.from(document.styleSheets)
            .flatMap((sheet) => Array.from(sheet.cssRules))
            .some(
              (rule) =>
                rule.cssText.includes(".return-link:any-link") &&
                rule.cssText.includes("--color-nav-inactive"),
            ),
        ),
      ).toBe(true);
      if (testInfo.project.name === "chromium")
        await page.screenshot({
          path: testInfo.outputPath(`${entity}-navigation.png`),
        });
      await links.nth(1).click();
      await expect(page).toHaveURL(`/explore/${entity}`);
      await expect(
        page
          .locator(".explorer-beer-link:visible, .explorer-beer-card:visible")
          .first(),
      ).toBeVisible();
      expect(
        await page.evaluate(() => {
          const state: unknown = window.history.state;
          if (
            typeof state !== "object" ||
            state === null ||
            !("usr" in state)
          ) {
            throw new Error("Missing router history state");
          }
          return state.usr;
        }),
      ).toBeNull();
    }
    expect(apiErrors).toEqual([]);
  });
}

test("a fresh check-in drilldown document returns to the brewery's filtered Beer Explorer", async ({
  page,
  apiErrors,
}) => {
  await stubStyles(page);
  await page.route(
    (url) =>
      url.pathname === "/api/v1/explore/filter-options/beers" &&
      url.search === `?selected_id=${styledBeer.id}`,
    (route) =>
      route.fulfill({
        json: {
          items: [{ id: styledBeer.id, name: styledBeer.name }],
          has_more: false,
        },
      }),
  );
  await page.route(/\/api\/v1\/explore\/checkins\?/, (route) => {
    const filters = new URL(route.request().url()).searchParams;
    expect(filters.get("beer_id")).toBe(String(styledBeer.id));
    expect(filters.get("rating_min")).toBe("0");
    const items = styledBeer.rating_history.map((checkin) => ({
      ...checkin,
      beer: styledBeer,
      comment: null,
      photo_url: null,
      serving_type: null,
      purchase_venue: null,
      venue: null,
      untappd_url: null,
    }));
    return route.fulfill({
      json: {
        view: "checkins",
        items,
        page: 1,
        page_size: 25,
        total: items.length,
        total_pages: 1,
        summary: {
          total_checkins: items.length,
          distinct_beers: 1,
          rated_checkins: items.length,
          average_rating: styledBeer.personal_average_rating,
        },
      },
    });
  });
  await page.goto(`/explore/breweries/${brewery.id}`);
  await page.getByRole("link", { name: /Explore all .* beers/ }).click();
  await page.getByLabel("Sort beers").selectOption("name_asc");
  await expect(page).toHaveURL(/[?&]sort=name_asc(?:&|$)/);
  const catalogue = new URL(page.url());
  await expect(
    page.getByRole("link", { name: /Back to brewery detail/ }),
  ).toBeVisible();
  expect(catalogue.searchParams.get("brewery_id")).toBe(String(brewery.id));
  expect(catalogue.searchParams.get("sort")).toBe("name_asc");
  await page.getByRole("link", { name: styledBeer.name }).click();
  const href = await page
    .getByRole("link", { name: "Explore rated check-ins" })
    .getAttribute("href");
  expect(href).toMatch(/beer_id=1&rating_min=0/);
  // A fresh document has the URL and no inherited React Router state.
  await page.goto(href ?? "");
  await expect(
    page.getByText(
      "Original cumulative selection · Rated check-ins · lifetime",
    ),
  ).toBeVisible();
  await expect(
    page
      .getByRole("list", { name: "Matching check-ins" })
      .getByRole("listitem"),
  ).toHaveCount(styledBeer.rated_checkin_count);
  await page.getByRole("link", { name: /Back to beer detail/ }).click();
  await page.getByRole("link", { name: /Back to Beer Explorer/ }).click();
  await expect(page).toHaveURL(catalogue.href);
  await expect(page.getByRole("link", { name: styledBeer.name })).toBeVisible();
  await page.getByRole("link", { name: /Back to brewery detail/ }).click();
  await expect(page).toHaveURL(`/explore/breweries/${brewery.id}`);
  expect(apiErrors).toEqual([]);
});
