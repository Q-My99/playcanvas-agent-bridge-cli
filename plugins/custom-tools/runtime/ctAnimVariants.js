// Instance-local animation overrides for Tiny's sdsAssistant. No controller
// listeners are removed: Tiny replaces the controller when entering a point.
var CtAnimVariants=pc.createScript('ctAnimVariants');
CtAnimVariants.attributes.add('overrideEnabled',{"name":"overrideEnabled","type":"boolean","default":true,"title":"启用事件覆盖","description":"开启后可分别接管导航状态、助手指令和自定义事件。\n关闭后继续由原助手播放。语音自动讲解和手动点播仍可用。"});
CtAnimVariants.attributes.add('randomize',{"name":"randomize","type":"boolean","default":false,"title":"随机不连播","description":"同组有多个动作时，每次指令选一段。开启后随机选择并避开上一段，关闭后按组内顺序轮换。\n指定 idle_2 等具体变体时只播该段。片段是否循环由状态机决定。","visibleif":"overrideEnabled"});

CtAnimVariants.attributes.add('receiveStart',{"name":"receiveStart","type":"boolean","default":true,"title":"接管入场","description":"开始导航时收到 navigator_start，下一帧播放入场目标。\n关闭后沿用导航原行为。角色首次加载时的入场仍由状态机入口决定。","visibleif":"overrideEnabled"});
CtAnimVariants.attributes.add('targetStart',{"name":"targetStart","type":"string","default":"","title":"入场目标","description":"默认入场动作是 start。选 start 可按组轮换，选 start_1 可固定播一段。\n留空沿用生成配置。修改这里不会改变状态机的初始状态。","visibleif":"overrideEnabled && receiveStart"});
CtAnimVariants.attributes.add('receiveWait',{"name":"receiveWait","type":"boolean","default":true,"title":"接管等待","description":"等待游客时收到 navigator_wait，同帧配套的 idle 只处理一次，下一帧播放等待目标。\n关闭后放行原来的 idle。业务单独发送 idle 时仍按「助手指令」处理。","visibleif":"overrideEnabled"});
CtAnimVariants.attributes.add('targetWait',{"name":"targetWait","type":"string","default":"","title":"等待目标","description":"选 idle 可轮换待机组，选 idle_2 固定播放该段，也可指定已绑定的 wave。\n只影响导航等待。留空沿用生成配置，目标失效时放行原动作。","visibleif":"overrideEnabled && receiveWait"});
CtAnimVariants.attributes.add('receiveWalk',{"name":"receiveWalk","type":"boolean","default":true,"title":"接管行走","description":"开始行走时收到 navigator_walk，下一帧播放行走目标。同帧配套的 walk 只处理一次。\n关闭后沿用原行走动画。该开关不改变移动速度或朝向。","visibleif":"overrideEnabled"});
CtAnimVariants.attributes.add('targetWalk',{"name":"targetWalk","type":"string","default":"","title":"行走目标","description":"默认行走动作是 walk。选主状态按组轮换，选 walk_1 固定播放。\n留空沿用生成配置。请选择与实际移动速度匹配的动作。","visibleif":"overrideEnabled && receiveWalk"});
CtAnimVariants.attributes.add('receiveRun',{"name":"receiveRun","type":"boolean","default":true,"title":"接管跑步","description":"开始跑步时收到 navigator_run，下一帧播放跑步目标。同帧配套的 run 只处理一次。\n关闭后沿用原跑步动画。该开关不改变移动速度或朝向。","visibleif":"overrideEnabled"});
CtAnimVariants.attributes.add('targetRun',{"name":"targetRun","type":"string","default":"","title":"跑步目标","description":"默认跑步动作是 run。选主状态按组轮换，选 run_1 固定播放。\n留空沿用生成配置。请选择与实际移动速度匹配的动作。","visibleif":"overrideEnabled && receiveRun"});
CtAnimVariants.attributes.add('receiveStop',{"name":"receiveStop","type":"boolean","default":true,"title":"接管到达","description":"到达点位时收到 navigator_stop，下一帧播放到达目标。同帧配套的 stop 只处理一次。\n关闭后沿用原到达动画。随后发来的 explain 指令可取消尚未播放的到达动作。","visibleif":"overrideEnabled"});
CtAnimVariants.attributes.add('targetStop',{"name":"targetStop","type":"string","default":"","title":"到达目标","description":"默认到达动作是 stop，可换成已绑定的庆祝或指引动作。\n这里设置到达点位时的动作。讲解开始后播放什么，请设置「讲解指令目标」。","visibleif":"overrideEnabled && receiveStop"});
CtAnimVariants.attributes.add('receiveOver',{"name":"receiveOver","type":"boolean","default":true,"title":"接管导航结束","description":"整条路线结束时收到 navigator_over，下一帧播放导航结束目标。\n可与单个点位的「接管到达」分别设置。关闭后沿用原导航行为。","visibleif":"overrideEnabled"});
CtAnimVariants.attributes.add('targetOver',{"name":"targetOver","type":"string","default":"","title":"导航结束目标","description":"默认结束动作是 stop，可改成已绑定的告别动作，如 wave。\n仅在路线结束时使用。留空沿用生成配置，不影响中途到达点位。","visibleif":"overrideEnabled && receiveOver"});

