from typing import Annotated, Literal

from fastapi import APIRouter, Depends, HTTPException, Path, Query, Request
from sqlalchemy.orm import Session

from ..api.auth import get_current_user
from ..db import get_db
from ..models import User
from ..schemas.checkin_explorer import (
    CheckinExplorerQuery,
    CheckinExplorerSummary,
    CheckinScope,
    CheckinTextOptions,
    PopulationBeers,
    PopulationCheckins,
    TextOption,
)
from ..schemas.explore import (
    ExploreBeerDetailResponse,
    ExploreBeerListResponse,
    ExploreBeerQuery,
    ExploreBoundsResponse,
    ExploreBreweryDetailResponse,
    ExploreBreweryListResponse,
    ExploreBreweryQuery,
    ExploreCheckinListResponse,
    ExploreCheckinQuery,
    ExploreCountryOptions,
    ExploreOptionsResponse,
    ExploreStyleDetailResponse,
    ExploreStyleListResponse,
    ExploreStyleQuery,
    PositiveId,
)
from ..schemas.style_completion import (
    CompletionUnavailable,
    DiagnosticBeerPage,
    DiagnosticIdentity,
    InventoryBeerPage,
    ReferenceStyleKey,
    StyleCompletionDiagnostics,
    StyleCompletionListing,
    StyleCompletionSummary,
    StyleCompletionView,
)
from ..services.breweries import BreweryExplorer
from ..services.checkin_explorer import CheckinExplorer
from ..services.explore import ExploreService
from ..services.style_completion import (
    completion_snapshot,
    completion_view,
    diagnostic_beers,
    inventory_beers,
)
from ..services.styles import StyleExplorer

router = APIRouter(prefix="/api/v1/explore", tags=["explore"])


@router.get("/beers", response_model=ExploreBeerListResponse)
def explore_beers(
    session: Annotated[Session, Depends(get_db)],
    user: Annotated[User, Depends(get_current_user)],
    filters: Annotated[ExploreBeerQuery, Query()],
) -> ExploreBeerListResponse:
    return ExploreService(session).beers(user.id, **filters.model_dump())


@router.get("/checkins")
def explore_checkins(
    request: Request,
    session: Annotated[Session, Depends(get_db)],
    user: Annotated[User, Depends(get_current_user)],
    query: Annotated[CheckinExplorerQuery, Query()],
) -> PopulationCheckins | PopulationBeers:
    _validate_checkin_params(request)
    return CheckinExplorer(session).results(user.id, query)


def _validate_checkin_params(request: Request) -> None:
    params = request.query_params
    if len(request.scope["query_string"]) > 8000 or len(params.multi_items()) != len(params):
        raise HTTPException(status_code=422, detail="Check-in filters must be bounded and unique")


@router.get("/checkins/summary")
def summarize_checkins(
    request: Request,
    session: Annotated[Session, Depends(get_db)],
    user: Annotated[User, Depends(get_current_user)],
    scope: Annotated[CheckinScope, Query()],
) -> CheckinExplorerSummary:
    _validate_checkin_params(request)
    return CheckinExplorer(session).summary(user.id, scope)


@router.get("/checkin-options/{dimension}")
def checkin_options(
    dimension: TextOption,
    session: Annotated[Session, Depends(get_db)],
    user: Annotated[User, Depends(get_current_user)],
    search: Annotated[str, Query(max_length=200)] = "",
    offset: Annotated[int, Query(ge=0, le=2147483647)] = 0,
    limit: Annotated[int, Query(ge=1, le=100)] = 25,
) -> CheckinTextOptions:
    return CheckinExplorer(session).options(user.id, dimension, search, offset, limit)


@router.get("/filter-options/{category}", response_model=ExploreOptionsResponse)
def filter_options(
    category: Literal["beers", "breweries", "styles"],
    session: Annotated[Session, Depends(get_db)],
    user: Annotated[User, Depends(get_current_user)],
    search: Annotated[str, Query(max_length=200)] = "",
    selected_id: Annotated[list[PositiveId] | None, Query(max_length=100)] = None,
    offset: Annotated[int, Query(ge=0, le=2147483647)] = 0,
    limit: Annotated[int, Query(ge=1, le=100)] = 25,
) -> ExploreOptionsResponse:
    return ExploreService(session).options(
        user.id, category, search=search, selected_ids=selected_id, offset=offset, limit=limit
    )


@router.get("/filter-bounds", response_model=ExploreBoundsResponse)
def filter_bounds(
    session: Annotated[Session, Depends(get_db)],
    user: Annotated[User, Depends(get_current_user)],
) -> ExploreBoundsResponse:
    return ExploreService(session).bounds(user.id)


@router.get("/beers/{beer_id}", response_model=ExploreBeerDetailResponse)
def beer_detail(
    beer_id: Annotated[int, Path(gt=0, le=9223372036854775807)],
    session: Annotated[Session, Depends(get_db)],
    user: Annotated[User, Depends(get_current_user)],
    inventory: bool = False,
) -> ExploreBeerDetailResponse:
    return ExploreService(session).detail(user.id, beer_id, inventory=inventory)


@router.get("/beers/{beer_id}/checkins", response_model=ExploreCheckinListResponse)
def beer_checkins(
    beer_id: Annotated[int, Path(gt=0, le=9223372036854775807)],
    session: Annotated[Session, Depends(get_db)],
    user: Annotated[User, Depends(get_current_user)],
    filters: Annotated[ExploreCheckinQuery, Query()],
) -> ExploreCheckinListResponse:
    return ExploreService(session).checkins(user.id, beer_id, **filters.model_dump())


