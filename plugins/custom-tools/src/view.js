// Inline vector artwork and controls are scoped to the editor window.
const paths={
  profile:'<circle cx="12" cy="8.5" r="3.3"/><path d="M5.8 19c.6-3.3 3-5 6.2-5s5.6 1.7 6.2 5M3 8V5a2 2 0 0 1 2-2h3m8 0h3a2 2 0 0 1 2 2v3M3 16v3a2 2 0 0 0 2 2h2m10 0h2a2 2 0 0 0 2-2v-3"/>',
  cube:'<path d="m12 2 9 5v10l-9 5-9-5V7zM3.4 7.3 12 12l8.6-4.7M12 12v9.5M7.8 4.4l8.9 5"/>',
  sound:'<path d="M2 10v4m4-7v10m4-14v18m4-13v8m4-11v14m4-9v4"/>',
  film:'<rect x="2.5" y="4" width="19" height="16" rx="3"/><path d="M7 4v16m10-16v16M3 9h4m-4 6h4m10-6h4m-4 6h4M10.5 9l4 3-4 3z"/>',
  output:'<path d="M12 15V2m-4 5 4-5 4 5M8 10H5a2 2 0 0 0-2 2v7a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7a2 2 0 0 0-2-2h-3"/>',
  locate:'<circle cx="12" cy="12" r="7.5"/><circle cx="12" cy="12" r="2"/><path d="M12 1v5m0 12v5M1 12h5m12 0h5"/>',
  close:'<path d="m6 6 12 12M18 6 6 18"/>',
  refresh:'<path d="M20 10a8.2 8.2 0 1 0-1.6 7.2M20 4v6h-6"/>',
  plus:'<path d="M12 4v16M4 12h16"/>',
  folder:'<path d="M2 7V6a2 2 0 0 1 2-2h5l2.5 2.5H20a2 2 0 0 1 2 2V18a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2Zm0 3h20"/>',
  scene:'<path d="M4 3v15h6M4 7h6"/><rect x="10" y="4" width="10" height="6" rx="1.5"/><rect x="10" y="15" width="10" height="6" rx="1.5"/>',
  graph:'<rect x="2" y="9" width="7" height="6" rx="1.5"/><rect x="15" y="2" width="7" height="6" rx="1.5"/><rect x="15" y="16" width="7" height="6" rx="1.5"/><path d="M9 12h3M15 5h-3v14h3"/>',
  sliders:'<path d="M3 6h4m5 0h9M3 17h10m5 0h3"/><circle cx="9.5" cy="6" r="2.5"/><circle cx="15.5" cy="17" r="2.5"/>',
  art:'<path d="M18 3a2.1 2.1 0 0 1 3 3l-9.5 10-3.5-3.5zM8 13c-5 0-2 5-6 7 7 2 10-1 9.3-4.2"/>',
  check:'<path d="m4 12 5 5L20 6"/>',
  warning:'<path d="M12 5v9m0 4v1"/>',
};
export const icon=name=>`<svg class="ct-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths[name]}</svg>`;
const folderArt=`<svg class="ct-folder" viewBox="0 0 108 88" aria-hidden="true">
  <defs>
    <linearGradient id="ct-back" x2=".25" y2="1"><stop stop-color="#91d9ff"/><stop offset="1" stop-color="#2063e3"/></linearGradient>
    <linearGradient id="ct-front" x2=".12" y2="1"><stop stop-color="#75ccff"/><stop offset="1" stop-color="#3180fc"/></linearGradient>
  </defs>
  <path fill="url(#ct-back)" d="M9 19Q9 10 18 10H39Q43 10 47 14L53 19H89Q99 19 99 29V67Q99 77 89 77H19Q9 77 9 67Z"/>
  <rect x="15" y="23" width="78" height="42" rx="6" fill="#d9efff"/>
  <path fill="url(#ct-front)" stroke="#a7dbff" stroke-width=".8" d="M6 35Q5 28 13 28H95Q103 28 102 35L99 69Q98 78 89 78H19Q10 78 9 69Z"/>
  <g fill="#fff" opacity=".9"><circle cx="54" cy="46" r="7"/><path d="M40 64c0-12 28-12 28 0 0 3-28 3-28 0Z"/></g>
</svg>`;
const pages=[['person','cube','角色与模型','角色'],['voice','sound','口型与语音','口型'],['motion','film','动画设置','动画'],['output','output','生成设置','输出']];
const tabs=pages.map(([key,glyph,label,compact])=>`<button type="button" data-tab="${key}" role="tab" id="ct-tab-${key}" aria-controls="ct-pane-${key}" aria-label="${label}">
  <span class="ct-tile">${icon(glyph)}</span><span class="ct-wide">${label}</span><span class="ct-narrow">${compact}</span>
  <span class="ct-count" hidden></span></button>`).join('');
