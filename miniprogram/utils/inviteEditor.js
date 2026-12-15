const service = require("../services/activity");
const { buildEditForm, validateActivityForm, emptyCreateForm, normalizeSubItems, toLocalDateTime } = require("./activityForm");
const { adaptActivity } = require("./activityEnrich");
const { invitation, setInviteBar } = require("./invitation");
const { pollMethods } = require("./invitePoll");

const notify = title => wx.showToast({ title, icon: "none" });
const titles = { info: "活动信息", time: "活动时间", place: "集合地点", quota: "报名设置" };
const iso = (date, time) => date && time ? date + "T" + time + ":00" : "";

function copyForm(activity) {
  const form = buildEditForm(activity);
  const shift = value => {
    if (!value) return null;
    const date = new Date(value);
    date.setDate(date.getDate() + 7);
    const local = new Date(date.getTime() - date.getTimezoneOffset() * 60000);
    return local.toISOString().slice(0, 19);
  };
  for (const key of ["start", "end"]) form[key + "Date"] = shift(iso(form[key + "Date"], form[key + "Time"])).slice(0, 10);
  form.signupEnabled = true;
  form.status = "未开始";
  form.subItems = form.subItems.map(item => ({
    name: item.name, max_participants: item.max_participants,
    start_time: shift(item.start_time), end_time: shift(item.end_time)
  }));
  return form;
}

function presentation(form, activity, cover, profile = {}) {
  const time = iso(form.startDate, form.startTime);
  const items = form.subItemsEnabled ? form.subItems.map(item => ({ current_participants: 0, ...item })) : [];
  return invitation({
    ...activity, participants: activity?.participants || [], name: form.name || "填写活动名称", remark: form.remark || "写几句邀请语，让朋友了解这场活动",
    host: activity?.host || { name: profile.nickname || "我", avatarUrl: profile.avatarUrl },
    activityCoverId: form.activityCoverId, largeCardBgImageUrl: cover, detailStatusTag: form.signupEnabled ? "报名中" : "报名暂停",
    status: activity?.status || "未开始", signupEnabled: form.signupEnabled,
    startTime: time, endTime: iso(form.endDate, form.endTime), locationName: form.locationName,
    maxParticipants: form.limitEnabled ? form.maxParticipants : null, subItems: items
  });
}

