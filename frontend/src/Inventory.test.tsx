import { fetchInputUrl, parseRequestBody } from "./testUtils";
import {
  act,
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import App from "./App";
import type { LocationNode } from "./api/locations";

const shelf = { id: 4, name: "Shelf A", path: "Storage → Shelf A" };
const cellar = { id: 5, name: "Cellar", path: "Storage → Cellar" };
const item = {
  id: 1,
  source_item_id: "stash-1",
  source_system: "untappd_stash",
  source_name: "Untappd stash",
  beer_id: 2,
  beer_name: "Example IPA",
  brewery_name: "Example Brewery",
  style_id: 3,
  style_name: "IPA",
  abv: 6.5,
  ibu: 40,
  photo_url: null,
  quantity: 2,
  container: "Bottle",
  notes: "Shelf A",
  purchase_date: "2026-09-01",
  bottled_date: null,
  best_before: "2100-01-01",
  raw_best_before: "2100-01-01",
  best_before_suspicious: true,
  purchase_location: "Shop",
  purchase_price: 4.5,
  created_at_source: null,
  imported_at: "2026-10-01T00:00:00+00:00",
  location: shelf,
  allocations: [{ location: shelf, quantity: 2 }],
  allocated_quantity: 2,
  unallocated_quantity: 0,
  location_filtered_quantity: null,
  allocation_method: "automatic",
  allocation_revision: "initial-revision",
  location_resolution_status: "resolved",
  location_resolution_source: "alias",
  location_resolution_detail: "Exact normalized location name or alias.",
  match_status: "unmatched",
  matched_checkin_beer_id: null,
  source_metadata: null,
};

const locations = {
  locations: [
    {
      id: 1,
      name: "Storage",
      parent_id: null,
      description: null,
      path: "Storage",
      aliases: [],
      record_count: 1,
      total_units: 2,
      children: [],
    },
  ],
  unresolved: { record_count: 0, total_units: 0 },
};

beforeEach(() => {
  vi.stubGlobal(
    "fetch",
    vi.fn().mockImplementation((url: string) => {
      if (url === "/api/v1/health") return Promise.resolve({ ok: true });
      if (url === "/api/v1/auth/me")
        return Promise.resolve({
          ok: true,
          status: 200,
          json: async () => ({
            id: 1,
            username: "local",
            created_at: "2026-10-14T00:00:00Z",
          }),
        });
      if (url.startsWith("/api/v1/inventory/1"))
        return Promise.resolve({ ok: true, json: async () => item });
      if (url.startsWith("/api/v1/inventory/styles"))
        return Promise.resolve({
          ok: true,
          json: async () => [{ id: 3, name: "IPA" }],
        });
      if (url.startsWith("/api/v1/inventory"))
        return Promise.resolve({
          ok: true,
          json: async () => ({
            items: [item],
            page: 1,
            page_size: 25,
            total: 1,
            total_pages: 1,
          }),
        });
      return Promise.resolve({ ok: true, json: async () => locations });
    }),
  );
});
afterEach(() => cleanup());

test("loads inventory, applies search, and opens record details", async () => {
  const user = userEvent.setup();
  render(
    <MemoryRouter initialEntries={["/inventory"]}>
      <App />
    </MemoryRouter>,
  );

  expect((await screen.findAllByText("Example IPA")).length).toBeGreaterThan(0);
  expect(
    screen.getByText("Suspicious best-before date; review manually."),
  ).toBeInTheDocument();
  await user.type(screen.getByPlaceholderText("Search inventory…"), "Example");
  await user.click(screen.getByRole("button", { name: "Search" }));
  expect(
    vi
      .mocked(globalThis.fetch)
      .mock.calls.some(([url]) =>
        fetchInputUrl(url).includes("search=Example"),
      ),
  ).toBe(true);
  await user.click(screen.getByRole("button", { name: "Details" }));
  expect(
    await screen.findByRole("dialog", { name: "Example IPA" }),
  ).toBeInTheDocument();
  expect(await screen.findByText("Original notes")).toBeInTheDocument();
  expect(
    screen.getByText("This does not prove the beer was never checked in."),
  ).toBeInTheDocument();
});

test("offers inventory sorts and optional style grouping without clearing search", async () => {
  const user = userEvent.setup();
  render(
    <MemoryRouter initialEntries={["/inventory"]}>
      <App />
    </MemoryRouter>,
  );
  expect(await screen.findAllByText("Example IPA")).toHaveLength(2);
  const sort = screen.getByLabelText("Sort order");
  expect(sort).toHaveDisplayValue("Beer name A–Z");
  for (const label of [
    "ABV high to low",
    "Best-before furthest",
    "Style Z–A",
    "Brewery Z–A",
    "Location Z–A",
  ]) {
    expect(screen.getByRole("option", { name: label })).toBeInTheDocument();
  }
  const search = screen.getByPlaceholderText("Search inventory…");
  await user.type(search, "Example");
  await user.click(screen.getByRole("button", { name: "Search" }));
  await user.click(screen.getByLabelText("Group by beer style"));
  expect(screen.getByPlaceholderText("Search inventory…")).toHaveValue(
    "Example",
  );
  expect(screen.getByLabelText("Sort within styles")).toBeInTheDocument();
  expect(
    await screen.findByRole("heading", { name: "IPA (1 total)" }),
  ).toBeInTheDocument();
  expect(
    screen.getByText("Showing 1 of 1 matching entries on this page."),
  ).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Next" })).toBeDisabled();
  expect(screen.queryByLabelText("Sort order")).not.toBeInTheDocument();
  expect(
    vi
      .mocked(globalThis.fetch)
      .mock.calls.some(
        ([url]) =>
          fetchInputUrl(url).includes("group_by=style") &&
          fetchInputUrl(url).includes("search=Example"),
      ),
  ).toBe(true);
  await user.selectOptions(
    screen.getByLabelText("Sort within styles"),
    "abv_desc",
  );
  await user.click(screen.getByLabelText("Group by beer style"));
  expect(screen.queryByLabelText("Sort within styles")).not.toBeInTheDocument();
  expect(screen.getByLabelText("Sort order")).toBeInTheDocument();
  expect(
    vi
      .mocked(globalThis.fetch)
      .mock.calls.some(
        ([url]) =>
          fetchInputUrl(url).includes("sort=beer_name_asc") &&
          fetchInputUrl(url).includes("search=Example"),
      ),
  ).toBe(true);
});

test("paginates grouped inventory and resets the page when switching modes", async () => {
  const user = userEvent.setup();
  const secondItem = {
    ...item,
    id: 2,
    source_item_id: "stash-2",
    beer_name: "Second page Lager",
    style_name: "Lager",
  };
  const inventoryRequests: URL[] = [];
  const response = (body: unknown) => ({
    ok: true,
    status: 200,
    json: async () => body,
  });
  vi.stubGlobal(
    "fetch",
    vi.fn().mockImplementation((input: string) => {
      if (input === "/api/v1/health")
        return Promise.resolve(response({ ok: true }));
      if (input === "/api/v1/auth/me")
        return Promise.resolve(
          response({
            id: 1,
            username: "local",
            created_at: "2026-10-14T00:00:00Z",
          }),
        );
      if (input.startsWith("/api/v1/inventory/styles"))
        return Promise.resolve(response([{ id: 3, name: "IPA" }]));
      if (input.startsWith("/api/v1/inventory?")) {
        const url = new URL(input, "http://localhost");
        inventoryRequests.push(url);
        const isSecondPage = url.searchParams.get("page") === "2";
        return Promise.resolve(
          response({
            items: [isSecondPage ? secondItem : item],
            page: isSecondPage ? 2 : 1,
            page_size: 25,
            total: 26,
            total_pages: 2,
            style_groups: [{ style_id: 3, style_name: "IPA", total: 26 }],
          }),
        );
      }
      return Promise.resolve(response(locations));
    }),
  );

  render(
    <MemoryRouter initialEntries={["/inventory"]}>
      <App />
    </MemoryRouter>,
  );
  expect(await screen.findAllByText("Example IPA")).not.toHaveLength(0);
  await user.click(screen.getByLabelText("Group by beer style"));
  expect(
    await screen.findByText("Showing 1 of 26 matching entries on this page."),
  ).toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "Next" }));

  expect(await screen.findAllByText("Second page Lager")).not.toHaveLength(0);
  expect(
    inventoryRequests.some(
      (url) =>
        url.searchParams.get("group_by") === "style" &&
        url.searchParams.get("page") === "2",
    ),
  ).toBe(true);

  await user.click(screen.getByLabelText("Group by beer style"));
  await waitFor(() =>
    expect(
      inventoryRequests.some(
        (url) =>
          !url.searchParams.has("group_by") &&
          url.searchParams.get("page") === "1",
      ),
    ).toBe(true),
  );
  expect(await screen.findAllByText("Example IPA")).not.toHaveLength(0);
});

