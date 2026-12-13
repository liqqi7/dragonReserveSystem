from datetime import timedelta

import pytest
from sqlalchemy import event, select
from sqlalchemy.exc import OperationalError

from app.models import Activity, ActivityParticipant
from app.models.activity import ActivityParticipantSubItem
from app.services.activity_service import _app_now


def create(client, headers, **changes):
    start = _app_now() + timedelta(days=2)
    payload = dict(name="子项目测试", remark="说明" * 100, start_time=start.isoformat(),
                   end_time=(start + timedelta(hours=2)).isoformat(),
                   activity_cover_id="aleksey-rico-001", max_participants=16,
                   sub_items=[dict(name=" 桌游 ", max_participants=1),
                              dict(name="聚餐", max_participants=2)])
    payload.update(changes)
    return client.post("/api/v2/activities", headers=headers, json=payload)


def signup(client, headers, activity, ids):
    return client.post(f"/api/v2/activities/{activity['id']}/signup", headers=headers,
                       json={"sub_item_ids": ids})


def test_multi_signup_counts_and_whole_exit(client, admin_headers, user_headers, db_session):
    response = create(client, admin_headers)
    assert response.status_code == 201, response.text
    activity = response.json()
    assert activity["participants"] == []
    assert activity["sub_items"][0]["name"] == "桌游"
    ids = [item["id"] for item in activity["sub_items"]]
    response = signup(client, user_headers, activity, ids)
    assert response.status_code == 200, response.text
    assert set(response.json()["sub_item_ids"]) == set(ids)
    detail = client.get(f"/api/v2/activities/{activity['id']}", headers=user_headers).json()
    assert len(detail["participants"]) == 1
    assert all(item["current_participants"] == 1 and item["signed_up"] for item in detail["sub_items"])
    anonymous = client.get(f"/api/v2/activities/{activity['id']}").json()
    assert not any(item["signed_up"] for item in anonymous["sub_items"])
    pid = response.json()["participant_id"]
    response = client.delete(f"/api/v2/activities/{activity['id']}/participants/{pid}", headers=user_headers)
    assert response.status_code == 204
    assert db_session.scalars(select(ActivityParticipantSubItem)).all() == []
    assert signup(client, user_headers, activity, ids).status_code == 200


@pytest.mark.parametrize("selection", [[], [999999], ["duplicate"]])
def test_invalid_selection_is_atomic(client, admin_headers, user_headers, selection):
    activity = create(client, admin_headers).json()
    if selection == ["duplicate"]:
        selection = [activity["sub_items"][0]["id"]] * 2
    assert signup(client, user_headers, activity, selection).status_code == 422
    assert client.get(f"/api/v2/activities/{activity['id']}").json()["participants"] == []


@pytest.mark.parametrize(("deadlocks", "expected_status"), [(1, 200), (2, 409)])
def test_grouped_signup_retries_deadlock_once(client, admin_headers, user_headers, db_session, deadlocks, expected_status):
    activity = create(client, admin_headers).json()
    ids = [item["id"] for item in activity["sub_items"]]
    attempts = 0

    @event.listens_for(db_session, "after_flush")
    def simulate_deadlock(session, flush_context):
        nonlocal attempts
        if any(isinstance(row, ActivityParticipant) for row in session.new):
            attempts += 1
            if attempts <= deadlocks:
                raise OperationalError(None, None, RuntimeError(1213, "Deadlock found"))

    response = signup(client, user_headers, activity, ids)
    assert response.status_code == expected_status, response.text
    assert attempts == 2
    participant_ids = db_session.scalars(select(ActivityParticipant.id).where(
        ActivityParticipant.activity_id == activity["id"])).all()
    links = db_session.execute(select(ActivityParticipantSubItem.participant_id, ActivityParticipantSubItem.sub_item_id)
                               .where(ActivityParticipantSubItem.activity_id == activity["id"])).all()
    if expected_status == 200:
        assert participant_ids == [response.json()["participant_id"]]
        assert sorted(links) == [(participant_ids[0], item_id) for item_id in sorted(ids)]
    else:
        assert participant_ids == []
        assert links == []


