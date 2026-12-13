"""Cover-aware activity endpoints for the new client."""

import json
import mimetypes
from uuid import uuid4

from fastapi import BackgroundTasks, APIRouter, Depends, HTTPException, Request, Response, status
from fastapi.responses import FileResponse
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.utils.activity_status import NOT_STARTED
from app.api.deps import (
    get_current_user,
    get_optional_current_user,
    require_admin,
    require_activity_create_permission,
    require_activity_signup_permission,
)
from app.core.database import get_db
from app.core.exceptions import PermissionDeniedError, ValidationAppError
from app.models.activity import ActivityDraft
from app.schemas.activity_v2 import AnnouncementInput, VoteInput
from app.services import invitation_service as invitations
from app.utils.activity_status import TERMINAL_ACTIVITY_STATUSES
from app.core.config import get_settings
from app.models import Activity, ActivityParticipant, User
from app.schemas.activity import (
    ActivityCheckinRequest,
    ActivitySignupResponse,
    ActivitySignupRequest,
)
from app.schemas.activity_v2 import (
    ActivityCoverArtistResponse,
    ActivityCreateV2Request,
    ActivityDetailV2Response,
    ActivityUpdateV2Request,
    ActivityV2Response,
)
from app.services.activity_cover_service import get_activity_cover, list_activity_cover_artists
from app.services.activity_card_glass_service import (
    ActivityCardGlassNotFoundError,
    get_or_create_activity_cover_card_glass,
)
from app.services.activity_service import (
    _app_now,
    _sync_activity_status,
    admin_cancel_checkin_participant,
    admin_checkin_participant,
    cancel_activity,
    checkin_activity,
    get_activity_by_id,
    list_activities,
    lock_activity,
    remove_participant,
    signup_activity,
    update_activity,
    replace_sub_items,
)
from app.services.activity_share_preview_service import (
    refresh_activity_share_preview_in_background, read_activity_share_preview,
)
from app.services.activity_weather_service import refresh_activity_weather_in_background, ensure_weather_snapshot, get_activity_weather_snapshot


router = APIRouter(tags=["activities-v2"])
settings = get_settings()


def _base_url(request: Request) -> str:
    return str(request.base_url).rstrip("/")


def _absolute_media_url(request: Request, image_url: str | None) -> str | None:
    if not image_url:
        return None
    if image_url.startswith("http://") or image_url.startswith("https://"):
        return image_url
    base_url = (settings.public_base_url or str(request.base_url)).rstrip("/")
    return f"{base_url}{image_url}"


def _response(activity: Activity, request: Request, user: User | None = None) -> ActivityV2Response:
    payload = ActivityV2Response.model_validate(activity, from_attributes=True).model_dump()
    selected = {item_id for participant in activity.participants
                if user and participant.user_id == user.id for item_id in participant.sub_item_ids}
    for item in payload["sub_items"]:
        item["signed_up"] = item["id"] in selected
    payload["activity_cover"] = get_activity_cover(activity.activity_cover_id, _base_url(request))
    payload["share_preview_image_url"] = _absolute_media_url(
        request, read_activity_share_preview(activity).image_url
    )
    return ActivityV2Response(**payload)


def _require_activity_manager(activity: Activity, user: User) -> None:
    if user.role == "admin" or activity.created_by == user.id:
        return
    raise PermissionDeniedError("You can only manage activities you created")


@router.get("/activity-covers", response_model=list[ActivityCoverArtistResponse])
def get_activity_covers(
    request: Request,
    _: User | None = Depends(get_optional_current_user),
) -> list[ActivityCoverArtistResponse]:
    return [
        ActivityCoverArtistResponse.model_validate(item)
        for item in list_activity_cover_artists(_base_url(request))
    ]


@router.get(
    "/activity-covers/{cover_id}/glass-image",
    response_class=FileResponse,
    summary="Get a pre-rendered large-card glass image for a v2 cover",
)
def get_activity_cover_glass_image(
    cover_id: str,
    _: User | None = Depends(get_optional_current_user),
) -> FileResponse:
    try:
        image_path = get_or_create_activity_cover_card_glass(cover_id)
    except ActivityCardGlassNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    return FileResponse(
        image_path,
        media_type=mimetypes.guess_type(image_path.name)[0] or "application/octet-stream",
        headers={"Cache-Control": "public, max-age=2592000, immutable"},
    )


