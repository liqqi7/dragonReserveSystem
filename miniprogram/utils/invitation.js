const colors = require("./inviteColors");
const { formatActivityDate, formatActivityTime, parseLocalDateTime } = require("./activityDetail");

function theme(coverId) {
  const palette = colors[coverId] || ["#433079", "#463771", "#292850", "#161A34"];
  const [top, mid, lower, base] = palette;
  return {
    base,
    background: `linear-gradient(180deg, ${top} 0%, ${top} 711.54rpx, ${mid} 930rpx, ${lower} 1230rpx, ${base} 1470rpx)`,
    shade: `linear-gradient(180deg, rgba(10,18,32,0.73) 0%, rgba(16,18,35,0.64) 18%, rgba(35,18,41,0) 34%, rgba(17,15,30,0.04) 43%, rgba(22,13,26,0.7) 58%, ${top} 87%, ${top} 100%)`
  };
}

function interval(start, end) {
  if (!start || !end) return "";
  const clocks = formatActivityTime(start, end).split(" - ");
  const nextDay = String(start).slice(0, 10) !== String(end).slice(0, 10);
  return clocks[0] + "–" + (nextDay ? formatActivityDate(end).split(" ")[0] + " " : "") + clocks[1];
}

function pollView(poll) {
  if (!poll) return null;
  const total = poll.counts.reduce((a, b) => a + b, 0);
  return {
    ...poll, total, voted: poll.choice != null,
    deadlineLabel: formatActivityDate(poll.deadline) + " " + poll.deadline.slice(11, 16),
    results: poll.options.map((label, i) => ({
      label, votes: poll.counts[i], percent: total ? Math.round(poll.counts[i] * 100 / total) : 0
    }))
  };
}

function invitation(activity, userId) {
  const people = activity.participants || [];
  const count = people.length;
  const capacity = activity.maxParticipants;
  const free = capacity == null ? null : Math.max(0, capacity - count);
  const mine = people.find(person => String(person.userId) === String(userId));
  const host = activity.host || people.find(p => p.userId === activity.createdBy);
  const date = parseLocalDateTime(activity.startTime);
  const dayLabel = formatActivityDate(activity.startTime);
  const projects = (activity.subItems || []).map(item => {
    const remaining = Math.max(0, item.max_participants - item.current_participants);
    return {
      ...item, remaining,
      time: interval(item.start_time || activity.startTime, item.end_time || activity.endTime),
      percent: Math.min(100, Math.round(100 * item.current_participants / item.max_participants)),
      mine: !!(item.signed_up || (mine && (mine.subItemIds || []).includes(item.id)))
    };
  });
  const ended = activity.status === "已结束";
  const cancelled = ["已取消", "已流局"].includes(activity.status);
  const upcoming = activity.status === "未开始" && !activity.activityStarted;
  const paused = upcoming && activity.signupEnabled === false;
  const ready = activity.waitPosition > 0 && (free == null || activity.waitPosition <= free);
  const wait = upcoming && !activity.hasSignedUp && !paused && !ready &&
    (activity.waitPosition || (free != null && free <= (activity.waitCount || 0)));
  return {
    ...theme(activity.activityCoverId),
    name: activity.name, cover: activity.largeCardBgImageUrl, remark: activity.remark,
    status: paused ? "报名暂停" : upcoming && free === 0 ? "已满员" : activity.detailStatusTag,
    day: date ? date.getDate() : "—", month: date ? date.getMonth() + 1 : "",
    when: (dayLabel.split(" ")[1] || "") + "  " + interval(activity.startTime, activity.endTime),
    interval: interval(activity.startTime, activity.endTime),
    date: dayLabel, place: activity.locationName || "集合地点待定",
    hostName: host && host.name || "发起人",
    hostAvatar: host && host.avatarUrl || "/images/default-avatar.svg",
    people: people.slice(0, 9), count, capacity, free, projects,
    attendance: count ? Math.round((activity.checkinCount || 0) * 100 / count) : 0,
    joined: projects.filter(p => p.mine).map(p => p.name).join("、"),
    note: mine && (activity.signupNotes || {})[mine.id] || "",
    canChange: !!(mine && upcoming && !paused && !activity.hasCheckedIn),
    ended, cancelled, upcoming, paused, ready, wait: !!wait, poll: pollView(activity.poll)
  };
}

function signupOptions(items, selected) {
  return items.map(item => {
    const full = !item.mine && item.current_participants >= item.max_participants;
    return { ...item, full, selected: !full && selected.includes(item.id) };
  });
}

module.exports = { invitation, theme, interval, signupOptions };
