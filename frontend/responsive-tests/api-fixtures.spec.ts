import { expect } from "@playwright/test";
import { test, unloadApiPages } from "./api-fixtures";
import { guardUnmockedApi, observeApiFailures } from "./api-failures";
import { stubBeer } from "./landscape-beer-fixtures";
import { stubExplorerOptions } from "./explorer-option-fixtures";

// Browser lifecycle regressions: run in the existing responsive invocation.
test("API mocks cover secondary pages, explicit contexts and navigation cancellation", async ({
  apiContext,
}) => {
  const context = await apiContext({
    baseURL: "http://127.0.0.1:5173",
    viewport: { width: 390, height: 844 },
  });
  const page = await context.newPage();
  await stubBeer(page);
  await stubExplorerOptions(page, {
    breweries: [{ id: 9, name: "Context brewery" }],
  });
  await page.goto("/explore/beers");
  const secondary = await context.newPage();
  // Context-level options must work before this page has any page-level routes.
  await secondary.goto("/explore/beers");
  const path =
    "/api/v1/explore/filter-options/breweries?search=Context&offset=0&limit=25";
  expect(
    await secondary.evaluate(
      async (path): Promise<unknown> => (await fetch(path)).json(),
      path,
    ),
  ).toEqual({
    items: [{ id: 9, name: "Context brewery" }],
    has_more: false,
  });
  await secondary.route(
    "**/api/v1/explore/filter-options/breweries?*",
    (route) => route.fulfill({ json: { items: [], has_more: false } }),
  );
  expect(
    await secondary.evaluate(
      async (path): Promise<unknown> => (await fetch(path)).json(),
      path,
    ),
  ).toEqual({ items: [], has_more: false });
  await secondary.route("**/api/v1/diagnostic/cancellation", (route) =>
    route.abort("aborted"),
  );
  expect(
    await secondary.evaluate(() =>
      fetch("/api/v1/diagnostic/cancellation").then(
        () => false,
        () => true,
      ),
    ),
  ).toBe(true);
  await secondary.goto("/explore/beers?search=next");
  // Unload with the real debounced brewery control freshly mounted. Both pages
  // must lose their application documents while routing still works, before
  // either page or context closure disables dispatch.
  await secondary.getByRole("button", { name: /^Filters/ }).click();
  await unloadApiPages(context);
  for (const current of [page, secondary]) {
    expect(current.isClosed()).toBe(false);
    expect(current.url()).toBe("about:blank");
  }
  // Explicit routes must still dispatch after unload, with the same precedence.
  await secondary.goto("/explore/beers");
  expect(
    await secondary.evaluate(
      async (path): Promise<unknown> => (await fetch(path)).json(),
      path,
    ),
  ).toEqual({ items: [], has_more: false });
});

test("unmocked API diagnostics retain strict targeted transport detection", async ({
  apiContext,
}) => {
  const context = await apiContext({ baseURL: "http://127.0.0.1:5173" });
  // Observe an intentional missing mock in an isolated guard, so the test can
  // assert its failure without teaching the suite guard to ignore any endpoint.
  const missing = await guardUnmockedApi(
    context,
    "intentional diagnostic regression scenario",
  );
  const page = await context.newPage();
  await page.route("http://127.0.0.1:5173/diagnostic", (route) =>
    route.fulfill({
      contentType: "text/html",
      body: "<main>Diagnostic fixture</main>",
    }),
  );
  await page.goto("/diagnostic");
  const observer = observeApiFailures(page);
  try {
    await page.evaluate(() =>
      fetch("/api/v1/diagnostic/unmocked").catch(() => null),
    );
    expect(missing).toEqual([
      "intentional diagnostic regression scenario: unmocked GET http://127.0.0.1:5173/api/v1/diagnostic/unmocked",
    ]);
    expect(observer.errors).toHaveLength(1);
    expect(observer.errors[0]).toContain(
      "GET http://127.0.0.1:5173/api/v1/diagnostic/unmocked:",
    );
  } finally {
    observer.dispose();
  }
});
