"""Validate and install bundled style references. No runtime network access."""

import argparse
import hashlib
import json
import logging
import re
from datetime import UTC, date, datetime
from pathlib import Path
from typing import Annotated, Literal
from unicodedata import normalize

from pydantic import BaseModel, ConfigDict, Field, HttpUrl, StringConstraints, model_validator
from sqlalchemy import select
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Session

from ..db import begin_sqlite_transaction
from ..models import (
    ReferenceStyle,
    ReferenceStyleAlias,
    ReferenceStyleRevision,
    StyleCatalogueVersion,
)

BUNDLED_CATALOGUE = Path(__file__).resolve().parents[1] / "data" / "style_catalogue.json"
logger = logging.getLogger(__name__)
Label = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=500)]
Key = Annotated[str, StringConstraints(pattern=r"^[a-z0-9]+(-[a-z0-9]+)*$", max_length=100)]


class CatalogueError(ValueError):
    pass


def normalize_style_name(name: str) -> str:
    return normalize("NFC", " ".join(normalize("NFC", name).split()).casefold())


def version_order(version: str) -> tuple[date, int]:
    match = re.fullmatch(r"([0-9]{4}-[0-9]{2}-[0-9]{2})\.([1-9][0-9]{0,8})", version)
    if not match:
        raise CatalogueError("Catalogue version must use YYYY-MM-DD.sequence")
    return date.fromisoformat(match[1]), int(match[2])


class CatalogueModel(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)


class CatalogueSource(CatalogueModel):
    name: Literal["Untappd"]
    url: HttpUrl | None = None
    provenance: Label | None = None
    verified_at: date

    @model_validator(mode="after")
    def check_verification(self):
        if not (self.url or self.provenance):
            raise CatalogueError("Catalogue needs a source URL or equivalent provenance")
        if self.url and (self.url.username is not None or self.url.password is not None):
            raise CatalogueError("Catalogue URL must not contain credentials")
        if self.verified_at > datetime.now(UTC).date():
            raise CatalogueError("Catalogue verification date cannot be in the future")
        return self


class StyleDefinition(CatalogueModel):
    key: Key
    external_id: Label | None = None
    name: Label
    family: Label | None
    category: Key
    classification: Literal["legacy", "non_legacy", "unknown"]
    eligible: bool
    status: Literal["active", "retired"]
    eligibility_evidence: Label | None = None
    aliases: list[Label]

    @model_validator(mode="after")
    def check_eligibility(self):
        if self.family is not None and not normalize_style_name(self.family):
            raise CatalogueError("Style family must contain a label")
        if self.eligible and (self.classification != "legacy" or not self.family):
            raise CatalogueError(
                "Eligible styles require verified legacy classification and a family"
            )
        if self.status == "active" and self.classification == "legacy" and not self.eligible:
            raise CatalogueError("Active legacy styles must be eligible")
        if self.status == "retired" and self.eligible and not self.eligibility_evidence:
            raise CatalogueError("Eligible retired styles require explicit supporting evidence")
        return self


class BundledCatalogue(CatalogueModel):
    schema_version: Annotated[int, Field(ge=1)]
    catalogue_version: str
    source: CatalogueSource
    styles: Annotated[list[StyleDefinition], Field(min_length=1)]

    @model_validator(mode="after")
    def check_definitions(self):
        version_order(self.catalogue_version)
        keys: set[str] = set()
        ids: set[str] = set()
        names: dict[str, str] = {}
        families: dict[str, str] = {}
        for style in self.styles:
            if style.key in keys:
                raise CatalogueError(f"Duplicate canonical key {style.key!r}")
            keys.add(style.key)
            if style.external_id is not None:
                if style.external_id in ids:
                    raise CatalogueError(f"Duplicate external ID {style.external_id!r}")
                ids.add(style.external_id)
            if style.family:
                family = families.setdefault(normalize_style_name(style.family), style.family)
                if family != style.family:
                    raise CatalogueError(f"Inconsistent family label {style.family!r}")
            for name in [style.name, *style.aliases]:
                normalized = normalize_style_name(name)
                if not normalized:
                    raise CatalogueError("Canonical names and aliases must contain a name")
                if names.setdefault(normalized, style.key) != style.key:
                    raise CatalogueError(f"Ambiguous canonical name or alias {name!r}")
        if not any(style.eligible for style in self.styles):
            raise CatalogueError("Catalogue must define at least one eligible style")
        return self


