import re
from datetime import UTC, datetime
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from sqlalchemy import case, func, select
from sqlalchemy.orm import Session

from ..models import Checkin, ImportRun
from ..schemas.analytics import CheckinExportFreshness


def parse_export_time(value: str, timezone_name: str | None) -> datetime:
    if not re.fullmatch(
        r"\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,6})?)?"
        r"(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)?",
        value,
    ):
        raise ValueError("Enter a valid ISO-8601 export date and time.")
    try:
        timestamp = datetime.fromisoformat(value)
        if timestamp.tzinfo is not None:
            return timestamp.astimezone(UTC)
        zone = ZoneInfo(timezone_name) if timezone_name else None
        if zone is None:
            raise ValueError("Supply a timezone or an explicit offset for the export time.")
        candidates = set()
        for fold in (0, 1):
            utc = timestamp.replace(tzinfo=zone, fold=fold).astimezone(UTC)
            if utc.astimezone(zone).replace(tzinfo=None) == timestamp:
                candidates.add(utc)
    except ZoneInfoNotFoundError as exc:
        raise ValueError("Supply a valid IANA timezone for the export time.") from exc
    except OverflowError as exc:
        raise ValueError("The export time is outside the supported range.") from exc
    if not candidates:
        raise ValueError("This export time does not exist in the selected timezone.")
    if len(candidates) != 1:
        raise ValueError(
            "This export time is ambiguous. Enter the equivalent UTC time "
            "or supply an explicit offset."
        )
    return candidates.pop()


def checkin_export_freshness(session: Session, user_id: int) -> CheckinExportFreshness:
    # Check-in imports retain omitted records. Keep the highest explicit cutoff,
    # and keep the latest undated import's upper bound separate from that cutoff.
    # An undated export must already exist when its import starts.
    latest_checkin = (
        select(func.max(Checkin.occurred_at_utc))
        .where(Checkin.user_id == user_id)
        .scalar_subquery()
    )
    exported, imported, undated_bound, latest = session.execute(
        select(
            func.max(ImportRun.source_exported_at),
            func.max(ImportRun.completed_at),
            func.max(case((ImportRun.source_exported_at.is_(None), ImportRun.started_at))),
            latest_checkin,
        ).where(
            ImportRun.user_id == user_id,
            ImportRun.source_type == "checkins",
            ImportRun.status == "completed",
        )
    ).one()
    return CheckinExportFreshness(
        export_generated_at=as_utc(exported),
        latest_imported_at=as_utc(imported),
        undated_export_upper_bound=as_utc(undated_bound),
        latest_checkin_at=as_utc(latest),
    )


def as_utc(value: datetime | None) -> datetime | None:
    # SQLite returns stored UTC timestamps without an offset.
    if value is None:
        return None
    return value.replace(tzinfo=UTC) if value.tzinfo is None else value.astimezone(UTC)
