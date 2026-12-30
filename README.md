# playcanvas-agent-bridge-cli

[简体中文](README.zh-CN.md)

CLI-first local automation for controlling already-open PlayCanvas Editor scenes and PlayCanvas Launch pages from AI coding agents such as Codex, Claude Code, Cursor, and Windsurf.

The core interface is the `pcbridge` command plus a local daemon and a Chrome Manifest V3 extension. MCP is intentionally not required.

## Install

Run the setup on the machine where Chrome and PlayCanvas are open. It requires Bun 1.4.0 or newer.

1. Install the CLI from npm and confirm it is on your `PATH`.

   ```bash
   bun add --global playcanvas-agent-bridge-cli
   pcbridge version
   ```

2. Run `pcbridge install-skill` for Codex, Cursor, and other agents that read `~/.agents/skills`.
   For Claude Code, run `pcbridge install-skill --agent claude`. The command prints the paths to
   `playcanvas-agent-bridge-cli`, `pcbridge-plugin-authoring`, and `tiny-ar-demo-testing`.
3. Run `pcbridge install-extension` and [load the printed directory in Chrome](#install-the-chrome-extension).
   Ask the user to complete the Chrome step if you are installing on their behalf.
4. Run `pcbridge daemon start --workspace /path/to/my-playcanvas-workspace` in a terminal or
   persistent task and keep it running. Open or refresh PlayCanvas Editor or Launch, then run
   `pcbridge doctor` and `pcbridge targets` in another terminal. Confirm `data.healthy` is `true`
   and the intended tab is listed before using the bridge.

The npm release can lag behind this README. For npm version `0.9.1`, use
`pcbridge install-skill --agent codex --path "$HOME/.agents/skills"` to install the shared skills
(`$HOME` also works in PowerShell). `pcbridge help core` shows the syntax supported by your CLI.

To try unreleased changes, build from a clone of this repository and run the same commands through
`bun dist/cli.js`. In the parent PlayCanvas workspace, install dependencies at the workspace root.

```bash
bun install --frozen-lockfile
bun run build
bun dist/cli.js install-skill
```

## Update pcbridge components

`pcbridge` automatically checks npm for newer CLI/extension releases and checks GitHub
(`plugins/index.json`) for independent official plugin updates. When an update is available:

- **Extension badge & popup**: The Chrome toolbar icon displays an `↑` badge. Open the popup to
  click **Update & Reload** (for `pcbridge` core) or **Update** / **Update all** under the
  **Plugins** tab.
- **CLI & AI agents**: Commands attach structured `meta.updates` to JSON responses and print a
  single-line notice to `stderr` in interactive terminals.

### One-click update (CLI, daemon, skills, Chrome extension, and plugins)

```bash
pcbridge update status --refresh   # check core and plugin update availability
pcbridge update                    # one-click update CLI, daemon, skills, extension, and open tabs
pcbridge update --plugins          # also update all outdated installed plugins
pcbridge plugin update <id>        # hot-update a single plugin without restarting daemon
pcbridge plugin update --all       # hot-update all outdated installed plugins
```

`pcbridge update` upgrades the global npm package, rewrites `~/.pcbridge/extension` and installed
agent skills using the newly installed version, reloads the unpacked Chrome extension via
`chrome.runtime.reload()`, refreshes open PlayCanvas Editor/Launch tabs (pass `--no-reload-tabs` to
skip tab refresh), and restarts the running daemon in-place in its original terminal while
preserving its `--workspace` root.

### Manual component update commands

```bash
bun add --global playcanvas-agent-bridge-cli@latest
pcbridge version
pcbridge install-skill --refresh-installed
pcbridge install-extension --no-open
pcbridge daemon restart --workspace /the/workspace/root
```

Installing the npm package replaces the CLI files, but an already-running daemon remains the old
in-memory version until it is restarted. `daemon restart` authenticates the existing pcbridge
listener, shuts it down gracefully, waits for the port to be released, and starts the new daemon in
the current terminal. It never kills an unverified process merely because that process occupies the
configured port. When upgrading from a version that predates authenticated shutdown, stop that old
daemon once with **Ctrl+C**, then use `daemon restart` for later switches and upgrades.

`install-skill --refresh-installed` refreshes existing shared and legacy installs, including
custom paths recorded by pcbridge. To install in the shared directory for the first time, run
`pcbridge install-skill`. Start a new agent session if the client has already loaded the old skill.

### Update the Chrome extension

After updating the CLI, regenerate the unpacked extension directory:

```bash
pcbridge install-extension --no-open
```

Then complete these **manual Chrome steps**:

1. Open `chrome://extensions`.
2. Find **PlayCanvas Agent Bridge** and click **Reload**. Loading it again is unnecessary when the
   existing entry already points to `~/.pcbridge/extension`.
3. If the extension is not installed, enable Developer Mode, click **Load unpacked**, and select the
   directory printed by `pcbridge install-extension`.
4. Refresh every open PlayCanvas Editor and Launch tab.
5. After restarting the daemon, run `pcbridge doctor` and confirm the generated and connected
   extension versions match the CLI.

Updating npm alone does not refresh `~/.pcbridge/extension`, and rewriting that directory does not
make Chrome reload an unpacked extension automatically.

## Install the Chrome extension

Run:

```bash
pcbridge install-extension
```

The command generates a local unpacked extension directory at:

```text
~/.pcbridge/extension
```

On Windows this path is under your user home directory. The path printed by
`pcbridge install-extension` is the source of truth.

Then in Chrome:

1. Open `chrome://extensions`.
2. Enable Developer Mode.
3. Click Load unpacked.
4. Select the exact directory printed by `pcbridge install-extension`.
5. Open or refresh a PlayCanvas Editor page or a PlayCanvas Launch page.

The generated extension directory contains a local session token in `config.json`, so load that generated directory rather than the raw `extension/` folder from the repo.

## Start the bridge

Use the current directory as the workspace root, or pass it explicitly:

```bash
cd /path/to/my-playcanvas-workspace
pcbridge daemon start

# Equivalent from any directory
pcbridge daemon start --workspace /path/to/my-playcanvas-workspace

# Stop the current daemon and switch workspace roots
pcbridge daemon restart --workspace /path/to/another-workspace

# Gracefully stop the authenticated pcbridge daemon
pcbridge daemon stop
```

`daemon restart` and `daemon stop` first verify the token-protected `/health` response. A token
mismatch or a non-pcbridge listener fails without terminating the process on that port. Both
`start` and `restart` run the daemon in the foreground so logs remain visible and **Ctrl+C** still
works.

`pcbridge doctor` distinguishes a missing listener (`DAEMON_NOT_LISTENING`) from an environment
that blocks loopback access (`LOOPBACK_ACCESS_DENIED`). Start the daemon when the listener is
missing. For loopback denial, run the client with permission to connect to `127.0.0.1`.

When a ready Editor connects, pcbridge creates `<projectId>-<projectName>/` automatically:

```text
1552681-pcbridge-test/
├── pcbridge.project.json # project metadata plus the agent-readable asset catalog
├── scenes/       # active writable .scene.json plus read-only mirrors of inactive scenes
├── assets/       # collision-safe projection of the PlayCanvas folder tree
├── tmp/          # builds, cache, conflicts, captures, and local/remote deletion trash
└── .pcbridge/    # internal sync state, 3-way JSON baselines, and object cache; do not edit
```

Inspect or refresh the workspace with:

```bash
pcbridge workspace status --target editor:<sceneId>
pcbridge workspace path --target editor:<sceneId>
pcbridge workspace settings [--eager-max-mb <1..10>]
pcbridge workspace sync --target editor:<sceneId>
pcbridge workspace pull --target editor:<sceneId> --asset <assetId>
```

Synchronization is event-driven over WebSocket deltas (`workspace:delta`) and targeted local
`fs.watch` dirty paths without idle polling. Text assets (`script`, `text`, `json`, `html`, `css`,
`shader`) and structured JSON data assets (`material`, `template`, `cubemap`, `sprite`,
`animstategraph`, `bundle`, projected as `<name>.<type>.json`) up to the direct-sync size limit are
eagerly mirrored and kept bidirectional. Adjust the direct-sync limit from **1 MB to 10 MB**
(default **2 MB**) with the slider in the browser extension popup or `pcbridge workspace settings
--eager-max-mb <1..10>`. The active Editor scene is mirrored bidirectionally at
`scenes/<name>.<sceneId>.scene.json` with DFS-ordered entities, while inactive project scenes are
mirrored as read-only (`0o444`, `$pcbridge.readonly: true`) files for cross-scene inspection
(`pcbridge scene open` activates a scene before editing it).

Structured JSON assets and active scenes use canonical formatting and property-path 3-way merge
against `.pcbridge/baselines/`: non-overlapping local and Editor edits merge automatically, while
conflicting edits to the same leaf property preserve `.local`, `.remote`, and `.conflict.json` under
`tmp/conflicts/`. Images, models, audio, fonts, and files above the direct-sync limit remain lazy:
metadata, dimensions, and MD5 hashes are recorded in `pcbridge.project.json`, and bytes are fetched
on demand via `workspace pull` or the Tiny Builder plugin. New local files (including new `*.<type>.json`
structured assets) create matching remote Assets and folders; renames and moves preserve the Asset
ID via embedded `$pcbridge.id`, file inode, or content hash. Deleting an eagerly synced Tier 1 file
locally backs up the file under `tmp/trash/local/` and deletes the remote Asset to keep both sides
consistent, whereas deleting a pulled lazy binary file only evicts the local cache. The `tmp/` tree
is agent-owned and excluded from workspace synchronization.

PlayCanvas may create source and generated Assets with the same display name, for example a source
GLB plus Container/Model outputs or a font plus generated atlas files. The manifest keeps the remote
display `folder` separate from the unique local `projectionPath`. The real `file.filename` is used
for derived files while source/standalone names track `asset.name`; only collisions receive
`.__pc_<type>_<assetId>` before the extension. Source and standalone projections are writable.
Generated binary derivatives are lazy and read-only (`0o444`), while structured JSON assets
linked to a source model (such as FBX/GLB-imported materials) remain writable and bidirectional,
recording `$pcbridge.sourceAssetId` for provenance; local edits or moves on read-only binary
derivatives are quarantined under `tmp/conflicts/` before restoration.

`pcbridge.project.json` schema v3 records `origin` (`source`, `derived`, or `standalone`), advertised
and observed remote file metadata, the effective MD5, and local presence/writability/current/base
hashes. Texture variants, additional font maps, and similar build-only files are listed under
`local.resources`; they are read-only managed files beside the primary Asset projection. Agents may
read this catalog directly; the `assets` object is managed by pcbridge. Existing
schema-v1 and schema-v2 state is migrated automatically; the v1 hidden index is retained as
`.pcbridge/asset-index.v1.json` for rollback.
An empty snapshot received while indexed assets exist is ignored, and a non-empty shrinking
snapshot must repeat before files are moved to `tmp/trash/remote/`.

## Plugins

Optional features are pcbridge plugins. A pcbridge plugin is not the Chrome extension: the
extension is a fixed part of pcbridge, while plugins are packages that each user adds, enables,
disables, and removes. A plugin can contribute two kinds of code:

| Runtime | Runs in | Typical use |
| --- | --- | --- |
| `node` | The local daemon | Files, network, credentials, local applications such as Blender |
| `page.editor` / `page.launch` | The PlayCanvas Editor or Launch page | Editor UI, Editor API access, runtime inspection |

The extension itself is not extensible by plugins; it relays messages between the two sides and
hosts the management panel. Manage plugins from the extension popup **Plugins** tab or the CLI:

```bash
pcbridge plugin list                       # installed plugins, their actions, and available official plugins
pcbridge plugin add tinyapp-builder        # an official plugin shipped with pcbridge
pcbridge plugin add github:<owner>/<repo>[/<subdir>][#<ref>]
pcbridge plugin add ./my-plugin [--link]   # --link uses the directory in place for development
pcbridge plugin enable|disable|remove|update <id>
pcbridge plugin reload <id>                # re-read a plugin's files after editing them
pcbridge plugin call <id> <action> --target editor:<sceneId> --params '<json>'
```

Plugins are stored under `~/.pcbridge/plugins/`. A plugin with npm dependencies gets them from
`bun install --production` when it is added or updated. Enabling, disabling, and reloading take
effect in the daemon and in open Editor and Launch tabs without a page refresh. `plugin update`
re-fetches the plugin from the source it was added from. Plugins run with full local and page
access, so add only plugins you trust.

Use the [installed `pcbridge-plugin-authoring` skill](#agent-skills) to develop plugins. It covers
the manifest and both runtime APIs.

### Custom Tools for digital humans

From a checkout containing the plugin, run `pcbridge plugin add ./plugins/custom-tools --link`
at the repository root. The Editor bundle is included. After pulling a new revision, run
`pcbridge plugin reload custom-tools`. When the official catalog or your installed CLI package
includes it, you can also install by name with `pcbridge plugin add custom-tools`.

Open **Custom → 标品数字人自动化配置** in the scene viewport. Drop a character folder from
Assets to inspect the model, animations and facial tracks. Generation uses the current project,
branch and scene. The project must provide the Tiny Runtime scripts for the chosen workflow.
Every generated character includes ctAnimVariants. Select one Model to see collapsible settings and targets from its Base graph, starting with the intro state. Enable event overrides in the Model inspector to select individual navigation events, filter assistant commands, or bind a custom event. Open section help to compare navigation overrides with direct assistant commands and see examples. The animation panel can create transitions in both directions between all assigned clips using the default blend time.
The optional standard BlinkEyes helper uses the host Tween runtime and the first morph instance. Open the dependency panel to compare duplicate script registrations, review scene and template references, or import a trusted team runtime. Generation installs missing bundled helpers. Changes to existing scripts require a separate review.

The first **Custom** menu item, **工程依赖注入**, opens a standalone panel with separate dependency lists for character generation, animation editing and the digital human test scene. Checks are read-only. Repair installs the selected tool's missing dependencies and organizes recognized project-wide tool scripts under `Scripts/Tools/` and text backups under `Scripts/Tools/Backups/`, keeping their original asset IDs. Use **归类已有资源** to organize files when all required scripts are present.

Choose **一键注入全部更新** to review all three tools together. The count includes each shared script once. Confirm once to install missing required helpers, repair recognized registrations and update known plugin releases in place. The plugin verifies all text backups before overwriting any script. Team runtimes, custom implementations and duplicate registrations stay under separate review. Unused optional helpers are left uninstalled.

Choose **Custom → 构建数字人测试场景** to open a reusable TestScene. Select a character first or drag templates under TinyAppRoot, then use Launch to test navigation, animation blends, speech and facial morphs. Choose a project recording, a CORS-enabled audio URL or a temporary local file. Face controls preview changes live. **应用到测试角色** writes changed parameters to the selected test instance through the matching Editor on the same branch. It leaves the template unchanged.
Choose **自选** in TestScene Launch to test navigation overrides, assistant commands and custom interactions. Compare the expected action with the observed Base state and animation ID. Stop to discard temporary overrides. Building from a selected scene instance refreshes the matching test actor's animation bindings and event settings while keeping face tuning and audio.
The test camera fits visible model meshes to the available viewport and uses eye meshes or skinned head bounds for a close-up. Recheck duplicate script registrations and asset names before generating. If the model, output folder or selected conflict target changes, rescan and review the updated choices.

For **Delete and recreate**, Custom Tools checks other scenes before showing the confirmation. A blocked deletion lists the scene and matching template or state graph IDs. To update the same character, use **Keep old copy** on both assets to preserve their IDs and save backups. Changing the selection still requires confirmation.

When an in-place template update requires a new scene instance, Custom Tools waits for the template save before instantiation. It checks the instance's animation and script settings and names the first mismatched script field if validation fails.
In **动画设置**, assign clips, add custom actions and configure playback at the top. Review **动画轨道检查 · 道具残留** next, then set default and per-action transition times in **动画过渡设置** at the bottom.

To fine-tune an existing character, select its root, Model or Template and open **Custom → 数字人动画微调**. This reads existing clips, custom actions, playback rules and directional transitions. Edit a single transition at the intersection of the source row and destination column, then review and save in place. Timing, speed and loop settings affect all users of the state graph.

When syncing an instance to its template, other linked instances follow changes only for fields matching the previous template values. Each navigation switch and its target are compared together.

Generation and fine-tuning check template mappings, clip references and concurrent edits. When rebuilding TestScene from a scene instance, the plugin remaps bone references and synchronizes the mouth curves associated with the selected actions. If multiple test instances use the same template, select the intended instance in TestScene.

For an older instance missing animation bindings, use **从模板补齐** to fill the draft from matching template slots when their references can be verified. Review the draft before saving.

With custom action playback enabled, turn on **接管动作时面向相机** to smoothly face the camera during stationary actions. Walking and running keep their route heading. The option defaults to off. In TestScene, use **自选** to try it temporarily without saving the setting.

In existing projects, review the references for `ctAnimVariants` and `ctHumanTest` under **工程依赖注入**. Use **备份升级** to keep the current asset IDs, or select the matching standalone files with **导入或升级脚本…**. Identical releases are reused and duplicate registrations require review. Use the assembled TestScene script and launch again after upgrading.

The dependency panel separates updates required to build TestScene from optional animation features. Select **查看测试台更新** in the build notice to review a backup and in-place update, then retry the build without regenerating the character.

Backup verification supports redirected text downloads on self-hosted deployments. When retrying an upgrade, the plugin can reuse a matching backup in the new backup folder or the original location after verifying the full contents against the current script.

The prop check flags props that may stay visible when an action is interrupted. The check is advisory. Select individual issues and click **生成修复副本** to create separate GLB copies, then choose a verified copy manually in the animation dropdown above. Character generation never starts prop repair or switches clips automatically.

Repair verification covers the model ID and the file revisions of both the model and the repaired clip. If either file changes or the copy lacks a model revision, select the original clip, check it again and regenerate the repair before assigning the copy.
In **讲解 → 持续测试讲解循环**, one silent `explain` command starts the group. The panel shows the last four actual Base states and the number of switches. Stop to return to idle. **播放讲解** uses the same display with audio. Existing projects need the updated `ctHumanTest.js` and `ctAnimVariants.js`.
Under **角色与模型 → 修复异常表情法线**, the plugin checks GLB eye and jaw morphs for unexpected shading changes across the body. Opt in to bind a repaired model during generation, or click **单独生成副本** to save a copy under `CTMorphNormals` without changing the scene or template.
Generation enables preload on the character model, its mapped materials and their 2D textures. This keeps placeholder textures out of the first frame. For existing characters, use **角色与模型 → 首帧预加载 → 补齐预加载** and rebuild the TinyApp. Shared assets use the same preload flag across the project.
See the [Chinese user guide](plugins/custom-tools/USAGE.md) for the four tools, the [plugin README](plugins/custom-tools/README.md) for installation and the [maintenance guide](plugins/custom-tools/AGENTS.md) for development and testing.

### Local Editor frontend

For `playcanvas.com` projects, add the official `local-frontend` plugin with
`pcbridge plugin add local-frontend`. Use **Local Frontend** in the Editor toolbar to install a
published build and switch between Official and Local modes. The CLI lists the supported actions
with `pcbridge plugin info local-frontend`.

### Local TinyApp builds

For `playcanvas.com` or a user-managed S3-compatible bucket, add the official `tinyapp-builder`
plugin with `pcbridge plugin add tinyapp-builder`. Put the `PCBRIDGE_S3_*` settings in a private
`.env` at the daemon workspace root or in the mirrored project. Project values override
workspace defaults. Select a Template Asset and use **pcbridge Tiny Builder** in Attributes,
or see `pcbridge plugin info tinyapp-builder` for the `start` and `status` actions. The plugin's
[S3 configuration example](plugins/tinyapp-builder/node/builder.js) is under `ENV_EXAMPLE`.

## Self-hosted TinyApp builds

On a self-hosted Editor server with `TINYAPP_S3_*` configured, use the built-in backend workflow.
`pcbridge tinyapp status --target editor:<sceneId>` checks availability, and `pcbridge help tinyapp`
lists the build and version management commands.

```bash
pcbridge tinyapp build --target editor:<sceneId> --template <templateAssetId> --wait
```

The backend uses its own storage configuration and publishes versions at
`<projectId>/<templateAssetId>-<templateName>-v<version>/tinyapp.json`.

## Progressive help

The CLI exposes layered help so agents can load only the command surface they need:

```bash
pcbridge help
pcbridge help core
pcbridge help workspace
pcbridge help processing
pcbridge help import
pcbridge help plugin
pcbridge help target
pcbridge help entity
pcbridge help asset
pcbridge help material
pcbridge help template
pcbridge help script
pcbridge help scene
pcbridge help store
pcbridge help viewport
pcbridge help launch
pcbridge help logs
pcbridge help eval
```

Use structured commands for small, known operations that map cleanly to one Editor action. Use
`pcbridge eval` for exploratory work, custom Editor/Engine API workflows, Launch debugging, and
large multi-step scene edits where one script is clearer and faster than many CLI calls.

## Common commands

`scene list`, `scene create --name <name>`, and `scene open --id <id>` use the selected Editor
project. Opening waits for the matching scene load. `asset upload` recognizes GLB, FBX, and OBJ
files as model sources (`scene`). Script, JSON, upload, and capture paths default to the selected
project workspace. Use `--allow-external-path` only for an intentional external file.

```bash
pcbridge entity list --target editor:<sceneId> --limit 50
pcbridge entity list --target editor:<sceneId> --tag enemy --component render
pcbridge entity create --target editor:<sceneId> --json ./entity.json
pcbridge entity create-many --target editor:<sceneId> --json ./entities.json
pcbridge entity patch --target editor:<sceneId> --id <resource_id> --set position='[0,1,0]'
pcbridge entity patch-many --target editor:<sceneId> --json ./edits.json
pcbridge entity duplicate --target editor:<sceneId> --id <resource_id>
pcbridge entity reparent --target editor:<sceneId> --id <resource_id> --parent <parent_resource_id>
pcbridge entity set-material --target editor:<sceneId> --id <resource_id> --material-id <material_asset_id>
pcbridge entity add-script --target editor:<sceneId> --id <resource_id> --asset-id <script_asset_id> --attributes '{"speed":2.5}'
pcbridge entity add-script --target editor:<sceneId> --id <resource_id> --script-name sdsAudioPlayer --attributes-json ./audio-slots.json
pcbridge entity delete --target editor:<sceneId> --id <resource_id>

pcbridge asset list --target editor:<sceneId> --type script
pcbridge asset list --target editor:<sceneId> --tag generated
pcbridge asset get --target editor:<sceneId> --id <asset_id>
pcbridge asset create --target editor:<sceneId> --json ./assets.json
pcbridge asset folder ensure --target editor:<sceneId> --path "AI Agent Bridge/Demo/Textures"
pcbridge asset upload --target editor:<sceneId> --file ./texture.png --name DemoTexture --folder "AI Agent Bridge/Demo/Textures"
pcbridge asset upload-many --target editor:<sceneId> --json ./upload-manifest.json
pcbridge asset instantiate --target editor:<sceneId> --id <template_asset_id>
pcbridge asset delete --target editor:<sceneId> --id <asset_id>

pcbridge material create --target editor:<sceneId> --name DemoMaterial --folder "AI Agent Bridge/Demo/Materials" --diffuse-map <texture_asset_id>
pcbridge material patch --target editor:<sceneId> --asset-id <asset_id> --set diffuse='[1,0,0]'

pcbridge template create --target editor:<sceneId> --entity-id <resource_id> --name DemoTemplate --folder "AI Agent Bridge/Demo/Templates"
pcbridge template instantiate --target editor:<sceneId> --id <template_asset_id>
pcbridge template overrides --target editor:<sceneId> --entity-id <resource_id>
pcbridge template apply --target editor:<sceneId> --entity-id <resource_id>
pcbridge template apply-many --target editor:<sceneId> --json ./template-roots.json

pcbridge script create --target editor:<sceneId> --filename controller.js --file ./controller.js --folder "AI Agent Bridge/Demo/Scripts"
pcbridge script upsert --target editor:<sceneId> --filename controller.js --file ./controller.js --folder "AI Agent Bridge/Demo/Scripts" --parse --wait
pcbridge script set-text --target editor:<sceneId> --asset-id <asset_id> --file ./controller.js --parse --wait
pcbridge script parse --target editor:<sceneId> --asset-id <asset_id>

pcbridge scene settings get --target editor:<sceneId>
pcbridge scene settings patch --target editor:<sceneId> --set physics.gravity='[0,-9.8,0]'

pcbridge store search --target editor:<sceneId> --search vehicle --limit 20
pcbridge store get --target editor:<sceneId> --id <store_asset_id>
pcbridge store download --target editor:<sceneId> --id <store_asset_id> --name Vehicle --license-json ./license.json

pcbridge viewport capture --target editor:<sceneId> --out ./tmp/playcanvas-viewport.png
pcbridge viewport focus --target editor:<sceneId> --id <resource_id> --view perspective

pcbridge logs get --target editor:<sceneId> --limit 100
pcbridge logs get --target launch:<sceneId> --level error
pcbridge logs clear --target editor:<sceneId>
```

Use `--script-name` for ScriptTypes registered by a bundle or runtime asset and therefore lacking a
standalone script asset id. Script update commands with `--parse --wait` verify the uploaded text,
stable file metadata, and parsed attributes before returning. This completion check covers the
remote asset and current Editor observer, not a later workspace mirror sync.

Template apply commands invoke the Editor's existing `templates:apply` action. When overrides exist,
completion requires its pipeline callback plus two zero-override observations. A returned `verified`
value only confirms the current Editor observer; it does not confirm persistence across an Editor
reload. Editor entity patches are durable: restore preview-only enabled/visibility changes before
applying a Template. `apply-many` accepts
`{"entityIds":["root-a","root-b"]}` (or an array of ids or `{ "entityId": "..." }` items), validates
its manifest first, and applies roots serially.

For task-sized installs, keep upload manifests next to the generated files. Relative `file` paths are resolved from the manifest location:

```json
{
  "assets": [
    {
      "key": "player",
      "file": "final/player.png",
      "name": "DemoPlayer",
      "folder": "AI Agent Bridge/Demo/Textures"
    }
  ]
}
```

Use `eval --args-json` when a large Editor script needs local configuration without embedding JSON into source:

```bash
pcbridge eval --target editor:<sceneId> --file ./install-scene.js --args-json ./install-args.json
```

## Texture + material + script workflow

```bash
pcbridge asset folder ensure --target editor:<sceneId> --path "AI Agent Bridge/Texture Box/Textures"
pcbridge asset upload --target editor:<sceneId> --file ./cat.png --name CatTexture --folder "AI Agent Bridge/Texture Box/Textures"

pcbridge material create --target editor:<sceneId> --name CatMaterial --folder "AI Agent Bridge/Texture Box/Materials" --diffuse-map <texture_asset_id>

pcbridge script create --target editor:<sceneId> --filename jumpingBox.js --file ./jumpingBox.js --folder "AI Agent Bridge/Texture Box/Scripts"

pcbridge entity create --target editor:<sceneId> --json ./box.json
pcbridge entity set-material --target editor:<sceneId> --id <box_resource_id> --material-id <material_asset_id>
pcbridge entity add-script --target editor:<sceneId> --id <box_resource_id> --asset-id <script_asset_id> --attributes '{"height":0.5,"speed":2.4}'
```

## Target selection

```bash
pcbridge targets
pcbridge eval --target current --code "return location.href"
pcbridge eval --target tab:123 --code "return location.href"
pcbridge eval --target scene:987654 --code "return location.href"
pcbridge eval --target project:123456 --code "return location.href"
pcbridge launch diagnose --target launch:987654
pcbridge launch wait-ready --target launch:987654 --focus --timeout-ms 30000
pcbridge eval --target launch:987654 --code "return { runtimeCreated: !!runtimeApp, rootChildCount: runtimeApp?.root?.children?.length ?? 0 }"
pcbridge viewport capture --target launch:987654 --out ./tmp/launch.png
pcbridge logs get --target launch:987654 --limit 100
```

`current` means the most recently seen ready PlayCanvas target. If both the Editor and Launch page
are open for the same scene, use `tab:<id>`, `editor:<sceneId>`, or `launch:<sceneId>` to avoid
ambiguity. Editor-only structured commands require an Editor target; `eval`, `viewport capture`,
and `logs` also work on Launch targets.

Launch readiness is a best-effort heuristic, not an Engine lifecycle event. `lifecycleReady`
requires a runtime app with its own graphics canvas/context, an attached scene root, and at least
one completed frame, with no recognized splash. Target `ready` additionally requires the tab to be
visible, so use `launch wait-ready --focus` for a hidden Launch tab. `scriptTypeCount` is diagnostic
only and does not prove every ScriptType has registered. Eval receives a compatibility-resolved
`runtimeApp` binding for Engine V1 and V2.

`viewport capture` records the current canvas; it does not resize Chrome or emulate a mobile DPR.
PNG can preserve transparency; the default `--max-width 1200` can downscale output. Eval output is bounded; use a
leaf projection first, then bounded `--max-depth`, `--max-items`, or `--max-keys` if needed.

## Agent skills

`pcbridge install-skill` installs `playcanvas-agent-bridge-cli/SKILL.md`,
`pcbridge-plugin-authoring/SKILL.md`, and `tiny-ar-demo-testing/SKILL.md` under `~/.agents/skills/`. To install in the current project,
run this from its root.

```bash
pcbridge install-skill --path .agents/skills
```

Use `pcbridge install-skill --agent claude` for Claude Code's `~/.claude/skills/`. To install for
one Claude Code project, run `pcbridge install-skill --agent claude --path .claude/skills` from
that project's root. `--path` takes a parent directory. Relative paths resolve from the current
directory, and reinstalling replaces pcbridge's skill files there.

Compatibility options for existing scripts include `--agent codex` (`$CODEX_HOME/skills` or
`~/.codex/skills`), `--agent cursor` (`~/.cursor/rules/*.mdc`), `--agent windsurf`
(`~/.windsurf/rules/*.md`), and `--agent all` (all four agent-specific locations, without `--path`).

The extension popup shows daemon and current-tab connectivity, project/scene/branch identity,
workspace path and sync counts, conflicts, site access, and the **Plugins** management tab. Red
means disconnected or conflicted, yellow means initializing/syncing/local attention, and green
means ready/synced. It reports the extension version separately from the daemon version.

## Security model

This is a local trusted developer tool. It executes JavaScript inside PlayCanvas Editor and Launch pages that you already have open.

Safeguards:

- daemon binds only to `127.0.0.1`;
- when the optional `local-frontend` plugin is enabled, its static listener binds only to
  `127.0.0.1`, validates the Host header, and serves only files under the active verified release;
- CLI, daemon, and extension share a local session token;
- extension matches only PlayCanvas Editor and Launch URLs;
- CLI output uses compact JSON envelopes;
- structured write commands require explicit IDs or JSON files.

## Development

```bash
bun install
bun run build
bun dist/cli.js doctor
```

Use `bun` for one-off TypeScript scripts if you add them.

In the parent PlayCanvas workspace, `bun run pcbridge <command>` defaults to `pcbridge-workspace/`
at the repository root. `bun run dev` starts the daemon from source and stops it on exit.

## Publishing to npm (maintainers)

Publishing uses npm Trusted Publishing through `.github/workflows/npm-publish.yml`; the GitHub
repository does not need an `NPM_TOKEN` secret.

1. Update the same stable version in `package.json`, `src/config.ts`, and
   `extension/manifest.json`.
2. Run `bun run test`, commit the release to `main`, and push `main`.
3. Create and push the matching tag, for example:

```bash
git tag v<version>
git push origin v<version>
```

The workflow rejects tags that do not match the package version or whose commit is not on `main`.
Configure the npm package's Trusted Publisher with GitHub user `Q-My99`, repository
`playcanvas-agent-bridge-cli`, and workflow filename `npm-publish.yml` before pushing the tag.

## Self-hosted sites and local asset processing

The extension automatically recognizes official PlayCanvas, `pc-editor.sightp.com`, `pc-launch.sightp.com`, `localhost` and `127.0.0.1` Editor/Launch pages on any port. For another hostname, use **Enable on this site** in the popup, grant Chrome permission, then refresh. Editor and Launch hosts need separate grants. Disabling or revoking a site closes existing connections. Self-hosted pages never inherit the official frontend-switch preference.

Local conversion is opt-in and self-hosted only. Install a **trusted** versioned asset-tools manifest and its precompiled archive (macOS arm64 validated; no public release published yet):

```sh
pcbridge processing install /path/to/release.json
pcbridge processing enable --memory-mb 1024 --timeout-ms 600000
pcbridge processing status --target editor:<sceneId>
pcbridge import submit --asset <id> --kind model --json options.json --target editor:<sceneId>
pcbridge import list --target editor:<sceneId>
pcbridge import wait --job <id> --sync-workspace --target editor:<sceneId>
pcbridge import status --job <id> --target editor:<sceneId>
pcbridge import cancel --job <id> --target editor:<sceneId>
pcbridge import retry --job <id> --target editor:<sceneId>
pcbridge processing disable
```

For textures use `--kind texture` with options such as `{"formats":["dxt","etc2"],"mipmaps":true}`. Existing asset uploads and Editor UI use the same server jobs. Browser-owned authentication, leases and object-store URLs never reach the CLI. `complete` means server publication; `--sync-workspace` separately waits for metadata synchronization, retaining lazy binary downloads. Missing/disabled/busy tools fall back to the server worker.

Processing uses one fixed subprocess, a 1 GiB conversion budget, 256 KiB sequential chunks and project `tmp/processing/` scratch files. A ten-minute conversion timeout and ninety-second abandoned-transfer timeout bound execution. This is not an OS memory sandbox. Tool/recipe/platform checks are independent of bridge connectivity. Server caches remain trusted; client output does not populate the server converter cache. Persistent local result caching is not implemented.

After upgrading extension sources, regenerate with `pcbridge install-extension --no-open`, reload the unpacked extension in Chrome, refresh Editor/Launch and restart an older daemon while retaining its workspace path. Official and self-hosted projects must use separate workspaces and explicit targets; project IDs are not namespaced across sites. Fresh self-hosted resource datasets use MD5; no legacy SHA-256 resource migration is provided.
