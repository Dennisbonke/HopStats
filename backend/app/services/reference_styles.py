"""Resolve observed style evidence against one immutable catalogue revision."""

from dataclasses import dataclass
from typing import Literal

from sqlalchemy import select, union_all
from sqlalchemy.orm import Session, selectinload

from ..models import (
    ReferenceStyle,
    ReferenceStyleAlias,
    ReferenceStyleRevision,
    StyleCatalogueVersion,
)
from ..style_names import normalize_style_name


@dataclass(frozen=True)
class StyleResolution:
    method: Literal["external_id", "canonical_name", "alias", "unmapped", "conflict"]
    key: str | None = None
    conflicting_keys: tuple[str, ...] = ()


class ReferenceStyleResolver:
    def __init__(
        self, catalogue: StyleCatalogueVersion, definitions: dict[str, ReferenceStyleRevision]
    ):
        self.catalogue = catalogue
        self.definitions = definitions
        self._canonical = {row.normalized_name: key for key, row in definitions.items()}
        self._aliases = {
            alias.normalized_alias: key for key, row in definitions.items() for alias in row.aliases
        }
        self._external = {
            row.external_id: key for key, row in definitions.items() if row.external_id is not None
        }

    @classmethod
    def load_active(cls, session: Session) -> "ReferenceStyleResolver | None":
        catalogue = session.scalar(
            select(StyleCatalogueVersion).where(StyleCatalogueVersion.active.is_(True))
        )
        if catalogue is None:
            return None
        # The selected revision and its definitions are immutable even if activation changes.
        definitions = dict(
            (key, definition)
            for key, definition in session.execute(
                select(ReferenceStyle.key, ReferenceStyleRevision)
                .join(ReferenceStyleRevision, ReferenceStyleRevision.style_id == ReferenceStyle.id)
                .where(ReferenceStyleRevision.catalogue_id == catalogue.id)
                .options(selectinload(ReferenceStyleRevision.aliases))
            )
        )
        return cls(catalogue, definitions)

    def resolve(self, name: str | None, external_id: str | None = None) -> StyleResolution:
        normalized = normalize_style_name(name) if name else ""
        canonical = self._canonical.get(normalized)
        alias = self._aliases.get(normalized)
        named = canonical or alias
        identified = self._external.get(external_id) if external_id is not None else None
        if identified and named and identified != named:
            return StyleResolution("conflict", conflicting_keys=(identified, named))
        if identified:
            return StyleResolution("external_id", identified)
        if canonical:
            return StyleResolution("canonical_name", canonical)
        if alias:
            return StyleResolution("alias", alias)
        return StyleResolution("unmapped")


def eligible_reference_style_names(session: Session, key: str):
    """Match the same canonical name and aliases without enumerating observed IDs."""
    revision_id = session.scalar(
        select(ReferenceStyleRevision.id)
        .join(ReferenceStyle)
        .join(StyleCatalogueVersion)
        .where(
            StyleCatalogueVersion.active.is_(True),
            ReferenceStyle.key == key,
            ReferenceStyleRevision.eligible.is_(True),
        )
    )
    if revision_id is None:
        return None
    return union_all(
        select(ReferenceStyleRevision.normalized_name).where(
            ReferenceStyleRevision.id == revision_id
        ),
        select(ReferenceStyleAlias.normalized_alias).where(
            ReferenceStyleAlias.revision_id == revision_id
        ),
    )
