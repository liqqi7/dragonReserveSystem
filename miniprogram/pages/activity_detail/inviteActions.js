const service = require("../../services/activity");
const { invalidateRankings } = require("../../services/stats");
const memory = require("../../services/memory");
const { signupOptions, applyCoverTheme } = require("../../utils/invitation");
const { pollMethods } = require("../../utils/invitePoll");

const actions = {
  loginMemory: ["登录后继续", "投稿活动记忆需要成员权限，请先登录微信。", "微信登录"],
  memoryPermission: ["已登录，暂无投稿权限", "当前账号是游客。请在「我的」中输入邀请码获取成员权限后再投稿。", "去获取权限"],
  login: ["登录后继续", "登录后即可报名参加这场活动。", "微信登录"],
  permission: ["暂无报名权限", "请前往「我的」查看会员身份。", "去我的"],
  exit: ["退出本人报名", "退出后将释放活动和所选项目的名额。", "确认退出"],
  remove: ["移除参与者", "移除后将同时释放该成员的项目和活动名额。", "确认移除"],
  check: ["管理员补签", "请确认该成员已实际到场。", "确认补签"],
  undo: ["撤销签到", "撤销到场记录，保留该成员的报名。", "撤销签到"],
  pause: ["暂停报名", "保留已报名名单，开始前可以重新开放。", "确认暂停"],
  resume: ["恢复报名", "恢复后，其他人可以继续报名参加。", "恢复报名"],
  cancel: ["取消整场活动", "取消后所有成员都将无法参加，活动不能恢复。", "取消活动"],
  copy: ["再办一次", "沿用封面、地点、介绍和项目。不会复制名单、签到、投票结果和记忆。", "复制并修改"]
};
const toast = title => wx.showToast({ title, icon: "none" });

