import csv
from io import BytesIO, StringIO

import pytest

from backend.app.config import get_settings
from backend.app.importers.base import ImportValidationError, UnsupportedSchemaError
from backend.app.importers.registry import select_importer
from backend.app.importers.untappd_checkins_csv import UntappdCheckinsCsvImporter
from backend.app.importers.untappd_stash_csv import UntappdStashCsvImporter

CHECKIN_HEADER = (
    "beer_name,brewery_name,beer_type,beer_abv,beer_ibu,comment,venue_name,venue_city,venue_state,"
    "venue_country,venue_lat,venue_lng,venue_id,rating_score,created_at,timezone_offset,checkin_url,"
    "beer_url,brewery_url,brewery_country,brewery_city,brewery_state,flavor_profiles,purchase_venue,"
    "serving_type,checkin_id,bid,brewery_id,photo_url,global_rating_score,global_weighted_rating_score,"
    "tagged_friends,total_toasts,total_comments"
)


def test_checkin_parser_normalizes_timestamp_and_preserves_metadata():
    output = StringIO()
    writer = csv.DictWriter(output, fieldnames=CHECKIN_HEADER.split(","))
    writer.writeheader()
    writer.writerow(
        {
            "beer_name": "Ål Saison",
            "brewery_name": "Brew Co",
            "beer_type": "Farmhouse Ale",
            "beer_abv": "6.5",
            "beer_ibu": "22",
            "comment": "line one\nline two",
            "rating_score": "4.25",
            "created_at": "2026-09-29T20:00:00-07:00",
            "timezone_offset": "-420",
            "serving_type": "Bottle",
            "checkin_id": "check-1",
            "bid": "beer-1",
            "brewery_id": "brew-1",
            "tagged_friends": "friends",
            "total_toasts": "2",
            "total_comments": "3",
        }
    )
    parsed = UntappdCheckinsCsvImporter().parse(BytesIO(output.getvalue().encode()))
    record = parsed.records[0]
    assert record.occurred_at_utc.isoformat() == "2026-09-30T03:00:00"
    assert record.original_offset_minutes == -420
    assert record.rating == 4.25
    assert record.comment == "line one\nline two"
    assert record.source_metadata["tagged_friends"] == "friends"


def test_checkin_parser_accepts_native_naive_untappd_timestamp_as_utc():
    output = StringIO()
    writer = csv.DictWriter(output, fieldnames=CHECKIN_HEADER.split(","))
    writer.writeheader()
    writer.writerow(
        {
            "beer_name": "Native Export Beer",
            "brewery_name": "Brew Co",
            "created_at": "2018-06-23 22:39:46",
            "checkin_id": "check-native",
            "bid": "beer-native",
            "brewery_id": "brew-native",
        }
    )
    record = UntappdCheckinsCsvImporter().parse(BytesIO(output.getvalue().encode())).records[0]
    assert record.occurred_at_utc.isoformat() == "2018-06-23T22:39:46"
    assert record.original_offset_minutes == 0


def timestamp_csv(created_at, timezone_offset="", created_at_iso=""):
    return BytesIO(
        (
            "checkin_id,bid,brewery_id,beer_name,brewery_name,created_at,timezone_offset,"
            "created_at_iso\n"
            f"check-1,beer-1,brew-1,Beer,Brewery,{created_at},{timezone_offset},{created_at_iso}\n"
        ).encode()
    )


@pytest.mark.parametrize(
    "offset",
    ["+01:60", "-00:60", "+24:00", "-24:00", "1440", "-1440", "+1:00", "UTC"],
)
def test_invalid_offset_is_a_field_error_even_with_an_aware_timestamp(offset):
    with pytest.raises(ImportValidationError) as error:
        UntappdCheckinsCsvImporter().parse(timestamp_csv("2026-07-12T12:00:00+02:00", offset))
    (issue,) = error.value.issues
    assert (issue.row_number, issue.field, issue.reason) == (
        2,
        "timezone_offset",
        "invalid timezone offset",
    )


