import { useCallback, useEffect, useState } from "react";
import {
  type CheckinOption,
  type EntityDimension,
  type TextDimension,
  fetchCheckinOptions,
} from "../api/checkinExplorer";
import {
  type CheckinScope,
  scopeLabels,
  validCheckinEntityId,
} from "../utils/checkinDrilldown";

export type OptionDimension = EntityDimension | TextDimension;

function optionKey(dimension: OptionDimension, value: string) {
  return `${dimension}=${value}`;
}

function useSelectedName(
  dimension: EntityDimension,
  id: string | undefined,
  known: string | undefined,
  remember: (dimension: OptionDimension, option: CheckinOption) => void,
) {
  const [unavailable, setUnavailable] = useState<string>();
  useEffect(() => {
    if (!id || known || !validCheckinEntityId(id)) return;
    const controller = new AbortController();
    fetchCheckinOptions(
      dimension,
      new URLSearchParams({ selected_id: id }),
      controller.signal,
    ).then(
      ({ items }) => {
        if (controller.signal.aborted) return;
        const match = items.find((option) => option.value === id);
        if (match) remember(dimension, match);
        else setUnavailable(id);
      },
      () => {
        if (!controller.signal.aborted) setUnavailable(id);
      },
    );
    return () => controller.abort();
  }, [dimension, id, known, remember]);

  return id !== undefined && unavailable === id;
}

export function useCheckinEntityLabels(scope: CheckinScope) {
  const [names, setNames] = useState<Record<string, string>>({});
  const remember = useCallback(
    (dimension: OptionDimension, option: CheckinOption) => {
      const key = optionKey(dimension, option.value);
      setNames((entries) =>
        entries[key] === option.label
          ? entries
          : { ...entries, [key]: option.label },
      );
    },
    [],
  );

  const unavailable = {
    beer_id: useSelectedName(
      "beer_id",
      scope.beer_id,
      names[optionKey("beer_id", scope.beer_id ?? "")],
      remember,
    ),
    brewery_id: useSelectedName(
      "brewery_id",
      scope.brewery_id,
      names[optionKey("brewery_id", scope.brewery_id ?? "")],
      remember,
    ),
    style_id: useSelectedName(
      "style_id",
      scope.style_id,
      names[optionKey("style_id", scope.style_id ?? "")],
      remember,
    ),
  };
  function label(dimension: OptionDimension, value: string) {
    const name = names[optionKey(dimension, value)];
    if (name) return name;
    if (
      dimension === "beer_id" ||
      dimension === "brewery_id" ||
      dimension === "style_id"
    ) {
      const fallback = `${scopeLabels[dimension]} #${value}`;
      return unavailable[dimension] && scope[dimension] === value
        ? `${fallback} (name unavailable)`
        : fallback;
    }
    return value;
  }
  return { label, remember };
}
