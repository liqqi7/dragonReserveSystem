const test = require("node:test");
const assert = require("node:assert/strict");
const vm = require("node:vm");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const { execFileSync } = require("node:child_process");

function fixture(storage = new Map(), api = {}) {
  let page;
  const wx = {
    ...api,
    getStorageSync: key => storage.get(key),
    setStorageSync: (key, value) => storage.set(key, value)
  };
  const app = { globalData: {} };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, "../pages/activity_list/activity_list.js"), "utf8"), {
    Page: config => { page = config; }, getApp: () => app, wx,
    require: name => name.endsWith("/homePalette") ? require("../utils/homePalette") : {}
  });
  page.data.myUserId = "member";
  page.setData = (patch, cb) => { Object.assign(page.data, patch); cb?.(); };
  page.choose = group => page.chooseHomeGroup({currentTarget:{dataset:{group}}});
  return page;
}

test("dismissal and reselecting do not consume the hint, switching persists per account", () => {
  const storage = new Map();
  const p = fixture(storage);
  p.openHomeGroups();
  assert.equal(p.data.homeSheet, "groups");
  p.closeHomeSheet();
  p.choose("joined");
  assert.equal(p.data.homeGuide, true);
  assert.equal(storage.size, 0);
  p.choose("accepting");
  assert.equal(p.data.homeGuide, false);
  assert.equal(p.data.homeGroup, "accepting");
  const next = fixture(storage);
  assert.equal(next._readHomeGuide("member"), false);
  assert.equal(next._readHomeGuide("guest"), true);
  next.data.homeGroup = "accepting";
  next.choose("joined");
  assert.equal(next.data.homeGuide, false);
});

test("group changes preserve focus, including empty groups and switching back from history", () => {
  const p = fixture();
  p.data.focusedCardIndex.joined = 2;
  p.choose("ended");
  assert.equal(p.data.homeListMode, true);
  p.choose("bogus");
  assert.equal(p.data.homeGroup, "ended");
  p.choose("joined");
  assert.equal(p.data.homeListMode, false);
  p.toggleHomeView(); p.toggleHomeView();
  assert.equal(p.data.focusedCardIndex.joined, 2);
  assert.equal(p.data.homeGuide, true);
});

test("participant sheet only exposes public roster fields and clears on dismissal", () => {
  const p = fixture();
  p._activityList = [{_id:1, participants:[{id:5, name:"阿禾", avatarUrl:"photo", note:"private"}]}];
  p.showHomePeople({currentTarget:{dataset:{id:"1"}}});
  assert.equal(p.data.homeSheet, "people");
  assert.equal(p.data.homePeople[0].name, "阿禾");
  assert.equal("note" in p.data.homePeople[0], false);
  p.closeHomeSheet();
  assert.equal(p.data.homePeople.length, 0);
});

test("compiled home switches the hero, guidance, empty state, list and category sheet", {
  skip: !process.env.WCC_BIN && "Set WCC_BIN to compile the WeChat view"
}, () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "home-"));
  try {
    const output = path.join(tmp, "view.js");
    const file = "pages/activity_list/activity_list.wxml";
    execFileSync(process.env.WCC_BIN, ["-o", output, file], {cwd:path.join(__dirname, "..")});
    const ctx = vm.createContext({window:{}, console});
    vm.runInContext(fs.readFileSync(output, "utf8"), ctx);
    const render = ctx.$gwx(file);
    const p = fixture();
    const html = () => JSON.stringify(render(vm.runInContext("(" + JSON.stringify(p.data) + ")",ctx)));
    p.data.homeListLoading = false;
    assert.match(html(), /还没有参与的活动/);
    assert.match(html(), /点这里切换到「可报名」/);
    p.data.homeGroup = "accepting";
    assert.match(html(), /点这里切换到「我参与的」/);
    p.openHomeGroups();
    assert.match(html(), /活动分类/);
    const card = {_id:"a",name:"日落桨板局",homeWash:"testWash",homeFaces:[{id:1,src:"face"}],homeTime:"周六 16:30",_homeSlotEntered:true,_homeMediaReady:true};
    p.data.groupedActivities.joined = [card];
    p.data.groupSectionVisibility.joined = true;
    p.choose("joined");
    assert.doesNotMatch(html(), /点这里切换到/);
    assert.match(html(), /testWash/);
    assert.match(html(), /日落桨板局/);
    assert.match(html(), /周六 16:30/);
    p.data.groupedActivities.joined.push({...card, _id:"b",homeWash:"nextWash"});
    const washes = () => html().match(/(?:test|next|last)Wash/g);
    assert.deepEqual(washes(), ["testWash","nextWash"]);
    p.data.groupedActivities.joined.push({...card, _id:"c",homeWash:"lastWash"});
    assert.deepEqual(washes(), ["testWash","lastWash","nextWash"]);
    p.data.focusedCardIndex.joined = 2;
    assert.deepEqual(washes(), ["lastWash","nextWash","testWash"]);
    p.toggleHomeView();
    assert.match(html(), /invite-row/);
    assert.doesNotMatch(html(), /qaInvitationSwiper/);
  } finally { fs.rmSync(tmp,{recursive:true,force:true}); }
});

test("home swipe blends in both directions and clears on cancellation or group switch", () => {
  const p = fixture(new Map(), {
    worklet: {shared: value => ({value})},
    getWindowInfo: () => ({windowWidth: 390})
  });
  const styles = {};
  p.applyAnimatedStyle = (key, fn) => { styles[key] = fn; };
  p._bindHomeWash();
  const opacity = () => ["#home-previous", "#home-next"].map(key => styles[key]().opacity);
  const gesture = dx => ({detail: {dx}});
  p.onWashStart(gesture(330));
  p.onWashUpdate(gesture(495));
  assert.ok(Math.abs(opacity()[1] - .5) < .001);
  p.onWashUpdate(gesture(-100));
  assert.deepEqual(opacity(), [1,0]);
  p.onWashEnd();
  assert.deepEqual(opacity(), [0,0]);
  p.onWashStart(gesture(0));
  p.onWashUpdate(gesture(165));
  p.choose("accepting");
  p.onWashUpdate(gesture(330));
  assert.deepEqual(opacity(), [0,0]);
});