CtAnimVariants.attributes.add('receiveAssistant',{"name":"receiveAssistant","type":"boolean","default":true,"title":"接收助手动作","description":"处理 assistant_playAnim 携带的动作名。可同时选择控制器、全局和本模型三个来源。\n关闭后原控制器照常播放，额外的全局和模型消息不再监听。导航接管独立生效。","visibleif":"overrideEnabled"});
CtAnimVariants.attributes.add('listenController',{"name":"listenController","type":"boolean","default":true,"title":"助手控制器","description":"接收当前控制器转发的动作和直接调用的 sdsAssistant.playAnim。原有点位讲解通常用这一项。\n示例  controller.fire(\"assistant_playAnim\", \"explain\")\n关闭后普通指令交给原助手，已接管的导航配套指令仍按导航设置处理。","visibleif":"overrideEnabled && receiveAssistant"});
CtAnimVariants.attributes.add('listenApp',{"name":"listenApp","type":"boolean","default":true,"title":"全局动作消息","description":"接收全局广播，同一 app 中开启此项的多个数字人都可能响应。\n示例  app.fire(\"assistant_playAnim\", \"idle\")\n需要单独控制角色时，建议关闭此项，使用「本模型动作消息」。","visibleif":"overrideEnabled && receiveAssistant"});
CtAnimVariants.attributes.add('listenEntity',{"name":"listenEntity","type":"boolean","default":true,"title":"本模型动作消息","description":"只接收挂载此脚本的 Model 实体发出的助手消息。父节点不会自动转发。\n示例  model.fire(\"assistant_playAnim\", \"explain\")\n适合让多个数字人分别播放不同动作。","visibleif":"overrideEnabled && receiveAssistant"});
CtAnimVariants.attributes.add('assistantActions',{"name":"assistantActions","type":"string","default":"","title":"只接收这些动作","description":"按收到的动作名筛选，区分大小写。全部取消勾选表示接收全部动作。\n选择 idle、explain 即可轮换这两组，无需逐个勾选变体。\n未选的控制器指令交给原助手，全局和模型消息忽略。筛选不影响导航、业务事件或语音联动。","visibleif":"overrideEnabled && receiveAssistant"});
CtAnimVariants.attributes.add('explainTarget',{"name":"explainTarget","type":"string","default":"","title":"讲解指令目标","description":"仅重映射 assistant_playAnim 的 explain 指令。留空沿用 explain 组，选 explain_2 固定播放该段。\n须允许接收 explain。此项不切换音频，也不改变「语音自动讲解」使用的动作。","visibleif":"overrideEnabled && receiveAssistant"});

CtAnimVariants.attributes.add('customEnabled',{"name":"customEnabled","type":"boolean","default":false,"title":"接收自定义事件","description":"把一条业务消息绑定到指定动作。收到消息立即播放，忽略消息参数。\n关闭后移除此监听，不影响导航事件和助手指令。","visibleif":"overrideEnabled"});
CtAnimVariants.attributes.add('customEvent',{"name":"customEvent","type":"string","default":"","title":"业务事件名","description":"填写自定义消息名，如 guide:wave。大小写须一致，留空不监听。\n请避开 navigator_ 和 assistant_ 开头的内置消息。","visibleif":"overrideEnabled && customEnabled"});
CtAnimVariants.attributes.add('customEntity',{"name":"customEntity","type":"boolean","default":true,"title":"仅监听本模型","description":"开启时只监听当前 Model，可调用 model.fire(\"guide:wave\")。\n关闭时改为监听 app.fire(\"guide:wave\")，多个角色都可能响应。","visibleif":"overrideEnabled && customEnabled"});
CtAnimVariants.attributes.add('customTarget',{"name":"customTarget","type":"string","default":"","title":"业务事件目标","description":"收到业务事件后播放该动作。选主状态按组轮换，选 idle_1 等变体固定播放。\n留空或目标未绑定时不播放。助手的动作筛选不影响此项。","visibleif":"overrideEnabled && customEnabled"});

