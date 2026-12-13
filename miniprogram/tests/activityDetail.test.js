const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { readWxss, readRules } = require("./helpers/readWxss");

const detail = require("../utils/activityDetail");
const { enrichSingleActivity } = require("../utils/activityEnrich");
const detailSource = fs.readFileSync(path.join(__dirname, "../utils/activityDetail.js"), "utf8");
const activityServiceSource = fs.readFileSync(path.join(__dirname, "../services/activity.js"), "utf8");
const pageDir = path.join(__dirname, "../pages/activity_detail");
const js = fs.readFileSync(path.join(pageDir, "activity_detail.js"), "utf8");
const wxml = ["activity_detail.wxml", "body.wxml", "sheets.wxml", "location.wxml", "../../templates/invitation.wxml"]
  .map(file => fs.readFileSync(path.join(pageDir, file), "utf8")).join("\n");
const actions = fs.readFileSync(path.join(pageDir, "inviteActions.js"), "utf8");
const wxss = readWxss(path.join(pageDir, "activity_detail.wxss"));
const pageJson = JSON.parse(fs.readFileSync(path.join(pageDir, "activity_detail.json"), "utf8"));

test("activity detail loading state matches the prototype skeleton and reuses the cover shimmer", () => {
  assert.match(wxml, /wx:if="\{\{loading \|\| detailSkeletonLeaving\}\}" id="qaActivityDetailSkeleton" class="detail-skeleton-screen \{\{detailSkeletonLeaving \? 'detail-skeleton-screen--leaving' : ''\}\}"/);
  assert.doesNotMatch(wxml, /<text class="state-text">加载中…<\/text>/);
  for (const className of [
    "detail-skeleton-hero",
    "detail-skeleton-hero-copy",
    "detail-skeleton-panel",
    "detail-skeleton-facts-row",
    "detail-skeleton-location-card",
    "detail-skeleton-weather-card",
    "detail-skeleton-bottom-bar"
  ]) {
    assert.match(wxml, new RegExp(`class="[^"]*${className}`));
  }
  assert.match(wxss, /\.detail-skeleton-hero\s*\{[^}]*height:\s*750rpx;[^}]*background:\s*#1a1d24;/s);
  assert.match(wxss, /\.detail-skeleton-hero-copy\s*\{[^}]*top:\s*373\.08rpx;[^}]*right:\s*38\.46rpx;[^}]*left:\s*38\.46rpx;/s);
  assert.match(wxss, /\.detail-skeleton-panel\s*\{[^}]*top:\s*642\.31rpx;[^}]*padding:\s*30\.77rpx;[^}]*border-radius:\s*46\.15rpx 46\.15rpx 0 0;/s);
  assert.match(wxss, /\.detail-skeleton-location-card\s*\{\s*height:\s*388\.46rpx;/s);
  assert.match(wxss, /\.detail-skeleton-weather-card\s*\{\s*height:\s*192\.31rpx;/s);
  assert.match(wxss, /\.detail-skeleton-block\s*\{[^}]*position:\s*relative;[^}]*overflow:\s*hidden;[^}]*background-color:\s*#eaecef;/s);
  assert.doesNotMatch(wxss, /\.detail-skeleton-block\s*\{[^}]*animation-/s);
  const shimmerRule = Object.entries(readRules(path.join(pageDir, "activity_detail.wxss"))[".detail-skeleton-shimmer"])
    .map(([key, value]) => `${key}: ${value};`).join("\n");
  assert.match(shimmerRule, /position:\s*absolute;/);
  assert.match(shimmerRule, /width:\s*72%;/);
  assert.match(shimmerRule, /rgba\(248, 249, 251, 0\.52\) 42%/);
  assert.match(shimmerRule, /rgba\(248, 249, 251, 0\.52\) 58%/);
  assert.match(shimmerRule, /transform:\s*translateX\(-100%\);/);
  assert.match(shimmerRule, /animation-name:\s*shared-skeleton-shimmer;/);
  assert.match(shimmerRule, /animation-duration:\s*1800ms;/);
  assert.match(shimmerRule, /animation-timing-function:\s*linear;/);
  assert.match(wxss, /@keyframes shared-skeleton-shimmer\s*\{\s*from\s*\{\s*transform:\s*translateX\(-100%\);\s*\}\s*to\s*\{\s*transform:\s*translateX\(150%\);\s*\}\s*\}/s);
});

