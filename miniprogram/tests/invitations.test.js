const test = require("node:test");
const assert = require("node:assert/strict");
const { invitation, theme, signupOptions } = require("../utils/invitation");
const { emptyCreateForm, buildActivityPayload } = require("../utils/activityForm");
const { copyForm } = require("../utils/inviteEditor");
const actions = require("../pages/activity_detail/inviteActions");
const service = require("../services/activity");
let creator, subitems;
global.Page = value => { creator = value; };
global.getApp = () => ({ globalData: {} });
global.Component = value => { subitems = value; };
require("../pages/activity_create/activity_create");
require("../components/activity-subitems-editor/index");
delete global.Page;
delete global.getApp;
delete global.Component;

const event = (dataset, detail) => ({ currentTarget: { dataset }, detail });
const activity = {
  _id: 9, name: "露营", status: "未开始", startTime: "2030-05-10T10:00:00",
  endTime: "2030-05-10T14:00:00", maxParticipants: 3, participants: [{ userId: 5, id: 22 }],
  subItems: [{ id: 3, name: "午餐", current_participants: 1, max_participants: 1,
    start_time: "2030-05-10T12:00:00", end_time: "2030-05-10T13:00:00" }]
};
function createPage() {
  return {
    ...creator, data: { ...creator.data, form: emptyCreateForm() },
    setData(patch) {
      for (const [key, value] of Object.entries(patch)) {
        if (key.startsWith("form.")) this.data.form[key.slice(5)] = value;
        else this.data[key] = value;
      }
    }
  };
}
function pick(page, target, dateValue, timeValue) {
  page.editTime(event({ target }));
  page.timeChosen({ detail: { dateValue, timeValue } });
}
test("creation follows the start by one hour across midnight and leap day, even after repeated changes", () => {
  const p = createPage();
  for (const [date, time, expected] of [
    ["2030-05-01", "13:07", "2030-05-01T14:07:00"],
    ["2032-02-28", "23:00", "2032-02-29T00:00:00"],
    ["2032-12-31", "23:57", "2033-01-01T00:57:00"]
  ]) {
    pick(p, "start", date, time);
    const payload = buildActivityPayload(p.data.form);
    assert.equal(payload.end_time, expected);
    assert.equal("endManuallySet" in payload, false);
    p.editTime(event({ target: "end" }));
    assert.equal(p.data.pickerValue, expected.slice(0,16).replace("T"," "));
    p.closePicker();
  }
});
test("manual end survives draft restore while valid, and cancelling an edit restores automatic timing", () => {
  const p = createPage();
  pick(p, "start", "2031-01-01", "14:00");
  p.editSection(event({ section: "time" }));
  pick(p, "end", "2031-01-01", "21:00");
  p.closeSheet();
  pick(p, "start", "2031-01-01", "15:00");
  assert.equal(p.data.form.endTime, "16:00");
  pick(p, "end", "2031-01-01", "21:00");
  p.data.draft = { form: structuredClone(p.data.form), revision: 2 };
  p.resumeDraft();
  pick(p, "start", "2031-01-01", "16:30");
  assert.equal(p.data.form.endTime, "21:00");
  pick(p, "start", "2031-01-01", "21:00");
  assert.equal(p.data.form.endTime, "22:00");
});
test("manual activity quota commits once, honours signups and preserves custom project counts", () => {
  const p = createPage(), f = p.data.form;
  f.subItems = [{max_participants: 9}, {max_participants:16, followsActivityCapacity:true}];
  p.data.minParticipants = 8;
  for (const value of ["", "1", "12", "128"]) {
    p.quotaInput({ detail: { value } });
    assert.equal(f.maxParticipants,16);
    assert.equal(f.subItems[0].max_participants,9);
  }
  p.commitQuota();
  assert.deepEqual(f.subItems.map(i => i.max_participants), [9,128]);
  for (const [value, expected] of [["",128], ["abc",128], ["2",8], ["999",999]]) {
    p.quotaInput({ detail: { value } });
    p.commitQuota();
    assert.equal(f.maxParticipants,expected);
  }
});
test("manual project quota respects the registered count, the total and a blank edit", () => {
  const c = { ...subitems.methods, data: {...subitems.data}, properties: { maxParticipants:18,
    items:[{...activity.subItems[0], current_participants:4, max_participants:6}] },
    setData(patch) { Object.assign(this.data,patch); }, emit(items) { this.properties.items = items; } };
  for (const [value, expected] of [["",6],["12",12],["1",4],["111",18]]) {
    c.countInput(event({ index:0 }, { value }));
    c.commitCount();
    assert.equal(c.properties.items[0].max_participants,expected);
    assert.equal(c.properties.items[0].start_time,activity.subItems[0].start_time);
  }
});
test("the artwork fades to an opaque colour before its edge, independent of page height", () => {
  const { readRules } = require("./helpers/readWxss");
  const rules = readRules(require.resolve("../styles/invitation.wxss"));
  const edge = 100 * parseFloat(rules[".inv-art"].height) / parseFloat(rules[".inv-shade"].height);
  assert.equal(edge, 50);
  const colors = require("../utils/inviteColors");
  assert.equal(Object.keys(colors).length,44);
  for (const id of [...Object.keys(colors), "retired-cover"]) {
    const { base, background } = theme(id);
    assert.doesNotMatch(background, /px/);
    const stops = [...background.matchAll(/(#[0-9A-F]{6}) (\d+)%/g)];
    assert.ok(Number(stops[0][2]) < edge, id);
    assert.ok(background.endsWith(base + " 100%)"));
    if (colors[id]) assert.deepEqual(stops.map(stop => stop[1]), colors[id]);
    let previous = 1;
    for (const [, color] of stops) {
      const channels = color.slice(1).match(/../g).map(hex => parseInt(hex, 16) / 255);
      const linear = channels.map(v => v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4);
      const luminance = linear[0] * .2126 + linear[1] * .7152 + linear[2] * .0722;
      assert.ok(luminance < previous && 1.05 / (luminance + .05) >= 4.5, id);
      previous = luminance;
    }
  }
});
test("status text follows the gallery, invitation, draft restore and hidden editor", t => {
  const previous = global.wx;
  t.after(() => { global.wx = previous; });
  const fronts = [];
  global.wx = { setNavigationBarColor: options => fronts.push(options.frontColor) };
  const p = createPage();
  p.data.loadingCovers = false;
  p.onShow();
  p.data.form.activityCoverId = "ardhira-putra-001";
  p.next();
  p.data.draft = { form: structuredClone(p.data.form), revision: 2 };
  p.newDraft();
  p.resumeDraft();
  p.onHide();
  p.newDraft();
  assert.deepEqual(fronts, ["#000000", "#ffffff", "#000000", "#ffffff"]);
  p.onShow();
  assert.equal(fronts.at(-1), "#000000");
});
test("queue reservation, project availability and copy without members", () => {
  assert.equal(invitation({...activity,waitCount:2},6).wait,true);
  assert.equal(invitation({...activity,waitCount:2,waitPosition:2},6).ready,true);
  assert.equal(invitation({...activity,waitCount:2,signupEnabled:false},6).wait,false);
  assert.equal(invitation({...activity,waitCount:2,status:"已结束"},6).wait,false);
  assert.equal(signupOptions(activity.subItems,[3])[0].selected,false);
  assert.equal(signupOptions([{...activity.subItems[0],mine:true}],[3])[0].selected,true);
  const copy = copyForm(activity);
  assert.equal(copy.startDate,"2030-05-17");
  assert.equal(copy.subItems[0].start_time,"2030-05-17T12:00:00");
  assert.equal(copy.subItems[0].id,undefined);
  assert.equal(copy.participants,undefined);
});
test("cancellation requires management and confirmation of the same activity and ignores double taps", async t => {
  const seen = [];
  t.mock.method(service,"cancelActivity",async id => seen.push(id));
  const p = { ...actions, data: { activity }, setData(patch){ Object.assign(this.data,patch); },
    async refreshDetail() { seen.push("refresh"); } };
  const cancel = () => p.manageAction(event({action:"cancel"}));
  cancel();
  assert.equal(p.data.sheet, undefined);
  p.data.canManageActivity = true;
  cancel();
  assert.equal(p.data.sheet, "confirm");
  p.data.activity = {...activity,_id:10};
  await p.answer();
  assert.deepEqual(seen,[]);
  cancel();
  await Promise.all([p.answer(),p.answer()]);
  assert.deepEqual(seen,[10,"refresh"]);
});

test("reject late poll deadlines before saving or previewing including a shortened event", t => {
  const { validateActivityForm } = require("../utils/activityForm");
  const messages = [];
  const previous = global.wx;
  global.wx = {showToast: o => messages.push(o.title)};
  t.after(() => { global.wx = previous; });
  const p = createPage();
  Object.assign(p.data.form, {name:"晚餐", remark:"公园", activityCoverId:"lam-002",
    startDate:"2099-01-02", startTime:"17:00", endDate:"2099-01-02", endTime:"20:00"});
  const poll = {question:"地点", options:["北门","南门"], deadline:"2099-01-02T21:00:00"};
  p.editPoll(poll);
  p.savePoll();
  assert.equal(p.data.sheet, "poll");
  assert.equal(p.data.form.poll, undefined);
  p.data.form.poll = poll;
  p.previewInvite();
  assert.ok(!p.data.preview);
  assert.deepEqual(messages, Array(2).fill("投票截止时间不能晚于活动结束时间"));
  const form = {...p.data.form, poll:undefined};
  assert.equal(validateActivityForm(form, {mode:"edit", existingPoll:poll}).ok, false);
  assert.equal(validateActivityForm(form, {mode:"edit", existingPoll:{deadline:"2020-01-01T00:00:00"}}).ok, true);
  const manager = {...actions, data:{...p.data,form:undefined,activity:{endTime:"2099-01-02 20:00"}}};
  assert.equal(manager.pollPayload(), null);
  manager.data.pollDeadline = "2099-01-02 20:00";
  p.data.form.poll = manager.pollPayload();
  assert.equal(p.data.form.poll.deadline, "2099-01-02T20:00:00");
  assert.equal(validateActivityForm(p.data.form).ok, true);
});
