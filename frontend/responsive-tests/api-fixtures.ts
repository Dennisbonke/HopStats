import {
  expect,
  test as base,
  type BrowserContext,
  type BrowserContextOptions,
} from "@playwright/test";
import { guardUnmockedApi } from "./api-failures";

// Close live pages before context.close marks the context as closing. Playwright
// stops dispatching routes at that point, then awaits trace/screenshot collection;
// debounced fetches must not run in that gap. Test-finish screenshots are captured
// by Playwright before fixture teardown, and traces still include page closure.
async function finish(
  context: BrowserContext,
  errors: string[],
  label: string,
) {
  try {
    for (const page of context.pages()) await page.close();
  } finally {
    await context.close();
  }
  expect(errors, label).toEqual([]);
}

export const test = base.extend<{
  apiContext: (options: BrowserContextOptions) => Promise<BrowserContext>;
}>({
  context: async ({ context }, use, info) => {
    const label = `[${info.project.name}] ${info.titlePath.join(" > ")}`;
    const errors = await guardUnmockedApi(context, label);
    try {
      await use(context);
    } finally {
      await finish(context, errors, label);
    }
  },
  // Explicit contexts use the same mocks-first guard and test-owned lifecycle,
  // including secondary pages. They stay alive until test-finish artifacts exist.
  apiContext: async ({ browser }, use, info) => {
    const label = `[${info.project.name}] ${info.titlePath.join(" > ")}`;
    const contexts: { context: BrowserContext; errors: string[] }[] = [];
    try {
      await use(async (options) => {
        const context = await browser.newContext(options);
        const errors = await guardUnmockedApi(context, label);
        contexts.push({ context, errors });
        return context;
      });
    } finally {
      for (const { context, errors } of contexts)
        await finish(context, errors, label);
    }
  },
});
