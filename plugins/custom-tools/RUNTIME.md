# 微信小程序数字人口型 · 接入与测试

## 适用范围

本文的口型驱动说明适用于 A 流程中的混合或纯代码模式，以及 B 流程中具有 jawOpen 的手 K 角色。B 流程的无 jawOpen 角色不挂载 ctMouthDriver。若已有贴图切换脚本，仍需检查其自身的加载条件、帧序和停止事件。

## 在 Inspector 中配置事件

选中数字人的 Model，展开 Script → ctAnimVariants。鼠标停在字段名上可以查看说明。点击「启用事件覆盖」显示接收来源与各导航动作。每项导航有独立的开关和目标，关闭该项后会收起目标并保留数值。动作名采用 Anim 的 Base 层状态名，区分大小写，不填资源 ID 或文件名。

- **只接管等待**　开启总开关，关闭「接收助手动作」，仅勾选「接管等待」。等待目标填 `idle` 可轮换待机组，填 `idle_2` 可指定某一段。目标必须已经绑定。导航等待消息与紧随其后的助手 idle 指令只选择一次。
- **只接管点位讲解**　关闭六项导航接管，开启「接收助手动作」与「助手控制器」，关闭全局和本模型动作消息。「只接收这些动作」填 `explain`，讲解指令目标留空。如果希望仅由业务指令驱动，请同时关闭独立的「语音自动讲解」。
- **给单个角色发业务事件**　开启「接收自定义事件」和「仅监听本模型」，业务事件名填 `guide:wave`，目标填写已绑定的动作，例如 `explain`。业务代码调用 `model.fire('guide:wave')` 即可。取消「仅监听本模型」后，改用 `app.fire('guide:wave')` 广播。
- **保留原动作**　关闭覆盖表示放行原助手。原控制器发出的指令仍可能触发动画。动作筛选只影响助手消息，不影响单独开启的导航、自定义事件或语音联动。
- **动作选择**　启用 Custom Tools 后单选 Model，点击分区标题可折叠。目标下拉从本模型 Base 层的已绑定状态读取，首项为入场 start。系统节点不参与选择。切换状态机后，已失效的旧值会标注「未绑定」，请重新选择。「只接收这些动作」可多选，留空接收全部。分组数据 rulesV1 由生成器维护，Inspector 中隐藏。重新生成时以本次配置为准。

### 导航动作和助手指令怎么选

在 Inspector 中，分区标题旁会显示接管数量、消息来源或动作筛选范围。点「说明」可查看调用示例。悬停字段名可查看该选项的作用和关闭后的行为。查看说明不会修改配置。

| 你想改变的表现 | 从哪里配置 | 例子 |
| --- | --- | --- |
| 等待游客、行走、到达等导航行为 | 导航动作 | `navigator_wait` 触发的等待动作 |
| 点位代码主动要求播放某个动作 | 助手指令 | `controller.fire("assistant_playAnim", "explain")` |
| 向所有打开全局接收的角色发指令 | 助手指令 → 全局动作消息 | `app.fire("assistant_playAnim", "idle")` |
| 单独控制一个角色 | 助手指令 → 本模型动作消息 | `model.fire("assistant_playAnim", "wave")` |
| 业务仅发送语音，未发送动作 | 语音联动 | 播放 `assistant_say` 对应音槽时自动讲解 |

#### 同一条 idle 指令，为什么结果可能不同

导航先发 `navigator_wait`，紧接着控制器在同一帧发出配套的 `idle`。这两个通知合并处理。开启「接管等待」时，下一帧播放指定目标。关闭时把配套动作交给原助手，助手筛选不会再接管这一次。新的动作请求或控制器切换可以取消尚未播放的等待动作。

假设总开关已开启，等待目标为已绑定的 `idle_2`，控制器来源允许接收 `idle`。下表的“业务单独发送”指没有配套导航通知时的控制器指令。

| 接管等待 | 接收助手动作 | 导航等待 | 业务单独发送 idle |
| --- | --- | --- | --- |
| 开 | 开 | 指定的 idle_2 | 待机组轮换 |
| 开 | 关 | 指定的 idle_2 | 原助手 idle |
| 关 | 开 | 原助手 idle | 待机组轮换 |
| 关 | 关 | 原助手 idle | 原助手 idle |