test("shows a useful empty inventory state", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn().mockImplementation((url: string) => {
      if (url === "/api/v1/health") return Promise.resolve({ ok: true });
      if (url === "/api/v1/auth/me")
        return Promise.resolve({
          ok: true,
          status: 200,
          json: async () => ({
            id: 1,
            username: "local",
            created_at: "2026-10-14T00:00:00Z",
          }),
        });
      if (url.startsWith("/api/v1/inventory/styles"))
        return Promise.resolve({ ok: true, json: async () => [] });
      if (url.startsWith("/api/v1/inventory"))
        return Promise.resolve({
          ok: true,
          json: async () => ({
            items: [],
            page: 1,
            page_size: 25,
            total: 0,
            total_pages: 0,
          }),
        });
      return Promise.resolve({
        ok: true,
        json: async () => ({
          locations: [],
          unresolved: { record_count: 0, total_units: 0 },
        }),
      });
    }),
  );
  render(
    <MemoryRouter initialEntries={["/inventory"]}>
      <App />
    </MemoryRouter>,
  );
  expect(
    await screen.findByText("No inventory records match these filters."),
  ).toBeInTheDocument();
});

test("ignores out-of-order inventory responses and stale errors", async () => {
  const user = userEvent.setup();
  const requests: Array<{
    resolve: (response: unknown) => void;
    reject: (error: Error) => void;
  }> = [];
  const newItem = { ...item, beer_name: "New result" };
  vi.stubGlobal(
    "fetch",
    vi.fn().mockImplementation((url: string) => {
      if (url === "/api/v1/health") return Promise.resolve({ ok: true });
      if (url === "/api/v1/auth/me")
        return Promise.resolve({
          ok: true,
          status: 200,
          json: async () => ({
            id: 1,
            username: "local",
            created_at: "2026-10-14T00:00:00Z",
          }),
        });
      if (url.startsWith("/api/v1/inventory/styles")) {
        return Promise.resolve({ ok: true, json: async () => [] });
      }
      if (url.startsWith("/api/v1/inventory")) {
        return new Promise((resolve, reject) =>
          requests.push({ resolve, reject }),
        );
      }
      return Promise.resolve({
        ok: true,
        json: async () => ({
          locations: [],
          unresolved: { record_count: 0, total_units: 0 },
        }),
      });
    }),
  );
  render(
    <MemoryRouter initialEntries={["/inventory"]}>
      <App />
    </MemoryRouter>,
  );
  await waitFor(() => expect(requests).toHaveLength(1));
  expect(screen.getByText("Loading inventory…")).toBeInTheDocument();

  await user.type(screen.getByPlaceholderText("Search inventory…"), "new");
  await user.click(screen.getByRole("button", { name: "Search" }));
  await waitFor(() => expect(requests).toHaveLength(2));
  requests[1].resolve({
    ok: true,
    json: async () => ({
      items: [newItem],
      page: 1,
      page_size: 25,
      total: 1,
      total_pages: 1,
    }),
  });
  expect((await screen.findAllByText("New result")).length).toBeGreaterThan(0);

  requests[0].reject(new Error("stale request failed"));
  await waitFor(() =>
    expect(
      screen.queryByText("Inventory data is temporarily unavailable."),
    ).not.toBeInTheDocument(),
  );
  expect(screen.queryByText("Old result")).not.toBeInTheDocument();
});

