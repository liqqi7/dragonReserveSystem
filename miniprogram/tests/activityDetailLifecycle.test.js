const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { enrichSingleActivity } = require("../utils/activityEnrich");
const activityForm = require("../utils/activityForm");

function createEditFlow() {
  const calls = [], emitted = [], listeners = new Map();
  let navigation, detailPage, editPage;
  let raw = {
    id: "activity-1", name: "Original", remark: "Remark", created_by: "user-1",
    status: "未开始", start_time: "2030-01-01T12:00:00", end_time: "2030-01-01T14:00:00",
    participants: [], sub_items: [], location_latitude: null, location_longitude: null
  };
  const service = {
    getActivity() { calls.push("GET"); return Promise.resolve(raw); },
    updateActivity() { calls.push("PATCH"); raw = { ...raw, name: "Updated" }; return Promise.resolve(raw); },
    cancelActivity() { calls.push("CANCEL"); raw = { ...raw, status: "已取消" }; return Promise.resolve(raw); }
  };
  const app = { globalData: { userId: "user-1", userRole: "admin", accessToken: "token", isAuthenticated: true } };
  const channel = {
    on(name, callback) { listeners.set(name, callback); },
    emit(name, payload) { emitted.push(name); listeners.get(name)?.(payload); }
  };
  const wx = {
    getStorageSync: () => "",
    showToast() {},
    showModal: options => options.success({ confirm: true }),
    navigateTo: options => { navigation = options; },
    navigateBack() { editPage.onUnload(); detailPage.onShow(); }
  };
  function loadPage(name) {
    const filename = path.join(__dirname, `../pages/${name}/${name}.js`);
    let definition;
    vm.runInNewContext(fs.readFileSync(filename, "utf8"), {
      Page: value => { definition = value; },
      getApp: () => app,
      wx, console, setTimeout, clearTimeout,
      require: name => {
        if (name === "./inviteActions" || name === "../../utils/inviteEditor") {
          const shared = path.resolve(path.dirname(filename),name + ".js");
          const module = {exports:{}};
          vm.runInNewContext(fs.readFileSync(shared,"utf8"), {
            module, wx, require: id => id === "../../services/activity" ? service : require(path.resolve(path.dirname(shared),id))
          });
          return module.exports;
        }
        if (name === "../../services/activity") return service;
        if (name === "../../utils/activityForm") return { ...activityForm, validateActivityForm: () => ({ ok: true }) };
        return require(path.resolve(path.dirname(filename), name));
      }
    });
    return {
      ...definition,
      data: structuredClone(definition.data),
      setData(patch, callback) { Object.assign(this.data, patch); if (callback) callback(); },
      getOpenerEventChannel: () => channel,
      updateRemarkOverflow() {}
    };
  }
  detailPage = loadPage("activity_detail");
  detailPage.data.activityId = raw.id;
  detailPage.data.loading = false;
  detailPage._hasShownOnce = true;
  detailPage.syncUser();
  detailPage.applyActivity(enrichSingleActivity(raw, "user-1"));
  detailPage.openAdminEdit();
  detailPage.onHide();
  editPage = loadPage("activity_edit");
  editPage.onLoad({ id: raw.id });
  navigation.success({ eventChannel: channel });
  editPage.onReady();
  return { detailPage, editPage, calls, emitted };
}

test("saving the editor returns to one detail refresh after the opener prefill", async () => {
  const { detailPage, editPage, calls, emitted } = createEditFlow();
  assert.deepEqual(calls, [], "prefilled edit entry does not fetch an unused detail");
  assert.equal(editPage.data.form.name, "Original");
  editPage.saveActivity();
  await new Promise(setImmediate);
  assert.deepEqual(calls, ["PATCH", "GET"]);
  assert.deepEqual(emitted, ["initActivityEdit"]);
  assert.equal(detailPage.data.activity.name, "Updated");
});

test("cancelling from management refreshes the active detail without re-entering edit", async () => {
  const { detailPage, editPage, calls } = createEditFlow();
  editPage.editorBack();
  await new Promise(setImmediate);
  detailPage.manageAction({currentTarget:{dataset:{action:"cancel"}}});
  assert.equal(detailPage.data.sheet,"confirm");
  assert.deepEqual(calls,["GET"]);
  await detailPage.answer();
  assert.deepEqual(calls,["GET","CANCEL","GET"]);
  assert.equal(detailPage.data.activity.status,"已取消");
});

test("an unchanged edit returns through the same single-refresh lifecycle", async () => {
  const { detailPage, editPage, calls } = createEditFlow();
  editPage.onBack();
  await new Promise(setImmediate);
  assert.deepEqual(calls, ["GET"]);
  assert.equal(detailPage.data.activity.name, "Original");
});

test("only the ended roster groups attendance while keeping member actions in display order", () => {
  const {detailPage: p} = createEditFlow();
  const participants = [1, 2, 3, 4].map(id => ({
    id, userId: String(id), name: String(id), signedUpAtMs: id, checkedInAt: id % 2 ? "16:30" : ""
  }));
  p.loadAlbum = () => {};
  for (const status of ["进行中","已结束"]) {
    p.applyActivity({...p.data.activity, status, participants, checkinCount: 2});
    const rows = p.data.participantDrawerList;
    assert.deepEqual(Array.from(rows, r => r.id), status === "已结束" ? [3, 1, 4, 2] : [4, 3, 2, 1]);
    assert.deepEqual(Array.from(rows, r => r.groupLabel).filter(Boolean),
      status === "已结束" ? ["已签到 · 2 人", "未签到 · 2 人"] : []);
  }
});
