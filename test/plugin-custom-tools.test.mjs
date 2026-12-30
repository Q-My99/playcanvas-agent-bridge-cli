import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import test from "node:test";
import { PluginHost } from "../dist/plugins/host.js";
import { PluginStore, parsePluginSource } from "../dist/plugins/store.js";

test("custom-tools installs offline, pairs Launch with its Editor, and removes both page scripts on disable", async (t) => {
  const tmp = join(process.cwd(), "tmp");
  await mkdir(tmp, { recursive: true });
  const root = await mkdtemp(join(tmp, "custom-tools-store-"));
  const store = new PluginStore(join(root, "plugins"), {
    officialDir: join(process.cwd(), "plugins"),
    remoteCatalogUrl: null,
    fetch: () => { throw new Error("Unexpected network request"); },
  });
  const targets = ["editor", "launch"].map((kind, i) => ({
    kind, id: `tab:${i}`, clientId: `test-${i}`, connected: true, ready: true,
    url: `https://example.org/${kind}/`, projectId: "12", sceneId: "34", branchId: "main",
  }));
  const pages = new Map();
  const host = new PluginHost({
    store,
    workspace: { rootDir: root },
    listTargets: () => targets,
    log: () => {},
    requestTarget: async (id, method, params) => {
      if (method === "plugin:custom-tools:writeFace") {
        assert.equal(id, "tab:0");
        assert.deepEqual(params, { projectId: "12", sceneId: "34", branchId: "main", request: { model: "test" } });
        return { ok: true, data: { saved: true } };
      }
      assert.equal(method, "bridge:syncPlugins");
      const { plugins } = params;
      pages.set(id, plugins);
      return { ok: true, data: { plugins: plugins.map((p) => ({ id: p.id, ok: true })) } };
    },
  });
  t.after(async () => {
    await host.close();
    await rm(root, { recursive: true, force: true });
  });
  const entry = (await store.available()).find((p) => p.id === "custom-tools");
  assert.ok(entry);
  const info = await host.add(parsePluginSource("custom-tools"));
  assert.equal(info.state, "active");
  assert.equal(info.source.type, "official");
  assert.equal(info.version, entry.version);
  const pkg = JSON.parse(await readFile(join(info.path, "package.json"), "utf8"));
  assert.equal(pkg.version, info.version);
  const readme = await readFile(join(info.path, "README.md"), "utf8");
  assert.equal(readme.split(/\r?\n/, 1)[0], `# Custom Tools ${info.version}`);
  for (const guide of ["USAGE.md", "AGENTS.md"]) {
    assert.ok(readme.includes(`](./${guide})`), `missing link to ${guide}`);
    assert.ok((await readFile(join(info.path, guide), "utf8")).trim(), `empty ${guide}`);
  }
  assert.deepEqual(info.runtimes, { editor: true, launch: true, node: true });
  assert.equal(existsSync(join(info.path, "node_modules")), false);
  const code = await readFile(join(info.path, "page/editor.js"), "utf8");
  assert.deepEqual(pages.get("tab:0"), [{ id: info.id, version: info.version, code }]);
  const launch = await readFile(join(info.path, "page/launch.js"), "utf8");
  assert.deepEqual(pages.get("tab:1"), [{ id: info.id, version: info.version, code: launch }]);
  assert.match(launch, /custom-tools-human-test/);
  assert.deepEqual(await host.callAction(info.id, "applyFace", { model: "test" }, targets[1]), { saved: true });
  await assert.rejects(host.callAction(info.id, "applyFace", {}, targets[0]), /Launch/);
  await assert.rejects(host.callAction(info.id, "applyFace", {}, { ...targets[1], branchId: "other" }), /TestScene/);
  assert.match(code, /custom-tools-host/);
  for (const script of ["ctMouthDriver", "ctExplainOnSpeech", "ctAnimVariants", "blinkEyes", "ctHumanTest"]) {
    assert.ok(code.includes(`pc.createScript('${script}')`), `missing embedded script ${script}`);
  }
  await host.setEnabled(info.id, false);
  assert.deepEqual(pages.get("tab:0"), []);
  assert.deepEqual(pages.get("tab:1"), []);
  await assert.rejects(host.callAction(info.id, "applyFace", {}, targets[1]), /disabled/);
});
