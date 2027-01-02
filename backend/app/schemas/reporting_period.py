import re
from datetime import date
from typing import Literal
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from pydantic import BaseModel, Field, field_validator, model_validator


class ReportingPeriod(BaseModel):
    start: date | None = None
    end: date | None = None
    timezone: str = Field(default="Europe/Amsterdam", max_length=100)

    @field_validator("start", "end", mode="before")
    @classmethod
    def calendar_day(cls, value):
        if isinstance(value, str) and not re.fullmatch(r"[0-9]{4}-[0-9]{2}-[0-9]{2}", value):
            raise ValueError("Use YYYY-MM-DD for calendar dates")
        return value

    @field_validator("timezone")
    @classmethod
    def timezone_exists(cls, value):
        try:
            ZoneInfo(value)
        except (ValueError, ZoneInfoNotFoundError):
            raise ValueError("Use a valid IANA timezone") from None
        return value

    @model_validator(mode="after")
    def ordered_period(self):
        if any(day is not None and not 2 <= day.year <= 9998 for day in (self.start, self.end)):
            raise ValueError("Calendar dates must be between years 0002 and 9998")
        if self.start and self.end and self.start > self.end:
            raise ValueError("Start date must be on or before end date")
        return self


EntityDiscovery = Literal["all", "new", "previous"]


class EntityPopulation(ReportingPeriod):
    discovery: EntityDiscovery = "all"
