import { useMemo } from "react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import type { AvailableCompletion } from "../api/styleCompletion";
import { FormField } from "../components/ui";
import { checkinDate } from "../utils/explorer";
import { amsterdamDay } from "./explorerState";
import { CompletionStyleLink, FilterSelect } from "./StyleCompletionControls";
import { completionHistory } from "./styleCompletionHistory";

const metrics = {
  cumulative: "Cumulative completed styles",
  percentage: "Completion percentage",
  newStyles: "New style discoveries",
} as const;

export default function StyleCompletionHistory({
  data,
  params,
  update,
}: {
  data: AvailableCompletion;
  params: URLSearchParams;
  update: (key: string, value: string) => void;
}) {
  const today = amsterdamDay();
  const timeline = useMemo(
    () => completionHistory(data.styles, params, today),
    [data.styles, params, today],
  );
  const range = params.get("history_range") ?? "";
  const rawMetric = params.get("history_metric") ?? "";
  const metric = Object.hasOwn(metrics, rawMetric)
    ? (rawMetric as keyof typeof metrics)
    : "cumulative";
  const selected = timeline.buckets?.find(
    (bucket) => bucket.key === params.get("history_period"),
  );
  const valueLabel = (value: number) =>
    value.toLocaleString() + (metric === "percentage" ? "%" : "");
  return (
    <section
      className="ui-card ui-card--standard style-completion-overview"
      aria-label="Completion history"
    >
      <h4>Completion history</h4>
      <p>
        Discoveries are recalculated against catalogue {data.catalogue.version}{" "}
        using each style’s first check-in. Calendar periods follow
        Europe/Amsterdam.
      </p>
      <div className="style-completion-filters">
        <FilterSelect
          name="history-range"
          label="Date range"
          value={range}
          options={[
            ["", "All time"],
            ["year", "This year"],
            ["rolling", "Last 12 months"],
            ["custom", "Custom date range"],
          ]}
          onChange={(value) => update("history_range", value)}
        />
        {range === "custom" && (
          <>
            <FormField id="completion-history-start" label="Start date">
              <input
                type="date"
                min="1900-01-01"
                max={today}
                value={params.get("history_start") ?? ""}
                onChange={(event) =>
                  update("history_start", event.target.value)
                }
              />
            </FormField>
            <FormField id="completion-history-end" label="End date">
              <input
                type="date"
                min="1900-01-01"
                max={today}
                value={params.get("history_end") ?? ""}
                onChange={(event) => update("history_end", event.target.value)}
              />
            </FormField>
          </>
        )}
        <FilterSelect
          name="history-granularity"
          label="Granularity"
          value={params.get("history_granularity") ?? ""}
          options={[
            ["", "Automatic"],
            ["month", "Monthly"],
            ["quarter", "Quarterly"],
            ["year", "Yearly"],
          ]}
          onChange={(value) => update("history_granularity", value)}
        />
        <FilterSelect
          name="history-family"
          label="History family"
          value={params.get("history_family") ?? ""}
          options={[
            ["", "All families"],
            ...data.summary.families.map(({ family }): [string, string] => [
              family,
              family,
            ]),
          ]}
          onChange={(value) => update("history_family", value)}
        />
        <FilterSelect
          name="history-metric"
          label="Metric"
          value={metric}
          options={Object.entries(metrics)}
          onChange={(value) =>
            update("history_metric", value === "cumulative" ? "" : value)
          }
        />
      </div>
      {timeline.error ? (
        <p role="status">{timeline.error}</p>
      ) : timeline.buckets?.length ? (
        <>
          <p>
            At the start of this range, {timeline.baseline} of{" "}
            {timeline.eligible} eligible styles had already been discovered.
          </p>
          {timeline.buckets.every((bucket) => bucket.newStyles === 0) && (
            <p>No styles were first discovered in this date range.</p>
          )}
          {timeline.buckets.some((bucket) => bucket.partial) && (
            <p>
              Partial periods include only dates within the selected range
              through today.
            </p>
          )}
          <div className="style-completion-chart" aria-hidden="true">
            <ResponsiveContainer width="100%" height={240}>
              <BarChart
                data={timeline.buckets}
                onClick={(state) => {
                  const bucket = timeline.buckets.find(
                    (item) => item.label === state.activeLabel,
                  );
                  if (bucket) update("history_period", bucket.key);
                }}
                accessibilityLayer={false}
              >
                <CartesianGrid vertical={false} stroke="var(--color-border)" />
                <XAxis
                  dataKey="label"
                  tick={{ fill: "var(--color-text-secondary)" }}
                  minTickGap={20}
                />
                <YAxis
                  allowDecimals={false}
                  domain={metric === "percentage" ? [0, 100] : undefined}
                  tick={{ fill: "var(--color-text-secondary)" }}
                  tickFormatter={valueLabel}
                />
                <Tooltip
                  formatter={(value) => [
                    valueLabel(Number(value)),
                    metrics[metric],
                  ]}
                  contentStyle={{
                    backgroundColor: "var(--color-surface)",
                    color: "var(--color-text)",
                  }}
                />
                <Bar
                  dataKey={metric}
                  fill="var(--color-chart-primary)"
                  isAnimationActive={false}
                />
              </BarChart>
            </ResponsiveContainer>
          </div>
          <div className="style-completion-period">
            <FilterSelect
              name="history-period"
              label="Discoveries by period"
              value={selected?.key ?? ""}
              options={[
                ["", "Select a period"],
                ...timeline.buckets.map((bucket): [string, string] => [
                  bucket.key,
                  `${bucket.label}${bucket.partial ? " (partial)" : ""} · ${valueLabel(bucket[metric])}`,
                ]),
              ]}
              onChange={(value) => update("history_period", value)}
            />
          </div>
          {selected && (
            <section aria-label={`Styles discovered in ${selected.label}`}>
              <h4>
                {selected.label}
                {selected.partial && " (partial)"}
              </h4>
              {selected.discoveries.length ? (
                <ul className="style-completion-detail-list">
                  {selected.discoveries.map(({ style }) => (
                    <li className="style-completion-row" key={style.key}>
                      <CompletionStyleLink style={style} />
                      <span>
                        {style.family} ·{" "}
                        {checkinDate(style.first_checked_in_at!)}
                      </span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p>No styles were discovered in this period.</p>
              )}
            </section>
          )}
        </>
      ) : (
        <p role="status">No style discoveries to chart.</p>
      )}
    </section>
  );
}
