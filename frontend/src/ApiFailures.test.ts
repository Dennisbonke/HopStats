/// <reference types="node" />
import { EventEmitter } from "node:events";
import type { BrowserContext, Page, Request, Route } from "@playwright/test";
import { expect, test, vi } from "vitest";
import {
  guardUnmockedApi,
  observeApiFailures,
} from "../responsive-tests/api-failures";
import { stubExplorerOptions } from "../responsive-tests/explorer-option-fixtures";

test("explicit option mocks precede the guard; escaped APIs fail with their owning scenario", async () => {
  const routes: {
    pattern: string | RegExp;
    handler: (route: Route) => Promise<unknown>;
  }[] = [];
  const context = {
    route: async (
      pattern: string | RegExp,
      handler: (route: Route) => Promise<unknown>,
    ) => {
      routes.unshift({ pattern, handler });
    },
  } as unknown as BrowserContext;
  const errors = await guardUnmockedApi(
    context,
    "[webkit] Beer Explorer navigation",
  );
  // The context registry also represents a pending request after page routes
  // are no longer available. Each test gets its own context and guard state.
  await stubExplorerOptions(
    { context: () => context, route: async () => {} } as unknown as Page,
    {
      breweries: Array.from({ length: 26 }, (_, id) => ({
        id,
        name: `Brewery ${id}`,
      })),
    },
  );
  const abort = vi.fn();
  const fulfill = vi.fn<(options: { json?: unknown }) => void>();
  const respond = async (path: string) => {
    const url = `http://localhost/api/v1/${path}`;
    const registration = routes.find(
      ({ pattern }) => typeof pattern === "string" || pattern.test(url),
    )!;
    await registration.handler({
      request: () => ({ method: () => "GET", url: () => url }),
      abort,
      fulfill,
    } as unknown as Route);
  };
  await respond("explore/filter-options/breweries?search=&offset=0&limit=25");
  const expectedItems: unknown = expect.any(Array);
  expect(fulfill.mock.lastCall?.[0].json).toEqual({
    items: expectedItems,
    has_more: true,
  });
  await respond("explore/filter-options/breweries?search=&offset=25&limit=25");
  expect(fulfill.mock.lastCall?.[0].json).toEqual({
    items: [{ id: 25, name: "Brewery 25" }],
    has_more: false,
  });
  await respond(
    "explore/filter-options/breweries?search=BREWERY+2&selected_id=2&offset=0&limit=1",
  );
  expect(fulfill.mock.lastCall?.[0].json).toEqual({
    items: [{ id: 2, name: "Brewery 2" }],
    has_more: false,
  });
  await respond("explore/filter-options/breweries?offset=26&limit=25");
  expect(fulfill.mock.lastCall?.[0].json).toEqual({
    items: [],
    has_more: false,
  });
  expect(errors).toEqual([]);
  expect(abort).not.toHaveBeenCalled();
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  try {
    await respond("explore/unmocked");
    expect(errors).toEqual([
      "[webkit] Beer Explorer navigation: unmocked GET http://localhost/api/v1/explore/unmocked",
    ]);
    expect(log).toHaveBeenCalledWith(errors[0]);
    expect(abort).toHaveBeenCalledWith("failed");
    expect(
      await guardUnmockedApi(
        { route: async () => {} } as unknown as BrowserContext,
        "[firefox] Other test",
      ),
    ).toEqual([]);
  } finally {
    log.mockRestore();
  }
});

function fixture(expected?: (request: Request, reason: string) => boolean) {
  const events = new EventEmitter();
  let location = "http://localhost/explore/styles";
  const mainFrame = {};
  const page = Object.assign(events, {
    mainFrame: () => mainFrame,
    url: () => location,
    isClosed: () => false,
  }) as unknown as Page;
  const observer = observeApiFailures(page, expected);
  const request = (reason: string, path = "/api/v1/explore/styles") =>
    ({
      url: () => `http://localhost${path}`,
      method: () => "GET",
      failure: () => ({ errorText: reason }),
      isNavigationRequest: () => false,
    }) as Request;
  return {
    events,
    observer,
    request,
    navigate: () => (location = "http://localhost/explore/beers"),
    reload: () =>
      events.emit("request", {
        isNavigationRequest: () => true,
        frame: () => mainFrame,
        url: () => location,
      }),
    commitNavigation: () => events.emit("framenavigated", mainFrame),
  };
}

test("reports HTTP and transport failures once per API request with diagnostics", () => {
  const { events, observer, request } = fixture();
  const failed = request("net::ERR_CONNECTION_RESET");
  events.emit("request", failed);
  events.emit("requestfailed", failed);
  events.emit("requestfailed", failed);
  const http = request("");
  events.emit("response", {
    request: () => http,
    status: () => 503,
  });
  events.emit("requestfailed", request("net::ERR_ABORTED"));
  events.emit("requestfailed", request("failed", "/image.png"));
  expect(observer.errors).toEqual([
    "GET http://localhost/api/v1/explore/styles: net::ERR_CONNECTION_RESET",
    "GET http://localhost/api/v1/explore/styles: HTTP 503",
    "GET http://localhost/api/v1/explore/styles: net::ERR_ABORTED",
  ]);
  observer.dispose();
  expect(events.eventNames()).toEqual([]);
});

test("excludes contextual navigation, superseded requests and teardown cancellations", () => {
  const { events, observer, request, navigate } = fixture();
  const stale = request("NS_BINDING_ABORTED");
  events.emit("request", stale);
  events.emit("request", request(""));
  events.emit("requestfailed", stale);
  const navigation = request("cancelled");
  events.emit("request", navigation);
  navigate();
  events.emit("requestfailed", navigation);
  observer.dispose();
  events.emit("requestfailed", request("net::ERR_ABORTED"));
  expect(observer.errors).toEqual([]);
});

test("allows explicit error-handling expectations without hiding unrelated failures", () => {
  const { events, observer, request } = fixture(
    (request, reason) =>
      new URL(request.url()).pathname === "/api/v1/explore/styles" &&
      reason === "net::ERR_FAILED",
  );
  events.emit("requestfailed", request("net::ERR_FAILED"));
  events.emit("requestfailed", request("net::ERR_CONNECTION_RESET"));
  expect(observer.errors).toHaveLength(1);
  observer.dispose();
});

test("recognizes WebKit reload cancellations before URL changes without hiding transport errors", () => {
  const { events, observer, request, reload, commitNavigation } = fixture();
  const cancelled = request("Load request cancelled");
  const broken = request("net::ERR_CONNECTION_RESET", "/api/v1/health");
  events.emit("request", cancelled);
  events.emit("request", broken);
  reload();
  events.emit("requestfailed", cancelled);
  events.emit("requestfailed", broken);
  commitNavigation();
  // Even WebKit cancellation text is unexpected when no navigation or replacement exists.
  const unexplained = request("Load request cancelled");
  events.emit("request", unexplained);
  events.emit("requestfailed", unexplained);
  expect(observer.errors).toEqual([
    "GET http://localhost/api/v1/health: net::ERR_CONNECTION_RESET",
    "GET http://localhost/api/v1/explore/styles: Load request cancelled",
  ]);
  observer.dispose();
});
