// Instance-local animation overrides for Tiny's sdsAssistant. No controller
// listeners are removed: Tiny replaces the controller when entering a point.
var CtAnimVariants=pc.createScript('ctAnimVariants');
CtAnimVariants.attributes.add('overrideEnabled',{"name":"overrideEnabled","type":"boolean","default":true,"title":"自定义动作播放","description":"开启后可以选择导航、点播和互动时播放的动作。关闭后沿用角色原来的动作，语音联动仍然有效。"});
CtAnimVariants.attributes.add('randomize',{"name":"randomize","type":"boolean","default":false,"title":"随机换动作","description":"同一组有多段动画时，勾选后随机挑选，尽量避开上一段。不勾选则按顺序轮换。选具体编号时只播那一段。","visibleif":"overrideEnabled"});

CtAnimVariants.attributes.add('receiveStart',{"name":"receiveStart","type":"boolean","default":true,"title":"自选入场动作","description":"开始导航时播放下方选定的动作。不勾选则沿用原动作。角色刚加载时的入场动画不受影响。","visibleif":"overrideEnabled"});
CtAnimVariants.attributes.add('targetStart',{"name":"targetStart","type":"string","default":"","title":"入场时播放","description":"选择入场动作。选入场组可以轮换，选入场 1 则固定播放这一段。","visibleif":"overrideEnabled && receiveStart"});
CtAnimVariants.attributes.add('receiveWait',{"name":"receiveWait","type":"boolean","default":true,"title":"自选等待动作","description":"角色停下来等游客时使用下方动作。不勾选则沿用原来的待机动作。","visibleif":"overrideEnabled"});
CtAnimVariants.attributes.add('targetWait',{"name":"targetWait","type":"string","default":"","title":"等游客时播放","description":"可以选择待机组轮换，也可以选某段招手动作。仅在导航等待时生效。","visibleif":"overrideEnabled && receiveWait"});
CtAnimVariants.attributes.add('receiveWalk',{"name":"receiveWalk","type":"boolean","default":true,"title":"自选行走动作","description":"开始走路时播放下方选定的动作。只改变动画，不改变移动速度和方向。","visibleif":"overrideEnabled"});
CtAnimVariants.attributes.add('targetWalk',{"name":"targetWalk","type":"string","default":"","title":"走路时播放","description":"选择与行走速度相配的动作。选行走组可轮换，选具体编号可固定播放。","visibleif":"overrideEnabled && receiveWalk"});
CtAnimVariants.attributes.add('receiveRun',{"name":"receiveRun","type":"boolean","default":true,"title":"自选跑步动作","description":"开始跑步时播放下方选定的动作。只改变动画，不改变移动速度和方向。","visibleif":"overrideEnabled"});
CtAnimVariants.attributes.add('targetRun',{"name":"targetRun","type":"string","default":"","title":"跑步时播放","description":"选择与跑步速度相配的动作。选跑步组可轮换，选具体编号可固定播放。","visibleif":"overrideEnabled && receiveRun"});
CtAnimVariants.attributes.add('receiveStop',{"name":"receiveStop","type":"boolean","default":true,"title":"自选到达动作","description":"每到一个导览点就使用下方动作。若紧接着开始讲解，到达动作可能被跳过。","visibleif":"overrideEnabled"});
CtAnimVariants.attributes.add('targetStop',{"name":"targetStop","type":"string","default":"","title":"到达点位时播放","description":"适合选择指引、庆祝或停步动作。整条路线结束时的动作可以另外设置。","visibleif":"overrideEnabled && receiveStop"});
CtAnimVariants.attributes.add('receiveOver',{"name":"receiveOver","type":"boolean","default":true,"title":"自选结束动作","description":"整条导览路线结束时播放下方动作。中途到达单个点位不受影响。","visibleif":"overrideEnabled"});
CtAnimVariants.attributes.add('targetOver',{"name":"targetOver","type":"string","default":"","title":"路线结束时播放","description":"适合选择挥手告别、鞠躬等动作。留空沿用创建角色时的设置。","visibleif":"overrideEnabled && receiveOver"});

CtAnimVariants.attributes.add('receiveAssistant',{"name":"receiveAssistant","type":"boolean","default":true,"title":"自定义点播动作","description":"当项目点名播放某个动作时，按以下设置选择动画。关闭后沿用原有点播方式，导航动作仍可单独设置。","visibleif":"overrideEnabled"});
CtAnimVariants.attributes.add('listenController',{"name":"listenController","type":"boolean","default":true,"title":"导览助手点播","description":"点位讲解通常使用这个来源，建议保留。关闭后助手仍可按原方式播放。","visibleif":"overrideEnabled && receiveAssistant"});
CtAnimVariants.attributes.add('listenApp',{"name":"listenApp","type":"boolean","default":true,"title":"全场统一点播","description":"响应发给整个场景的动作通知。多个角色都开启时，可能同时做动作。","visibleif":"overrideEnabled && receiveAssistant"});
CtAnimVariants.attributes.add('listenEntity',{"name":"listenEntity","type":"boolean","default":true,"title":"单独点播本角色","description":"响应单独发给本角色模型的动作通知。适合场景里有多个角色、各自播放不同动作的情况。","visibleif":"overrideEnabled && receiveAssistant"});
CtAnimVariants.attributes.add('assistantActions',{"name":"assistantActions","type":"string","default":"","title":"哪些动作可替换","description":"不勾选表示全部动作。只想更换讲解动作时，只勾选讲解。这里的选择不影响导航、互动和语音联动。","visibleif":"overrideEnabled && receiveAssistant"});
CtAnimVariants.attributes.add('explainTarget',{"name":"explainTarget","type":"string","default":"","title":"点播讲解时播放","description":"收到讲解点播后使用这里选的动画。请确保上方允许讲解。只换动作，不切换录音。","visibleif":"overrideEnabled && receiveAssistant"});

