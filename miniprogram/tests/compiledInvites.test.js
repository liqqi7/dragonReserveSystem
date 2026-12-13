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
          assert.ok(tree.includes("inv-image") && tree.includes("日落桨板局"),code + " missing shared template");
        }
        if (code === "A01") assert.equal(tree.split('"class":"cover"').length - 1,9);
        if (code === "C01") assert.ok(!tree.includes("optionalProjects"));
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