test("shows scoped units and saves partial allocations with the current revision", async () => {
  const full = {
    ...item,
    quantity: 3,
    location: null,
    allocations: [
      { location: shelf, quantity: 1 },
      { location: cellar, quantity: 1 },
    ],
    unallocated_quantity: 1,
    location_resolution_status: "partial",
    notes: "Shelf A\r\nCellar",
  };
  const partial = {
    ...full,
    location: shelf,
    allocations: [full.allocations[0]],
    allocated_quantity: 1,
    unallocated_quantity: 2,
    allocation_method: "manual",
    allocation_revision: "saved-revision",
  };
  const mockFetch = vi.mocked(fetch);
  const original = mockFetch.getMockImplementation()!;
  mockFetch.mockImplementation((url, init) => {
    if (url === "/api/v1/inventory/1/allocations" && init?.method === "PUT") {
      expect(parseRequestBody(init.body)).toEqual({
        revision: "initial-revision",
        allocations: [{ location_id: shelf.id, quantity: 1 }],
      });
      return Promise.resolve(new Response(JSON.stringify(partial)));
    }
    if (
      url === "/api/v1/inventory/1/allocations/reset" &&
      init?.method === "POST"
    ) {
      expect(parseRequestBody(init.body)).toEqual({
        revision: "saved-revision",
      });
      return Promise.resolve(new Response(JSON.stringify(full)));
    }
    if (url === "/api/v1/inventory/1")
      return Promise.resolve(new Response(JSON.stringify(full)));
    if (fetchInputUrl(url).startsWith("/api/v1/inventory?"))
      return Promise.resolve(
        new Response(
          JSON.stringify({
            items: [{ ...full, location_filtered_quantity: 1 }],
            page: 1,
            page_size: 25,
            total: 1,
            total_pages: 1,
          }),
        ),
      );
    return original(url, init);
  });

  const user = userEvent.setup();
  render(
    <MemoryRouter initialEntries={["/inventory?location_id=4"]}>
      <App />
    </MemoryRouter>,
  );
  const card = within(await screen.findByRole("article"));
  expect(card.getByText("2 locations")).toBeInTheDocument();
  expect(card.getByText("1 unallocated")).toBeInTheDocument();
  expect(screen.getByText("Storage → Cellar (1)")).toBeInTheDocument();
  expect(screen.getByText("1 unit", { exact: true })).toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "Details" }));

  const shelfQuantity = await screen.findByRole("spinbutton", {
    name: "Quantity at Storage → Shelf A",
  });
  await user.clear(shelfQuantity);
  await user.type(shelfQuantity, "3");
  const save = screen.getByRole("button", { name: "Save allocations" });
  expect(save).toBeDisabled();
  expect(screen.getByRole("alert")).toHaveTextContent(
    "Allocated quantity exceeds the imported quantity.",
  );
  await user.clear(shelfQuantity);
  await user.type(shelfQuantity, "1");
  await user.click(
    screen.getByRole("button", { name: "Remove Storage → Cellar" }),
  );
  await user.click(save);
  expect(await screen.findByText("Allocations saved.")).toBeInTheDocument();
  expect(screen.getByText("Partial · Manual")).toBeInTheDocument();
  expect(
    screen.getByText("3 imported · 1 allocated · 2 unallocated"),
  ).toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "Reset to automatic" }));
  expect(
    await screen.findByText("Automatic matching restored."),
  ).toBeInTheDocument();
  expect(screen.getByText("Partial · Automatic")).toBeInTheDocument();
});

