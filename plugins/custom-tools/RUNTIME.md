# 微信小程序数字人口型 · 接入与测试

## 适用范围

本文的口型驱动说明适用于 A 流程中的混合或纯代码模式，以及 B 流程中具有 jawOpen 的手 K 角色。B 流程的无 jawOpen 角色不挂载 ctMouthDriver。若已有贴图切换脚本，仍需检查其自身的加载条件、帧序和停止事件。

## B 流程自动讲解

1.5.1 起，无论是否有 jawOpen，都可以通过 ctExplainOnSpeech 将 assistant 音槽与 explain 状态联动。玉架山的 talk 绑定到 Base:explain，业务发出的动画触发器名为 explain。该功能依赖实际宿主加载 gamescript.js。如果宿主没有随包脚本加载能力，或语音在外部音频组件中播放，应由业务侧发送 assistant_playAnim 事件控制 explain 与 idle。

检查方法：加载模板后确认 Model 上的 entity.script.ctExplainOnSpeech 存在。单独调用 sdsAssistant.say 时，应当在播放期间看到 entity.audioPlayer.getSlot('assistant').isPlaying 为 true，随后 entity.anim.baseLayer.activeState 从 idle 切换为 explain。测试时不要提前手动切入 explain。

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
