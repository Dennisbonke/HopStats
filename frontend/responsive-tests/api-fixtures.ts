import { expect, test as base, type Page } from "@playwright/test";
import { guardUnmockedApi, observeApiFailures } from "./api-failures";

// Installed before test-specific routes. Page routes take precedence, and later
// context routes take precedence over this last-resort guard. Never send an
// unmocked request to the development proxy: fail with its owning test instead.
export const test = base.extend({
  context: async ({ context }, use, info) => {
    const label = `[${info.project.name}] ${info.titlePath.join(" > ")}`;
    const unmocked = await guardUnmockedApi(context, label);
    const observers = new Map<Page, ReturnType<typeof observeApiFailures>>();
    const observe = (page: Page) => {
      observers.set(
        page,
        // Explicit HTTP error responses are exercised by several specs. This
        // observer checks transport failures; apiErrors additionally checks HTTP
        // responses in the detail navigation specs that request that fixture.
        observeApiFailures(page, (_request, reason) =>
          reason.startsWith("HTTP "),
        ),
      );
    };
    context.on("page", observe);
    for (const page of context.pages()) observe(page);
    try {
      await use(context);
      const failures = [...observers.values()].flatMap(({ errors }) => errors);
      expect([...unmocked, ...failures], label).toEqual([]);
    } finally {
      context.off("page", observe);
      for (const observer of observers.values()) observer.dispose();
      // Keep the guard installed until the context closes, including requests
      // from debounced controls and secondary pages during teardown.
    }
  },
});
