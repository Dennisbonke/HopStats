import type { Page, Request, Route } from "@playwright/test";
import { expect, test } from "vitest";
import {
  brewery,
  style,
  styledBeer,
  stubStyles,
} from "../responsive-tests/style-fixtures";

type Registration = {
  pattern: string | RegExp;
  handler: (route: Route) => Promise<unknown>;
};

// Exercise registered fixture responses without a browser or backend. Keep page
// and context registries separate to verify the teardown fallback as well.
async function fixtureRoutes() {
  const pageRoutes: Registration[] = [];
  const contextRoutes: Registration[] = [];
  const register =
    (routes: Registration[]) =>
    async (pattern: string | RegExp, handler: Registration["handler"]) => {
      routes.push({ pattern, handler });
    };
  await stubStyles({
    route: register(pageRoutes),
    context: () => ({ route: register(contextRoutes) }),
  } as unknown as Page);
  return async (path: string, scope: "page" | "context") => {
    const url = `http://localhost${path}`;
    const routes =
      scope === "page" ? [...contextRoutes, ...pageRoutes] : contextRoutes;
    const registration = [...routes].reverse().find(({ pattern }) => {
      if (pattern instanceof RegExp) return pattern.test(url);
      const escaped = pattern
        .split("**")
        .map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
      return new RegExp(`^${escaped.join(".*")}$`).test(url);
    });
    expect(registration, `Missing ${scope} mock for ${path}`).toBeDefined();
    let response: { status?: number; json?: unknown } = {};
    await registration!.handler({
      request: () => ({ url: () => url }) as Request,
      fulfill: async (options: typeof response) => {
        response = options;
      },
    } as Route);
    return { status: response.status ?? 200, json: response.json };
  };
}

test.each(["page", "context"] as const)(
  "Explorer navigation APIs have explicit %s mocks",
  async (scope) => {
    const respond = await fixtureRoutes();
    for (const [path, json] of [
      ["/api/v1/auth/me", { username: "synthetic" }],
      ["/api/v1/health", { status: "ok" }],
      ["/api/v1/explore/filter-bounds", { abv_max: 20 }],
      ["/api/v1/explore/style-bounds", { abv_max: 10 }],
      [`/api/v1/explore/beers/${styledBeer.id}`, { id: styledBeer.id }],
      [
        `/api/v1/explore/beers/${styledBeer.id}/checkins?page=1`,
        { page: 1, total: 26 },
      ],
      [`/api/v1/explore/styles/${style.id}`, { id: style.id }],
      [`/api/v1/explore/breweries/${brewery.id}`, { id: brewery.id }],
      [
        "/api/v1/explore/beers?sort=rating_desc",
        { items: [styledBeer, expect.objectContaining({ id: 2 })], total: 2 },
      ],
      ["/api/v1/explore/styles?search=Imperial", { items: [style], total: 1 }],
      [
        "/api/v1/explore/breweries?sort=unique_beers_desc",
        { items: [brewery], total: 1 },
      ],
      [
        "/api/v1/explore/filter-options/breweries?search=&offset=0&limit=25",
        { items: [styledBeer.brewery], has_more: false },
      ],
      [
        "/api/v1/explore/filter-options/styles?search=&offset=0&limit=100",
        { items: [style], has_more: false },
      ],
      [
        "/api/v1/explore/brewery-countries?search=&offset=0&limit=100",
        { items: ["Netherlands"], unknown_available: false },
      ],
    ] as const) {
      const expectedJson: unknown = expect.objectContaining(json);
      expect(await respond(path, scope), path).toEqual({
        status: 200,
        json: expectedJson,
      });
    }
    // Missing endpoints and unknown detail IDs must stay visible as failures.
    expect((await respond("/api/v1/explore/not-mocked", scope)).status).toBe(
      404,
    );
    expect((await respond("/api/v1/explore/styles/999", scope)).status).toBe(
      404,
    );
  },
);
