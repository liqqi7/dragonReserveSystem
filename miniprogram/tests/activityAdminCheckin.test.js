const test = require("node:test");
const assert = require("node:assert/strict");
const service = require("../services/activity");

function roster(t) {
  const writes = [], messages = [];
  const app = { globalData: { userRole: "admin", userId: "8" } };
  let page;
  global.getApp = () => app;
  global.Page = definition => { page = definition; };
  global.wx = {
    getStorageSync: () => "",
    showToast: ({ title }) => messages.push(title)
  };
  const file = require.resolve("../pages/activity_detail/activity_detail");
  t.after(() => {
    delete require.cache[file];
    delete global.wx;
    delete global.Page;
    delete global.getApp;
  });
  require(file);
  page.setData = (patch, callback) => { Object.assign(page.data, patch); callback?.(); };
  page.loadAlbum = () => {};
  page.setData({ activityId: "73", loading: false });
  page.syncUser();
  const raw = {
    id: 73, name: "球局", start_time: "2025-01-02T12:00:00", end_time: "2025-01-02T14:00:00",
    participants: [
      { id: 24, user_id: 8, display_nickname: "小甲" },
      { id: 31, user_id: 9, display_nickname: "小乙" },
      { id: 19, user_id: 7, display_nickname: "小丙", checked_in_at: "2025-01-02T12:00:00" }
    ]
  };
  const state = { raw, writes, messages, page, reads: 0 };
  t.mock.method(service, "getActivity", async () => {
    state.reads++;
    if (state.readError) throw state.readError;
    return structuredClone(raw);
  });
  for (const [method, check] of [["adminCheckinParticipant", true], ["adminCancelCheckinParticipant", false]]) {
    t.mock.method(service, method, async (id, participantId) => {
      writes.push([method, id, participantId]);
      if (state.writeError) throw state.writeError;
      raw.participants.find(p => p.id === participantId).checked_in_at = check ? "2025-01-02T13:00:00" : null;
    });
  }
  page.applyActivity(require("../utils/activityEnrich").enrichSingleActivity(raw, "8"));
  page.setData({ sheet: "people" });
  state.tap = (action = "check", id = 24, index = page.data.participantDrawerList.findIndex(p => p.id === id)) =>
    page.personAction({ currentTarget: { dataset: { action, index, id } } });
  return state;
}

test("an ended roster confirms the selected signup, ignores double taps and recomputes attendance on undo", async t => {
  const { page, writes, tap } = roster(t);
  tap();
  assert.equal(page.data.confirmation.person.name, "小甲");
  await Promise.all([page.answer(), page.answer()]);
  assert.deepEqual(writes, [["adminCheckinParticipant", "73", 24]]);
  assert.equal(page.data.sheet, "people");
  assert.equal(page.data.activity.checkinCount, 2);
  assert.equal(page.data.activity.hasCheckedIn, true);
  assert.equal(page.data.invite.attendance, 67);
  assert.equal(page.data.participantDrawerList[0].groupLabel, "已签到 · 2 人");
  tap("undo");
  await page.answer();
  assert.deepEqual(writes[1], ["adminCancelCheckinParticipant", "73", 24]);
  assert.equal(page.data.activity.checkinCount, 1);
  assert.equal(page.data.invite.attendance, 33);
  assert.equal(page.data.participantDrawerList[1].groupLabel, "未签到 · 2 人");
});

test("a queued tap still targets the original signup when a refresh reorders the list", async t => {
  const { page, tap, writes } = roster(t);
  const oldIndex = page.data.participantDrawerList.findIndex(row => row.id === 24);
  page.data.participantDrawerList.reverse();
  tap("check", 24, oldIndex);
  assert.equal(page.data.confirmation.person.name, "小甲");
  await page.answer();
  assert.equal(writes[0][2], 24);
});

test("a concurrent check-in refreshes the stale row instead of leaving a repeatable confirmation", async t => {
  const state = roster(t);
  state.tap();
  state.raw.participants[0].checked_in_at = "2025-01-02T12:05:00";
  state.writeError = { statusCode: 409, message: "你已完成签到" };
  await state.page.answer();
  assert.equal(state.page.data.sheet, "people");
  assert.equal(state.page.data.activity.checkinCount, 2);
  assert.equal(state.page.data.busy, false);
  await state.page.answer();
  assert.equal(state.writes.length, 1);
});

test("after a successful write and failed read, retry only reloads the roster", async t => {
  const state = roster(t);
  state.tap();
  state.readError = Error("网络异常");
  await state.page.answer();
  assert.equal(state.page.data.sheet, "people");
  state.tap();
  assert.equal(state.page.data.sheet, "people", "must not offer another write while stale");
  assert.match(state.page.data.rosterError, /补签成功/);
  assert.equal(state.reads, 2);
  state.readError = null;
  await state.page.openParticipantsDrawer();
  assert.equal(state.page.data.activity.checkinCount, 2);
  assert.equal(state.page.data.rosterError, "");
  assert.equal(state.writes.length, 1);
});

