import {
  expect,
  test as base,
  type BrowserContext,
  type BrowserContextOptions,
  type Request,
} from "@playwright/test";
import { guardUnmockedApi } from "./api-failures";

// Both page.close and context.close disable dispatch before the browser finishes
// closing. Unload documents while endpoint mocks and the fallback guard are still
// active, stopping pending effects/timers before either closing flag is set.
export async function unloadApiPages(context: BrowserContext) {
  for (const page of context.pages()) {
    if (!page.isClosed() && page.url() !== "about:blank")
      await page.goto("about:blank");
  }
}

// Playwright captures test-finish screenshots before this fixture teardown.
// Keep traces and request diagnostics active through unload and final closure.
async function finish(
  context: BrowserContext,
  errors: string[],
  label: string,
) {
  let phase = "document unload";
  const onRequest = (request: Request) => {
    if (new URL(request.url()).pathname.startsWith("/api/v1/"))
      console.error(
        `${label}: API during ${phase}: ${request.method()} ${request.url()}`,
      );
  };
  context.on("request", onRequest);
  try {
    try {
      await unloadApiPages(context);
      phase = "page closure";
      for (const page of context.pages()) await page.close();
    } finally {
      phase = "context closure";
      await context.close();
    }
    expect(errors, label).toEqual([]);
  } finally {
    context.off("request", onRequest);
  }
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