function locationNode(
  location: { id: number; name: string; path: string },
  parentId: number | null = null,
  children: LocationNode[] = [],
): LocationNode {
  return {
    ...location,
    parent_id: parentId,
    description: null,
    aliases: [],
    record_count: 0,
    total_units: 0,
    children,
  };
}

function deferredResponse() {
  let resolve!: (response: Response) => void;
  const promise = new Promise<Response>((complete) => {
    resolve = complete;
  });
  return { promise, resolve };
}

function locationResponse(...nodes: LocationNode[]) {
  return Response.json({ ...locations, locations: nodes });
}

test("refreshes location options on opening and ignores an older location response", async () => {
  const started = deferredResponse();
  const getLocations = vi
    .fn<() => Promise<Response>>()
    .mockReturnValueOnce(started.promise)
    .mockResolvedValue(locationResponse(locationNode(cellar)));
  const mockFetch = vi.mocked(fetch);
  const original = mockFetch.getMockImplementation()!;
  mockFetch.mockImplementation((url, init) =>
    url === "/api/v1/locations" ? getLocations() : original(url, init),
  );

  const user = userEvent.setup();
  render(
    <MemoryRouter initialEntries={["/inventory"]}>
      <App />
    </MemoryRouter>,
  );
  await user.click(await screen.findByRole("button", { name: "Details" }));
  const dialog = within(await screen.findByRole("dialog"));
  expect(
    await dialog.findByRole("option", { name: cellar.path }),
  ).toBeInTheDocument();
  expect(getLocations).toHaveBeenCalledTimes(2);

  await act(async () =>
    started.resolve(locationResponse(locations.locations[0])),
  );
  expect(dialog.getByRole("option", { name: cellar.path })).toBeInTheDocument();
  expect(
    dialog.queryByRole("option", { name: "Storage" }),
  ).not.toBeInTheDocument();
});