def _validate_entity_params(request: Request) -> None:
    params = request.query_params
    population_keys = ("start", "end", "timezone", "discovery")
    if not any(key in params for key in population_keys):
        return
    if len(request.scope["query_string"]) > 8000 or any(
        len(params.getlist(key)) > 1 for key in population_keys
    ):
        raise HTTPException(
            status_code=422, detail="Entity period filters must be bounded and unique"
        )


@router.get("/breweries", response_model=ExploreBreweryListResponse)
def breweries(
    request: Request,
    session: Annotated[Session, Depends(get_db)],
    user: Annotated[User, Depends(get_current_user)],
    filters: Annotated[ExploreBreweryQuery, Query()],
):
    _validate_entity_params(request)
    return BreweryExplorer(session).catalogue(user.id, **filters.model_dump())


@router.get("/brewery-countries", response_model=ExploreCountryOptions)
def brewery_countries(
    session: Annotated[Session, Depends(get_db)],
    user: Annotated[User, Depends(get_current_user)],
    search: Annotated[str, Query(max_length=200)] = "",
    offset: Annotated[int, Query(ge=0, le=2147483647)] = 0,
    limit: Annotated[int, Query(ge=1, le=100)] = 25,
):
    return BreweryExplorer(session).countries(user.id, search, offset, limit)


@router.get("/breweries/{brewery_id}", response_model=ExploreBreweryDetailResponse)
def brewery_detail(
    brewery_id: Annotated[int, Path(gt=0, le=9223372036854775807)],
    session: Annotated[Session, Depends(get_db)],
    user: Annotated[User, Depends(get_current_user)],
):
    return BreweryExplorer(session).detail(user.id, brewery_id)


@router.get("/styles", response_model=ExploreStyleListResponse)
def styles(
    request: Request,
    session: Annotated[Session, Depends(get_db)],
    user: Annotated[User, Depends(get_current_user)],
    filters: Annotated[ExploreStyleQuery, Query()],
):
    _validate_entity_params(request)
    return StyleExplorer(session).catalogue(user.id, **filters.model_dump())


@router.get("/style-bounds", response_model=ExploreBoundsResponse)
def style_bounds(
    session: Annotated[Session, Depends(get_db)], user: Annotated[User, Depends(get_current_user)]
):
    return StyleExplorer(session).bounds(user.id)


@router.get("/styles/{style_id}", response_model=ExploreStyleDetailResponse)
def style_detail(
    style_id: Annotated[int, Path(gt=0, le=9223372036854775807)],
    session: Annotated[Session, Depends(get_db)],
    user: Annotated[User, Depends(get_current_user)],
):
    return StyleExplorer(session).detail(user.id, style_id)


@router.get("/style-completion")
def style_completion(
    session: Annotated[Session, Depends(get_db)], user: Annotated[User, Depends(get_current_user)]
) -> StyleCompletionView | CompletionUnavailable:
    return completion_view(session, user.id)


@router.get("/style-completion/summary")
def style_completion_summary(
    session: Annotated[Session, Depends(get_db)], user: Annotated[User, Depends(get_current_user)]
) -> StyleCompletionSummary | CompletionUnavailable:
    snapshot = completion_snapshot(session, user.id)
    return snapshot.summary() if snapshot else CompletionUnavailable()


@router.get("/style-completion/styles")
def style_completion_styles(
    session: Annotated[Session, Depends(get_db)], user: Annotated[User, Depends(get_current_user)]
) -> StyleCompletionListing | CompletionUnavailable:
    snapshot = completion_snapshot(session, user.id)
    return snapshot.listing() if snapshot else CompletionUnavailable()


@router.get("/style-completion/diagnostics")
def style_completion_diagnostics(
    session: Annotated[Session, Depends(get_db)], user: Annotated[User, Depends(get_current_user)]
) -> StyleCompletionDiagnostics | CompletionUnavailable:
    snapshot = completion_snapshot(session, user.id)
    return snapshot.diagnostic_listing() if snapshot else CompletionUnavailable()


CatalogueChecksum = Annotated[str, Query(pattern=r"^[0-9a-f]{64}$", min_length=64, max_length=64)]
DetailPageNumber = Annotated[int, Query(ge=1, le=2147483647)]
DetailPageSize = Annotated[int, Query(ge=1, le=50)]


@router.get("/style-completion/diagnostics/beers")
def style_completion_diagnostic_beers(
    session: Annotated[Session, Depends(get_db)],
    user: Annotated[User, Depends(get_current_user)],
    diagnostic: DiagnosticIdentity,
    catalogue_checksum: CatalogueChecksum,
    page: DetailPageNumber = 1,
    page_size: DetailPageSize = 25,
) -> DiagnosticBeerPage:
    return diagnostic_beers(session, user.id, diagnostic, catalogue_checksum, page, page_size)


@router.get("/style-completion/inventory/beers")
def style_completion_inventory_beers(
    session: Annotated[Session, Depends(get_db)],
    user: Annotated[User, Depends(get_current_user)],
    style_key: ReferenceStyleKey,
    catalogue_checksum: CatalogueChecksum,
    page: DetailPageNumber = 1,
    page_size: DetailPageSize = 25,
) -> InventoryBeerPage:
    return inventory_beers(session, user.id, style_key, catalogue_checksum, page, page_size)