CtAnimVariants.attributes.add('autoExplain',{"name":"autoExplain","type":"boolean","default":false,"title":"语音自动讲解","description":"独立监听语音。待机时有声音就切到 explain，停音后回到 idle，只退出自己触发的讲解。\n业务只发送 assistant_say 时可开启。若已主动发送 explain 和 idle，建议关闭以免重复驱动。"});
CtAnimVariants.attributes.add('speechSlot',{"name":"speechSlot","type":"string","default":"assistant","title":"监听音槽","description":"填写 sdsAudioPlayer 里的音槽名，留空使用 assistant。\n外部播放器不会触发此联动，可由业务在语音开始和结束时分别发送 explain 与 idle。","visibleif":"autoExplain"});
CtAnimVariants.attributes.add('releaseDelay',{"name":"releaseDelay","type":"number","default":0.12,"title":"停音等待（秒）","description":"停音后等待多久再回待机，单位为秒。默认 0.12 秒，可避免连续短句之间反复切换。\n填 0 会在停音时立即退出讲解。暂停播放时不等待。","visibleif":"autoExplain","min":0,"precision":2,"step":0.01});

CtAnimVariants.attributes.add('rulesV1',{"name":"rulesV1","type":"string","default":"","title":"动画分组与事件","description":"由生成器维护。groups 保存动作组，events 保存导航映射，startTime 保存入场过渡秒数。","visibleif":"false"});

CtAnimVariants.prototype.initialize=function () {
    this.nav={navigator_start:'start',navigator_wait:'idle',navigator_walk:'walk',navigator_run:'run',
        navigator_stop:'stop',navigator_over:'stop'};
    this.navField={navigator_start:'Start',navigator_wait:'Wait',navigator_walk:'Walk',navigator_run:'Run',
        navigator_stop:'Stop',navigator_over:'Over'};
    this.speaking=false;
    this.quiet=0;
    this.loadRules();
    this.on('attr:rulesV1',this.loadRules,this);
    var self=this;
    ['overrideEnabled','receiveAssistant','listenApp','listenEntity','customEnabled','customEvent','customEntity'].forEach(function (name) {
        self.on('attr:'+name,self.sync,self);
    });
    this.on('attr',function (name) {
        if(/^(receive|target|listen)/.test(name))self.cancel();
        if(name==='autoExplain' && !self.autoExplain && self.speaking) {
            self.speaking=false;
            var anim=self.entity.anim;
            if(anim && anim.baseLayer && self.baseOf(anim.baseLayer.activeState)==='explain')anim.setTrigger('idle',true);
        }
    },this);
    this.on('enable',this.sync,this);
    this.on('disable',this.detach,this);
    this.on('destroy',this.detach,this);
    this.sync();
};

CtAnimVariants.prototype.loadRules=function () {
    this.pending=null;
    this.last=Object.create(null);
    this.groups=Object.create(null);
    this.parents=Object.create(null);
    this.events=Object.create(null);
    this.startTime=0;
    this.useNavDefaults=false;
    var rules={},self=this;
    if(this.rulesV1) {
        try {rules=JSON.parse(this.rulesV1)||{};}
        catch(e) { console.warn('[ctAnimVariants] 无法读取规则，使用原动画');return; }
    } else {
        // Also works when attached by hand to a numbered Base graph.
        rules.groups={};
        var bindings=this.entity.anim && this.entity.anim.animationAssets;
        Object.keys(bindings||{}).sort(function(a,b){
            return parseInt(a.match(/\d+$/)||0,10)-parseInt(b.match(/\d+$/)||0,10);
        }).forEach(function (path) {
            var m=/^Base:(idle|walk|run|start|stop|explain|think|listen)_?\d+$/.exec(path);
            if(m && bindings['Base:'+m[1]])(rules.groups[m[1]]||(rules.groups[m[1]]=[m[1]])).push(path.slice(5));
        });
    }
    this.startTime=rules.startTime||0;
    this.useNavDefaults=!rules.events || !Object.keys(rules.events).length;
    Object.keys(rules.groups||{}).forEach(function (key) {
        var list=rules.groups[key];
        if(!Array.isArray(list)||list.length<2||list[0]!==key)return;
        self.groups[key]=list;
        list.forEach(function (name) {self.parents[name]=key;});
    });
    Object.keys(this.nav).forEach(function (event) {
        var key=self.nav[event];
        if(rules.events)self.events[event]=rules.events[event];
        else if(self.groups[key])self.events[event]=key;
    });
};

