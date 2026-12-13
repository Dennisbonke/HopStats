import type { NavigateOptions, To } from "react-router";

// HopStats uses BrowserRouter and tests use MemoryRouter in declarative mode.
declare module "react-router" {
  interface NavigateFunction {
    (to: To, options?: NavigateOptions): void;
    (delta: number): void;
  }
}
