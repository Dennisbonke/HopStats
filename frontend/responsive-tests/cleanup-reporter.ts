import { basename } from "node:path";
import type {
  FullResult,
  Reporter,
  TestCase,
  TestResult,
} from "@playwright/test/reporter";
import { asRecord } from "../src/utils/unknown";
import type { CleanupTiming } from "./api-fixtures";

// Cumulative worker time is not suite wall time: projects/tests run concurrently.
// "Other" includes test bodies, fixture setup, screenshots and other hooks.
type Duration = { tests: number; totalMs: number };
type SlowTest = {
  file: string;
  browser: string;
  title: string;
  line: number;
  totalMs: number;
};

export default class CleanupReporter implements Reporter {
  private specifications = new Map<
    string,
    Duration & { browsers: Map<string, Duration> }
  >();
  private slowest: SlowTest[] = [];
  private projects = new Map<
    string,
    CleanupTiming & { tests: number; totalMs: number }
  >();

  onTestEnd(test: TestCase, result: TestResult) {
    const name = test.parent.project()!.name;
    const file = basename(test.location.file);
    const specification = this.specifications.get(file) ?? {
      tests: 0,
      totalMs: 0,
      browsers: new Map<string, Duration>(),
    };
    specification.tests++;
    specification.totalMs += result.duration;
    const browser = specification.browsers.get(name) ?? {
      tests: 0,
      totalMs: 0,
    };
    browser.tests++;
    browser.totalMs += result.duration;
    specification.browsers.set(name, browser);
    this.specifications.set(file, specification);
    this.slowest.push({
      file,
      browser: name,
      title: test.title,
      line: test.location.line,
      totalMs: result.duration,
    });
    this.slowest.sort((a, b) => b.totalMs - a.totalMs);
    this.slowest.length = Math.min(20, this.slowest.length);
    const summary = this.projects.get(name) ?? {
      tests: 0,
      totalMs: 0,
      wallMs: 0,
      unloadMs: 0,
      closeMs: 0,
      contexts: 0,
      pages: 0,
      unloadRequests: 0,
      closeRequests: 0,
    };
    summary.tests++;
    summary.totalMs += result.duration;
    for (const annotation of result.annotations) {
      if (annotation.type !== "responsive-cleanup") continue;
      const timing = asRecord(JSON.parse(annotation.description ?? "null"));
      for (const key of Object.keys(summary) as (keyof typeof summary)[]) {
        if (key === "tests" || key === "totalMs") continue;
        const value = timing?.[key];
        if (typeof value === "number") summary[key] += value;
      }
    }
    this.projects.set(name, summary);
  }

  onEnd(result: FullResult) {
    if (!this.projects.size) return;
    const seconds = (ms: number) => Math.round(ms / 100) / 10;
    console.log(
      "[responsive-timing] " +
        JSON.stringify({
          suite_wall_s: seconds(result.duration),
          // These durations are cumulative worker time, including hooks/cleanup.
          // They overlap across workers and cannot be summed into suite wall time.
          specifications: [...this.specifications]
            .sort((a, b) => b[1].totalMs - a[1].totalMs)
            .map(([file, s]) => ({
              file,
              tests: s.tests,
              worker_s: seconds(s.totalMs),
              browsers: Object.fromEntries(
                [...s.browsers].map(([name, b]) => [
                  name,
                  { tests: b.tests, worker_s: seconds(b.totalMs) },
                ]),
              ),
            })),
          slowest_tests: this.slowest.map(({ totalMs, ...test }) => ({
            ...test,
            worker_s: seconds(totalMs),
          })),
          browsers: Object.fromEntries(
            [...this.projects].map(([name, s]) => [
              name,
              {
                tests: s.tests,
                other_worker_s: seconds(s.totalMs - s.wallMs),
                cleanup_worker_s: seconds(s.wallMs),
                unload_context_s: seconds(s.unloadMs),
                close_context_s: seconds(s.closeMs),
                contexts: s.contexts,
                pages: s.pages,
                unload_requests: s.unloadRequests,
                close_requests: s.closeRequests,
              },
            ]),
          ),
        }),
    );
  }
}
