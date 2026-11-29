import type {
  FullResult,
  Reporter,
  TestCase,
  TestResult,
} from "@playwright/test/reporter";
import type { CleanupTiming } from "./api-fixtures";

// Cumulative worker time is not suite wall time: projects/tests run concurrently.
// "Other" includes test bodies, fixture setup, screenshots and other hooks.
export default class CleanupReporter implements Reporter {
  private projects = new Map<
    string,
    CleanupTiming & { tests: number; totalMs: number }
  >();

  onTestEnd(test: TestCase, result: TestResult) {
    const name = test.parent.project()!.name;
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
      const timing: CleanupTiming = JSON.parse(annotation.description!);
      for (const key of Object.keys(timing) as (keyof CleanupTiming)[])
        summary[key] += timing[key];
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
