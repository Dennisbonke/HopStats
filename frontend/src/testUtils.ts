export function fetchInputUrl(input: RequestInfo | URL | undefined): string {
  if (typeof input === "string" || input === undefined) return String(input);
  return input instanceof URL ? input.href : input.url;
}

export function parseRequestBody(body: BodyInit | null | undefined): unknown {
  if (typeof body !== "string") throw new Error("Expected a JSON request body");
  return JSON.parse(body);
}