test("retries a failed location refresh without replacing draft quantities", async () => {
  const getLocations = vi
    .fn<() => Promise<Response>>()
    .mockResolvedValueOnce(locationResponse(locations.locations[0]))
    .mockResolvedValueOnce(new Response(null, { status: 503 }))
    .mockResolvedValue(locationResponse(locationNode(cellar)));
  const mockFetch = vi.mocked(fetch);
  const original = mockFetch.getMockImplementation()!;
  mockFetch.mockImplementation((url, init) =>
    url === "/api/v1/locations" ? getLocations() : original(url, init),
  );

  const user = userEvent.setup();
  render(
    <MemoryRouter initialEntries={["/inventory"]}>
      <App />
    </MemoryRouter>,
  );
  await user.click(await screen.findByRole("button", { name: "Details" }));
  const dialog = within(await screen.findByRole("dialog"));
  expect(await dialog.findByRole("alert")).toHaveTextContent(
    "Storage locations are temporarily unavailable.",
  );
  expect(
    dialog.queryByRole("combobox", { name: "Location to add" }),
  ).not.toBeInTheDocument();
  const quantity = dialog.getByRole("spinbutton", {
    name: `Quantity at ${shelf.path}`,
  });
  await user.clear(quantity);
  await user.type(quantity, "1");
  await user.click(dialog.getByRole("button", { name: "Retry locations" }));
  expect(
    await dialog.findByRole("option", { name: cellar.path }),
  ).toBeInTheDocument();
  expect(quantity).toHaveValue(1);
});

