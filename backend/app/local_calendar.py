"""Local calendar classification for UTC check-in timestamps."""

from datetime import UTC, datetime
from zoneinfo import ZoneInfo


def local_checkin_time(value: datetime, timezone: ZoneInfo) -> datetime:
    return value.replace(tzinfo=UTC).astimezone(timezone)


def sqlite_local_bucket(value: str, timezone: str) -> str:
    local = local_checkin_time(datetime.fromisoformat(value), ZoneInfo(timezone))
    return f"{local.date().isoformat()}T{local.hour:02d}"
