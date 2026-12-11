import { expect, test } from "vitest";
import {
  normalizeHexColor,
  normalizeHexTokens,
} from "../responsive-tests/color-tokens";

test.each([
  ["#fff", "#ffffff"],
  ["#ffffff", "#ffffff"],
  ["#FFF", "#ffffff"],
  ["#abc", "#aabbcc"],
  ["#ABCDEF", "#abcdef"],
  ["#172533", "#172533"],
  ["#ffe", "#ffffee"],
  ["#ffff", "#ffff"],
  ["#ffffff00", "#ffffff00"],
  ["light", "light"],
  ["rgb(255, 255, 255)", "rgb(255, 255, 255)"],
])("normalizes hex notation %s to %s", (actual, expected) => {
  expect(normalizeHexColor(actual)).toBe(expected);
});

test("preserves exact palette distinctions and rendered-style fields", () => {
  expect(
    normalizeHexTokens({
      surface: "#fff",
      dangerText: "#ffffff",
      colorScheme: "light",
      background: "rgb(255, 255, 255)",
    }),
  ).toEqual({
    surface: "#ffffff",
    dangerText: "#ffffff",
    colorScheme: "light",
    background: "rgb(255, 255, 255)",
  });
  for (const different of ["#ffe", "#172533", "#ffff", "#ffffff00"])
    expect(normalizeHexColor(different)).not.toBe(normalizeHexColor("#fff"));
});
