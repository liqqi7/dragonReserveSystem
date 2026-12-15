const app = getApp();
const activityService = require("../../services/activity");
const { logPageError } = require("../../services/logger");
const { emptyCreateForm, dateParts, toLocalDateTime, validateActivityForm, buildActivityPayload, normalizeSubItems } = require("../../utils/activityForm");
const { getWindowInfoCompat, getBottomSafeAreaRpx, getBottomContentInsetRpx } = require("../../utils/safeArea");
const { createHomeCardMediaLoader } = require("../../utils/homeCardMediaLoader");
const { prepareHomeImage, invalidateHomeImageCache } = require("../../utils/homeImagePreparation");
const CATEGORIES = ["推荐", "派对", "运动", "外出", "游戏", "电影", "生日", "吃饭", "杂项"];

const STEP_TRANSITION_DURATION = 320;
const SUBITEMS_LAYOUT_ANIMATION_MS = 360;
const { editor } = require("../../utils/inviteEditor");
const { applyCoverTheme } = require("../../utils/invitation");
Page({
  ...editor,
  data: {
    sheet: "", preview: false, invite: {}, safeBottomRpx: 0,
    minParticipants: 3, step: 1, form: {}, covers: [], galleryPages: [], galleryCurrent: 0, categories: CATEGORIES, category: CATEGORIES[0],
    loadingCovers: true, coverError: "", coverImageStates: {}, coverImagePaths: {}, coverSkeletonShimmerRunning: false, submitting: false, pickerVisible: false,
    pickerTarget: "start", pickerValue: "", statusBarHeight: 20, footerSafeAreaRpx: 7.69, startDateDisplay: "", endDateDisplay: "",
    leavingStep: 0, leavingScrollTop: 0, stepTransitioning: false, stepTransitionDirection: "forward", remarkComposing: false, subItemsClosing: false,
    draftOpen: false, coverPickerVisible: false
  },
  onLoad(options = {}) {
    this._unloaded = false;
    this._profile = app.globalData.userProfile;
    const token = app.globalData.accessToken || wx.getStorageSync("accessToken");
    if (!app.globalData.isAuthenticated || !token || !["user", "admin"].includes(app.globalData.userRole)) {
      wx.navigateBack(); return;
    }
    this.onResize();
    const initialForm = emptyCreateForm();
    this.setData({
      form: initialForm,
      startDateDisplay: String(initialForm.startDate || "").replace(/-/g, "/"),
      endDateDisplay: String(initialForm.endDate || "").replace(/-/g, "/")
    });
    this.loadCovers();
    if (options.copy) this.copyFrom(options.copy);
  },
  onReady() {
    this.configureCategoryScroller();
  },
  onResize() {
    const info = getWindowInfoCompat();
    this.setData({safeBottomRpx: getBottomSafeAreaRpx(), statusBarHeight: info.statusBarHeight || 20,
      footerSafeAreaRpx: this.renderer === "webview" ? getBottomContentInsetRpx() :
        Math.round((getBottomSafeAreaRpx() + 7.69) * 100) / 100});
  },
  onShow() {
    this._pageVisible = true;
    this.syncEditorBar();
    this._coverPageVisible = true;
    this.prepareCoverImages();
    this.startCoverSkeletonShimmer();
    this.finishSubmission();
  },
  onHide() {
    this._pageVisible = false;
    this._coverPageVisible = false;
    this._coverImageLoader?.pause();
    clearTimeout(this._coverSkeletonShimmerTimer);
    this._coverSkeletonShimmerTimer = null;
    this.setData({ coverSkeletonShimmerRunning: false });
  },
  configureCategoryScroller() {
    if (this._unloaded || this.renderer === "webview") return;
    this.createSelectorQuery().select("#categoryScroller").node().exec(result => {
      const scroller = result && result[0] && result[0].node;
      if (!scroller) return;
      scroller.showScrollbar = false;
      scroller.bounces = false;
      scroller.fastDeceleration = true;
      this.categoryScroller = scroller;
    });
  },
  loadCovers() {
    this.setData({ loadingCovers: true, coverError: "" }, () => this.startCoverSkeletonShimmer());
    return activityService.listActivityCovers().then(artists => {
      if (this._unloaded) return;
      const covers = (artists || []).flatMap(artist => (artist.artworks || []).map(item => ({
        id: item.id, thumbnailUrl: item.thumbnail_url, imageUrl: item.image_url,
        // Use the categories assigned in the cover catalog.
        categories: Array.isArray(item.categories) ? item.categories : []
      })));
      const coverImageStates = covers.reduce((states, item) => {
        states[item.id] = this.data.coverImageStates[item.id] || "loading";
        return states;
      }, {});
      this.setData({ covers, coverImageStates, loadingCovers: false });
      if (this.data.step === 2) this.rebuild();
      this.filterCovers();
    }).catch(() => {
      if (!this._unloaded) this.setData({ loadingCovers: false, coverError: "封面加载失败，点击重试" });
    });
  },
  categoryTap(e) { this.setData({ category: e.currentTarget.dataset.category }); this.filterCovers(); },
  filterCovers() {
    const covers = this.data.covers.filter(item => this.data.category === "推荐" || item.categories.includes(this.data.category));
    const columns = [];
    for (let i = 0; i < covers.length; i += 3) {
      columns.push({ id: covers[i].id, items: covers.slice(i, i + 3) });
    }
    // One native swiper item owns three columns of three cover thumbnails.
    // Keep an explicit stable id: an array used as wx:key is not stable in Glass Esel and
    // can cause adjacent swiper items to be reused or overlapped.
    const galleryPages = [];
    for (let i = 0; i < columns.length; i += 3) {
      const pageColumns = columns.slice(i, i + 3);
      galleryPages.push({
        id: pageColumns.map(column => column.id).join("-"),
        columns: pageColumns
      });
    }
    this.setData({
      galleryPages,
      galleryCurrent: 0
    }, () => {
      this.prepareCoverImages();
      this.startCoverSkeletonShimmer();
    });
  },
  prepareCoverImages() {
    if (this._coverPageVisible === false || this.data.step !== 1 || !this.data.galleryPages.length) return;
    if (!this._coverImageLoader) {
      this._coverMediaStats = {};
      this._coverImageLoader = createHomeCardMediaLoader({
        load: (url, ready, failed, context) => prepareHomeImage({
          wxApi: wx, url, ready, failed, stage: context.report
        }),
        onStage: (_url, name) => {
          if (["disk_cache_hit", "disk_cache_miss", "download_started"].includes(name)) {
            this._coverMediaStats[name] = (this._coverMediaStats[name] || 0) + 1;
          }
        },
        onReady: (url, path) => {
          const paths = { ...this.data.coverImagePaths };
          this.data.covers.forEach(cover => { if (cover.imageUrl === url) paths[cover.id] = path; });
          this.setData({ coverImagePaths: paths });
        },
        onError: () => {},
        onExhausted: url => {
          this.data.covers.forEach(cover => {
            if (cover.imageUrl === url) this.updateCoverImageState(cover.id, "error");
          });
        }
      });
    }
    const current = this.data.galleryCurrent;
    const pages = this.data.galleryPages.map((page, index) => ({ page, index }))
      .sort((a, b) => Math.abs(a.index - current) - Math.abs(b.index - current));
    const pending = page => page.columns.flatMap(column => column.items)
      .filter(cover => !this.data.coverImagePaths[cover.id]).map(cover => cover.imageUrl);
    this._coverImageLoader.enqueue(pages.flatMap(({ page }) => pending(page)), {
      prioritize: true,
      foregroundUrls: pending(this.data.galleryPages[current])
    });
    this._coverImageLoader.resume();
  },
  startCoverSkeletonShimmer() {
    if (this._coverSkeletonShimmerTimer) return;
    const tick = () => {
      if (this._coverPageVisible === false || this.data.step !== 1) {
        this._coverSkeletonShimmerTimer = null;
        if (this.data.coverSkeletonShimmerRunning) this.setData({ coverSkeletonShimmerRunning: false });
        return;
      }
      const imageStates = this.data.coverImageStates || {};
      const hasPendingCover = this.data.loadingCovers || (this.data.galleryPages || []).some(page =>
        page.columns.some(column => column.items.some(item => imageStates[item.id] === "loading"))
      );
      if (!hasPendingCover) {
        this._coverSkeletonShimmerTimer = null;
        if (this.data.coverSkeletonShimmerRunning) this.setData({ coverSkeletonShimmerRunning: false });
        return;
      }
      this.setData({ coverSkeletonShimmerRunning: !this.data.coverSkeletonShimmerRunning });
      this._coverSkeletonShimmerTimer = setTimeout(tick, this.data.coverSkeletonShimmerRunning ? 1500 : 100);
    };
    tick();
  },
  onCoverImageLoad(e) {
    const source = e.currentTarget.dataset.coverSrc;
    if (source) return applyCoverTheme(this, source);
    this.updateCoverImageState(e.currentTarget.dataset.id, "loaded");
  },
  onCoverImageError(e) {
    const source = e.currentTarget.dataset.coverSrc;
    if (source) {
      const selected = this.data.covers.find(item => item.id === this.data.form.activityCoverId);
      if (source === this.data.invite.cover && selected?.thumbnailUrl && source !== selected.thumbnailUrl) {
        this.setData({ "invite.cover": selected.thumbnailUrl });
      }
      return;
    }
    const id = e.currentTarget.dataset.id;
    const cover = this.data.covers.find(item => item.id === id);
    if (!cover || !this._coverImageLoader) {
      this.updateCoverImageState(id, "error");
      return;
    }
    invalidateHomeImageCache(wx, cover.imageUrl);
    const retrying = this._coverImageLoader.invalidateReady(cover.imageUrl);
    this.setData({ coverImagePaths: { ...this.data.coverImagePaths, [id]: "" } });
    this.updateCoverImageState(id, retrying ? "loading" : "error");
  },
  updateCoverImageState(id, state) {
    if (id === undefined || id === null || this.data.coverImageStates[id] === state) return;
    this.setData({
      coverImageStates: { ...this.data.coverImageStates, [id]: state }
    }, () => this.startCoverSkeletonShimmer());
  },
  onUnload() {
    this._unloaded = true;
    this._pageVisible = false;
    this._submissionResult = null;
    this._coverPageVisible = false;
    this._coverImageLoader?.dispose();
    this._coverImageLoader = null;
    clearTimeout(this._coverSkeletonShimmerTimer);
    clearTimeout(this._stepTransitionTimer);
    clearTimeout(this._subItemsLayoutTimer);
    this._coverSkeletonShimmerTimer = null;
    this._stepTransitionTimer = null;
  },
  onGalleryChange(e) {
    const current = Number((e.detail || {}).current);
    if (Number.isInteger(current) && current >= 0 && current < this.data.galleryPages.length && current !== this.data.galleryCurrent) {
      this.setData({ galleryCurrent: current }, () => this.prepareCoverImages());
    }
  },
  chooseCover(e) {
    const id = e.currentTarget.dataset.id;
    this.setData({ "form.activityCoverId": id, selectedArt: this.data.covers.find(item => item.id === id) });
  },
  openCoverPicker() { this.setData({ coverPickerVisible: true }); },
  closeCoverPicker() { this.setData({ coverPickerVisible: false }); },
  confirmCoverPicker(e) {
    if (!e.detail.id) return;
    this._draftImage = e.detail.imageUrl || e.detail.image_url;
    this.setData({ "form.activityCoverId": e.detail.id, coverPickerVisible: false });
    this.rebuild();
  },
  stepQuota(e) { this.stepCapacity(e); },
  input(e) {
    const field = e.currentTarget.dataset.field;
    if (!["name", "remark"].includes(field)) return;
    this.setData({ [`form.${field}`]: e.detail.value });
  },
  onRemarkCompositionStart() {
    this.setData({ remarkComposing: true });
  },
  onRemarkCompositionUpdate() {
    if (!this.data.remarkComposing) this.setData({ remarkComposing: true });
  },
  onRemarkCompositionEnd() {
    this.setData({ remarkComposing: false });
  },
  onRemarkBlur(e) {
    const value = String((e.detail || {}).value || "");
    this.setData({ remarkComposing: false, "form.remark": value });
  },
  chooseLocation() {
    wx.chooseLocation({ success: location => {
      if (this._unloaded) return;
      this.setData({
        "form.locationName": location.name || location.address || "",
        "form.locationAddress": location.address || "",
        "form.locationLatitude": location.latitude, "form.locationLongitude": location.longitude
      });
    }, fail: err => {
      if (!this._unloaded && !String(err.errMsg || "").includes("cancel")) wx.showToast({ title: "无法选择地点，请检查定位权限", icon: "none" });
    } });
  },
  stepCapacity(e) {
    const currentMax = Number(this.data.form.maxParticipants);
    const nextMax = Math.max(3, Math.min(999, currentMax + Number(e.currentTarget.dataset.delta)));
    if (nextMax === currentMax) return;
    this.setData({
      "form.maxParticipants": nextMax,
      "form.subItems": normalizeSubItems(this.data.form.subItems, nextMax)
    });
  },
  onSubItemsChange(e) {
    const maxParticipants = this.data.form.limitEnabled === false ? 999 : Number(this.data.form.maxParticipants) || 12;
    const enabled = Boolean(e.detail.enabled);
    const closing = !enabled && Boolean(this.data.form.subItemsEnabled);
    clearTimeout(this._subItemsLayoutTimer);
    this._subItemsLayoutTimer = null;
    this.setData({
      "form.subItemsEnabled": enabled,
      "form.subItems": normalizeSubItems(e.detail.items, maxParticipants),
      subItemsClosing: closing
    });
    if (closing) {
      this._subItemsLayoutTimer = setTimeout(() => {
        this._subItemsLayoutTimer = null;
        this.setData({ subItemsClosing: false });
      }, SUBITEMS_LAYOUT_ANIMATION_MS);
    }
  },
  openPicker(e) {
    const target = e.currentTarget.dataset.target;
    this.setData({ pickerTarget: target, pickerValue: `${this.data.form[target + "Date"]} ${this.data.form[target + "Time"]}`, pickerVisible: true });
  },
  closePicker() { this.setData({ pickerVisible: false }); },
  confirmPicker(e) {
    const { dateValue, timeValue } = e.detail;
    const { pickerTarget, form } = this.data;
    const chosen = toLocalDateTime(dateValue, timeValue);
    if (!chosen) return;
    const patch = { pickerVisible: false };
    const setTime = (target, date, time) => {
      patch["form." + target + "Date"] = date;
      patch["form." + target + "Time"] = time;
      patch[target + "DateDisplay"] = date.replace(/-/g, "/");
    };
    setTime(pickerTarget, dateValue, timeValue);
    if (pickerTarget === "start") {
      // The flag belongs to the draft so cancelling the sheet also rolls it back.
      const end = toLocalDateTime(form.endDate, form.endTime);
      if (!form.endManuallySet || !end || end <= chosen) {
        const next = dateParts(new Date(chosen.getTime() + 60 * 60 * 1000));
        setTime("end", next.date, next.time);
        patch["form.endManuallySet"] = false;
      }
    } else {
      patch["form.endManuallySet"] = true;
    }
    this.setData(patch);
  },
  backHome() {
    if (this.data.submitting) return;
    wx.switchTab({ url: "/pages/activity_list/activity_list" });
  },
  onStepScroll(e) {
    this._stepScrollTop = Math.max(0, Number(e.detail && e.detail.scrollTop) || 0);
  },
  goToStep(nextStep) {
    const targetStep = Number(nextStep);
    const currentStep = this.data.step;
    if (this.data.stepTransitioning || ![1, 2, 3].includes(targetStep) || targetStep === currentStep) return;
    const stepTransitionDirection = targetStep > currentStep ? "forward" : "backward";
    clearTimeout(this._stepTransitionTimer);
    const leavingScrollTop = this._stepScrollTop || 0;
    this._stepScrollTop = 0;
    this.setCreationStep(targetStep, { leavingStep: currentStep, leavingScrollTop, stepTransitioning: true, stepTransitionDirection }, () => {
      if (targetStep === 1) {
        this.configureCategoryScroller();
        this.prepareCoverImages();
        this.startCoverSkeletonShimmer();
      } else {
        this._coverImageLoader?.pause();
      }
      this._stepTransitionTimer = setTimeout(() => {
        this._stepTransitionTimer = null;
        this.setData({ leavingStep: 0, stepTransitioning: false });
      }, STEP_TRANSITION_DURATION);
    });
  },
  previousStep() {
    if (this.data.submitting || this.data.stepTransitioning) return;
    if (this.data.step > 1) this.goToStep(this.data.step - 1);
    else this.backHome();
  },
  next() {
    if (this._unloaded || this._submissionSucceeded || this.data.submitting || this.data.stepTransitioning) return;
    const form = this.data.form;
    if (this.data.step === 1) {
      if (!form.activityCoverId) return;
      this._initialForm = JSON.stringify(form);
      this.rebuild();
      this.goToStep(2); return;
    }
    if (!this.data.preview) return this.previewInvite();
    const result = validateActivityForm(form, { mode: "create" });
    if (!result.ok) { wx.showToast({ title: result.message, icon: "none" }); return; }
    this.setData({ submitting: true });
    // Let the service finish cache invalidation even if the user has left.
    const request = activityService.createActivity(buildActivityPayload(form, { mode: "create" }));
    return request.then(activity => {
      if (this._unloaded) return;
      this._submissionSucceeded = true;
      if (this._draftRevision) activityService.deleteDraft(this._draftRevision).catch(error => logPageError("clear_published_draft", error));
      this._submissionResult = { success: true, activity };
      this.finishSubmission();
    }, error => {
      if (this._unloaded) return;
      this._submissionResult = { success: false, error };
      this.finishSubmission();
    }).catch(error => {
      // A UI/event listener failure must not turn a successful POST into a retry.
      logPageError("handle_activity_publish_result", error);
    });
  },
  finishSubmission() {
    if (!this._submissionResult || this._unloaded || this._pageVisible === false) return;
    const pages = typeof getCurrentPages === "function" ? getCurrentPages() : [];
    if (pages[pages.length - 1] !== this) return;
    const result = this._submissionResult;
    this._submissionResult = null;
    this.setData({ submitting: false });
    if (!result.success) {
      wx.showToast({ title: (result.error && result.error.message) || "发布失败，请重试", icon: "none" });
      return;
    }
    try {
      const channel = typeof this.getOpenerEventChannel === "function" ? this.getOpenerEventChannel() : null;
      if (channel && typeof channel.emit === "function") {
        channel.emit("activityCreated", result.activity);
      }
    } catch (error) {
      logPageError("notify_activity_created", error);
    }
    // An opener listener can itself navigate, so check again before popping.
    const currentPages = getCurrentPages();
    if (this._unloaded || this._pageVisible === false || currentPages[currentPages.length - 1] !== this) return;
    wx.showToast({ title: "发布成功", icon: "success" });
    wx.redirectTo({
      url: "/pages/activity_detail/activity_detail?published=1&id=" + encodeURIComponent(result.activity.id),
      fail: () => wx.navigateBack()
    });
  }
});
