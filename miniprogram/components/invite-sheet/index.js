Component({
  options: { multipleSlots: true },
  properties: {
    title: String, form: Boolean, footer: Boolean, busy: Boolean,
    size: { type: String, value: "standard" }, safe: Number
  },
  data: { visible: false },
  lifetimes: {
    ready() { this.setData({ visible: true }); }
  },
  methods: {
    close() { if (!this.data.busy) this.setData({ visible: false }); },
    left() { this.triggerEvent("close"); }
  }
});