@router.get("/activities", response_model=list[ActivityV2Response])
def get_activities_v2(
    request: Request,
    db: Session = Depends(get_db),
    _: User | None = Depends(get_optional_current_user),
) -> list[ActivityV2Response]:
    return [_response(activity, request, _) for activity in list_activities(db)]


@router.get("/activities/{activity_id}", response_model=ActivityDetailV2Response)
def get_activity_v2(
    activity_id: int,
    request: Request,
    db: Session = Depends(get_db),
    _: User | None = Depends(get_optional_current_user),
) -> ActivityDetailV2Response:
    activity = get_activity_by_id(db, activity_id)
    payload = _response(activity, request, _).model_dump()
    return ActivityDetailV2Response(
        **payload,
        **invitations.details(db, activity, _),
        checkin_radius_meters=settings.checkin_radius_meters,
        weather=get_activity_weather_snapshot(db, activity.id),
    )


@router.post("/activities", response_model=ActivityV2Response, status_code=status.HTTP_201_CREATED)
def post_activity_v2(
    background_tasks: BackgroundTasks,
    payload: ActivityCreateV2Request,
    request: Request,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_activity_create_permission),
) -> ActivityV2Response:
    activity = Activity(
        **payload.model_dump(exclude={"sub_items", "poll"}),
        status=NOT_STARTED,
        created_by=current_user.id,
    )
    _sync_activity_status(activity, _app_now())
    replace_sub_items(activity, [item.model_dump() for item in payload.sub_items])
    if payload.poll:
        invitations.configure_poll(activity, payload.poll.model_dump())
    invitations.validate_schedule(activity)
    db.add(activity)
    db.flush()
    if not activity.sub_items:
        db.add(
            ActivityParticipant(
                activity_id=activity.id,
                user_id=current_user.id,
                display_nickname=current_user.nickname,
                display_avatar_url=current_user.avatar_url,
            )
        )
    ensure_weather_snapshot(db, activity)
    db.commit()
    background_tasks.add_task(refresh_activity_share_preview_in_background, db.get_bind(), activity.id)
    background_tasks.add_task(refresh_activity_weather_in_background, db.get_bind(), activity.id)
    return _response(get_activity_by_id(db, activity.id), request, current_user)


@router.post("/activities/{activity_id}/cancel", response_model=ActivityV2Response)
def post_cancel_activity_v2(
    activity_id: int,
    request: Request,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> ActivityV2Response:
    activity = get_activity_by_id(db, activity_id)
    _require_activity_manager(activity, current_user)
    return _response(cancel_activity(db, activity, actor=current_user), request, current_user)


@router.post("/activities/{activity_id}/signup", response_model=ActivitySignupResponse)
def post_signup_v2(
    activity_id: int,
    payload: ActivitySignupRequest | None = None,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_activity_signup_permission),
) -> ActivitySignupResponse:
    activity = get_activity_by_id(db, activity_id)
    participant = signup_activity(db, activity, current_user, payload.sub_item_ids if payload else None,
                                  note=payload.note if payload else "")
    return ActivitySignupResponse(
        activity_id=activity.id,
        participant_id=participant.id,
        status="signed_up",
        sub_item_ids=participant.sub_item_ids,
    )


