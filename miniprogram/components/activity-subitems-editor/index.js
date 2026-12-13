const { getRpxPerPx } = require("../../utils/safeArea");
const { clamp } = require("../../utils/number");
const {
  getSwipeSettledState: settleSwipe,
  SWIPE_OPEN_THRESHOLD_RATIO,
  SWIPE_CLOSE_THRESHOLD_RATIO
} = require("../../utils/swipe");

const ACTION_OFFSET_RPX = 138.46;
const ACTION_AREA_WIDTH_RPX = 130.77;
const MIN_SUBITEM_COUNT = 2;
const INSERT_ACTIVATION_DELAY_MS = 32;
const INSERT_ANIMATION_MS = 240;
const CONTENT_ENTER_ANIMATION_MS = 360;
const CONTENT_EXIT_ANIMATION_MS = 360;
const ITEM_REMOVE_EXIT_ANIMATION_MS = 150;
const ITEM_REMOVE_COLLAPSE_DELAY_MS = 48;
const ITEM_REMOVE_COLLAPSE_ANIMATION_MS = 240;
const ITEM_REMOVE_ANIMATION_MS = ITEM_REMOVE_COLLAPSE_DELAY_MS + ITEM_REMOVE_COLLAPSE_ANIMATION_MS;
const SWIPE_TRANSITION_RESTORE_DELAY_MS = 32;

function getSwipeSettledState(startOffsetX, endOffsetX) {
  return settleSwipe(startOffsetX, endOffsetX, ACTION_OFFSET_RPX);
}

function rowKey(item, index) {
  return item && item.id != null && item.id !== "" ? `subitem-${item.id}` : `subitem-new-${index}`;
}

function canRemoveSubitem(items) {
  return Array.isArray(items) && items.length > MIN_SUBITEM_COUNT;
}

function getQuota(value) {
  const numeric = Number(value);
  return Number.isFinite(numeric) && numeric > 0 ? clamp(numeric, 1, 999) : 12;
}

