import type {
  BrowserContext,
  Frame,
  Page,
  Request,
  Response,
} from "@playwright/test";

export async function guardUnmockedApi(context: BrowserContext, label: string) {
  const errors: string[] = [];
  await context.route("**/api/v1/**", async (route) => {
    const request = route.request();
    const message = `${label}: unmocked ${request.method()} ${request.url()}`;
    errors.push(message);
    console.error(message);
    await route.abort("failed");
  });
  return errors;
}

// Keep expectations specific to an endpoint and failure; never suppress a whole API.
export function observeApiFailures(
  page: Page,
  expected: (request: Request, reason: string) => boolean = () => false,
) {
  const errors: string[] = [];
  const starts = new Map<
    Request,
    { location: string; sequence: number; navigation: number }
  >();
  const latest = new Map<string, number>();
  const reported = new Set<Request>();
  let sequence = 0;
  let navigation = 0;
  const key = (request: Request) =>
    `${request.method()} ${new URL(request.url()).pathname}`;
  const isApi = (request: Request) =>
    new URL(request.url()).pathname.startsWith("/api/v1/");
  const onNavigation = (frame: Frame) => {
    if (frame === page.mainFrame()) navigation++;
  };
  const onRequest = (request: Request) => {
    // Reloads can cancel fetches before the new document commits, at the same URL.
    if (request.isNavigationRequest() && request.frame() === page.mainFrame())
      navigation++;
    if (!isApi(request)) return;
    starts.set(request, {
      location: page.url(),
      sequence: ++sequence,
      navigation,
    });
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
          (start.navigation !== navigation ||
            start.location !== page.url() ||
            start.sequence < (latest.get(key(request)) ?? 0))))
    )
      return;
    report(request, reason);
  };
  page.on("framenavigated", onNavigation);
  page.on("request", onRequest);
  page.on("response", onResponse);
  page.on("requestfailed", onFailed);
  return {
    errors,
    dispose() {
      page.off("framenavigated", onNavigation);
      page.off("request", onRequest);
      page.off("response", onResponse);
      page.off("requestfailed", onFailed);
      starts.clear();
      latest.clear();
      reported.clear();
    },
  };
}
