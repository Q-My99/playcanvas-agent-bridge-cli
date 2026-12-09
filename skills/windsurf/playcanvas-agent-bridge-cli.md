# PlayCanvas Agent Bridge CLI

Use `pcbridge` to automate an already-open PlayCanvas Editor tab or debug a PlayCanvas Launch tab through the local daemon and Chrome extension.

For first-time setup, follow the [repository installation guide](https://github.com/Q-My99/playcanvas-agent-bridge-cli#install).
Use `pcbridge install-skill --agent windsurf` for the Windsurf rule files. Check the bridge before choosing a target.

```bash
pcbridge doctor
pcbridge daemon status
pcbridge targets
```

Run `pcbridge daemon start` only for `DAEMON_NOT_LISTENING`; for `LOOPBACK_ACCESS_DENIED`, retry
with local-loopback permission. If no target is connected, install/reload the unpacked extension.

CLI responses attach `meta.updates` when a newer `pcbridge` release, local component version mismatch,
or official plugin update is available. Check updates with `pcbridge update status --refresh` or
`pcbridge plugin list --refresh`. Apply a one-click core update with `pcbridge update` (or
`pcbridge update --plugins`), which upgrades the global package, refreshes installed skills,
rewrites `~/.pcbridge/extension`, triggers Chrome extension reload + PlayCanvas tab refresh
(`--no-reload-tabs` skips tab refresh), and restarts the running daemon in-place. Update official
plugins independently without restarting the daemon via `pcbridge plugin update <id>` or
`pcbridge plugin update --all` (or the extension popup **Plugins** tab).
After a manual CLI upgrade, run `pcbridge install-skill --refresh-installed`.

The current directory is the default workspace root; `daemon start/restart --workspace <directory>`
selects it explicitly, and `daemon stop` stops the authenticated daemon. After selecting a target, run
`pcbridge workspace status --target editor:<sceneId>` and stop if it reports a conflict or sync
error. Each project is mirrored under `<projectId>-<projectName>/{pcbridge.project.json,scenes,assets,tmp}`.
Inspect local files first (0 RPC) to understand the project: read `pcbridge.project.json` (scenes list,
full asset catalog, and lazy binary `meta` such as texture dimensions), read `scenes/<name>.<sceneId>.scene.json`
(DFS-ordered `entities` + `settings`), and search `scenes/` + `assets/` with `rg` before calling RPCs.

Sync is event-driven via WebSocket `workspace:delta` and targeted `fs.watch` dirty paths (zero idle polling):
- Tier 1 eager bidirectional: text assets (`script`, `text`, `json`, `html`, `css`, `shader`) and structured
  JSON data assets (`material`, `template`, `cubemap`, `sprite`, `animstategraph`, `bundle`, projected as
  `<name>.<type>.json`) up to the direct-sync limit (default 2 MB, adjustable 1–10 MB via the extension popup
  slider or `pcbridge workspace settings --eager-max-mb <1..10>`).
- Scenes: the active open scene has `"$pcbridge": { "active": true }` (`0o644` writable, auto-reconciling
  `parent <-> children`); inactive scenes have `"$pcbridge": { "active": false, "readonly": true }` (`0o444`
  read-only — run `pcbridge scene open --target editor:<currentSceneId> --id <targetSceneId>` before editing).
- Structured JSON assets and the active `.scene.json` use property-path 3-way merge against `.pcbridge/baselines/`
  so non-overlapping local and Editor edits merge automatically; same-path conflicts write `.local`, `.remote`,
  and `.conflict.json` under `tmp/conflicts/`.
- Create files under `assets/` (including new `*.<type>.json` assets) to create remote folders/Assets; rename or
  move locally to preserve the Asset ID via `$pcbridge.id`, inode, or MD5. **Deleting a local Tier 1 eagerly
  synced file backs it up to `tmp/trash/local/` AND deletes the remote Asset** (delete Tier 1 files only when
  remote deletion is intended). Images, models, audio, fonts, and over-limit files are Tier 2 lazy (use
  `workspace pull --asset <id>` before modifying missing bytes; deleting a pulled Tier 2 file only evicts local cache).
- Binary derivatives (`container`, `model`, font atlases) remain lazy and read-only (`0o444`), whereas structured
  JSON assets linked to a source model (such as FBX/GLB-imported `material` files) are writable (`0o644`) and
  keep `$pcbridge.sourceAssetId` for provenance. `tmp/` is never synchronized.
After local writes, allow ~0.5–1s for debounce and poll `workspace status` until `synced` (do not mix local saves
and CLI write RPCs on the same asset/scene concurrently). If it does not converge, run one `workspace sync` and
inspect status plus `tmp/conflicts/`.
Read schema-v3 `pcbridge.project.json.assets`: `folder` is the remote display path,
`projectionPath` is the unique local path, and `origin`/`remoteFile`/`local` describe role,
effective metadata, presence, writability, and hashes. Only collisions gain
`.__pc_<type>_<assetId>`. Treat that asset catalog as pcbridge-managed. Confirmed remote
deletions are quarantined under `tmp/trash/remote/`; `tmp/conflicts/` contains content divergence.
## Optional plugins

Use `pcbridge plugin list --refresh` to discover official plugins and `pcbridge plugin info <id>`
to inspect installed actions. For a local frontend on `playcanvas.com`, add `local-frontend`
with `pcbridge plugin add local-frontend`. Use **Local Frontend** in the Editor toolbar to install
or update the build and switch modes. Use `pcbridge-plugin-authoring` to create or change a plugin.

## TinyApp & TinyScene packaging and runtime

- **Scene hierarchy & Launch conventions**: Place every TinyApp / `sdsTinyRootHandler` node under
  `TinyAppRoot` (outside `TinyAppRoot` is unsupported) and keep `TinyAppRoot` at `position: [0,0,0]`,
  `rotation: [0,0,0]`, `scale: [1,1,1]`. `editor_dist/tiny-allinone.js` auto-initializes
  `$TinyLuncher` + `CanvasFontPlugin` on `app.once("start")` (no `initTinyAppRoot.js` needed; legacy
  `initTinyAppRoot` is auto-stripped on build; append `?hideEditorOnly=1` in Launch to hide
  `EditorOnly` subtrees). Keep scripts `preload: true` and non-script assets `preload: false`.
- **TinyApp & TinyScene**: A TinyApp packages a Template Asset into `<prefix>/<buildSlug>/tinyapp.json`,
  ES5 `gamescript.js` (excluding builtin `sds*` scripts while keeping attributes), and dependency
  files. A **TinyScene** (optional) packages scene render/skybox/lightmap settings, `layers`/`layerOrder`,
  `batchGroups`, and pruned hierarchy into `<prefix>/scenes/<sceneId>-v<version>/tinyscene.json` +
  deduplicated `blobs/` + stable pointer `latest.json` (tag main camera `"MainCamera"`, editor
  references `"EditorOnly"`, strips `initTinyAppRoot` and optionally `sdsFlyCamera`, bundles no
  custom script code).
- **Nested `sdsTinyRootHandler` (R1–R5 & B1)**: Handler children are excluded from parent bundles;
  `testTemplate` (explicit asset or single child Template instance with preserved relative
  `childPosition`/`childRotation`) is auto-built/reused by content hash and rewritten to `TinyAPP` +
  `tinyAppUrl`; unapplied overrides on an R4 child Template instance **block** packaging until
  Applied or Reverted; in Launch, R4 single-child instances are synchronously detached/cloned and
  driven by `sdsTinyRootHandler` state and conditions.
- **Self-hosted Editor backend.** Check `supported` and `service.enabled` with
  `pcbridge tinyapp status --target editor:<sceneId>`. Use `pcbridge help tinyapp` (or in `eval`:
  `editor.api.globals.tinyapps` / `editor.api.globals.tinyscenes`) and Editor **Settings → TINYSCENE**
  / `Root` panels to build and manage versions.
- **Local plugin (`tinyapp-builder >= 1.1.0`).** For `playcanvas.com` or a user-managed S3-compatible
  bucket, add `tinyapp-builder` with `pcbridge plugin add tinyapp-builder`, configure `PCBRIDGE_S3_*`
  in a private workspace/project `.env` (project values take precedence), and call `start`,
  `start-scene`, or `status` via `pcbridge plugin info tinyapp-builder`.
- **Mini-Program vs Web constraints**: Mini-programs run on **Engine v1.77.0 + WebGL 1.0** (verify
  in Launch with `?version=1.77.0&device=webgl1`) and execute `gamescript.js` in **`eval5` (ES5
  only)**. Never use ESM `import`/`export`, `async`/`await`, or `function*` generators (`eval5`
  corrupts regenerator `await` return values), and never use browser/DOM APIs (`window`, `document`,
  `localStorage`, `fetch`, `XMLHttpRequest`, `Image`, `Audio`, `Worker`); use `this.app`,
  `$GetTinyRoot(this)`, PlayCanvas `Element` UI, `sds*` scripts, and `pc.http`/`wx.request`. Web
  hosts use `new Function` with far fewer limits, but Mini-Program targets must obey the strict subset.

Use layered help to load only the command surface you need: `pcbridge help`, then `pcbridge help core|target|workspace|plugin|processing|import|entity|asset|material|template|tinyapp|script|scene|store|viewport|launch|logs|eval`.

Prefer local file edits for scripts, shaders, text, `*.material.json` / `*.template.json` data, and multi-property
edits in the active `.scene.json`. Use structured commands for Editor pipelines (`scene open`,
`template instantiate/create/overrides/apply`, `script parse`, `import`), explicit transfers, and live verification:

```bash
pcbridge workspace settings --eager-max-mb 2
pcbridge scene list --target editor:<sceneId>
pcbridge scene open --target editor:<sceneId> --id <otherSceneId>
pcbridge entity list --target editor:<sceneId> --limit 50
pcbridge entity create --target editor:<sceneId> --json ./entity.json
pcbridge entity patch --target editor:<sceneId> --id <resource_id> --set position='[0,1,0]'
pcbridge entity duplicate --target editor:<sceneId> --id <resource_id>
pcbridge entity reparent --target editor:<sceneId> --id <resource_id> --parent <parent_resource_id>
pcbridge entity set-material --target editor:<sceneId> --id <resource_id> --material-id <material_asset_id>
pcbridge entity add-script --target editor:<sceneId> --id <resource_id> --asset-id <script_asset_id> --attributes '{"speed":2.4}'
pcbridge entity add-script --target editor:<sceneId> --id <resource_id> --script-name sdsAudioPlayer --attributes-json ./audio-slots.json
pcbridge asset list --target editor:<sceneId> --type script
pcbridge asset create --target editor:<sceneId> --json ./assets.json
pcbridge asset folder ensure --target editor:<sceneId> --path "My Task/Textures"
pcbridge asset upload --target editor:<sceneId> --file ./texture.png --name TaskTexture --folder "My Task/Textures"
pcbridge asset upload-many --target editor:<sceneId> --json ./upload-manifest.json
pcbridge material create --target editor:<sceneId> --name TaskMaterial --folder "My Task/Materials" --diffuse-map <texture_asset_id>
pcbridge template create --target editor:<sceneId> --entity-id <resource_id> --name TaskTemplate --folder "My Task/Templates"
pcbridge template instantiate --target editor:<sceneId> --id <template_asset_id>
pcbridge template overrides --target editor:<sceneId> --entity-id <resource_id>
pcbridge template apply --target editor:<sceneId> --entity-id <resource_id>
pcbridge template apply-many --target editor:<sceneId> --json ./template-roots.json
pcbridge scene settings get --target editor:<sceneId>
pcbridge viewport focus --target editor:<sceneId> --id <resource_id> --view perspective
pcbridge script upsert --target editor:<sceneId> --filename controller.js --file ./script.js --folder "My Task/Scripts" --parse --wait
pcbridge script create --target editor:<sceneId> --filename controller.js --file ./script.js --folder "My Task/Scripts"
pcbridge script set-text --target editor:<sceneId> --asset-id <id> --file ./script.js --parse --wait
pcbridge viewport capture --target editor:<sceneId> --out ./tmp/playcanvas.png
pcbridge logs get --target launch:<sceneId> --limit 100
pcbridge logs get --target launch:<sceneId> --level error
```

Before creating asset folders, inspect the project's existing directory tree and comparable
resources. Prefer reusing suitable folders and follow the project's naming language, casing,
separators, hierarchy, and resource grouping when new folders are needed. Organize related assets
by task or feature within that structure; if the project groups by resource type first, preserve
that layout rather than imposing a task-first hierarchy. Do not create an `AI Agent Bridge` folder
by default. If no convention exists, use a descriptive task folder with resource subfolders as needed.

Keep final file-backed assets in the project `assets/` tree and intermediate or disposable files
under `tmp/<task name>/` so the watcher does not upload them. Paths in command examples are
illustrative; adapt them to the project's existing conventions before creating folders.

Use `pcbridge launch diagnose` and `pcbridge launch wait-ready --focus` before runtime assertions.
Launch `lifecycleReady` is a best-effort heuristic based on an owned graphics canvas/context,
attached scene root, a completed frame, and known splash selectors; target `ready` also requires a
visible tab. These are not Engine lifecycle events, and script type count is diagnostic only. Eval
includes compatibility-resolved `runtimeApp` for Engine V1/V2 plus the existing Editor bindings. Return compact
JSON; use bounded `--max-depth`/`--max-items` only when a leaf projection is insufficient.

For Launch runtime debugging, target `launch:<sceneId>` or `tab:<id>` and use `pcbridge eval`, `pcbridge viewport capture`, and `pcbridge logs get`. Editor-only structured entity/asset/script commands require an Editor target.

Use `editor:<sceneId>` for writes and `--script-name` for bundle-registered ScriptTypes. Editor
patches are durable, so restore preview-only enabled/visibility changes before Template apply.
Template `verified` covers current Editor overrides, not persistence across a reload. Script
`--parse --wait` completion checks do not wait for the workspace mirror's later sync.
Capture records the current canvas, defaults to `--max-width 1200`, and does not emulate a mobile viewport or DPR.

For large eval installs, use `pcbridge eval --target editor:<sceneId> --file ./install.js --args-json ./install-args.json --timeout-ms 120000`.

For large tasks, choose an explicit target, confirm the workspace is `synced`, keep disposable files
and captures under `tmp/`, and put final scripts, textures, models, and audio directly under
`assets/`. Wait for sync before scene writes or runtime tests. Use `asset upload-many` only when
explicit import settings or a non-watched path is required. Local file arguments must remain inside
the workspace; never use `--allow-external-path` without explicit user approval.

Do not pre-place runtime-generated content just to prove a game exists. Keep procedural maps, pickups, enemies, and VFX in the runtime script, with only a small durable Editor root and helper entities when needed. If Editor entities must be created, use structured commands and small `entity create-many` batches with read-back verification; large eval scripts that create many entities in a tight loop can briefly show objects and then lose them from the Editor data model.


## Self-hosted local processing

Use `pcbridge help processing` and `pcbridge help import` for self-hosted conversion. Diagnose with `processing status --target editor:<sceneId>`; tools require explicit installation and `processing enable`. Do not enable local conversion on official targets. Use `import submit --asset <id> --kind model|texture --json options.json`, then `import wait --job <id> --sync-workspace`. Server `complete` means published; workspace synchronization is separate and keeps binary lazy loading. On a wait timeout query the same job before repeating a write. Browser authentication, leases and signed URLs must never be copied into CLI arguments. Extension source upgrades require regenerating the unpacked extension, reloading it in Chrome and refreshing target pages. Custom host permissions are granted by the user through the popup.