const editor = {
  syncEditorBar() {
    if (this._pageVisible === false || this._unloaded) return;
    setInviteBar(this.data.step !== 1);
  },
  setCreationStep(step, patch, callback) {
    this.setData({ ...patch, step }, callback);
    this.syncEditorBar();
  },
  onCoverImageLoad() {},
  onCoverImageError() {},
  ...pollMethods,
  rebuild() {
    const { form, covers, coverImageSrc } = this.data;
    const artwork = covers?.find(c => c.id === form.activityCoverId);
    this.setData({ invite: presentation(form, this._source, coverImageSrc || artwork?.imageUrl || this._draftImage || "", this._profile || {}) });
  },
  editSection(e) {
    const sheet = e.currentTarget.dataset.section;
    const f = this.data.form;
    if (sheet === "place" && this.data.locationDisabled) return this.setData({ sheet: "locked" });
    if (sheet === "poll") return this.editPoll(f.poll || this._source?.poll, iso(f.startDate, f.startTime));
    this._before = JSON.parse(JSON.stringify(f));
    this.setData({ sheet, quotaText: null, sheetTitle: titles[sheet], pickerVisible: false });
  },
  closeSheet() {
    const restore = titles[this.data.sheet] && this._before;
    this._before = null;
    this.setData({ sheet: "", pickerVisible: false, pickingDeadline: false, ...(restore ? { form: restore } : {}) });
  },
  finishSheet() {
    const { sheet, form } = this.data;
    if (sheet === "time") {
      const start = toLocalDateTime(form.startDate, form.startTime);
      const end = toLocalDateTime(form.endDate, form.endTime);
      if (!start || !end) return notify("请选择开始和结束时间");
      if (end <= start) return notify("结束时间必须晚于开始时间");
    }
    if (sheet === "quota") {
      this.commitQuota();
      this.selectComponent("#projectEditor")?.commitCount();
    }
    this._before = null;
    this.closeSheet();
    this.rebuild();
  },
  formInput(e) {
    const key = e.currentTarget.dataset.key;
    this.setData({ ["form." + key]: e.detail.value });
  },
  savePoll() {
    const poll = this.pollPayload();
    if (!poll) return;
    this.setData({ "form.poll": poll });
    this.finishSheet();
  },
  editTime(e) {
    const { target, index } = e.detail?.target ? e.detail : e.currentTarget.dataset;
    const f = this.data.form;
    if (index != null && (!f.startTime || !f.endTime)) return notify("请先设置活动时间");
    const value = (index == null ? null : f.subItems[index][target + "_time"]) || iso(f[target + "Date"], f[target + "Time"]);
    this.setData({ pickerTarget: target, projectIndex: index == null ? -1 : Number(index),
      pickerValue: (value || "").replace("T", " ").slice(0, 16), pickerVisible: true });
  },
  timeChosen(e) {
    const { projectIndex, pickerTarget } = this.data;
    if (projectIndex < 0) return this.confirmPicker(e);
    const f = this.data.form;
    const item = f.subItems[projectIndex];
    const start_time = item.start_time || iso(f.startDate, f.startTime);
    const end_time = item.end_time || iso(f.endDate, f.endTime);
    this.setData({ ["form.subItems[" + projectIndex + "]"]: {
      ...item, start_time, end_time, [pickerTarget + "_time"]: iso(e.detail.dateValue, e.detail.timeValue)
    }, pickerVisible: false });
  },
  quotaInput(e) {
    // Keep incomplete digits out of the form so typing 128 cannot shrink projects to 3.
    this.setData({ quotaText: e.detail.value });
  },
  commitQuota() {
    const { quotaText, minParticipants, form } = this.data;
    if (quotaText == null) return;
    const min = Math.max(3, minParticipants || 0);
    const next = /^\d{1,3}$/.test(quotaText) ? Math.max(min, Number(quotaText)) : form.maxParticipants;
    this.setData({
      quotaText: null, "form.maxParticipants": next,
      "form.subItems": normalizeSubItems(form.subItems, next)
    });
  },
  toggleLimit() {
    this.commitQuota();
    const { form, minParticipants } = this.data;
    const max = Math.max(minParticipants || 3, form.maxParticipants);
    this.setData({
      "form.limitEnabled": !form.limitEnabled, "form.maxParticipants": max,
      "form.subItems": normalizeSubItems(form.subItems, form.limitEnabled ? 999 : max)
    });
  },
  editorBack() {
    if (this.data.saving || this.data.submitting) return;
    if (this.data.preview) return this.setData({ preview: false });
    if (this._initialForm !== JSON.stringify(this.data.form)) return this.setData({ sheet: "exit" });
    this.discard();
  },
  discard() { wx.navigateBack(); },
  reviewChanges() {
    const original = buildEditForm(this._source);
    const labels = {
      "封面": ["activityCoverId"], "活动信息": ["name", "remark"],
      "时间": ["startDate", "startTime", "endDate", "endTime"],
      "地点": ["locationName", "locationAddress", "locationLatitude", "locationLongitude"],
      "名额": ["limitEnabled", "maxParticipants"], "项目": ["subItemsEnabled", "subItems"], "投票": ["poll"]
    };
    const changed = Object.keys(labels).filter(label => labels[label].some(
      key => JSON.stringify(this.data.form[key]) !== JSON.stringify(original[key])
    ));
    this.previewInvite(changed.join("、") || "没有修改");
  },
  previewInvite(review) {
    const { form, participantCount, activityId } = this.data;
    const result = validateActivityForm(form, {
      mode: activityId ? "edit" : "create", participantCount, existingPoll: this._source?.poll
    });
    if (!result.ok) return notify(result.message);
    this.rebuild();
    this.setData({ preview: true, reviewSummary: typeof review === "string" ? review : "" });
  },
  publish() {
    if (this.data.activityId) return this.saveActivity();
    return this.next();
  },
  previewBack() { this.setData({ preview: false }); },
  openLocation() {
    const f = this.data.form;
    if (f.locationLatitude != null && f.locationLongitude != null) {
      wx.openLocation({ latitude: f.locationLatitude, longitude: f.locationLongitude, name: f.locationName, address: f.locationAddress });
    }
  },
  openParticipantsDrawer() { this.previewBack(); },
  openProjectMembers() { this.previewBack(); },
  retryEdit() { this.closeSheet(); this.setData({ preview: false }); },
  async showDraft() {
    try {
      const draft = await service.readDraft();
      if (!this._unloaded) this.setData({ draft, draftOpen: true });
    } catch (err) { notify(err.message || "草稿暂时无法读取"); }
  },
  async saveDraft() {
    if (this.data.submitting) return;
    this.setData({ submitting: true });
    try {
      const draft = await service.saveDraft(this.data.form);
      if (this._unloaded) return;
      this._draftRevision = draft.revision;
      this._initialForm = JSON.stringify(this.data.form);
      this.setCreationStep(1, { draft, draftOpen: true, sheet: "" });
    } catch (err) { notify(err.message || "草稿保存失败"); }
    finally { if (!this._unloaded) this.setData({ submitting: false }); }
  },
  resumeDraft() {
    const { form, revision } = this.data.draft;
    if (!form || !Array.isArray(form.subItems)) return notify("草稿格式异常，请新建活动");
    this._draftRevision = revision;
    this._initialForm = JSON.stringify(form);
    this.setCreationStep(2, { draftOpen: false, form, copyMode: false });
    this.rebuild();
  },
  newDraft() {
    this._draftRevision = null;
    this._draftImage = "";
    this.setCreationStep(1, { draftOpen: false, form: emptyCreateForm(), copyMode: false, selectedArt: null });
    this.prepareCoverImages();
  },
  async copyFrom(id) {
    this.setData({ copying: true });
    try {
      const raw = await service.getActivity(id);
      if (this._unloaded) return;
      const activity = adaptActivity(raw);
      const form = copyForm(activity);
      this._draftImage = activity.activityCover?.imageUrl;
      this.setCreationStep(2, { form, copyMode: true });
      this.rebuild();
    } catch (err) { notify(err.message || "复制失败"); }
    finally { if (!this._unloaded) this.setData({ copying: false }); }
  }
};

module.exports = { editor, presentation, copyForm };
