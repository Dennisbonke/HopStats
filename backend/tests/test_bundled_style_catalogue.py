import hashlib
import json
from pathlib import Path

import pytest
from sqlalchemy import func, select

from backend.app import db
from backend.app.models import ReferenceStyleRevision, StyleCatalogueVersion
from backend.app.services.style_catalogue import (
    BUNDLED_CATALOGUE,
    read_catalogue,
)
from backend.app.style_names import normalize_style_name
from backend.tests.test_explore_api import _beer, _checkin, _user_id
from backend.tests.test_style_completion import response


@pytest.fixture
def bundled_style_catalogue_path() -> Path:
    return BUNDLED_CATALOGUE


def _digest(rows) -> str:
    payload = json.dumps(rows, ensure_ascii=False, separators=(",", ":"))
    return hashlib.sha256(payload.encode("utf-8")).hexdigest()


def test_bundled_catalogue_preserves_approved_identities_and_membership():
    catalogue, _ = read_catalogue(BUNDLED_CATALOGUE)
    styles = catalogue.styles
    eligible = [style for style in styles if style.eligible]
    assert len(styles) == 1450
    assert len(eligible) == 282
    assert sum(not style.eligible for style in styles) == 1168
    assert len({style.key for style in styles}) == 1450
    assert len({style.external_id for style in styles}) == 1450
    assert len({normalize_style_name(style.name) for style in styles}) == 1450
    assert all(
        style.external_id
        and style.external_id.isdecimal()
        and style.key == f"untappd-{style.external_id}"
        and style.status == "active"
        and not style.aliases
        for style in styles
    )
    # Fingerprints calculated from the approved source pairs and approved ID roster.
    assert _digest(sorted((int(style.external_id), style.name) for style in styles)) == (
        "80519df17896db46e7915d4a26b2b60d170155803bf0cc08e5c92a03716ece4b"
    )
    assert _digest(sorted(int(style.external_id) for style in eligible)) == (
        "1942f56fdd06f8d3df619e9dc95b064981be8542e4e750d85bae3ef8f67249d1"
    )
    assert str(catalogue.source.url) == "https://untappd.com/beer/top_rated"
    assert "70a7e413ba573854f9e548649c367408096a2fba31181223f2a9469e8b4e3f8f" in (
        catalogue.source.provenance
    )

    fassbrause = next(style for style in eligible if style.external_id == "1007")
    assert fassbrause.name == "Non-Alcoholic - Malt Soda / Fassbrause"
    assert fassbrause.eligibility_evidence
    assert sum(style.category == "cider" for style in eligible) == 14
    assert sum(style.category == "mead" for style in eligible) == 10
    assert len({style.family for style in eligible}) == 67
    assert {
        style.family for style in eligible if style.name in {"Belgian Dubbel", "Belgian Tripel"}
    } == {"Belgian Ale"}


def test_startup_bundle_sets_denominator_and_excluded_style_diagnostic(client):
    summary = response(client, "summary")
    assert (summary["eligible"], summary["completed"], summary["missing"]) == (282, 0, 282)
    assert sum(family["eligible"] for family in summary["families"]) == 282
    with db.SessionLocal() as session:
        assert session.scalar(select(func.count()).select_from(StyleCatalogueVersion)) == 1
        assert session.scalar(select(func.count()).select_from(ReferenceStyleRevision)) == 1450

    user_id = _user_id()
    malt = _beer("Fixture malt soda", style="Non-Alcoholic - Malt Soda / Fassbrause")
    excluded = _beer("Fixture mixed drink", style="RTD - Gin & Tonic")
    _checkin(user_id, malt, "approved-style", 0)
    _checkin(user_id, excluded, "excluded-style", 1)

    summary = response(client, "summary")
    assert (summary["eligible"], summary["completed"], summary["missing"]) == (282, 1, 281)
    listing = response(client, "styles")
    assert len(listing["styles"]) == 282
    assert [row["key"] for row in listing["styles"] if row["completed"]] == ["untappd-1007"]
    assert summary["catalogue"] == listing["catalogue"]
    diagnostics = response(client, "diagnostics")["observations"]
    assert [(item["kind"], item["reference_keys"]) for item in diagnostics] == [
        ("excluded", ["untappd-1017"])
    ]