Component({
  properties: {
    enabled: { type: Boolean, value: false },
    items: { type: Array, value: [] },
    locked: { type: Boolean, value: false },
    maxParticipants: { type: Number, value: 12 }
  },

  data: {
    editingCount: -1, countText: "",
    rowStates: [],
    insertingIndex: -1,
    insertVisible: false,
    contentEntering: false,
    contentLeaving: false,
    renderContent: false,
    removingIndex: -1,
    removalPhase: "",
    suppressSwipeTransition: false
  },
  observers: {
    enabled(enabled) {
      const wasEnabled = this._lastEnabled;
      this._lastEnabled = enabled;
      if (enabled) {
        clearTimeout(this._contentExitTimer);
        this._contentExitTimer = null;
        this.setData({ renderContent: true, contentLeaving: false });
        if (wasEnabled !== false) return;
        this.setData({ contentEntering: true });
        clearTimeout(this._contentEnterTimer);
        this._contentEnterTimer = setTimeout(() => {
          this._contentEnterTimer = null;
          this.setData({ contentEntering: false });
        }, CONTENT_ENTER_ANIMATION_MS);
        return;
      }
      clearTimeout(this._contentEnterTimer);
      this._contentEnterTimer = null;
      if (!this.data.renderContent || this.data.contentLeaving) return;
      this.setData({ contentLeaving: true });
      this._contentExitTimer = setTimeout(() => {
        this._contentExitTimer = null;
        this.setData({ renderContent: false, contentLeaving: false });
      }, CONTENT_EXIT_ANIMATION_MS);
    },
    items(items) {
      const list = Array.isArray(items) ? items : [];
      const previous = Array.isArray(this.data.rowStates) ? this.data.rowStates : [];
      const removedIndex = this._pendingRemovedIndex;
      const removalCommitted = Number.isInteger(removedIndex)
        && list.length === Math.max(0, previous.length - 1);
      const next = list.map((item, index) => {
        const key = rowKey(item, index);
        if (removalCommitted || !canRemoveSubitem(list)) return { key, offsetX: 0 };
        const prior = previous.find(row => row.key === key);
        return prior
          ? { ...prior, key }
          : { key, offsetX: 0 };
      });
      const label = value => value && String(value).slice(5, 16).replace("T", " ");
      const patch = {
        rowStates: next,
        clocks: list.map(item => ({ start: label(item.start_time) || "随活动开始", end: label(item.end_time) || "随活动结束" }))
      };
      if (removalCommitted) {
        patch.removingIndex = -1;
        patch.removalPhase = "";
        this._pendingRemovedIndex = null;
        this.setData(patch, () => {
          clearTimeout(this._swipeTransitionRestoreTimer);
          this._swipeTransitionRestoreTimer = setTimeout(() => {
            this._swipeTransitionRestoreTimer = null;
            this.setData({ suppressSwipeTransition: false });
          }, SWIPE_TRANSITION_RESTORE_DELAY_MS);
          if (this._swipeTransitionRestoreTimer && typeof this._swipeTransitionRestoreTimer.unref === "function") {
            this._swipeTransitionRestoreTimer.unref();
          }
        });
        return;
      }
      this.setData(patch);
    }
  },

  lifetimes: {
    attached() {
      this._lastEnabled = this.properties.enabled;
      const items = Array.isArray(this.properties.items) ? this.properties.items : [];
      this.setData({
        renderContent: Boolean(this.properties.enabled),
        contentLeaving: false,
        contentEntering: false,
        insertingIndex: -1,
        insertVisible: false,
        removingIndex: -1,
        removalPhase: "",
        suppressSwipeTransition: false,
        rowStates: items.map((item, index) => ({ key: rowKey(item, index), offsetX: 0 }))
      });
    },
    detached() {
      clearTimeout(this._insertStartTimer);
      clearTimeout(this._insertTimer);
      clearTimeout(this._contentEnterTimer);
      clearTimeout(this._contentExitTimer);
      clearTimeout(this._removeExitTimer);
      clearTimeout(this._removeTimer);
      clearTimeout(this._swipeTransitionRestoreTimer);
      this._pendingRemovedIndex = null;
      this._gesture = null;
    }
  },

  methods: {
    emit(items, enabled = this.properties.enabled) {
      this.triggerEvent("change", { items, enabled });
    },

    toggleTap() {
      this.toggle({ detail: { value: !this.properties.enabled } });
    },

    toggle(e) {
      const enabled = e.detail.value;
      if (this.properties.locked) {
        wx.showToast({ title: "已有报名，不能切换项目模式", icon: "none" });
        return;
      }
      const quota = getQuota(this.properties.maxParticipants);
      const items = this.properties.items.length
        ? this.properties.items
        : [
          { name: "", max_participants: quota, followsActivityCapacity: true },
          { name: "", max_participants: quota, followsActivityCapacity: true }
        ];
      if (!enabled && this.properties.enabled) {
        if (this._contentExitTimer) return;
        this.setData({ contentLeaving: true });
        // The parent layout changes immediately; only the visual content remains mounted
        // long enough to finish its exit animation.
        this.emit(items, false);
        this._contentExitTimer = setTimeout(() => {
          this._contentExitTimer = null;
          this.setData({ renderContent: false, contentLeaving: false });
        }, CONTENT_EXIT_ANIMATION_MS);
        return;
      }
      this.emit(items, enabled);
    },

    add() {
      const items = Array.isArray(this.properties.items) ? this.properties.items : [];
      if (items.length >= 4) return;
      const insertingIndex = items.length;
      const quota = getQuota(this.properties.maxParticipants);
      const nextItems = [...items, { name: "", max_participants: quota, followsActivityCapacity: true }];
      this.setData({ insertingIndex, insertVisible: false }, () => {
        this.emit(nextItems);
        clearTimeout(this._insertStartTimer);
        clearTimeout(this._insertTimer);
        this._insertStartTimer = setTimeout(() => {
          this._insertStartTimer = null;
          this.setData({ insertVisible: true });
          this._insertTimer = setTimeout(() => {
            this._insertTimer = null;
            this.setData({ insertingIndex: -1, insertVisible: false });
          }, INSERT_ANIMATION_MS);
          if (this._insertTimer && typeof this._insertTimer.unref === "function") this._insertTimer.unref();
        }, INSERT_ACTIVATION_DELAY_MS);
        if (this._insertStartTimer && typeof this._insertStartTimer.unref === "function") this._insertStartTimer.unref();
      });
    },

    input(e) {
      const index = Number(e.currentTarget.dataset.index);
      const items = this.properties.items.map(item => ({ ...item }));
      items[index].name = e.detail.value;
      this.emit(items);
    },

    clock(e) {
      this.triggerEvent("clock", e.currentTarget.dataset);
    },

    countInput(e) {
      this.setData({ editingCount: Number(e.currentTarget.dataset.index), countText: e.detail.value });
    },

    commitCount(e) {
      const { editingCount: index, countText } = this.data;
      if (index < 0 || (e && Number(e.currentTarget.dataset.index) !== index)) return;
      this.setData({ editingCount: -1, countText: "" });
      const items = this.properties.items.slice();
      const item = items[index];
      if (!item || !/^\d{1,3}$/.test(countText)) return;
      const capacity = clamp(Number(countText), Math.max(1, Number(item.current_participants) || 0),
        getQuota(this.properties.maxParticipants));
      if (capacity === item.max_participants) return;
      items[index] = { ...item, max_participants: capacity, followsActivityCapacity: false };
      this.emit(items);
    },

    step(e) {
      const index = Number(e.currentTarget.dataset.index);
      const items = this.properties.items.map(item => ({ ...item }));
      const item = items[index];
      const quota = getQuota(this.properties.maxParticipants);
      const currentParticipants = Number(item.current_participants || 0);
      const currentCapacity = Number(item.max_participants);
      const delta = Number(e.currentTarget.dataset.delta);
      if (delta < 0 && currentCapacity <= Math.max(1, currentParticipants)) return;
      if (delta > 0 && currentCapacity >= quota) return;
      item.max_participants = Math.max(
        1,
        Math.min(quota, currentParticipants),
        Math.min(quota, (Number.isFinite(currentCapacity) ? currentCapacity : 1) + delta)
      );
      if (item.max_participants === currentCapacity) return;
      item.followsActivityCapacity = false;
      this.emit(items);
    },

    getRowStates() {
      const items = Array.isArray(this.properties.items) ? this.properties.items : [];
      const states = Array.isArray(this.data.rowStates) ? this.data.rowStates.slice() : [];
      while (states.length < items.length) {
        const index = states.length;
        states.push({ key: rowKey(items[index], index), offsetX: 0 });
      }
      return states.slice(0, items.length);
    },

    startSwipe(e) {
      const items = Array.isArray(this.properties.items) ? this.properties.items : [];
      if (!canRemoveSubitem(items)) {
        this._gesture = null;
        return;
      }
      const index = Number(e.currentTarget.dataset.index);
      const touch = e.touches && e.touches[0];
      if (!Number.isFinite(index) || !touch) return;
      const states = this.getRowStates();
      const row = states[index];
      if (!row) return;
      this.closeOpenRows(index);
      this._gesture = {
        index,
        startX: touch.clientX,
        startY: touch.clientY,
        startOffsetX: row.offsetX || 0,
        horizontal: null
      };
    },

    moveSwipe(e) {
      const gesture = this._gesture;
      const touch = e.touches && e.touches[0];
      if (!gesture || !touch) return;
      const dx = touch.clientX - gesture.startX;
      const dy = touch.clientY - gesture.startY;
      if (gesture.horizontal === null && (Math.abs(dx) > 6 || Math.abs(dy) > 6)) {
        gesture.horizontal = Math.abs(dx) > Math.abs(dy);
      }
      if (!gesture.horizontal) return;
      const next = clamp(gesture.startOffsetX + dx * getRpxPerPx(), -ACTION_OFFSET_RPX, 0);
      gesture.currentOffsetX = next;
      const states = this.getRowStates().map((row, index) => index === gesture.index
        ? { ...row, offsetX: next }
        : row);
      this.setData({ rowStates: states });
    },

    endSwipe() {
      const gesture = this._gesture;
      this._gesture = null;
      if (!gesture || gesture.horizontal !== true) return;
      const states = this.getRowStates();
      const row = states[gesture.index];
      if (!row) return;
      const endOffsetX = Number.isFinite(gesture.currentOffsetX) ? gesture.currentOffsetX : (row.offsetX || 0);
      const { offsetX } = getSwipeSettledState(gesture.startOffsetX, endOffsetX);
      this.setData({
        rowStates: states.map((item, index) => index === gesture.index ? { ...item, offsetX } : item)
      });
    },

    cancelSwipe() {
      this.endSwipe();
    },

    closeOpenRows(exceptIndex) {
      const states = this.getRowStates().map((row, index) => index === exceptIndex
        ? row
        : { ...row, offsetX: 0 });
      this.setData({ rowStates: states });
    },

    remove(e) {
      const items = Array.isArray(this.properties.items) ? this.properties.items : [];
      if (!canRemoveSubitem(items)) return;
      const index = Number(e.currentTarget.dataset.index);
      if (this.data.removingIndex >= 0 || !items[index]) return;
      if (Number(items[index].current_participants) > 0) {
        wx.showToast({ title: "已有报名的子项目不能删除", icon: "none" });
        return;
      }
      this._gesture = null;
      const rowStates = this.getRowStates().map(row => ({
        ...row,
        offsetX: 0
      }));
      this.setData({
        rowStates,
        suppressSwipeTransition: true,
        removingIndex: index,
        removalPhase: "exiting"
      });
      clearTimeout(this._removeExitTimer);
      clearTimeout(this._removeTimer);
      clearTimeout(this._swipeTransitionRestoreTimer);
      this._removeExitTimer = setTimeout(() => {
        this._removeExitTimer = null;
        this.setData({ removalPhase: "collapsing" });
        this._removeTimer = setTimeout(() => {
          this._removeTimer = null;
          const currentItems = Array.isArray(this.properties.items) ? this.properties.items : [];
          if (!canRemoveSubitem(currentItems)) {
            this.setData({ removingIndex: -1, removalPhase: "", suppressSwipeTransition: false });
            return;
          }
          this._pendingRemovedIndex = index;
          // Keep a zero-height, horizontally neutral placeholder mounted while the
          // parent replaces the array. This prevents Skyline's index-key reuse from
          // transferring the deleted row's swipe transform to the next row.
          this.setData({ removalPhase: "committing" }, () => {
            this.emit(currentItems.filter((_, itemIndex) => itemIndex !== index));
          });
        }, ITEM_REMOVE_COLLAPSE_ANIMATION_MS);
        if (this._removeTimer && typeof this._removeTimer.unref === "function") this._removeTimer.unref();
      }, ITEM_REMOVE_COLLAPSE_DELAY_MS);
      if (this._removeExitTimer && typeof this._removeExitTimer.unref === "function") this._removeExitTimer.unref();
    }
  }
});

if (typeof module !== "undefined") {
  module.exports = {
    ACTION_OFFSET_RPX,
    ACTION_AREA_WIDTH_RPX,
    SWIPE_OPEN_THRESHOLD_RATIO,
    SWIPE_CLOSE_THRESHOLD_RATIO,
    MIN_SUBITEM_COUNT,
    INSERT_ACTIVATION_DELAY_MS,
    INSERT_ANIMATION_MS,
    CONTENT_ENTER_ANIMATION_MS,
    CONTENT_EXIT_ANIMATION_MS,
    ITEM_REMOVE_EXIT_ANIMATION_MS,
    ITEM_REMOVE_COLLAPSE_DELAY_MS,
    ITEM_REMOVE_COLLAPSE_ANIMATION_MS,
    ITEM_REMOVE_ANIMATION_MS,
    SWIPE_TRANSITION_RESTORE_DELAY_MS,
    clamp,
    getSwipeSettledState,
    canRemoveSubitem
  };
}
