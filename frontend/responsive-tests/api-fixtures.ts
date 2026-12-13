import {
  expect,
  test as base,
  type BrowserContext,
  type BrowserContextOptions,
  type Request,
  type TestInfo,
} from "@playwright/test";
import { guardUnmockedApi } from "./api-failures";

export type CleanupTiming = {
  wallMs: number;
  unloadMs: number;
  closeMs: number;
  contexts: number;
  pages: number;
  unloadRequests: number;
  closeRequests: number;
};

type ManagedContext = { context: BrowserContext; errors: string[] };

// Settle every independent operation before propagating failures. In particular,
// one failed explicit context must not strand the others during fixture teardown.
async function settle(operations: Promise<unknown>[], message: string) {
  const results = await Promise.allSettled(operations);
  const errors = results.flatMap((result) => {
    if (result.status !== "rejected") return [];
    const reason: unknown = result.reason;
    return [reason];
  });
  if (errors.length) throw new AggregateError(errors, message);
}

// Commit replaces the application document (including timers/effects). The new
// about:blank document has no resources to load. Keep routing active until every
// page commits; page.close/context.close would disable dispatch too early.
export async function unloadApiPages(context: BrowserContext) {
  await settle(
    context.pages().map(async (page) => {
      if (!page.isClosed() && page.url() !== "about:blank")
        await page.goto("about:blank", { waitUntil: "commit" });
    }),
    "Failed to unload API pages",
  );
}

// Screenshots are captured before fixture teardown; traces include cleanup.
export async function finishApiContexts(
  contexts: ManagedContext[],
  label: string,
  timing: CleanupTiming,
) {
  const started = performance.now();
  try {
    await settle(
      contexts.map(async ({ context, errors }) => {
        timing.contexts++;
        timing.pages += context.pages().length;
        let unloading = true;
        const onRequest = (request: Request) => {
          if (!new URL(request.url()).pathname.startsWith("/api/v1/")) return;
          if (unloading) timing.unloadRequests++;
          else timing.closeRequests++;
          if (process.env.HOPSTATS_API_TEARDOWN_DEBUG === "1")
            console.error(
              `${label}: API during ${unloading ? "document unload" : "context closure"}: ${request.method()} ${request.url()}`,
            );
        };
        context.on("request", onRequest);
        try {
          const unloadStarted = performance.now();
          try {
            await unloadApiPages(context);
          } finally {
            timing.unloadMs += performance.now() - unloadStarted;
            unloading = false;
            const closeStarted = performance.now();
            try {
              // All application documents are gone. Closing blank pages separately
              // adds protocol round trips without providing further quiescence.
              await context.close();
            } finally {
              timing.closeMs += performance.now() - closeStarted;
            }
          }
          expect(errors, label).toEqual([]);
        } finally {
          context.off("request", onRequest);
        }
      }),
      "Failed to clean up API contexts",
    );
  } finally {
    timing.wallMs += performance.now() - started;
  }
}

async function finish(contexts: ManagedContext[], info: TestInfo) {
  const timing: CleanupTiming = {
    wallMs: 0,
    unloadMs: 0,
    closeMs: 0,
    contexts: 0,
    pages: 0,
    unloadRequests: 0,
    closeRequests: 0,
  };
  try {
    await finishApiContexts(
      contexts,
      `[${info.project.name}] ${info.titlePath.join(" > ")}`,
      timing,
    );
  } finally {
    info.annotations.push({
      type: "responsive-cleanup",
      description: JSON.stringify(timing),
    });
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
      await finish([{ context, errors }], info);
    }
  },
  // Explicit contexts use the same mocks-first guard and test-owned lifecycle,
  // including secondary pages. They stay alive until test-finish artifacts exist.
  apiContext: async ({ browser }, use, info) => {
    const label = `[${info.project.name}] ${info.titlePath.join(" > ")}`;
    const contexts: ManagedContext[] = [];
    try {
      await use(async (options) => {
        const context = await browser.newContext(options);
        const errors = await guardUnmockedApi(context, label);
        contexts.push({ context, errors });
        return context;
      });
    } finally {
      await finish(contexts, info);
    }
  },
});
