import type { Page, Request, Response } from "@playwright/test";

// Keep expectations specific to an endpoint and failure; never suppress a whole API.
export function observeApiFailures(
  page: Page,
  expected: (request: Request, reason: string) => boolean = () => false,
) {
  const errors: string[] = [];
  const starts = new Map<Request, { location: string; sequence: number }>();
  const latest = new Map<string, number>();
  const reported = new Set<Request>();
  let sequence = 0;
  const key = (request: Request) =>
    `${request.method()} ${new URL(request.url()).pathname}`;
  const isApi = (request: Request) =>
    new URL(request.url()).pathname.startsWith("/api/v1/");
  const onRequest = (request: Request) => {
    if (!isApi(request)) return;
    starts.set(request, { location: page.url(), sequence: ++sequence });
    latest.set(key(request), sequence);
  };
  const report = (request: Request, reason: string) => {
    if (!isApi(request) || reported.has(request) || expected(request, reason))
      return;
    reported.add(request);
    errors.push(`${request.method()} ${request.url()}: ${reason}`);
  };
  const onResponse = (response: Response) => {
    if (response.status() >= 400)
      report(response.request(), `HTTP ${response.status()}`);
  };
  const onFailed = (request: Request) => {
    const reason = request.failure()?.errorText ?? "Unknown transport failure";
    const start = starts.get(request);
    // An abort alone is not sufficient: require navigation or a replacement request.
    const cancelled = /abort|cancel|NS_BINDING_ABORTED/i.test(reason);
    if (
      cancelled &&
      (page.isClosed() ||
        (start &&
          (start.location !== page.url() ||
            start.sequence < (latest.get(key(request)) ?? 0))))
    )
      return;
    report(request, reason);
  };
  page.on("request", onRequest);
  page.on("response", onResponse);
  page.on("requestfailed", onFailed);
  return {
    errors,
    dispose() {
      page.off("request", onRequest);
      page.off("response", onResponse);
      page.off("requestfailed", onFailed);
      starts.clear();
      latest.clear();
      reported.clear();
    },
  };
}