const pane=(key,title,extra='')=>`<section class="ct-pane" role="tabpanel" data-pane="${key}" id="ct-pane-${key}" aria-labelledby="ct-tab-${key}" hidden>
  <div class="ct-heading"><h2>${title}</h2>${extra}</div>`;
export const view = `
<div class="entry">
  <button data-ui="toggle" aria-expanded="false">Custom ▾</button>
  <div class="ct-menu" data-ui="menu" hidden>
    <button class="menu" data-ui="projectCheck">工程依赖注入</button>
    <button class="menu" data-ui="open">标品数字人自动化配置</button>
    <button class="menu" data-ui="tune">数字人动画微调</button>
    <button class="menu" data-ui="testScene" title="打开 TestScene，带入选中的数字人；未选择时可稍后拖入 Template">构建数字人测试场景</button>
  </div>
</div>
<div class="ct-build-notice" data-ui="buildNotice" hidden>
  <span class="ct-build-mark" data-ui="buildMark" aria-hidden="true"></span>
  <div class="ct-build-copy" role="status" aria-atomic="true">
    <div class="ct-build-heading"><strong data-ui="buildTitle"></strong><span data-ui="buildId" hidden></span></div>
    <div data-ui="buildMessage"></div>
    <button type="button" data-ui="buildFix" hidden>前往工程依赖注入</button>
  </div>
  <button type="button" data-ui="dismissBuild" aria-label="关闭提示" title="关闭提示">${icon('close')}</button>
</div>
<section class="panel ct-inject" role="dialog" aria-label="工程依赖注入" hidden data-ui="depPanel">
  <header data-ui="depHandle">
    <span class="ct-logo">${icon('sliders')}</span>
    <div class="grow"><h1>工程依赖注入</h1><div class="ct-context ell" data-ui="depContext"></div></div>
    <button class="ct-link" data-ui="depRescan">${icon('refresh')}重新检测</button>
    <button class="ct-close" data-ui="depClose" title="关闭 (Esc)" aria-label="关闭工程依赖注入">${icon('close')}</button>
  </header>
  <div class="ct-inject-body" data-ui="depBody">
    <div class="ct-dep-all">
      <div class="grow"><b>全部工具</b><div class="muted" data-ui="depAllInfo" role="status"></div></div>
      <button data-ui="depAll" class="primary" disabled>一键注入全部更新</button>
    </div>
    <div class="ct-dep-tools" data-ui="depTools" role="group" aria-label="按工具选择依赖">
      <button data-dep-tool="generate" aria-pressed="true"><span class="ct-tile">${icon('cube')}</span><span>标品数字人自动化配置</span><span class="ct-count" hidden></span></button>
      <button data-dep-tool="tune" aria-pressed="false"><span class="ct-tile">${icon('film')}</span><span>数字人动画微调</span><span class="ct-count" hidden></span></button>
      <button data-dep-tool="test" aria-pressed="false"><span class="ct-tile">${icon('scene')}</span><span>构建数字人测试场景</span><span class="ct-count" hidden></span></button>
    </div>
    <div class="ct-content" data-ui="depContent">
        <details class="ct-dep-manual" data-ui="depManual" hidden></details>
        <div class="ct-dep-intro" data-ui="depIntro"></div>
        <div data-ui="depRetry" class="ct-dep-retry" hidden>
          <span>测试台已就绪，可以重新构建。</span><button class="ct-soft" data-ui="retryTest">重新构建数字人测试场景</button>
        </div>
        <div data-ui="depUpdates" class="ct-dep-updates" aria-live="polite" hidden></div>
        <div data-ui="depReview" class="ct-dep-review" hidden></div>
        <div class="ct-group ct-dep-box">
          <b data-ui="depSummary"></b>
          <div data-ui="depOrganize" class="ct-dep-organize" hidden></div>
          <div class="ct-dep-line">
            <button data-ui="depRepair" class="ct-soft">一键补齐所需脚本</button>
            <button data-ui="depRuntime" title="支持团队 Tiny Runtime、插件配套的 ctAnimVariants.js 和完整 ctHumanTest.js">导入或升级脚本…</button>
            <input type="file" hidden data-ui="depFile" accept=".js">
          </div>
          <div data-ui="depNote" role="status"></div>
        </div>
        <div data-ui="depList" class="ct-dep-list"></div>
        <p class="muted">分区内只补齐当前工具需要的脚本。共用脚本按注册名复用。工具脚本归入 Scripts/Tools，TXT 备份归入 Scripts/Tools/Backups。</p>
    </div>
  </div>
</section>
<section class="panel" role="dialog" aria-label="标品数字人自动化配置" hidden data-ui="panel" data-stage="empty">
  <header data-ui="handle">
    <span class="ct-logo">${icon('profile')}</span>
    <div class="grow"><h1>标品数字人配置</h1><div class="ct-context ell" data-ui="scene"></div></div>
    <button class="ct-close" data-ui="close" title="关闭 (Esc)" aria-label="关闭">${icon('close')}</button>
  </header>
  <div class="body" data-ui="body">
    <aside>
      <nav data-ui="nav" aria-label="配置分区" role="tablist">${tabs}</nav>
      <div class="zone" data-ui="folder">
        ${folderArt}
        <div class="ct-location"><strong class="ell" data-ui="path"></strong>
        <div class="muted" data-ui="count"></div></div>
        <button data-ui="chosen" title="在 Assets 中选中一个文件夹后点击"></button>
      </div>
    </aside>
    <div data-ui="form" class="ct-content" hidden>
      ${pane('person','角色与模型')}
        <div class="ct-group">
          <label class="ct-field">角色名称<input data-ui="role" autocomplete="off" placeholder="场景中的名称"></label>
          <div class="ct-field"><label for="ct-name">模板名称</label>
            <div class="ct-inline"><input id="ct-name" data-ui="name" autocomplete="off" pattern="[a-zA-Z0-9]+" placeholder="仅英文字母和数字" title="仅英文字母和数字，支持手动修正拼音"><button data-ui="convert" class="ct-soft">转拼音</button></div>
          </div>
        </div>
        <div class="ct-subtitle">主模型<span class="muted">可拖入 Model 替换</span></div>
        <div class="ct-group">
          <div class="ct-stack">
            <div class="ct-inline">
              <select data-ui="model" aria-label="主模型" class="grow" title="从当前角色目录拖入 Model 即可替换"></select>
              <button class="ct-soft" data-ui="locate" title="在 Assets 中定位">${icon('locate')}定位</button>
              <button data-ui="replace" title="使用 Assets 面板中选中的模型">使用选中模型</button>
            </div>
            <div class="muted ct-path" data-ui="source"></div>
          </div>
          <label class="ct-checkline" data-ui="confirmBox"><input type="checkbox" data-ui="confirm">确认使用此模型</label>
        </div>
        <div class="ct-group">
          <div class="ct-between">
            <b>首帧预加载</b>
            <button class="ct-soft" data-ui="preloadNow" disabled>补齐预加载</button>
          </div>
          <div class="muted" role="status" data-ui="preloadInfo"></div>
          <div class="muted">生成时自动预加载模型、材质和贴图，避免先显示灰色人形。也可单独补齐，重新打包后生效。共享资源的预加载设置会同步改变。</div>
        </div>
        <div class="ct-group">
          <div class="ct-switch">
            <label for="ct-normal-fix">修复异常表情法线</label>
            <button class="ct-link" data-ui="checkNormals">${icon('refresh')}重新检测</button>
            <input id="ct-normal-fix" type="checkbox" data-ui="fixNormals" aria-describedby="ct-normal-report">
          </div>
          <div class="muted" id="ct-normal-report" data-ui="normalReport" role="status"></div>
          <div class="ct-stack" data-ui="normalTools" hidden>
            <div class="muted">生成数字人时绑定修复副本，保留原模型和动画。单独生成只保存模型，不改场景或模板。</div>
            <div class="ct-inline">
              <button class="ct-soft" data-ui="copyNormals">单独生成副本</button>
              <button class="ct-link" data-ui="locateNormals" hidden></button>
            </div>
            <span data-ui="normalMessage" role="status" hidden></span>
          </div>
        </div>
        <div class="ct-subtitle">模型朝向</div>
        <div class="ct-group">
          <label class="ct-field">原始朝向<select data-ui="facing"><option value="+Z">+Z</option><option value="-Z">−Z</option><option value="+X">+X</option><option value="-X">−X</option><option value="custom">自定义</option></select></label>
          <div class="line mouth-options" data-ui="angles" hidden>
            <label>X° <input type="number" step="any" data-ui="pitch"></label>
            <label>Y° <input type="number" step="any" data-ui="yaw"></label>
            <label>Z° <input type="number" step="any" data-ui="roll"></label>
          </div>
          <div class="muted" data-ui="orientation"></div>
        </div>
        <details><summary>${icon('sliders')}缩放与移动速度</summary><div class="ct-group ct-number-set" data-ui="modelParams"></div></details>
      </section>
      ${pane('voice','口型与语音','<span class="ct-pill" data-ui="basis"></span>')}
        <section data-ui="flow">
          <div class="flow-options">
            <button data-ui="voice" aria-pressed="false"><span class="ct-choice-icon">${icon('sound')}</span><span><b>语音驱动</b><small>跟随语音开合</small></span><i>${icon('check')}</i></button>
            <button data-ui="art" aria-pressed="false"><span class="ct-choice-icon">${icon('art')}</span><span><b>美术动画</b><small>保留手 K 动画或贴图</small></span><i>${icon('check')}</i></button>
          </div>
          <div class="report" data-ui="reason" aria-live="polite"></div>
          <div class="ct-group optional">
            <label class="ct-field" data-ui="carrierBox" hidden>表现来源<select data-ui="carrier"></select></label>
            <label class="ct-checkline" data-ui="artReview" hidden><input data-ui="artChecked" type="checkbox">已核对原始动画、贴图脚本或静态面部</label>
            <div data-ui="speechOptions" class="ct-stack" hidden>
              <label class="ct-switch">有语音时自动讲解<input type="checkbox" data-ui="autoExplain"></label>
              <div class="muted" data-ui="explainHint"></div>
              <div class="ct-events" data-ui="speechFields" hidden></div>
            </div>
          </div>
          <div data-ui="voiceModes" class="ct-group">
            <label class="ct-field">语音方案<select data-ui="mode"><option value="standard">标品 · sdsLipSync</option><option value="hybrid">混合驱动 · 美术优先</option><option value="code">纯代码驱动</option><option value="legacy">兼容旧宿主 · v1.2</option></select></label>
            <div class="muted" data-ui="modeTip"></div>
          </div>
        </section>
        <div class="ct-subtitle">面部表情<button class="ct-link" data-ui="retry">${icon('refresh')}重新检测</button></div>
        <div class="ct-wrap" data-ui="shapes"></div>
        <div class="ct-group" data-ui="eyeOptions">
          <div class="ct-switch"><label for="ct-blink">脚本眨眼</label><button class="ct-link" data-ui="installBlink">安装 / 解析 blinkEyes</button><input id="ct-blink" type="checkbox" data-ui="blink"></div>
          <div class="muted" data-ui="blinkHint"></div>
          <label class="ct-switch" data-ui="soundOption">实时口型分析<input type="checkbox" data-ui="realtime"></label>
          <label class="ct-switch" data-ui="keepOption">预挂非空间 SOUND<input type="checkbox" data-ui="keepSound"></label>
        </div>
        <div class="ct-group" data-ui="legacyRepair">
          <label class="ct-switch">自动处理 jawOpen 冲突<input type="checkbox" data-ui="repair"></label>
          <div class="muted">原模型与动画保留，副本存放在 CTJawFree。</div>
        </div>
        <label hidden data-ui="legacyLip"><input type="checkbox" data-ui="lip">sdsLipSync</label>
        <div data-ui="modern">
          <div class="ct-group">
            <div class="line"><span class="grow" data-ui="driverInfo"></span><button class="ct-soft" data-ui="install">安装 / 解析驱动</button></div>
            <label class="ct-checkline"><input type="checkbox" data-ui="hostReady">已验证宿主支持 loadScriptFromString 和 Tiny Runtime 0.10.6 口型接口</label>
          </div>
          <div class="ct-group" data-ui="options">
            <label class="ct-field">曲线采样率<select data-ui="hz"><option value="15">15 Hz</option><option value="20" selected>20 Hz</option><option value="30">30 Hz</option></select></label>
            <label class="ct-field">开合倍率<input type="number" data-ui="mouthScale" min="0" max="4" step="0.1" value="1"></label>
            <label class="ct-field">收嘴时间（秒）<input type="number" data-ui="release" min="0" max="2" step="0.01" value="0.12"></label>
          </div>
          <div class="ct-group" data-ui="fallbacks">
            <label class="ct-switch">缺少美术曲线时使用代码补偿<input type="checkbox" data-ui="compensate"></label>
            <label class="ct-switch" title="需宿主提供频谱节点，不会自动创建音频上下文">使用宿主频谱<input type="checkbox" data-ui="spectrum"></label>
          </div>
        </div>
        <div class="report" data-ui="tracks" role="status"></div>
        <details data-ui="advanced"><summary>${icon('sliders')}高级口型参数</summary><div class="ct-group ct-number-set" data-ui="params"></div></details>
        <details><summary>${icon('graph')}组件和脚本顺序</summary><div class="report" data-ui="standardPreview"></div><p class="muted" data-ui="audioHint"></p></details>
      </section>
      ${pane('motion','动画设置','<div class="ct-motion-tools"><button class="ct-soft" data-ui="tuneExisting" title="读取已有模板和状态机。保留当前生成草稿。">微调已有角色</button><button class="ct-link" data-ui="rescan" title="重新读取角色目录，会重置当前动作选择、导航设置和单独设置的过渡。">'+icon('refresh')+'重新识别</button></div>')}
        <div class="ct-motion" data-ui="motionTable">
          <div class="row head"><span>动作名称</span><span>播放的动画</span><span>循环</span><span>识别结果</span><span>口型方式</span><span>定位</span></div>
          <div data-ui="rows"></div>
        </div>
        <div class="ct-between"><button data-ui="add" class="ct-soft">${icon('plus')}添加新动作</button><span class="muted ell" data-ui="unused"></span></div>
        <details class="ct-import-help">
          <summary>怎么添加新动画？</summary>
          <p class="muted">先把动画文件导入当前角色的 Assets 文件夹。展开 FBX 后，将里面的动画拖到「播放的动画」一栏，也可以直接从下拉列表选择。</p>
          <p class="muted"><b>再加一段待机</b>　点待机行右侧的「＋」，选择另一段动画。文件命名为 待机、待机_1、待机_2 或 idle、idle_1、idle_2 时，工具可自动分组。</p>
          <p class="muted"><b>添加挥手动作</b>　点「添加新动作」，填入「挥手」并选好动画。若要点击后挥手，请在「互动动作」中填写项目已有的互动名称并选择「挥手」。</p>
          <p class="muted">导入后列表里还没有新文件时，点「重新识别」。这会重置当前的动画选择、导航动作和单独设置的过渡，建议先导入全部文件。</p>
        </details>
        <div class="ct-group ct-variant-box">
          <div class="ct-variant-options">
            <label>自定义动作播放<select data-ui="variantMode" title="自动模式在同一动作有多段动画时启用。只有一段也想更换动作时，选择手动设置。"><option value="auto">自动识别多段动画</option><option value="on">手动设置</option><option value="off">沿用原动作</option></select></label>
            <label>多段动画怎么播<select data-ui="variantOrder" title="每次触发播放一段。可以按顺序播放，也可以随机选择，避免连续播放同一段。"><option value="sequence">顺序轮换</option><option value="random">随机轮换</option></select></label>
          </div>
          <div class="ct-variant-status"><span data-ui="variantHint" class="muted grow"></span><button class="ct-soft" data-ui="installVariants" hidden>提前安装</button></div>
          <div data-ui="facingFields" class="ct-events"></div>
          <details data-ui="navRules" hidden>
            <summary>什么时候播放哪个动作</summary>
            <p class="muted">按导览进度更换动作，选「导航动作」。需要单独点播，选「动作点播」。点击或靠近后播放动作，选「互动动作」。</p>
            <section class="ct-event-section">
              <h3>导航动作</h3>
              <p class="muted">每个环节可单独选择动画。不需要更换时，选「沿用原动作」。</p>
              <div data-ui="navRows" class="ct-nav-rows"></div>
            </section>
            <section class="ct-event-section">
              <h3>动作点播</h3>
              <div class="ct-events" data-ui="eventSources"></div>
            </section>
            <section class="ct-event-section">
              <h3>互动动作</h3>
              <div class="ct-events" data-ui="customFields"></div>
            </section>
          </details>
        </div>
        <div class="ct-group ct-props">
          <div class="ct-between"><b>动画轨道检查 · 道具残留</b>
            <button class="ct-link" data-ui="propScan" disabled>${icon('refresh')}重新检测</button></div>
          <div class="muted" role="status" data-ui="propSummary"></div>
          <div class="muted">自动检测目录内动画，未绑定片段仅用作显隐参考。修复可选，不影响生成数字人。</div>
          <div data-ui="propItems" hidden></div>
          <div class="ct-between" data-ui="propTools" hidden>
            <span class="muted" data-ui="propTip"></span><button class="ct-soft" data-ui="propCopy" disabled>生成修复副本</button>
          </div>
          <div class="ct-stack" role="status" data-ui="propResult" hidden></div>
        </div>
        <div class="ct-group ct-variant-box ct-transitions">
          <div class="ct-variant-status">
            <b>动画过渡设置</b>
            <label>默认过渡（秒）<input data-ui="blend" title="状态切换时的混合秒数。0 直接切换，蓝色的自动过渡同步更新。" type="number" min="0" step="any" value="0"></label>
          </div>
          <details><summary>设置两个动作之间的过渡</summary>
            <div class="ct-variant-status"><b>从哪个动作切到哪个动作</b><button data-ui="allPairs" class="ct-soft">一键生成全部过渡</button></div>
            <p class="muted">为每对动作设置来回切换的时间，跳过借用待机动画的动作。蓝色时间随默认值变化，手动填写的时间会保留。</p>
            <div data-ui="pairs"></div>
            <div class="ct-variant-status"><button data-ui="addPair" class="ct-link">＋ 添加过渡</button>
              <span class="muted grow" data-ui="pairCount"></span><button data-ui="clearAuto" class="ct-link" hidden>清除自动项</button></div>
            <p class="muted">切入下列动作时的过渡秒数。留空继承默认值，0 为直接切换。</p>
            <div data-ui="blendRows" class="ct-blends"></div>
          </details>
        </div>
      </section>
      ${pane('output','生成设置')}
        <div class="ct-group ct-paths">
          <div>${icon('cube')}<div><b>模板资源</b><div data-ui="output"></div></div></div>
          <div>${icon('graph')}<div><b>动画状态机</b><div data-ui="graph"></div></div></div>
          <div>${icon('scene')}<div><b>场景实例</b><div data-ui="instancePath"></div></div></div>
          <label class="ct-switch">生成后选中实例<input type="checkbox" data-ui="select"></label>
        </div>
        <div class="conflicts" data-ui="conflicts" hidden></div>
        <div class="ct-subtitle">检查结果<span class="muted" data-ui="checkCount"></span></div>
        <div class="report" data-ui="report" hidden></div>
        <p class="muted">仅生成资源和场景实例，不发布 TinyApp。运行效果请在已初始化的宿主中验证。</p>
      </section>
    </div>
  </div>
  <div class="review" hidden data-ui="review">
    <div class="ct-heading"><h2>确认同名资源处理</h2></div>
    <div class="report" data-ui="reviewText"></div>
    <p class="muted">返回修改不会写入资源。确认后将生成本次配置，不发布 TinyApp。</p>
  </div>
  <footer>
    <button class="progress grow ell" data-ui="status" aria-live="polite"></button>
    <button data-ui="result" class="ct-soft" hidden>${icon('locate')}定位模板</button>
    <button data-ui="cancel">取消</button>
    <button class="primary" data-ui="generate" disabled>生成数字人</button>
  </footer>
</section>`;
