import { discoveryLabels, emptyEntityFilters } from "../utils/entityPopulation";
import { FilterSection } from "./ExplorerFilters";

type PopulationFilters = ReturnType<typeof emptyEntityFilters>;

export function EntityPopulationFilters({
  value,
  change,
}: {
  value: PopulationFilters;
  change: (patch: Partial<PopulationFilters>) => void;
}) {
  return (
    <FilterSection
      title="Reporting period activity"
      initialOpen={Boolean(value.start || value.end || value.discovery)}
    >
      {() => (
        <>
          <div className="explorer-date-inputs">
            <label>
              Period start
              <input
                type="date"
                min="0002-01-01"
                max={value.end || "9998-12-31"}
                value={value.start}
                onChange={(event) => {
                  if (event.target.validity.valid)
                    change({ start: event.target.value });
                }}
              />
            </label>
            <label>
              Period end
              <input
                type="date"
                min={value.start || "0002-01-01"}
                max="9998-12-31"
                value={value.end}
                onChange={(event) => {
                  if (event.target.validity.valid)
                    change({ end: event.target.value });
                }}
              />
            </label>
            <label>
              Discovery
              <select
                value={value.discovery || "all"}
                onChange={(event) =>
                  change({
                    discovery:
                      event.target.value === "all" ? "" : event.target.value,
                  })
                }
              >
                {Object.entries(discoveryLabels).map(([key, label]) => (
                  <option key={key} value={key}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <p className="explorer-filter-help">
            Calendar dates use {value.timezone || "Europe/Amsterdam"}. Discovery
            uses your full imported history.
          </p>
        </>
      )}
    </FilterSection>
  );
}
