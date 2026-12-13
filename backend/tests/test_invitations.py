from datetime import timedelta

from app.models.activity import ActivitySubItem
from app.utils.app_time import app_now


def test_invitation_edits_vote_and_privacy(client, db_session, sample_activity, user_headers, admin_headers, second_user_headers):
    a = sample_activity
    db_session.add_all([ActivitySubItem(activity_id=a.id, name=name, max_participants=1) for name in ["桨板", "晚餐"]])
    db_session.commit()
    url = f"/api/v2/activities/{a.id}"
    poll = {"question": "晚餐", "options": ["火锅", "面"], "deadline": (app_now() + timedelta(hours=1)).isoformat()}
    assert client.patch(url, headers=admin_headers, json={"poll": poll}).status_code == 200
    notice = {"title": "集合", "body": "白旗处"}
    assert client.put(url + "/announcement", headers=user_headers, json=notice).status_code == 403
    assert client.put(url + "/announcement", headers=admin_headers, json=notice).status_code == 200
    public = client.get(url).json()
    assert public["announcement"]["body"] == "白旗处"
    ids = [x["id"] for x in public["sub_items"]]
    vote = {"revision": public["poll"]["revision"], "option": 0}
    assert client.post(url + "/vote", headers=user_headers, json=vote).status_code == 403
    assert client.post(url + "/signup", headers=user_headers, json={"sub_item_ids": ids, "note": "附言"}).status_code == 200
    assert client.get(url).json()["signup_notes"] == {}
    assert list(client.get(url, headers=admin_headers).json()["signup_notes"].values()) == ["附言"]
    assert client.post(url + "/vote", headers=user_headers, json=vote).status_code == 200
    assert client.post(url + "/vote", headers=user_headers, json=vote).status_code == 409
    assert client.get(url, headers=user_headers).json()["poll"]["choice"] == 0
    assert client.get(url).json()["poll"]["counts"] == [1, 0]
    assert client.patch(url, headers=admin_headers, json={"poll": poll}).status_code == 409
    assert client.patch(url + "/signup", headers=user_headers, json={"sub_item_ids": ids[:1]}).status_code == 200
    assert client.post(url + "/signup", headers=second_user_headers, json={"sub_item_ids": ids[1:]}).status_code == 200
    assert client.patch(url + "/signup", headers=user_headers, json={"sub_item_ids": ids[1:]}).status_code == 422
    assert [p["sub_item_ids"] for p in client.get(url).json()["participants"]] == [ids[:1], ids[1:]]


def test_waitlist_reserves_free_seat(client, db_session, signed_up_activity, user_headers, admin_headers, second_user_headers):
    a = signed_up_activity
    a.max_participants = 1
    db_session.commit()
    url = f"/api/v2/activities/{a.id}"
    assert client.put(url + "/waitlist", headers=second_user_headers).status_code == 204
    assert client.put(url + "/waitlist", headers=admin_headers).status_code == 204
    assert client.get(url, headers=admin_headers).json()["waitlist_position"] == 2
    assert client.get(url).json()["waitlist_position"] is None
    assert client.delete(f"{url}/participants/{a.participants[0].id}", headers=user_headers).status_code == 204
    assert client.post(url + "/signup", headers=admin_headers).status_code == 409
    assert client.post(url + "/signup", headers=second_user_headers).status_code == 200
    assert client.get(url, headers=admin_headers).json()["waitlist_position"] == 1
    assert client.delete(url + "/waitlist", headers=admin_headers).status_code == 204
    assert client.get(url).json()["waitlist_count"] == 0


def test_draft_owner_and_revision(client, admin_headers, user_headers):
    url = "/api/v2/activity-draft"
    first = client.put(url, headers=admin_headers, json={"name": "one"}).json()
    assert client.get(url, headers=user_headers).json() == {}
    client.put(url, headers=admin_headers, json={"name": "two"})
    assert client.delete(url + "/" + first["revision"], headers=admin_headers).status_code == 204
    assert client.get(url, headers=admin_headers).json()["form"]["name"] == "two"


def test_location_locked_after_checkin(client, db_session, signed_up_activity, admin_headers):
    a = signed_up_activity
    a.participants[0].checked_in_at = app_now()
    db_session.commit()
    url = f"/api/v2/activities/{a.id}"
    assert client.patch(url, headers=admin_headers, json={"location_name": "别处"}).status_code == 422
    assert client.patch(url, headers=admin_headers, json={"sub_items": []}).status_code == 200


def test_create_midnight_invite_with_project_schedule_and_quota(client, admin_headers):
    start = (app_now() + timedelta(days=4)).replace(hour=23, minute=45, second=0, microsecond=0)
    end = start + timedelta(hours=1)
    project = {"name": "观星", "start_time": start.isoformat(), "end_time": end.isoformat(), "max_participants": 25}
    payload = {
        "name": "星空夜", "remark": "山顶见", "activity_cover_id": "aleksey-rico-001",
        "max_participants": 128, "start_time": start.isoformat(), "end_time": end.isoformat(),
        "sub_items": [project],
        "poll": {"question": "饮料", "options": ["茶", "咖啡"], "deadline": start.isoformat()},
    }
    response = client.post("/api/v2/activities", headers=admin_headers, json=payload)
    assert response.status_code == 201, response.text
    url = f"/api/v2/activities/{response.json()['id']}"
    detail = client.get(url).json()
    assert detail["max_participants"] == 128
    assert detail["end_time"] == end.isoformat()
    assert detail["sub_items"][0]["end_time"] == end.isoformat()
    assert detail["sub_items"][0]["max_participants"] == 25
    assert detail["participants"] == []
    assert detail["poll"]["counts"] == [0, 0]
    assert client.patch(url, headers=admin_headers, json={"end_time": start.isoformat()}).status_code == 422
    assert client.patch(url, headers=admin_headers, json={"max_participants": 1000}).status_code == 422
    for value in [start - timedelta(minutes=1), end + timedelta(minutes=1)]:
        invalid = {**project, "id": detail["sub_items"][0]["id"], "end_time": value.isoformat()}
        assert client.patch(url, headers=admin_headers, json={"sub_items": [invalid]}).status_code == 422
    assert client.get(url).json()["sub_items"][0]["end_time"] == end.isoformat()


def test_closed_poll_keeps_result_when_voter_leaves(client, db_session, signed_up_activity, user_headers):
    a = signed_up_activity
    p = a.participants[0]
    p.poll_choice = 0
    a.poll = {"question": "饮料", "options": ["茶", "水"], "revision": "1",
              "deadline": (app_now() - timedelta(minutes=5)).isoformat()}
    db_session.commit()
    url = f"/api/v2/activities/{a.id}"
    assert client.post(url + "/vote", headers=user_headers, json={"option": 1, "revision": "1"}).status_code == 409
    assert client.delete(f"{url}/participants/{p.id}", headers=user_headers).status_code == 204
    result = client.get(url).json()["poll"]
    assert result["closed"] is True
    assert result["counts"] == [1, 0]
    assert "final_counts" not in result
