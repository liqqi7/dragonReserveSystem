const { pollDeadlineError, toLocalDateTime } = require("./activityForm");

const pollMethods = {
  editPoll(poll, fallback) {
    const locked = !!(poll && (poll.closed || poll.counts?.some(Boolean)));
    this.setData({
      sheet: "poll", pollLocked: locked, pollQuestion: poll?.question || "",
      pollOptions: poll ? poll.options.slice() : ["", ""],
      pollDeadline: String(poll?.deadline || fallback || "").replace("T", " ").slice(0, 16)
    });
  },
  pollInput(e) {
    const { index } = e.currentTarget.dataset;
    this.setData({ [index == null ? "pollQuestion" : "pollOptions[" + index + "]"]: e.detail.value });
  },
  addOption() {
    if (!this.data.pollLocked && this.data.pollOptions.length < 6) this.setData({ pollOptions: [...this.data.pollOptions, ""] });
  },
  removeOption(e) {
    if (this.data.pollLocked || this.data.pollOptions.length <= 2) return;
    this.setData({ pollOptions: this.data.pollOptions.filter((_, i) => i !== Number(e.currentTarget.dataset.index)) });
  },
  pickDeadline() { if (!this.data.pollLocked) this.setData({ pickingDeadline: true }); },
  closeDeadline() { this.setData({ pickingDeadline: false }); },
  setDeadline(e) { this.setData({ pollDeadline: e.detail.dateValue + " " + e.detail.timeValue, pickingDeadline: false }); },
  pollPayload() {
    const question = this.data.pollQuestion.trim();
    const options = this.data.pollOptions.map(v => v.trim());
    const deadline = this.data.pollDeadline.replace(" ", "T");
    if (!question || options.some(v => !v) || new Set(options).size !== options.length) {
      wx.showToast({ title: "请填写问题和不同的选项", icon: "none" });
      return null;
    }
    const { form, activity } = this.data;
    const end = form ? toLocalDateTime(form.endDate, form.endTime)
      : new Date(String(activity?.endTime || "").replace(" ", "T"));
    const message = pollDeadlineError(deadline + ":00", end);
    if (message) {
      wx.showToast({ title: message, icon: "none" });
      return null;
    }
    return { question, options, deadline: deadline + ":00" };
  }
};

module.exports = { pollMethods };