CtAnimVariants.attributes.add('customEnabled',{"name":"customEnabled","type":"boolean","default":false,"title":"启用互动动作","description":"当项目发出约定的互动通知时，角色会播放选定的动画。例如点击角色后挥手。项目需要已有对应的互动。","visibleif":"overrideEnabled"});
CtAnimVariants.attributes.add('customEvent',{"name":"customEvent","type":"string","default":"","title":"互动名称","description":"复制项目中已有的互动名称，例如 guide:wave。大小写必须完全一致。请勿使用以 navigator_ 或 assistant_ 开头的名称。","visibleif":"overrideEnabled && customEnabled"});
CtAnimVariants.attributes.add('customEntity',{"name":"customEntity","type":"boolean","default":true,"title":"只收本角色的通知","description":"勾选时只响应单独发给本角色的通知。取消勾选后只响应发给全场的通知，多个角色可能一起做动作。","visibleif":"overrideEnabled && customEnabled"});
CtAnimVariants.attributes.add('customTarget',{"name":"customTarget","type":"string","default":"","title":"互动时播放","description":"选择收到互动通知后要播放的动作。选整组可以轮换，选具体编号只播这一段。未选择时不会播放。","visibleif":"overrideEnabled && customEnabled"});

CtAnimVariants.attributes.add('autoExplain',{"name":"autoExplain","type":"boolean","default":false,"title":"有语音时自动讲解","description":"角色待机时听到讲解音频就切换讲解动作，播完后返回待机。已有讲解动作安排时建议关闭，避免重复切换。"});
CtAnimVariants.attributes.add('speechSlot',{"name":"speechSlot","type":"string","default":"assistant","title":"语音通道名称","description":"通常保留 assistant。只有角色使用其他语音通道时才需要修改，外部播放器的声音不会触发。","visibleif":"autoExplain"});
CtAnimVariants.attributes.add('releaseDelay',{"name":"releaseDelay","type":"number","default":0.12,"title":"播完后等待（秒）","description":"录音结束后等多久再回待机。默认 0.12 秒，减少短句间的反复切换。填 0 立即返回，暂停播放时不等待。","visibleif":"autoExplain","min":0,"precision":2,"step":0.01});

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
    this.cancel();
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
    this.explainLoop=null;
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
    if(target && (target!=='explain' || !this.groups.explain) && this.available(target))return this.playGroup(target);
    if(!this.groups[name])return false;
    var anim=this.entity.anim,layer=anim && anim.baseLayer;
    if(a && a._isMoving && (name==='walk'||name==='run') && layer && this.baseOf(layer.activeState)===name)return true;
    var played=this.playGroup(name);
    if(played && name==='explain' && anim.getTrigger && !(a && a._isMoving)) {
        // Tiny can leave an arrival trigger queued when a point takes over.
        // Only discard earlier rest poses, never a separate arrival gesture.
        var clips=anim.animationAssets,idle=clips && clips['Base:idle'],stop=clips && clips['Base:stop'];
        if(idle && idle.asset && anim.parameters) {
            if(anim.parameters.idle && anim.getTrigger('idle'))anim.resetTrigger('idle');
            if(stop && stop.asset===idle.asset && anim.parameters.stop && anim.getTrigger('stop'))anim.resetTrigger('stop');
        }
    }
    return played;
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
        if(!this.available(name)) {
            name=key;
            if(key==='explain') {
                for(var j=1;j<count;j++) {
                    var next=list[(i+j)%count];
                    if(next!==layer.activeState && this.available(next)){name=next;break;}
                }
            }
        }
    }
    var changed=layer.activeState!==name;
    var played=this.playExact(name);
    if(played && changed && key==='explain' && list) {
        this.explainLoop={name:name,controller:this.assistant && this.assistant._controller};
    }
    return played;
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

// A point sends one explain command, often before its audio starts. Let the
// actual Base clip clock advance the group until the controller takes over.
CtAnimVariants.prototype.advanceExplain=function () {
    var loop=this.explainLoop,anim=this.entity.anim,layer=anim && anim.baseLayer,a=this.assistant;
    if(!loop || this.issued)return;
    if(!layer || layer.activeState!==loop.name || (a && (a._isMoving || a._controller!==loop.controller))) {
        this.explainLoop=null;
        return;
    }
    if(!anim.enabled || !anim.playing || layer.playing===false || layer.transitioning)return;
    var duration=layer.activeStateDuration;
    if(!(duration>0 && layer.activeStateCurrentTime>=duration))return;
    // Keep ownership of audio-triggered speech so releaseDelay still applies.
    var speaking=this.speaking;
    this.playGroup('explain');
    this.speaking=speaking;
};

CtAnimVariants.prototype.update=function (dt) {
    var p=this.pending;
    if(!p) {
        if(this.autoExplain)this.followSpeech(dt);
        if(this.explainLoop)this.advanceExplain();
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