若只有一段待机动画，轮换和原助手的结果可能相同。动作筛选按指令名判断，选 `idle` 就能调用整个待机组。未选的控制器指令由原助手处理，额外的全局或模型消息则被忽略。

### 字段说明

下表列出脚本声明的初始值。生成器会根据动画组、事件覆盖模式和已选目标填写实际值。以当前实例显示的值为准。


| 字段 | 初始值 | 作用 |
| --- | --- | --- |
| 启用事件覆盖 (`overrideEnabled`) | 开启 | 开启后可分别接管导航状态、助手指令和自定义事件。<br>关闭后继续由原助手播放。语音自动讲解和手动点播仍可用。 |
| 随机不连播 (`randomize`) | 关闭 | 同组有多个动作时，每次指令选一段。开启后随机选择并避开上一段，关闭后按组内顺序轮换。<br>指定 idle_2 等具体变体时只播该段。片段是否循环由状态机决定。 |
| 接管入场 (`receiveStart`) | 开启 | 开始导航时收到 navigator_start，下一帧播放入场目标。<br>关闭后沿用导航原行为。角色首次加载时的入场仍由状态机入口决定。 |
| 入场目标 (`targetStart`) | 留空 | 默认入场动作是 start。选 start 可按组轮换，选 start_1 可固定播一段。<br>留空沿用生成配置。修改这里不会改变状态机的初始状态。 |
| 接管等待 (`receiveWait`) | 开启 | 等待游客时收到 navigator_wait，同帧配套的 idle 只处理一次，下一帧播放等待目标。<br>关闭后放行原来的 idle。业务单独发送 idle 时仍按「助手指令」处理。 |
| 等待目标 (`targetWait`) | 留空 | 选 idle 可轮换待机组，选 idle_2 固定播放该段，也可指定已绑定的 wave。<br>只影响导航等待。留空沿用生成配置，目标失效时放行原动作。 |
| 接管行走 (`receiveWalk`) | 开启 | 开始行走时收到 navigator_walk，下一帧播放行走目标。同帧配套的 walk 只处理一次。<br>关闭后沿用原行走动画。该开关不改变移动速度或朝向。 |
| 行走目标 (`targetWalk`) | 留空 | 默认行走动作是 walk。选主状态按组轮换，选 walk_1 固定播放。<br>留空沿用生成配置。请选择与实际移动速度匹配的动作。 |
| 接管跑步 (`receiveRun`) | 开启 | 开始跑步时收到 navigator_run，下一帧播放跑步目标。同帧配套的 run 只处理一次。<br>关闭后沿用原跑步动画。该开关不改变移动速度或朝向。 |
| 跑步目标 (`targetRun`) | 留空 | 默认跑步动作是 run。选主状态按组轮换，选 run_1 固定播放。<br>留空沿用生成配置。请选择与实际移动速度匹配的动作。 |
| 接管到达 (`receiveStop`) | 开启 | 到达点位时收到 navigator_stop，下一帧播放到达目标。同帧配套的 stop 只处理一次。<br>关闭后沿用原到达动画。随后发来的 explain 指令可取消尚未播放的到达动作。 |
| 到达目标 (`targetStop`) | 留空 | 默认到达动作是 stop，可换成已绑定的庆祝或指引动作。<br>这里设置到达点位时的动作。讲解开始后播放什么，请设置「讲解指令目标」。 |
| 接管导航结束 (`receiveOver`) | 开启 | 整条路线结束时收到 navigator_over，下一帧播放导航结束目标。<br>可与单个点位的「接管到达」分别设置。关闭后沿用原导航行为。 |
| 导航结束目标 (`targetOver`) | 留空 | 默认结束动作是 stop，可改成已绑定的告别动作，如 wave。<br>仅在路线结束时使用。留空沿用生成配置，不影响中途到达点位。 |
| 接收助手动作 (`receiveAssistant`) | 开启 | 处理 assistant_playAnim 携带的动作名。可同时选择控制器、全局和本模型三个来源。<br>关闭后原控制器照常播放，额外的全局和模型消息不再监听。导航接管独立生效。 |
| 助手控制器 (`listenController`) | 开启 | 接收当前控制器转发的动作和直接调用的 sdsAssistant.playAnim。原有点位讲解通常用这一项。<br>示例  controller.fire("assistant_playAnim", "explain")<br>关闭后普通指令交给原助手，已接管的导航配套指令仍按导航设置处理。 |
| 全局动作消息 (`listenApp`) | 开启 | 接收全局广播，同一 app 中开启此项的多个数字人都可能响应。<br>示例  app.fire("assistant_playAnim", "idle")<br>需要单独控制角色时，建议关闭此项，使用「本模型动作消息」。 |
| 本模型动作消息 (`listenEntity`) | 开启 | 只接收挂载此脚本的 Model 实体发出的助手消息。父节点不会自动转发。<br>示例  model.fire("assistant_playAnim", "explain")<br>适合让多个数字人分别播放不同动作。 |
| 只接收这些动作 (`assistantActions`) | 留空 | 按收到的动作名筛选，区分大小写。全部取消勾选表示接收全部动作。<br>选择 idle、explain 即可轮换这两组，无需逐个勾选变体。<br>未选的控制器指令交给原助手，全局和模型消息忽略。筛选不影响导航、业务事件或语音联动。 |
| 讲解指令目标 (`explainTarget`) | 留空 | 仅重映射 assistant_playAnim 的 explain 指令。留空沿用 explain 组，选 explain_2 固定播放该段。<br>须允许接收 explain。此项不切换音频，也不改变「语音自动讲解」使用的动作。 |
| 接收自定义事件 (`customEnabled`) | 关闭 | 把一条业务消息绑定到指定动作。收到消息立即播放，忽略消息参数。<br>关闭后移除此监听，不影响导航事件和助手指令。 |
| 业务事件名 (`customEvent`) | 留空 | 填写自定义消息名，如 guide:wave。大小写须一致，留空不监听。<br>请避开 navigator_ 和 assistant_ 开头的内置消息。 |
| 仅监听本模型 (`customEntity`) | 开启 | 开启时只监听当前 Model，可调用 model.fire("guide:wave")。<br>关闭时改为监听 app.fire("guide:wave")，多个角色都可能响应。 |
| 业务事件目标 (`customTarget`) | 留空 | 收到业务事件后播放该动作。选主状态按组轮换，选 idle_1 等变体固定播放。<br>留空或目标未绑定时不播放。助手的动作筛选不影响此项。 |
| 语音自动讲解 (`autoExplain`) | 关闭 | 独立监听语音。待机时有声音就切到 explain，停音后回到 idle，只退出自己触发的讲解。<br>业务只发送 assistant_say 时可开启。若已主动发送 explain 和 idle，建议关闭以免重复驱动。 |
| 监听音槽 (`speechSlot`) | assistant | 填写 sdsAudioPlayer 里的音槽名，留空使用 assistant。<br>外部播放器不会触发此联动，可由业务在语音开始和结束时分别发送 explain 与 idle。 |
| 停音等待（秒） (`releaseDelay`) | 0.12 | 停音后等待多久再回待机，单位为秒。默认 0.12 秒，可避免连续短句之间反复切换。<br>填 0 会在停音时立即退出讲解。暂停播放时不等待。 |