test("recovers a stale revision with current locations and uses the refreshed revision", async () => {
  const moved = { ...shelf, name: "Shelf B", path: "Home → Shelf B" };
  const oldCrate = { id: 10, name: "Crate", path: "Storage → Crate" };
  const movedCrate = {
    ...oldCrate,
    name: "Oak crate",
    path: "Home → Oak crate",
  };
  const home = { id: 8, name: "Home", path: "Home" };
  const created = { id: 9, name: "New cabinet", path: "Home → New cabinet" };
  const full = {
    ...item,
    location: null,
    allocations: [
      { location: shelf, quantity: 1 },
      { location: cellar, quantity: 1 },
    ],
  };
  const updated = {
    ...item,
    location: moved,
    allocations: [{ location: moved, quantity: 1 }],
    allocation_revision: "refreshed-revision",
    location_resolution_status: "partial",
    allocated_quantity: 1,
    unallocated_quantity: 1,
  };
  const oldLocations = () =>
    locationResponse(
      locationNode(locations.locations[0], null, [
        locationNode(shelf, locations.locations[0].id),
        locationNode(cellar, locations.locations[0].id),
        locationNode(oldCrate, locations.locations[0].id),
      ]),
    );
  const getLocations = vi
    .fn<() => Promise<Response>>()
    .mockResolvedValueOnce(oldLocations())
    .mockResolvedValueOnce(oldLocations())
    .mockResolvedValueOnce(new Response(null, { status: 503 }))
    .mockResolvedValue(
      locationResponse(
        locationNode(home, null, [
          locationNode(moved, home.id),
          locationNode(created, home.id),
          locationNode(movedCrate, home.id),
        ]),
      ),
    );
  const getDetail = vi
    .fn<() => Promise<Response>>()
    .mockResolvedValueOnce(Response.json(full))
    .mockImplementation(() => Promise.resolve(Response.json(updated)));
  const save = vi
    .fn<(body: unknown) => Promise<Response>>()
    .mockResolvedValueOnce(
      Response.json(
        { detail: "This inventory entry changed." },
        { status: 409 },
      ),
    )
    .mockResolvedValue(
      Response.json({
        ...updated,
        location: null,
        allocation_method: "manual",
        allocations: [
          ...updated.allocations,
          { location: created, quantity: 1 },
        ],
        allocated_quantity: 2,
        unallocated_quantity: 0,
        location_resolution_status: "resolved",
      }),
    );
  const mockFetch = vi.mocked(fetch);
  const original = mockFetch.getMockImplementation()!;
  mockFetch.mockImplementation((url, init) => {
    if (url === "/api/v1/locations") return getLocations();
    if (url === "/api/v1/inventory/1") return getDetail();
    if (url === "/api/v1/inventory/1/allocations" && init?.method === "PUT") {
      return save(parseRequestBody(init.body));
    }
    return original(url, init);
  });

  const user = userEvent.setup();
  render(
    <MemoryRouter initialEntries={["/inventory"]}>
      <App />
    </MemoryRouter>,
  );
  await user.click(await screen.findByRole("button", { name: "Details" }));
  const dialog = within(await screen.findByRole("dialog"));
  await user.selectOptions(
    await dialog.findByRole("combobox", { name: "Location to add" }),
    String(oldCrate.id),
  );
  await user.click(dialog.getByRole("button", { name: "Save allocations" }));
  const reload = await dialog.findByRole("button", {
    name: "Reload allocations",
  });
  await user.click(reload);
  expect(
    await dialog.findByText("Unable to load locations (503)"),
  ).toBeInTheDocument();
  expect(
    dialog.getByRole("button", { name: "Save allocations" }),
  ).toBeDisabled();
  await user.click(reload);

  expect(await dialog.findByText("Allocations reloaded.")).toBeInTheDocument();
  expect(getDetail).toHaveBeenCalledTimes(3);
  expect(getLocations).toHaveBeenCalledTimes(4);
  expect(
    dialog.getByRole("spinbutton", { name: `Quantity at ${moved.path}` }),
  ).toHaveValue(1);
  expect(
    dialog.queryByRole("option", { name: moved.path }),
  ).not.toBeInTheDocument();
  expect(
    dialog.queryByRole("option", { name: cellar.path }),
  ).not.toBeInTheDocument();
  expect(
    dialog.queryByRole("option", { name: shelf.path }),
  ).not.toBeInTheDocument();
  const picker = dialog.getByRole("combobox", { name: "Location to add" });
  expect(picker).toHaveValue("");
  expect(
    within(picker).getByRole("option", { name: movedCrate.path }),
  ).toBeInTheDocument();
  expect(
    within(picker).queryByRole("option", { name: oldCrate.path }),
  ).not.toBeInTheDocument();
  await user.selectOptions(picker, String(created.id));
  await user.click(dialog.getByRole("button", { name: "Add location" }));
  await user.click(dialog.getByRole("button", { name: "Save allocations" }));
  expect(await dialog.findByText("Allocations saved.")).toBeInTheDocument();
  expect(save).toHaveBeenLastCalledWith({
    revision: "refreshed-revision",
    allocations: [
      { location_id: moved.id, quantity: 1 },
      { location_id: created.id, quantity: 1 },
    ],
  });
});

