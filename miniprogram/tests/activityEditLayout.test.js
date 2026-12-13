const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const { readWxss } = require("./helpers/wxss");

const page = path.join(__dirname, "../pages/activity_edit");
const wxml = fs.readFileSync(path.join(page, "activity_edit.wxml"), "utf8");
const wxss = readWxss(path.join(page, "activity_edit.wxss"));
const js = fs.readFileSync(path.join(page, "activity_edit.js"), "utf8");

const composer = fs.readFileSync(path.join(page, "../../templates/inviteEditor.wxml"), "utf8");

test("edit dock reserves the device safe inset exactly once outside the scrolling invitation", () => {
  assert.match(wxml, /inviteEditor.wxml/);
  assert.match(composer, /<\/scroll-view>[\s\S]*class="inv-dock" style="padding-bottom:{{footerSafeAreaRpx}}rpx/);
  assert.doesNotMatch(composer, /footer-home-indicator|footer-touch-bar/);
  assert.match(wxss, /\.compose-scroll[^}]*flex:1; min-height:0/);
});

test("activity and project clocks launch a separate embedded picker inside the active form", () => {
  assert.match(composer, /data-target="start" bindtap="editTime"/);
  assert.match(composer, /data-target="end" bindtap="editTime"/);
  assert.match(composer, /bindclock="editTime"/);
  const projects = fs.readFileSync(path.join(page, "../../components/activity-subitems-editor/index.wxml"), "utf8");
  assert.match(projects, /data-index="{{index}}" data-target="start" bindtap="clock"/);
  assert.match(projects, /data-index="{{index}}" data-target="end" bindtap="clock"/);
  assert.match(composer, /date-time-picker-sheet slot="picker" embedded="{{true}}" visible="{{pickerVisible}}"/);
  assert.match(composer, /bindconfirm="timeChosen"/);
});

test("both edit time fields open the picker and persist confirmed values", () => {
  const previousPage = global.Page;
  const previousGetApp = global.getApp;
  let definition;
  try {
    global.Page = value => { definition = value; };
    global.getApp = () => ({ globalData: {} });
    const pagePath = require.resolve("../pages/activity_edit/activity_edit.js");
    delete require.cache[pagePath];
    require(pagePath);
  } finally {
    global.Page = previousPage;
    global.getApp = previousGetApp;
  }

  const page = {
    data: {
      form: { startDate: "2026-09-24", startTime: "09:15", endDate: "2026-09-24", endTime: "11:30" },
      pickerVisible: false
    },
    setData(patch) {
      for (const [key, value] of Object.entries(patch)) {
        if (key.startsWith("form.")) this.data.form[key.slice(5)] = value;
        else this.data[key] = value;
      }
    }
  };
  for (const target of ["start", "end"]) {
    definition.openPicker.call(page, { currentTarget: { dataset: { target } } });
    assert.equal(page.data.pickerVisible, true);
    assert.equal(page.data.pickerTarget, target);
    assert.equal(page.data.pickerValue, `${page.data.form[target + "Date"]} ${page.data.form[target + "Time"]}`);
    definition.confirmPicker.call(page, { detail: { dateValue: "2026-09-25", timeValue: "12:45" } });
    assert.equal(page.data.form[target + "Date"], "2026-09-25");
    assert.equal(page.data.form[target + "Time"], "12:45");
    assert.equal(page.data[target + "Label"], "2026/09/25 12:45");
    assert.equal(page.data.pickerVisible, false);
  }
});
