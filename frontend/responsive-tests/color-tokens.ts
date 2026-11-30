// CSS custom properties retain their source notation in getComputedStyle.
// Production minification may shorten #ffffff to #fff without changing color.
// Normalize hex spelling only; different colors and alpha values stay distinct.
export function normalizeHexColor(value: string): string {
  if (!/^#(?:[\da-f]{3}|[\da-f]{6})$/i.test(value)) return value;
  return value
    .toLowerCase()
    .replace(/^#([\da-f])([\da-f])([\da-f])$/, "#$1$1$2$2$3$3");
}

export function normalizeHexTokens(tokens: Record<string, string>) {
  return Object.fromEntries(
    Object.entries(tokens).map(([key, value]) => [
      key,
      normalizeHexColor(value),
    ]),
  );
}
