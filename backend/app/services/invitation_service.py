"""Invitation-only activity fields. Mutations run under the parent activity lock."""

from datetime import datetime
from uuid import uuid4

from sqlalchemy import select

from app.core.exceptions import ConflictError, PermissionDeniedError, ValidationAppError
from app.models import User
from app.models.activity import ActivityWaiter
from app.utils.activity_status import TERMINAL_ACTIVITY_STATUSES
from app.utils.app_time import app_now, to_app_naive


def validate_schedule(activity):
    for project in activity.sub_items:
        if activity.max_participants is not None and project.max_participants > activity.max_participants:
            raise ValidationAppError("子项目名额不能超过活动人数上限")
        start, end = project.start_time, project.end_time
        if start is None and end is None:
            continue
        if not start or not end or not (activity.start_time <= start < end <= activity.end_time):
            raise ValidationAppError("子项目的起止时间须在活动时间内")
    if activity.poll and datetime.fromisoformat(activity.poll["deadline"]) > activity.end_time:
        raise ValidationAppError("投票截止时间不能晚于活动结束时间")


def configure_poll(activity, poll):
    if activity.poll and (datetime.fromisoformat(activity.poll["deadline"]) <= app_now()
                          or any(p.poll_choice is not None for p in activity.participants)):
        raise ConflictError("已有投票或投票已截止，不能修改")
    if not poll:
        activity.poll = None
        return
    deadline = to_app_naive(poll["deadline"])
    if not app_now() < deadline <= activity.end_time:
        raise ValidationAppError("请确认投票截止时间")
    activity.poll = {**poll, "deadline": deadline.isoformat(), "revision": uuid4().hex}


def poll_closed(activity):
    return (activity.status in TERMINAL_ACTIVITY_STATUSES or
            app_now() >= datetime.fromisoformat(activity.poll["deadline"]))


def vote(activity, user, payload):
    if not activity.poll or activity.poll["revision"] != payload.revision or poll_closed(activity):
        raise ConflictError("投票已变更或截止，请刷新")
    if payload.option >= len(activity.poll["options"]):
        raise ValidationAppError("投票选项无效")
    participant = next((p for p in activity.participants if p.user_id == user.id), None)
    if not participant:
        raise PermissionDeniedError("限已报名成员投票")
    if participant.poll_choice is not None:
        raise ConflictError("你已参与投票")
    participant.poll_choice = payload.option


def waiters(db, activity, *, lock=False):
    stmt = select(ActivityWaiter).where(ActivityWaiter.activity_id == activity.id).order_by(ActivityWaiter.id)
    return list(db.scalars(stmt.with_for_update() if lock else stmt))


def set_waiting(db, activity, user, join):
    queue = waiters(db, activity, lock=True)
    row = next((q for q in queue if q.user_id == user.id), None)
    if not join:
        if row:
            db.delete(row)
        return
    if (not activity.signup_enabled or activity.status in TERMINAL_ACTIVITY_STATUSES
            or app_now() >= activity.start_time or any(p.user_id == user.id for p in activity.participants)):
        raise ValidationAppError("当前无法加入候补")
    if row:
        return
    if not activity.max_participants or len(activity.participants) + len(queue) < activity.max_participants:
        raise ConflictError("仍有余位，请直接报名")
    db.add(ActivityWaiter(activity_id=activity.id, user_id=user.id))


def reserve_turn(db, activity, user):
    queue = waiters(db, activity, lock=True)
    row = next((q for q in queue if q.user_id == user.id), None)
    ahead = queue.index(row) if row else len(queue)
    if activity.max_participants and len(activity.participants) + ahead >= activity.max_participants:
        raise ConflictError("剩余名额已预留给候补成员")
    if row:
        db.delete(row)


def counts_for(activity):
    if "final_counts" in activity.poll:
        return activity.poll["final_counts"]
    counts = [0] * len(activity.poll["options"])
    for participant in activity.participants:
        if participant.poll_choice is not None:
            counts[participant.poll_choice] += 1
    return counts


def preserve_closed_poll(activity):
    # A later roster change must not rewrite a completed ballot.
    if activity.poll and poll_closed(activity) and "final_counts" not in activity.poll:
        activity.poll = {**activity.poll, "final_counts": counts_for(activity)}


def details(db, activity, user):
    host = db.get(User, activity.created_by)
    queue = waiters(db, activity)
    result = {
        "host": {"name": host.nickname, "avatar_url": host.avatar_url},
        "announcement": activity.announcement,
        "waitlist_count": len(queue),
        "waitlist_position": next((i for i, q in enumerate(queue, 1) if user and q.user_id == user.id), None),
    }
    if user:
        manager = user.role == "admin" or user.id == activity.created_by
        result["signup_notes"] = {p.id: p.signup_note for p in activity.participants
                                  if p.signup_note and (manager or p.user_id == user.id)}
    if activity.poll:
        mine = next((p.poll_choice for p in activity.participants if user and p.user_id == user.id), None)
        poll = {k: v for k, v in activity.poll.items() if k != "final_counts"}
        result["poll"] = {**poll, "counts": counts_for(activity), "choice": mine, "closed": poll_closed(activity)}
    return result
