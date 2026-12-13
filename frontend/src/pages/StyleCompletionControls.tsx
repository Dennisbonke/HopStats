import { Link, useLocation } from "react-router-dom";
import type { CompletionStyle } from "../api/styleCompletion";
import { FormField } from "../components/ui";
import { detailLink } from "../utils/explorer";
import { MAX_BEER_STYLE_IDS } from "./explorerState";

export function Progress({
  label,
  completed,
  eligible,
}: {
  label: string;
  completed: number;
  eligible: number;
}) {
  return (
    <progress
      className="style-completion-progress"
      aria-label={label}
      aria-valuetext={`${completed} of ${eligible} styles completed`}
      value={completed}
      max={eligible}
    />
  );
}

export function CompletionStyleLink({ style }: { style: CompletionStyle }) {
  const location = useLocation();
  const ids = style.observed_style_ids;
  const useReferenceFilter =
    ids.length > MAX_BEER_STYLE_IDS ||
    ids.some((id) => !Number.isSafeInteger(id) || id <= 0);
  const beerFilters = new URLSearchParams(
    useReferenceFilter
      ? { reference_style: style.key }
      : ids.map((id) => ["style_id", String(id)]),
  );
  return ids.length === 1 && !useReferenceFilter ? (
    <Link
      className="content-link explorer-beer-link"
      {...detailLink("styles", ids[0], location)}
    >
      {style.name}
    </Link>
  ) : ids.length > 0 ? (
    <Link
      className="content-link explorer-beer-link"
      {...completionBeerListLink(beerFilters, location)}
    >
      {style.name}
    </Link>
  ) : (
    <strong>{style.name}</strong>
  );
}

export function completionBeerListLink(
  filters: URLSearchParams,
  location: { pathname: string; search: string },
) {
  const from = location.pathname + location.search;
  return { to: `/explore/beers?${filters}`, state: { completionReturn: from } };
}

export function FilterSelect({
  name,
  label,
  value,
  options,
  onChange,
  disabled,
}: {
  name: string;
  label: string;
  value: string;
  options: [string, string][];
  onChange: (value: string) => void;
  disabled?: boolean;
}) {
  return (
    <FormField id={`completion-${name}`} label={label}>
      <select
        disabled={disabled}
        value={value}
        onChange={(event) => onChange(event.target.value)}
      >
        {options.map(([key, text]) => (
          <option key={key} value={key}>
            {text}
          </option>
        ))}
      </select>
    </FormField>
  );
}
