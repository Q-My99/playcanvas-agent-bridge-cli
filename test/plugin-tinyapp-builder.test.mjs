import assert from "node:assert/strict";
import http from "node:http";
import { access, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import test from "node:test";
import { BuilderManager, compileGameScript, normalizeS3Endpoint } from "../plugins/tinyapp-builder/node/builder.js";

const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;

async function runEditorPageCollect({ href, projectId }) {
  const code = await readFile(
    join(process.cwd(), "plugins/tinyapp-builder/page/editor.js"),
    "utf8",
  );
  const handlers = new Map();
  const disposers = [];
  const templateAsset = {
    get(path) {
      if (path === "id") return 10;
      if (path === "type") return "template";
      return undefined;
    },
    json() {
      return { id: 10, name: "Root", type: "template", data: { entities: {} } };
    },
  };
  const editor = {
    api: {
      globals: {
        assets: {
          get: (id) => (id === 10 ? templateAsset : null),
          list: () => [templateAsset],
        },
        selection: { items: [] },
      },
    },
  };
  const windowObj = projectId ? { config: { project: { id: projectId } } } : {};
  const fn = new AsyncFunction(
    "plugin",
    "editor",
    "pc",
    "pcui",
    "runtimeApp",
    "window",
    "location",
    code,
  );
  await fn(
    {
      id: "tinyapp-builder",
      version: "1.0.1",
      kind: "editor",
      handle: (name, handler) => handlers.set(name, handler),
      call: async () => ({}),
      onDispose: (dispose) => disposers.push(dispose),
    },
    editor,
    {},
    null,
    null,
    windowObj,
    { href },
  );
  try {
    return handlers.get("collectTemplateDependencies")({ assetId: 10 });
  } finally {
    for (const dispose of disposers) dispose();
  }
}

test("Editor page script records projectUrl using the active platform origin", async () => {
  const selfhost = await runEditorPageCollect({
    href: "https://pc-editor.sightp.com/editor/scene/12?branchId=master",
    projectId: 42,
  });
  assert.equal(selfhost.projectUrl, "https://pc-editor.sightp.com/project/42/overview");
  assert.equal(selfhost.sceneUrl, "https://pc-editor.sightp.com/editor/scene/12?branchId=master");

  const official = await runEditorPageCollect({
    href: "https://playcanvas.com/editor/scene/2558183",
    projectId: 1552681,
  });
  assert.equal(official.projectUrl, "https://playcanvas.com/project/1552681/overview");
  assert.equal(official.sceneUrl, "https://playcanvas.com/editor/scene/2558183");
});

test("S3 endpoint normalization removes a duplicated bucket hostname", () => {
  assert.equal(
    normalizeS3Endpoint(
      "https://tiny-app.oss-cn-shanghai.aliyuncs.com",
      "tiny-app",
    ),
    "https://oss-cn-shanghai.aliyuncs.com",
  );
  assert.equal(
    normalizeS3Endpoint("https://oss-cn-shanghai.aliyuncs.com", "tiny-app"),
    "https://oss-cn-shanghai.aliyuncs.com",
  );
});

async function listen(server) {
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  return server.address().port;
}

async function waitForJob(builder, id) {
  for (let index = 0; index < 200; index += 1) {
    const job = builder.get(id);
    if (job?.state === "completed" || job?.state === "error") return job;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error("Timed out waiting for build job.");
}

test("Template builder uses project env precedence and uploads files directly through S3", async (t) => {
  const tmpBase = join(process.cwd(), "tmp");
  await mkdir(tmpBase, { recursive: true });
  const root = await mkdtemp(join(tmpBase, "builder-test-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const projectDirectory = join(root, "1-Builder");
  const tmpDirectory = join(projectDirectory, "tmp");
  const assetDirectory = join(projectDirectory, "assets");
  await mkdir(assetDirectory, { recursive: true });
  const texturePath = join(assetDirectory, "texture.png");
  const textureVariantPath = join(assetDirectory, "texture-dxt.dds");
  const scriptPath = join(assetDirectory, "mover.js");
  await writeFile(texturePath, Buffer.from([1, 2, 3]));
  const modernScript = [
    'const Mover = pc.createScript("mover");',
    "Mover.prototype.initialize = function () {",
    "  const doubled = [1, 2, 3].map((value) => value * 2);",
    '  this.summary = `values:${doubled.join(",")}`;',
    "};",
    "",
  ].join("\n");
  await writeFile(scriptPath, modernScript);

  const requests = [];
  const handleRequest = (req, res) => {
    const chunks = [];
    req.on("data", (chunk) => chunks.push(chunk));
    req.on("end", () => {
      requests.push({ method: req.method, url: req.url, headers: req.headers, body: Buffer.concat(chunks) });
      res.writeHead(200, { ETag: '"test"' });
      res.end();
    });
  };
  const server = http.createServer(handleRequest);
  server.on("checkContinue", (req, res) => {
    res.writeContinue();
    handleRequest(req, res);
  });
  const port = await listen(server);
  t.after(() => new Promise((resolve) => server.close(resolve)));

  await writeFile(join(root, ".env"), [
    `PCBRIDGE_S3_ENDPOINT=http://127.0.0.1:${port}`,
    "PCBRIDGE_S3_BUCKET=root-bucket",
    "PCBRIDGE_S3_ACCESS_KEY_ID=root-key",
    "PCBRIDGE_S3_SECRET_ACCESS_KEY=root-secret",
    "PCBRIDGE_S3_PREFIX=root-prefix",
    "PCBRIDGE_S3_FORCE_PATH_STYLE=true",
  ].join("\n"));
  await mkdir(projectDirectory, { recursive: true });
  await writeFile(join(projectDirectory, ".env"), [
    "PCBRIDGE_S3_BUCKET=project-bucket",
    "PCBRIDGE_S3_ACCESS_KEY_ID=project-key",
    "PCBRIDGE_S3_SECRET_ACCESS_KEY=project-secret",
    "PCBRIDGE_S3_PREFIX=project-prefix",
    "PCBRIDGE_S3_PUBLIC_BASE_URL=https://cdn.example.com/tiny",
  ].join("\n"));

  const descriptor = {
    template: {
      id: 1,
      name: "Demo",
      type: "template",
      data: {
        entities: {
          root: {
            components: {
              render: { material: 2 },
              script: { scripts: { mover: { attributes: {} } } },
            },
          },
        },
      },
    },
    assets: [
      { id: 2, name: "Material", type: "material", data: { diffuseMap: 3 }, file: null },
      {
        id: 3,
        name: "Texture",
        type: "texture",
        data: {},
        file: {
          filename: "texture.png",
          hash: "5289df737df57326fcdd22597afb1fac",
          url: "/texture",
          variants: {
            dxt: { filename: "texture-dxt.dds", url: "/texture-dxt" },
          },
        },
      },
      {
        id: 4,
        name: "mover.js",
        type: "script",
        data: {},
        file: { filename: "mover.js", hash: "script-hash", url: "/script" },
      },
    ],
    scripts: [{ name: "mover", assetId: "4" }],
    childTemplateIds: [],
    projectUrl: "https://pc-editor.sightp.com/project/1/overview",
    sceneUrl: "https://pc-editor.sightp.com/editor/scene/1",
  };
  const workspace = {
    async prepareAssetFiles(_info, ids) {
      assert.deepEqual([...ids].sort(), ["2", "3", "4"]);
      return {
        projectDirectory,
        tmpDirectory,
        assets: [
          { id: "2", name: "Material", type: "material", filename: null, path: null, hash: null },
          { id: "3", name: "Texture", type: "texture", filename: "texture.png", path: texturePath, hash: "5289df737df57326fcdd22597afb1fac" },
          { id: "4", name: "mover.js", type: "script", filename: "mover.js", path: scriptPath, hash: "script-hash" },
        ],
      };
    },
    async prepareAssetResources(_info, resources) {
      assert.deepEqual(resources, [{
        assetId: "3",
        filename: "texture-dxt.dds",
        url: "/texture-dxt",
        hash: undefined,
      }]);
      await writeFile(textureVariantPath, Buffer.from([4, 5, 6]));
      return [{
        assetId: "3",
        filename: "texture-dxt.dds",
        url: "/texture-dxt",
        path: textureVariantPath,
        hash: "b4a3ba90641372b4e4eaa841a5a400ec",
      }];
    },
  };
  const builder = new BuilderManager({
    rootDir: root,
    workspace,
    collectDependencies: async (_target, assetId) => {
      assert.equal(assetId, "1");
      return descriptor;
    },
  });
  const started = builder.start({
    id: "tab:1",
    clientId: "client-1",
    kind: "editor",
    url: descriptor.sceneUrl,
    projectId: "1",
    projectName: "Builder",
    ready: true,
    connected: true,
    lastSeen: new Date().toISOString(),
  }, "1", { suffix: "-v1" });
  const job = await waitForJob(builder, started.id);
  assert.equal(job.state, "completed", job.error);
  assert.equal(job.configSource, "project");
  assert.equal(job.totalFiles, 4);
  assert.equal(job.completedFiles, 4);
  assert.equal(
    job.publicUrl,
    "https://cdn.example.com/tiny/project-prefix/Demo-v1/tinyapp.json",
  );
  assert.deepEqual(
    requests.map((request) => request.url).sort(),
    [
      "/project-bucket/project-prefix/Demo-v1/gamescript.js?x-id=PutObject",
      "/project-bucket/project-prefix/Demo-v1/tinyapp.json?x-id=PutObject",
      "/project-bucket/project-prefix/Demo-v1/3/texture-dxt.dds?x-id=PutObject",
      "/project-bucket/project-prefix/Demo-v1/3/texture.png?x-id=PutObject",
    ].sort(),
  );
  assert.ok(requests.every((request) => request.headers["content-md5"]));
  assert.ok(requests.every((request) => !request.headers["x-amz-trailer"]));
  const gameScriptRequest = requests.find((request) =>
    request.url.includes("/Demo-v1/gamescript.js?"),
  );
  assert.ok(gameScriptRequest);
  const gameScript = gameScriptRequest.body.toString("utf8");
  assert.doesNotMatch(gameScript, /\b(?:const|let)\b/);
  assert.doesNotMatch(gameScript, /=>/);
  assert.doesNotMatch(gameScript, /`/);
  assert.doesNotMatch(gameScript, /\/\/-----script:/);
  assert.ok(gameScript.length < modernScript.length);
  const tinyapp = JSON.parse(await readFile(job.outputPath, "utf8"));
  assert.equal(tinyapp.projectUrl, "https://pc-editor.sightp.com/project/1/overview");
  assert.equal(tinyapp.sceneUrl, "https://pc-editor.sightp.com/editor/scene/1");
  assert.equal(tinyapp.assets["2"].data.shader, "blinn");
  assert.equal(
    tinyapp.assets["3"].file.url,
    "Demo-v1/3/texture.png",
  );
  assert.equal(tinyapp.assets["3"].file.size, 3);
  assert.equal(
    tinyapp.assets["3"].file.variants.dxt.url,
    "Demo-v1/3/texture-dxt.dds",
  );
  assert.equal(
    tinyapp.assets["3"].file.variants.dxt.hash,
    "b4a3ba90641372b4e4eaa841a5a400ec",
  );
  assert.equal(
    tinyapp.scriptUrl,
    "Demo-v1/gamescript.js",
  );
  await access(textureVariantPath);
  await assert.rejects(access(join(projectDirectory, "tmp", "cache", "assets")));
});

test("Editor page collectSceneDependencies excludes EditorOnly assets and scripts while capturing R4 referenced templates", async () => {
  const code = await readFile(
    join(process.cwd(), "plugins/tinyapp-builder/page/editor.js"),
    "utf8",
  );
  const handlers = new Map();
  const disposers = [];

  const assetMap = new Map([
    [101, { id: 101, name: "Skybox", type: "cubemap", data: { textures: [102] }, file: { filename: "sky.png", url: "/sky.png" } }],
    [102, { id: 102, name: "SkyFace", type: "texture", data: {}, file: { filename: "face.png", url: "/face.png" } }],
    [103, { id: 103, name: "EditorGridTex", type: "texture", data: {}, file: { filename: "grid.png", url: "/grid.png" } }],
    [104, { id: 104, name: "sdsFlyCamera.js", type: "script", data: {}, file: { filename: "sdsFlyCamera.js", url: "/fly.js" } }],
    [105, { id: 105, name: "PrimMat", type: "material", data: { diffuseMap: 106 } }],
    [106, { id: 106, name: "PrimTex", type: "texture", data: {}, file: { filename: "prim.png", url: "/prim.png" } }],
    [107, { id: 107, name: "PhotoTex", type: "texture", data: {}, file: { filename: "photo.png", url: "/photo.png" } }],
    [108, { id: 108, name: "galleryCard.js", type: "script", data: { scripts: { galleryCard: { attributes: { photo: { type: "asset" }, count: { type: "number" } } } } }, file: { filename: "galleryCard.js", url: "/gallery.js" } }],
    [
      200,
      {
        id: 200,
        name: "BoothTemplate",
        type: "template",
        data: {
          entities: {
            "tpl-root": { resource_id: "tpl-root", name: "Booth", parent: null, children: [], tags: [], components: {} },
          },
        },
      },
    ],
  ]);

  const makeAssetObserver = (raw) => ({
    get(path) {
      return raw[path];
    },
    json: () => raw,
  });

  const sceneEntities = [
    { resource_id: "root", name: "Root", parent: null, children: ["cam", "ed-only", "handler", "prim-prop"], tags: [], components: {} },
    {
      resource_id: "prim-prop",
      name: "PrimProp",
      parent: "root",
      children: [],
      tags: [],
      components: {
        model: { type: "box", materialAsset: 105 },
        script: { scripts: { galleryCard: { attributes: { photo: 107, count: 103 } } } },
      },
    },
    {
      resource_id: "cam",
      name: "Camera",
      parent: "root",
      children: [],
      tags: ["MainCamera"],
      components: { camera: { clearColor: [0, 0, 0, 1] }, script: { scripts: { sdsFlyCamera: { attributes: {} } } } },
    },
    {
      resource_id: "ed-only",
      name: "EditorOnly",
      parent: "root",
      children: [],
      tags: ["EditorOnly"],
      components: { render: { materialAssets: [103] } },
    },
    {
      resource_id: "handler",
      name: "BoothSlot",
      parent: "root",
      children: ["inst-1"],
      tags: [],
      components: {
        script: {
          scripts: {
            sdsTinyRootHandler: { attributes: { type: "testTemplate", testTemplate: null } },
          },
        },
      },
    },
    {
      resource_id: "inst-1",
      name: "BoothInstance",
      parent: "handler",
      children: [],
      tags: [],
      template_id: 200,
      template_ent_ids: { "inst-1": "tpl-root" },
      components: {},
    },
  ];

  const editor = {
    call(name) {
      if (name === "settings:project") {
        return {
          json: () => ({
            layers: { "0": { name: "World" } },
            layerOrder: [{ layer: 0, transparent: false, enabled: true }],
            batchGroups: { "1": { id: 1, name: "Static" } },
            scripts: [104],
          }),
        };
      }
      return null;
    },
    api: {
      globals: {
        assets: {
          get: (id) => (assetMap.has(id) ? makeAssetObserver(assetMap.get(id)) : null),
          list: () => [...assetMap.values()].map(makeAssetObserver),
        },
        entities: {
          list: () => sceneEntities.map((e) => ({ json: () => e })),
        },
        settings: {
          scene: {
            json: () => ({
              render: { skybox: 101, skyboxIntensity: 1, lightmapMaxResolution: 103 },
              priority_scripts: [104],
            }),
          },
        },
        selection: { items: [] },
      },
    },
  };

  const fn = new AsyncFunction(
    "plugin",
    "editor",
    "pc",
    "pcui",
    "runtimeApp",
    "window",
    "location",
    code,
  );
  await fn(
    {
      id: "tinyapp-builder",
      version: "1.0.1",
      kind: "editor",
      handle: (name, handler) => handlers.set(name, handler),
      call: async () => ({}),
      onDispose: (dispose) => disposers.push(dispose),
    },
    editor,
    {},
    null,
    null,
    { config: { project: { id: 99 }, scene: { id: 149822, name: "主场景" } } },
    { href: "https://pc-editor.sightp.com/editor/scene/149822" },
  );

  try {
    const desc = handlers.get("collectSceneDependencies")({});
    assert.equal(desc.sceneId, 149822);
    assert.equal(desc.sceneName, "主场景");
    assert.deepEqual(desc.assets.map((a) => a.id).sort((a, b) => a - b), [101, 102, 105, 106, 107]);
    assert.deepEqual(desc.scriptSchemas.galleryCard, { photo: { type: "asset" }, count: { type: "number" } });
    assert.deepEqual(desc.childTemplateIds, ["200"]);
    assert.ok(desc.referencedTemplates["200"]);
    assert.equal(desc.projectSettings.layers["0"].name, "World");
  } finally {
    for (const dispose of disposers) dispose();
  }
});

test("TinyScene builder publishes ASCII paths, deduplicates shared blobs via HeadObject, updates latest.json, and enforces R1-R4/B1", async (t) => {
  const tmpBase = join(process.cwd(), "tmp");
  await mkdir(tmpBase, { recursive: true });
  const root = await mkdtemp(join(tmpBase, "scene-builder-test-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const projectDirectory = join(root, "1-SceneBuilder");
  const tmpDirectory = join(projectDirectory, "tmp");
  const assetDirectory = join(projectDirectory, "assets");
  await mkdir(assetDirectory, { recursive: true });

  const skyPath = join(assetDirectory, "sky.png");
  const childTexPath = join(assetDirectory, "booth.png");
  await writeFile(skyPath, Buffer.from([10, 20, 30, 40]));
  await writeFile(childTexPath, Buffer.from([50, 60, 70, 80]));

  // 内存态 S3 模拟服务器：支持 PUT（含 If-None-Match: * 条件创建）/ HEAD / GET / ListObjectsV2
  const store = new Map();
  const requests = [];
  let injectPointerGet500 = false;
  const server = http.createServer((req, res) => {
    const parsedUrl = new URL(req.url || "/", "http://127.0.0.1");
    const urlPath = parsedUrl.pathname;
    const chunks = [];
    req.on("data", (chunk) => chunks.push(chunk));
    req.on("end", () => {
      const body = Buffer.concat(chunks);
      requests.push({ method: req.method, path: urlPath, query: parsedUrl.search, headers: req.headers, body });
      if (req.method === "HEAD") {
        if (store.has(urlPath)) {
          res.writeHead(200, { ETag: '"exists"' });
        } else {
          res.writeHead(404);
        }
        res.end();
        return;
      }
      if (req.method === "GET" && parsedUrl.searchParams.get("list-type") === "2") {
        const listPrefix = parsedUrl.searchParams.get("prefix") || "";
        const bucketPrefix = `${urlPath.replace(/\/$/, "")}/`;
        const keys = [];
        for (const fullPath of store.keys()) {
          if (!fullPath.startsWith(bucketPrefix)) continue;
          const key = fullPath.slice(bucketPrefix.length);
          if (key.startsWith(listPrefix)) keys.push(key);
        }
        const xml = `<?xml version="1.0" encoding="UTF-8"?><ListBucketResult xmlns="http://s3.amazonaws.com/doc/2006-03-01/"><Name>tiny-bucket</Name><Prefix>${listPrefix}</Prefix><IsTruncated>false</IsTruncated>${keys.map((k) => `<Contents><Key>${k}</Key></Contents>`).join("")}</ListBucketResult>`;
        res.writeHead(200, { "Content-Type": "application/xml" });
        res.end(xml);
        return;
      }
      if (req.method === "GET") {
        if (injectPointerGet500 && urlPath.endsWith("/latest.json")) {
          res.writeHead(500);
          res.end("Internal Error");
          return;
        }
        const saved = store.get(urlPath);
        if (!saved) {
          res.writeHead(404);
          res.end();
          return;
        }
        res.writeHead(200, { "Content-Type": saved.contentType || "application/octet-stream" });
        res.end(saved.body);
        return;
      }
      if (req.method === "PUT") {
        if (req.headers["if-none-match"] === "*" && store.has(urlPath)) {
          res.writeHead(412, { "Content-Type": "application/xml" });
          res.end("<Error><Code>PreconditionFailed</Code></Error>");
          return;
        }
        store.set(urlPath, {
          body,
          contentType: req.headers["content-type"],
          cacheControl: req.headers["cache-control"],
        });
        res.writeHead(200, { ETag: '"put"' });
        res.end();
        return;
      }
      res.writeHead(405);
      res.end();
    });
  });
  const port = await listen(server);
  t.after(() => new Promise((resolve) => server.close(resolve)));

  await writeFile(join(projectDirectory, ".env"), [
    `PCBRIDGE_S3_ENDPOINT=http://127.0.0.1:${port}`,
    "PCBRIDGE_S3_BUCKET=tiny-bucket",
    "PCBRIDGE_S3_ACCESS_KEY_ID=k",
    "PCBRIDGE_S3_SECRET_ACCESS_KEY=s",
    "PCBRIDGE_S3_PREFIX=99",
    "PCBRIDGE_S3_PUBLIC_BASE_URL=https://cdn.example.com",
    "PCBRIDGE_S3_FORCE_PATH_STYLE=true",
  ].join("\n"));

  const childTemplate = {
    id: 200,
    name: "Booth",
    type: "template",
    data: {
      entities: {
        "tpl-root": {
          resource_id: "tpl-root",
          name: "Booth",
          parent: null,
          children: [],
          tags: [],
          position: [0, 0, 0],
          rotation: [0, 0, 0],
          scale: [1, 1, 1],
          components: { render: { materialAssets: [201] } },
        },
      },
    },
  };

  let injectUnappliedOverride = false;

  const makeSceneDescriptor = () => ({
    sceneId: 149822,
    sceneName: "中文主场景",
    settings: {
      render: { skybox: 101, skyboxIntensity: 1.2, gsplatEnabled: true },
      priority_scripts: [999],
    },
    projectSettings: {
      layers: { "0": { name: "World" }, "1000": { name: "arBg" } },
      layerOrder: [{ layer: 1000, transparent: false, enabled: true }],
      batchGroups: { "1": { id: 1, name: "Static" } },
    },
    entities: {
      root: { resource_id: "root", name: "Root", parent: null, children: ["cam", "tiny-root", "ed-only"], tags: [], components: {} },
      cam: {
        resource_id: "cam",
        name: "Camera",
        parent: "root",
        children: [],
        tags: ["MainCamera"],
        components: {
          camera: { clearColor: [0, 0, 0, 1] },
          script: { order: ["sdsFlyCamera"], scripts: { sdsFlyCamera: { attributes: {} } } },
        },
      },
      "tiny-root": {
        resource_id: "tiny-root",
        name: "TinyAppRoot",
        parent: "root",
        children: ["slot"],
        tags: [],
        components: {
          script: {
            order: ["initTinyAppRoot"],
            scripts: { initTinyAppRoot: { attributes: { loadDefaultSkybox: false } } },
          },
        },
      },
      "ed-only": {
        resource_id: "ed-only",
        name: "EditorOnly",
        parent: "root",
        children: [],
        tags: ["EditorOnly"],
        components: {},
      },
      slot: {
        resource_id: "slot",
        name: "BoothSlot",
        parent: "tiny-root",
        children: ["inst-1"],
        tags: [],
        components: {
          script: {
            order: ["sdsTinyRootHandler"],
            scripts: { sdsTinyRootHandler: { attributes: { type: "testTemplate", testTemplate: null } } },
          },
        },
      },
      "inst-1": {
        resource_id: "inst-1",
        name: "BoothInst",
        parent: "slot",
        children: [],
        tags: [],
        position: [1, 2, 3],
        rotation: [0, 90, 0],
        scale: injectUnappliedOverride ? [2, 2, 2] : [1, 1, 1],
        template_id: 200,
        template_ent_ids: { "inst-1": "tpl-root" },
        components: { render: { materialAssets: [201] } },
      },
    },
    assets: [
      {
        id: 101,
        name: "EnvSky",
        type: "cubemap",
        preload: true,
        data: { textures: [] },
        file: { filename: "sky.png", url: "/sky.png" },
      },
    ],
    referencedTemplates: { "200": childTemplate },
    childTemplateIds: ["200"],
    projectId: "99",
    projectUrl: "https://pc-editor.sightp.com/project/99/overview",
    sceneUrl: "https://pc-editor.sightp.com/editor/scene/149822",
  });

  const workspace = {
    async prepareAssetFiles(_info, ids) {
      const assets = [];
      for (const id of ids) {
        if (id === "101") {
          assets.push({ id: "101", name: "EnvSky", type: "cubemap", filename: "sky.png", path: skyPath, hash: null });
        } else if (id === "201") {
          assets.push({ id: "201", name: "BoothTex", type: "texture", filename: "booth.png", path: childTexPath, hash: null });
        }
      }
      return { projectDirectory, tmpDirectory, assets };
    },
    async prepareAssetResources() {
      return [];
    },
  };

  const builder = new BuilderManager({
    rootDir: root,
    workspace,
    collectDependencies: async (_target, assetId) => {
      assert.equal(assetId, "200");
      return {
        template: childTemplate,
        assets: [{ id: 201, name: "BoothTex", type: "texture", data: {}, file: { filename: "booth.png", url: "/booth.png" } }],
        scripts: [],
        childTemplateIds: [],
        referencedTemplates: {},
        projectUrl: "https://pc-editor.sightp.com/project/99/overview",
        sceneUrl: "https://pc-editor.sightp.com/editor/scene/149822",
      };
    },
    collectSceneDependencies: async () => makeSceneDescriptor(),
  });

  const targetInfo = {
    id: "tab:scene",
    clientId: "client-1",
    kind: "editor",
    url: "https://pc-editor.sightp.com/editor/scene/149822",
    projectId: "99",
    projectName: "Startkit",
    ready: true,
    connected: true,
    lastSeen: new Date().toISOString(),
  };

  // 1. 细节 B1：未 Apply 修改必须直接阻断且不触发 S3 上传
  injectUnappliedOverride = true;
  const blocked = await waitForJob(builder, builder.startScene(targetInfo, { suffix: "-child" }).id);
  assert.equal(blocked.state, "error");
  assert.match(blocked.error, /未 Apply/);
  assert.equal(requests.length, 0);

  // 2. 首次发布 v1
  injectUnappliedOverride = false;
  const v1 = await waitForJob(builder, builder.startScene(targetInfo, { suffix: "-v1" }).id);
  assert.equal(v1.state, "completed", v1.error);
  assert.equal(v1.version, 1);
  assert.equal(v1.reusedFiles, 0);
  assert.equal(v1.publicUrl, "https://cdn.example.com/99/scenes/149822-v1/tinyscene.json");
  assert.equal(v1.pointerUrl, "https://cdn.example.com/99/scenes/149822/latest.json");

  const manifestV1 = JSON.parse(await readFile(v1.outputPath, "utf8"));
  assert.equal(manifestV1.format, "tinyscene-v1");
  assert.equal(manifestV1.settings.priority_scripts, undefined);
  assert.equal(manifestV1.settings.render.gsplatEnabled, undefined);
  assert.ok(Array.isArray(manifestV1.projectSettings.batchGroups));
  assert.equal(manifestV1.entities["ed-only"], undefined);
  assert.equal(manifestV1.entities["inst-1"], undefined);
  assert.equal(manifestV1.entities.cam.components.script, undefined);
  assert.equal(manifestV1.entities["tiny-root"].components.script, undefined);
  assert.equal((v1.warnings || []).some((w) => w.includes("initTinyAppRoot")), false);
  assert.equal(manifestV1.entities.slot.components.script.scripts.sdsTinyRootHandler.attributes.type, "TinyAPP");
  assert.equal(
    manifestV1.entities.slot.components.script.scripts.sdsTinyRootHandler.attributes.tinyAppUrl,
    "https://cdn.example.com/99/200-Booth-v1/tinyapp.json",
  );
  // 规则 R4 隐式子模板摆放偏移保留到产物
  assert.deepEqual(
    manifestV1.entities.slot.components.script.scripts.sdsTinyRootHandler.attributes.childPosition,
    [1, 2, 3],
  );
  assert.deepEqual(
    manifestV1.entities.slot.components.script.scripts.sdsTinyRootHandler.attributes.childRotation,
    [0, 90, 0],
  );
  assert.equal(manifestV1.assets["101"].preload, false);
  assert.match(manifestV1.assets["101"].file.url, /^\.\.\/blobs\/[a-f0-9]{32}\.png$/);

  const storedManifest = store.get("/tiny-bucket/99/scenes/149822-v1/tinyscene.json");
  const storedPointer = store.get("/tiny-bucket/99/scenes/149822/latest.json");
  assert.equal(storedManifest.cacheControl, "public, max-age=31536000, immutable");
  assert.equal(storedPointer.cacheControl, "no-cache, no-store, must-revalidate");
  assert.equal(JSON.parse(storedPointer.body.toString("utf8")).manifestUrl, "../149822-v1/tinyscene.json");

  // 3. 再次发布：自动递增为 v2，共享天空盒 blob 去重复用，且未修改的子 TinyApp 通过 R5 跨发布复用（不重复上传）
  const putCountBeforeV2 = requests.filter((r) => r.method === "PUT").length;
  const v2 = await waitForJob(builder, builder.startScene(targetInfo, { suffix: "-v2" }).id);
  assert.equal(v2.state, "completed", v2.error);
  assert.equal(v2.version, 2);
  assert.equal(v2.reusedFiles, 1);
  assert.equal(v2.children[0].reused, true);
  assert.equal(v2.children[0].publicUrl, "https://cdn.example.com/99/200-Booth-v1/tinyapp.json");
  const v2Puts = requests.slice().filter((r) => r.method === "PUT").slice(putCountBeforeV2).map((r) => r.path);
  assert.deepEqual(
    v2Puts.sort(),
    ["/tiny-bucket/99/scenes/149822-v2/tinyscene.json", "/tiny-bucket/99/scenes/149822/latest.json"],
  );
  assert.equal(v2.publicUrl, "https://cdn.example.com/99/scenes/149822-v2/tinyscene.json");
  const updatedPointer = JSON.parse(store.get("/tiny-bucket/99/scenes/149822/latest.json").body.toString("utf8"));
  assert.equal(updatedPointer.version, 2);
  assert.equal(updatedPointer.manifestUrl, "../149822-v2/tinyscene.json");

  // 4. 不可变版本保护：连续两次关闭 updatePointer 发布，应分别递增为 v3 与 v4，绝不覆盖 v3
  const v3 = await waitForJob(builder, builder.startScene(targetInfo, { updatePointer: false }).id);
  assert.equal(v3.state, "completed", v3.error);
  assert.equal(v3.version, 3);
  assert.equal(v3.pointerUrl, null);
  const v4 = await waitForJob(builder, builder.startScene(targetInfo, { updatePointer: false }).id);
  assert.equal(v4.state, "completed", v4.error);
  assert.equal(v4.version, 4);
  assert.equal(v4.pointerUrl, null);
  assert.ok(store.has("/tiny-bucket/99/scenes/149822-v3/tinyscene.json"));
  assert.ok(store.has("/tiny-bucket/99/scenes/149822-v4/tinyscene.json"));
  assert.equal(JSON.parse(store.get("/tiny-bucket/99/scenes/149822/latest.json").body.toString("utf8")).version, 2);

  // 5. 显式指定已存在的版本号必须被拒绝，不能覆盖不可变版本
  const overwriteAttempt = await waitForJob(builder, builder.startScene(targetInfo, { version: 2 }).id);
  assert.equal(overwriteAttempt.state, "error");
  assert.match(overwriteAttempt.error, /already exists|immutable/i);

  // 6. 模拟指针回滚到 v1 后再次发布，且使用 force-rebuild 强制重建子包 -> 应分配 v5 与子包 v2
  store.set("/tiny-bucket/99/scenes/149822/latest.json", {
    body: Buffer.from(JSON.stringify({ format: "tinyscene-pointer-v1", sceneId: 149822, version: 1, manifestUrl: "../149822-v1/tinyscene.json" })),
    contentType: "application/json",
    cacheControl: "no-cache, no-store, must-revalidate",
  });
  const v5 = await waitForJob(
    builder,
    builder.startScene(targetInfo, { childStrategy: "force-rebuild" }).id,
  );
  assert.equal(v5.state, "completed", v5.error);
  assert.equal(v5.version, 5);
  assert.equal(v5.children[0].reused, false);
  assert.equal(v5.children[0].publicUrl, "https://cdn.example.com/99/200-Booth-v2/tinyapp.json");

  // 7. 读取 latest.json 遇非 404 错误（500）时应报错，不得误判为首次发布 v1
  injectPointerGet500 = true;
  const ptrErr = await waitForJob(builder, builder.startScene(targetInfo).id);
  injectPointerGet500 = false;
  assert.equal(ptrErr.state, "error");
});

test("tinyapp-builder claims exclusive child directories under concurrent force-rebuild (If-None-Match and 501 gateway)", async (t) => {
  const { createHash } = await import("node:crypto");
  const md5Hex = (buf) => createHash("md5").update(buf).digest("hex");

  for (const rejectIfNoneMatchWith501 of [false, true]) {
    const tmpBase = join(process.cwd(), "tmp");
    await mkdir(tmpBase, { recursive: true });
    const root = await mkdtemp(join(tmpBase, `pcbridge-concurrent-${rejectIfNoneMatchWith501 ? "501" : "412"}-`));
    t.after(() => rm(root, { recursive: true, force: true }));
    const projectDirectory = join(root, "project");
    const tmpDirectory = join(root, "tmp");
    await mkdir(projectDirectory, { recursive: true });
    await mkdir(tmpDirectory, { recursive: true });

    const skyPath = join(root, "sky.png");
    const bytesAPath = join(root, "booth-a.png");
    const bytesBPath = join(root, "booth-b.png");
    await writeFile(skyPath, Buffer.from("SKY_BYTES"));
    await writeFile(bytesAPath, Buffer.from("CHILD_PAYLOAD_FROM_JOB_A"));
    await writeFile(bytesBPath, Buffer.from("CHILD_PAYLOAD_FROM_JOB_B_LONGER"));

    const store = new Map();
    const server = http.createServer((req, res) => {
      const parsedUrl = new URL(req.url || "/", "http://127.0.0.1");
      const urlPath = parsedUrl.pathname;
      const chunks = [];
      req.on("data", (c) => chunks.push(c));
      req.on("end", () => {
        const body = Buffer.concat(chunks);
        if (req.method === "HEAD") {
          res.writeHead(store.has(urlPath) ? 200 : 404);
          res.end();
          return;
        }
        if (req.method === "GET" && parsedUrl.searchParams.get("list-type") === "2") {
          const listPrefix = parsedUrl.searchParams.get("prefix") || "";
          const bucketPrefix = `${urlPath.replace(/\/$/, "")}/`;
          const keys = [];
          for (const fullPath of store.keys()) {
            if (!fullPath.startsWith(bucketPrefix)) continue;
            const key = fullPath.slice(bucketPrefix.length);
            if (key.startsWith(listPrefix)) keys.push(key);
          }
          const xml = `<?xml version="1.0" encoding="UTF-8"?><ListBucketResult xmlns="http://s3.amazonaws.com/doc/2006-03-01/"><Name>tiny-bucket</Name><Prefix>${listPrefix}</Prefix><IsTruncated>false</IsTruncated>${keys.map((k) => `<Contents><Key>${k}</Key></Contents>`).join("")}</ListBucketResult>`;
          res.writeHead(200, { "Content-Type": "application/xml" });
          res.end(xml);
          return;
        }
        if (req.method === "GET") {
          const saved = store.get(urlPath);
          if (!saved) {
            res.writeHead(404);
            res.end();
            return;
          }
          res.writeHead(200, { "Content-Type": saved.contentType || "application/octet-stream" });
          res.end(saved.body);
          return;
        }
        if (req.method === "PUT") {
          if (req.headers["if-none-match"] === "*") {
            if (rejectIfNoneMatchWith501) {
              res.writeHead(501, { "Content-Type": "application/xml" });
              res.end("<Error><Code>NotImplemented</Code></Error>");
              return;
            }
            if (store.has(urlPath)) {
              res.writeHead(412, { "Content-Type": "application/xml" });
              res.end("<Error><Code>PreconditionFailed</Code></Error>");
              return;
            }
          }
          store.set(urlPath, { body, contentType: req.headers["content-type"] });
          res.writeHead(200, { ETag: '"put"' });
          res.end();
          return;
        }
        res.writeHead(405);
        res.end();
      });
    });
    const port = await listen(server);
    t.after(() => new Promise((resolve) => server.close(resolve)));

    await writeFile(join(projectDirectory, ".env"), [
      `PCBRIDGE_S3_ENDPOINT=http://127.0.0.1:${port}`,
      "PCBRIDGE_S3_BUCKET=tiny-bucket",
      "PCBRIDGE_S3_ACCESS_KEY_ID=k",
      "PCBRIDGE_S3_SECRET_ACCESS_KEY=s",
      "PCBRIDGE_S3_PREFIX=99",
      "PCBRIDGE_S3_PUBLIC_BASE_URL=https://cdn.example.com",
      "PCBRIDGE_S3_FORCE_PATH_STYLE=true",
    ].join("\n"));

    const childTemplate = {
      id: 200,
      name: "Booth",
      type: "template",
      data: {
        entities: {
          "t-root": {
            resource_id: "t-root",
            name: "Booth",
            parent: null,
            children: [],
            position: [0, 0, 0],
            rotation: [0, 0, 0],
            scale: [1, 1, 1],
            enabled: true,
            tags: [],
            components: { render: { type: "box", materialAssets: [201] } },
          },
        },
      },
    };

    let prepareCalls = 0;
    const workspace = {
      async prepareAssetFiles(_info, ids) {
        prepareCalls += 1;
        const callIndex = prepareCalls;
        const assets = [];
        for (const id of ids) {
          if (id === "101") assets.push({ id: "101", name: "EnvSky", type: "cubemap", filename: "sky.png", path: skyPath, hash: null });
          if (id === "201") {
            assets.push({
              id: "201",
              name: "BoothTex",
              type: "texture",
              filename: "booth.png",
              path: callIndex % 2 === 1 ? bytesAPath : bytesBPath,
              hash: null,
            });
          }
        }
        return { projectDirectory, tmpDirectory, assets };
      },
      async prepareAssetResources() {
        return [];
      },
    };

    const makeBuilder = () =>
      new BuilderManager({
        rootDir: root,
        workspace,
        collectDependencies: async () => ({
          template: childTemplate,
          assets: [{ id: 201, name: "BoothTex", type: "texture", data: {}, file: { filename: "booth.png", url: "/booth.png" } }],
          scripts: [],
          childTemplateIds: [],
          referencedTemplates: {},
          projectUrl: "https://pc-editor.sightp.com/project/99/overview",
          sceneUrl: "https://pc-editor.sightp.com/editor/scene/149822",
        }),
        collectSceneDependencies: async () => ({
          sceneId: 149822,
          sceneName: "ConcurrentScene",
          settings: { render: { skybox: 101 } },
          projectSettings: { layers: {}, layerOrder: [], batchGroups: [] },
          entities: {
            root: { resource_id: "root", name: "Root", parent: null, children: ["slot"], position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1], enabled: true, tags: [], components: {} },
            slot: {
              resource_id: "slot",
              name: "Slot",
              parent: "root",
              children: [],
              position: [0, 0, 0],
              rotation: [0, 0, 0],
              scale: [1, 1, 1],
              enabled: true,
              tags: [],
              components: { script: { order: ["sdsTinyRootHandler"], scripts: { sdsTinyRootHandler: { attributes: { type: "testTemplate", testTemplate: 200 } } } } },
            },
          },
          assets: [{ id: 101, name: "EnvSky", type: "cubemap", data: {}, file: { filename: "sky.png", url: "/sky.png" } }],
          scriptSchemas: {},
          childTemplateIds: ["200"],
          referencedTemplates: {},
        }),
      });

    const targetInfo = {
      id: "tab:scene",
      clientId: "client-1",
      kind: "editor",
      url: "https://pc-editor.sightp.com/editor/scene/149822",
      projectId: "99",
      ready: true,
      connected: true,
      lastSeen: new Date().toISOString(),
    };

    // 同时运行两个独立的 Builder 实例对同一子模板执行 force-rebuild
    const builderA = makeBuilder();
    const builderB = makeBuilder();
    const jobA = builderA.startScene(targetInfo, { childStrategy: "force-rebuild", updatePointer: false });
    const jobB = builderB.startScene(targetInfo, { childStrategy: "force-rebuild", updatePointer: false });
    const [resA, resB] = await Promise.all([
      waitForJob(builderA, jobA.id),
      waitForJob(builderB, jobB.id),
    ]);

    assert.equal(resA.state, "completed", resA.error);
    assert.equal(resB.state, "completed", resB.error);
    const childUrlA = resA.children[0].publicUrl;
    const childUrlB = resB.children[0].publicUrl;
    assert.notEqual(childUrlA, childUrlB, "并发 force-rebuild 必须分配互不重叠的子包目录");

    // 校验两个成功子包在 S3 中的文件 MD5 与各自 manifest 记录严格一致（绝无互相覆盖）
    for (const childUrl of [childUrlA, childUrlB]) {
      const relKey = childUrl.replace("https://cdn.example.com/", "");
      const manifestEntry = store.get(`/tiny-bucket/${relKey}`);
      assert.ok(manifestEntry, `缺少子包清单 ${relKey}`);
      const childManifest = JSON.parse(manifestEntry.body.toString("utf8"));
      const assetRel = childManifest.assets["201"].file.url;
      assert.equal(assetRel.split("/").length, 3, "子包 buildSlug 必须保持单段路径满足 TinyLoader 约定");
      const storedAsset = store.get(`/tiny-bucket/99/${assetRel}`);
      assert.ok(storedAsset, `缺少子包资源 99/${assetRel}`);
      assert.equal(md5Hex(storedAsset.body), childManifest.assets["201"].file.hash);
    }
  }
});

test("tinyapp-builder scene asset filtering preserves script asset attributes and model.materialAsset while blocking numeric collisions", async (t) => {
  const tmpBase = join(process.cwd(), "tmp");
  await mkdir(tmpBase, { recursive: true });
  const root = await mkdtemp(join(tmpBase, "pcbridge-scene-deps-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const projectDirectory = join(root, "project");
  const tmpDirectory = join(root, "tmp");
  await mkdir(projectDirectory, { recursive: true });
  await mkdir(tmpDirectory, { recursive: true });

  const fileMap = {
    "101": join(root, "sky.png"),
    "103": join(root, "pruned.glb"),
    "201": join(root, "photo.png"),
    "302": join(root, "mat-diff.png"),
    "303": join(root, "particle.glb"),
    "304": join(root, "hover.png"),
    "305": join(root, "bgm.mp3"),
  };
  for (const [id, p] of Object.entries(fileMap)) {
    await writeFile(p, Buffer.from(`ASSET_${id}`));
  }

  const store = new Map();
  const server = http.createServer((req, res) => {
    const parsedUrl = new URL(req.url || "/", "http://127.0.0.1");
    const urlPath = parsedUrl.pathname;
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      const body = Buffer.concat(chunks);
      if (req.method === "HEAD") {
        res.writeHead(store.has(urlPath) ? 200 : 404);
        res.end();
        return;
      }
      if (req.method === "GET" && parsedUrl.searchParams.get("list-type") === "2") {
        res.writeHead(200, { "Content-Type": "application/xml" });
        res.end(`<?xml version="1.0" encoding="UTF-8"?><ListBucketResult xmlns="http://s3.amazonaws.com/doc/2006-03-01/"><Name>tiny-bucket</Name><IsTruncated>false</IsTruncated></ListBucketResult>`);
        return;
      }
      if (req.method === "GET") {
        res.writeHead(404);
        res.end();
        return;
      }
      if (req.method === "PUT") {
        store.set(urlPath, { body, contentType: req.headers["content-type"] });
        res.writeHead(200, { ETag: '"put"' });
        res.end();
        return;
      }
      res.writeHead(405);
      res.end();
    });
  });
  const port = await listen(server);
  t.after(() => new Promise((resolve) => server.close(resolve)));

  await writeFile(join(projectDirectory, ".env"), [
    `PCBRIDGE_S3_ENDPOINT=http://127.0.0.1:${port}`,
    "PCBRIDGE_S3_BUCKET=tiny-bucket",
    "PCBRIDGE_S3_ACCESS_KEY_ID=k",
    "PCBRIDGE_S3_SECRET_ACCESS_KEY=s",
    "PCBRIDGE_S3_PREFIX=99",
    "PCBRIDGE_S3_PUBLIC_BASE_URL=https://cdn.example.com",
    "PCBRIDGE_S3_FORCE_PATH_STYLE=true",
  ].join("\n"));

  const workspace = {
    async prepareAssetFiles(_info, ids) {
      return {
        projectDirectory,
        tmpDirectory,
        assets: ids
          .filter((id) => fileMap[id])
          .map((id) => ({ id, name: `asset-${id}`, type: "texture", filename: fileMap[id].split("/").pop(), path: fileMap[id], hash: null })),
      };
    },
    async prepareAssetResources() {
      return [];
    },
  };

  const builder = new BuilderManager({
    rootDir: root,
    workspace,
    collectDependencies: async () => {
      throw new Error("unexpected child build");
    },
    collectSceneDependencies: async () => ({
      sceneId: 500,
      sceneName: "AssetParityScene",
      settings: { render: { skybox: 101, lightmapMaxResolution: 103 } },
      projectSettings: { layers: {}, layerOrder: [], batchGroups: [] },
      entities: {
        root: {
          resource_id: "root",
          name: "Root",
          parent: null,
          children: ["prop", "ed-only"],
          position: [0, 0, 0],
          rotation: [0, 0, 0],
          scale: [1, 1, 1],
          enabled: true,
          tags: [],
          components: {},
        },
        prop: {
          resource_id: "prop",
          name: "Prop",
          parent: "root",
          children: [],
          position: [0, 0, 0],
          rotation: [0, 0, 0],
          scale: [1, 1, 1],
          enabled: true,
          tags: [],
          components: {
            model: { type: "box", materialAsset: 301 },
            particlesystem: { mesh: 303 },
            button: { hoverTextureAsset: 304 },
            audiosource: { assets: [305] },
            script: {
              order: ["galleryCard"],
              scripts: {
                galleryCard: { enabled: true, attributes: { photo: 201, count: 103 } },
              },
            },
          },
        },
        "ed-only": {
          resource_id: "ed-only",
          name: "EditorOnly",
          parent: "root",
          children: [],
          position: [0, 0, 0],
          rotation: [0, 0, 0],
          scale: [1, 1, 1],
          enabled: true,
          tags: ["EditorOnly"],
          components: { render: { asset: 103 } },
        },
      },
      assets: [
        { id: 101, name: "Sky", type: "cubemap", data: {}, file: { filename: "sky.png", url: "/sky.png" } },
        { id: 103, name: "Pruned", type: "container", data: {}, file: { filename: "pruned.glb", url: "/pruned.glb" } },
        { id: 201, name: "Photo", type: "texture", data: {}, file: { filename: "photo.png", url: "/photo.png" } },
        { id: 301, name: "PrimMat", type: "material", data: { diffuseMap: 302 } },
        { id: 302, name: "MatDiff", type: "texture", data: {}, file: { filename: "mat-diff.png", url: "/mat-diff.png" } },
        { id: 303, name: "ParticleMesh", type: "model", data: {}, file: { filename: "particle.glb", url: "/particle.glb" } },
        { id: 304, name: "HoverTex", type: "texture", data: {}, file: { filename: "hover.png", url: "/hover.png" } },
        { id: 305, name: "Bgm", type: "audio", data: {}, file: { filename: "bgm.mp3", url: "/bgm.mp3" } },
      ],
      scriptSchemas: {
        galleryCard: {
          photo: { type: "asset", assetType: "texture" },
          count: { type: "number" },
        },
      },
      childTemplateIds: [],
      referencedTemplates: {},
    }),
  });

  const targetInfo = {
    id: "tab:scene",
    clientId: "client-1",
    kind: "editor",
    url: "https://pc-editor.sightp.com/editor/scene/500",
    projectId: "99",
    ready: true,
    connected: true,
    lastSeen: new Date().toISOString(),
  };

  const res = await waitForJob(builder, builder.startScene(targetInfo, { updatePointer: false }).id);
  assert.equal(res.state, "completed", res.error);
  const manifest = JSON.parse(await readFile(res.outputPath, "utf8"));
  assert.deepEqual(
    Object.keys(manifest.assets).sort(),
    ["101", "201", "301", "302", "303", "304", "305"],
    "必须保留脚本 asset 属性(201)与 model.materialAsset(301->302)等组件资产，同时排除数字撞车的 EditorOnly 资产(103)",
  );
});

test("pcbridge TinyScene collects and compiles camera/scene/shared/disabled scripts in scriptOrder while excluding R4 child-only, EditorOnly, and sds* scripts", async (t) => {
  // 1. 验证页面侧 collectSceneDependencies 准确收集场景脚本与排序，并排除 R4 单子节点/EditorOnly/sds*
  const editorCode = await readFile(
    join(process.cwd(), "plugins/tinyapp-builder/page/editor.js"),
    "utf8",
  );
  const handlers = new Map();
  const disposers = [];

  const assetMap = new Map([
    [501, { id: 501, name: "posteffect-bloom.js", type: "script", data: { scripts: { bloom: { attributes: {} } } }, file: { filename: "posteffect-bloom.js", url: "/bloom.js" } }],
    [502, { id: 502, name: "shared-fx.js", type: "script", data: { scripts: { sharedFx: { attributes: {} } } }, file: { filename: "shared-fx.js", url: "/shared-fx.js" } }],
    [503, { id: 503, name: "r4-only.js", type: "script", data: { scripts: { r4Only: { attributes: {} } } }, file: { filename: "r4-only.js", url: "/r4-only.js" } }],
    [504, { id: 504, name: "sdsEditorHelper.js", type: "script", data: { scripts: { gizmo: { attributes: {} } } }, file: { filename: "sdsEditorHelper.js", url: "/sdsEditorHelper.js" } }],
    [505, { id: 505, name: "ed-only.js", type: "script", data: { scripts: { edOnly: { attributes: {} } } }, file: { filename: "ed-only.js", url: "/ed-only.js" } }],
    [
      200,
      {
        id: 200,
        name: "BoothTemplate",
        type: "template",
        data: {
          entities: {
            "tpl-root": {
              resource_id: "tpl-root",
              name: "Booth",
              parent: null,
              children: [],
              tags: [],
              components: {
                script: {
                  order: ["sharedFx", "r4Only"],
                  scripts: {
                    sharedFx: { enabled: true, attributes: {} },
                    r4Only: { enabled: true, attributes: {} },
                  },
                },
              },
            },
          },
        },
      },
    ],
  ]);

  const makeObs = (raw) => ({ get: (k) => raw[k], json: () => raw });
  const sceneEntities = [
    { resource_id: "root", name: "Root", parent: null, children: ["cam", "handler", "ed-only"], tags: [], components: {} },
    {
      resource_id: "cam",
      name: "MainCamera",
      parent: "root",
      children: [],
      tags: ["MainCamera"],
      components: {
        camera: { fov: 45 },
        script: {
          order: ["sdsFlyCamera", "bloom", "sharedFx", "gizmo"],
          scripts: {
            sdsFlyCamera: { enabled: true, attributes: {} },
            bloom: { enabled: false, attributes: {} },
            sharedFx: { enabled: true, attributes: {} },
            gizmo: { enabled: true, attributes: {} },
          },
        },
      },
    },
    {
      resource_id: "handler",
      name: "BoothSlot",
      parent: "root",
      children: ["inst-1"],
      tags: [],
      components: {
        script: {
          scripts: {
            sdsTinyRootHandler: { enabled: true, attributes: { type: "testTemplate", testTemplate: null } },
          },
        },
      },
    },
    {
      resource_id: "inst-1",
      name: "BoothInstance",
      parent: "handler",
      children: [],
      tags: [],
      template_id: 200,
      template_ent_ids: { "inst-1": "tpl-root" },
      components: {
        script: {
          order: ["sharedFx", "r4Only"],
          scripts: {
            sharedFx: { enabled: true, attributes: {} },
            r4Only: { enabled: true, attributes: {} },
          },
        },
      },
    },
    {
      resource_id: "ed-only",
      name: "EditorOnly",
      parent: "root",
      children: [],
      tags: ["EditorOnly"],
      components: {
        script: { order: ["edOnly"], scripts: { edOnly: { enabled: true, attributes: {} } } },
      },
    },
  ];

  const editorMock = {
    call(name) {
      if (name === "settings:project") {
        return { json: () => ({ layers: { "0": { name: "World" } }, layerOrder: [], batchGroups: {}, scripts: [502, 501, 503] }) };
      }
      return null;
    },
    api: {
      globals: {
        assets: { get: (id) => (assetMap.has(id) ? makeObs(assetMap.get(id)) : null), list: () => [...assetMap.values()].map(makeObs) },
        entities: { list: () => sceneEntities.map((e) => ({ json: () => e })) },
        settings: { scene: { json: () => ({ render: {} }) } },
        selection: { items: [] },
      },
    },
  };
  await new AsyncFunction("plugin", "editor", "pc", "pcui", "runtimeApp", "window", "location", editorCode)(
    { id: "tinyapp-builder", version: "1.0.1", kind: "editor", handle: (n, h) => handlers.set(n, h), call: async () => ({}), onDispose: (d) => disposers.push(d) },
    editorMock,
    {},
    null,
    null,
    { config: { project: { id: 99 }, scene: { id: 600, name: "ScriptScene" } } },
    { href: "https://pc-editor.sightp.com/editor/scene/600" },
  );
  let pageSceneDesc;
  try {
    pageSceneDesc = handlers.get("collectSceneDependencies")({});
  } finally {
    for (const d of disposers) d();
  }
  assert.deepEqual(
    pageSceneDesc.scripts.map((s) => `${s.assetId}:${s.name}`),
    ["502:sharedFx", "501:bloom"],
    "页面侧必须按 settings.scripts 排序收集保留实体脚本（含 enabled=false 与共享脚本），并排除 r4Only / edOnly / sds*",
  );
  assert.ok(pageSceneDesc.skippedBuiltinScripts.includes("gizmo"));

  // 2. 验证 Node 端 #runScene 编译场景脚本、上传 ../blobs/{hash}.js 并跨版本 HeadObject 复用
  const tmpBase = join(process.cwd(), "tmp");
  await mkdir(tmpBase, { recursive: true });
  const root = await mkdtemp(join(tmpBase, "scene-script-builder-test-"));
  t.after(() => rm(root, { recursive: true, force: true }));

  const objects = new Map();
  let scriptPutCount = 0;
  const server = http.createServer(async (req, res) => {
    const parsed = new URL(req.url || "/", "http://127.0.0.1");
    const rawPath = decodeURIComponent(parsed.pathname).replace(/^\/+/, "");
    const key = rawPath.replace(/^bucket\//, "");
    if (req.method === "HEAD") {
      if (objects.has(key)) {
        res.statusCode = 200;
        res.setHeader("Content-Length", String(objects.get(key).length));
        res.end();
      } else {
        res.statusCode = 404;
        res.end();
      }
      return;
    }
    if (req.method === "GET") {
      if (parsed.searchParams.get("list-type") === "2") {
        const prefix = parsed.searchParams.get("prefix") || "";
        const keys = [...objects.keys()].filter((k) => k.startsWith(prefix));
        const xml = `<?xml version="1.0" encoding="UTF-8"?><ListBucketResult><IsTruncated>false</IsTruncated>${keys.map((k) => `<Contents><Key>${k}</Key></Contents>`).join("")}</ListBucketResult>`;
        res.statusCode = 200;
        res.setHeader("Content-Type", "application/xml");
        res.end(xml);
        return;
      }
      if (!objects.has(key)) {
        res.statusCode = 404;
        res.end();
        return;
      }
      res.statusCode = 200;
      res.end(objects.get(key));
      return;
    }
    if (req.method === "PUT") {
      const chunks = [];
      for await (const c of req) chunks.push(c);
      const buf = Buffer.concat(chunks);
      if (key.includes("/scenes/blobs/") && key.endsWith(".js")) scriptPutCount += 1;
      objects.set(key, buf);
      res.statusCode = 200;
      res.setHeader("ETag", `"${key.length}"`);
      res.end();
      return;
    }
    res.statusCode = 405;
    res.end();
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const port = server.address().port;

  const projectDirectory = join(root, "project");
  const tmpDirectory = join(projectDirectory, "tmp");
  const scriptsDir = join(projectDirectory, "scripts");
  await mkdir(scriptsDir, { recursive: true });
  await mkdir(tmpDirectory, { recursive: true });
  await writeFile(
    join(projectDirectory, ".env"),
    `PCBRIDGE_S3_ENDPOINT=http://127.0.0.1:${port}\nPCBRIDGE_S3_BUCKET=bucket\nPCBRIDGE_S3_ACCESS_KEY_ID=a\nPCBRIDGE_S3_SECRET_ACCESS_KEY=b\nPCBRIDGE_S3_PUBLIC_BASE_URL=https://cdn.example.com/bucket\nPCBRIDGE_S3_PREFIX=99\nPCBRIDGE_S3_FORCE_PATH_STYLE=true\n`,
  );

  const bloomPath = join(scriptsDir, "bloom.js");
  const sharedPath = join(scriptsDir, "shared-fx.js");
  const r4OnlyPath = join(scriptsDir, "r4-only.js");
  await writeFile(bloomPath, "const Bloom = pc.createScript('bloom'); Bloom.prototype.initialize = () => {};");
  await writeFile(sharedPath, "const Shared = pc.createScript('sharedFx'); Shared.prototype.initialize = () => {};");
  await writeFile(r4OnlyPath, "const R4 = pc.createScript('r4Only'); R4.prototype.initialize = () => {};");

  const fileMap = new Map([
    ["501", { id: "501", path: bloomPath, filename: "bloom.js" }],
    ["502", { id: "502", path: sharedPath, filename: "shared-fx.js" }],
    ["503", { id: "503", path: r4OnlyPath, filename: "r4-only.js" }],
  ]);

  const builder = new BuilderManager({
    rootDir: root,
    workspace: {
      prepareAssetFiles: async (_info, ids) => ({
        projectDirectory,
        tmpDirectory,
        assets: ids.map((id) => fileMap.get(String(id))).filter(Boolean),
      }),
      prepareAssetResources: async () => [],
    },
    collectDependencies: async (_info, assetId) => {
      assert.equal(assetId, "200");
      return {
        template: assetMap.get(200),
        assets: [assetMap.get(502), assetMap.get(503)],
        scripts: [
          { name: "sharedFx", assetId: "502" },
          { name: "r4Only", assetId: "503" },
        ],
        childTemplateIds: [],
        referencedTemplates: {},
        projectUrl: "https://pc-editor.sightp.com/project/99/overview",
        sceneUrl: "https://pc-editor.sightp.com/editor/scene/600",
      };
    },
    collectSceneDependencies: async () => pageSceneDesc,
  });

  const targetInfo = {
    id: "tab:scene",
    clientId: "client-1",
    kind: "editor",
    url: "https://pc-editor.sightp.com/editor/scene/600",
    projectId: "99",
    ready: true,
    connected: true,
    lastSeen: new Date().toISOString(),
  };

  const v1 = await waitForJob(builder, builder.startScene(targetInfo, { updatePointer: true }).id);
  assert.equal(v1.state, "completed", v1.error);
  const manifestV1 = JSON.parse(await readFile(v1.outputPath, "utf8"));
  assert.match(manifestV1.scriptUrl, /^\.\.\/blobs\/[a-f0-9]{32}\.js$/);
  const scriptKey = `99/scenes/${manifestV1.scriptUrl.replace(/^\.\.\//, "")}`;
  const compiledJs = objects.get(scriptKey).toString("utf8");
  assert.doesNotMatch(compiledJs, /\b(?:const|let)\b|=>/);
  assert.ok(compiledJs.includes("sharedFx") && compiledJs.includes("bloom"));
  assert.ok(compiledJs.indexOf("sharedFx") < compiledJs.indexOf("bloom"));
  assert.equal(compiledJs.includes("r4Only"), false, "pcbridge 场景脚本不得包含 R4 子节点独占脚本");
  assert.equal(scriptPutCount, 1);

  // 再次发布 v2：场景脚本未变，应通过 HeadObject 复用，不再重复上传
  const v2 = await waitForJob(builder, builder.startScene(targetInfo, { updatePointer: true }).id);
  assert.equal(v2.state, "completed", v2.error);
  assert.equal(scriptPutCount, 1, "未变更的场景脚本 blob 应通过 HeadObject 复用");
});

test("pcbridge regressions: per-file ASI-safe compilation, filename fallback lookup, orphan entity exclusion, and mixed-script non-blocking warning", async () => {
  // P2-04: 前文件末行无分号 + 后文件以 IIFE 开头时，逐文件转译并用分号边界拼接，不得触发 ASI 报错
  const compiled = await compileGameScript([
    { name: "alpha", filename: "alpha.js", code: "var A = pc.createScript('alpha')" },
    { name: "beta", filename: "beta.js", code: "(function () { var B = pc.createScript('beta'); })()" },
  ]);
  const created = [];
  new Function("pc", compiled)({
    createScript(name) {
      created.push(name);
      return function () {};
    },
  });
  assert.deepEqual(created, ["alpha", "beta"]);

  // P2-08 & P1-05: 校验页面侧文件兜底匹配、过滤孤立实体，以及多脚本单文件传递 declaredNames
  const editorCode = await readFile(
    join(process.cwd(), "plugins", "tinyapp-builder", "page", "editor.js"),
    "utf8",
  );
  const assetList = [
    // 无 data.scripts 元数据，仅通过 fallbackFx.js 文件名匹配
    { id: 701, type: "script", name: "MyFallback", file: { filename: "fallbackFx.js" }, data: {} },
    // 混合多脚本文件
    {
      id: 702,
      type: "script",
      name: "mixed.js",
      file: { filename: "mixed.js" },
      data: { scripts: { bloom: {}, childOnly: {}, sdsHelper: {} } },
    },
    // 仅挂在孤立实体上
    { id: 703, type: "script", name: "orphan.js", file: { filename: "orphan.js" }, data: { scripts: { orphanFx: {} } } },
  ];
  const makeAssetObs = (raw) => ({
    get(path) {
      return path.split(".").reduce((acc, k) => (acc ? acc[k] : undefined), raw);
    },
    json: () => structuredClone(raw),
  });
  const assetObsList = assetList.map(makeAssetObs);
  const assetObsMap = new Map(assetList.map((a, idx) => [a.id, assetObsList[idx]]));
  const sceneEntities = [
    { resource_id: "root", name: "Root", parent: null, children: ["cam"], tags: [], components: {} },
    {
      resource_id: "cam",
      name: "MainCamera",
      parent: "root",
      children: [],
      tags: ["MainCamera"],
      components: {
        camera: {},
        script: {
          enabled: true,
          order: ["fallbackFx", "bloom"],
          scripts: { fallbackFx: { enabled: true }, bloom: { enabled: true } },
        },
      },
    },
    // 孤立实体（不在 root.children 中且 parent 指向不存在节点）
    {
      resource_id: "ghost",
      name: "Ghost",
      parent: "deleted-node",
      children: [],
      tags: [],
      components: {
        script: { enabled: true, order: ["orphanFx"], scripts: { orphanFx: { enabled: true } } },
      },
    },
  ];

  const handlers = new Map();
  const prevWindow = globalThis.window;
  const prevLocation = globalThis.location;
  globalThis.window = {
    config: {
      project: { id: 99, settings: { scripts: [701, 702, 703], layers: {}, layerOrder: [], batchGroups: {} } },
      scene: { id: 601, uniqueId: "s-601", name: "RegressionScene" },
    },
  };
  globalThis.location = new URL("https://pc-editor.sightp.com/editor/scene/601");
  let desc;
  const disposers = [];
  try {
    const plugin = {
      handle: (name, fn) => handlers.set(name, fn),
      on: () => {},
      onDispose: (fn) => disposers.push(fn),
      call: async () => ({}),
    };
    const editor = {
      api: {
        globals: {
          assets: { get: (id) => assetObsMap.get(Number(id)) || null, list: () => assetObsList },
          entities: { list: () => sceneEntities.map((e) => ({ json: () => structuredClone(e) })) },
          settings: { scene: { json: () => ({ render: {} }) } },
        },
      },
      call: (name) => {
        if (name === "settings:project") {
          return { json: () => globalThis.window.config.project.settings };
        }
        return null;
      },
      on: () => {},
    };
    const fn = new Function("plugin", "editor", "pc", "pcui", "runtimeApp", editorCode);
    fn(plugin, editor, {}, {}, null);
    desc = handlers.get("collectSceneDependencies")({});
  } finally {
    for (const d of disposers) d();
    if (prevWindow === undefined) delete globalThis.window;
    else globalThis.window = prevWindow;
    if (prevLocation === undefined) delete globalThis.location;
    else globalThis.location = prevLocation;
  }

  assert.deepEqual(
    desc.scripts.map((s) => s.name),
    ["fallbackFx", "bloom"],
    "pcbridge 应支持 filename 回退匹配并排除孤立实体脚本 orphanFx",
  );
  assert.deepEqual(
    desc.scripts.find((s) => s.name === "bloom").declaredNames,
    ["bloom", "childOnly", "sdsHelper"],
  );
});
