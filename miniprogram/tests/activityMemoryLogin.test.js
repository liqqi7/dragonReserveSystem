const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

// Use the real login service, app role mapping and detail handlers. Stub only the
// WeChat runtime and transport so first-time accounts actually get guest status.
function flow(role = "guest") {
  let app, page;
  const storage = new Map(), routes = [], toasts = [], logins = [];
  const wx = {
    login(opts) { logins.push(opts); },
    getStorageSync: key => storage.get(key),
    setStorageSync: (key, value) => storage.set(key, value),
    removeStorageSync: key => storage.delete(key),
    showLoading() {}, hideLoading() {},
    showToast({ title }) { toasts.push(title); },
    navigateTo(opts) { routes.push(opts); },
    switchTab(opts) { routes.push(opts); }
  };
  const user = { id: 9, role, nickname: "微信用户" };
  const mocks = {
    "./request": { request: async () => ({ access_token: "test" }) },
    "./user": { getMe: async () => user },
    "./logger": { createTraceId: () => "test", logPageError() {} }
  };
  function load(file) {
    const filename = path.join(__dirname, "..", file);
    const module = { exports: {} };
    vm.runInNewContext(fs.readFileSync(filename, "utf8"), {
      module, wx, setTimeout, clearTimeout, getApp: () => app,
      App: definition => { app = definition; },
      Page: definition => { page = definition; },
      require: name => mocks[name] || require(path.resolve(path.dirname(filename), name))
    }, { filename });
    return module.exports;
  }
  mocks["../../services/auth"] = mocks["./services/auth"] = load("services/auth.js");
  load("app.js");
  mocks["./inviteActions"] = load("pages/activity_detail/inviteActions.js");
  load("pages/activity_detail/activity_detail.js");
  page.setData = (patch, callback) => { Object.assign(page.data, patch); callback?.(); };
  page.setData({ activityId: "42", activity: { _id: "42", status: "已结束", name: "龙城羽毛球" } });
  async function finish(fail = false) {
    await new Promise(setImmediate);
    const last = logins.at(-1);
    if (fail) last.fail({ errMsg: "登录超时" });
    else last.success({ code: "test-code" });
    await new Promise(setImmediate);
  }
  function openProfile() {
    load("pages/profile/profile.js");
    const profile = page;
    profile.setData = patch => Object.assign(profile.data, patch);
    app.ensureUserReady = callback => callback();
    profile.onShow();
    return profile.data;
  }
  return { app, page, user, routes, toasts, logins, finish, openProfile };
}

test("first WeChat login from ended activity leads to permission, never the same login sheet", async () => {
  const { page, app, routes, logins, finish, openProfile } = flow();
  page.postMoment();
  assert.equal(page.data.confirmation.label, "微信登录");
  page.answer();
  await finish();
  assert.equal(app.globalData.userRole, "guest");
  assert.equal(app.globalData.accessToken, "test");
  assert.equal(page.data.sheet, "confirm");
  assert.equal(page.data.confirmation.label, "去获取权限");
  assert.equal(routes.length, 0);
  page.closeSheet();
  page.postMoment();
  page.answer();
  assert.equal(logins.length, 1);
  assert.equal(routes[0].url, "/pages/profile/profile");
  assert.equal(app.globalData.pendingCreateAccessAction, "permission");
  routes[0].fail();
  assert.equal(app.globalData.pendingCreateAccessAction, "");
  page.answer();
  const profile = openProfile();
  assert.ok(profile.hasUser && profile.isGuest && profile.showPermissionModal);
  assert.equal(app.globalData.pendingCreateAccessAction, "");
});

for (const role of ["user", "admin"]) {
  test(role + " logs in once and resumes the exact activity submission", async () => {
    const { page, routes, logins, finish } = flow(role);
    page.postMoment();
    page.answer();
    page.answer();
    assert.equal(page.data.busy, true);
    await finish();
    assert.equal(logins.length, 1);
    assert.deepEqual(routes.map(r => r.url), ["/pages/memory_create/memory_create?activity_id=42"]);
    assert.equal(page.data.sheet, "");
    assert.equal(page.data.busy, false);
  });
}

test("failed login offers a retry and leaving before resolution cancels navigation", async () => {
  const { page, routes, toasts, finish } = flow("user");
  page.postMoment();
  page.answer();
  await finish(true);
  assert.match(toasts[0], /超时/);
  assert.equal(page.data.sheet, "confirm");
  assert.equal(page.data.busy, false);
  page.answer();
  page._detailUnloaded = true;
  await finish();
  assert.equal(routes.length, 0);
});

test("a logged-in guest can return without another login and a promoted member can post", () => {
  const { app, page, user, logins, routes, toasts } = flow();
  app.applyCurrentUser(user, "test");
  page.postMoment();
  assert.equal(page.data.confirmation.label, "去获取权限");
  page.closeSheet();
  app.applyCurrentUser({ ...user, role: "user" });
  page.postMoment();
  assert.equal(logins.length, 0);
  assert.equal(routes.length, 1);
  routes[0].fail();
  assert.match(toasts[0], /重试/);
});

test("signup login still refreshes and resumes signup, not memory submission", async () => {
  const { page, finish, routes } = flow("user");
  const events = [];
  page.data.activity.status = "未开始";
  page.refreshDetail = async () => events.push("refresh");
  page.directSignup = activity => events.push(activity._id);
  page.ask("login");
  const result = page.answer();
  await finish();
  await result;
  assert.deepEqual(events, ["refresh", "42"]);
  assert.equal(routes.length, 0);
});
