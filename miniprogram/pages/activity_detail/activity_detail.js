const app = getApp();
const { invitation, setInviteBar, loadingBase, rememberBase, loadingLayout, defaultLoadingLayout } = require("../../utils/invitation");
const inviteActions = require("./inviteActions");
const activityService = require("../../services/activity");
const { logPageError } = require("../../services/logger");
const authService = require("../../services/auth");
const userService = require("../../services/user");
const {
  enrichSingleActivity,
  DEFAULT_AVATAR
} = require("../../utils/activityEnrich");
const { buildActivityShareAppMessageOptions } = require("../../utils/shareActivity");
const { isDefaultNickname, isDefaultAvatar, isTemporaryAvatarUrl } = require("../../utils/profileUtils");
const { orderParticipantsForDrawerRecentFirst } = require("../../utils/participantSort");
const { resolveLocalMediaUrl, isLocalTestMediaUrl, getApiEnvironment } = require("../../services/config");
const { chooseUploadedAvatar } = require("../../utils/avatarPicker");
const { getBottomSafeAreaRpx, getBottomContentInsetRpx, getWindowInfoCompat } = require("../../utils/safeArea");
const { resolveActivityWeather } = require("../../utils/activityWeatherCache");
const { animateSignupConfetti } = require("../../utils/signupConfetti");
const {
  formatActivityDate,
  formatActivityTime,
  truncateActivityTitle,
  formatHeroMeta,
  calculateDistanceMeters,
  formatDistance,
  buildWeatherView,
  resolvePrimaryAction
} = require("../../utils/activityDetail");

const LOCAL_TEST_AVATAR_PREFIX = "/images/avatars";
const PROFILE_EDIT_DEFAULT_AVATAR = "/images/default-avatar.svg";

function normalizeProfileAvatarForModal(url) {
  const value = (url && String(url).trim()) || "";
  if (!value) return "";
  if (value.toLowerCase().includes("example.com/")) return PROFILE_EDIT_DEFAULT_AVATAR;
  if (value.startsWith("/media/")) {
    const m = value.match(/test-avatar-(\d{2})\.svg$/i);
    return m ? `${LOCAL_TEST_AVATAR_PREFIX}/test-avatar-${m[1]}.svg` : PROFILE_EDIT_DEFAULT_AVATAR;
  }
  if (value.startsWith("media/")) {
    const m = value.match(/test-avatar-(\d{2})\.svg$/i);
    return m ? `${LOCAL_TEST_AVATAR_PREFIX}/test-avatar-${m[1]}.svg` : PROFILE_EDIT_DEFAULT_AVATAR;
  }
  if (value.toLowerCase().startsWith("http://")) {
    const resolved = resolveLocalMediaUrl(value);
    return isLocalTestMediaUrl(value) ? resolved : PROFILE_EDIT_DEFAULT_AVATAR;
  }
  return value;
}

const LOCATION_MAP_MARKER_ICON = "/images/icon-activity-map-marker.png";
const LOCATION_MAP_MARKER_DESIGN_SIZE_PX = 54;
const LOCATION_MAP_MARKER_ANCHOR_Y = 23 / 54;
const DETAIL_ENTRANCE_FRAME_MS = 17;
const DETAIL_ENTRANCE_DURATION_MS = 350;
const BACK_TO_TOP_THRESHOLD_RPX = 375;

function getProjectMembersDrawerHeightRpx(rowCount, safeBottomRpx) {
  const count = Math.max(0, Math.floor(Number(rowCount) || 0));
  const safeBottom = Math.max(0, Number(safeBottomRpx) || 0);
  // 与报名人数抽屉共用同一套外壳高度节奏；子项目列表不再使用 page-container 默认高度。
  const fixedChromeRpx = 130.77 + 15.38 + 153.85 + 15.38 + 61.54 + 30.77 + safeBottom;
  const bodyRpx = count > 0
    ? count * 123.08 + Math.max(0, count - 1) * 7.69
    : 576.92;
  return Math.min(1384.62, fixedChromeRpx + bodyRpx);
}

function buildLocationMapMarkers(latitude, longitude, windowWidthPx) {
  const viewportWidth = Number(windowWidthPx) > 0 ? Number(windowWidthPx) : 390;
  const markerSizePx = Math.max(1, Math.round(LOCATION_MAP_MARKER_DESIGN_SIZE_PX * viewportWidth / 390));
  return [{
    id: 1,
    latitude,
    longitude,
    iconPath: LOCATION_MAP_MARKER_ICON,
    width: markerSizePx,
    height: markerSizePx,
    anchor: { x: 0.5, y: LOCATION_MAP_MARKER_ANCHOR_Y }
  }];
}