@pytest.mark.parametrize(
    "created_at, offset, utc, minutes",
    [
        ("2026-07-12T00:15:00+02:00", "2", "2026-07-11T22:15:00", 120),
        ("2026-01-12T00:15:00+01:00", "1", "2026-01-11T23:15:00", 60),
        ("2026-07-12T00:15:00", "+05:45", "2026-07-11T18:30:00", 345),
        ("2026-07-12T00:15:00", "-420", "2026-07-12T07:15:00", -420),
        ("2026-07-12T00:15:00", "+1439", "2026-07-11T00:16:00", 1439),
        ("2026-07-12T00:15:00", "-23:59", "2026-07-13T00:14:00", -1439),
        ("2026-07-12T00:15:00", "", "2026-07-11T22:15:00", 120),
        ("2026-01-12T00:15:00", "", "2026-01-11T23:15:00", 60),
        ("2026-10-25T02:30:00+02:00", "", "2026-10-25T00:30:00", 120),
        ("2026-10-25T02:30:00", "60", "2026-10-25T01:30:00", 60),
        ("2026-03-29T02:30:00+01:00", "", "2026-03-29T01:30:00", 60),
    ],
)
def test_checkin_offset_precedence_and_utc_normalization(
    monkeypatch, created_at, offset, utc, minutes
):
    monkeypatch.setattr(get_settings(), "import_default_timezone", "Europe/Amsterdam")
    parsed = UntappdCheckinsCsvImporter().parse(timestamp_csv(created_at, offset))
    record = parsed.records[0]
    assert record.occurred_at_utc.isoformat() == utc
    assert record.original_offset_minutes == minutes


@pytest.mark.parametrize(
    "created_at, created_at_iso, raw_offset, utc, minutes",
    [
        ("2026-07-12 00:15:00", "2026-07-12T00:15:00+02:00", "2", "2026-07-11T22:15:00", 120),
        ("2026-01-12 00:15:00", "2026-01-12T00:15:00+01:00", "1", "2026-01-11T23:15:00", 60),
        ("2026-07-12T00:15:00Z", "2026-07-12T00:15:00+02:00", "2", "2026-07-12T00:15:00", 0),
    ],
)
def test_checkin_import_prefers_an_explicit_timestamp_offset(
    created_at, created_at_iso, raw_offset, utc, minutes
):
    parsed = UntappdCheckinsCsvImporter().parse(
        timestamp_csv(created_at, raw_offset, created_at_iso)
    )
    record = parsed.records[0]
    assert record.occurred_at_utc.isoformat() == utc
    assert record.original_offset_minutes == minutes


@pytest.mark.parametrize("created_at_iso", ["bad", "2026-07-12T00:15:00"])
def test_checkin_import_validates_the_supplemental_iso_timestamp(created_at_iso):
    with pytest.raises(ImportValidationError) as error:
        UntappdCheckinsCsvImporter().parse(
            timestamp_csv("2026-07-12 00:15:00", "2", created_at_iso)
        )
    (issue,) = error.value.issues
    assert (issue.row_number, issue.field) == (2, "created_at_iso")


@pytest.mark.parametrize(
    "created_at, message",
    [
        ("2026-03-29T02:30:00", "nonexistent local time"),
        ("2026-10-25T02:30:00", "ambiguous local time"),
    ],
)
def test_iana_fallback_requires_an_offset_at_dst_transitions(monkeypatch, created_at, message):
    monkeypatch.setattr(get_settings(), "import_default_timezone", "Europe/Amsterdam")
    with pytest.raises(ImportValidationError) as error:
        UntappdCheckinsCsvImporter().parse(timestamp_csv(created_at))
    (issue,) = error.value.issues
    assert (issue.row_number, issue.field, issue.reason) == (2, "created_at", message)


