"""Local calendar classification for UTC check-in timestamps."""

from datetime import UTC, datetime
from zoneinfo import ZoneInfo


def local_checkin_time(value: datetime, timezone: ZoneInfo) -> datetime:
    return value.replace(tzinfo=UTC).astimezone(timezone)


def local_utc_candidates(value: datetime, zone: ZoneInfo) -> set[datetime]:
    """Return the UTC instants that round-trip to a naive local time."""
    candidates = set()
    for fold in (0, 1):
        utc = value.replace(tzinfo=zone, fold=fold).astimezone(UTC)
        if utc.astimezone(zone).replace(tzinfo=None) == value:
            candidates.add(utc)
    return candidates


def sqlite_local_bucket(value: str, timezone: str) -> str:
    local = local_checkin_time(datetime.fromisoformat(value), ZoneInfo(timezone))
    return f"{local.date().isoformat()}T{local.hour:02d}"
