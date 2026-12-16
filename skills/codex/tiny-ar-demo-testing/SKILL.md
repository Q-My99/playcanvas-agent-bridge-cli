---
name: tiny-ar-demo-testing
description: Test published TinyScene, TinyApp, GLTF/GLB, or digital-human Assistant bundles in a headless browser using the hosted Tiny AR Uni Demo page. Use when verifying exported TinyApp/TinyScene manifests, runtime loading, entity trees, console errors, camera framing, or visual rendering without a physical AR device.
---

# Tiny AR Demo Headless Testing

Verify published `TinyScene` (`tinyscene.json`), `TinyApp` (`tinyapp.json`), `GLB`/`GLTF`, or
Assistant bundles in a headless Chromium/Playwright browser through the public Tiny AR Uni Demo
host.

## Demo Host URL

- **Default public host (no authentication required):**
  `https://pc-launch.sightp.com/tiny-ar-uni-demo/`
- **Override with a self-hosted or local build:** set `TINY_DEMO_URL` (for example a self-deployed
  GitHub Pages, Cloudflare Pages, EdgeOne Pages, or local Vite URL such as
  `http://127.0.0.1:5178/`). Always preserve a trailing `/` when passing query parameters.

## Launch Configuration Inputs

When any Web automation input is present, the demo home page automatically redirects to the runtime
panel (`#/pages/clsvk-test-panel/index`). Missing fields are normalized to safe defaults.

Priority order (highest first):

1. **`window.__TINY_LAUNCH_CONFIG__`** (recommended via Playwright `page.addInitScript`):
   Supports minimal partial objects, full `RuntimeLaunchConfig`, or exported `DemoWorkspaceConfig`.
   Keeps complex TinyApp transforms, load/show conditions, and optional CLS/navigation credentials
   out of URLs.

   ```js
   window.__TINY_LAUNCH_CONFIG__ = {
     enableAR: false,
     uiVisible: false,
     debug: false,
     sceneUrl: "https://example.com/path/tinyscene.json",
     tinyApps: [
       "https://example.com/path/tinyapp.json",
       {
         id: "hero",
         name: "Hero Prop",
         url: "https://example.com/path/prop.json",
         loadCondition: "auto",
         showCondition: "auto",
         positionMode: "world",
         position: { x: 0, y: 0, z: 0 },
         euler: { x: 0, y: 0, z: 0 },
         scale: { x: 1, y: 1, z: 1 }
       }
     ],
     camera: {
       position: { x: 0, y: 1.5, z: 4.5 },
       lookAt: { x: 0, y: 0.6, z: 0 }
     }
   };
   ```

2. **URL query parameters** (works on both search query and hash query; convenient for quick checks
   and shareable reproduction links):
   - `ar=0|1` — disable/enable AR (`ar=0` is required for headless 3D testing without a camera).
   - `ui=0|1` — hide/show floating overlay buttons (`ui=0` gives clean canvas screenshots).
   - `debug=0|1` — hide/show debug HUD (defaults to matching `ui`).
   - `scene=<url>` — `TinyScene` manifest URL (`tinyscene.json`).
   - `tinyapp=<url>` — repeatable; each occurrence adds an auto-loaded `TinyApp` (`.json`) or
     `gltf` (`.glb`/`.gltf`) entry.
   - `assistant=<url>` — digital-human Assistant `TinyApp` URL.
   - `cam=x,y,z` or `cam=x,y,z,tx,ty,tz` — initial camera position and optional `lookAt` target.
   - `dpr=<1..3>` / `maxFps=<num>` — optional rendering limits.

   Example:

   ```text
   https://pc-launch.sightp.com/tiny-ar-uni-demo/?ar=0&ui=0&scene=https%3A%2F%2F...%2Ftinyscene.json&tinyapp=https%3A%2F%2F...%2Ftinyapp.json&cam=0,1.5,4.5,0,0.6,0
   ```

3. **`?configUrl=<jsonUrl>`**:
   Fetches a JSON launch config (partial `RuntimeLaunchConfig` or exported `DemoWorkspaceConfig`)
   before initializing the viewport. Explicit URL flags (`ar`, `ui`, `debug`, `cam`) override fields
   from the fetched JSON. Ignored when `window.__TINY_LAUNCH_CONFIG__` is set.

## Runtime Handle (`window.__TINY_DEMO__`)

Once the runtime panel mounts on Web, it exposes `window.__TINY_DEMO__`:

| Method | Purpose |
| --- | --- |
| `getState()` | Returns `{ configReady, engineReady, pcReady, enableAR, status, sceneUrl, scenePhase, sceneStatus, sceneError, tinyApps, navReady, assistantReady, uiVisible, errors, cameraPose }` |
| `getConfig()` | Returns the active normalized `RuntimeLaunchConfig` |
| `setUiVisible(visible)` | Shows or hides the overlay panel UI |
| `setCameraPose(pos, lookAt?)` | Moves the active camera (`[x,y,z]` or `{x,y,z}`) and optionally points it at `lookAt` |
| `reloadScene()` / `unloadScene()` | Reloads or unloads the configured `TinyScene` |
| `loadTinyApp(idOrName)` / `unloadTinyApp(idOrName)` | Manually loads or unloads a configured `TinyApp` |
| `setTinyAppVisible(idOrName, visible)` | Toggles visibility (`active`) of a loaded `TinyApp` |
| `listEntities(limit?)` | BFS listing of PlayCanvas scene entities (`{ name, enabled, position }`, default 100, max 1000) |

