const test = require("node:test");
const assert = require("node:assert/strict");
const { presets, paperPalette, homeTheme, sampleHomeCover } = require("../utils/homePalette");
const { sampleCover } = require("../utils/invitePalette");
const catalog = require("../../backend/app/assets/activity-covers/catalog.json");

test("all current covers have eight A+ stops and separate Skyline gradients", () => {
  const ids = catalog.artists.flatMap(a => a.artworks.filter(x => !x.deprecated).map(x => x.id));
  assert.deepEqual(Object.keys(presets), ids);
  for (const id of ids) {
    const colors = presets[id];
    assert.equal(colors.length, 8);
    colors.forEach(color => assert.match(color, /^#[0-9A-F]{6}$/));
    const theme = homeTheme(id);
    for (const key of ["homeGlow", "homeLight", "homeWash", "homeShade", "homeFoot"]) {
      assert.equal(theme[key].match(/gradient\(/g).length, 1);
    }
    assert.ok(theme.homeShade.includes(colors[5]) && theme.homeFoot.includes(colors[5]));
    assert.equal(theme.homeEdge, colors[6]);
  }
});

test("four reference illustrations retain the approved bright and title colours", () => {
  for (const [suffix, bright, title] of [
    ["001", "#1A85BA", "#1A4675"], ["002", "#DA4E32", "#812125"],
    ["007", "#138B8B", "#134B57"], ["009", "#19899F", "#174964"]
  ]) {
    const stops = presets["miguel-angel-camprubi-" + suffix];
    assert.deepEqual([stops[1], stops[5]], [bright, title]);
  }
});

function paper(percent) {
  return Uint8ClampedArray.from(Array.from({ length: 100 }, (_, i) =>
    i < percent ? [255,255,255,255] : [20,150,220,255]).flat());
}

test("paper threshold excludes empty, transparent, grey and full-bleed artwork", () => {
  assert.equal(paperPalette(paper(54)), null);
  assert.equal(paperPalette(paper(55)).length, 8);
  assert.equal(paperPalette(paper(100)), null);
  assert.equal(paperPalette(new Uint8Array(400)), null);
});

test("custom poster samples both crops once, separately from detail colours", async t => {
  const old = global.wx;
  t.after(() => { global.wx = old; });
  const sizes = [];
  global.wx = {createOffscreenCanvas() {
    return {
      createImage: () => ({ width: 600, height: 800, set src(v) { this.onload(); } }),
      getContext: () => ({
        drawImage() {}, clearRect() {},
        getImageData(x,y,w,h) {
          sizes.push([w,h]);
          const data = new Uint8ClampedArray(w*h*4);
          for (let i=0;i<data.length;i+=4) data.set(i < data.length*.8 ? [255,255,255,255] : [24,116,200,255], i);
          return { data };
        }
      })
    };
  }};
  const src = "wxfile://poster-408";
  const [a,b] = await Promise.all([sampleHomeCover(src), sampleHomeCover(src)]);
  assert.equal(a, b);
  assert.equal(a.length, 8);
  assert.equal((await sampleCover(src)).length, 4);
  assert.equal(homeTheme("",src).homeBase, a[5]);
  assert.deepEqual(sizes, [[50,31],[50,43],[50,31]]);
});
