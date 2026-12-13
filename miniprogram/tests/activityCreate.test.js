const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { readWxss } = require("./helpers/wxss");

let definition;
const previous = { Page: global.Page, getApp: global.getApp, wx: global.wx };
global.Page = value => { definition = value; };
global.getApp = () => ({ globalData: {} });
global.wx = { getStorageSync: () => "" };
require("../pages/activity_create/activity_create.js");
global.Page = previous.Page;
global.getApp = previous.getApp;
global.wx = previous.wx;

function context(data) {
  return { ...definition, data: { ...definition.data, ...data }, setData(patch) { Object.assign(this.data, patch); } };
}

test("WebView category scrolling uses existing scroll-view attributes without native context queries", () => {
  const page = context();
  page.renderer = "webview";
  page.createSelectorQuery = () => assert.fail("WebView needs no Skyline scroll context");
  assert.doesNotThrow(() => page.configureCategoryScroller());
  page.categoryTap({currentTarget: {dataset: {category: "游戏"}}});
  assert.equal(page.data.category, "游戏");
});

test("cover category uses 游戏 to match the cover catalog", () => {
  assert.deepEqual(definition.data.categories, ["推荐", "派对", "运动", "外出", "游戏", "电影", "生日", "吃饭", "杂项"]);
  assert.doesNotMatch(fs.readFileSync(path.join(__dirname, "../pages/activity_create/activity_create.js"), "utf8"), /const CATEGORIES = .*桌游/);
});

test("creation keeps the activity quota at three and caps subitems without raising one-person items", () => {
  const c = context({ form: { maxParticipants: 4, subItems: [
    { name: "A", max_participants: 8 }, { name: "B", max_participants: 1 }
  ] } });
  c.stepCapacity({ currentTarget: { dataset: { delta: -1 } } });
  assert.equal(c.data["form.maxParticipants"], 3);
  assert.deepEqual(c.data["form.subItems"].map(item => item.max_participants), [3, 1]);
  c.data.form.maxParticipants = 2;
  c.onSubItemsChange({ detail: { enabled: true, items: [{ name: "A", max_participants: 8 }] } });
  assert.equal(c.data["form.subItems"][0].max_participants, 3);
});

test("activity quota changes update following subitems but preserve custom capacities", () => {
  const c = context({ form: { maxParticipants: 16, subItems: [
    { name: "A", max_participants: 16, followsActivityCapacity: true },
    { name: "B", max_participants: 16, followsActivityCapacity: false },
    { name: "C", max_participants: 8 }
  ] } });
  for (const [delta, expected] of [[1, [17, 16, 8]], [-2, [15, 15, 8]], [1, [16, 15, 8]]]) {
    c.stepCapacity({ currentTarget: { dataset: { delta } } });
    assert.deepEqual(c.data["form.subItems"].map(item => item.max_participants), expected);
    c.data.form.maxParticipants = c.data["form.maxParticipants"];
    c.data.form.subItems = c.data["form.subItems"];
  }
});

test("cover swiper advances up to nine covers per slide", () => {
  const c = context({ covers: Array.from({ length: 12 }, (_, index) => ({ id: index + 1, categories: ["派对"] })), category: "派对" });
  c.filterCovers();
  assert.equal(c.data.galleryPages.length, 2);
  assert.equal(c.data.galleryPages[0].id, "1-4-7");
  assert.deepEqual(c.data.galleryPages[0].columns.flatMap(column => column.items.map(item => item.id)), [1, 2, 3, 4, 5, 6, 7, 8, 9]);
  assert.deepEqual(c.data.galleryPages[1].columns.flatMap(column => column.items.map(item => item.id)), [10, 11, 12]);
  assert.equal(Object.hasOwn(c.data, "columns"), false);
  c.setData({ category: "生日" });
  c.filterCovers();
  assert.deepEqual(c.data.galleryPages, []);
});

test("cover swiper change keeps its visible page state in sync", () => {
  const c = context({ galleryCurrent: 0, galleryPages: [{}, {}, {}] });
  c.onGalleryChange({ detail: { current: 2 } });
  assert.equal(c.data.galleryCurrent, 2);
});

