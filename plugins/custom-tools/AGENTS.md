# Custom Tools 维护约定

本文件补充仓库根目录的 `AGENTS.md`，适用于 `plugins/custom-tools/`。下文源码路径相对本目录，命令在仓库根目录执行。使用步骤写入 [USAGE.md](USAGE.md)，安装与功能说明见 [README.md](README.md)，宿主接口见 [RUNTIME.md](RUNTIME.md)，美术资产规范见 [ART_GUIDE.md](ART_GUIDE.md)。

## 改动入口

| 范围 | 优先查看 |
| --- | --- |
| Custom 菜单、面板、生命周期 | `src/editor.js`、`src/view.js`、`src/panel.css` |
| 依赖检测、注入、备份与归类 | `src/dependency-*.js`、`src/script-index.js`、`src/script-service.js`、`src/tool-folders.js` |
| 生成、同名冲突、回读 | `src/core.js`、`src/bridge.js`、`src/conflicts.js`、`src/update.js`、`src/verify.js` |
| 动画微调、状态机、道具残留 | `src/tune-*`、`src/motion-graph.js`、`src/transitions.js`、`src/prop-*.js` |
| 动作映射、Inspector、实际播放 | `src/variants.js`、`src/anim-inspector.js`、`runtime/ctAnimVariants.js` |
| 测试场景、取景、面部调参 | `src/test-scene.js`、`src/lab.*`、`runtime/ctHumanTest.js` 及其装配片段 |

- `page/editor.js` 是必须随源码提交的浏览器产物，只通过 `bun run build:custom-tools` 生成。`page/launch.js` 是独立入口。测试台的可部署源码是 `src/test-scene.js` 导出的 `labSource`，禁止把含占位符的模板或片段单独注入工程。
- 页面插件负责 Editor 与 Launch 交互，运行脚本不能依赖编辑器全局对象。面部回写沿用 `page/launch.js` → `node/index.js` → `src/write-face.js`，核对服务、工程、分支、场景和唯一目标，仅更新指定测试实例。卸载时释放事件、观察器及挂载的 UI。

## 兼容与写入

- 检测和取消预览保持只读。按注册名、源码及属性识别依赖，不能仅凭文件名覆盖。新增属性时同步注册声明、默认值、校验、Inspector 和运行逻辑，并测试缺少新属性的旧工程。不要硬编码工程 ID、资源 ID 或角色路径。
- 全部更新按注册名去重，分区补齐只处理本工具所需依赖。仅对可确认来源的内置脚本自动升级。团队运行库、项目定制版、重复注册及未知版本保留单独核对。历史版本哈希应来自核实过的发行文件。
- 写入前复核当前工程、分支、场景、权限、脚本版本与引用。全部旧源码的 TXT 备份回读一致后，再保留原 ID 升级。脚本归入 `Scripts/Tools/`，备份归入其 `Backups/`。回滚不得覆盖并发编辑，未能恢复时报告相关资源 ID。
- 微调应保留自定义动作、未修改的过渡、实例覆盖及手 K 口型。区分模板实体映射和场景实体 ID，写后核对动画、脚本属性和实体引用。道具轨道修复由用户选择，保留原动画，检测提示不阻断生成。

## 验证与交付

先为改动补充并运行对应回归测试，再按影响范围验证。以修改依赖注入为例，以下命令均在仓库根目录执行。

```sh
bun test ./test/custom-tools/dependencies.test.js
bun run build:custom-tools
bun test --isolate ./test/custom-tools
bun run check
bun run test
```

- `bun run test` 会构建 CLI 并运行全量测试。`test/plugin-custom-tools.test.mjs` 从 `dist/` 导入插件宿主，单独运行该测试前先执行 `bun run build`。
- 涉及界面时，Windows 上可用装有 Microsoft Edge Tools 的 VS Code 运行 `./test/custom-tools/edge.ps1`。区分模拟工程、真实 Editor、Launch 和微信真机的验证结果。真实工程测试使用任务专属临时资源并清理，插件重载前注意未保存的面板草稿。
- 仅在明确要求升级插件时同步本目录 `pcbridge-plugin.json`、`package.json`、`README.md` 和 `USAGE.md` 的版本。用 `bun install --lockfile-only` 更新根 `bun.lock`，核查并排除其他工作区的无关变更。用 `bun run plugins:sync` 生成 `plugins/index.json`，再运行 `bun run check:version`。另行核对插件包与锁文件版本，目录校验未覆盖这两处。
- 仅升级插件时保留 CLI 和浏览器扩展版本。用户可见行为有变时同步根目录中英文 README 和相关插件文档。提交前检查构建产物、锁文件和无关差异。提交 PR 不包含打标签、发布 npm 包或创建 GitHub Release。