def test_full_subitem_and_edit_guards(client, admin_headers, user_headers, second_user_headers):
    activity = create(client, admin_headers).json()
    ids = [item["id"] for item in activity["sub_items"]]
    assert signup(client, user_headers, activity, ids).status_code == 200
    assert signup(client, second_user_headers, activity, ids).status_code == 422
    assert signup(client, second_user_headers, activity, [ids[1]]).status_code == 200
    url = f"/api/v2/activities/{activity['id']}"
    assert client.patch(url, headers=admin_headers, json={"sub_items": []}).status_code == 422
    items = [dict(id=item["id"], name=item["name"], max_participants=1) for item in activity["sub_items"]]
    assert client.patch(url, headers=admin_headers, json={"sub_items": items}).status_code == 422
    assert client.patch(url, headers=admin_headers, json={"max_participants": 1}).status_code == 422


@pytest.mark.parametrize("items", [[dict(name=" ", max_participants=2)], [dict(name="项目", max_participants=2)] * 5])
def test_project_input_limits(client, admin_headers, items):
    assert create(client, admin_headers, sub_items=items).status_code == 422


def test_cross_activity_selection_and_edit(client, admin_headers, user_headers):
    first = create(client, admin_headers).json()
    second = create(client, admin_headers).json()
    foreign_id = second["sub_items"][0]["id"]
    assert signup(client, user_headers, first, [foreign_id]).status_code == 422
    assert client.patch(f"/api/v2/activities/{first['id']}", headers=admin_headers,
                        json={"sub_items": [dict(id=foreign_id, name="外部", max_participants=2)]}).status_code == 422


def test_signup_start_boundary(client, admin_headers, user_headers, second_user_headers, db_session, monkeypatch):
    activity = create(client, admin_headers).json()
    stored = db_session.get(Activity, activity["id"])
    now = _app_now()
    stored.start_time = now + timedelta(seconds=1)
    db_session.commit()
    monkeypatch.setattr("app.services.activity_service._app_now", lambda: now)
    assert signup(client, user_headers, activity, [activity["sub_items"][1]["id"]]).status_code == 200
    monkeypatch.setattr("app.services.activity_service._app_now", lambda: now + timedelta(seconds=1))
    assert signup(client, second_user_headers, activity, [activity["sub_items"][1]["id"]]).status_code == 422


def test_single_project_preserves_creator_signup(client, admin_headers):
    activity = create(client, admin_headers, sub_items=[]).json()
    assert len(activity["participants"]) == 1
    assert activity["sub_items"] == []


@pytest.mark.parametrize("name", ["项" * 15, "桌游Game123活动测试甲乙"])
def test_subitem_name_length_on_create_and_edit(client, admin_headers, name):
    response = create(client, admin_headers, sub_items=[dict(name=name, max_participants=4)])
    assert response.status_code == 201, response.text
    activity = response.json()
    assert activity["sub_items"][0]["name"] == name
    item = activity["sub_items"][0]
    url = f"/api/v2/activities/{activity['id']}"
    edited_name = "改" * 15
    response = client.patch(url, headers=admin_headers, json={"sub_items": [
        dict(id=item["id"], name=edited_name, max_participants=4)]})
    assert response.status_code == 200, response.text
    assert response.json()["sub_items"][0]["name"] == edited_name

    long_name = "项" * 16
    assert create(client, admin_headers, sub_items=[dict(name=long_name, max_participants=4)]).status_code == 422
    response = client.patch(url, headers=admin_headers, json={"sub_items": [
        dict(id=item["id"], name=long_name, max_participants=4)]})
    assert response.status_code == 422
    assert client.get(url).json()["sub_items"][0]["name"] == edited_name


def test_project_limit_tracks_effective_activity_limit(client, admin_headers):
    projects = [dict(name="晚餐", max_participants=8)]
    invalid = create(client, admin_headers, max_participants=3, sub_items=projects)
    assert invalid.status_code == 422
    assert "子项目名额不能超过活动人数上限" in invalid.text
    response = create(client, admin_headers, max_participants=8, sub_items=projects)
    assert response.status_code == 201
    activity = response.json()
    url = f"/api/v2/activities/{activity['id']}"
    item = dict(projects[0], id=activity["sub_items"][0]["id"])
    assert client.patch(url, headers=admin_headers, json={"max_participants": 3}).status_code == 422
    assert client.patch(url, headers=admin_headers, json={"sub_items": [dict(item, max_participants=9)]}).status_code == 422
    unchanged = client.get(url).json()
    assert unchanged["max_participants"] == unchanged["sub_items"][0]["max_participants"] == 8
    for limit in [9, None]:
        data = {"sub_items": [dict(item, max_participants=limit or 12)], "max_participants": limit}
        assert client.patch(url, headers=admin_headers, json=data).status_code == 200
