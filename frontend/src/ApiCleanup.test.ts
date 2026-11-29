/// <reference types="node" />
import { EventEmitter } from "node:events";
import type { BrowserContext, Page } from "@playwright/test";
import type {
  FullResult,
  TestCase,
  TestResult,
} from "@playwright/test/reporter";
import { expect, test, vi } from "vitest";
import {
  finishApiContexts,
  type CleanupTiming,
} from "../responsive-tests/api-fixtures";
import CleanupReporter from "../responsive-tests/cleanup-reporter";

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}
function timing(): CleanupTiming {
  return {
    wallMs: 0,
    unloadMs: 0,
    closeMs: 0,
    contexts: 0,
    pages: 0,
    unloadRequests: 0,
    closeRequests: 0,
  };
}
function context(pages: Partial<Page>[], close = vi.fn(async () => {})) {
  return Object.assign(new EventEmitter(), {
    pages: () => pages,
    close,
  }) as unknown as BrowserContext & EventEmitter;
}
function page(goto: Page["goto"]): Partial<Page> {
  return {
    url: () => "http://localhost/explore/beers",
    isClosed: () => false,
    goto,
  };
}

test("cleanup waits for every page commit before closing the context, without closing pages separately", async () => {
  const gates = [deferred(), deferred()];
  const committed = [false, false];
  const gotos = gates.map((gate, i) =>
    vi.fn(async () => {
      await gate.promise;
      committed[i] = true;
      return null;
    }),
  );
  const close = vi.fn(async () => {
    expect(committed).toEqual([true, true]);
  });
  const blank = {
    isClosed: () => false,
    url: () => "about:blank",
    goto: vi.fn(),
  };
  const closed = {
    isClosed: () => true,
    url: () => "http://localhost",
    goto: vi.fn(),
  };
  const ctx = context([...gotos.map(page), blank, closed], close);
  const metrics = timing();
  const cleanup = finishApiContexts(
    [{ context: ctx, errors: [] }],
    "test",
    metrics,
  );
  // Both independent navigations must start before either is allowed to finish.
  for (const goto of gotos)
    expect(goto).toHaveBeenCalledWith("about:blank", { waitUntil: "commit" });
  expect(close).not.toHaveBeenCalled();
  gates.forEach((gate) => gate.resolve());
  await cleanup;
  expect(close).toHaveBeenCalledOnce();
  expect(blank.goto).not.toHaveBeenCalled();
  expect(closed.goto).not.toHaveBeenCalled();
  expect(ctx.eventNames()).toEqual([]);
});

test("one failed context does not prevent another context from completing cleanup", async () => {
  const gate = deferred();
  const first = context([
    page(
      vi.fn(async () => {
        throw new Error("unload failed");
      }),
    ),
  ]);
  const secondGoto = vi.fn(async () => {
    await gate.promise;
    return null;
  });
  const second = context([page(secondGoto)]);
  const cleanup = finishApiContexts(
    [
      { context: first, errors: [] },
      { context: second, errors: [] },
    ],
    "test",
    timing(),
  ).then(
    () => undefined,
    (error) => error,
  );
  expect(secondGoto).toHaveBeenCalledOnce();
  gate.resolve();
  const error = await cleanup;
  expect(error).toBeInstanceOf(AggregateError);
  expect(String(error.errors[0])).toContain("Failed to unload API pages");
  expect(first.close).toHaveBeenCalledOnce();
  expect(second.close).toHaveBeenCalledOnce();
  expect(first.eventNames()).toEqual([]);
  expect(second.eventNames()).toEqual([]);
});

test("guard errors recorded during context closure are still asserted", async () => {
  const errors: string[] = [];
  const ctx = context(
    [],
    vi.fn(async () => {
      errors.push("unmocked GET /api/v1/unexpected");
    }),
  );
  await expect(
    finishApiContexts([{ context: ctx, errors }], "test", timing()),
  ).rejects.toBeInstanceOf(AggregateError);
  expect(ctx.close).toHaveBeenCalledOnce();
});

test("timing reporter emits one aggregate with cleanup separated from other worker time", () => {
  const reporter = new CleanupReporter();
  const testCase = {
    parent: { project: () => ({ name: "firefox" }) },
  } as unknown as TestCase;
  const result = {
    duration: 1000,
    annotations: [
      {
        type: "responsive-cleanup",
        description: JSON.stringify({
          ...timing(),
          wallMs: 200,
          unloadMs: 100,
          closeMs: 150,
          contexts: 2,
          pages: 3,
          unloadRequests: 1,
        }),
      },
    ],
  } as TestResult;
  reporter.onTestEnd(testCase, result);
  reporter.onTestEnd(testCase, result);
  const log = vi.spyOn(console, "log").mockImplementation(() => {});
  try {
    reporter.onEnd({ duration: 1600 } as FullResult);
    expect(log).toHaveBeenCalledOnce();
    const summary = JSON.parse(
      log.mock.calls[0][0].replace("[responsive-timing] ", ""),
    );
    expect(summary).toEqual({
      suite_wall_s: 1.6,
      browsers: {
        firefox: {
          tests: 2,
          other_worker_s: 1.6,
          cleanup_worker_s: 0.4,
          unload_context_s: 0.2,
          close_context_s: 0.3,
          contexts: 4,
          pages: 6,
          unload_requests: 2,
          close_requests: 0,
        },
      },
    });
  } finally {
    log.mockRestore();
  }
});