`scenePhase` transitions through:
- `"none"` (no `sceneUrl` configured)
- `"loading"` → `"ready"` (Phase 1 scene tree & main camera mounted) → `"assetsReady"` (Phase 2 assets finished)
- `"error"` (see `sceneError` and `errors[]`) or `"unloaded"`

Each `tinyApps[]` entry reports `{ id, name, type, url, loadCondition, showCondition, loading, progress, loaded, active, error }`.

## Standard Headless Verification Workflow

1. **Always run with `enableAR: false` and `uiVisible: false`** in headless browsers (no camera /
   WebXR device is available).
2. **Collect page and console errors before `page.goto`** so early script or CORS failures are never
   missed.
3. **Wait for structured readiness via `window.__TINY_DEMO__.getState()`** instead of fixed sleeps:
   - First wait for `state.pcReady === true`.
   - If `sceneUrl` is set, wait until `state.scenePhase` reaches `"assetsReady"` (or `"error"`).
   - For auto-loaded `tinyApps`, wait until every item has `loaded === true` or a non-empty `error`.
4. **Verify runtime health and structure:**
   - Assert `pageErrors`, `consoleErrors`, `state.errors`, `state.sceneError`, and per-app `error`
     are empty.
   - Call `listEntities()` to confirm expected scene/template nodes mounted.
5. **Inspect visual output from multiple angles:**
   - Move the camera with `setCameraPose(pos, lookAt)`, wait 2 `requestAnimationFrame` ticks for
     PlayCanvas to render, and capture PNG screenshots under `tmp/` (never inside a synchronized
     PlayCanvas project `assets/` folder).

Minimal Playwright script (run with `bun` or `node`):

```js
import { chromium } from "playwright";

const demoUrl = process.env.TINY_DEMO_URL || "https://pc-launch.sightp.com/tiny-ar-uni-demo/";
const launchConfig = {
  enableAR: false,
  uiVisible: false,
  debug: false,
  sceneUrl: process.env.SCENE_URL || undefined,
  tinyApps: process.env.TINYAPP_URL ? [process.env.TINYAPP_URL] : [],
  camera: { position: { x: 0, y: 1.5, z: 4.5 }, lookAt: { x: 0, y: 0.6, z: 0 } },
};

const browser = await chromium.launch({
  headless: true,
  args: ["--use-gl=angle", "--enable-webgl"], // Add --use-angle=swiftshader --enable-unsafe-swiftshader if no GPU
});
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
const consoleErrors = [];
const pageErrors = [];
page.on("pageerror", (err) => pageErrors.push(String(err)));
page.on("console", (msg) => {
  if (msg.type() === "error") consoleErrors.push(msg.text());
});

await page.addInitScript((cfg) => {
  window.__TINY_LAUNCH_CONFIG__ = cfg;
}, launchConfig);

await page.goto(demoUrl, { waitUntil: "domcontentloaded" });

await page.waitForFunction(() => {
  const api = window.__TINY_DEMO__;
  if (!api) return false;
  const s = api.getState();
  if (!s.pcReady) return false;
  const sceneDone = !s.sceneUrl || s.scenePhase === "assetsReady" || s.scenePhase === "error";
  const appsDone = s.tinyApps.every((a) => a.loadCondition !== "auto" || a.loaded || Boolean(a.error));
  return sceneDone && appsDone;
}, null, { timeout: 90_000 });

const state = await page.evaluate(() => window.__TINY_DEMO__.getState());
const entities = await page.evaluate(() => window.__TINY_DEMO__.listEntities(100));

await page.evaluate(
  () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))),
);
await page.screenshot({ path: "tmp/tiny-demo-front.png" });

// Optional second angle
await page.evaluate(() => {
  window.__TINY_DEMO__.setCameraPose([3.5, 2.2, 3.5], [0, 0.6, 0]);
  return new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
});
await page.screenshot({ path: "tmp/tiny-demo-angle.png" });

console.log(JSON.stringify({ state, entityCount: entities.length, consoleErrors, pageErrors }, null, 2));
await browser.close();
```

## Chaining with `pcbridge` `tinyapp-builder`

After editing a PlayCanvas project through `pcbridge`, verify the exported manifest end-to-end:

1. Build and upload with the `tinyapp-builder` plugin (`start` for a Template `TinyApp`, or
   `startScene` for the active `TinyScene`), then poll `status` until the job finishes and returns
   the published manifest URL.
2. Pass that manifest URL to this headless test workflow (`sceneUrl` or `tinyApps[]`).
3. Confirm `scenePhase === "assetsReady"` / `loaded === true`, zero runtime errors, expected
   entities, and visually inspect the captured screenshots.

## Rules

- Never place secrets (`apiSecret`, `appSecret`, tokens, or licenses) in URL query strings or
  committed test scripts; inject sensitive fields only from environment variables via
  `window.__TINY_LAUNCH_CONFIG__`.
- Verify that target `TinyScene`/`TinyApp` asset URLs allow CORS from the demo origin
  (`https://pc-launch.sightp.com` or your `TINY_DEMO_URL` origin).
- Report exact `state.errors`, `state.sceneError`, `tinyApps[].error`, and `consoleErrors` verbatim
  when a test fails instead of guessing the cause.