test("activity detail skeleton keeps its bottom actions visible and crossfades into content", () => {
  assert.match(wxml, /class="detail-skeleton-bottom-bar" style="height: calc\(107\.69rpx \+ \{\{bottomBarSafeAreaRpx\}\}rpx\); padding-bottom: \{\{bottomBarSafeAreaRpx\}\}rpx"/);
  assert.match(wxml, /class="detail-skeleton-block detail-skeleton-share-button"/);
  assert.match(wxml, /class="detail-skeleton-block detail-skeleton-primary-button"/);
  assert.match(wxss, /\.detail-skeleton-bottom-bar\s*\{[^}]*position:\s*absolute;[^}]*right:\s*0;[^}]*bottom:\s*0;[^}]*left:\s*0;[^}]*z-index:\s*4;/s);
  assert.match(wxss, /\.detail-skeleton-share-button\s*\{[^}]*left:\s*38\.46rpx;[^}]*width:\s*184\.62rpx;/s);
  assert.match(wxss, /\.detail-skeleton-primary-button\s*\{[^}]*left:\s*238\.46rpx;[^}]*width:\s*473\.08rpx;/s);
  assert.match(wxml, /wx:if="\{\{activity \|\| loadError\}\}" class="detail-content-layer \{\{activity && !detailContentVisible \? 'detail-content-layer--hidden' : 'detail-content-layer--visible'\}\}"/);
  assert.match(wxss, /\.detail-skeleton-screen\s*\{[^}]*opacity:\s*1;[^}]*transition:\s*opacity 280ms ease-out;/s);
  assert.match(wxss, /\.detail-skeleton-screen--leaving\s*\{[^}]*opacity:\s*0;/s);
  assert.match(wxss, /\.detail-content-layer\s*\{[^}]*opacity:\s*0;[^}]*transition:\s*opacity 280ms ease-out;/s);
  assert.match(wxss, /\.detail-content-layer--visible\s*\{[^}]*opacity:\s*1;/s);
  assert.match(js, /applyActivity\(activity, \(\) => this\.startDetailEntranceTransition\(\)\)/);
  const entranceStart = js.indexOf("  startDetailEntranceTransition() {");
  const entranceEnd = js.indexOf("  refreshDetail(options = {})", entranceStart);
  const entranceMethod = entranceStart >= 0 && entranceEnd > entranceStart
    ? js.slice(entranceStart, entranceEnd)
    : "";
  assert.match(entranceMethod, /detailSkeletonLeaving:\s*true/);
  assert.match(entranceMethod, /detailContentVisible:\s*false/);
  assert.match(entranceMethod, /DETAIL_ENTRANCE_FRAME_MS/);
  assert.match(entranceMethod, /detailContentVisible:\s*true/);
  assert.match(entranceMethod, /DETAIL_ENTRANCE_DURATION_MS/);
  assert.match(entranceMethod, /detailSkeletonLeaving:\s*false/);
  assert.match(js, /onUnload\(\)[\s\S]*?clearDetailEntranceTransition\(\)/);
});

test("activity detail formats date, time and the prototype month-date hero meta", () => {
  assert.equal(detail.formatActivityDate("2026-09-05 16:30"), "9月5日 周六");
  assert.equal(detail.formatActivityDate("2026-12-31 16:30"), "12月31日 周四");
  assert.equal(detail.formatActivityTime("2026-09-05 16:30", "2026-09-05 19:00"), "16:30 - 19:00");
  assert.equal(detail.formatHeroMeta({
    startTime: "2026-09-05 16:30",
    typeBadgeLabel: "outdoor",
    typeDisplayName: "户外"
  }), "SEPTEMBER · 05");
  assert.equal(detail.formatHeroMeta({
    startTime: "2026-03-07 16:30",
    activityType: "other",
    typeDisplayName: "其它"
  }), "MARCH · 07");
  assert.equal(detail.formatHeroMeta({
    startTime: ""
  }), "");
  assert.doesNotMatch(detailSource, /typeBadgeLabel|typeDisplayName|activityType/);
  assert.match(wxml, /invite.month[\s\S]*invite.day[\s\S]*invite.when/);
});