module.exports = {
  ...pollMethods,
  onCoverImageLoad(e) {
    return applyCoverTheme(this, e.currentTarget.dataset.coverSrc);
  },
  onCoverImageError() {
    const fallback = this.data.activity.activityCover?.thumbnailUrl;
    if (fallback && fallback !== this.data.invite.cover) this.setData({ "invite.cover": fallback });
  },
  openManage() { if (this.data.canManageActivity) this.setData({ sheet: "manage" }); },
  closeSheet() { this.setData({ sheet: "", pickingDeadline: false }); },
  showShare() { this.setData({ sheet: "share" }); },
  ask(action, person = {}) {
    const [title, message, label] = actions[action];
    this.setData({ sheet: "confirm", confirmation: { title, message, label, action, person, activityId: this.data.activity._id } });
  },
  manageAction(e) {
    const action = e.currentTarget.dataset.action;
    const a = this.data.activity;
    if (!this.data.canManageActivity) return;
    if (action === "people") return this.openParticipantsDrawer();
    if (action === "edit" || action === "quota") {
      this.closeSheet();
      return this.openAdminEdit(action === "quota");
    }
    if (action === "notice") {
      this.setData({ sheet: "notice", noticeTitle: a.announcement?.title || "", noticeBody: a.announcement?.body || "" });
      return;
    }
    if (action === "poll") return this.editPoll(a.poll, a.startTime);
    this.ask(action);
  },
  personAction(e) {
    const { action, id } = e.currentTarget.dataset;
    if (this.data.sheet !== "people" || this.data.rosterError || this.data.busy) return;
    if (action === "remove" ? !this.data.canManageActivity : !this.data.isAdmin) return;
    const person = this.data.participantDrawerList.find(row => row.id && String(row.id) === String(id));
    if (!person || (action !== "remove" && !!person.checkedInAt !== (action === "undo"))) {
      return toast("名单已变化，请重新选择");
    }
    if (action === "remove" && String(person.userId) === String(this.data.myUserId)) return this.onTapCancelSignup();
    this.ask(action, { id: person.id, name: person.name });
  },
  answer() {
    if (this.data.busy || this.data.sheet !== "confirm" || this.data.confirmation.activityId !== this.data.activity?._id) return;
    const { action, person } = this.data.confirmation;
    const id = this.data.activity._id;
    if (action === "login" || action === "loginMemory") return this.onSignupLoginConfirm(action);
    if (action === "memoryPermission") {
      const state = getApp().globalData;
      state.pendingCreateAccessAction = "permission";
      return wx.switchTab({
        url: "/pages/profile/profile",
        fail: () => {
          state.pendingCreateAccessAction = "";
          toast("请前往「我的」获取权限");
        }
      });
    }
    if (action === "permission") return wx.switchTab({ url: "/pages/profile/profile" });
    if (action === "copy") {
      this.closeSheet();
      return wx.navigateTo({ url: "/pages/activity_create/activity_create?copy=" + encodeURIComponent(id) });
    }
    if (action === "check" || action === "undo") return this.updateCheckin(action, person.id);
    const calls = {
      pause: () => service.updateActivity(id, { signup_enabled: false }),
      resume: () => service.updateActivity(id, { signup_enabled: true }),
      cancel: () => service.cancelActivity(id),
      exit: () => service.removeParticipant(id, person.id),
      remove: () => service.removeParticipant(id, person.id)
    };
    return this.runAction(calls[action], action === "remove" ? "people" : "");
  },
  async updateCheckin(action, participantId) {
    const { activity, isAdmin, participantDrawerList, confirmation } = this.data;
    const row = participantDrawerList.find(p => p.id === participantId);
    const undo = action === "undo";
    if (!isAdmin || !["进行中", "已结束"].includes(activity.status) || !row || !!row.checkedInAt !== undo) {
      this.openParticipantsDrawer();
      return toast("名单或权限已变化，请重新确认");
    }
    this.setData({ busy: true });
    try {
      const submit = undo ? service.adminCancelCheckinParticipant : service.adminCheckinParticipant;
      let result;
      try {
        await submit(activity._id, participantId);
      } catch (error) {
        if (error.statusCode === 0) result = "网络中断";
        else if ([404, 409].includes(error.statusCode)) result = "名单已变化";
        else {
          if (!this._detailUnloaded) toast(error.message || "操作失败，请重试");
          return;
        }
      }
      invalidateRankings();
      if (this._detailUnloaded) return;
      const success = undo ? "已撤销签到" : "补签成功";
      const matches = () => this.data.participantDrawerList.some(p =>
        p.id === participantId && Boolean(p.checkedInAt) === (action === "check"));
      const refresh = () => this.refreshDetail({ silent: true, rosterOnly: true });
      let refreshed = await refresh();
      if (this._detailUnloaded) return;
      if (!result && refreshed !== undefined && (!refreshed || !matches())) {
        // Retry one failed or stale read, never the write.
        refreshed = await refresh();
      }
      if (this._detailUnloaded) return;
      if (refreshed === false) {
        this.setData({ rosterError: (result || success) + "，请重新加载名单" });
      }
      if (this.data.sheet === "confirm" && this.data.confirmation === confirmation) {
        this.setData({ sheet: "people" });
        if (refreshed) toast(result || (matches() ? success : "签到状态已变化，请核对名单"));
      }
    } finally {
      if (!this._detailUnloaded) this.setData({ busy: false });
    }
  },
  async runAction(call, next = "") {
    if (this.data.busy) return;
    this.setData({ busy: true });
    try {
      await call();
      if (this._detailUnloaded) return;
      await this.refreshDetail({ silent: true, reportError: true });
      if (!this._detailUnloaded) {
        const showNext = next !== "wait" || this.data.activity.waitPosition;
        this.setData({ sheet: showNext ? next : "", voteIndex: -1 });
      }
    } catch (error) {
      toast(error.message || "操作失败，请重试");
    } finally {
      if (!this._detailUnloaded) this.setData({ busy: false });
    }
  },
  fieldInput(e) { this.setData({ [e.currentTarget.dataset.key]: e.detail.value }); },
  saveNotice() {
    const { noticeTitle, noticeBody, activity } = this.data;
    if (!noticeTitle.trim() || !noticeBody.trim()) return toast("请填写标题和公告内容");
    return this.runAction(() => service.publishNotice(activity._id, { title: noticeTitle, body: noticeBody }));
  },
  savePoll() {
    const poll = this.pollPayload();
    if (poll) return this.runAction(() => service.updateActivity(this.data.activityId, { poll }));
  },
  selectVote(e) {
    const { invite, activity } = this.data;
    if (!activity.hasSignedUp || invite.poll.closed || invite.poll.voted) return;
    this.setData({ voteIndex: Number(e.currentTarget.dataset.index) });
  },
  submitVote() {
    const { activity, voteIndex } = this.data;
    if (voteIndex < 0) return toast("请选择一项");
    return this.runAction(() => service.vote(activity._id, voteIndex, activity.poll.revision));
  },
  showQueue() { this.setData({ sheet: "wait" }); },
  leaveQueue() {
    return this.runAction(() => service.waitlist(this.data.activity._id, false));
  },
  changeSignup() {
    if (!this.data.invite.canChange) return;
    this.openSelection(true);
  },
  openSelection(changing, retained, hint = "") {
    const { activity, invite } = this.data;
    const items = invite?.projects || activity.subItems || [];
    const options = signupOptions(items, retained || (changing ? items.filter(i => i.mine).map(i => i.id) : []));
    const updating = this.data.showSubItemSignup && !!hint;
    this.setData({
      changing, signupHint: hint, signupNote: hint ? this.data.signupNote : (changing ? invite.note : ""),
      subItemSignupContainerRendered: true, showSubItemSignup: !!updating,
      signupSelection: options.filter(item => item.selected).map(item => item.id),
      signupOptions: options,
      signupSheetContentHeightRpx: options.length > 2 ? 1384.62 : 1073.08
    }, () => {
      if (!updating) wx.nextTick(() => {
        if (!this._detailUnloaded && this.data.subItemSignupContainerRendered) this.setData({ showSubItemSignup: true });
      });
    });
  },
  async loadAlbum(more = false) {
    const id = this.data.activityId;
    if (more && (!this.data.albumCursor || this.data.albumBusy)) return;
    const revision = this._albumRevision = (this._albumRevision || 0) + 1;
    this.setData({ albumBusy: true, albumError: false });
    try {
      const result = await memory.list({ activity_id: id, individual: true, limit: 24, cursor: more ? this.data.albumCursor : "" });
      if (this._detailUnloaded || revision !== this._albumRevision) return;
      const album = more ? this.data.album.slice() : [];
      for (const row of result.items) {
        const post = memory.presentation(row);
        post.media.forEach(media => album.push({ ...media, postId: row.id, author: post.author.nickname }));
      }
      this.setData({ album, albumCursor: result.cursor || "", albumBusy: false });
    } catch (err) {
      if (revision === this._albumRevision && !this._detailUnloaded) this.setData({ albumError: true, albumBusy: false });
    }
  },
  retryAlbum() { return this.loadAlbum(!!this.data.albumCursor); },
  onDetailEnd() { if (this.data.albumOpen) return this.loadAlbum(true); },
  moreAlbum() { return this.loadAlbum(true); },
  openAlbum() { this.setData({ albumOpen: true, detailScrollTop: 0 }); this.backToTop(); },
  openMoment(e) {
    const item = this.data.album[e.currentTarget.dataset.index];
    wx.navigateTo({ url: "/pages/memory_detail/memory_detail?id=" + item.postId + "&media_id=" + item.id });
  },
  postMoment() {
    // A successful first login yields a guest session, not membership.
    const { accessToken, userRole, isAuthenticated } = getApp().globalData;
    if (!accessToken) return this.ask("loginMemory");
    if (!isAuthenticated || !["user", "admin"].includes(userRole)) return this.ask("memoryPermission");
    this.closeSheet();
    wx.navigateTo({
      url: "/pages/memory_create/memory_create?activity_id=" + this.data.activityId,
      fail: () => toast("无法打开投稿页，请重试")
    });
  }
};