def checkin_coordinate_csv(latitude: str = "", longitude: str = "") -> bytes:
    output = StringIO()
    writer = csv.DictWriter(output, fieldnames=CHECKIN_HEADER.split(","))
    writer.writeheader()
    writer.writerow(
        {
            "venue_name": "Fish!",
            "venue_city": "London",
            "venue_country": "United Kingdom",
            "venue_lat": latitude,
            "venue_lng": longitude,
            "created_at": "2026-10-31T12:00:00Z",
            "checkin_id": "1609954662",
            "bid": "beer-1",
            "brewery_id": "brew-1",
            "beer_name": "Beer",
            "brewery_name": "Brewery",
        }
    )
    return output.getvalue().encode()


@pytest.mark.parametrize(
    "latitude, longitude, expected_latitude, expected_longitude",
    [
        ("51.5058", "-0.0902322", "51.505800", "-0.090232"),
        (
            "51.12345678901234567890123456789",
            "-0.09023220000000000000000000001",
            "51.123457",
            "-0.090232",
        ),
        ("-51.5058009", "0.0902329", "-51.505801", "0.090233"),
        ("90", "180", "90.000000", "180.000000"),
        ("-90", "-180", "-90.000000", "-180.000000"),
        ("0.0000005", "-0.0000005", "0.000001", "-0.000001"),
    ],
)
def test_checkin_parser_normalizes_valid_coordinates_to_database_scale(
    latitude, longitude, expected_latitude, expected_longitude
):
    record = (
        UntappdCheckinsCsvImporter()
        .parse(BytesIO(checkin_coordinate_csv(latitude, longitude)))
        .records[0]
    )
    assert str(record.venue.latitude) == expected_latitude
    assert str(record.venue.longitude) == expected_longitude


@pytest.mark.parametrize(
    "field, coordinate",
    [
        ("venue_lat", "90.0000001"),
        ("venue_lat", "-90.0000001"),
        ("venue_lng", "180.0000001"),
        ("venue_lng", "-180.0000001"),
        ("venue_lat", "not-a-number"),
        ("venue_lng", "NaN"),
        ("venue_lng", "Infinity"),
    ],
)
def test_checkin_parser_rejects_invalid_coordinates(field, coordinate):
    coordinates = {"venue_lat": "", "venue_lng": ""}
    coordinates[field] = coordinate
    with pytest.raises(ImportValidationError):
        UntappdCheckinsCsvImporter().parse(
            BytesIO(checkin_coordinate_csv(coordinates["venue_lat"], coordinates["venue_lng"]))
        )


def test_checkin_parser_preserves_missing_coordinates():
    record = UntappdCheckinsCsvImporter().parse(BytesIO(checkin_coordinate_csv())).records[0]
    assert record.venue.latitude is None
    assert record.venue.longitude is None


def test_stash_parser_handles_sentinels_and_suspicious_date():
    csv = (
        "item_id,beer_name,brewery_name,beer_type,beer_abv,beer_ibu,created_at,notes,quantity,container,"
        "purchase_date,bottled_date,best_by_date,best_by_date_iso,purchase_location,purchase_price,photo\n"
        "item-1,One Beer,Brewery,Lager,5.0,20,2026-10-06T12:00:00+00:00,cellar,2,Bottle,"
        "0000-00-00,0000-00-00 00:00:00,,2100-01-01,Shop,4.50,https://img\n"
    )
    record = UntappdStashCsvImporter().parse(BytesIO(csv.encode())).records[0]
    assert record.quantity == 2
    assert record.purchase_date is None
    assert record.bottled_date is None
    assert record.best_before.isoformat() == "2100-01-01"
    assert record.suspicious_best_before is True
    assert record.notes == "cellar"


@pytest.mark.parametrize("importer", [UntappdCheckinsCsvImporter(), UntappdStashCsvImporter()])
def test_missing_required_columns_are_rejected(importer):
    with pytest.raises(ImportValidationError, match="missing required columns"):
        importer.parse(BytesIO(b"name,other\nvalue,value\n"))