CtAnimVariants.prototype.baseOf=function (name) {
    return this.parents[name]||name;
};

CtAnimVariants.prototype.cancel=function () {
    this.pending=null;
};

CtAnimVariants.prototype.detach=function () {
    this.cancel();
    if(!this.bound)return;
    this.bound=false;
    if(this.issued && this.entity.anim)this.entity.anim.resetTrigger(this.issued);
    this.issued=null;
    for(var i=0;i<this.listeners.length;i++) {
        var l=this.listeners[i];
        l.bus.off(l.event,l.fn,this);
    }
    this.listeners=[];
    if(this.assistant && this.assistant.playAnim===this.wrapper) {
        if(this.wasOwn)this.assistant.playAnim=this.original;
        else delete this.assistant.playAnim;
    }
};

// Keep the legacy mapping as the fallback for old templates. A concrete
// inspector target wins, and a disabled route lets Tiny play its own default.
CtAnimVariants.prototype.navigationTarget=function (event) {
    var suffix=this.navField[event];
    if(this['receive'+suffix]===false)return '';
    var selected=(this['target'+suffix]||'').trim();
    if(selected)return selected;
    if(this.events[event]!==undefined)return this.events[event];
    return this['receive'+suffix] && this.useNavDefaults?this.nav[event]:'';
};

CtAnimVariants.prototype.sync=function () {
    this.detach();
    if(!this.enabled||!this.overrideEnabled)return;
    var self=this,a=this.assistant=this.entity.script.sdsAssistant;
    this.last=Object.create(null);
    this.bound=true;
    this.listeners=[];
    function listen(bus,event,fn) {
        self.listeners.push({bus:bus,event:event,fn:fn});
        bus.on(event,fn,self);
    }
    Object.keys(this.nav).forEach(function (event) {
        listen(self.app,event,function () {
            // A disabled navigation route must also pass through its paired
            // assistant command, even when ordinary group rotation is enabled.
            self.pending={frame:self.app.frame,base:self.nav[event],target:self.navigationTarget(event),
                controller:a && a._controller};
        });
    });
    listen(this.app,'navigator_reset',this.cancel);
    listen(this.app,'navigator_beforeStart',this.cancel);
    function direct(bus) {
        listen(bus,'assistant_playAnim',function (name) {
            if(a && a._controller===bus)return;
            if(!self.accepts(name))return;
            if(!self.request(name,true))self.playExact(name);
        });
    }
    if(this.receiveAssistant!==false) {
        if(this.listenApp!==false)direct(this.app);
        if(this.listenEntity!==false)direct(this.entity);
    }
    var event=(this.customEvent||'').trim();
    if(this.customEnabled && event && !/^(navigator|assistant)_/.test(event)) {
        listen(this.customEntity===false?this.app:this.entity,event,function () {
            var target=(self.customTarget||'').trim();
            if(target)self.playGroup(target);
        });
    }
    if(!a||typeof a.playAnim!=='function')return;
    this.wasOwn=Object.prototype.hasOwnProperty.call(a,'playAnim');
    this.original=a.playAnim;
    // The controller is replaced at points. Only wrap this assistant instance.
    this.wrapper=function (name) {
        if(!self.bound||!self.request(name,false))return self.original.apply(this,arguments);
    };
    a.playAnim=this.wrapper;
};

CtAnimVariants.prototype.accepts=function (name) {
    if(this.receiveAssistant===false || typeof name!=='string')return false;
    var list=(this.assistantActions||'').trim();
    return !list || list.split(/[\s,，、]+/).indexOf(name)>=0;
};

CtAnimVariants.prototype.request=function (name,direct) {
    if(!this.bound||typeof name!=='string')return false;
    this.speaking=false;
    var p=this.pending,a=this.assistant;
    if(p && p.frame===this.app.frame && p.base===name && p.controller===(a && a._controller)) {
        if(p.target && this.available(p.target))return true;
        this.cancel();
        return false;
    }
    this.cancel();
    if(this.issued && this.entity.anim)this.entity.anim.resetTrigger(this.issued);
    this.issued=null;
    if(!direct && (this.listenController===false || !this.accepts(name)))return false;
    var target=name==='explain' && (this.explainTarget||'').trim();
    if(target && this.available(target))return this.playGroup(target);
    if(!this.groups[name])return false;
    var layer=this.entity.anim && this.entity.anim.baseLayer;
    if(a && a._isMoving && (name==='walk'||name==='run') && layer && this.baseOf(layer.activeState)===name)return true;
    return this.playGroup(name);
};