Page({
  ...inviteActions,
  data: {
    sheet: "", invite: {}, album: [], albumOpen: false, voteIndex: -1, busy: false,
    signupNote: "", signupHint: "", changing: false,
    statusBarHeight: 20,
    safeBottomRpx: 0,
    signupBottomInsetRpx: 0,
    bottomBarSafeAreaRpx: 0,
    bottomBarHeightRpx: 107.69,
    showBackToTop: false,
    darkNavigation: false,
    detailScrollTop: 0,
    activityId: "",
    activity: null,
    loading: true,
    layout: defaultLoadingLayout,
    detailSkeletonLeaving: false,
    detailContentVisible: false,
    loadError: "",
    isAdmin: false,
    canManageActivity: false,
    myUserId: "",
    myNickname: "",
    showParticipantsDrawer: false,
    subItemSignupContainerRendered: false,
    showSubItemSignup: false,
    signupOptions: [],
    signupSelection: [],
    signupSubmitting: false,
    showSignupConfetti: false,
    signupSheetContentHeightRpx: 742.31,
    projectMembersContainerRendered: false,
    showProjectMembers: false,
    projectMembers: [],
    projectMembersDrawerHeightRpx: 576.92,
    projectMembersDrawerMaxHeightRpx: 1384.62,
    projectMemberTitle: "",
    participantDrawerList: [],
    rosterError: "",
    participantCurrentText: "0",
    participantMaxText: "",
    participantHasLimit: false,
    activityDateText: "—",
    activityTimeText: "—",
    heroMetaText: "",
    activityTitleText: "",
    detailStatusClass: "status-pill-signup",
    locationDistanceText: "",
    locationMapAvailable: false,
    locationMapLatitude: 0,
    locationMapLongitude: 0,
    locationMapMarkers: [],
    weather: {
      loading: true,
      available: false,
      message: "天气加载中…",
      attribution: "天气服务驱动 by QWeather"
    },
    primaryActionLabel: "已停止报名",
    primaryActionDisabled: true,
    primaryActionType: "none",
    sharePreviewImageUrl: "",
    activityParticipantCount: 0,
    showSignupProfileModal: false,
    signupProfileNickname: "",
    signupProfileAvatarUrl: "",
    signupProfileHint: "以下内容将公开展示，上传即视为同意",
    signupProfileCanSubmit: false
  },

  _detailRequestId: 0,
  _locationRequestId: 0,
  _hasShownOnce: false,
  _windowWidthPx: 390,
  _backToTopThresholdPx: BACK_TO_TOP_THRESHOLD_RPX * 390 / 750,

  onResize() {
    if (this._detailUnloaded) return;
    try {
      const win = getWindowInfoCompat();
      const statusBarHeight = win.statusBarHeight || 20;
      this._windowWidthPx = Number(win.windowWidth) > 0 ? Number(win.windowWidth) : 390;
      const safeBottomRpx = getBottomSafeAreaRpx();
      // 与编辑活动页一致：按钮底缘相对系统 Home Indicator 保留原型的 15px。
      // 详情按钮栏自身在按钮下方已有 11.53rpx，故比编辑页的安全区修正再减去这段空间。
      const bottomBarSafeAreaRpx = this.renderer === "webview" ?
        Math.max(0, getBottomContentInsetRpx() - 11.53) : Math.max(0, Math.round((safeBottomRpx - 21.15) * 100) / 100);
      const bottomBarHeightRpx = Math.round((107.69 + bottomBarSafeAreaRpx) * 100) / 100;
      this._backToTopThresholdPx = BACK_TO_TOP_THRESHOLD_RPX * this._windowWidthPx / 750;
      this.setData({
        statusBarHeight,
        safeBottomRpx,
        signupBottomInsetRpx: this.renderer === "webview" ? bottomBarSafeAreaRpx : safeBottomRpx,
        bottomBarSafeAreaRpx,
        bottomBarHeightRpx
      }, () => this.measureNavigationBoundary());
    } catch (e) {
      this._windowWidthPx = 390;
      this.setData({ bottomBarHeightRpx: 107.69, safeBottomRpx: 0, bottomBarSafeAreaRpx: 0, signupBottomInsetRpx: 0 });
    }
  },
  onLoad(options) {
    this._detailUnloaded = false;
    this._published = options?.published === "1";
    const id = (options && options.id) || "";
    const stack = getCurrentPages();
    const summary = stack[stack.length - 2]?.getActivityForLoading?.(id);
    this.setData({
      activityId: id, loadingBase: loadingBase(id),
      layout: { ...loadingLayout(id, summary), manage: this.resolveCanManageActivity(summary) }
    });
    this.onResize();
    if (!id) {
      this.setData({
        loading: false,
        loadError: "缺少活动 id",
        sharePreviewImageUrl: ""
      });
      return;
    }

    this.syncUser();
    this.bootstrap();
  },

  onShow() {
    this._detailHidden = false;
    setInviteBar(true);
    this.syncUser();
    if (!this.data.activityId) return;
    if (!this._hasShownOnce) {
      this._hasShownOnce = true;
      return;
    }
    return this.refreshDetail({ silent: true });
  },

  onHide() {
    this._detailHidden = true;
    this._signupConfettiAfterSheet = false;
    this.stopSignupConfetti();
    if (this._detailLoadingVisible) {
      wx.hideLoading();
      this._detailLoadingVisible = false;
    }
  },

  onUnload() {
    this._detailUnloaded = true;
    this._detailRequestId += 1;
    this.onHide();
    this._pendingExitParticipant = null;
    this._localSharePreviewSource = "";
    this._locationRequestId += 1;
    this.clearDetailEntranceTransition();
  },

  onDetailScroll(e) {
    if (this._detailUnloaded) return;
    const scrollTop = Math.max(0, Number(e.detail && e.detail.scrollTop) || 0);
    this._detailScrollTop = scrollTop;
    const showBackToTop = scrollTop >= this._backToTopThresholdPx;
    const darkNavigation = !!this.data.loadError || scrollTop >= (this._navigationBoundaryPx ?? Infinity);
    const patch = {};
    if (showBackToTop !== this.data.showBackToTop) patch.showBackToTop = showBackToTop;
    if (darkNavigation !== this.data.darkNavigation) patch.darkNavigation = darkNavigation;
    if (Object.keys(patch).length) this.setData(patch);
  },

  measureNavigationBoundary() {
    if (this._detailUnloaded || !this.data.activity || typeof this.createSelectorQuery !== "function") return;
    const activity = this.data.activity;
    const measure = () => {
      if (this._detailUnloaded || this.data.activity !== activity) return;
      this.createSelectorQuery().select(".detail-panel").boundingClientRect().exec(rects => {
        if (this._detailUnloaded || this.data.activity !== activity) return;
        const top = rects && rects[0] && rects[0].top;
        if (!Number.isFinite(top)) return;
        const scrollTop = this._detailScrollTop || 0;
        const buttonCenter = this.data.statusBarHeight + 44 * this._windowWidthPx / 750;
        this._navigationBoundaryPx = top + scrollTop - buttonCenter;
        this.onDetailScroll({detail: {scrollTop}});
      });
    };
    if (typeof wx.nextTick === "function") wx.nextTick(measure);
    else measure();
  },

  backToTop() {
    const fallback = () => {
      if (this._detailUnloaded) return;
      this.setData({detailScrollTop: this._detailScrollTop || 1}, () => {
        if (!this._detailUnloaded) this.setData({detailScrollTop: 0});
      });
    };
    if (this.renderer === "webview") return fallback();
    this.createSelectorQuery().select('.main-scroll').node().exec(result => {
      if (this._detailUnloaded) return;
      const scroller = result && result[0] && result[0].node;
      if (scroller && typeof scroller.scrollTo === 'function') {
        scroller.scrollTo({ top: 0, animated: true });
      } else fallback();
    });
  },

  syncUser() {
    const role = String(app.globalData.userRole || "");
    const isAdmin = role === "admin";
    const myUserId = app.globalData.userId || wx.getStorageSync("userId") || "";
    const myNickname = (app.globalData.userProfile?.nickname || wx.getStorageSync("userNickname") || "").trim();
    const canManageActivity = this.resolveCanManageActivity(this.data.activity, { role, myUserId });
    this.setData({ isAdmin, canManageActivity, myUserId, myNickname });
    return { isAdmin, canManageActivity, myUserId, myNickname };
  },

  resolveCanManageActivity(activity, identity = {}) {
    const role = String(identity.role || app.globalData.userRole || "");
    const myUserId = String(identity.myUserId || app.globalData.userId || "");
    if (role === "admin") return true;
    if (role !== "user" || !app.globalData.isAuthenticated || !myUserId || !activity) return false;
    return String(activity.createdBy || "") === myUserId;
  },

  openSignupProfileModal() {
    const profile = app.globalData.userProfile || {};
    const nick = profile.nickname || "";
    const avatarRaw = profile.avatarUrl || "";
    this.setData(
      {
        showSignupProfileModal: true,
        signupProfileNickname: nick,
        signupProfileAvatarUrl: normalizeProfileAvatarForModal(avatarRaw),
        signupProfileHint: "以下内容将公开展示，上传即视为同意"
      },
      () => this.updateSignupProfileValidation()
    );
  },

  closeSignupProfileModal() {
    this.setData({
      showSignupProfileModal: false,
      signupProfileCanSubmit: false
    });
  },

  onSignupProfileNicknameInput(e) {
    this.setData({ signupProfileNickname: e.detail.value || "" }, () =>
      this.updateSignupProfileValidation()
    );
  },

  onSignupProfileChooseAvatar() {
    chooseUploadedAvatar()
      .then((avatarUrl) => {
        this.setData({ signupProfileAvatarUrl: avatarUrl }, () =>
          this.updateSignupProfileValidation()
        );
      })
      .catch((error) => {
        const message = (error && error.message) || "选择头像失败";
        if (!message.includes("cancel")) {
          wx.showToast({ title: message, icon: "none" });
        }
      });
  },

  updateSignupProfileValidation() {
    const nickname = (this.data.signupProfileNickname || "").trim();
    const avatarUrl = (this.data.signupProfileAvatarUrl || "").trim();
    const canSubmit = !isDefaultNickname(nickname) && !isDefaultAvatar(avatarUrl);
    this.setData({ signupProfileCanSubmit: canSubmit });
  },

  saveSignupProfile() {
    const nickname = (this.data.signupProfileNickname || "").trim();
    const avatarUrl = (this.data.signupProfileAvatarUrl || "").trim();
    const currentAvatarUrl = (
      (app.globalData.userProfile && app.globalData.userProfile.avatarUrl) ||
      ""
    ).trim();

    if (!nickname) {
      wx.showToast({ title: "请输入昵称", icon: "none" });
      return;
    }
    if (!this.data.signupProfileCanSubmit) {
      wx.showToast({ title: "请修改昵称和头像后再进行报名", icon: "none" });
      return;
    }
    const userId = app.globalData.userId || wx.getStorageSync("userId") || "";
    if (!userId) {
      wx.showToast({ title: "用户信息异常", icon: "none" });
      return;
    }

    wx.showLoading({ title: "保存中...", mask: true });

    const avatarTask =
      avatarUrl && isTemporaryAvatarUrl(avatarUrl)
        ? userService.uploadAvatar(avatarUrl).then((res) => res.avatar_url)
        : Promise.resolve(avatarUrl || currentAvatarUrl);

    avatarTask
      .then((resolvedAvatarUrl) =>
        userService.updateMe({
          nickname,
          avatar_url: resolvedAvatarUrl || ""
        })
      )
      .then((user) => {
        app.applyCurrentUser(user);
        this.syncUser();
        this.setData({
          showSignupProfileModal: false,
          signupProfileAvatarUrl: user.avatar_url || ""
        });
        wx.hideLoading();
        wx.showToast({ title: "保存成功", icon: "success" });
        const act = this.data.activity;
        if (act) this.directSignup(act);
      })
      .catch((err) => {
        logPageError("save_signup_profile", err);
        wx.hideLoading();
        wx.showToast({ title: (err && err.message) || "保存失败", icon: "none" });
      });
  },

  bootstrap() {
    if (this._detailUnloaded || !this.data.activityId) return Promise.resolve();
    const requestId = ++this._detailRequestId;
    this.clearDetailEntranceTransition();
    this.setData({
      loading: true,
      detailSkeletonLeaving: false,
      detailContentVisible: false,
      loadError: ""
    });
    return activityService.getActivity(this.data.activityId)
      .then((raw) => {
        if (this._detailUnloaded || requestId !== this._detailRequestId) return;
        const myUserId = app.globalData.userId || wx.getStorageSync("userId") || "";
        const activity = enrichSingleActivity(raw, myUserId);
        this.applyActivity(activity, () => this.startDetailEntranceTransition());
      })
      .catch((err) => {
        if (this._detailUnloaded || requestId !== this._detailRequestId) return;
        logPageError("load_activity_detail", err);
        this.showDetailLoadError(err);
      });
  },

  showDetailLoadError(error) {
    this.clearDetailEntranceTransition();
    this.setData({
      loading: false,
      detailSkeletonLeaving: false,
      detailContentVisible: true,
      loadError: (error && error.message) || "加载失败",
      darkNavigation: true,
      sharePreviewImageUrl: ""
    });
  },

  clearDetailEntranceTransition() {
    if (this._detailEntranceFrameTimer) clearTimeout(this._detailEntranceFrameTimer);
    if (this._detailSkeletonExitTimer) clearTimeout(this._detailSkeletonExitTimer);
    this._detailEntranceFrameTimer = null;
    this._detailSkeletonExitTimer = null;
  },

  startDetailEntranceTransition() {
    this.clearDetailEntranceTransition();
    this.setData({
      loading: false,
      loadError: "",
      detailSkeletonLeaving: true,
      detailContentVisible: false
    }, () => {
      const revealContent = () => {
        if (this._detailUnloaded) return;
        this._detailEntranceFrameTimer = setTimeout(() => {
          this._detailEntranceFrameTimer = null;
          if (this._detailUnloaded) return;
          this.setData({ detailContentVisible: true }, () => {
            this._detailSkeletonExitTimer = setTimeout(() => {
              this._detailSkeletonExitTimer = null;
              this.setData({ detailSkeletonLeaving: false });
            }, DETAIL_ENTRANCE_DURATION_MS);
          });
        }, DETAIL_ENTRANCE_FRAME_MS);
      };
      if (typeof wx !== "undefined" && typeof wx.nextTick === "function") wx.nextTick(revealContent);
      else revealContent();
    });
  },

  stopPropagation() {},

  refreshDetail(options = {}) {
    const { silent } = options;
    if (this._detailUnloaded || !this.data.activityId) return Promise.resolve();
    const requestId = ++this._detailRequestId;
    if (!silent) {
      wx.showLoading({ title: "刷新中..." });
      this._detailLoadingVisible = true;
    }
    return activityService.getActivity(this.data.activityId)
      .then((raw) => {
        if (this._detailUnloaded || requestId !== this._detailRequestId) return;
        const myUserId = app.globalData.userId || wx.getStorageSync("userId") || "";
        const activity = enrichSingleActivity(raw, myUserId);
        this.applyActivity(activity, this.data.loading ? () => this.startDetailEntranceTransition() : undefined, options.rosterOnly);
        return true;
      })
      .catch((err) => {
        if (this._detailUnloaded || requestId !== this._detailRequestId) return;
        logPageError("refresh_activity_detail", err);
        if (this.data.loading) this.showDetailLoadError(err);
        if (!silent || options.reportError) {
          wx.showToast({ title: (err && err.message) || "刷新失败", icon: "none" });
        }
        return false;
      })
      .finally(() => {
        if (!this._detailUnloaded && requestId === this._detailRequestId && this._detailLoadingVisible) {
          wx.hideLoading();
          this._detailLoadingVisible = false;
        }
      });
  },

  applyActivity(activity, onApplied, rosterOnly = false) {
    const previous = this.data.activity;
    const keepDistance = rosterOnly && previous &&
      previous.locationLatitude === activity.locationLatitude && previous.locationLongitude === activity.locationLongitude;
    const canManageActivity = this.resolveCanManageActivity(activity);
    const max = activity.maxParticipants;
    const n = (activity.participants || []).length;
    const participantCurrentText = `${n}`;
    const participantMaxText = max != null ? `${max}` : "";
    const participantHasLimit = max != null;
    const rawParts = orderParticipantsForDrawerRecentFirst(activity.participants || []);
    const participantDrawerList = rawParts.map((p, i) => {
      if (typeof p === "string") {
        return {
          rowKey: `p-str-${i}`,
          id: "",
          name: p,
          userId: null,
          avatarUrl: DEFAULT_AVATAR,
          checkedInAt: "",
          checkedInAtRaw: "",
          checkinLocationName: "",
          checkinAddress: ""
        };
      }
      const o = p && typeof p === "object" ? p : {};
      return {
        rowKey: o.id != null && o.id !== "" ? `p-id-${o.id}` : `p-idx-${i}`,
        id: o.id != null ? o.id : "",
        name: o.name || "未命名",
        userId: o.userId != null ? o.userId : null,
        avatarUrl: o.avatarUrl || DEFAULT_AVATAR,
        checkedInAt: o.checkedInAt || "",
        checkedInAtRaw: o.checkedInAtRaw || "",
        checkinLocationName: o.checkinLocationName || "",
        checkinAddress: o.checkinAddress || ""
      };
    });

    const invite = invitation(activity, this.data.myUserId);
    rememberBase(this.data.activityId, invite.base, loadingLayout(this.data.activityId, activity));
    if (invite.ended) {
      // Keep the recent-first order within each group.
      participantDrawerList.sort((a, b) => Number(!!b.checkedInAt) - Number(!!a.checkedInAt));
      const present = participantDrawerList.filter(person => person.checkedInAt).length;
      if (present) participantDrawerList[0].groupLabel = `已签到 · ${present} 人`;
      if (present < participantDrawerList.length) {
        participantDrawerList[present].groupLabel = `未签到 · ${participantDrawerList.length - present} 人`;
      }
    }
    const primaryAction = resolvePrimaryAction(activity);
    if (invite.wait) {
      primaryAction.action = "wait";
      primaryAction.label = activity.waitPosition ? "我的候补 · 第 " + activity.waitPosition + " 位" : "加入候补 · " + activity.waitCount + " 人排队";
      primaryAction.disabled = false;
    } else if (invite.ready && primaryAction.action === "signup") {
      primaryAction.label = "已轮到你 · 确认报名";
    } else if (invite.paused && !activity.hasSignedUp) primaryAction.label = "已暂停报名";
    else if (canManageActivity && invite.upcoming && invite.projects.length && primaryAction.action === "signup") primaryAction.label = "选择项目报名";
    for (const person of participantDrawerList) {
      const source = activity.participants.find(p => p.id === person.id);
      person.projects = invite.projects.filter(i => source?.subItemIds?.includes(i.id)).map(i => i.name).join("、");
      person.note = activity.signupNotes?.[person.id] || "";
    }
    const detailStatusClass = activity.detailStatusTag === "进行中"
      ? "status-pill-ongoing"
      : (["已结束", "已取消", "已流局"].includes(activity.detailStatusTag)
        ? "status-pill-ended"
        : "status-pill-signup");
    const rawLocationMapLatitude = activity.locationLatitude;
    const rawLocationMapLongitude = activity.locationLongitude;
    const locationMapLatitude = Number(rawLocationMapLatitude);
    const locationMapLongitude = Number(rawLocationMapLongitude);
    const locationMapAvailable =
      rawLocationMapLatitude !== null &&
      rawLocationMapLatitude !== undefined &&
      rawLocationMapLatitude !== "" &&
      rawLocationMapLongitude !== null &&
      rawLocationMapLongitude !== undefined &&
      rawLocationMapLongitude !== "" &&
      Number.isFinite(locationMapLatitude) &&
      Number.isFinite(locationMapLongitude) &&
      locationMapLatitude >= -90 &&
      locationMapLatitude <= 90 &&
      locationMapLongitude >= -180 &&
      locationMapLongitude <= 180;

    const shareSource = activity.sharePreviewImageUrl || "";
    const useLocalShareImage = getApiEnvironment() === "test" && isLocalTestMediaUrl(shareSource);
    if (!useLocalShareImage) this._localSharePreviewSource = "";
    const localShareImage = useLocalShareImage && this._localSharePreviewSource === shareSource
      ? this._localSharePreviewPath || "" : "";

    this.setData({
      activity, invite, voteIndex: -1,
      loadError: "",
      canManageActivity,
      participantDrawerList,
      rosterError: "",
      participantCurrentText,
      participantMaxText,
      participantHasLimit,
      activityParticipantCount: n,
      activityDateText: formatActivityDate(activity.startTime),
      activityTimeText: formatActivityTime(activity.startTime, activity.endTime),
      heroMetaText: formatHeroMeta(activity),
      activityTitleText: truncateActivityTitle(activity.name),
      detailStatusClass,
      locationMapAvailable,
      locationMapLatitude: locationMapAvailable ? locationMapLatitude : 0,
      locationMapLongitude: locationMapAvailable ? locationMapLongitude : 0,
      locationMapMarkers: locationMapAvailable
        ? buildLocationMapMarkers(locationMapLatitude, locationMapLongitude, this._windowWidthPx)
        : [],
      primaryActionLabel: primaryAction.label,
      primaryActionDisabled: primaryAction.disabled,
      primaryActionType: primaryAction.action,
      locationDistanceText: keepDistance ? this.data.locationDistanceText : "",
      sharePreviewImageUrl: useLocalShareImage ? localShareImage : shareSource,
      weather: buildWeatherView(resolveActivityWeather(activity))
    }, () => {
      this.measureNavigationBoundary();
      if (typeof onApplied === "function") onApplied();
    });
    if (this._published) {
      this._published = false;
      wx.showToast({ title: "已发布，邀请朋友一起参加", icon: "none" });
    }
    if (invite.ended && (!rosterOnly || previous?.status !== "已结束")) this.loadAlbum();
    if (useLocalShareImage) this.preloadLocalTestShareImage(shareSource);
    if (!keepDistance) this.loadLocationDistance(activity);
  },

  preloadLocalTestShareImage(source) {
    if (this._localSharePreviewSource === source || typeof wx.downloadFile !== "function") return;
    this._localSharePreviewSource = source;
    this._localSharePreviewPath = "";
    // 真机调试中 HTTP 局域网地址不是有效的分享 imageUrl；进入详情时预取静态 PNG。
    // 分享按钮不等待下载：尚未就绪时使用微信的默认截图。
    wx.downloadFile({
      url: resolveLocalMediaUrl(source),
      success: (result) => {
        if (this._detailUnloaded || this._localSharePreviewSource !== source) return;
        if (result.statusCode !== 200 || !result.tempFilePath) return;
        this._localSharePreviewPath = result.tempFilePath;
        this.setData({ sharePreviewImageUrl: result.tempFilePath });
      }
    });
  },

  loadLocationDistance(activity) {
    const rawLatitude = activity && activity.locationLatitude;
    const rawLongitude = activity && activity.locationLongitude;
    const latitude = Number(rawLatitude);
    const longitude = Number(rawLongitude);
    const requestId = ++this._locationRequestId;
    if (
      rawLatitude == null || rawLongitude == null ||
      String(rawLatitude).trim() === "" || String(rawLongitude).trim() === "" ||
      !Number.isFinite(latitude) || !Number.isFinite(longitude) ||
      latitude < -90 || latitude > 90 || longitude < -180 || longitude > 180 ||
      !wx.getLocation
    ) {
      this.setData({ locationDistanceText: "" });
      return;
    }
    wx.getLocation({
      type: "gcj02",
      success: (result) => {
        if (requestId !== this._locationRequestId) return;
        const distance = calculateDistanceMeters(
          result.latitude,
          result.longitude,
          latitude,
          longitude
        );
        this.setData({ locationDistanceText: formatDistance(distance) });
      },
      fail: () => {
        if (requestId === this._locationRequestId) {
          this.setData({ locationDistanceText: "" });
        }
      }
    });
  },

  openLocation() {
    const activity = this.data.activity;
    const rawLatitude = activity && activity.locationLatitude;
    const rawLongitude = activity && activity.locationLongitude;
    const latitude = Number(rawLatitude);
    const longitude = Number(rawLongitude);
    if (
      rawLatitude == null || rawLongitude == null ||
      String(rawLatitude).trim() === "" || String(rawLongitude).trim() === "" ||
      !Number.isFinite(latitude) || !Number.isFinite(longitude) ||
      latitude < -90 || latitude > 90 || longitude < -180 || longitude > 180
    ) {
      wx.showToast({ title: "该活动暂无可导航地点", icon: "none" });
      return;
    }
    wx.openLocation({
      latitude,
      longitude,
      name: activity.locationName || "活动地点",
      address: activity.locationAddress || "",
      scale: 16
    });
  },

  onTapPrimaryAction() {
    if (this.data.primaryActionDisabled) return;
    if (this.data.primaryActionType === "wait" && this.data.activity.waitPosition) return this.setData({ sheet: "wait" });
    if (this.data.primaryActionType === "signup" || this.data.primaryActionType === "wait") return this.onTapSignup();
    if (this.data.primaryActionType === "cancel") return this.onTapCancelSignup();
    if (this.data.primaryActionType === "checkin") return this.onTapCheckin();
  },

  onTapBack() {
    if (this.data.albumOpen) return this.setData({ albumOpen: false });
    const pages = getCurrentPages();
    if (pages.length > 1) {
      wx.navigateBack();
    } else {
      wx.switchTab({ url: "/pages/activity_list/activity_list" });
    }
  },

  closeSubItemSignup() {
    if (!this.data.signupSubmitting) this.setData({ showSubItemSignup: false });
  },

  onSubItemSignupBeforeLeave() {
    if (this.data.showSubItemSignup) this.setData({ showSubItemSignup: false });
  },

  onSubItemSignupAfterLeave() {
    if (!this.data.showSubItemSignup && this.data.subItemSignupContainerRendered) {
      this.setData({ subItemSignupContainerRendered: false });
      if (this._signupConfettiAfterSheet) {
        this._signupConfettiAfterSheet = false;
        this.setData({ sheet: "receipt", receiptTitle: this._signupReceipt });
        this.playSignupConfetti();
      }
    }
  },

  playSignupConfetti() {
    if (this._detailHidden || this._detailUnloaded) return;
    this.stopSignupConfetti();
    const run = { cancel: null };
    this._signupConfetti = run;
    this.setData({ showSignupConfetti: true }, () => {
      if (this._signupConfetti !== run) return;
      this.createSelectorQuery().select("#signup-confetti-canvas").fields({ node: true, size: true }).exec(results => {
        if (this._signupConfetti !== run) return;
        const info = results && results[0];
        if (info && info.node && info.width > 0 && info.height > 0) {
          run.cancel = animateSignupConfetti(info.node, info.width, info.height, getWindowInfoCompat().pixelRatio, () => {
            if (this._signupConfetti === run) this.stopSignupConfetti();
          });
        }
        if (!run.cancel) this.stopSignupConfetti();
      });
    });
  },

  stopSignupConfetti() {
    const run = this._signupConfetti;
    this._signupConfetti = null;
    if (run && run.cancel) run.cancel();
    if (!this._detailUnloaded && this.data.showSignupConfetti) this.setData({ showSignupConfetti: false });
  },

  toggleSignupOption(e) {
    if (this.data.signupSubmitting) return;
    const id = Number(e.currentTarget.dataset.id);
    const options = this.data.signupOptions.map(item => item.id === id && !item.full ? { ...item, selected: !item.selected } : item);
    this.setData({ signupOptions: options, signupSelection: options.filter(item => item.selected).map(item => item.id) });
  },
  confirmSubItemSignup() {
    if ((!this.data.signupOptions.length || this.data.signupSelection.length) && !this.data.signupSubmitting) {
      this.directSignup(this.data.activity, this.data.signupSelection);
    }
  },
  openProjectMembers(e) {
    const id = Number(e.currentTarget.dataset.id);
    const project = (this.data.activity.subItems || []).find(item => item.id === id);
    if (!project) return;
    const projectMembers = (this.data.activity.participants || [])
      .filter(person => {
        const ids = person && (person.subItemIds || person.sub_item_ids || []);
        return Array.isArray(ids) && ids.some(value => Number(value) === id);
      })
      .map((person, index) => ({
        id: person.id != null ? person.id : `project-member-${index}`,
        userId: person.userId != null ? person.userId : person.user_id != null ? person.user_id : null,
        name: person.name || person.nickname || person.displayNickname || person.display_nickname || "未命名",
        avatarUrl: person.avatarUrl || person.avatar_url || person.displayAvatarUrl || person.display_avatar_url || DEFAULT_AVATAR
      }));
    this.setData({
      projectMembersContainerRendered: true,
      showProjectMembers: false,
      projectMemberTitle: project.name, projectCapacity: project.max_participants,
      projectMembers,
      projectMembersDrawerHeightRpx: getProjectMembersDrawerHeightRpx(projectMembers.length, this.data.safeBottomRpx)
    }, () => {
      wx.nextTick(() => this.setData({ showProjectMembers: true }));
    });
  },
  closeProjectMembers() { this.setData({ showProjectMembers: false }); },

  onProjectMembersBeforeLeave() {
    if (this.data.showProjectMembers) this.setData({ showProjectMembers: false });
  },

  onProjectMembersAfterLeave() {
    if (!this.data.showProjectMembers && this.data.projectMembersContainerRendered) {
      this.setData({ projectMembersContainerRendered: false });
    }
  },

  openParticipantsDrawer() {
    this.setData({ sheet: "people" });
    if (["进行中", "已结束"].includes(this.data.activity?.status)) {
      return this.refreshDetail({ silent: true, reportError: true, rosterOnly: true });
    }
  },

  closeParticipantsDrawer() {
    this.setData({ showParticipantsDrawer: false });
  },

  openAdminEdit(quota = false) {
    const activity = this.data.activity;
    if (
      !this.data.canManageActivity ||
      !activity ||
      !activity._id ||
      (!this.data.isAdmin && activity.status === "已结束")
    ) return;
    const activityId = encodeURIComponent(String(activity._id));
    wx.navigateTo({
      url: `/pages/activity_edit/activity_edit?id=${activityId}${quota === true ? "&quota=1" : ""}`,
      success: (res) => {
        if (res && res.eventChannel) res.eventChannel.emit("initActivityEdit", { activity });
      },
      fail: (error) => {
        logPageError("open_activity_editor", error);
        wx.showToast({ title: "打开编辑页失败，请重试", icon: "none" });
      }
    });
  },

  onTapSignup() {
    const activity = this.data.activity;
    if (!activity) return;
    this.directSignup(activity);
  },

  onTapCheckin() {
    const activity = this.data.activity;
    if (!activity) return;
    this.checkinActivity(activity);
  },

  onTapCancelSignup() {
    const activity = this.data.activity;
    if (!activity || !activity.hasSignedUp || activity.hasCheckedIn) return;
    const myUserId = this.data.myUserId || wx.getStorageSync("userId") || "";
    const myNickname = (this.data.myNickname || "").trim();
    const rows = this.data.participantDrawerList || [];
    const mine = rows.find((row) => {
      if (!row) return false;
      if (myUserId && row.userId && String(row.userId) === String(myUserId)) return true;
      return !myUserId && myNickname && row.name === myNickname;
    });
    if (!mine || !mine.id) {
      wx.showToast({ title: "未找到你的报名记录", icon: "none" });
      return;
    }
    this.showExitActivityDialog(mine.id, mine.name || "我", activity);
  },

  showExitActivityDialog(participantId, name) {
    this.ask("exit", { id: participantId, name });
  },
  showSignupPermissionDenied() { this.ask("permission"); },

  async onSignupLoginConfirm(action) {
    const id = this.data.activityId;
    const stillOpen = () => !this._detailUnloaded && !this._detailHidden &&
      this.data.activityId === id && this.data.sheet === "confirm" &&
      this.data.confirmation?.action === action;
    this.setData({ busy: true });
    try {
      await authService.loginWithWechat(app);
    } catch (err) {
      if (stillOpen()) wx.showToast({
        title: err?.message || "微信登录失败，请重试", icon: "none", duration: 3000
      });
      return;
    } finally {
      if (!this._detailUnloaded) this.setData({ busy: false });
    }
    if (!stillOpen()) return;
    this.syncUser();
    if (action === "loginMemory") return this.postMoment();
    this.closeSheet();
    await this.refreshDetail({ silent: true });
    if (!this._detailUnloaded && !this._detailHidden && this.data.activityId === id && this.data.activity) {
      this.directSignup(this.data.activity);
    }
  },

  directSignup(activity, selectedIds) {
    if (this.data.signupSubmitting) return;
    if (activity.status === "已结束" || activity.status === "已取消" || activity.status === "已流局") {
      wx.showToast({ title: "该活动已结束、取消或流局", icon: "none" });
      return;
    }
    if (activity.isSignupClosed) {
      wx.showToast({ title: "活动已停止报名", icon: "none" });
      return;
    }
    if (activity.isFull && !this.data.invite.wait && !activity.hasSignedUp) {
      wx.showToast({ title: "报名失败，活动参与人数已达上限", icon: "none" });
      return;
    }
    const accessToken = app.globalData.accessToken || wx.getStorageSync("accessToken") || "";
    const userId = app.globalData.userId || wx.getStorageSync("userId") || "";
    const profile = app.globalData.userProfile || null;
    if (!accessToken || !userId || !profile) {
      this.ask("login");
      return;
    }
    const userRole = app.globalData.userRole || wx.getStorageSync("userRole") || "guest";
    if (userRole !== "user" && userRole !== "admin") {
      this.showSignupPermissionDenied();
      return;
    }
    const nickname = app.globalData.userProfile?.nickname?.trim();
    const avatarUrl = (app.globalData.userProfile && app.globalData.userProfile.avatarUrl) || "";
    if (isDefaultNickname(nickname) || isDefaultAvatar(avatarUrl)) {
      this.openSignupProfileModal();
      return;
    }
    if (this.data.invite.wait && !activity.hasSignedUp) {
      return this.runAction(() => activityService.waitlist(activity._id, true), "wait");
    }
    const participants = activity.participants || [];
    const myUserId = app.globalData.userId || wx.getStorageSync("userId") || "";
    if (
      !(this.data.changing && Array.isArray(selectedIds)) && myUserId &&
      participants.some(
        (p) => typeof p === "object" && p.userId != null && String(p.userId) === String(myUserId)
      )
    ) {
      wx.showToast({ title: "您已报名", icon: "none" });
      this.refreshDetail({ silent: true });
      return;
    }
    if (!Array.isArray(selectedIds)) return this.openSelection(false);
    if ((activity.subItems || []).length && !selectedIds.length) return;
    this.setData({ signupSubmitting: true });
    wx.showLoading({ title: "报名中..." });
    activityService
      .signupActivity(activity._id, selectedIds || [], this.data.signupNote, this.data.changing)
      .then(() => {
        wx.hideLoading();
        const waitForSheet = this.data.subItemSignupContainerRendered;
        this._signupReceipt = this.data.changing ? "报名已修改" : "报名成功";
        this._signupConfettiAfterSheet = waitForSheet && !this._detailHidden && !this._detailUnloaded;
        this.setData({ showSubItemSignup: false, signupSelection: [] });
        if (!waitForSheet) this.playSignupConfetti();
        if (!waitForSheet) wx.showToast({ title: this._signupReceipt, icon: "success" });
        return this.refreshDetail({ silent: true });
      })
      .catch((err) => {
        logPageError("signup_activity", err);
        wx.hideLoading();
        const msg = (err && err.message) || "";
        if (/子项目(人数)?已满/.test(msg) || msg.includes("项目余位")) {
          return this.refreshDetail({ silent: true }).then(() => {
            if (!this._detailUnloaded && this.data.showSubItemSignup) this.openSelection(this.data.changing, selectedIds, "项目余位刚刚变化，请重新确认。");
          });
        }
        if (
          msg.includes("disabled") ||
          msg.includes("未开放") ||
          msg.includes("deadline") ||
          msg.includes("passed") ||
          msg.includes("截止")
        ) {
          wx.showToast({ title: "活动已停止报名", icon: "none" });
        } else if (msg.includes("已报名") || msg.toLowerCase().includes("already")) {
          wx.showToast({ title: "您已报名", icon: "none" });
          this.refreshDetail({ silent: true });
        } else {
          wx.showToast({ title: msg || "报名失败", icon: "none" });
        }
        this.setData({ showSubItemSignup: false, signupSelection: [] });
        return this.refreshDetail({ silent: true });
      }).finally(() => this.setData({ signupSubmitting: false }));
  },

  checkinActivity(activity) {
    if (activity.status !== "进行中") {
      wx.showToast({ title: "仅进行中的活动可以签到", icon: "none" });
      return;
    }
    if (!activity.locationLatitude || !activity.locationLongitude) {
      wx.showToast({ title: "活动未设置地点，无法签到", icon: "none" });
      return;
    }
    if (!activity.hasSignedUp) {
      wx.showToast({ title: "请先报名后再签到", icon: "none" });
      return;
    }
    const nickname =
      (app.globalData.userProfile && app.globalData.userProfile.nickname && app.globalData.userProfile.nickname.trim()) ||
      this.data.myNickname ||
      "";
    if (!nickname) {
      wx.showToast({ title: "请先在「我的」页面完善昵称", icon: "none" });
      return;
    }
    wx.navigateTo({
      url: "/pages/checkin_map/checkin_map",
      success: (res) => {
        if (res && res.eventChannel) {
          res.eventChannel.emit("initCheckin", { activity, nickname });
        }
      }
    });
  },

  onShareAppMessage() {
    return buildActivityShareAppMessageOptions(
      this.data.activity,
      this.data.sharePreviewImageUrl
    );
  }
});
