import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import App from "./App";

const completed = {
  id: 1,
  source_type: "checkins",
  filename: "checkins.csv",
  sha256: "hash",
  started_at: "2026-10-14T10:00:00Z",
  completed_at: "2026-10-14T10:00:01Z",
  source_exported_at: null,
  status: "completed",
  inserted_count: 3,
  updated_count: 1,
  unchanged_count: 2,
  removed_count: 0,
  rejected_count: 0,
  error_code: null,
  error_summary: null,
  errors: [],
};

function renderImports(fetchMock: ReturnType<typeof vi.fn>) {
  vi.stubGlobal("fetch", fetchMock);
  return render(
    <MemoryRouter initialEntries={["/imports"]}>
      <App />
    </MemoryRouter>,
  );
}

beforeEach(() => {
  vi.restoreAllMocks();
});
afterEach(() => cleanup());

test("renders import sections and empty history", async () => {
  const fetchMock = vi.fn().mockImplementation((url: string) => {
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
    return Promise.resolve({ ok: true, json: async () => [] });
  });
  renderImports(fetchMock);
  expect(await screen.findByText("Untappd check-in CSV")).toBeInTheDocument();
  expect(screen.getByText("Untappd stash CSV")).toBeInTheDocument();
  expect(screen.getByText(/No imports yet/)).toBeInTheDocument();
});

function mockImportUploads(upload: (attempt: number) => Response) {
  const submissions: FormData[] = [];
  const fetchMock = vi.fn(async (url: string, options?: RequestInit) => {
    if (url === "/api/v1/auth/me") {
      return Response.json({
        id: 1,
        username: "local",
        created_at: "2026-10-14T00:00:00Z",
      });
    }
    if (options?.method === "POST") {
      submissions.push(options.body as FormData);
      return upload(submissions.length);
    }
    return Response.json([]);
  });
  renderImports(fetchMock);
  return { submissions, fetchMock };
}

const exportTime = "2026-10-13T23:45";
const checkinExportLabel = "Export generation date and time (optional)";
const file = (name: string) =>
  new File(["csv contents"], name, { type: "text/csv" });

function enterExportTime(label = checkinExportLabel) {
  fireEvent.change(screen.getByLabelText(label), {
    target: { value: exportTime },
  });
}

test.each([
  {
    source: "checkins",
    region: "Untappd check-in CSV",
    label: checkinExportLabel,
  },
  {
    source: "inventory",
    region: "Untappd stash CSV",
    label: "Trusted export date (optional)",
  },
])(
  "$source submits a dated file and then a different file without the old date",
  async ({ source, region, label }) => {
    const { submissions, fetchMock } = mockImportUploads(() =>
      Response.json({ ...completed, source_type: source }),
    );
    const user = userEvent.setup();
    const section = within(await screen.findByRole("region", { name: region }));
    const picker = section.getByLabelText("Choose CSV file");
    const upload = section.getByRole("button", { name: "Upload CSV" });
    await user.upload(picker, file("newer.csv"));
    expect(section.getByText("Selected: newer.csv")).toBeInTheDocument();
    enterExportTime(label);
    if (source === "inventory")
      await user.click(section.getByLabelText(/understand this replaces/));
    await user.click(upload);
    expect(await section.findByText("Import complete")).toBeInTheDocument();
    expect(submissions[0].get("source_exported_at")).toBe(exportTime);
    if (source === "checkins")
      expect(submissions[0].get("source_timezone")).toBe(
        Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC",
      );

    await user.upload(picker, file("older.csv"));
    expect(section.queryByText("Import complete")).not.toBeInTheDocument();
    await user.click(upload);
    expect(await section.findByText("Import complete")).toBeInTheDocument();
    expect(submissions).toHaveLength(2);
    expect((submissions[1].get("file") as File).name).toBe("older.csv");
    expect(submissions[1].has("source_exported_at")).toBe(false);
    expect(submissions[1].has("source_timezone")).toBe(false);
    expect(fetchMock).toHaveBeenCalledWith(
      `/api/v1/imports/${source}`,
      expect.objectContaining({ method: "POST", body: submissions[1] }),
    );
    expect(
      fetchMock.mock.calls.filter(([url]) => url === "/api/v1/imports"),
    ).toHaveLength(3);
  },
);

test.each(["replace", "clear and replace"])(
  "%s a dated file before submitting it",
  async (action) => {
    const { submissions } = mockImportUploads(() => Response.json(completed));
    const user = userEvent.setup();
    const section = within(
      await screen.findByRole("region", { name: "Untappd check-in CSV" }),
    );
    const picker = section.getByLabelText("Choose CSV file");
    const upload = section.getByRole("button", { name: "Upload CSV" });
    await user.upload(picker, file("first.csv"));
    enterExportTime();
    if (action === "clear and replace") {
      await user.upload(picker, []);
      expect(upload).toBeDisabled();
      expect(section.getByLabelText(checkinExportLabel)).toHaveValue("");
    }
    await user.upload(picker, file("second.csv"));
    await user.click(upload);
    expect(await section.findByText("Import complete")).toBeInTheDocument();
    expect(submissions).toHaveLength(1);
    expect((submissions[0].get("file") as File).name).toBe("second.csv");
    expect(submissions[0].has("source_exported_at")).toBe(false);
  },
);