CtAnimVariants.prototype.available=function (name) {
    var anim=this.entity.anim,layer=anim && anim.baseLayer;
    return !!(anim && anim.enabled && anim.playing && layer &&
        (!layer.states||layer.states.indexOf(name)>=0) &&
        (!anim.animationAssets||anim.animationAssets['Base:'+name] && anim.animationAssets['Base:'+name].asset));
};

CtAnimVariants.prototype.getNames=function (key) {
    return this.groups[key]?this.groups[key].slice():this.available(key)?[key]:[];
};

CtAnimVariants.prototype.playGroup=function (key) {
    if(!this.enabled || !this.available(key))return false;
    this.cancel();
    var layer=this.entity.anim.baseLayer,list=this.groups[key],name=key;
    if(list) {
        // The graph can return a one-shot variant to idle by itself. Keep
        // the group's cursor so this does not always select idle_1 again.
        var active=list.indexOf(layer.activeState),count=list.length;
        var previous=this.last[key]===undefined?active:this.last[key];
        var i=(previous+1)%count;
        if(this.randomize) {
            var avoid=active<0?previous:active;
            i=avoid<0?Math.floor(Math.random()*count):(avoid+1+Math.floor(Math.random()*(count-1)))%count;
        } else if(i===active)i=(i+1)%count;
        name=list[i];
        if(!this.available(name))name=key;
    }
    return this.playExact(name);
};

CtAnimVariants.prototype.playExact=function (name) {
    if(!this.enabled || !this.available(name))return false;
    this.speaking=false;
    this.cancel();
    var anim=this.entity.anim,layer=anim.baseLayer,from=layer.activeState;
    if(this.issued && this.issued!==name)anim.resetTrigger(this.issued);
    var key=this.parents[name];
    if(key)this.last[key]=this.groups[key].indexOf(name);
    if(from===name)return true;
    // Use the real graph for all triggered states (including directed edges).
    // Older graphs have no trigger for re-entering the intro.
    if(name==='start' && !(anim.parameters && anim.parameters.start)) {
        layer.transition(name,this.startTime);
    } else {
        anim.setTrigger(name,true);
        this.issued=name;
    }
    return true;
};

// Single-frame triggers are consumed in animationUpdate.
CtAnimVariants.prototype.postUpdate=function () {
    this.issued=null;
};

CtAnimVariants.prototype.update=function (dt) {
    var p=this.pending;
    if(!p) {
        if(this.autoExplain)this.followSpeech(dt);
        return;
    }
    if(typeof p.frame==='number' && p.frame===this.app.frame)return;
    this.cancel();
    var a=this.assistant;
    if(p.controller!==(a && a._controller))return;
    if(p.target && !this.playGroup(p.target) && this.original && a)this.original.call(a,p.base);
};

// Variant templates own speech transitions here. Existing installations of
// ctExplainOnSpeech know only literal idle/explain and remain untouched.
CtAnimVariants.prototype.followSpeech=function (dt) {
    var anim=this.entity.anim,layer=anim && anim.baseLayer;
    if(!layer || !anim.enabled || !anim.playing)return;
    var state=this.baseOf(layer.activeState);
    var player=this.entity.audioPlayer,slot=player && player.getSlot((this.speechSlot||'').trim()||'assistant');
    if(!slot || !slot.isPlaying || slot.isPaused) {
        if(!this.speaking)return;
        if(state!=='explain') {this.speaking=false;return;}
        this.quiet+=dt;
        if(this.quiet>=(this.releaseDelay==null?0.12:Math.max(0,this.releaseDelay)) || (slot && slot.isPaused)) {
            this.speaking=false;
            if(!this.bound || !this.playGroup('idle'))anim.setTrigger('idle',true);
        }
        return;
    }
    this.quiet=0;
    if(state==='explain'||layer.transitioning)return;
    var clips=anim.animationAssets,assistant=this.entity.script.sdsAssistant;
    if(!clips || (assistant && assistant._isMoving))return;
    var idle=clips['Base:idle'],active=clips['Base:'+layer.activeState];
    if(state!=='idle' && !((state==='start'||state==='stop') && active && idle && active.asset===idle.asset))return;
    if(!this.bound || !this.playGroup('explain'))anim.setTrigger('explain',true);
    this.speaking=true;
};