## 动画事件与脚本调用

模板的 Model 节点在 sdsAssistant 之后挂载 ctAnimVariants。宿主应加载随包脚本。脚本读取模板属性 rulesV1，按状态名查找 Base 层的动画。没有配置时可从已有的 Base:idle、Base:idle_1 等绑定识别标准组。状态名区分大小写。

```javascript
const ctrl = model.script.ctAnimVariants;
const names = ctrl.getNames('idle'); // ['idle', 'idle_1', 'idle_2']
ctrl.playGroup('idle');              // 每次请求选择一段
// 也可以在需要时单独点播
ctrl.playExact('idle_2');
ctrl.overrideEnabled = false;        // 沿用助手默认行为
```

常规动作由 anim.setTrigger(name, true) 触发，过渡时间取自生成的状态机。有指向独立入场动作的过渡时，生成器也会添加 start Trigger。没有该 Trigger 时，重新点播入场使用 Base 层 transition。原有 controller.fire('assistant_playAnim', 'idle') 与 sdsAssistant.playAnim('idle') 均可继续使用。直接调用 anim.setTrigger('idle') 只会指定主动画，不会轮换。

| app 事件 | 默认映射 |
| --- | --- |
| navigator_start | start |
| navigator_wait | idle |
| navigator_walk / navigator_run | walk / run |
| navigator_stop / navigator_over | stop |
| navigator_beforeStart / navigator_reset | 清除待执行请求 |
| navigator_move | 保留原位置与朝向控制 |

