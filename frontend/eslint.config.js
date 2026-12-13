import eslint from "@eslint/js";
import { defineConfig, globalIgnores } from "eslint/config";
import reactHooks from "eslint-plugin-react-hooks";
import globals from "globals";
import tseslint from "typescript-eslint";

const scripts = "**/*.{js,mjs,cjs,jsx,ts,mts,cts,tsx}";

export default defineConfig(
  globalIgnores([
    "dist/",
    "coverage/",
    "playwright-report/",
    "test-results/",
    "vite.config.{js,d.ts}",
  ]),
  {
    name: "hopstats/javascript-baseline",
    files: [scripts],
    extends: [eslint.configs.recommended],
    linterOptions: { reportUnusedDisableDirectives: "error" },
  },
  {
    name: "hopstats/node-tooling",
    files: ["*.config.{js,mjs,cjs,ts,mts,cts}", "scripts/" + scripts],
    languageOptions: { globals: globals.node },
  },
  {
    name: "hopstats/typescript",
    files: ["**/*.{ts,mts,cts,tsx}"],
    extends: [tseslint.configs.recommendedTypeChecked],
    languageOptions: {
      parserOptions: {
        project: "./tsconfig.eslint.json",
        tsconfigRootDir: import.meta.dirname,
      },
    },
  },
  {
    name: "hopstats/react",
    files: ["src/" + scripts],
    languageOptions: {
      globals: globals.browser,
      parserOptions: { ecmaFeatures: { jsx: true } },
    },
    plugins: { "react-hooks": reactHooks },
    rules: {
      "react-hooks/rules-of-hooks": "error",
      "react-hooks/exhaustive-deps": "error",
    },
  },
  {
    name: "hopstats/vitest",
    files: ["src/**/*.test.{ts,tsx}", "src/test{Setup,Utils}.ts"],
    rules: {
      // Test doubles often return an already settled async result.
      "@typescript-eslint/require-await": "off",
    },
  },
  {
    name: "hopstats/playwright",
    files: ["responsive-tests/" + scripts],
    // Test runners use Node; page evaluation callbacks execute in the browser.
    languageOptions: { globals: { ...globals.node, ...globals.browser } },
  },
);
