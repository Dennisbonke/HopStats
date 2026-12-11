"""Derive style completion from the account's authoritative check-in rows."""

from collections import defaultdict
from dataclasses import dataclass, field
from datetime import UTC, datetime

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from ..db import begin_sqlite_transaction
from ..models import Beer, BeerStyle, Checkin
from ..schemas.style_completion import (
    CatalogueInfo,
    CompletedStyle,
    CompletionSummary,
    DiagnosticKind,
    FamilyCompletion,
    ObservationCounts,
    StyleCompletionDiagnostics,
    StyleCompletionListing,
    StyleCompletionSummary,
    StyleCompletionView,
    StyleDiagnostic,
)
from ..style_names import normalize_style_name
from .reference_styles import ReferenceStyleResolver


@dataclass
class StyleHistory:
    unique_beer_count: int = 0
    checkin_count: int = 0
    first_checked_in_at: datetime | None = None
    last_checked_in_at: datetime | None = None
    observed_style_ids: list[int] = field(default_factory=list)

    def add(self, style_id: int, beers: int, count: int, first: datetime, last: datetime):
        # A beer belongs to exactly one observed style. These beer sets are disjoint.
        self.unique_beer_count += beers
        self.checkin_count += count
        self.observed_style_ids.append(style_id)
        self.first_checked_in_at = min(self.first_checked_in_at or first, first)
        self.last_checked_in_at = max(self.last_checked_in_at or last, last)


@dataclass
class CompletionSnapshot:
    catalogue: CatalogueInfo
    styles: list[CompletedStyle]
    diagnostics: list[StyleDiagnostic]

    def totals(self) -> CompletionSummary:
        families: dict[str, FamilyCompletion] = {}
        for style in self.styles:
            if style.family not in families:
                families[style.family] = FamilyCompletion(
                    family=style.family, eligible=0, completed=0, missing=0
                )
            counts = families[style.family]
            counts.eligible += 1
            counts.completed += int(style.completed)
            counts.missing += int(not style.completed)
        completed = sum(family.completed for family in families.values())
        diagnostics: dict[DiagnosticKind, ObservationCounts] = {}
        for item in self.diagnostics:
            counts = diagnostics.setdefault(item.kind, ObservationCounts())
            counts.unique_beer_count += item.unique_beer_count
            counts.checkin_count += item.checkin_count
        eligible = len(self.styles)
        return CompletionSummary(
            eligible=eligible,
            completed=completed,
            missing=eligible - completed,
            percentage=round(100 * completed / eligible, 2),
            families=list(families.values()),
            diagnostics=diagnostics,
        )

    def summary(self) -> StyleCompletionSummary:
        return StyleCompletionSummary(catalogue=self.catalogue, **self.totals().model_dump())

    def view(self) -> StyleCompletionView:
        return StyleCompletionView(
            catalogue=self.catalogue,
            summary=self.totals(),
            styles=self.styles,
            diagnostics=self.diagnostics,
        )

    def listing(self) -> StyleCompletionListing:
        return StyleCompletionListing(catalogue=self.catalogue, styles=self.styles)

    def diagnostic_listing(self) -> StyleCompletionDiagnostics:
        return StyleCompletionDiagnostics(catalogue=self.catalogue, observations=self.diagnostics)


def completion_snapshot(session: Session, user_id: int) -> CompletionSnapshot | None:
    begin_sqlite_transaction(session)
    resolver = ReferenceStyleResolver.load_active(session)
    if not resolver or not any(row.eligible for row in resolver.definitions.values()):
        return None

    history: dict[str, StyleHistory] = defaultdict(StyleHistory)
    diagnostics = []
    observed = session.execute(
        select(
            BeerStyle.id,
            BeerStyle.name,
            func.count(func.distinct(Beer.id)),
            func.count(Checkin.id),
            func.min(Checkin.occurred_at_utc),
            func.max(Checkin.occurred_at_utc),
        )
        .select_from(Checkin)
        .join(Beer, Beer.id == Checkin.beer_id)
        .outerjoin(BeerStyle, BeerStyle.id == Beer.style_id)
        .where(Checkin.user_id == user_id)
        .group_by(BeerStyle.id, BeerStyle.name)
        .order_by(BeerStyle.id)
    )
    for style_id, name, beers, count, first, last in observed:
        # Observed BeerStyle has no verified external style identifier.
        match = resolver.resolve(name)
        definition = resolver.definitions.get(match.key) if match.key else None
        if definition and definition.eligible:
            history[match.key].add(
                style_id,
                beers,
                count,
                first.replace(tzinfo=UTC),
                last.replace(tzinfo=UTC),
            )
            continue
        kind: DiagnosticKind
        if not (name and normalize_style_name(name)):
            kind = "missing_metadata"
        elif match.method == "conflict":
            kind = "conflict"
        elif definition is None:
            kind = "unmapped"
        elif definition.status == "retired":
            kind = "retired"
        elif definition.classification == "unknown":
            kind = "unclassified"
        else:
            kind = "excluded"
        diagnostics.append(
            StyleDiagnostic(
                kind=kind,
                observed_style_id=style_id,
                observed_name=name,
                reference_keys=[match.key] if match.key else list(match.conflicting_keys),
                unique_beer_count=beers,
                checkin_count=count,
            )
        )
    diagnostics.sort(
        key=lambda row: (
            row.kind,
            normalize_style_name(row.observed_name or ""),
            row.observed_style_id or 0,
        )
    )

    styles = []
    for key, row in resolver.definitions.items():
        if row.eligible and row.family is not None:
            stats = history[key]
            styles.append(
                CompletedStyle(
                    key=key,
                    name=row.name,
                    family=row.family,
                    category=row.category,
                    aliases=[alias.alias for alias in row.aliases],
                    completed=bool(stats.checkin_count),
                    unique_beer_count=stats.unique_beer_count,
                    checkin_count=stats.checkin_count,
                    first_checked_in_at=stats.first_checked_in_at,
                    last_checked_in_at=stats.last_checked_in_at,
                    observed_style_ids=stats.observed_style_ids,
                )
            )
    styles.sort(
        key=lambda row: (normalize_style_name(row.family), normalize_style_name(row.name), row.key)
    )
    return CompletionSnapshot(
        CatalogueInfo.model_validate(resolver.catalogue, from_attributes=True), styles, diagnostics
    )