test("keeps a reopened editor when an earlier recovery finishes late", async () => {
  const recovery = deferredResponse();
  const earlier = { ...item, notes: "Earlier snapshot" };
  const reopened = { ...item, notes: "Current snapshot" };
  const getDetail = vi
    .fn<() => Promise<Response>>()
    .mockResolvedValueOnce(Response.json(item))
    .mockReturnValueOnce(recovery.promise)
    .mockResolvedValue(Response.json(reopened));
  const mockFetch = vi.mocked(fetch);
  const original = mockFetch.getMockImplementation()!;
  mockFetch.mockImplementation((url, init) => {
    if (url === "/api/v1/inventory/1") return getDetail();
    if (url === "/api/v1/inventory/1/allocations" && init?.method === "PUT") {
      return Promise.resolve(new Response(null, { status: 409 }));
    }
    return original(url, init);
  });
  const user = userEvent.setup();
  render(
    <MemoryRouter initialEntries={["/inventory"]}>
      <App />
    </MemoryRouter>,
  );
  await user.click(await screen.findByRole("button", { name: "Details" }));
  const dialog = within(await screen.findByRole("dialog"));
  await user.click(dialog.getByRole("button", { name: "Save allocations" }));
  await user.click(
    await dialog.findByRole("button", { name: "Reload allocations" }),
  );
  await user.click(dialog.getByRole("button", { name: "Close" }));
  await user.click(screen.getByRole("button", { name: "Details" }));
  expect(await screen.findByText("Current snapshot")).toBeInTheDocument();
  await act(async () => recovery.resolve(Response.json(earlier)));
  expect(screen.getByText("Current snapshot")).toBeInTheDocument();
  expect(screen.queryByText("Earlier snapshot")).not.toBeInTheDocument();
});

test("distinguishes identical location names and keeps unresolved units in mobile cards", async () => {
  const homeShelf = { id: 8, name: shelf.name, path: "Home → Shelf A" };
  const items = [
    item,
    {
      ...item,
      id: 2,
      beer_name: "Home IPA",
      location: homeShelf,
      allocations: [{ location: homeShelf, quantity: 1 }],
      allocated_quantity: 1,
      unallocated_quantity: 1,
    },
    {
      ...item,
      id: 3,
      beer_name: "Unresolved IPA",
      location: null,
      allocations: [],
      allocated_quantity: 0,
      unallocated_quantity: 2,
    },
  ];
  const mockFetch = vi.mocked(fetch);
  const original = mockFetch.getMockImplementation()!;
  mockFetch.mockImplementation((url, init) =>
    fetchInputUrl(url).startsWith("/api/v1/inventory?")
      ? Promise.resolve(
          Response.json({
            items,
            page: 1,
            page_size: 25,
            total: 3,
            total_pages: 1,
          }),
        )
      : original(url, init),
  );

  render(
    <MemoryRouter initialEntries={["/inventory"]}>
      <App />
    </MemoryRouter>,
  );
  const cards = await screen.findAllByRole("article");
  expect(within(cards[0]).getByText(shelf.path)).toBeInTheDocument();
  expect(within(cards[1]).getByText(homeShelf.path)).toBeInTheDocument();
  expect(within(cards[1]).getByText("1 unallocated")).toBeInTheDocument();
  expect(within(cards[2]).getByText("Unresolved")).toBeInTheDocument();
  expect(within(cards[2]).getByText("2 unallocated")).toBeInTheDocument();
});