test("requires stash replacement confirmation and displays validation errors", async () => {
  const failed = {
    ...completed,
    status: "failed",
    error_code: "invalid_csv",
    error_summary: "row 2 is invalid",
    errors: [{ row_number: 2, field: "quantity", reason: "invalid quantity" }],
  };
  const fetchMock = vi
    .fn()
    .mockImplementation((url: string, options?: RequestInit) => {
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
      if (options?.method === "POST") {
        return Promise.resolve({
          ok: false,
          status: 422,
          json: async () => failed,
        });
      }
      return Promise.resolve({ ok: true, json: async () => [] });
    });
  const user = userEvent.setup();
  renderImports(fetchMock);
  await screen.findByText("Untappd check-in CSV");
  const file = new File(["item_id,quantity"], "stash.csv", {
    type: "text/csv",
  });
  await user.upload(screen.getAllByLabelText("Choose CSV file")[1], file);
  const uploadButton = screen.getAllByRole("button", { name: "Upload CSV" })[1];
  expect(uploadButton).toBeDisabled();
  await user.click(screen.getByLabelText(/understand this replaces/));
  await user.click(uploadButton);
  expect(
    (await screen.findAllByText("row 2 is invalid")).length,
  ).toBeGreaterThan(0);
  expect(screen.getByText(/Row 2, quantity/)).toBeInTheDocument();
});

test("requires a second acknowledgement for an undated replacement", async () => {
  let uploads = 0;
  const undated = {
    ...completed,
    source_type: "inventory",
    error_code: "undated_snapshot",
    status: "failed",
    error_summary: "undated",
  };
  const fetchMock = vi
    .fn()
    .mockImplementation((url: string, options?: RequestInit) => {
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
      if (options?.method === "POST") {
        uploads += 1;
        return uploads === 1
          ? Promise.resolve({
              ok: false,
              status: 409,
              json: async () => undated,
            })
          : Promise.resolve({
              ok: true,
              json: async () => ({ ...completed, source_type: "inventory" }),
            });
      }
      return Promise.resolve({ ok: true, json: async () => [] });
    });
  const user = userEvent.setup();
  renderImports(fetchMock);
  await screen.findByText("Untappd check-in CSV");
  const file = new File(["item_id,quantity"], "stash.csv", {
    type: "text/csv",
  });
  await user.upload(screen.getAllByLabelText("Choose CSV file")[1], file);
  await user.click(screen.getByLabelText(/understand this replaces/));
  await user.click(screen.getAllByRole("button", { name: "Upload CSV" })[1]);
  expect(
    await screen.findByText(/This export has no trusted date/),
  ).toBeInTheDocument();
  const retry = screen.getByLabelText(/This export has no trusted date/);
  expect(
    screen.getAllByRole("button", { name: "Upload CSV" })[1],
  ).toBeDisabled();
  await user.click(retry);
  await user.click(screen.getAllByRole("button", { name: "Upload CSV" })[1]);
  expect(await screen.findByText("Import complete")).toBeInTheDocument();
  expect(uploads).toBe(2);
});

test.each(["network error", "validation error"])(
  "a retry after a %s retains the current file metadata",
  async (failure) => {
    const message =
      failure === "network error"
        ? "Network error while uploading the file"
        : "This export time is ambiguous.";
    const { submissions } = mockImportUploads((attempt) => {
      if (attempt > 1) return Response.json(completed);
      if (failure === "network error") throw new Error("offline");
      return Response.json({ detail: message }, { status: 422 });
    });
    const user = userEvent.setup();
    const section = within(
      await screen.findByRole("region", { name: "Untappd check-in CSV" }),
    );
    const upload = section.getByRole("button", { name: "Upload CSV" });
    await user.upload(
      section.getByLabelText("Choose CSV file"),
      file("retry.csv"),
    );
    enterExportTime();
    await user.click(upload);
    expect(await section.findByRole("alert")).toHaveTextContent(message);
    await user.click(upload);
    expect(await section.findByText("Import complete")).toBeInTheDocument();
    expect(section.queryByRole("alert")).not.toBeInTheDocument();
    expect(submissions).toHaveLength(2);
    for (const payload of submissions) {
      expect((payload.get("file") as File).name).toBe("retry.csv");
      expect(payload.get("source_exported_at")).toBe(exportTime);
      expect(payload.get("source_timezone")).toBe(
        submissions[0].get("source_timezone"),
      );
    }
  },
);

test("history preserves complete records and refreshes both responsive presentations", async () => {
  const filename = `untappd-${"long-export-name".repeat(12)}.csv`;
  const failed = {
    ...completed,
    id: 2,
    filename: "stash.csv",
    source_type: "inventory",
    status: "failed",
    error_summary: "A row was invalid",
    rejected_count: 7,
  };
  let historyRequests = 0;
  renderImports(
    vi.fn(async (url: string) => {
      if (url === "/api/v1/auth/me")
        return Response.json({
          id: 1,
          username: "local",
          created_at: "2026-10-14T00:00:00Z",
        });
      if (url === "/api/v1/imports") {
        historyRequests++;
        return Response.json(
          historyRequests === 1
            ? [failed]
            : [{ ...completed, filename, inserted_count: 1234567 }, failed],
        );
      }
      return Response.json({});
    }),
  );
  const table = within(
    await screen.findByRole("table", { name: "Import history" }),
  );
  const cards = within(screen.getByRole("list", { name: "Import history" }));
  expect(table.getByRole("columnheader", { name: "Unchanged" })).toBeVisible();
  expect(cards.getByText("A row was invalid")).toBeVisible();
  await userEvent.click(screen.getByRole("button", { name: "Refresh" }));
  for (const history of [table, cards]) {
    expect(await history.findByText(filename)).toBeVisible();
    expect(history.getByText("1234567")).toBeVisible();
    expect(history.getByText("Check-ins")).toBeVisible();
    expect(history.getByText("Stash")).toBeVisible();
    expect(history.getByText("completed")).toHaveClass(
      "ui-status-badge--success",
    );
    expect(history.getByText("failed")).toHaveClass("ui-status-badge--error");
  }
  expect(historyRequests).toBe(2);
});
