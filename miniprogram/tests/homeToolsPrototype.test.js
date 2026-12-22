const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const pageDir = path.join(__dirname, "../pages/activity_list");
const imageDir = path.join(__dirname, "../images");

test("both tools share a visible row without an extra horizontal gesture", () => {
  const wxml = fs.readFileSync(path.join(pageDir, "activity_list.wxml"), "utf8");
  const wxss = fs.readFileSync(path.join(pageDir, "activity_list.wxss"), "utf8");
  const tools = wxml.slice(wxml.indexOf('<!-- ── 小工具'), wxml.indexOf('<!-- ── 未开始'));
  assert.doesNotMatch(tools, /wx:if|<swiper/);
  assert.match(tools, /tool-pair/);
  for (const term of ['桌游库','记录战绩','Chwazi','随机选人','home-tool-boardgames.png','home-tool-chwazi.png']) {
    assert.ok(tools.includes(term));
  }
  assert.equal((tools.match(/role="button"/g) || []).length, 2);
  assert.match(wxss, /\.tool-pair\s*\{[^}]*justify-content: space-between/);
  assert.match(wxss, /\.home-tool-card\s*\{[^}]*width: 330rpx/);
});

test("home tool artwork preserves the referenced prototype originals and uses upload-sized app copies", () => {
  const prototypeDir = path.join(__dirname, "../../prototype", "图片素材", "原型导入");
  for (const [source, target] of [
    ["image-36.png", "home-tool-chwazi.png"],
    ["image-29.png", "home-tool-boardgames.png"]
  ]) {
    const sourceBytes = fs.readFileSync(path.join(prototypeDir, source));
    const appBytes = fs.readFileSync(path.join(imageDir, target));
    assert.equal(sourceBytes.toString("hex", 0, 8), "89504e470d0a1a0a");
    assert.equal(appBytes.toString("hex", 0, 8), "89504e470d0a1a0a");
    assert.equal(sourceBytes.readUInt32BE(16), 2048);
    assert.equal(sourceBytes.readUInt32BE(20), 2048);
    assert.ok(appBytes.readUInt32BE(16) <= 768);
    assert.ok(appBytes.readUInt32BE(20) <= 768);
    assert.equal(appBytes[24], 8);
    assert.ok([3, 6].includes(appBytes[25]), "app artwork should use indexed or RGBA PNG");
    if (appBytes[25] === 3) {
      assert.ok(appBytes.includes(Buffer.from("tRNS")), "indexed PNG should retain alpha transparency");
    }
    assert.ok(appBytes.length < 100 * 1024, `${target} should stay under 100KB`);
  }
});

test("home tool taps navigate to registered pages for guests, members and administrators", () => {
  const vm = require("node:vm");
  const js = fs.readFileSync(path.join(pageDir, "activity_list.js"), "utf8");
  const appConfig = JSON.parse(fs.readFileSync(path.join(__dirname, "../app.json"), "utf8"));
  const wxml = fs.readFileSync(path.join(pageDir, "activity_list.wxml"), "utf8");
  const destinations = [];
  const app = { globalData: {} };
  let definition;
  vm.runInNewContext(js, {
    getApp: () => app,
    Page: (value) => { definition = value; },
    require: () => ({}),
    wx: {
      navigateTo: ({ url }) => { destinations.push(url); },
      showToast: () => { assert.fail("home tools should navigate instead of showing a placeholder"); }
    },
    console, setTimeout, clearTimeout
  });
  for (const role of ["guest", "user", "admin"]) {
    Object.assign(app.globalData, {
      userRole: role, isAuthenticated: role !== "guest",
      accessToken: role === "guest" ? "" : "test-token"
    });
    const context = { data: { isAdmin: role === "admin" } };
    for (const [handler, route] of [
      ["onHomeChwaziTap", "/pages/chwazi/chwazi"],
      ["onHomeBoardGameTap", "/pages/boardgame_library/boardgame_library"]
    ]) {
      assert.ok(wxml.includes(`bindtap="${handler}"`));
      assert.ok(appConfig.pages.includes(route.slice(1)), `${route} should be registered`);
      definition[handler].call(context);
    }
  }
  assert.deepEqual(destinations, Array(3).fill([
    "/pages/chwazi/chwazi", "/pages/boardgame_library/boardgame_library"
  ]).flat());
});
