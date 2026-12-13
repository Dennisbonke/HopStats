from datetime import date, datetime
from typing import Literal

from pydantic import BaseModel, Field


class AnalyticsBucket(BaseModel):
    key: str
    label: str
    start: date
    end: date
    new_discoveries: int
    repeat_checkins: int
    total_checkins: int
    cumulative_checkins: int
    cumulative_discoveries: int


class EntityDiscoverySummary(BaseModel):
    distinct: int = Field(default=0, ge=0)
    new: int = Field(default=0, ge=0)
    previously_discovered: int = Field(default=0, ge=0)


class AnalyticsSummary(BaseModel):
    total_checkins: int
    new_discoveries: int
    repeat_checkins: int
    distinct_beers: int


class CheckinAnalyticsResponse(BaseModel):
    start: date | None
    end: date | None
    timezone: str
    granularity: Literal["day", "week", "month", "year"]
    summary: AnalyticsSummary
    cumulative_baseline_checkins: int
    cumulative_baseline_discoveries: int
    buckets: list[AnalyticsBucket]
    breweries: EntityDiscoverySummary = Field(default_factory=EntityDiscoverySummary)
    styles: EntityDiscoverySummary = Field(default_factory=EntityDiscoverySummary)


class DrinkingTrendBucket(BaseModel):
    total: int
    discoveries: int
    repeats: int


class DrinkingTrendDay(DrinkingTrendBucket):
    date: date


class DrinkingTrendWeekday(DrinkingTrendBucket):
    weekday: int
    days_in_period: int


class DrinkingTrendHour(DrinkingTrendBucket):
    hour: int


class DrinkingTrendWeekdayHour(DrinkingTrendBucket):
    weekday: int
    hour: int


class CheckinExportFreshness(BaseModel):
    export_generated_at: datetime | None
    latest_imported_at: datetime | None
    undated_export_upper_bound: datetime | None
    latest_checkin_at: datetime | None


class DrinkingTrendsResponse(BaseModel):
    start: date
    end: date
    timezone: str
    daily: list[DrinkingTrendDay]
    weekday: list[DrinkingTrendWeekday]
    hourly: list[DrinkingTrendHour]
    weekday_hour: list[DrinkingTrendWeekdayHour]
    checkin_freshness: CheckinExportFreshness | None = None