@router.post("/activities/{activity_id}/checkin", response_model=ActivitySignupResponse)
def post_checkin_v2(
    activity_id: int,
    payload: ActivityCheckinRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> ActivitySignupResponse:
    activity = get_activity_by_id(db, activity_id)
    participant = checkin_activity(db, activity, current_user, payload)
    return ActivitySignupResponse(
        activity_id=activity.id,
        participant_id=participant.id,
        status="checked_in",
    )


@router.patch("/activities/{activity_id}", response_model=ActivityV2Response)
def patch_activity_v2(
    background_tasks: BackgroundTasks,
    activity_id: int,
    payload: ActivityUpdateV2Request,
    request: Request,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> ActivityV2Response:
    activity = get_activity_by_id(db, activity_id)
    _require_activity_manager(activity, current_user)
    updated = update_activity(db, activity, payload, actor=current_user)
    background_tasks.add_task(refresh_activity_share_preview_in_background, db.get_bind(), updated.id)
    background_tasks.add_task(refresh_activity_weather_in_background, db.get_bind(), updated.id)
    return _response(updated, request, current_user)


@router.delete(
    "/activities/{activity_id}/participants/{participant_id}",
    status_code=status.HTTP_204_NO_CONTENT,
)
def delete_participant_v2(
    activity_id: int,
    participant_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> Response:
    activity = get_activity_by_id(db, activity_id)
    participant = next((item for item in activity.participants if item.id == participant_id), None)
    if participant is not None and participant.user_id != current_user.id:
        _require_activity_manager(activity, current_user)
    remove_participant(db, activity, participant_id, current_user, allow_activity_owner=True)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.post(
    "/activities/{activity_id}/participants/{participant_id}/admin-checkin",
    response_model=ActivitySignupResponse,
)
def post_manager_checkin_participant_v2(
    activity_id: int,
    participant_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_admin),
) -> ActivitySignupResponse:
    activity = get_activity_by_id(db, activity_id)
    participant = admin_checkin_participant(
        db,
        activity,
        participant_id,
        current_user,
    )
    return ActivitySignupResponse(
        activity_id=activity.id,
        participant_id=participant.id,
        status="checked_in",
    )


@router.delete(
    "/activities/{activity_id}/participants/{participant_id}/admin-checkin",
    status_code=status.HTTP_204_NO_CONTENT,
)
def delete_manager_checkin_participant_v2(
    activity_id: int,
    participant_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_admin),
) -> Response:
    activity = get_activity_by_id(db, activity_id)
    admin_cancel_checkin_participant(
        db,
        activity,
        participant_id,
        current_user,
    )
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.patch("/activities/{activity_id}/signup", response_model=ActivitySignupResponse)
def change_signup(activity_id: int, payload: ActivitySignupRequest, db: Session = Depends(get_db),
                  user: User = Depends(require_activity_signup_permission)):
    activity = get_activity_by_id(db, activity_id)
    participant = signup_activity(db, activity, user, payload.sub_item_ids, note=payload.note, changing=True)
    return ActivitySignupResponse(activity_id=activity_id, participant_id=participant.id,
                                  status="signed_up", sub_item_ids=participant.sub_item_ids)


@router.put("/activities/{activity_id}/announcement")
def publish_notice(activity_id: int, payload: AnnouncementInput, db: Session = Depends(get_db),
                   user: User = Depends(get_current_user)):
    activity = lock_activity(db, get_activity_by_id(db, activity_id))
    _require_activity_manager(activity, user)
    if activity.status in TERMINAL_ACTIVITY_STATUSES:
        raise ValidationAppError("活动已结束")
    activity.announcement = {**payload.model_dump(), "published_at": _app_now().isoformat()}
    db.commit()
    return activity.announcement


@router.post("/activities/{activity_id}/vote")
def cast_vote(activity_id: int, payload: VoteInput, db: Session = Depends(get_db),
              user: User = Depends(require_activity_signup_permission)):
    activity = lock_activity(db, get_activity_by_id(db, activity_id))
    invitations.vote(activity, user, payload)
    db.commit()
    return {"option": payload.option}


@router.put("/activities/{activity_id}/waitlist", status_code=204)
def join_queue(activity_id: int, db: Session = Depends(get_db),
               user: User = Depends(require_activity_signup_permission)):
    activity = lock_activity(db, get_activity_by_id(db, activity_id))
    invitations.set_waiting(db, activity, user, True)
    db.commit()


@router.delete("/activities/{activity_id}/waitlist", status_code=204)
def leave_queue(activity_id: int, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    activity = lock_activity(db, get_activity_by_id(db, activity_id))
    invitations.set_waiting(db, activity, user, False)
    db.commit()


@router.get("/activity-draft")
def read_draft(db: Session = Depends(get_db), user: User = Depends(require_activity_create_permission)):
    draft = db.get(ActivityDraft, user.id)
    return {"form": draft.form, "revision": draft.revision} if draft else {}


@router.put("/activity-draft")
def store_draft(form: dict, db: Session = Depends(get_db), user: User = Depends(require_activity_create_permission)):
    if len(json.dumps(form)) > 16000:
        raise ValidationAppError("草稿过大")
    db.merge(ActivityDraft(user_id=user.id, form=form, revision=uuid4().hex))
    db.commit()
    return read_draft(db, user)


@router.delete("/activity-draft/{revision}", status_code=204)
def delete_draft(revision: str, db: Session = Depends(get_db), user: User = Depends(require_activity_create_permission)):
    draft = db.scalar(select(ActivityDraft).where(ActivityDraft.user_id == user.id).with_for_update())
    if draft and draft.revision == revision:
        db.delete(draft)
        db.commit()
