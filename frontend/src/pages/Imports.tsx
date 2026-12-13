import "./Imports.css";
import { useEffect, useState } from "react";
import {
  fetchImportHistory,
  ImportApiError,
  ImportSummary,
  uploadImport,
} from "../api/imports";
import { Button, Card, FormField, StatusBadge } from "../components/ui";

type UploadState = {
  file: File | null;
  loading: boolean;
  result: ImportSummary | null;
  error: string | null;
};

const initialState: UploadState = {
  file: null,
  loading: false,
  result: null,
  error: null,
};

function formatDate(value: string): string {
  return new Date(value).toLocaleString();
}

function Summary({ result }: { result: ImportSummary }) {
  return (
    <div
      className={`import-result ${result.status}`}
      role={result.status === "completed" ? "status" : "alert"}
    >
      <strong>
        {result.status === "completed" ? "Import complete" : "Import rejected"}
      </strong>
      <span>
        Inserted {result.inserted_count} · Updated {result.updated_count} ·
        Unchanged {result.unchanged_count}
        {result.removed_count ? ` · Removed ${result.removed_count}` : ""}
        {result.rejected_count ? ` · Rejected ${result.rejected_count}` : ""}
      </span>
      {result.error_summary && <p>{result.error_summary}</p>}
      {result.errors.length > 0 && (
        <ul className="validation-errors">
          {result.errors.map((error, index) => (
            <li key={`${error.row_number}-${error.field}-${index}`}>
              Row {error.row_number}
              {error.field ? `, ${error.field}` : ""}: {error.reason}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

const historyStats = [
  ["Inserted", "inserted_count"],
  ["Updated", "updated_count"],
  ["Unchanged", "unchanged_count"],
  ["Removed", "removed_count"],
  ["Rejected", "rejected_count"],
] as const;

function HistoryStatus({ run }: { run: ImportSummary }) {
  return (
    <StatusBadge
      variant={
        run.status === "completed"
          ? "success"
          : run.status === "failed"
            ? "error"
            : "info"
      }
    >
      {run.status}
    </StatusBadge>
  );
}

function HistoryDate({ run }: { run: ImportSummary }) {
  const date = run.completed_at ?? run.started_at;
  return <time dateTime={date}>{formatDate(date)}</time>;
}

function historySource(run: ImportSummary) {
  return run.source_type === "inventory" ? "Stash" : "Check-ins";
}

function HistoryFile({ run }: { run: ImportSummary }) {
  return (
    <>
      <span>{run.filename}</span>
      {run.error_summary && (
        <p className="history-error">{run.error_summary}</p>
      )}
      {run.source_exported_at && (
        <p>
          Export generated{" "}
          <time dateTime={run.source_exported_at}>
            {formatDate(run.source_exported_at)}
          </time>
        </p>
      )}
    </>
  );
}

function ImportHistory({ runs }: { runs: ImportSummary[] }) {
  return (
    <>
      <table className="history-table" aria-label="Import history">
        <thead>
          <tr>
            {[
              "Date",
              "Source",
              "Filename",
              "Status",
              ...historyStats.map(([label]) => label),
            ].map((label) => (
              <th key={label} scope="col">
                {label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {runs.map((run) => (
            <tr key={run.id}>
              <td>
                <HistoryDate run={run} />
              </td>
              <td>{historySource(run)}</td>
              <td>
                <HistoryFile run={run} />
              </td>
              <td>
                <HistoryStatus run={run} />
              </td>
              {historyStats.map(([, key]) => (
                <td key={key}>{run[key]}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      <ul className="history-list" role="list" aria-label="Import history">
        {runs.map((run) => (
          <li key={run.id} className="history-entry">
            <div className="history-entry-heading">
              <HistoryDate run={run} />
              <HistoryStatus run={run} />
            </div>
            <dl className="history-entry-file">
              <div>
                <dt>Source</dt>
                <dd>{historySource(run)}</dd>
              </div>
              <div>
                <dt>Filename</dt>
                <dd>
                  <HistoryFile run={run} />
                </dd>
              </div>
            </dl>
            <dl className="history-entry-stats">
              {historyStats.map(([label, key]) => (
                <div key={key}>
                  <dt>{label}</dt>
                  <dd>{run[key]}</dd>
                </div>
              ))}
            </dl>
          </li>
        ))}
      </ul>
    </>
  );
}

const localTimezone = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";

function UploadSection({
  kind,
  title,
  description,
  state,
  setState,
  onImported,
  confirmReplacement = false,
  setConfirmReplacement,
  sourceExportedAt = "",
  setSourceExportedAt,
  riskAcknowledged = false,
  setRiskAcknowledged,
}: {
  kind: "checkins" | "inventory";
  title: string;
  description: string;
  state: UploadState;
  setState: (state: UploadState) => void;
  onImported: (result: ImportSummary) => void;
  confirmReplacement?: boolean;
  setConfirmReplacement?: (confirmed: boolean) => void;
  sourceExportedAt?: string;
  setSourceExportedAt?: (value: string) => void;
  riskAcknowledged?: boolean;
  setRiskAcknowledged?: (acknowledged: boolean) => void;
}) {
  const [exportTimezone, setExportTimezone] = useState(localTimezone);

  async function submit() {
    if (!state.file || (kind === "inventory" && !confirmReplacement)) return;
    setState({ ...state, loading: true, error: null });
    try {
      const result = await uploadImport(
        kind,
        state.file,
        confirmReplacement,
        sourceExportedAt,
        state.result?.error_code === "older_snapshot" && riskAcknowledged,
        state.result?.error_code === "undated_snapshot" && riskAcknowledged,
        exportTimezone,
      );
      setState({ ...state, loading: false, result, error: null });
      onImported(result);
    } catch (error) {
      const message =
        error instanceof ImportApiError
          ? error.summary
            ? null
            : error.message
          : "Network error while uploading the file";
      const result = error instanceof ImportApiError ? error.summary : null;
      setState({ ...state, loading: false, result, error: message });
    }
  }

  return (
    <Card
      as="section"
      className="import-card"
      aria-labelledby={`import-${kind}-title`}
    >
      <h3 id={`import-${kind}-title`}>{title}</h3>
      <p>{description}</p>
      <p className="format-note">
        Supported format: UTF-8 CSV with the native Untappd column headers.
      </p>
      <label className="file-picker">
        Choose CSV file
        <input
          type="file"
          accept=".csv,text/csv"
          aria-invalid={Boolean(state.error)}
          aria-describedby={
            state.error ? `import-${kind}-network-error` : undefined
          }
          onChange={(event) =>
            setState({
              ...state,
              file: event.target.files?.[0] ?? null,
              error: null,
              result: null,
            })
          }
        />
      </label>
      {state.file && (
        <span className="selected-file">Selected: {state.file.name}</span>
      )}
      {kind === "checkins" && setSourceExportedAt && (
        <div className="ui-form-stack">
          <FormField
            id="checkins-source-exported-at"
            label="Export generation date and time (optional)"
            hint="When Untappd generated the export. Leave blank if you do not know."
            className="date-input"
          >
            <input
              type="datetime-local"
              step={1}
              value={sourceExportedAt}
              onChange={(event) => setSourceExportedAt(event.target.value)}
            />
          </FormField>
          {localTimezone !== "UTC" ? (
            <FormField id="checkins-source-timezone" label="Export time zone">
              <select
                value={exportTimezone}
                onChange={(event) => setExportTimezone(event.target.value)}
              >
                <option value={localTimezone}>{localTimezone}</option>
                <option value="UTC">UTC</option>
              </select>
            </FormField>
          ) : (
            <p className="format-note">Export time zone · UTC</p>
          )}
        </div>
      )}
      {kind === "inventory" && setConfirmReplacement && (
        <>
          <label className="confirmation">
            <input
              type="checkbox"
              checked={confirmReplacement}
              onChange={(event) => setConfirmReplacement(event.target.checked)}
            />
            I understand this replaces the complete Untappd stash snapshot.
          </label>
          {setSourceExportedAt && (
            <FormField
              id="inventory-source-exported-at"
              label="Trusted export date (optional)"
              className="date-input"
            >
              <input
                type="datetime-local"
                value={sourceExportedAt}
                onChange={(event) => setSourceExportedAt(event.target.value)}
              />
            </FormField>
          )}
          {state.result?.error_code === "undated_snapshot" &&
            setRiskAcknowledged && (
              <label className="confirmation warning-confirmation">
                <input
                  type="checkbox"
                  checked={riskAcknowledged}
                  onChange={(event) =>
                    setRiskAcknowledged(event.target.checked)
                  }
                />
                This export has no trusted date. I understand it may replace the
                current snapshot.
              </label>
            )}
          {state.result?.error_code === "older_snapshot" &&
            setRiskAcknowledged && (
              <label className="confirmation warning-confirmation">
                <input
                  type="checkbox"
                  checked={riskAcknowledged}
                  onChange={(event) =>
                    setRiskAcknowledged(event.target.checked)
                  }
                />
                I understand this export is older and may replace newer
                inventory.
              </label>
            )}
        </>
      )}
      <Button
        type="button"
        onClick={submit}
        disabled={
          !state.file ||
          state.loading ||
          (kind === "inventory" &&
            (!confirmReplacement ||
              ((state.result?.error_code === "undated_snapshot" ||
                state.result?.error_code === "older_snapshot") &&
                !riskAcknowledged)))
        }
      >
        {state.loading ? "Uploading…" : "Upload CSV"}
      </Button>
      {state.error && (
        <p
          className="network-error"
          id={`import-${kind}-network-error`}
          role="alert"
        >
          {state.error}
        </p>
      )}
      {state.result && <Summary result={state.result} />}
    </Card>
  );
}

export default function Imports() {
  const [checkins, setCheckins] = useState<UploadState>(initialState);
  const [inventory, setInventory] = useState<UploadState>(initialState);
  const [confirmReplacement, setConfirmReplacement] = useState(false);
  const [sourceExportedAt, setSourceExportedAt] = useState("");
  const [checkinsExportedAt, setCheckinsExportedAt] = useState("");
  const [riskAcknowledged, setRiskAcknowledged] = useState(false);
  const [history, setHistory] = useState<ImportSummary[]>([]);
  const [historyError, setHistoryError] = useState<string | null>(null);

  async function refreshHistory() {
    try {
      setHistory(await fetchImportHistory());
      setHistoryError(null);
    } catch {
      setHistoryError("Import history is temporarily unavailable.");
    }
  }

  useEffect(() => {
    void refreshHistory();
  }, []);

  return (
    <div className="imports-page">
      <div className="page-heading">
        <h2>Imports</h2>
        <p>Load your Untappd exports without retaining the uploaded files.</p>
      </div>
      <div className="import-grid">
        <UploadSection
          kind="checkins"
          title="Untappd check-in CSV"
          description="Adds to your check-in history. Records missing from a later export are preserved."
          state={checkins}
          setState={setCheckins}
          sourceExportedAt={checkinsExportedAt}
          setSourceExportedAt={setCheckinsExportedAt}
          onImported={refreshHistory}
        />
        <UploadSection
          kind="inventory"
          title="Untappd stash CSV"
          description="A valid upload is an authoritative full snapshot and removes absent stash records."
          state={inventory}
          setState={setInventory}
          confirmReplacement={confirmReplacement}
          setConfirmReplacement={setConfirmReplacement}
          sourceExportedAt={sourceExportedAt}
          setSourceExportedAt={setSourceExportedAt}
          riskAcknowledged={riskAcknowledged}
          setRiskAcknowledged={setRiskAcknowledged}
          onImported={refreshHistory}
        />
      </div>
      <Card as="section" className="history-card">
        <div className="section-heading">
          <h3>Import history</h3>
          <Button
            type="button"
            variant="secondary"
            onClick={() => void refreshHistory()}
          >
            Refresh
          </Button>
        </div>
        {historyError && (
          <p className="network-error" role="alert">
            {historyError}
          </p>
        )}
        {!historyError && history.length === 0 ? (
          <p className="empty-state">
            No imports yet. Choose an export above to get started.
          </p>
        ) : (
          <ImportHistory runs={history} />
        )}
      </Card>
    </div>
  );
}