def test_duplicate_external_identifiers_are_rejected():
    csv = "item_id,beer_name,brewery_name,quantity\nsame,Beer,Brewery,1\nsame,Beer,Brewery,1\n"
    with pytest.raises(ImportValidationError, match="duplicate item_id"):
        UntappdStashCsvImporter().parse(BytesIO(csv.encode()))


def test_unknown_schema_is_rejected():
    with pytest.raises(UnsupportedSchemaError):
        select_importer(["item_id", "checkin_id", "beer_name", "brewery_name", "quantity"])


def test_padded_headers_are_normalized_for_detection_and_row_parsing():
    csv = " item_id , beer_name , brewery_name , quantity \nitem-1,Beer,Brewery,2\n"
    parsed = UntappdStashCsvImporter().parse(BytesIO(csv.encode()))
    assert parsed.records[0].source_item_id == "item-1"
    assert parsed.records[0].quantity == 2


def test_duplicate_headers_after_normalization_are_rejected():
    csv = "item_id, item_id ,beer_name,brewery_name,quantity\nitem-1,item-1,Beer,Brewery,1\n"
    with pytest.raises(ImportValidationError, match="duplicate column"):
        UntappdStashCsvImporter().parse(BytesIO(csv.encode()))


def test_invalid_quantity_is_rejected():
    csv = "item_id,beer_name,brewery_name,quantity\nitem,Beer,Brewery,1.5\n"
    with pytest.raises(ImportValidationError, match="nonnegative integer"):
        UntappdStashCsvImporter().parse(BytesIO(csv.encode()))


def test_empty_csv_is_rejected():
    with pytest.raises(ImportValidationError, match="empty"):
        UntappdStashCsvImporter().parse(BytesIO(b""))


def stash_value_csv(**overrides: str) -> bytes:
    headers = [
        "item_id",
        "beer_name",
        "brewery_name",
        "quantity",
        "beer_abv",
        "purchase_price",
        "best_by_date_iso",
    ]
    row = {
        "item_id": "item-1",
        "beer_name": "Beer",
        "brewery_name": "Brewery",
        "quantity": "1",
        "beer_abv": "5.00",
        "purchase_price": "4.50",
        **overrides,
    }
    output = StringIO()
    writer = csv.DictWriter(output, fieldnames=headers)
    writer.writeheader()
    writer.writerow(row)
    return output.getvalue().encode()


@pytest.mark.parametrize("field, value", [("beer_abv", "NaN"), ("beer_abv", "Infinity")])
def test_non_finite_numeric_values_are_rejected(field, value):
    with pytest.raises(ImportValidationError, match="finite"):
        UntappdStashCsvImporter().parse(BytesIO(stash_value_csv(**{field: value})))


@pytest.mark.parametrize("value", ["100000000.00", "4.501", "1e100"])
def test_numeric_values_incompatible_with_database_precision_are_rejected(value):
    with pytest.raises(ImportValidationError, match="precision"):
        UntappdStashCsvImporter().parse(BytesIO(stash_value_csv(purchase_price=value)))


@pytest.mark.parametrize("value", ["2026-02-30", "2026-01-01-not-a-date"])
def test_malformed_complete_dates_are_rejected(value):
    with pytest.raises(ImportValidationError, match="ISO date"):
        UntappdStashCsvImporter().parse(BytesIO(stash_value_csv(best_by_date_iso=value)))


def test_valid_full_datetime_date_value_is_parsed_without_truncation():
    csv = stash_value_csv(best_by_date_iso="2026-01-01T12:30:00")
    record = UntappdStashCsvImporter().parse(BytesIO(csv)).records[0]
    assert record.best_before.isoformat() == "2026-01-01"


def test_large_csv_is_parsed_without_dataframe_dependencies():
    rows = [f"item-{index},Beer {index},Brewery,1,5.00,4.50" for index in range(2_000)]
    payload = (
        b"item_id,beer_name,brewery_name,quantity,beer_abv,purchase_price\n"
        + ("\n".join(rows) + "\n").encode()
    )
    parsed = UntappdStashCsvImporter().parse(BytesIO(payload))
    assert len(parsed.records) == 2_000
