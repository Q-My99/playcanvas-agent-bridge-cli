# 微信小程序数字人口型 · 接入与测试

## 适用范围

本文的口型驱动说明适用于 A 流程中的混合或纯代码模式，以及 B 流程中具有 jawOpen 的手 K 角色。B 流程的无 jawOpen 角色不挂载 ctMouthDriver。若已有贴图切换脚本，仍需检查其自身的加载条件、帧序和停止事件。

## 在 Inspector 中配置事件

选中数字人的 Model，展开 Script → ctAnimVariants。鼠标停在字段名上可以查看说明。点击「自定义动作播放」显示接收来源与各导航动作。每项导航有独立的开关和目标，关闭该项后会收起目标并保留数值。动作名采用 Anim 的 Base 层状态名，区分大小写，不填资源 ID 或文件名。

- **只更换等待动作**　开启总开关，关闭「自定义点播动作」，仅勾选「自选等待动作」。等游客时播放填 `idle` 可轮换待机组，填 `idle_2` 可指定某一段。目标必须已经绑定。导航等待消息与紧随其后的助手 idle 指令只选择一次。
- **只更换点位讲解动作**　关闭六项导航接管，开启「自定义点播动作」与「导览助手点播」，取消勾选「全场统一点播」和「单独点播本角色」。「哪些动作可替换」填 `explain`，点播讲解时播放留空。如果希望仅由业务指令驱动，请同时关闭独立的「有语音时自动讲解」。
- **给单个角色发互动通知**　开启「启用互动动作」和「只收本角色的通知」，互动名称填 `guide:wave`，目标填写已绑定的动作，例如 `explain`。业务代码调用 `model.fire('guide:wave')` 即可。取消「只收本角色的通知」后，改用 `app.fire('guide:wave')` 广播。
- **保留原动作**　关闭覆盖表示放行原助手。原控制器发出的指令仍可能触发动画。动作筛选只影响助手消息，不影响单独开启的导航、自定义事件或语音联动。
- **动作选择**　启用 Custom Tools 后单选 Model，点击分区标题可折叠。目标下拉从本模型 Base 层的已绑定状态读取，首项为入场 start。系统节点不参与选择。切换状态机后，已失效的旧值会标注「未绑定」，请重新选择。「哪些动作可替换」可多选，留空接收全部。分组数据 rulesV1 由生成器维护，Inspector 中隐藏。重新生成时以本次配置为准。

### 导航动作和动作点播怎么选

在 Inspector 中，分区标题旁会显示接管数量、消息来源或动作筛选范围。点「说明」可查看调用示例。悬停字段名可查看该选项的作用和关闭后的行为。查看说明不会修改配置。

| 你想改变的表现 | 从哪里配置 | 例子 |
| --- | --- | --- |
| 等待游客、行走、到达等导航行为 | 导航动作 | `navigator_wait` 触发的等待动作 |
| 点位代码主动要求播放某个动作 | 动作点播 | `controller.fire("assistant_playAnim", "explain")` |
| 向所有打开全局接收的角色发指令 | 动作点播 → 全场统一点播 | `app.fire("assistant_playAnim", "idle")` |
| 单独控制一个角色 | 动作点播 → 单独点播本角色 | `model.fire("assistant_playAnim", "wave")` |
| 业务仅发送语音，未发送动作 | 语音联动 | 播放 `assistant_say` 对应音槽时自动讲解 |

#### 同一条 idle 指令，为什么结果可能不同

导航先发 `navigator_wait`，紧接着控制器在同一帧发出配套的 `idle`。这两个通知合并处理。开启「自选等待动作」时，下一帧播放指定目标。关闭时把配套动作交给原助手，助手筛选不会再接管这一次。新的动作请求或控制器切换可以取消尚未播放的等待动作。

假设总开关已开启，等游客时播放为已绑定的 `idle_2`，控制器来源允许接收 `idle`。下表的“业务单独发送”指没有配套导航通知时的控制器指令。

