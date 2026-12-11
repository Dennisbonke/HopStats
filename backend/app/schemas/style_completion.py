from datetime import date, datetime
from typing import Literal

from pydantic import BaseModel

DiagnosticKind = Literal[
    "unmapped", "conflict", "excluded", "retired", "missing_metadata", "unclassified"
]


class CatalogueInfo(BaseModel):
    version: str
    checksum: str
    source_name: str
    source_url: str | None
    source_provenance: str | None
    verified_at: date


class CompletionUnavailable(BaseModel):
    available: Literal[False] = False
    reason: Literal["catalogue_unavailable"] = "catalogue_unavailable"


class CompletionAvailable(BaseModel):
    available: Literal[True] = True
    catalogue: CatalogueInfo


class CompletionCounts(BaseModel):
    eligible: int
    completed: int
    missing: int


class FamilyCompletion(CompletionCounts):
    family: str


class ObservationCounts(BaseModel):
    unique_beer_count: int = 0
    checkin_count: int = 0


class CompletionSummary(CompletionCounts):
    percentage: float
    families: list[FamilyCompletion]
    diagnostics: dict[DiagnosticKind, ObservationCounts]


class StyleCompletionSummary(CompletionAvailable, CompletionSummary):
    pass


class CompletedStyle(ObservationCounts):
    key: str
    name: str
    family: str
    category: str
    aliases: list[str]
    completed: bool
    first_checked_in_at: datetime | None
    last_checked_in_at: datetime | None
    observed_style_ids: list[int]


class StyleCompletionListing(CompletionAvailable):
    styles: list[CompletedStyle]


class StyleDiagnostic(ObservationCounts):
    kind: DiagnosticKind
    observed_style_id: int | None
    observed_name: str | None
    reference_keys: list[str]


class StyleCompletionDiagnostics(CompletionAvailable):
    observations: list[StyleDiagnostic]


class StyleCompletionView(CompletionAvailable):
    summary: CompletionSummary
    styles: list[CompletedStyle]
    diagnostics: list[StyleDiagnostic]