test("category tabs use the scroll-view scrollbar API without masking or clipping", () => {
  const pageDir = path.join(__dirname, "../pages/activity_create");
  const wxml = fs.readFileSync(path.join(pageDir, "activity_create.wxml"), "utf8");
  const wxss = readWxss(path.join(pageDir, "activity_create.wxss"));
  assert.match(wxml, /<scroll-view id="categoryScroller" type="list" scroll-x="\{\{true\}\}" enable-flex="\{\{true\}\}" enhanced="\{\{true\}\}" show-scrollbar="\{\{false\}\}" fast-deceleration="\{\{true\}\}" bounces="\{\{false\}\}" min-drag-distance="8" class="categories">/);
  assert.match(wxml, /<view list-item class="category-edge-spacer"><\/view><view wx:for="\{\{categories\}\}"[^>]*list-item[^>]*class="category-slot">/);
  assert.doesNotMatch(wxml, /categories-(?:viewport|scrollbar-mask)/);
  assert.match(wxml, /<view class="category \{\{category === item \? 'category--active' : ''\}\}" data-category="\{\{item\}\}" bindtap="categoryTap">/);
  assert.doesNotMatch(wxml, /class="category-row"/);
  assert.doesNotMatch(wxss, /categories-(?:viewport|scrollbar-mask)|::-webkit-scrollbar|scrollbar-width/);
  assert.match(wxss, /\.categories \{[^}]*height:61\.54rpx;[^}]*margin-top:61\.54rpx;[^}]*display:flex;[^}]*flex-direction:row;[^}]*white-space:nowrap;/);
  assert.match(wxss, /\.category-edge-spacer \{[^}]*flex:0 0 38\.46rpx;[^}]*width:38\.46rpx;/);
  assert.match(wxss, /\.category-slot \{[^}]*flex:0 0 113\.46rpx;[^}]*width:113\.46rpx;/);
  assert.match(wxss, /\.category \{[^}]*width:98\.08rpx;[^}]*height:61\.54rpx;/);
  assert.match(wxss, /\.gallery \{[^}]*margin-top:30\.77rpx;/);
});
test("category scrollbar is disabled through the Skyline ScrollViewContext", () => {
  const js = fs.readFileSync(path.join(__dirname, "../pages/activity_create/activity_create.js"), "utf8");
  assert.match(js, /onReady\(\) \{\s*this\.configureCategoryScroller\(\);\s*\}/);
  assert.match(js, /this\.createSelectorQuery\(\)\.select\("#categoryScroller"\)\.node\(\)\.exec\(/);
  assert.match(js, /scroller\.showScrollbar = false;/);
  assert.match(js, /scroller\.bounces = false;/);
  assert.match(js, /scroller\.fastDeceleration = true;/);
  assert.match(js, /if \(targetStep === 1\) \{\s*this\.configureCategoryScroller\(\);/);
});
test("D2 scrolls the gallery above a fixed cover action and exposes private drafts", () => {
  const markup = fs.readFileSync(path.join(__dirname, "../pages/activity_create/activity_create.wxml"), "utf8");
  assert.match(markup, /step-scroll[\s\S]*我的草稿[\s\S]*selected-preview[\s\S]*gallery-page[\s\S]*<\/scroll-view>[\s\S]*gallery-dock/);
  assert.match(markup, /bindtap="resumeDraft"/);
  assert.match(markup, /bindtap="newDraft"/);
  assert.match(markup, /使用封面/);
});

test("selected cover keeps the image size and uses an unclipped prototype outline", () => {
  const pageDir = path.join(__dirname, "../pages/activity_create");
  const wxml = fs.readFileSync(path.join(pageDir, "activity_create.wxml"), "utf8");
  const wxss = readWxss(path.join(pageDir, "activity_create.wxss"));
  assert.match(wxml, /<view class="cover-media"><image wx:if="\{\{coverImagePaths\[item\.id\]\}\}" class="cover-image"/);
  assert.match(wxml, /class="cover-outline \{\{form\.activityCoverId === item\.id \? 'cover-outline--selected' : ''\}\}"/);
  assert.match(wxss, /\.cover \{[^}]*width:317\.31rpx;[^}]*height:423\.08rpx;[^}]*overflow:visible;/);
  assert.match(wxss, /\.cover-media \{[^}]*width:100%;[^}]*height:100%;[^}]*overflow:hidden;/);
  assert.match(wxss, /\.cover-image \{[^}]*width:100%;[^}]*height:100%;/);
  assert.match(wxss, /\.cover-outline \{[^}]*position:absolute;[^}]*z-index:2;[^}]*width:100%;[^}]*height:100%;[^}]*border:1\.92rpx solid/);
  assert.match(wxss, /\.cover-outline--selected \{ border:3\.85rpx solid #FF9800; \}/);
  assert.doesNotMatch(wxss, /\.cover--selected \{[^}]*border:/);
});
test("activity cover uses the homepage-quality source with the same shimmer and crossfade", () => {
  const pageDir = path.join(__dirname, "../pages/activity_create");
  const wxml = fs.readFileSync(path.join(pageDir, "activity_create.wxml"), "utf8");
  const js = fs.readFileSync(path.join(pageDir, "activity_create.js"), "utf8");
  const wxss = readWxss(path.join(pageDir, "activity_create.wxss"));
  assert.match(wxml, /<image wx:if="\{\{coverImagePaths\[item\.id\]\}\}" class="cover-image" src="\{\{coverImagePaths\[item\.id\]\}\}" mode="aspectFill" fade-in="\{\{true\}\}" bindload="onCoverImageLoad" binderror="onCoverImageError" data-id="\{\{item\.id\}\}" \/>/);
  assert.doesNotMatch(wxml, /<image class="cover-image" src="\{\{item\.thumbnailUrl\}\}"/);
  assert.match(wxml, /class="cover-skeleton \{\{coverImageStates\[item\.id\] === 'loaded' \? 'cover-skeleton--revealed' : ''\}\}"/);
  assert.match(wxml, /wx:if="\{\{coverImageStates\[item\.id\] === 'loading'\}\}" class="cover-skeleton-shimmer/);
  assert.doesNotMatch(wxml, /正在加载封面/);
  assert.equal((wxml.match(/is="activity-cover-loading-gallery"/g) || []).length, 1);
  const loadingTemplate = wxml.match(/<template name="activity-cover-loading-gallery">([\s\S]*?)<\/template>/);
  assert.ok(loadingTemplate);
  assert.equal(loadingTemplate[1].split('wx:for="{{[0,1,2]}}"').length - 1, 2);
  assert.match(loadingTemplate[1], /class="cover-skeleton-shimmer \{\{shimmerRunning \? 'cover-skeleton-shimmer--running' : ''\}\}"/);
  assert.match(wxml, /此分类暂无封面，请选择其他分类/);
  assert.match(js, /this\.setData\(\{ loadingCovers: true, coverError: "" \}, \(\) => this\.startCoverSkeletonShimmer\(\)\);/);
  assert.match(js, /const hasPendingCover = this\.data\.loadingCovers \|\|/);
  assert.match(js, /id: item.id, thumbnailUrl: item.thumbnail_url, imageUrl: item.image_url,/);
  assert.match(js, /coverImageStates: {}, coverImagePaths: {}, coverSkeletonShimmerRunning: false/);
  assert.match(js, /onCoverImageLoad\(e\) \{/);
  assert.match(js, /this\.updateCoverImageState\(e\.currentTarget\.dataset\.id, "loaded"\);/);
  assert.match(js, /onCoverImageError\(e\) \{/);
  assert.match(js, /this\._coverImageLoader\.invalidateReady\(cover\.imageUrl\)/);
  assert.ok(wxss.includes(".cover-skeleton { position:absolute;") && wxss.includes("transition:opacity 440ms ease-out;"));
  assert.ok(wxss.includes(".cover-skeleton--revealed { opacity:0; }"));
  assert.ok(wxss.includes(".cover-skeleton-shimmer { position:absolute;") && wxss.includes("width:45%;") && wxss.includes("transform:translateX(-100%);"));
  assert.ok(wxss.includes(".cover-skeleton-shimmer--running { transform:translateX(325%); transition:transform 1400ms linear; }"));
});
test("cover image callbacks keep each cover's load state independent", () => {
  const c = context({ coverImageStates: { first: "loading", second: "loading" } });
  c.onCoverImageLoad({ currentTarget: { dataset: { id: "first" } } });
  assert.deepEqual(c.data.coverImageStates, { first: "loaded", second: "loading" });
  c.onCoverImageError({ currentTarget: { dataset: { id: "second" } } });
  assert.deepEqual(c.data.coverImageStates, { first: "loaded", second: "error" });
});
test("gallery has a three-column tile width and independent selection and back icons", () => {
  const markup = fs.readFileSync(path.join(__dirname, "../pages/activity_create/activity_create.wxml"), "utf8");
  assert.match(markup, /activity-create-check.svg/);
  assert.match(markup, /activity-create-chevron-left.svg/);
  const css = readWxss(path.join(__dirname, "../pages/activity_create/activity_create.wxss"));
  assert.match(css, /\.cover \{ width:211.54rpx; height:184.62rpx/);
});

test("disabled cover action cannot advance without a selected cover", () => {
  const c = context({ step: 1, submitting: false, form: { activityCoverId: null } });
  c.next();
  assert.equal(c.data.step, 1);
});

test("legacy edit parameters open an empty creation form without fetching an activity", () => {
  let pageDefinition;
  const formUtils = require("../utils/activityForm");
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, "../pages/activity_create/activity_create.js"), "utf8"), {
    Page: value => { pageDefinition = value; },
    getApp: () => ({ globalData: { isAuthenticated: true, accessToken: "token", userRole: "user" } }),
    wx: { getStorageSync: () => "token" },
    require: name => {
      if (name === "../../utils/activityForm") return formUtils;
      if (name === "../../utils/safeArea") return {
        getWindowInfoCompat: () => ({ statusBarHeight: 20 }),
        getBottomSafeAreaRpx: () => 0
      };
      if (name === "../../services/activity") return {
        getActivity() { assert.fail("creation must not fetch an existing activity"); }
      };
      return {};
    }
  });
  for (const options of [{}, { mode: "edit", id: "42" }, { edit: "1", activityId: "42" }]) {
    let coverLoads = 0;
    const page = {
      ...pageDefinition,
      data: structuredClone(pageDefinition.data),
      setData(patch) { Object.assign(this.data, patch); },
      loadCovers() { coverLoads++; }
    };
    page.onLoad(options);
    assert.equal(coverLoads, 1);
    for (const field of ["name", "remark", "activityCoverId", "startDate", "startTime", "endDate", "endTime"]) {
      assert.equal(page.data.form[field], "");
    }
    assert.equal(page.data.form.maxParticipants, 16);
  }
});

test("top-left back always returns to the home tab instead of an earlier wizard step", () => {
  const originalWx = global.wx;
  const switchTabCalls = [];
  global.wx = { switchTab(options) { switchTabCalls.push(options); } };
  try {
    [1, 2, 3].forEach((step) => context({ step, submitting: false }).backHome());
    assert.deepEqual(switchTabCalls, [
      { url: "/pages/activity_list/activity_list" },
      { url: "/pages/activity_list/activity_list" },
      { url: "/pages/activity_list/activity_list" }
    ]);
  } finally {
    global.wx = originalWx;
  }
});

test("wizard stages keep the outgoing view while the next view enters from the right", () => {
  const c = context({ step: 1, leavingStep: 0, stepTransitioning: false });
  let scheduled;
  c.setData = (patch, callback) => {
    Object.assign(c.data, patch);
    if (typeof callback === "function") callback();
  };
  const originalSetTimeout = global.setTimeout;
  global.setTimeout = (callback, delay) => {
    scheduled = { callback, delay };
    return 1;
  };
  try {
    c.onStepScroll({ detail: { scrollTop: 180 } });
    c.goToStep(2);
    assert.equal(c.data.step, 2);
    assert.equal(c.data.leavingStep, 1);
    assert.equal(c.data.leavingScrollTop, 180);
    assert.equal(c._stepScrollTop, 0);
    assert.equal(c.data.stepTransitioning, true);
    assert.equal(scheduled.delay, 320);
    scheduled.callback();
    assert.equal(c.data.leavingStep, 0);
    assert.equal(c.data.stepTransitioning, false);
  } finally {
    global.setTimeout = originalSetTimeout;
  }
});

test("D2 composer supports native IME fields, time and quota drawers, preview and drafts", () => {
  const markup = fs.readFileSync(path.join(__dirname, "../templates/inviteEditor.wxml"), "utf8");
  assert.match(markup, /maxlength="10" bindinput="formInput"/);
  assert.match(markup, /textarea[^>]+maxlength="200"[^>]+placeholder-style="color:#9CA3AF;/);
  assert.doesNotMatch(markup, /remark-placeholder|placeholder-class/);
  assert.match(markup, /bindtap="saveDraft"/);
  assert.match(markup, /bindtap="previewInvite"/);
  assert.match(markup, /bindtap="publish"/);
  assert.match(markup, /data-target="start" bindtap="editTime"/);
  assert.match(markup, /data-target="end" bindtap="editTime"/);
  assert.match(markup, /activity-subitems-editor/);
});