已映射的导航事件延后一帧执行。同帧配套的 assistant_playAnim 合并为一次。新动作、换控制器、禁用与销毁会取消待执行请求。脚本只代理本实例的 playAnim，禁用后恢复。app 事件是广播，多角色独立点播建议通过各自的 controller 或 Model 脚本。显式调用 playExact 会取消待播的导航动作。

## B 流程自动讲解

新生成的模板始终挂载 ctAnimVariants。关闭事件覆盖时仍可显式调用 playExact 或 playGroup。单动作默认沿用 sdsAssistant 的事件处理。勾选「播放语音时自动讲解」后，ctAnimVariants 独立监听所选音槽（默认 assistant），识别整组待机和讲解，停音后默认等待 0.12 秒再退出自己触发的讲解。已有模板可继续使用原 ctExplainOnSpeech，重新生成时合并到 ctAnimVariants，避免重复监听。

确认宿主加载 gamescript.js 后，单独调用 sdsAssistant.say 验证。检查 entity.audioPlayer.getSlot('assistant').isPlaying 与 entity.anim.baseLayer.activeState 的变化。如果语音由外部音频组件播放，请由业务侧发送 assistant_playAnim 控制讲解和待机。

## 先确认宿主能力

本版针对 PlayCanvas 2.21.2 和工程内 Tiny Runtime 0.10.6。微信宿主需能通过 TinyLoader 的 loadScriptFromString 入口，在实例化模板前加载 Tiny Builder 输出的 gamescript.js，并让脚本访问当前 pc 和 app。旧版 TinyLoader 在没有此回调时可能只输出警告，继续实例化角色。仅看到模型或听到声音不能证明新驱动已启用。

1. 先在测试宿主检查已初始化的 TinyLoader 实例是否有可用的 loadScriptFromString 函数。使用宿主已有的脚本加载实现。若没有此能力，请使用 v1.2 兼容路径。不要仅为消除插件提示而勾选通过。
2. 在 Assets 中解析 ctMouthDriver.js。插件检查 mouthDriveMode 和 profileV1 两个字符串属性，缺少任一属性都会阻止使用三种新模式。安装按钮只处理驱动，不更改公共 tiny-runtime.umd.js。
3. 用当前项目的测试角色在目标宿主确认 Model 节点上的 entity.script.ctMouthDriver.bound 为 true，entity.script.sdsAssistant.lipSync 正是该驱动，并且没有挂载 sdsLipSync。确认后才在配置面板勾选宿主兼容。插件无法从 Editor 直接读取另一台微信设备的加载状态。
4. 首次生成请使用新模板名。检查 tinyapp.json 中有 scriptUrl，Model 的脚本顺序为 sdsAudioPlayer、sdsAssistant、ctMouthDriver。不要给这些模板再加一个口型脚本。只要没重新生成与部署，旧模板不受影响。

## 三种工作方式

| 策略 | 说话时 | 无声时 |
| --- | --- | --- |
| hybrid 混合 | 采样该动作的美术曲线。没有有效曲线时优先选 explain、编号讲解，再选首段有效开合，仍然没有时可启用代码补偿 | 以配置的收嘴时间归零 |
| code 纯代码 | 优先取单通道 mouthCurve，其次取已有表情数据的张嘴值；可选读取宿主频谱，最后使用简单周期补偿 | 以配置的收嘴时间归零 |
| animation 纯动画 | 按原动作关键帧表演，音频队列继续工作 | 原动画仍可张嘴；如需停止讲解，业务侧切换到 idle |

