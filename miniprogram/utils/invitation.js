const colors = require("./inviteColors");
const { sampleCover, cachedPalette } = require("./invitePalette");
const { formatActivityDate, formatActivityTime, parseLocalDateTime } = require("./activityDetail");

function tint(hex, alpha) {
  const rgb = parseInt(hex.slice(1), 16);
  return `rgba(${rgb >> 16},${(rgb >> 8) & 255},${rgb & 255},${alpha})`;
}

// Keep only colours and placeholder counts. Do not cache names, photos or draft content.
const viewed = new Map();
const slots = n => Array.from({ length: n }, (_, index) => index);

function lineSlots(value, chars, limit) {
  const rows = String(value || "").split("\n").reduce((n, line) => {
    const units = Array.from(line).reduce((sum, char) => sum + (char.charCodeAt(0) < 128 ? .55 : 1), 0);
    return n + Math.max(1, Math.ceil(units / chars));
  }, 0);
  return slots(Math.min(rows, limit));
}

const defaultLoadingLayout = {
  ended: false, cancelled: false, signedUp: false,
  projects: slots(2), faces: slots(4), titleLines: slots(1), noteLines: slots(2)
};

function loadingLayout(activityId, activity) {
  if (!activity) return viewed.get(String(activityId))?.layout || defaultLoadingLayout;
  return {
    ended: activity.status === "已结束",
    cancelled: ["已取消", "已流局"].includes(activity.status),
    projects: slots(Math.min(4, activity.subItems?.length ?? 2)),
    faces: slots(Math.min(9, activity.participants?.length ?? 4)),
    signedUp: !!activity.hasSignedUp,
    titleLines: lineSlots(activity.name, 11, 3),
    noteLines: lineSlots(activity.remark, 23, 4)
  };
}

function loadingBase(activityId) {
  return viewed.get(String(activityId))?.base || "#202020";
}

function rememberBase(activityId, base, layout) {
  if (!activityId) return;
  const id = String(activityId);
  const savedLayout = layout || viewed.get(id)?.layout;
  viewed.delete(id);
  if (viewed.size >= 48) viewed.delete(viewed.keys().next().value);
  viewed.set(id, { base, layout: savedLayout });
}

function theme(coverId, src) {
  const palette = Array.isArray(colors[coverId]) ? colors[coverId] : cachedPalette(src);
  const [top, mid, lower, base] = palette || ["#484848", "#393939", "#2B2B2B", "#202020"];
  // One wash spans twice the artwork height. It is opaque before the image ends at 50%.
  const stops = [
    `${tint(base, .77)} 0%`, `${tint(base, .62)} 8%`,
    `${tint(base, .08)} 16%`, `${tint(base, .04)} 19%`,
    `${tint(base, .44)} 25%`, `${tint(base, .77)} 31%`,
    `${tint(mid, .94)} 40%`, `${top} 48%`,
    `${mid} 64%`, `${lower} 82%`, `${base} 100%`
  ];
  return {
    base, precolored: !!palette,
    background: `linear-gradient(180deg, ${stops.join(", ")})`
  };
}

async function applyCoverTheme(page, src) {
  const current = () => !page._unloaded && !page._detailUnloaded && page.data.invite?.cover === src;
  if (!src || !current()) return;
  const patch = { readyCoverSrc: src };
  if (!page.data.invite.precolored && typeof wx !== "undefined" && wx.createOffscreenCanvas) {
    const palette = await sampleCover(src);
    if (!current()) return;
    if (palette) {
      const { base, background } = theme(page.data.invite.coverId, src);
      patch["invite.base"] = base;
      patch["invite.background"] = background;
      if (page.data.activity) rememberBase(page.data.activityId, base);
    }
  }
  // Reveal in the same frame as the palette, including the neutral fallback on failure.
  page.setData(patch);
}

function setInviteBar(onCover) {
  if (typeof wx === "undefined" || typeof wx.setNavigationBarColor !== "function") return;
  wx.setNavigationBarColor({
    frontColor: onCover ? "#ffffff" : "#000000",
    backgroundColor: onCover ? "#202020" : "#ffffff"
  });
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
    ...theme(activity.activityCoverId, activity.largeCardBgImageUrl),
    coverId: activity.activityCoverId || "",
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

module.exports = { invitation, theme, interval, signupOptions, setInviteBar, applyCoverTheme, loadingBase, rememberBase, loadingLayout, defaultLoadingLayout };
