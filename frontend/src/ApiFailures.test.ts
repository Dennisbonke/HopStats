/// <reference types="node" />
import { EventEmitter } from "node:events";
import type { Page, Request, Response } from "@playwright/test";
import { expect, test } from "vitest";
import { observeApiFailures } from "../responsive-tests/api-failures";

function fixture(expected?: (request: Request, reason: string) => boolean) {
  const events = new EventEmitter();
  let location = "http://localhost/explore/styles";
  const page = Object.assign(events, {
    url: () => location,
    isClosed: () => false,
  }) as unknown as Page;
  const observer = observeApiFailures(page, expected);
  const request = (reason: string, path = "/api/v1/explore/styles") =>
    ({
      url: () => `http://localhost${path}`,
      method: () => "GET",
      failure: () => ({ errorText: reason }),
    }) as Request;
  return {
    events,
    observer,
    request,
    navigate: () => (location = "http://localhost/explore/beers"),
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
  } as Response);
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
