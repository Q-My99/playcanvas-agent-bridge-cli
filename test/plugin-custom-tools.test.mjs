import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import test from "node:test";
import { PluginHost } from "../dist/plugins/host.js";
import { PluginStore, parsePluginSource } from "../dist/plugins/store.js";

test("custom-tools installs from the bundled catalog without network access and runs only in Editor", async (t) => {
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
  }));
  const pages = new Map();
  const host = new PluginHost({
    store,
    workspace: { rootDir: root },
    listTargets: () => targets,
    log: () => {},
    requestTarget: async (id, method, { plugins }) => {
      assert.equal(method, "bridge:syncPlugins");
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
  assert.deepEqual(info.runtimes, { editor: true, launch: false, node: false });
  assert.equal(existsSync(join(info.path, "node_modules")), false);
  const code = await readFile(join(info.path, "page/editor.js"), "utf8");
  assert.deepEqual(pages.get("tab:0"), [{ id: info.id, version: info.version, code }]);
  assert.deepEqual(pages.get("tab:1"), []);
  assert.match(code, /custom-tools-host/);
  for (const script of ["ctMouthDriver", "ctExplainOnSpeech", "ctAnimVariants", "blinkEyes"]) {
    assert.ok(code.includes(`pc.createScript('${script}')`), `missing embedded script ${script}`);
  }
  await host.setEnabled(info.id, false);
  assert.deepEqual(pages.get("tab:0"), []);
});
