import re
from datetime import date
from decimal import Decimal
from typing import Annotated, Literal
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from pydantic import AwareDatetime, BaseModel, ConfigDict, Field, field_validator, model_validator

from .explore import ExploreBeerResponse, ExploreCheckinResponse, ExploreEntity, StyleFilterId

Activity = Literal["all", "discoveries", "repeats"]
CheckinSort = Literal["newest", "oldest", "rating_desc", "rating_asc"]
TextOption = Literal["serving_type", "brewery_country", "venue_country"]
Rating = Annotated[Decimal, Field(ge=0, le=5, multiple_of=Decimal("0.01"), allow_inf_nan=False)]
ABV = Annotated[Decimal, Field(ge=0, le=999.99, multiple_of=Decimal("0.01"), allow_inf_nan=False)]
ImportedValue = Annotated[str, Field(min_length=1, max_length=100)]


class CheckinScope(BaseModel):
    """Predicates over the authenticated account's individual check-ins."""

    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    search: str = Field(default="", max_length=200)
    start: date | None = None
    end: date | None = None
    timezone: str = Field(default="Europe/Amsterdam", max_length=100)
    weekday: int | None = Field(default=None, ge=0, le=6)
    hour: int | None = Field(default=None, ge=0, le=23)
    start_at: AwareDatetime | None = None
    end_before: AwareDatetime | None = None
    beer_id: StyleFilterId | None = None
    brewery_id: StyleFilterId | None = None
    style_id: StyleFilterId | None = None
    brewery_missing: bool = False
    style_missing: bool = False
    rating_min: Rating | None = None
    rating_max: Rating | None = None
    rating_min_exclusive: bool = False
    rating_max_exclusive: bool = False
    unrated: bool = False
    abv_min: ABV | None = None
    abv_max: ABV | None = None
    abv_min_exclusive: bool = False
    abv_max_exclusive: bool = False
    abv_missing: bool = False
    serving_type: ImportedValue | None = None
    serving_missing: bool = False
    brewery_country: ImportedValue | None = None
    brewery_country_missing: bool = False
    venue_country: ImportedValue | None = None
    venue_country_state: Literal["unknown", "no_venue"] | None = None
    activity: Activity = "all"

    @field_validator("weekday", "hour", mode="before")
    @classmethod
    def recurring_integer(cls, value):
        if (
            value is not None
            and type(value) is not int
            and (not isinstance(value, str) or not re.fullmatch(r"[0-9]{1,2}", value))
        ):
            raise ValueError("Use a whole number")
        return value

    @field_validator("start", "end", mode="before")
    @classmethod
    def calendar_day(cls, value):
        if isinstance(value, str) and not re.fullmatch(r"[0-9]{4}-[0-9]{2}-[0-9]{2}", value):
            raise ValueError("Use YYYY-MM-DD for calendar dates")
        return value

    @field_validator("start_at", "end_before", mode="before")
    @classmethod
    def timestamp(cls, value):
        if isinstance(value, str) and not re.fullmatch(
            r"[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}"
            r"(\.[0-9]{1,6})?(Z|[+-][0-9]{2}:[0-9]{2})",
            value,
        ):
            raise ValueError("Use ISO timestamps with an explicit UTC offset")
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
    def consistent_filters(self):
        if any(day is not None and not 2 <= day.year <= 9998 for day in (self.start, self.end)):
            raise ValueError("Calendar dates must be between years 0002 and 9998")
        if any(
            moment is not None and not 2 <= moment.year <= 9998
            for moment in (self.start_at, self.end_before)
        ):
            raise ValueError("Timestamp years must be between 0002 and 9998")
        if self.start and self.end and self.start > self.end:
            raise ValueError("Start date must be on or before end date")
        if (self.start or self.end) and (self.start_at or self.end_before):
            raise ValueError("Choose either calendar dates or timestamp boundaries")
        if self.start_at and self.end_before and self.start_at >= self.end_before:
            raise ValueError("Start timestamp must be before the exclusive end")

        for label, low, high, exclude_low, exclude_high, missing in (
            (
                "rating",
                self.rating_min,
                self.rating_max,
                self.rating_min_exclusive,
                self.rating_max_exclusive,
                self.unrated,
            ),
            (
                "ABV",
                self.abv_min,
                self.abv_max,
                self.abv_min_exclusive,
                self.abv_max_exclusive,
                self.abv_missing,
            ),
        ):
            if missing and (low is not None or high is not None):
                raise ValueError(f"Unknown {label} cannot be combined with a numeric range")
            if (exclude_low and low is None) or (exclude_high and high is None):
                raise ValueError(f"Exclusive {label} boundaries require a numeric value")
            if (
                low is not None
                and high is not None
                and (low > high or (low == high and (exclude_low or exclude_high)))
            ):
                raise ValueError(f"Invalid {label} range")

        for label, known, missing in (
            ("brewery", self.brewery_id, self.brewery_missing),
            ("style", self.style_id, self.style_missing),
            ("serving type", self.serving_type, self.serving_missing),
            ("brewery country", self.brewery_country, self.brewery_country_missing),
            ("venue country", self.venue_country, self.venue_country_state),
        ):
            if known is not None and missing:
                raise ValueError(f"Choose a specific or missing {label}")
        if self.brewery_missing and self.brewery_country is not None:
            raise ValueError("A missing brewery cannot have a known country")
        return self


class CheckinExplorerQuery(CheckinScope):
    view: Literal["checkins", "beers"] = "checkins"
    sort: CheckinSort = "newest"
    page: int = Field(default=1, ge=1, le=2147483647)
    page_size: int = Field(default=25, ge=1, le=100)


class CheckinExplorerSummary(BaseModel):
    total_checkins: int
    distinct_beers: int
    rated_checkins: int
    average_rating: float | None


class CheckinBeer(ExploreEntity):
    brewery: ExploreEntity | None
    style: ExploreEntity | None
    abv: float | None
    photo_url: str | None


class PopulationCheckin(ExploreCheckinResponse):
    beer: CheckinBeer


class PopulationPage(BaseModel):
    summary: CheckinExplorerSummary
    page: int
    page_size: int
    total: int
    total_pages: int


class PopulationCheckins(PopulationPage):
    view: Literal["checkins"] = "checkins"
    items: list[PopulationCheckin]


class PopulationBeers(PopulationPage):
    view: Literal["beers"] = "beers"
    items: list[ExploreBeerResponse]


class CheckinTextOptions(BaseModel):
    items: list[str]
    has_more: bool