| 自选等待动作 | 自定义点播动作 | 导航等待 | 业务单独发送 idle |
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
| 自定义动作播放 (`overrideEnabled`) | 开启 | 开启后可以选择导航、点播和互动时播放的动作。关闭后沿用角色原来的动作，语音联动仍然有效。 |
| 接管动作时面向相机 (`faceCamera`) | 关闭 | 仅在开启自定义动作播放后生效。接管站定动作时让角色根节点沿水平面平滑转向相机，保留 Model 的朝向校正。走跑、控制器切换和外部转向优先。 |
| 随机换动作 (`randomize`) | 关闭 | 同一组有多段动画时，勾选后随机挑选，尽量避开上一段。不勾选则按顺序轮换。选具体编号时只播那一段。 |
| 自选入场动作 (`receiveStart`) | 开启 | 开始导航时播放下方选定的动作。不勾选则沿用原动作。角色刚加载时的入场动画不受影响。 |
| 入场时播放 (`targetStart`) | 留空 | 选择入场动作。选入场组可以轮换，选入场 1 则固定播放这一段。 |
| 自选等待动作 (`receiveWait`) | 开启 | 角色停下来等游客时使用下方动作。不勾选则沿用原来的待机动作。 |
| 等游客时播放 (`targetWait`) | 留空 | 可以选择待机组轮换，也可以选某段招手动作。仅在导航等待时生效。 |
| 自选行走动作 (`receiveWalk`) | 开启 | 开始走路时播放下方选定的动作。只改变动画，不改变移动速度和方向。 |
| 走路时播放 (`targetWalk`) | 留空 | 选择与行走速度相配的动作。选行走组可轮换，选具体编号可固定播放。 |
| 自选跑步动作 (`receiveRun`) | 开启 | 开始跑步时播放下方选定的动作。只改变动画，不改变移动速度和方向。 |
| 跑步时播放 (`targetRun`) | 留空 | 选择与跑步速度相配的动作。选跑步组可轮换，选具体编号可固定播放。 |
| 自选到达动作 (`receiveStop`) | 开启 | 每到一个导览点就使用下方动作。若紧接着开始讲解，到达动作可能被跳过。 |
| 到达点位时播放 (`targetStop`) | 留空 | 适合选择指引、庆祝或停步动作。整条路线结束时的动作可以另外设置。 |
| 自选结束动作 (`receiveOver`) | 开启 | 整条导览路线结束时播放下方动作。中途到达单个点位不受影响。 |
| 路线结束时播放 (`targetOver`) | 留空 | 适合选择挥手告别、鞠躬等动作。留空沿用创建角色时的设置。 |
| 自定义点播动作 (`receiveAssistant`) | 开启 | 当项目点名播放某个动作时，按以下设置选择动画。关闭后沿用原有点播方式，导航动作仍可单独设置。 |
| 导览助手点播 (`listenController`) | 开启 | 点位讲解通常使用这个来源，建议保留。关闭后助手仍可按原方式播放。 |
| 全场统一点播 (`listenApp`) | 开启 | 响应发给整个场景的动作通知。多个角色都开启时，可能同时做动作。 |
| 单独点播本角色 (`listenEntity`) | 开启 | 响应单独发给本角色模型的动作通知。适合场景里有多个角色、各自播放不同动作的情况。 |
| 哪些动作可替换 (`assistantActions`) | 留空 | 不勾选表示全部动作。只想更换讲解动作时，只勾选讲解。这里的选择不影响导航、互动和语音联动。 |
| 点播讲解时播放 (`explainTarget`) | 留空 | 收到讲解点播后使用这里选的动画。请确保上方允许讲解。只换动作，不切换录音。 |
| 启用互动动作 (`customEnabled`) | 关闭 | 当项目发出约定的互动通知时，角色会播放选定的动画。例如点击角色后挥手。项目需要已有对应的互动。 |
| 互动名称 (`customEvent`) | 留空 | 复制项目已有的互动名称，例如 guide:wave。大小写必须完全一致。请避开 navigator_、assistant_ 前缀及引擎生命周期事件，例如 update、start、destroy。 |
| 只收本角色的通知 (`customEntity`) | 开启 | 勾选时只响应单独发给本角色的通知。取消勾选后只响应发给全场的通知，多个角色可能一起做动作。 |
| 互动时播放 (`customTarget`) | 留空 | 选择收到互动通知后要播放的动作。选整组可以轮换，选具体编号只播这一段。未选择时不会播放。 |
| 有语音时自动讲解 (`autoExplain`) | 关闭 | 角色待机时听到讲解音频就切换讲解动作，播完后返回待机。已有讲解动作安排时建议关闭，避免重复切换。 |
| 语音通道名称 (`speechSlot`) | assistant | 通常保留 assistant。只有角色使用其他语音通道时才需要修改，外部播放器的声音不会触发。 |
| 播完后等待（秒） (`releaseDelay`) | 0.12 | 录音结束后等多久再回待机。默认 0.12 秒，减少短句间的反复切换。填 0 立即返回，暂停播放时不等待。 |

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

## 讲解组轮换

角色接管 `assistant_playAnim` 时，一次 `explain` 点播即可持续轮换已绑定的讲解组。各片段需要开启循环。脚本按 Base 层实际播放进度换段，沿用状态机过渡和顺序或随机设置。选择具体编号或调用 `playExact` 时只播放指定片段。单段动作沿用状态图。

点位主动点播时，音频可以晚于动画开始。业务在讲解结束时发送 `idle`，其他动作、导航接管或更换控制器也能打断轮换。语音联动发起的讲解仍由语音联动处理停音。测试台只观察这套逻辑，不会定时补发动作指令。

## B 流程自动讲解

新生成的模板始终挂载 ctAnimVariants。关闭自定义动作播放时仍可显式调用 playExact 或 playGroup。单动作默认沿用 sdsAssistant 的事件处理。勾选「有语音时自动讲解」后，ctAnimVariants 独立监听所选音槽（默认 assistant），识别整组待机和讲解，停音后默认等待 0.12 秒再退出自己触发的讲解。已有模板可继续使用原 ctExplainOnSpeech，重新生成时合并到 ctAnimVariants，避免重复监听。

确认宿主加载 gamescript.js 后，单独调用 sdsAssistant.say 验证。按角色的音频路径检查 `entity.audioPlayer.getSlot('assistant')`、`entity.sound.slot('assistant')` 或同通道 `sdsLipSync.isPlaying`，并观察 `entity.anim.baseLayer.activeState`。如果语音由外部音频组件播放，请由业务侧发送 assistant_playAnim 控制讲解和待机。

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

原始动画保留在 Template。对程序参与的模式，驱动在 postUpdate 中只写 jawOpen。纯动画播放时不覆写带关键帧的权重。切入完全无嘴部轨道的纯动画动作时，会释放上一模式遗留的非零权重。其他表情和裙摆继续由原动画控制。启用标准 blinkEyes 时，Tween 会写入首个 Morph 实例的左右眼权重。若要完整保留动画自带的眨眼，请关闭「脚本眨眼」。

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
