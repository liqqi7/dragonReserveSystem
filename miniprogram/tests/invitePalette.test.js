const test = require("node:test");
const assert = require("node:assert/strict");
const { paletteFromPixels } = require("../utils/invitePalette");
const { invitation, applyCoverTheme, theme } = require("../utils/invitation");
const actions = require("../pages/activity_detail/inviteActions");

function pixels(r, g, b, a = 255) {
  const data = new Uint8ClampedArray(50 * 31 * 4);
  for (let i = 0; i < data.length; i += 4) data.set([r, g, b, a], i);
  return data;
}

function mockCanvas(t) {
  const previous = global.wx;
  t.after(() => { global.wx = previous; });
  const images = [];
  global.wx = {
    createOffscreenCanvas({width, height}) {
      const image = { width: 2000, height: 1000 };
      images.push(image);
      return {
        createImage: () => image,
        getContext: () => ({
          drawImage(_image, ...args) { image.crop = args; },
          getImageData() { return { data: image.data }; }
        }),
        width, height
      };
    }
  };
  return images;
}

const view = (src, id) => invitation({ activityCoverId: id, largeCardBgImageUrl: src, participants: [] });
function pageFor(src, id) {
  return {
    data: { invite: view(src, id) },
    setData(patch) {
      for (const [key, value] of Object.entries(patch)) {
        if (key.startsWith("invite.")) this.data.invite[key.slice(7)] = value;
        else this.data[key] = value;
      }
    }
  };
}