def _unique_object(pairs):
    result = {}
    for key, value in pairs:
        if key in result:
            raise CatalogueError(f"Duplicate JSON field {key!r}")
        result[key] = value
    return result


def read_catalogue(path: Path) -> tuple[BundledCatalogue, str]:
    data = json.loads(path.read_text(encoding="utf-8"), object_pairs_hook=_unique_object)
    version = data.get("schema_version") if isinstance(data, dict) else None
    if type(version) is not int or version != 1:
        raise CatalogueError(f"Unsupported catalogue schema version: {version!r}")
    canonical = json.dumps(
        data, sort_keys=True, ensure_ascii=False, separators=(",", ":"), allow_nan=False
    )
    catalogue = BundledCatalogue.model_validate_json(canonical)
    return catalogue, hashlib.sha256(canonical.encode("utf-8")).hexdigest()


def install_catalogue(session: Session, path: Path) -> Literal["installed", "unchanged", "older"]:
    catalogue, checksum = read_catalogue(path)
    with session.begin():
        begin_sqlite_transaction(session, write=True)
        version = session.scalar(
            select(StyleCatalogueVersion).where(
                StyleCatalogueVersion.version == catalogue.catalogue_version
            )
        )
        if version:
            if version.checksum != checksum:
                raise CatalogueError(f"Conflicting content for catalogue {version.version}")
            return "unchanged"
        active = session.scalar(
            select(StyleCatalogueVersion).where(StyleCatalogueVersion.active.is_(True))
        )
        if active and version_order(catalogue.catalogue_version) < version_order(active.version):
            return "older"

        identities = {style.key: style for style in session.scalars(select(ReferenceStyle))}
        external_ids = {
            style.external_id: style.key for style in identities.values() if style.external_id
        }
        for style in catalogue.styles:
            existing = identities.get(style.key)
            if style.external_id is not None and (
                (existing and existing.external_id not in {None, style.external_id})
                or external_ids.get(style.external_id, style.key) != style.key
            ):
                raise CatalogueError(f"External ID conflicts with installed identity {style.key!r}")

        source = catalogue.source
        version = StyleCatalogueVersion(
            version=catalogue.catalogue_version,
            schema_version=catalogue.schema_version,
            source_name=source.name,
            source_url=str(source.url) if source.url else None,
            source_provenance=source.provenance,
            verified_at=source.verified_at,
            checksum=checksum,
        )
        session.add(version)
        session.flush()
        for style in catalogue.styles:
            identity = identities.get(style.key)
            if identity is None:
                identity = ReferenceStyle(key=style.key)
                session.add(identity)
            if style.external_id is not None:
                identity.external_id = style.external_id
            identities[style.key] = identity
        session.flush()

        for style in catalogue.styles:
            definition = style.model_dump(exclude={"key", "aliases"})
            normalized = normalize_style_name(style.name)
            aliases = {}
            for alias in style.aliases:
                alias_key = normalize_style_name(alias)
                if alias_key != normalized:
                    aliases.setdefault(alias_key, alias)
            session.add(
                ReferenceStyleRevision(
                    catalogue_id=version.id,
                    style_id=identities[style.key].id,
                    normalized_name=normalized,
                    aliases=[
                        ReferenceStyleAlias(alias=alias, normalized_alias=key)
                        for key, alias in aliases.items()
                    ],
                    **definition,
                )
            )
        session.flush()
        if active:
            active.active = False
            session.flush()
        version.active = True
    return "installed"


def install_bundled_catalogue(session: Session) -> None:
    try:
        # Only the bundled release path is used by application startup.
        result = install_catalogue(session, BUNDLED_CATALOGUE)
    except FileNotFoundError:
        return
    except (ValueError, OSError, SQLAlchemyError) as exc:
        logger.error("Bundled style catalogue rejected: %s", exc)
        return
    if result == "older":
        logger.warning("Ignoring bundled style catalogue older than the active revision")
    elif result == "installed":
        logger.info("Installed bundled style catalogue")


def main():
    parser = argparse.ArgumentParser(
        description="Validate a bundled style catalogue without a database."
    )
    parser.add_argument("path", nargs="?", type=Path, default=BUNDLED_CATALOGUE)
    args = parser.parse_args()
    try:
        catalogue, checksum = read_catalogue(args.path)
    except (OSError, ValueError) as exc:
        parser.exit(1, f"Catalogue validation failed: {exc}\n")
    print(f"{catalogue.catalogue_version}: {len(catalogue.styles)} styles, SHA-256 {checksum}")


if __name__ == "__main__":
    main()