test("activity title is limited to ten characters for the one-line hero display", () => {
  assert.equal(detail.truncateActivityTitle("一二三四五六七八九十"), "一二三四五六七八九十");
  assert.equal(detail.truncateActivityTitle("一二三四五六七八九十一"), "一二三四五六七八九十…");
  assert.equal(detail.truncateActivityTitle("周末😀一起玩桌游超长标题"), "周末😀一起玩桌游超长…");
  assert.match(wxml, /class="inv-title">{{invite.name}}/);
  assert.match(wxss, /\.inv-title[^}]*text-align: center/);
});

test("invitation shows the entire remark in a flexible card below the host", () => {
  assert.match(wxml, /inv-message[\s\S]*invite.hostName[\s\S]*邀请你[\s\S]*inv-note">{{invite.remark}}/);
  assert.doesNotMatch(wxss, /\.inv-message\s*\{[^}]*(?:height|overflow):/);
  assert.doesNotMatch(wxml, /hero-remark-viewport/);
});

test("activity detail calculates and formats location distance", () => {
  assert.equal(Math.round(detail.calculateDistanceMeters(39.9042, 116.4074, 39.9042, 116.4074)), 0);
  assert.equal(detail.formatDistance(428), "约 430m");
  assert.equal(detail.formatDistance(2400), "约 2.4km");
  assert.equal(detail.formatDistance(null), "");
});

test("weather view uses one temperature and degrades air quality independently", () => {
  const view = detail.buildWeatherView({
    available: true,
    temperature: 24,
    temperature_min: 18,
    temperature_max: 24,
    condition: "晴间多云",
    icon_code: "103",
    humidity: 58,
    wind_direction: "东南风",
    wind_scale: "2",
    air_quality: null
  });
  assert.equal(view.temperature, "24°");
  assert.equal(view.humidity, "58%");
  assert.equal(view.wind, "东南风 2级");
  assert.equal(view.airQuality, "—");
  assert.equal(view.icon, "/images/weather-partly-cloudy.svg");
});

test("weather unavailable state is independent from location state", () => {
  assert.deepEqual(detail.buildWeatherView(null), {
    loading: false,
    available: false,
    message: "距离活动时间较远，暂不展示天气信息",
    attribution: "天气服务驱动 by QWeather"
  });
});

test("detail weather is read from the activity detail snapshot without a second weather request", () => {
  assert.match(js, /resolveActivityWeather\(activity\)/);
  assert.match(js, /weather: buildWeatherView\(resolveActivityWeather\(activity\)\)/);
  assert.doesNotMatch(js, /weatherService/);
  assert.doesNotMatch(js, /getActivityWeather\s*\(/);
  assert.doesNotMatch(js, /loadWeather\s*\(/);
});

test("primary action keeps signup, cancel, checkin and disabled business states", () => {
  assert.deepEqual(detail.resolvePrimaryAction({ status: "未开始", hasSignedUp: false }), {
    label: "立即报名", disabled: false, action: "signup"
  });
  assert.deepEqual(detail.resolvePrimaryAction({ status: "未开始", hasSignedUp: true, activityStarted: false }), {
    label: "取消报名", disabled: false, action: "cancel"
  });
  assert.deepEqual(detail.resolvePrimaryAction({ status: "进行中", hasSignedUp: true }), {
    label: "立即签到", disabled: false, action: "checkin"
  });
  assert.deepEqual(detail.resolvePrimaryAction({ status: "已结束", hasSignedUp: false }), {
    label: "活动已结束", disabled: true, action: "none"
  });
  assert.deepEqual(detail.resolvePrimaryAction({ status: "已结束", hasSignedUp: true, hasCheckedIn: true }), {
    label: "活动已结束", disabled: true, action: "none"
  });
});

test("signup permission is enforced before the signup request and guides guests to Profile", () => {
  assert.match(actions, /暂无报名权限[\s\S]*去我的[\s\S]*wx.switchTab/);
  assert.match(js, /const userRole = app\.globalData\.userRole \|\| wx\.getStorageSync\("userRole"\) \|\| "guest";\s*if \(userRole !== "user" && userRole !== "admin"\) \{\s*this\.showSignupPermissionDenied\(\);\s*return;/s);
  assert.ok(js.indexOf('if (userRole !== "user" && userRole !== "admin")') < js.indexOf('.signupActivity(activity._id,'));
});

test("guest list and management sheets are mutually exclusive and support admin checks", () => {
  assert.match(wxml, /sheet === 'people'/);
  assert.match(wxml, /sheet === 'manage'/);
  assert.match(wxml, /isAdmin && !invite.upcoming && !invite.cancelled/);
  assert.match(actions, /adminCheckinParticipant/);
  assert.match(actions, /adminCancelCheckinParticipant/);
  assert.match(actions, /personAction[\s\S]*!this.data.isAdmin/);
});

test("signup and roster containers mount lazily and react to native dismissal", () => {
  for (const key of ["subItemSignup", "projectMembers"]) {
    assert.ok(wxml.includes(key + "ContainerRendered"));
  }
  assert.match(wxml, /onSubItemSignupAfterLeave/);
  assert.match(wxml, /onProjectMembersAfterLeave/);
  assert.doesNotMatch(wxml, /project-sheet-close/);
});

test("project member scrolling fills the drawer rather than clipping at a fixed height", () => {
  const membersStyle = wxss.match(/\.project-members \{([^}]+)\}/)[1];
  assert.match(membersStyle, /flex:\s*1;/);
  assert.match(membersStyle, /(?:^|;)\s*height:\s*0;/);
  assert.match(membersStyle, /min-height:\s*0;/);
  assert.doesNotMatch(membersStyle, /max-height:/);
  assert.match(wxss, /\.project-sheet \{[^}]*height:\s*100%;[^}]*display:\s*flex;[^}]*flex-direction:\s*column;[^}]*box-sizing:\s*border-box;/);
  assert.match(wxml, /<scroll-view type="list" scroll-y class="project-members">/);
});

