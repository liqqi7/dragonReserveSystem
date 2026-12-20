const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const os = require("node:os");
const { spawnSync } = require("node:child_process");
const screens = require("./helpers/inviteScreens.cjs");

test("D2 compiled views expose the expected controls and content for A01–H11", {
  skip: !process.env.WCC_BIN && "Set WCC_BIN to run the compiled invitation view checks"
}, () => {
  const cwd = path.resolve(__dirname, "..");
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(),"d2-wcc-"));
  try {
    const output = path.join(tmp,"screens.js");
    const files = ["pages","components","templates"].flatMap(folder =>
      fs.readdirSync(path.join(cwd,folder),{recursive:true})
        .filter(name => /\.(wxml|wxs)$/.test(name)).map(name => folder + "/" + name));
    const r = spawnSync(process.env.WCC_BIN,["-o",output,...files],{cwd,encoding:"utf8",timeout:30000});
    assert.equal(r.status,0,r.error?.message || r.stderr);
    const context = { window:{}, console };
    vm.runInNewContext(fs.readFileSync(output,"utf8"),context);
    const cases = screens();
    const { loadingLayout } = require("../utils/invitation");
    const renderLoading = (page, data) => {
      const render = context.$gwx("pages/" + page + "/" + page + ".wxml");
      const input = vm.runInNewContext("(" + JSON.stringify({ loading:true, ...data }) + ")", context);
      return JSON.stringify(render(input));
    };
    const sample = cases.E01.data.activity;
    const layout = loadingLayout("fixture", sample);
    const active = renderLoading("activity_detail", {layout});
    assert.equal(active.split("glass inv-project").length - 1, 2);
    assert.equal(active.split("inv-face loading-fill").length - 1, sample.participants.length);
    assert.ok(active.includes("loading-title-bar") && active.includes("loading-host"));
    assert.ok(!active.includes("loading-manage") && !active.includes("onTapPrimaryAction"));
    const solo = loadingLayout("solo", {...sample, subItems:[], participants:[]});
    const manager = renderLoading("activity_detail", {layout:{...solo, manage:true}});
    assert.ok(!manager.includes("inv-project") && !manager.includes("inv-faces") && manager.includes("loading-manage"));
    const ended = renderLoading("activity_detail", {layout:loadingLayout("ended", {...sample,status:"已结束"})});
    assert.ok(ended.includes("loading-stat") && ended.includes("moment loading-fill") && !ended.includes("inv-calendar"));
    const cancelled = renderLoading("activity_detail", {layout:loadingLayout("cancelled", {...sample,status:"已取消"})});
    assert.ok(!cancelled.includes("inv-calendar") && !cancelled.includes("inv-project") && !cancelled.includes("inv-faces"));
    const edit = renderLoading("activity_edit", {layout});
    assert.equal(edit.split("compose-row").length - 1, 5);
    assert.ok(edit.includes("loading-title-bar") && edit.includes("loading-host") && edit.includes("inv-dock loading-dock"));
    const create = renderLoading("activity_create", {step:1, loadingCovers:true, covers:[]});
    assert.equal(create.split('"class":"cover"').length - 1, 9);
    assert.ok(create.includes("preview-loading"));
    for(const group of "ABCDEFGH") {
      for(let n=1; n<=11; n++) {
        const code = group + String(n).padStart(2,"0");
        const {page,data,expected} = cases[code];
        const render = context.$gwx("pages/" + page + "/" + page + ".wxml");
        // WCC distinguishes objects created inside its JavaScript realm (e.g. component arrays).
        const input = vm.runInNewContext("(" + JSON.stringify(data) + ")", context);
        const tree = JSON.stringify(render(input));
        assert.ok(tree.includes(expected),code + " missing " + expected);
        if (["A02","A08","B02","B06","E01"].includes(code)) {
          assert.ok(tree.includes("inv-art") && tree.includes("inv-shade") && tree.includes(input.invite.background) && tree.includes("日落桨板局"),code + " missing shared template");
        }
        if (["A02", "B02", "E01"].includes(code)) {
          assert.ok(tree.includes("inv-backdrop inv-reveal") && tree.includes("inv-art inv-wait"), code + " uses the known gradient while waiting for image load");
          input.invite.precolored = false;
          const pending = JSON.stringify(render(input));
          assert.ok(pending.includes("inv-backdrop inv-wait"), code + " waits for the sampled palette");
          input.readyCoverSrc = "stale-image.jpg";
          assert.ok(JSON.stringify(render(input)).includes("inv-backdrop inv-wait"));
          input.readyCoverSrc = input.invite.cover;
          const ready = JSON.stringify(render(input));
          assert.ok(ready.includes("inv-backdrop inv-reveal") && ready.includes("inv-art inv-reveal"), code + " reveals the image with the palette");
        }
        if (code === "A01") assert.equal(tree.split('"class":"cover"').length - 1,9);
        if (code === "C01") assert.ok(!tree.includes("optionalProjects"));
        if (code === "D01" || code === "D11") {
          const action = code === "D01" ? "check" : "undo";
          const nodes = [];
          function visit(node) {
            if (node.attr?.bindtap === "personAction" && node.attr["data-action"] === action) {
              nodes.push(node.attr["data-id"]);
            }
            node.children?.forEach(visit);
          }
          visit(JSON.parse(tree));
          assert.deepEqual(nodes, data.participantDrawerList.map(row => row.id));
          input.rosterError = "请重新加载名单";
          const stale = JSON.stringify(render(input));
          assert.ok(stale.includes("重新加载名单") && stale.includes('"bindtap":"openParticipantsDrawer"'));
          assert.ok(!stale.includes("personAction"));
          input.rosterError = "";
          input.isAdmin = false;
          assert.ok(!JSON.stringify(render(input)).includes("personAction"));
        }
        if (code === "D08") assert.ok(!tree.includes("submitVote"));
        if (code === "A06") {
          assert.ok(tree.includes('"type":"number"') && tree.includes("commitQuota"));
          assert.ok(tree.includes('"items":[{'),"sub-items reach the editor");
          const component = context.$gwx("components/activity-subitems-editor/index.wxml");
          const projects = JSON.stringify(component({items:input.form.subItems, renderContent:true}));
          assert.equal(projects.split('"bindinput":"countInput"').length - 1,2);
          assert.equal(projects.split('"bindtap":"clock"').length - 1,4);
        }
      }
    }
  } finally {
    fs.rmSync(tmp,{recursive:true,force:true});
  }
});
