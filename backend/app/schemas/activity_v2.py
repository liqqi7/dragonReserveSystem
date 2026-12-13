from __future__ import annotations

"""Version-2 activity schemas with an explicit cover instead of activity type."""

from datetime import datetime
from typing import Optional

from pydantic import BaseModel, ConfigDict, Field, field_validator

from app.schemas.activity import (
    ActivityParticipantResponse,
    ActivitySubItemInput,
    ActivitySubItemResponse,
    ActivityWeatherResponse,
    MAX_ACTIVITY_NAME_LENGTH,
    MAX_ACTIVITY_REMARK_LENGTH,
    _validate_required_text,
)
from app.services.activity_cover_service import require_activity_cover_id
from app.utils.app_time import to_app_naive


class ActivityCoverArtworkResponse(BaseModel):
    id: str
    artist_slug: str
    artist_name: str
    artist_avatar_url: str
    width: int
    height: int
    thumbnail_url: str
    image_url: str
    large_card_glass_image_url: str
    categories: list[str] = Field(default_factory=list)


class ActivityCoverArtistResponse(BaseModel):
    slug: str
    display_name: str
    avatar_url: str
    artworks: list[ActivityCoverArtworkResponse]


class ActivityV2Response(BaseModel):
    """Activity payload for the cover-based client."""

    model_config = ConfigDict(from_attributes=True)

    id: int
    name: str
    status: str
    remark: str
    max_participants: Optional[int]
    start_time: datetime
    end_time: datetime
    signup_enabled: bool
    location_name: str
    location_address: str
    location_latitude: Optional[float]
    location_longitude: Optional[float]
    created_by: int
    created_at: datetime
    updated_at: datetime
    participants: list[ActivityParticipantResponse]
    sub_items: list[ActivitySubItemResponse] = Field(default_factory=list)
    activity_cover_id: str
    share_preview_image_url: Optional[str] = None
    activity_cover: Optional[ActivityCoverArtworkResponse] = None


class PollInput(BaseModel):
    question: str = Field(min_length=1, max_length=80)
    options: list[str] = Field(min_length=2, max_length=6)
    deadline: datetime

    @field_validator("options")
    @classmethod
    def options_valid(cls, options):
        values = [v.strip() for v in options]
        if len(set(values)) != len(values) or any(not v or len(v) > 40 for v in values):
            raise ValueError("投票选项需各不相同，限 1 到 40 字")
        return values

    @field_validator("question")
    @classmethod
    def question_valid(cls, value):
        return _validate_required_text(value, "question")


class AnnouncementInput(BaseModel):
    title: str = Field(min_length=1, max_length=40)
    body: str = Field(min_length=1, max_length=200)

    @field_validator("title", "body")
    @classmethod
    def nonempty(cls, value, info):
        return _validate_required_text(value, info.field_name)


class VoteInput(BaseModel):
    option: int = Field(ge=0, le=5)
    revision: str = Field(min_length=1, max_length=64)


class ActivityDetailV2Response(ActivityV2Response):
    weather: ActivityWeatherResponse
    host: dict
    announcement: Optional[dict] = None
    poll: Optional[dict] = None
    signup_notes: dict[int, str] = Field(default_factory=dict)
    waitlist_count: int = 0
    waitlist_position: Optional[int] = None
    checkin_radius_meters: int


class ActivityCreateV2Request(BaseModel):
    poll: Optional[PollInput] = None
    sub_items: list[ActivitySubItemInput] = Field(default_factory=list, max_length=4)
    model_config = ConfigDict(extra="forbid")

    name: str = Field(min_length=1, max_length=MAX_ACTIVITY_NAME_LENGTH)
    remark: str = Field(min_length=1, max_length=MAX_ACTIVITY_REMARK_LENGTH)
    max_participants: Optional[int] = Field(default=None, ge=3, le=999)
    start_time: datetime
    end_time: datetime
    signup_enabled: bool = Field(default=True)
    activity_cover_id: str = Field(min_length=1, max_length=96)
    location_name: str = Field(default="", max_length=255)
    location_address: str = Field(default="", max_length=255)
    location_latitude: Optional[float] = None
    location_longitude: Optional[float] = None

    @field_validator("name", "remark", mode="before")
    @classmethod
    def validate_required_text(cls, value: object, info) -> object:
        return _validate_required_text(value, info.field_name)

    @field_validator("activity_cover_id")
    @classmethod
    def validate_cover(cls, value: str) -> str:
        return require_activity_cover_id(value)

    @field_validator("start_time", "end_time", mode="after")
    @classmethod
    def normalize_timezones(cls, value):
        return to_app_naive(value)

    @field_validator("end_time")
    @classmethod
    def validate_end_time(cls, value: datetime, info) -> datetime:
        start_time = info.data.get("start_time")
        if start_time and value <= start_time:
            raise ValueError("end_time must be later than start_time")
        return value


class ActivityUpdateV2Request(BaseModel):
    poll: Optional[PollInput] = None
    sub_items: list[ActivitySubItemInput] = Field(default_factory=list, max_length=4)
    model_config = ConfigDict(extra="forbid")

    name: Optional[str] = Field(default=None, min_length=1, max_length=MAX_ACTIVITY_NAME_LENGTH)
    remark: Optional[str] = Field(default=None, min_length=1, max_length=MAX_ACTIVITY_REMARK_LENGTH)
    max_participants: Optional[int] = Field(default=None, ge=3, le=999)
    start_time: Optional[datetime] = None
    end_time: Optional[datetime] = None
    signup_enabled: Optional[bool] = None
    activity_cover_id: Optional[str] = Field(default=None, min_length=1, max_length=96)
    location_name: Optional[str] = Field(default=None, max_length=255)
    location_address: Optional[str] = Field(default=None, max_length=255)
    location_latitude: Optional[float] = None
    location_longitude: Optional[float] = None

    @field_validator("start_time", "end_time", "signup_enabled", "location_name", "location_address", mode="before")
    @classmethod
    def reject_explicit_null(cls, value, info):
        if value is None:
            raise ValueError(f"{info.field_name} cannot be cleared")
        return value

    @field_validator("start_time", "end_time", mode="after")
    @classmethod
    def normalize_timezones(cls, value):
        return to_app_naive(value)

    @field_validator("name", "remark", mode="before")
    @classmethod
    def validate_required_text(cls, value: object, info) -> object:
        return _validate_required_text(value, info.field_name)

    @field_validator("activity_cover_id", mode="before")
    @classmethod
    def validate_cover(cls, value: object) -> str:
        if value is None:
            raise ValueError("activity_cover_id cannot be cleared")
        return require_activity_cover_id(str(value))
