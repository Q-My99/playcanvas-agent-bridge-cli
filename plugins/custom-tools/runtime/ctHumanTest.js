// Custom Tools · TestScene. Only the tagged test rig creates browser UI.
var CtHumanTest = pc.createScript('ctHumanTest');
CtHumanTest.attributes.add('preferred',{type:'entity',title:'优先测试的角色'});
CtHumanTest.attributes.add('audioSources',{
    type:'json',array:true,title:'讲解音频列表',description:'每项填一个音频 URL 或拖入工程音频。Launch 默认选中第一条可用录音，空行会跳过。',
    schema:[
        {name:'name',type:'string',title:'显示名称',description:'可选，例如「展厅开场」。留空时使用文件名。'},
        {name:'url',type:'string',title:'音频 URL',description:'填写允许 Launch 跨域读取的 HTTPS 音频直链。请勿填写私密凭据。'},
        {name:'asset',type:'asset',assetType:'audio',title:'工程音频',description:'也可拖入 Assets 中的音频。两项都填时优先使用 URL。'}
    ]
});
(function (Lab) {
    if (typeof document==='undefined')return;
    const tag='custom-tools-human-test';
    const markup='__LAB_MARKUP__';
    const demo='__LAB_SAMPLE__';
    const titles={start:'入场',idle:'待机',walk:'行走',run:'跑步',stop:'到达',explain:'讲解',think:'思考',listen:'倾听'};
    const nav={start:'start',walk:'walk',run:'run',wait:'idle',stop:'stop',over:'stop'};
    const labels={start:'入场',walk:'行走',run:'跑步',wait:'等待',stop:'到达',over:'结束'};
    const tour=[['start',2],['walk',3],['run',2.4],['wait',2.5],['walk',2],['stop',2],['over',1.5]];
    const limit=(v,a,b)=>Math.max(a,Math.min(b,v));
    const display=k=>Object.prototype.hasOwnProperty.call(titles,k)?titles[k]+' · '+k:k;
    const findActors=app=>app.root.findComponents('script').filter(c=>c.entity.anim && c.has('sdsAssistant')).map(c=>c.entity);
    // Tiny dereferences entity.model._model.morphInstances during initialize.
    // Keep the component order intact and let the Model component continue loading.
    const deferred=new WeakSet();
    const loadedModel=e=>e.model?.model ?? e.model?._model;
    // Hosts supporting Render-only actors don't have a legacy Model to wait for.
    const modelReady=e=>e.model?!!loadedModel(e)?.morphInstances:!!e.render;
    function deferUntilLoaded(e){
        if(e.script.enabled && !modelReady(e)){
            deferred.add(e.script);
            e.script.enabled=false;
        }
    }
    '__LAB_FACE__'
    // A template dropped on Root also needs TinyAppRoot before Tiny initializes.
    const app=pc.AppBase && pc.AppBase.getApplication();
    if(app && !app._inTools)app.once('start',function(){
        const rig=app.root.findByTag(tag)[0],host=app.root.findByName('TinyAppRoot');
        if(!rig?.script?.has('ctHumanTest') || rig.script.ctHumanTest?.enabled===false)return;
        for(const model of findActors(app)){
            deferUntilLoaded(model);
            const root=model.parent===host?.parent?model:model.parent;
            if(host && root && root!==host && root.parent===host.parent)root.reparent(host);
        }
    });

    Lab.prototype.initialize=function(){
        if(!this.entity.tags.has(tag) || this.app._inTools)return;
        const container=document.createElement('div');
        container.id='ct-human-test';
        document.body.append(container);
        const shadow=container.attachShadow({mode:'open'});
        shadow.innerHTML=markup;
        const ui=Object.fromEntries([...shadow.querySelectorAll('[id]')].map(n=>[n.id,n]));
        this.ui=ui;
        this.stage=this.app.root.findByName('TinyAppRoot');
        this.cam=this.app.root.findByTag('ct-lab-camera')[0];
        this.host=container;
        this.elapsed=0;this.frames=0;this.timer=0;this.token=0;
        this.on('destroy',this.cleanup,this);
        this.app.once('postinitialize',this.begin,this);
        this.app.on('update',this.tick,this);
        this.on('disable',()=>{container.hidden=true;if(this.role)this.stop();});
        this.on('enable',()=>{container.hidden=false;});
        const note=(s,bad=false)=>{ui.notice.textContent=s;ui.notice.classList.toggle('bad',bad);};
        this.note=note;
        note('正在读取状态机与表情通道…');
        for(const tab of shadow.querySelectorAll('[data-tab]')){
            tab.onclick=()=>{
                for(const t of shadow.querySelectorAll('[data-tab]'))t.classList.toggle('active',t===tab);
                for(const section of shadow.querySelectorAll('[data-page]'))section.hidden=section.dataset.page!==tab.dataset.tab;
                shadow.querySelector('main').scrollTop=0;
                if(this.role)this.view(tab.dataset.tab==='morph');
            };
        }
        ui.actor.onchange=()=>this.choose(Number(ui.actor.value));
        ui.hide.onclick=()=>{ui.lab.classList.toggle('clean');this.layout();};
        ui.body.onclick=()=>this.view(false);ui.face.onclick=()=>this.view(true);ui.resetView.onclick=()=>this.view(false);
        ui.stop.onclick=ui.resetTour.onclick=()=>this.stop();
        ui.tour.onclick=()=>{
            if(this.route){this.route.paused=!this.route.paused;this.layer.playing=!this.route.paused;ui.tour.textContent=this.route.paused?'▶　继续巡游':'Ⅱ　暂停巡游';return;}
            this.stop();this.view(false);this.route={index:0,remaining:tour[0][1],paused:false};
            ui.tour.textContent='Ⅱ　暂停巡游';this.navigate('start');
        };
        for(const [index,[key]] of tour.entries()){
            const part=document.createElement('span');part.title=(index+1)+' '+labels[key];ui.route.append(part);
        }
        for(const key of Object.keys(nav))this.tile(ui.steps,labels[key],'navigator_'+key,()=>{
            this.cancel();this.navigate(key);
        });
        ui.pause.onclick=()=>{this.layer.playing=!this.layer.playing;};
        ui.restart.onclick=()=>{const name=this.layer.activeState;this.cancel();this.play(name,0);};
        ui.speed.oninput=()=>{if(this.model)this.model.anim.speed=Number(ui.speed.value);ui.speedLabel.textContent=Number(ui.speed.value).toFixed(2)+' ×';};
        ui.mixMode.onchange=()=>{ui.mixTimeBox.hidden=ui.mixMode.value!=='custom';this.mixInfo();};
        ui.from.onchange=ui.to.onchange=ui.mixTime.oninput=()=>this.mixInfo();
        ui.swap.onclick=()=>{const from=ui.from.value;ui.from.value=ui.to.value;ui.to.value=from;this.mixInfo();};
        ui.transition.onclick=()=>this.transition();
        this.setupVoices();
        ui.byVoice.onchange=()=>{ui.talk.disabled=ui.byVoice.checked||!ui.talk.options.length;};
        ui.loopTest.onclick=()=>this.testExplainLoop();
        ui.speak.onclick=()=>this.speak();
        ui.openJaw.oninput=()=>{if(this.speech)this.cancel();this.cycle=false;this.jaw=Number(ui.openJaw.value);ui.jawLabel.textContent=Math.round(this.jaw*100)+'%';ui.jawCycle.textContent='连续开合';};
        ui.jawCycle.onclick=()=>{if(this.speech)this.cancel();if(this.cycle){this.releaseJaw();return;}this.cycle=true;ui.jawCycle.textContent='停止开合';};
        ui.freeJaw.onclick=()=>this.releaseJaw();
        ui.blinkL.onclick=()=>this.blink(1);ui.blinkR.onclick=()=>this.blink(2);ui.blinkBoth.onclick=()=>this.blink(3);
        ui.repeatBlink.onchange=()=>{
            this.face.auto=ui.repeatBlink.checked;
            this.nextBlink=this.face.values.blinkEyes?.blinkDelay??4;
            this.eye=null;this.write(1,null);this.write(2,null);this.faceStatus();
        };
        ui.tuneTab.onclick=ui.manualTab.onclick=e=>{
            const manual=e.currentTarget===ui.manualTab;
            ui.faceTune.hidden=manual;ui.faceManual.hidden=!manual;
            ui.tuneTab.classList.toggle('active',!manual);ui.manualTab.classList.toggle('active',manual);
            if(!manual)this.releaseJaw();
        };
        this.resize=new ResizeObserver(()=>this.layout());this.resize.observe(ui.screen);
        let drag;
        ui.screen.onpointerdown=e=>{
            if(e.target.closest('button,select,input'))return;
            drag={x:e.clientX,y:e.clientY};ui.screen.setPointerCapture(e.pointerId);
        };
        ui.screen.onpointermove=e=>{
            if(!drag || !this.role)return;
            this.yaw+=(e.clientX-drag.x)*.009;
            this.pitch=limit(this.pitch+(e.clientY-drag.y)*.006,-.48,1.1);
            drag.x=e.clientX;drag.y=e.clientY;
        };
        ui.screen.onlostpointercapture=()=>{drag=null;};
        ui.screen.onwheel=e=>{e.preventDefault();this.zoom=limit(this.zoom*Math.exp(e.deltaY*.001),.3,3);};
    };

    Lab.prototype.tile=function(parent,label,detail,click){
        const button=document.createElement('button'),sub=document.createElement('small');
        button.textContent=label;sub.textContent=detail;button.append(sub);button.onclick=click;parent.append(button);
        return button;
    };
    Lab.prototype.begin=function(){
        const ui=this.ui;
        if(!this.cam){this.note('缺少测试相机，请重新构建 TestScene。',true);return;}
        for(const c of this.app.root.findComponents('camera'))if(c.entity!==this.cam)c.enabled=false;
        this.app.scene.ambientLight.set(.52,.55,.61);
        if(this.stage){
            this.stage.setLocalPosition(0,0,0);this.stage.setLocalEulerAngles(0,0,0);this.stage.setLocalScale(1,1,1);
        }
        this.actors=findActors(this.app).map(model=>({model,
            root:model.parent===this.stage||model.parent===this.app.root?model:model.parent}));
        for(const [i,a] of this.actors.entries()){
            ui.actor.add(new Option(a.root.name+'  /  '+a.model.name,String(i)));

        }
        this.layout();
        if(!this.actors.length){
            ui.empty.hidden=false;ui.lab.querySelector('main').inert=true;
            ui.actor.add(new Option('未找到数字人',''));ui.stop.disabled=true;
            this.note('可拖入一个或多个含 sdsAssistant 的模板，然后重新 Launch。');return;
        }
        this.createShadow();
        this.choose(Math.max(0,this.actors.findIndex(a=>a.root===this.preferred||a.model===this.preferred)));
    };
    Lab.prototype.createShadow=function(){
        const canvas=document.createElement('canvas');canvas.width=canvas.height=128;
        const ctx=canvas.getContext('2d'),ink=ctx.createRadialGradient(64,64,0,64,64,64);
        ink.addColorStop(0,'rgba(0,0,0,.87)');ink.addColorStop(.48,'rgba(0,0,0,.46)');ink.addColorStop(1,'rgba(0,0,0,0)');
        ctx.fillStyle=ink;ctx.fillRect(0,0,128,128);
        const texture=this.shadowMap=new pc.Texture(this.app.graphicsDevice,{width:128,height:128,mipmaps:false});
        texture.setSource(canvas);
        const mat=this.shadowMat=new pc.StandardMaterial();
        mat.useLighting=false;mat.diffuse.set(0,0,0);mat.opacityMap=texture;mat.opacityMapChannel='a';
        mat.blendType=pc.BLEND_NORMAL;mat.depthWrite=false;mat.update();
        this.shadow=new pc.Entity('Test contact shadow',this.app);
        this.shadow.addComponent('render',{type:'plane',castShadows:false,receiveShadows:false});
        this.shadow.render.material=mat;this.app.root.addChild(this.shadow);
    };
    Lab.prototype.layout=function(){
        if(!this.cam || !this.ui)return;
        const rect=this.ui.screen.getBoundingClientRect();
        this.cam.camera.rect=new pc.Vec4(0,1-rect.height/innerHeight,rect.width/innerWidth,rect.height/innerHeight);
        this.aspect=rect.width/Math.max(1,rect.height);
    };
    Lab.prototype.choose=function(index){
        const ui=this.ui;
        if(this.role){
            const auto=this.face?.auto;
            this.stop();if(this.face)this.face.auto=auto;
            this.model.anim.speed=this.originalSpeed;
        }
        const selected=this.actors[index];if(!selected)return;
        ui.actor.value=String(index);
        for(const a of this.actors)a.root.enabled=a===selected;
        this.role=selected.root;this.model=selected.model;this.model.enabled=true;
        this.assistant=this.model.script.sdsAssistant;
        this.originalSpeed=this.model.anim.speed;
        this.layer=this.model.anim.baseLayer;
        this.x=0;this.distance=0;this.facing=0;this.heading=0;
        this.role.setPosition(0,0,0);this.role.setEulerAngles(0,0,0);
        this.height=1.8;this.center=0.9;this.floor=0;
        this.view(false);
        this.ready=false;this.width=0;this.bounds();this.waiting=0;this.lastState='';this.channels=null;
        ui.lab.querySelector('main').inert=true;
        ui.clips.replaceChildren();ui.speed.value='1';ui.speed.oninput();
        ui.stop.disabled=true;
        this.note('等待角色资源加载…');
    };
    Lab.prototype.bounds=function(){
        const list=(this.model.model||this.model.render)?.meshInstances||[];
        let b;
        for(const mesh of list)if(mesh.aabb){if(!b)b=mesh.aabb.clone();else b.add(mesh.aabb);}
        if(!b||b.halfExtents.y<=.001)return;
        this.height=b.halfExtents.y*2;
        this.center=b.center.y;this.floor=b.center.y-b.halfExtents.y;
        this.shadow.setLocalScale(this.height*.76,1,this.height*.39);
        this.width=2*Math.max(b.halfExtents.x,b.halfExtents.z);
    };
    Lab.prototype.connect=function(){
        const ui=this.ui,anim=this.model.anim;
        const states=this.layer.states.filter(k=>anim.animationAssets?.['Base:'+k]?.asset && !['ANY','END','START'].includes(k));
        states.sort((a,b)=>Number(b==='start')-Number(a==='start'));
        if(!states.length)return false;
        this.states=states;this.ready=true;this.bounds();
        // Skinned bounds can still reflect the unposed mesh at startup.
        // Refit once after rendering the first animated pose, never per gesture.
        this.refit=true;
        const base=anim.stateGraph?.layers?.find(l=>l.name==='Base');
        this.looping=new Set((base?.states||[]).filter(s=>s.loop).map(s=>s.name));
        ui.lab.querySelector('main').inert=false;ui.stop.disabled=false;
        ui.total.textContent=states.length+' 个状态';
        for(const sel of [ui.talk,ui.from,ui.to]) {
            sel.replaceChildren();
            for(const k of states)sel.add(new Option(display(k),k));
        }
        ui.from.value=states.includes('idle')?'idle':states[0];
        ui.to.value=states.includes('walk')?'walk':states.find(k=>k!==ui.from.value)||ui.from.value;
        ui.talk.value=states.includes('explain')?'explain':ui.from.value;
        const variants=this.model.script.ctAnimVariants;
        const count=variants?.groups?.explain?.filter(k=>states.includes(k)).length||0;
        ui.loopTest.disabled=!states.includes('explain');
        ui.loopHint.textContent=ui.loopTest.disabled?'未绑定 explain。':
            '无声测试，只点播一次 explain。'+(count<2?'未配置多段讲解组。':
            !variants.advanceExplain?'请在工程依赖中更新 ctAnimVariants。':
            !variants.bound||variants.listenController===false||!variants.accepts('explain')?'当前未接管助手讲解指令。':
            variants.explainTarget?.trim() && variants.explainTarget.trim()!=='explain'?'按点播映射播放 '+variants.explainTarget+'。':
            count+' 段动作，'+(variants.randomize?'随机切换。':'按顺序轮换。'));
        ui.loopCount.textContent='等待测试';
        ui.loopTrace.textContent='开始测试或播放讲解后显示';
        ui.transition.disabled=states.length<2;
        this.mixInfo();
        this.buttons=Object.create(null);
        for(const k of states){
            const id=anim.animationAssets['Base:'+k].asset;
            this.buttons[k]=this.tile(ui.clips,display(k),'#'+id,()=>{this.cancel();this.play(k);this.note('点播 '+k);});
        }
        const morphs=new Set([...(this.model.model?.model?.morphInstances||[]),
            ...(this.model.model||this.model.render)?.meshInstances?.map(x=>x.morphInstance).filter(Boolean)||[]]);
        this.channels=['jawOpen','eyeBlinkLeft','eyeBlinkRight'].map(key=>[...morphs].filter(m=>m.morph?.targets?.some(t=>t.name===key)||m._weightMap?.has(key)).map(m=>({m,key})));
        const [mouth,left,right]=this.channels.map(c=>!!c.length);
        ui.jawCycle.disabled=ui.openJaw.disabled=ui.freeJaw.disabled=!mouth;
        ui.blinkL.disabled=!left;ui.blinkR.disabled=!right;ui.blinkBoth.disabled=ui.repeatBlink.disabled=!(left&&right);
        ui.channels.textContent=['jawOpen','eyeBlinkLeft','eyeBlinkRight'].map((k,i)=>k+' × '+this.channels[i].length).join('  ·  ')+
            (this.model.script.blinkEyes?' · 已挂载眨眼脚本':' · 未挂载眨眼脚本')+'。缺少通道时对应控制不可用。';
        ui.speechHint.textContent=(this.model.script.sdsLipSync?'sdsLipSync':this.model.script.ctMouthDriver?'ctMouthDriver':'助手原生播放')+
            ' · '+(mouth?'可观察 jawOpen 实时权重':'无 jawOpen，可观察讲解动画或贴图表现');
        this.buildFace();
        this.note('已载入 '+states.length+' 个动作 · 不会修改原模板');
        return true;
    };
    Lab.prototype.view=function(face){
        this.closeup=face;this.zoom=1;this.yaw=0;this.pitch=face ? .02 : .115;
        this.ui.face.classList.toggle('active',face);this.ui.body.classList.toggle('active',!face);
    };
    Lab.prototype.camera=function(){
        const h=this.height,aspect=this.aspect||1;
        const target=this.center+h*(this.closeup ? .345 : .035);
        const distance=(this.closeup?h*.53:Math.max(h*2.05,(this.width||h*.6)*1.75/aspect))*this.zoom;
        const d=distance*Math.cos(this.pitch);
        this.cam.camera.nearClip=Math.max(.001,h*.007);
        this.cam.camera.farClip=Math.max(100,distance+h*15);
        this.cam.setPosition(this.x+Math.sin(this.yaw)*d,target+Math.sin(this.pitch)*distance,-Math.cos(this.yaw)*d);
        this.cam.lookAt(this.x,target,0);
    };
    Lab.prototype.play=function(name,time){
        if(!this.layer || !this.states?.includes(name))return;
        const anim=this.model.anim;
        this.layer.playing=anim.playing=true;
        for(const k of this.states)if(anim.parameters?.[k]?.type==='TRIGGER' && anim.getTrigger(k))anim.resetTrigger(k);
        if(this.layer.activeState===name){this.layer.activeStateCurrentTime=0;return;}
        if(time!=null || !anim.parameters?.[name])this.layer.transition(name,time||0);
        else anim.setTrigger(name,true);
    };
    Lab.prototype.request=function(key){
        if(!this.states.includes(key)){this.note('未绑定 '+key+' 动画',true);return;}
        if(key!=='start' && this.assistant?.playAnim)this.assistant.playAnim(key);
        else this.play(key);
    };
    Lab.prototype.navigate=function(key){
        const ui=this.ui,name=nav[key];
        this.action=key;this.heading=key==='walk'||key==='run'?-90:0;
        if(key==='wait'||key==='stop'||key==='over')this.heading=-this.yaw*180/Math.PI;
        ui.navState.textContent=labels[key];
        this.app.fire('navigator_'+key);
        if(key==='start'){
            const c=this.model.script.ctAnimVariants;
            if(!c?.pending?.target)this.play(name,0);
        }else this.request(name);
        const selected=this.model.script.ctAnimVariants?.pending?.target||name;
        this.note('navigator_'+key+'  →  '+selected+'　·　实际播放状态见画面下方');
    };
    Lab.prototype.mixInfo=function(){
        const ui=this.ui,a=ui.from.value,b=ui.to.value;
        const layer=this.model.anim.stateGraph?.layers?.find(l=>l.name==='Base');
        const transitions=layer?.transitions||[];
        const edge=transitions.find(t=>t.from===a&&t.to===b&&t.conditions?.some(c=>c.parameterName===b)) ||
            transitions.find(t=>t.from==='ANY'&&t.to===b);
        ui.mixInfo.textContent=ui.mixMode.value==='custom'?'仅本次预览采用指定秒数，不改动原状态机。':
            edge?(edge.from==='ANY'?'通用过渡':'定向过渡')+' · '+(edge.time||0)+' 秒':'目标没有匹配的 Trigger 时将直接切换。';
    };
    Lab.prototype.transition=function(){
        const ui=this.ui,from=ui.from.value,to=ui.to.value;
        if(from===to){this.note('请选两个不同的动作。',true);return;}
        if(!ui.hold.value || !ui.hold.validity.valid || (ui.mixMode.value==='custom'&&(!ui.mixTime.value||!ui.mixTime.validity.valid))){
            this.note('请输入有效的等待与过渡秒数。',true);return;
        }
        this.cancel();this.play(from,0);
        this.mix={from,to,wait:Number(ui.hold.value),time:ui.mixMode.value==='custom'?Number(ui.mixTime.value):null,elapsed:0};
        ui.mixResult.textContent=from+'  →  '+to+' · 等待切换';
        this.note('预览过程中请观察动画姿态及过渡进度。');
    };
    const audioExt=name=>/\.(wav|mp3|m4a|ogg|aac|opus)$/i.exec(name)?.[1].toLowerCase();
    function configuredVoices(sources){
        const voices=[];
        for(const [i,item] of (sources||[]).entries()){
            const url=item?.url?.trim(),asset=item?.asset;
            if(!url && !asset)continue;
            const row={kind:url?'网址':'工程',name:item.name?.trim()||'',address:url||asset.getFileUrl?.()};
            try{
                const address=url?new URL(url):new URL(row.address,location.href);
                if(!row.address || !['http:','https:'].includes(address.protocol) || address.username || address.password)throw Error();
                if(location.protocol==='https:' && address.protocol==='http:' && !['localhost','127.0.0.1'].includes(address.hostname))throw Error();
                row.address=address.href;
                row.file=address.pathname.split('/').pop();
                try{row.file=decodeURIComponent(row.file);}catch{}
                row.name ||= (!url && asset.name) || row.file || '录音 '+(i+1);
                row.detail=url?address.host:asset.name;
            }catch{
                row.name ||= '录音 '+(i+1);
                row.error='第 '+(i+1)+' 条地址无效，请在测试台填写可访问的 HTTPS 音频直链。';
            }
            voices.push(row);
        }
        return voices;
    }
    Lab.prototype.setupVoices=function(){
        const ui=this.ui;
        this.voices=configuredVoices(this.audioSources);
        this.voices.push({kind:'内置',name:'中文样音',demo:true});
        const current=()=>this.voices[ui.voice.selectedIndex];
        const select=(row,replay=true)=>{
            ui.voice.replaceChildren();
            for(const v of this.voices){
                const prefix=v.error&&!v.local?'地址无效':v.kind;
                ui.voice.add(new Option(prefix+' · '+v.name+(v.local&&!v.extra?'（已关联）':'')));
            }
            ui.voice.selectedIndex=this.voices.indexOf(row);
            ui.voiceInfo.textContent=row.local?'本地播放 · '+row.local.name:
                row.error||row.detail||'可在编辑器的「讲解音频列表」添加网址或工程音频。';
            ui.linkVoice.hidden=!!row.extra;
            ui.linkVoice.textContent=row.local?'更换关联':'关联本地';
            ui.removeVoice.hidden=!row.local;
            ui.removeVoice.textContent=row.extra?'移除':'恢复原音';
            if(replay && this.speech)this.speak();
        };
        ui.voice.onchange=()=>select(current());
        ui.chooseFile.onclick=()=>ui.file.click();
        ui.linkVoice.onclick=()=>ui.linkFile.click();
        const valid=f=>f.size>0 && audioExt(f.name);
        const invalid='请使用非空的 MP3、WAV、M4A、AAC、Opus 或 OGG 文件。';
        ui.file.onchange=()=>{
            const files=Array.from(ui.file.files);
            ui.file.value='';
            const added=files.filter(valid).map(local=>({kind:'本地',name:local.name,local,extra:true}));
            if(added.length){this.voices.push(...added);select(added[0]);}
            if(added.length<files.length)this.note('已跳过 '+(files.length-added.length)+' 个文件。'+invalid,true);
        };
        ui.linkFile.onchange=()=>{
            const file=ui.linkFile.files[0];
            ui.linkFile.value='';
            if(!file)return;
            if(!valid(file)){this.note(invalid,true);return;}
            const row=current();row.local=file;select(row);
        };
        ui.removeVoice.onclick=()=>{
            const row=current(),index=ui.voice.selectedIndex;
            if(row.extra)this.voices.splice(index,1);
            else delete row.local;
            select(this.voices[Math.min(index,this.voices.length-1)]);
        };
        select(this.voices.find(v=>!v.error),false);
    };
    async function voiceBlob(row,signal){
        if(row.local)return row.local;
        if(row.error)throw Error(row.error);
        if(row.demo){
            const data=atob(demo),bytes=new Uint8Array(data.length);
            for(let i=0;i<data.length;i++)bytes[i]=data.charCodeAt(i);
            return new Blob([bytes],{type:'audio/mpeg'});
        }
        const response=await fetch(row.address,{signal,credentials:'same-origin'});
        if(!response.ok)throw Error('音频请求失败，HTTP '+response.status+'。请检查链接是否有效。');
        const blob=await response.blob();
        if(!blob.size || /^(text\/|application\/json)/i.test(blob.type))throw Error('链接返回的不是音频，请使用音频文件直链。');
        return blob;
    }
    Lab.prototype.testExplainLoop=function(){
        if(this.trace?.silent){this.stop();return;}
        this.cancel();
        this.startTrace(true);
        this.request('explain');
        this.note('已发送一次讲解指令。可随时停止或点播其他动作。');
    };
    Lab.prototype.startTrace=function(silent){
        this.trace={silent,states:[],changes:0};
        if(silent)this.ui.loopTest.textContent='■　结束循环测试';
        this.ui.loopCount.textContent='等待动作';
        this.ui.loopTrace.textContent='…';
    };
    // Observe the real Base layer. Never advance the group from the test rig.
    Lab.prototype.traceState=function(){
        const t=this.trace,name=this.layer.activeState;
        if(!name || name===t.states.at(-1))return;
        if(t.states.length)t.changes++;
        t.states.push(name);
        if(t.states.length>4)t.states.shift();
        this.ui.loopCount.textContent='切换 '+t.changes+' 次';
        this.ui.loopTrace.textContent=t.states.join(' → ');
    };
    Lab.prototype.speak=async function(){
        const ui=this.ui,row=this.voices[ui.voice.selectedIndex];
        this.cancel();
        const ticket=this.token;
        this.app.soundManager?.context?.resume?.().catch(()=>{});
        const s=this.speech={time:0,started:false,only:ui.byVoice.checked,controller:new AbortController()};
        ui.speak.textContent='↻　重新播放';
        ui.testTalk.textContent='停止试听';
        this.note('正在加载语音…');
        const end=(error)=>{
            if(this.token!==ticket || !this.speech)return;
            this.cancel();this.play('idle');
            this.note(error||'讲解结束，已回到待机。',!!error);
        };
        let blob;
        try{
            blob=await voiceBlob(row,s.controller.signal);
            // Tiny finishes an interrupted say() asynchronously. Enqueuing too early drops the next clip.
            if(this.pendingSay?.assistant===this.assistant)await this.pendingSay.done;
        }catch(e){
            end(e instanceof TypeError?'无法读取音频，请检查网络及跨域权限，或关联本地文件。':e.message);
            return;
        }
        if(this.token!==ticket)return;
        // Tiny checks the file extension. Keep query strings on the request and give the blob a format hint.
        const ext=audioExt(row.local?.name||row.file)||({
            'audio/wav':'wav','audio/x-wav':'wav','audio/ogg':'ogg','audio/mp4':'m4a','audio/aac':'aac','audio/opus':'opus'
        })[blob.type.split(';')[0]]||'mp3';
        const failed=()=>end('播放未成功，请检查音频格式、浏览器音频权限和助手脚本。');
        try{
            s.url=URL.createObjectURL(blob);
            s.time=0;
            this.startTrace(false);
            if(s.only)this.play('idle',0);
            else this.request(ui.talk.value);
            this.app.fire('startTakling');
            const complete=()=>s.started?end():failed();
            const job=this.assistant.say([{audioUrl:s.url+'#voice.'+ext}],complete);
            if(job?.then){
                const pending=this.pendingSay={assistant:this.assistant,done:job.then(complete,failed)};
                pending.done.then(()=>{if(this.pendingSay===pending)this.pendingSay=null;});
            }
        }catch(e){failed();}
    };
    Lab.prototype.blink=function(side){
        this.write(1,null);this.write(2,null);
        this.eye={side,time:0};
        this.nextBlink=this.face?.values.blinkEyes?.blinkLoop??4;
    };
    Lab.prototype.write=function(index,value){
        for(const item of this.channels?.[index]||[]){
            if(value==null){
                if(item.saved!=null)item.m.setWeight(item.key,item.saved);
                item.saved=null;
            }else{
                if(item.saved==null)item.saved=item.m.getWeight(item.key);
                item.m.setWeight(item.key,value);
            }
        }
    };
    Lab.prototype.releaseJaw=function(){
        this.cycle=false;this.jaw=null;this.write(0,null);
        this.ui.openJaw.value='0';this.ui.jawLabel.textContent='0%';this.ui.jawCycle.textContent='连续开合';
    };
    Lab.prototype.cancel=function(){
        const ui=this.ui;
        this.token++;
        this.trace=null;
        ui.loopTest.textContent='▶　持续测试讲解循环';
        if(this.speech){
            const speech=this.speech;
            this.speech=null;
            speech.controller.abort();
            if(speech.url){
                this.assistant?.stopSay?.();
                this.model.script.sdsLipSync?.stop?.();
                this.app.fire('stopTakling');
                URL.revokeObjectURL(speech.url);
            }
        }
        this.model?.script?.ctAnimVariants?.cancel?.();
        if(this.layer && this.states){
            for(const name of this.states)if(this.model.anim.parameters?.[name]?.type==='TRIGGER')this.model.anim.resetTrigger(name);
        }
        this.route=null;this.action=null;this.mix=null;
        if(this.layer)this.layer.playing=true;
        ui.tour.textContent='▶　开始巡游';ui.speak.textContent='▶　播放讲解';
        ui.testTalk.textContent='试听讲解';
        this.eye=null;this.write(1,null);this.write(2,null);this.releaseJaw();
        for(const part of ui.route.children)part.classList.remove('done');
        if(this.role)this.heading=0;
        ui.navState.textContent='等待开始';
    };
    Lab.prototype.stop=function(){
        this.cancel();
        this.ui.repeatBlink.checked=false;
        if(this.face){this.face.auto=false;this.faceStatus();}
        this.distance=0;this.x=0;this.facing=0;
        this.role?.setPosition(0,0,0);this.role?.setEulerAngles(0,0,0);
        if(this.ready)this.play('idle',.12);
        this.ui.mixResult.textContent='等待预览';
        this.note('已停止测试');
    };
    Lab.prototype.floorLines=function(){
        const step=this.height*.27,y=this.floor-.003;
        const offset=Math.round(this.x/step)*step;
        const light=new pc.Color(.15,.25,.29),dim=new pc.Color(.105,.16,.21);
        const line=(a,b,c,d,color)=>this.app.drawLine(new pc.Vec3(a,y,b),new pc.Vec3(c,y,d),color);
        for(let i=-13;i<=13;i++){
            const p=i*step;
            line(offset+p,-7*step,offset+p,13*step,i%5===0?light:dim);
            if(i>=-7)line(offset-13*step,p,offset+13*step,p,i===0?light:dim);
        }
        const color=new pc.Color(.24,.65,.59);
        for(let i=0;i<80;i++){
            const a=i*Math.PI/40,b=(i+1)*Math.PI/40,r=step*1.5;
            line(this.x+Math.cos(a)*r,Math.sin(a)*r,this.x+Math.cos(b)*r,Math.sin(b)*r,color);
        }
    };
    Lab.prototype.tick=function(dt){
        const ui=this.ui;
        if(!ui||!this.enabled||!this.role)return;
        this.elapsed+=dt;this.timer+=dt;this.frames++;
        if(!this.ready){
            this.waiting+=dt;
            const model=this.model,script=model.script;
            if(!modelReady(model)){
                const id=model.model?.asset;
                const reason=!model.model?'缺少 Model 组件':model.model.enabled===false?'Model 组件未启用':
                    !id?'没有绑定模型资源':this.waiting>10?'模型尚未就绪，请核对模型绑定、Preload 和网络':'';
                const ref=this.role.name+' / '+model.name+(id?' · 模型 #'+id:'');
                const message=reason?ref+' · '+reason+'。'+(this.actors.length>1?'可切换其他角色。':''):'正在加载 '+ref+'…';
                if(ui.notice.textContent!==message)this.note(message,!!reason);
                return;
            }
            if(deferred.delete(script)){
                script.enabled=true;
                this.assistant=script.sdsAssistant;
                this.waiting=0;
                this.note('正在加载角色动作…');
            }
            this.layer=model.anim?.baseLayer;
            if(!(this.layer?.playable && this.connect())){
                if(this.waiting>7)this.note('未发现可播放的 Base 动作，请检查状态机和动画资源。',true);
                return;
            }
        }
        else if(this.refit && this.states.includes(this.layer.activeState)){
            this.bounds();
            this.refit=false;
        }
        if(this.route && !this.route.paused){
            const r=this.route;
            r.remaining-=dt;
            if(r.remaining<=0){
                r.index++;
                if(r.index>=tour.length){
                    this.action=null;this.route=null;ui.tour.textContent='▶　再次巡游';
                    this.note('巡游完成 · '+this.distance.toFixed(1)+' m');
                }else{r.remaining=tour[r.index][1];this.navigate(tour[r.index][0]);}
            }
            for(let i=0;i<ui.route.children.length;i++)ui.route.children[i].classList.toggle('done',i<=r.index);
        }
        if(!this.route?.paused){
            if(this.action && ['walk','run'].includes(this.action) && ui.motion.checked && this.layer.playing){
                const run=this.action==='run';
                const step=(run?this.assistant?.runSpeed??4:this.assistant?.walkSpeed??2)*dt;
                this.distance+=step;this.x+=step;
            }
            const difference=((this.heading-this.facing)%360+540)%360-180;
            this.facing+=difference*Math.min(1,dt*10);
            this.role.setPosition(this.x,0,0);this.role.setEulerAngles(0,this.facing,0);
        }
        if(this.mix) {
            const m=this.mix;
            if(!m.sent) {
                if(this.layer.activeState===m.from)m.entered=true;
                if(m.entered && this.layer.activeState!==m.from) {
                    this.mix=null;ui.mixResult.textContent='起始动作已自动退出，请缩短等待时间。';
                }else if(m.entered && (m.wait-=dt)<=0) {
                    m.sent=true;this.play(m.to,m.time);ui.mixResult.textContent=m.from+' → '+m.to+' · 切换中';
                }else if((m.elapsed+=dt)>65){this.mix=null;ui.mixResult.textContent='起始动作未就绪。';}
            }else{
                m.duration=(m.duration||0)+dt;
                if(this.layer.activeState===m.to && !this.layer.transitioning){
                    ui.mixResult.textContent=m.from+' → '+m.to+' · 实测约 '+m.duration.toFixed(2)+' 秒（含帧延迟）';this.mix=null;
                }else if(m.duration>15){this.mix=null;ui.mixResult.textContent='切换超时，请检查过渡条件。';}
            }
        }
        if(this.speech){
            const s=this.speech;s.time+=dt;
            const slot=this.model.audioPlayer?.getSlot?.('assistant');
            const playing=this.model.script.sdsLipSync?.isPlaying||slot?.isPlaying||this.model.sound?.slot?.('assistant')?.isPlaying;
            if(s.url && playing && !s.started){s.started=true;this.note(s.only?'仅播放音频，观察是否自动切换讲解。':'正在讲解 · 观察左下角实际口型权重');}
            if(!s.started && s.time>(s.url?10:30)){this.cancel();this.play('idle');this.note(s.url?'音频启动超时，请检查运行库或更换音频。':'音频下载超时，请检查链接或关联本地文件。',true);}
        }
        if(this.cycle){
            this.jaw=.5-.5*Math.cos(this.elapsed*9);
            ui.openJaw.value=String(this.jaw);ui.jawLabel.textContent=Math.round(this.jaw*100)+'%';
        }
        if(this.jaw!=null)this.write(0,this.jaw);
        if(ui.repeatBlink.checked && !this.eye){
            if((this.nextBlink-=dt)<=0)this.blink(3);
            else {this.write(1,0);this.write(2,0);}
        }
        if(this.eye){
            const e=this.eye;e.time+=dt;
            const duration=this.face.values.blinkEyes?.blinkDuration??.1;
            const weight=1-Math.abs(Math.cos(Math.PI*Math.min(1,e.time/duration)));
            if(e.side&1)this.write(1,weight);
            if(e.side&2)this.write(2,weight);
            if(e.time>=duration){const value=ui.repeatBlink.checked?0:null;this.write(1,value);this.write(2,value);this.eye=null;}
        }
        this.shadow.setPosition(this.x,this.floor,0);
        this.camera();
        if(!this.closeup)this.floorLines();
        const l=this.layer;
        if(this.trace)this.traceState();
        if(l.activeState!==this.lastState){
            this.lastState=l.activeState;ui.active.textContent=display(l.activeState);
            for(const name of Object.keys(this.buttons))this.buttons[name].classList.toggle('active',name===l.activeState);
        }
        if(this.timer>=.25){ui.fps.textContent=Math.round(this.frames/this.timer)+' FPS';this.timer=0;this.frames=0;}
        ui.distance.textContent=this.distance.toFixed(1)+' m';
        ui.pause.textContent=l.playing?'暂停':'继续';
        ui.blend.textContent=l.transitioning?'过渡 '+Math.round(l.transitionProgress*100)+'%':'';
        const raw=l.activeStateCurrentTime||0,duration=l.activeStateDuration||0;
        const time=duration>0 && this.looping.has(l.activeState)?raw%duration:raw;
        ui.clock.textContent=time.toFixed(2)+' / '+duration.toFixed(2)+' s';
        ui.timeBar.style.width=limit(time/Math.max(duration,.001)*100,0,100)+'%';
        for(const [i,key] of ['jaw','left','right'].entries()){
            const samples=this.channels[i];
            const value=samples.length?Math.max(...samples.map(item=>item.m.getWeight(item.key)||0)):null;
            ui[key].textContent=value==null?'--':Math.round(value*100)+'%';
            ui[key+'Bar'].value=value||0;
        }
    };
    Lab.prototype.cleanup=function(){
        if(!this.ui)return;
        this.app.off('update',this.tick,this);this.app.off('postinitialize',this.begin,this);
        this.resize?.disconnect();
        if(this.role)this.cancel();
        this.voices=null;
        this.shadow?.destroy();this.shadowMat?.destroy();this.shadowMap?.destroy();
        this.host.remove();this.ui=null;
    };
})(CtHumanTest);
