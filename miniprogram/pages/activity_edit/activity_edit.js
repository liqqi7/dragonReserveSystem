const app = getApp();
const activityService = require("../../services/activity");
const { logPageError } = require("../../services/logger");
const { buildEditForm, validateActivityForm, buildActivityPayload, normalizeSubItems } = require("../../utils/activityForm");
const { adaptActivity } = require("../../utils/activityEnrich");
const { getWindowInfoCompat, getBottomSafeAreaRpx, getBottomContentInsetRpx } = require("../../utils/safeArea");

function formatDateLabel(dateValue, timeValue) {
  if (!dateValue || !timeValue) return "";
  return `${String(dateValue).replace(/-/g, "/")} ${timeValue}`;
}

const { editor } = require("../../utils/inviteEditor");
const { applyCoverTheme, loadingBase, loadingLayout, defaultLoadingLayout } = require("../../utils/invitation");
Page({
  ...editor,
  data: {
    sheet: "", preview: false, invite: {}, safeBottomRpx: 0,
    loading: true,
    layout: defaultLoadingLayout,
    saving: false,
    form: {},
    selectedCover: {},
    coverImageSrc: "",
    coverImageMounted: false,
    coverImageState: "empty",
    coverFadePhase: "a",
    coverImageFallbackTried: false,
    participantCount: 0,
    minParticipants: 3,
    locationDisabled: false,
    coverPickerVisible: false,
    pickerVisible: false,
    pickerTarget: "start",
    pickerValue: "",
    startLabel: "",
    endLabel: "",
    statusBarHeight: 20,
    footerSafeAreaRpx: 0,
    activityId: ""
  },

  onLoad(options = {}) {
    const token = app.globalData.accessToken || wx.getStorageSync("accessToken");
    if (!app.globalData.isAuthenticated || !token || !["user", "admin"].includes(app.globalData.userRole)) {
      wx.navigateBack();
      return;
    }
    const activityId = String(options.id || options.activityId || "").trim();
    if (!activityId) {
      wx.showToast({ title: "活动信息缺失", icon: "none" });
      wx.navigateBack();
      return;
    }
    this.onResize();
    this._openQuota = options.quota === "1";
    this.setData({ activityId, loadingBase: loadingBase(activityId), layout: loadingLayout(activityId) });
    const channel = this.getOpenerEventChannel && this.getOpenerEventChannel();
    if (channel && typeof channel.on === "function") {
      channel.on("initActivityEdit", ({ activity } = {}) => {
        if (this._unloaded || !activity || String(activity._id) !== activityId) return;
        this._prefilled = true;
        this.applyActivity(activity);
      });
    }
  },

  onShow() {
    this._pageVisible = true;
    this.syncEditorBar();
  },
  onHide() {
    this._pageVisible = false;
  },
  onReady() {
    // The opener can prefill before the first render; fetch only for direct entry.
    if (!this._unloaded && !this._prefilled && this.data.activityId) {
      return this.loadActivity(this.data.activityId);
    }
  },
  onResize() {
    const info = getWindowInfoCompat();
    this.setData({safeBottomRpx: getBottomSafeAreaRpx(), statusBarHeight: info.statusBarHeight || 20,
      footerSafeAreaRpx: this.renderer === "webview" ? getBottomContentInsetRpx() : Math.max(0, getBottomSafeAreaRpx() - 9.62)});
  },

  onUnload() {
    this._unloaded = true;
  },

  applyActivity(activity) {
    this._profile = app.globalData.userProfile;
    this._source = activity;
    const form = buildEditForm(activity);
    const participantCount = Array.isArray(activity.participants)
      ? activity.participants.length
      : Math.max(0, Number(activity.current_participants) || 0);
    const minParticipants = Math.max(3, participantCount);
    if (form.limitEnabled) form.maxParticipants = Math.max(minParticipants, Number(form.maxParticipants) || minParticipants);
    const cover = activity.activityCover || activity.activity_cover || {};
    const selectedCover = {
      id: String(cover.id || form.activityCoverId || ""),
      imageUrl: cover.imageUrl || cover.image_url || "",
      thumbnailUrl: cover.thumbnailUrl || cover.thumbnail_url || ""
    };
    const coverImageSrc = selectedCover.imageUrl || selectedCover.thumbnailUrl || "";
    this.setData({
      form,
      selectedCover,
      coverImageSrc,
      coverImageMounted: Boolean(coverImageSrc),
      coverImageState: coverImageSrc ? "loading" : "empty",
      coverFadePhase: this.data.coverFadePhase === "a" ? "b" : "a",
      coverImageFallbackTried: false,
      participantCount,
      minParticipants,
      locationDisabled: !!activity.checkinCount || !!activity.participants?.some(p => p.checkedInAt),
      loading: false,
      startLabel: formatDateLabel(form.startDate, form.startTime),
      endLabel: formatDateLabel(form.endDate, form.endTime)
    });
    this._initialForm = JSON.stringify(form);
    this.rebuild();
    this.syncEditorBar();
    if (this._openQuota) {
      this._openQuota = false;
      this.editSection({ currentTarget: { dataset: { section: "quota" } } });
    }
  },

  loadActivity(activityId) {
    return activityService.getActivity(activityId)
      .then(rawActivity => {
        if (this._unloaded || this._prefilled) return;
        this.applyActivity(rawActivity && rawActivity._id ? rawActivity : adaptActivity(rawActivity || {}));
      })
      .catch(error => {
        if (this._unloaded || this._prefilled) return;
        logPageError("load_activity_editor", error);
        wx.showToast({ title: "活动信息加载失败，请返回重试", icon: "none" });
      });
  },

  onBack() {
    if (!this.data.saving) wx.navigateBack();
  },

  onNameInput(e) {
    this.setData({ "form.name": e.detail.value });
  },

  onRemarkInput(e) {
    this.setData({ "form.remark": e.detail.value });
  },

  chooseLocation() {
    if (this.data.locationDisabled) {
      wx.showToast({ title: "已有用户完成签到，不可修改活动地点", icon: "none" });
      return;
    }
    wx.chooseLocation({
      success: location => {
        if (this._unloaded) return;
        this.setData({
          "form.locationName": location.name || location.address || "",
          "form.locationAddress": location.address || "",
          "form.locationLatitude": location.latitude,
          "form.locationLongitude": location.longitude
        });
      },
      fail: error => {
        if (!this._unloaded && !String(error.errMsg || "").includes("cancel")) wx.showToast({ title: "无法选择地点，请检查定位权限", icon: "none" });
      }
    });
  },

  openCoverPicker() {
    if (!this.data.loading) this.setData({ coverPickerVisible: true });
  },

  closeCoverPicker() {
    this.setData({ coverPickerVisible: false });
  },

  confirmCoverPicker(e) {
    const artwork = e.detail || {};
    const coverId = String(artwork.id || "");
    if (!coverId) return;
    const selectedCover = {
      id: coverId,
      imageUrl: artwork.imageUrl || artwork.image_url || "",
      thumbnailUrl: artwork.thumbnailUrl || artwork.thumbnail_url || ""
    };
    const coverImageSrc = selectedCover.imageUrl || selectedCover.thumbnailUrl || "";
    const coverImageState = coverImageSrc ? "loading" : "empty";
    this.setData({
      "form.activityCoverId": coverId,
      selectedCover,
      coverImageSrc,
      coverImageMounted: Boolean(coverImageSrc),
      coverImageState,
      coverFadePhase: this.data.coverFadePhase === "a" ? "b" : "a",
      coverImageFallbackTried: false,
      coverPickerVisible: false
    });
    this.rebuild();
  },

  onCoverImageLoad(e) {
    const eventSource = e && e.currentTarget && e.currentTarget.dataset && e.currentTarget.dataset.coverSrc;
    if (eventSource && eventSource !== this.data.coverImageSrc) return;
    if (eventSource) applyCoverTheme(this, eventSource);
    if (this._unloaded || this.data.coverImageState !== "loading") return;
    this.setData({ coverImageState: "loaded" });
  },

  onCoverImageError(e) {
    const eventSource = e && e.currentTarget && e.currentTarget.dataset && e.currentTarget.dataset.coverSrc;
    if (eventSource && eventSource !== this.data.coverImageSrc) return;
    if (this._unloaded || this.data.coverImageState !== "loading") return;
    const thumbnailUrl = this.data.selectedCover.thumbnailUrl || "";
    if (!this.data.coverImageFallbackTried && thumbnailUrl && thumbnailUrl !== this.data.coverImageSrc) {
      this.setData({
        "invite.cover": thumbnailUrl,
        coverImageSrc: thumbnailUrl,
        coverImageMounted: true,
        coverImageFallbackTried: true
      });
      return;
    }
    this.setData({ coverImageState: "error", coverImageMounted: false });
  },

  openPicker(e) {
    const target = e.currentTarget.dataset.target;
    this.setData({
      pickerTarget: target,
      pickerValue: `${this.data.form[`${target}Date`] || ""} ${this.data.form[`${target}Time`] || ""}`.trim(),
      pickerVisible: true
    });
  },

  closePicker() {
    this.setData({ pickerVisible: false });
  },

  confirmPicker(e) {
    const target = this.data.pickerTarget;
    const detail = e.detail || {};
    const changes = {
      [`form.${target}Date`]: detail.dateValue,
      [`form.${target}Time`]: detail.timeValue,
      [`${target}Label`]: formatDateLabel(detail.dateValue, detail.timeValue),
      pickerVisible: false
    };
    this.setData(changes);
  },

  stepQuota(e) {
    const delta = Number(e.currentTarget.dataset.delta) || 0;
    const current = Number(this.data.form.maxParticipants);
    const next = Math.max(this.data.minParticipants || 3, Math.min(999, current + delta));
    if (next === current) return;
    this.setData({
      "form.maxParticipants": next,
      "form.subItems": normalizeSubItems(this.data.form.subItems, next)
    });
  },


  onSubItemsChange(e) {
    const maxParticipants = this.data.form.limitEnabled === false ? 999 : Number(this.data.form.maxParticipants) || 12;
    this.setData({
      "form.subItemsEnabled": Boolean(e.detail.enabled),
      "form.subItems": normalizeSubItems(e.detail.items, maxParticipants)
    });
  },

  saveActivity() {
    if (this.data.loading || this.data.saving) return;
    const result = validateActivityForm(this.data.form, {
      mode: "edit", participantCount: this.data.participantCount, existingPoll: this._source?.poll
    });
    if (!result.ok) {
      wx.showToast({ title: result.message, icon: "none" });
      return;
    }
    this.setData({ saving: true });
    activityService.updateActivity(this.data.activityId, buildActivityPayload(this.data.form, { mode: "edit" }))
      .then(() => {
        if (this._unloaded) return;
        wx.showToast({ title: "保存成功", icon: "success" });
        wx.navigateBack();
      })
      .catch(error => {
        if (this._unloaded) return;
        logPageError("save_activity_edit", error);
        this.setData({ saving: false, sheet: "error", saveError: error.message || "保存失败，请重试" });
      });
  },

});