test("detail exposes checkin only after the activity enters the ongoing state", () => {
  assert.match(detailSource, /activity\.hasSignedUp && activity\.status === "进行中"/);
  assert.doesNotMatch(detailSource, /isCheckinWindowOpen/);
  assert.doesNotMatch(js, /isCheckinWindowOpen/);
  assert.match(js, /if \(activity\.status !== "进行中"\)[\s\S]*?仅进行中的活动可以签到/);
});

test("editing opens the dedicated edit page", () => {
  assert.equal(pageJson.usingComponents["date-time-picker-sheet"], "../../components/date-time-picker-sheet/index");
  assert.match(js, /wx\.navigateTo\(\{[\s\S]*url: `\/pages\/activity_edit\/activity_edit\?id=\$\{activityId\}/);
  assert.doesNotMatch(js, /activityUpdated:/);
  assert.equal(pageJson.usingComponents["activity-form-sheet"], undefined);
  assert.doesNotMatch(wxml, /<activity-form-sheet/);
  const editPageSource = fs.readFileSync(path.join(__dirname, "../pages/activity_edit/activity_edit.js"), "utf8");
  assert.match(editPageSource, /buildEditForm[\s\S]*activityService\.updateActivity/);
});

test("mini-program never exposes physical deletion and non-admins cannot edit ended activities while admins can edit", () => {
  assert.doesNotMatch(wxml, /binddeleteactivity|删除活动/);
  assert.doesNotMatch(js, /deleteActivityFromForm|\.deleteActivity\(/);
  assert.doesNotMatch(activityServiceSource, /function deleteActivity|\bdeleteActivity,/);
  assert.match(wxml, /!albumOpen && isAdmin/);
  assert.match(actions, /!this.data.canManageActivity/);
  assert.match(js, /resolveCanManageActivity[\s\S]*?role === "admin"[\s\S]*?role !== "user"[\s\S]*?activity.createdBy/);

  const vm = require("node:vm");
  const makePage = (initialData) => {
    let pageDef = null;
    const navigations = [];
    const app = { globalData: { userRole: initialData.isAdmin ? "admin" : "user", userId: "u-1" } };
    vm.runInNewContext(js, {
      getApp: () => app,
      Page: (def) => { pageDef = def; },
      require: () => ({}),
      wx: { getStorageSync: () => "", nextTick: (fn) => fn(), navigateTo: options => navigations.push(options) }
    });
    return {
      ...pageDef,
      navigations,
      data: { ...pageDef.data, ...initialData },
      setData(patch, cb) {
        Object.assign(this.data, patch);
        if (cb) cb();
      }
    };
  };

  const adminOnEnded = makePage({
    isAdmin: true,
    canManageActivity: true,
    activity: { _id: "act-1", status: "已结束" }
  });
  adminOnEnded.openAdminEdit();
  assert.equal(adminOnEnded.navigations.length, 1);
  assert.equal(adminOnEnded.navigations[0].url, "/pages/activity_edit/activity_edit?id=act-1");

  const userOnEnded = makePage({
    isAdmin: false,
    canManageActivity: true,
    activity: { _id: "act-2", status: "已结束" }
  });
  userOnEnded.openAdminEdit();
  assert.equal(userOnEnded.navigations.length, 0);
});

test("activity detail removes the legacy countdown and standalone pigeon sections", () => {
  assert.doesNotMatch(wxml, /报名倒计时|鸽子名单/);
  assert.doesNotMatch(js, /countdownVisible|showPigeonDrawer|pigeonList|pigeonPreviewList|startCountdownTimer/);
});

test("signup status remains global after the current user has signed up", () => {
  const activity = enrichSingleActivity({
    id: 49,
    name: "未来活动",
    status: "未开始",
    start_time: "2026-10-18T10:00:00",
    end_time: "2026-10-18T12:00:00",
    signup_enabled: true,
    max_participants: null,
    activity_type: "other",
    participants: [{
      id: 1,
      user_id: 7,
      display_nickname: "当前用户",
      display_avatar_url: "",
      checked_in_at: null,
      created_at: "2026-09-01T08:00:00"
    }]
  }, "7", new Date("2026-09-02T10:00:00"));

  assert.equal(activity.hasSignedUp, true);
  assert.equal(activity.detailStatusTag, "报名中");
});

test("cover-based activities retain the server-rendered large-card glass image", () => {
  const activity = enrichSingleActivity({
    id: 51,
    name: "封面活动",
    status: "未开始",
    remark: "验证毛玻璃",
    start_time: "2026-10-18T10:00:00",
    end_time: "2026-10-18T12:00:00",
    participants: [],
    activity_cover_id: "lam-001",
    activity_cover: {
      id: "lam-001",
      thumbnail_url: "https://example.test/lam-001-thumb.jpg",
      image_url: "https://example.test/lam-001.jpg",
      large_card_glass_image_url: "https://example.test/lam-001-glass.png"
    }
  }, "", new Date("2026-09-06T10:00:00"));

  assert.equal(activity.largeCardBgImageUrl, "https://example.test/lam-001.jpg");
  assert.equal(activity.largeCardGlassImageUrl, "https://example.test/lam-001-glass.png");
});

test("flow-cancelled activity remains a terminal state after frontend enrichment", () => {
  const activity = enrichSingleActivity({
    id: 50,
    name: "已流局活动",
    status: "已流局",
    start_time: "2026-10-18T10:00:00",
    end_time: "2026-10-18T12:00:00",
    signup_enabled: true,
    max_participants: 12,
    activity_type: "other",
    participants: []
  }, "", new Date("2026-09-02T10:00:00"));

  assert.equal(activity.status, "已流局");
  assert.equal(activity.detailStatusTag, "已流局");
  assert.deepEqual(detail.resolvePrimaryAction(activity), {
    label: "已停止报名", disabled: true, action: "none"
  });
});

test("activity detail top navigation has no text title", () => {
  assert.doesNotMatch(wxml, /<text class="navbar-title">活动详情<\/text>/);
});

test("summary appears only on scrolling beyond the invitation", () => {
  assert.match(wxml, /showBackToTop && !albumOpen/);
  assert.match(wxml, /class="inv-summary"/);
});

test("activity detail locks the viewport instead of exposing page overscroll", () => {
  assert.equal(pageJson.disableScroll, true);
  assert.match(wxml, /<scroll-view[^>]*\s+class="main-scroll"[\s\S]*?height: calc\(100vh - \{\{bottomBarHeightRpx\}\}rpx\)/);
  assert.doesNotMatch(wxml, /scroll-into-view="{{detailAnchor}}"/);
  assert.doesNotMatch(wxml, /class="scroll-bottom-spacer"/);
  assert.match(wxss, /(?:^|\n)page\s*\{[^}]*height:\s*100%;[^}]*overflow:\s*hidden;/s);
  assert.match(wxss, /\.page-wrap\s*\{[^}]*height:\s*100vh;[^}]*overflow:\s*hidden;/s);
  assert.match(wxss, /\.main-scroll\s*\{[^}]*overflow:\s*hidden;[^}]*display:\s*flex;[^}]*flex-direction:\s*column;/s);
  assert.match(wxss, /\.inv-stage[^}]*min-height: 100%/);
});

test("activity location uses a native coordinate marker instead of a viewport cover layer", () => {
  assert.match(wxml, /<map[\s\S]*?markers="\{\{locationMapMarkers\}\}"[\s\S]*?\/>/);
  assert.doesNotMatch(wxml, /<cover-view class="map-pin-wrap">/);
  assert.doesNotMatch(wxss, /\.map-pin(?:-wrap|-shadow|-icon)?\s*\{/);
  assert.match(js, /function buildLocationMapMarkers\(latitude, longitude, windowWidthPx\)/);
  assert.match(js, /iconPath:\s*LOCATION_MAP_MARKER_ICON/);
  assert.match(js, /anchor:\s*\{ x:\s*0\.5, y:\s*LOCATION_MAP_MARKER_ANCHOR_Y \}/);
  assert.match(js, /locationMapMarkers:\s*locationMapAvailable/);
  const markerPath = path.join(__dirname, "../images/icon-activity-map-marker.png");
  assert.equal(fs.existsSync(markerPath), true);
});

test("location card uses the activity coordinates for a real non-interactive map", () => {
  assert.match(wxml, /<map[\s\S]*id="qaActivityLocationMap"/);
  assert.match(wxml, /latitude="\{\{locationMapLatitude\}\}"/);
  assert.match(wxml, /longitude="\{\{locationMapLongitude\}\}"/);
  assert.match(wxml, /scale="10"/);
  assert.match(wxml, /enable-scroll="\{\{false\}\}"/);
  assert.match(wxml, /enable-zoom="\{\{false\}\}"/);
  assert.match(wxml, /enable-rotate="\{\{false\}\}"/);
  assert.match(wxml, /enable-overlooking="\{\{false\}\}"/);
  assert.match(wxml, /wx:if="\{\{locationMapAvailable\}\}"/);
  assert.match(wxml, /markers="\{\{locationMapMarkers\}\}"/);
  assert.doesNotMatch(wxml, /map-water|map-road|map-label/);
  assert.match(js, /const rawLocationMapLatitude = activity\.locationLatitude;/);
  assert.match(js, /rawLocationMapLatitude !== null/);
  assert.match(js, /rawLocationMapLongitude !== ""/);
  assert.match(js, /Number\.isFinite\(locationMapLatitude\)/);
  assert.match(js, /locationMapLatitude >= -90/);
  assert.match(js, /locationMapLongitude <= 180/);
});

test("map preview leaves dragging to the detail scroller and keeps navigation tappable", () => {
  const rules = readRules(path.join(pageDir, "activity_detail.wxss"));
  assert.equal(rules[".map-preview"]["pointer-events"], "none");
  assert.match(wxml, /<view class="map-preview">\s*<map\b/);
  assert.match(wxml, /<view class="location-meta">[\s\S]*?class="navigate-button"[^>]*bindtap="openLocation"/);
  for (const selector of [".location-card", ".location-meta", ".navigate-button"]) {
    assert.notEqual(rules[selector]["pointer-events"], "none");
  }
});

test("native map marker preserves the prototype size across viewport widths", () => {
  assert.match(js, /const LOCATION_MAP_MARKER_DESIGN_SIZE_PX = 54;/);
  assert.match(js, /LOCATION_MAP_MARKER_DESIGN_SIZE_PX \* viewportWidth \/ 390/);
  assert.match(js, /width:\s*markerSizePx/);
  assert.match(js, /height:\s*markerSizePx/);
  assert.match(js, /const LOCATION_MAP_MARKER_ANCHOR_Y = 23 \/ 54;/);
});

test("roster and signup use separate information and form drawer styles", () => {
  assert.match(wxss, /\.project-sheet[^}]*background:\s*#fff;/);
  assert.match(wxss, /\.signup-project-sheet[^}]*background:\s*#f5f5f5/);
  assert.match(wxml, /signup-project-close/);
  assert.doesNotMatch(wxml, /project-sheet-close/);
});

test("weather card matches the prototype structure and unavailable state", () => {
  assert.match(wxml, /weather-icon-wrap/);
  assert.match(wxml, /weather-humidity\.svg/);
  assert.match(wxml, /weather-wind\.svg/);
  assert.match(wxml, /weather-air-quality\.svg/);
  assert.match(wxml, />空气湿度</);
  assert.match(wxml, />风向风速</);
  assert.match(wxml, /wx:if="\{\{weather\.available\}\}" class="weather-attribution"/);
  assert.doesNotMatch(wxml, /天气暂不可用/);
});

test("activity detail uses the shared rpx safe-area resolver", () => {
  assert.match(js, /getBottomSafeAreaRpx/);
  assert.match(wxml, /bottomBarSafeAreaRpx \+ 11.54/);
  assert.match(wxml, /bottomBarHeightRpx}}rpx/);
  assert.match(wxss, /\.inv-dock[^}]*padding: 11.54rpx/);
  assert.match(wxss, /\.inv-share[^}]*height: 84.62rpx/);
});

test("D2 hero and action dock keep the cover, glass calendar and independent share button", () => {
  assert.match(wxml, /src="{{invite.cover}}"/);
  assert.match(wxml, /inv-calendar/);
  assert.match(wxml, /bindtap="showShare"/);
  assert.match(wxml, /open-type="share"/);
  assert.match(wxss, /\.inv-art[^}]*height: 711.54rpx/);
  assert.match(wxss, /\.inv-title[^}]*font-size: 61.54rpx/);
  assert.match(wxss, /\.inv-project[^}]*width: 48.6%/);
  assert.match(wxss, /\.inv-button[^}]*background: #ff9800/);
});

test("signup executes the real page handler for each role without contacting a server", async () => {
  const vm = require("node:vm");
  for (const role of ["user", "admin", "guest", "unknown", ""]) {
    const events = [];
    const app = { globalData: {
      accessToken: "test-token", userId: "123", userRole: role,
      userProfile: { nickname: "测试用户", avatarUrl: "https://example.test/avatar.png" }
    } };
    let page;
    vm.runInNewContext(js, {
      getApp: () => app,
      Page: (definition) => { page = definition; },
      require: (name) => {
        if (name === "../../services/activity") return {
          signupActivity: async () => { events.push("request"); }
        };
        if (name === "../../utils/profileUtils") return {
          isDefaultNickname: () => false, isDefaultAvatar: () => false
        };
        return {};
      },
      wx: {
        getStorageSync: () => "", showLoading() {}, hideLoading() {},
        showToast() {}, showModal: () => events.push("modal")
      },
      console
    });
    page.ask = action => { assert.equal(action, "login"); events.push("modal"); };
    page.showSignupPermissionDenied = () => events.push("denied");
    page.refreshDetail = async () => {};
    page.setData = patch => Object.assign(page.data, patch);
    const activity = { _id: 1, status: "未开始", participants: [] };
    page.directSignup(activity, []);
    await new Promise(setImmediate);
    assert.deepEqual(events, [role === "user" || role === "admin" ? "request" : "denied"], role);
    events.length = 0;
    app.globalData.accessToken = "";
    page.directSignup(activity, []);
    assert.deepEqual(events, ["modal"], "logged-out users must log in");
  }
});


test("login confirmation resumes signup after refreshing the viewer", () => {
  assert.match(js, /onSignupLoginConfirm[\s\S]*loginWithWechat[\s\S]*this.syncUser[\s\S]*this.refreshDetail[\s\S]*this.directSignup/);
  assert.match(actions, /action === "login".*onSignupLoginConfirm/);
});

test("signup ownership is matched by user id, never by nickname", () => {
  const raw = {
    id: 52,
    name: "同名测试",
    status: "未开始",
    start_time: "2026-10-18T10:00:00",
    end_time: "2026-10-18T12:00:00",
    signup_enabled: true,
    participants: [{ user_id: 11, display_nickname: "同名", created_at: "2026-10-01T10:00:00" }]
  };
  const otherUser = enrichSingleActivity(raw, "10", new Date("2026-10-01T11:00:00"));
  assert.equal(otherUser.hasSignedUp, false);
  const sameUser = enrichSingleActivity({ ...raw, participants: [{ ...raw.participants[0], user_id: 10 }] }, "10", new Date("2026-10-01T11:00:00"));
  assert.equal(sameUser.hasSignedUp, true);
  const noUserId = enrichSingleActivity(raw, "", new Date("2026-10-01T11:00:00"));
  assert.equal(noUserId.hasSignedUp, false);
});

test("home cache recomputes both participation flags by user id only", () => {
  const source = fs.readFileSync(path.join(__dirname, "../pages/activity_list/activity_list.js"), "utf8");
  const start = source.indexOf("function reapplyListParticipationFlags(");
  const end = source.indexOf("function pickCardMediaMetaFromDataset(", start);
  assert.ok(start >= 0 && end > start);
  const recompute = require("node:vm").runInNewContext(`${source.slice(start, end)}; reapplyListParticipationFlags`);
  const cached = [{
    hasSignedUp: true, hasCheckedIn: true,
    participants: [{ userId: 11, name: "同名", checkedInAt: "2026-10-01T12:00:00" }]
  }];
  const other = recompute(cached, "10", "同名")[0];
  assert.equal(other.hasSignedUp, false);
  assert.equal(other.hasCheckedIn, false);
  const self = recompute(cached, "11", "改过昵称")[0];
  assert.equal(self.hasSignedUp, true);
  assert.equal(self.hasCheckedIn, true);
  const legacy = recompute([{ participants: ["同名"] }], "10", "同名")[0];
  assert.equal(legacy.hasSignedUp, false);
  assert.equal(legacy.hasCheckedIn, false);
});


test("activity detail back navigation stays outside scroll content without adding a backdrop", () => {
  const scrollContent = wxml.match(/<scroll-view\b[\s\S]*?<\/scroll-view>/)[0];
  assert.doesNotMatch(scrollContent, /bindtap="onTapBack"/);
  const fixedNavbar = wxml.match(/<view class="custom-navbar custom-navbar--fixed"[\s\S]*?<\/view>\s*<\/view>\s*<\/view>/)[0];
  assert.match(fixedNavbar, /padding-top: \{\{statusBarHeight\}\}px/);
  assert.match(fixedNavbar, /bindtap="onTapBack"/);
  assert.match(fixedNavbar, /aria-label="返回"/);
  assert.match(wxss, /\.custom-navbar--fixed\s*\{[^}]*position:\s*fixed;[^}]*right:\s*auto;[^}]*width:\s*120rpx;/s);
  assert.doesNotMatch(wxss, /\.nav-back--floating|\.nav-back-floating-hover/);
});