test("neutral and transparent covers keep a neutral gradient, without inventing a hue", () => {
  const neutral = paletteFromPixels(pixels(140, 140, 140));
  assert.deepEqual(paletteFromPixels(pixels(255, 0, 0, 0)), neutral);
  assert.deepEqual(paletteFromPixels(pixels(255, 255, 255)), neutral);
  for (const color of neutral) assert.match(color, /^#([0-9A-F]{2})\1\1$/);
  assert.notDeepEqual(paletteFromPixels(pixels(10, 200, 40)), neutral);
});

test("new photo with no catalog id samples the visible crop once and reuses only its colours", async t => {
  const images = mockCanvas(t);
  const src = "wxfile://tmp/photo.jpg";
  const page = pageFor(src);
  const handle = () => actions.onCoverImageLoad.call(page, { currentTarget: { dataset: { coverSrc: src } } });
  const a = handle(), b = handle();
  assert.equal(images.length, 1);
  const image = images[0];
  image.data = pixels(230, 40, 10);
  image.onload();
  await Promise.all([a, b]);
  assert.deepEqual(image.crop.slice(4), [0, 0, 50, 31]);
  assert.equal(Math.round(image.crop[1]), 140);
  assert.equal(Math.round(image.crop[3]), 620);
  assert.equal(page.data.invite.base, paletteFromPixels(image.data)[3]);
  assert.notEqual(page.data.invite.base, theme().base);
  assert.equal(view(src).background, page.data.invite.background);
  await handle();
  assert.equal(images.length, 1);
  const builtIn = pageFor("known.jpg", "ardhira-putra-001");
  await applyCoverTheme(builtIn, "known.jpg");
  assert.equal(images.length, 1);
});

test("late sampling after replacement or unload cannot recolour the active invitation", async t => {
  const images = mockCanvas(t);
  const page = pageFor("first.jpg");
  const old = applyCoverTheme(page, "first.jpg");
  page.data.invite = view("second.jpg");
  const current = applyCoverTheme(page, "second.jpg");
  images[1].data = pixels(20, 20, 255);
  images[1].onload();
  await current;
  images[0].data = pixels(220, 35, 25);
  images[0].onload();
  await old;
  assert.equal(page.data.invite.base, paletteFromPixels(images[1].data)[3]);
  page.data.invite = view("last.jpg");
  const last = applyCoverTheme(page, "last.jpg");
  page._detailUnloaded = true;
  images[2].data = pixels(245, 21, 31);
  images[2].onload();
  await last;
  assert.equal(page.data.invite.base, theme().base);
});

test("failed reads keep the fallback gradient and allow a retry", async t => {
  const images = mockCanvas(t);
  const page = pageFor("retry.jpg");
  const first = applyCoverTheme(page, "retry.jpg");
  images[0].onerror();
  await first;
  assert.equal(page.data.invite.background, theme().background);
  const second = applyCoverTheme(page, "retry.jpg");
  images[1].data = pixels(220, 100, 35);
  images[1].onload();
  await second;
  assert.notEqual(page.data.invite.background, theme().background);
});

test("loading starts neutral, reuses an activity's colour, and never caches draft selections", async t => {
  const { loadingBase, rememberBase } = require("../utils/invitation");
  const images = mockCanvas(t);
  const src = "wxfile://tmp/revisit.jpg";
  const page = pageFor(src);
  page.data.activityId = "revisit";
  assert.equal(loadingBase(page.data.activityId), "#202020");
  assert.equal(page.data.invite.precolored, false);
  rememberBase("revisit", "#121A22");
  const task = applyCoverTheme(page, src);
  assert.equal(page.data.readyCoverSrc, undefined);
  images[0].data = pixels(210, 50, 40);
  images[0].onload();
  await task;
  assert.equal(page.data.readyCoverSrc, src);
  assert.equal(loadingBase("revisit"), "#121A22");
  assert.equal(loadingBase("another"), "#202020");
  assert.equal(view(src).precolored, true);
  page.data.activity = { _id: "revisit" };
  await applyCoverTheme(page, src);
  assert.equal(loadingBase("revisit"), page.data.invite.base);
  assert.equal(images.length, 1);
});

test("loading layout uses list counts, remembers only slots, and follows newer list data", () => {
  const { loadingLayout, rememberBase } = require("../utils/invitation");
  const id = 31415;
  const initial = loadingLayout(id);
  const layout = loadingLayout(id, {
    name: "周末桌游",
    remark: "欢迎加入\n记得带水",
    subItems: [{ name: "A" }, { name: "B" }],
    participants: [{ name: "小明" }],
    hasSignedUp: true
  });
  assert.deepEqual(layout, {
    ended: false, cancelled: false, projects: [0, 1], faces: [0],
    signedUp: true, titleLines: [0], noteLines: [0, 1]
  });
  rememberBase(id, "#123456", layout);
  rememberBase(String(id), "#234567");
  assert.deepEqual(loadingLayout(String(id)), layout);
  assert.deepEqual(loadingLayout("different"), initial);
  const empty = loadingLayout(id, { subItems: [], participants: [], status: "已流局" });
  assert.equal(empty.cancelled, true);
  assert.deepEqual(empty.projects, []);
  assert.deepEqual(empty.faces, []);
});

test("loading layout bounds long text, project rows and faces for the first screen", () => {
  const { loadingLayout } = require("../utils/invitation");
  const layout = loadingLayout("long", {
    status: "已结束", name: "桌游".repeat(50), remark: "欢迎\n".repeat(50),
    subItems: Array(30), participants: Array(100)
  });
  assert.equal(layout.ended, true);
  assert.equal(layout.titleLines.length, 3);
  assert.equal(layout.noteLines.length, 4);
  assert.equal(layout.projects.length, 4);
  assert.equal(layout.faces.length, 9);
});

test("a missing sampler reveals the picture on neutral grey, but a stale load stays hidden", async t => {
  const previous = global.wx;
  t.after(() => { global.wx = previous; });
  global.wx = {};
  const page = pageFor("current-source.jpg");
  await applyCoverTheme(page, "stale.jpg");
  assert.equal(page.data.readyCoverSrc, undefined);
  await applyCoverTheme(page, "current-source.jpg");
  assert.equal(page.data.readyCoverSrc, "current-source.jpg");
  assert.equal(page.data.invite.base, "#202020");
});