test("only admins may confirm, including after a role change", async t => {
  const { page, tap, writes } = roster(t);
  page.data.isAdmin = false;
  tap();
  assert.equal(page.data.sheet, "people");
  page.data.isAdmin = true;
  tap();
  page.data.isAdmin = false;
  await page.answer();
  assert.equal(page.data.sheet, "people");
  assert.equal(writes.length, 0);
});

test("a lost response after the server committed triggers a read, never an automatic second write", async t => {
  const state = roster(t);
  state.tap();
  state.raw.participants[0].checked_in_at = "2025-01-02T12:05:00";
  state.writeError = { statusCode: 0, message: "网络异常" };
  await state.page.answer();
  assert.equal(state.page.data.sheet, "people");
  assert.equal(state.page.data.activity.checkinCount, 2);
  assert.equal(state.writes.length, 1);
});

test("failed and forbidden requests cannot silently report a successful check-in", async t => {
  const state = roster(t);
  state.tap();
  state.writeError = { statusCode: 403, message: "无权限" };
  await state.page.answer();
  assert.equal(state.messages.at(-1), "无权限");
  assert.equal(state.page.data.activity.checkinCount, 1);
  assert.equal(state.page.data.busy, false);
});

test("ongoing check-in and withdrawal do not reopen a dismissed confirmation", async t => {
  const {page, raw, tap, writes} = roster(t);
  raw.start_time = new Date(Date.now() - 3600000).toISOString();
  raw.end_time = new Date(Date.now() + 3600000).toISOString();
  await page.refreshDetail({silent:true});
  assert.equal(page.data.activity.status, "进行中");
  tap();
  const submitted = page.answer();
  page.closeSheet();
  await submitted;
  assert.equal(page.data.sheet, "");
  assert.equal(page.data.activity.checkinCount, 2);
  await page.openParticipantsDrawer();
  tap("undo");
  await page.answer();
  assert.equal(page.data.activity.checkinCount, 1);
  assert.equal(writes.length, 2);
});

test("a stale first detail response after success is rechecked without resubmitting", async t => {
  const state = roster(t);
  const previous = structuredClone(state.raw);
  service.getActivity.mock.mockImplementationOnce(async () => previous);
  state.tap();
  await state.page.answer();
  assert.equal(state.writes.length, 1);
  assert.equal(state.page.data.activity.checkinCount, 2);
  assert.equal(state.page.data.invite.attendance, 67);
});

test("reopening the roster sees a check-in performed on a different device", async t => {
  const {page, raw} = roster(t);
  page.loadAlbum = () => assert.fail("roster refresh must not reload the album");
  page.loadLocationDistance = () => assert.fail("roster refresh must not request location again");
  page.closeSheet();
  raw.participants[1].checked_in_at = "2025-01-02T12:05:00";
  await page.openParticipantsDrawer();
  assert.equal(page.data.activity.checkinCount, 2);
  assert.equal(page.data.invite.attendance, 67);
  assert.equal(page.data.participantDrawerList[0].id, 31);
});

test("rankings requested after a correction never reuse pre-correction reads", async t => {
  const state = roster(t);
  const stats = require("../services/stats");
  const requests = [];
  global.wx.request = opts => requests.push(opts);
  const read = () => [stats.getActivityRanking(), stats.getPigeonRanking()];
  const before = read();
  state.tap();
  await state.page.answer();
  const after = read();
  requests.forEach((req, i) => req.success({ statusCode: 200, data: i < 2 ? "old" : "fresh" }));
  assert.deepEqual(await Promise.all(before), ["old", "old"]);
  assert.deepEqual(await Promise.all(after), ["fresh", "fresh"]);
});

test("a temporary failure on the first read recovers without repeating the write", async t => {
  const state = roster(t);
  service.getActivity.mock.mockImplementationOnce(async () => { throw Error("网络异常"); });
  state.tap();
  await state.page.answer();
  assert.equal(state.writes.length, 1);
  assert.equal(state.page.data.activity.checkinCount, 2);
  assert.equal(state.page.data.rosterError, "");
});

test("late responses from opening the drawer cannot overwrite a newer check-in", async t => {
  const state = roster(t);
  const previous = structuredClone(state.raw);
  let finish;
  service.getActivity.mock.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  const first = state.page.openParticipantsDrawer();
  state.tap();
  await state.page.answer();
  finish(previous);
  await first;
  assert.equal(state.page.data.activity.checkinCount, 2);
  assert.equal(state.page.data.invite.attendance, 67);
  assert.equal(state.page.data.participantDrawerList[0].id, 24);
});
