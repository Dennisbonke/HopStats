from datetime import date, datetime
from typing import Annotated, Literal

from pydantic import BaseModel, Field

from .inventory import InventoryAllocationResponse

DiagnosticKind = Literal[
    "unmapped", "conflict", "excluded", "retired", "missing_metadata", "unclassified"
]

DiagnosticIdentity = Annotated[
    str,
    Field(
        max_length=36,
        pattern=r"^(unmapped|conflict|excluded|retired|missing_metadata|unclassified):(null|[1-9][0-9]{0,18})$",
    ),
]
ReferenceStyleKey = Annotated[str, Field(max_length=100, pattern=r"^[a-z0-9]+(-[a-z0-9]+)*$")]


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
    diagnostic_id: DiagnosticIdentity
    kind: DiagnosticKind
    observed_style_id: int | None
    observed_name: str | None
    reference_keys: list[str]


class StyleCompletionDiagnostics(CompletionAvailable):
    observations: list[StyleDiagnostic]


class InventoryCounts(BaseModel):
    unique_beer_count: int = 0
    unit_count: int = 0


class CompletionInventory(InventoryCounts):
    status: Literal["known", "no_authoritative_source"]
    source_id: int | None
    represented_styles: int
    styles: dict[str, InventoryCounts]


class DashboardStyleCompletion(CompletionCounts):
    percentage: float
    discovered_this_year: int
    inventory_missing_styles: int | None


class DetailPage(BaseModel):
    catalogue_checksum: str
    page: int
    page_size: int
    total: int


class CompletionBeer(BaseModel):
    id: int
    name: str
    brewery: str | None


class DiagnosticBeer(CompletionBeer):
    observed_name: str | None
    checkin_count: int
    first_checked_in_at: datetime
    last_checked_in_at: datetime


class DiagnosticBeerPage(DetailPage):
    observed_name: str | None
    checkin_count: int
    items: list[DiagnosticBeer]


class InventoryBeer(CompletionBeer):
    unit_count: int
    allocations: list[InventoryAllocationResponse]
    unallocated_units: int


class InventoryBeerPage(DetailPage):
    source_id: int
    unit_count: int
    items: list[InventoryBeer]


class StyleCompletionView(CompletionAvailable):
    summary: CompletionSummary
    styles: list[CompletedStyle]
    diagnostics: list[StyleDiagnostic]
    inventory: CompletionInventory