每个动作可覆盖默认模式。混合曲线以语音开始时刻为起点循环，暂停期间时钟冻结。语音中间的静音需要显式活动系数或预计算包络；不提供时只按播放状态控制启停，不推测音节。脚本不主动切换身体动作。

原始动画保留在 Template。对程序参与的模式，驱动在 postUpdate 中只写 jawOpen。纯动画播放时不覆写带关键帧的权重。切入完全无嘴部轨道的纯动画动作时，会释放上一模式遗留的非零权重。眨眼、其他表情、裙摆仍归原动画控制。

## 音频接口

继续使用当前 Model 节点的 sdsAssistant.say。该驱动适配 0.10.6 的助手播放队列和 assistant 音频槽，不修改全局原型。每个角色的队列独立。其他宿主版本需重新检验助手的 _useLipSync、lipSync、_morphInstance 和播放槽的行为。

```js
const assistant = entity.script.sdsAssistant;
await assistant.say([{
  audioUrl: voiceUrl,
  // 可选，按整段音频等间隔采样，数值为 0 到 1
  mouthCurve: [0, 0.8, 0.2, 0.55, 0],
  voiceActivity: [1, 1, 0, 1, 1]
}]);
```

- mouthCurve 可用在纯代码或混合缺曲线时。兼容 audioUrl + blendShape 的 52、116 或 1 通道帧，分别读取索引 17、73、0。已有 tts + bs 输入仍由 Tiny Runtime 解析。新业务建议直接提供归一化单通道数据。
- voiceActivity 用于抑制静音段和缩放幅度。也可按需调用 entity.fire('ct:voiceActivity', 0.5)，在停顿时传 0，恢复时传 1。若两种方式并用，系数相乘。
- 需要暂停和恢复时使用 entity.audioPlayer.pause('assistant') 和 entity.audioPlayer.play('assistant')。调用 entity.script.ctMouthDriver.stop() 结束当前语音，后续队列仍由助手调度。
- 勾选可选频谱后，宿主可以通过 entity.fire('ct:analyser', analyserNode) 提供接在同一音源上的节点。仅在代码路径且无可用预计算输入时以最高 20 Hz 读取前 64 个频点。驱动不创建音频上下文或第二路播放。未接入时无需启用该选项。
- profileV1 将模式、动作策略与去重后的曲线写入模板脚本属性。单通道曲线每个采样值为 1 字节，使用 Base64 保存。20 Hz 下猫多哩 6.4 秒的口型为 129 个原始采样字节，JSON 和编码另有开销。完整动画仍在包内，不能将此数字当成整个包的压缩率。

## 真机采样

[采样脚本](./examples/device-probe.cjs) 仅供内测。将其复制到测试工程后再引用。在发起加载前创建采样器，在模型完成初始化后调用 attach。用相同手机、音频、动作顺序和画质，在每种模式下测试冷启动及连续讲解，至少重复三轮。先不启用频谱，单独评估开启频谱时的结果。

```js
const beginProbe = require('./device-probe.cjs');
const probe = beginProbe(app, { now: () => Date.now() });
// 通过现有宿主加载 TinyApp，取当前角色的 Model 节点
probe.attach(entity);
// 完成同一组测试后恢复原来的 postUpdate
const result = probe.finish();
console.log(result);
```

建议传入宿主提供的高精度毫秒计时器和可选 readMemory 函数。毫秒级时钟下单帧脚本时间可能为 0。firstReadyFrameMs 是资源就绪后的第一个 frameend，不代表屏幕实际显示时间。脚本计时只统计驱动 postUpdate 的墙钟时间，不包含全部引擎、其他脚本、音频或 GPU。内存、CPU 和长时间发热需配合真机性能工具核对。采样不上传数据。

验收包含语音启停、短暂停顿、打断、连续说话、走跑切换和纯动画无声表演。
