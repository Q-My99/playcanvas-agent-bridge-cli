// Inlined in the browser-only TestScene script. Use the role's real event
// handlers, then observe Base after animationUpdate consumes its triggers.
(function(Lab){
    const scope=entity=>entity?'本角色':'全场';
    const testEvent='ctHumanTest:interaction';
    const eventOf=c=>(c.customEvent||'').trim();
    // Never synthesize engine lifecycle notifications from a project attribute.
    const validEvent=name=>name && !/^(navigator|assistant)_/.test(name) &&
        !/^(destroy|enable|disable|initialize|postinitialize|start|update|postupdate|prerender|postrender|frameend)$/.test(name);
    const suffix=key=>key[0].toUpperCase()+key.slice(1);
    const navName=key=>'navigator_'+key;
    const configured=(c,key)=>c.bound && c.navigationTarget(navName(key))||'';
    const cameraReady=c=>typeof c?.isFacingCamera==='function' && typeof c.faceCamera==='boolean';

    Lab.prototype.buildActionTests=function(){
        const u=this.ui,c=this.model.script?.ctAnimVariants;
        this.testChoices=[];
        u.actionRoutes.replaceChildren();
        this.resetActionChoices();
        u.actionOptions.hidden=!c?.enabled || !c.groups || typeof c.navigationTarget!=='function';
        if(u.actionOptions.hidden){
            u.actionHint.textContent='请为 Model 启用新版 ctAnimVariants，再重新 Launch。单个动画仍可在「动画」中检查。';
            return;
        }
        u.actionHint.textContent='导航会发送对应的导航事件和助手指令。点播和互动会按所选范围发送通知。';
        const choice=(select,initial,placeholder)=>{
            select.replaceChildren();
            if(placeholder)select.add(new Option(placeholder,''));
            for(const name of this.states)select.add(new Option(display(name),name));
            select.value=initial;
            this.testChoices.push({select,initial});
            select.onchange=()=>this.actionForm();
        };
        for(const key of Object.keys(nav)){
            const row=document.createElement('div'),label=document.createElement('span');
            const select=document.createElement('select'),fire=document.createElement('button');
            row.className='row';
            label.textContent=labels[key];
            select.setAttribute('aria-label',labels[key]+'时播放');
            select.id='route-'+key;
            const name=configured(c,key);
            choice(select,'',(name?'已配 · ':'默认 · ')+display(name||nav[key]));
            fire.textContent='触发';fire.title=navName(key);
            fire.setAttribute('aria-label','触发'+labels[key]);
            fire.onclick=()=>this.testRoute(key,select.value);
            row.append(label,select,fire);u.actionRoutes.append(row);
        }
        choice(u.pointAction,this.states.includes('explain')?'explain':this.states[0]);
        choice(u.pointMap,'','按配置 · '+display(c.explainTarget?.trim()||'explain'));
        choice(u.eventAction,'',c.customEnabled && c.customTarget?'按配置 · '+display(c.customTarget):'请选择试播动作');
        this.savedInteraction={name:eventOf(c),entity:c.customEntity!==false,enabled:c.customEnabled && c.bound,
            target:c.customTarget?.trim()||''};
        u.pointSource.value='controller';
        u.eventScope.value=this.savedInteraction.entity?'entity':'app';
        u.eventScope.onchange=()=>this.actionForm();
        u.pointFire.onclick=()=>this.testPoint(u.pointSource.value,u.pointAction.value,u.pointMap.value);
        u.eventFire.onclick=()=>this.testInteraction(u.eventAction.value,u.eventScope.value==='entity');
        this.actionForm();
    };

    Lab.prototype.actionForm=function(){
        const u=this.ui,s=this.savedInteraction;
        for(const {select,initial} of this.testChoices)select.classList.toggle('changed',select.value!==initial);
        u.pointMapRow.hidden=u.pointAction.value!=='explain';
        const temporary=!!u.eventAction.value;
        u.eventScope.disabled=!temporary;
        if(!temporary)u.eventScope.value=s.entity?'entity':'app';
        const ready=s.enabled && validEvent(s.name) && this.states.includes(s.target);
        u.eventFire.disabled=!temporary&&!ready;
        u.eventInfo.textContent=temporary?'临时互动 · '+testEvent+' · '+scope(u.eventScope.value==='entity'):
            s.name&&!validEvent(s.name)?'此名称用于系统事件，请改用独立的互动名称或选择临时动作。':
            ready?'已配互动 · '+s.name+' · '+scope(s.entity):'尚未启用有效互动。可在上方选择动作，用临时事件验证。';
    };

    Lab.prototype.resetActionCamera=function(){
        const c=this.model?.script?.ctAnimVariants,u=this.ui;
        if(!u.actionFaceCamera)return;
        const supported=cameraReady(c);
        this.actionCameraDriver=supported?c:null;
        u.actionFaceCamera.disabled=!supported;
        this.actionFaceInitial=u.actionFaceCamera.checked=supported && c.faceCamera;
        u.actionFaceCamera.onchange=()=>{
            const changed=u.actionFaceCamera.checked!==this.actionFaceInitial;
            u.actionFaceState.textContent=!supported?'暂不可用':
                changed?(u.actionFaceCamera.checked?'临时开启':'临时关闭'):'按角色配置';
        };
        u.actionFaceCamera.onchange();
        u.actionFaceHint.textContent=supported?
            '下次触发生效。选择等待或到达动作并触发，拖动画面查看水平转向。走跑保持移动方向。':
            '请在工程依赖中升级 ctAnimVariants，再重新 Launch 试用。';
    };

    Lab.prototype.resetActionChoices=function(){
        if(!this.testChoices)return;
        const u=this.ui;
        this.resetActionCamera();
        for(const {select,initial} of this.testChoices)select.value=initial;
        if(this.testChoices.length){u.pointSource.value='controller';this.actionForm();}
        u.actionLabel.textContent='动作验证';
        u.actionStatus.textContent='等待触发';u.actionStatus.dataset.kind='';
        u.actionExpected.textContent=u.actionActual.textContent='—';
        u.actionDetail.textContent='读取当前角色的 Base 层状态';
    };

    Lab.prototype.endActionTest=function(){
        const test=this.actionTest;
        if(!test)return;
        this.actionTest=null;
        // Only undo attributes we still own. Leave other runtime edits intact.
        for(const [key,prior,value] of test.changes.reverse()){
            if(test.driver[key]===value)test.driver[key]=prior;
        }
        if(!test.finished)this.ui.actionStatus.textContent='已中断';
    };

    Lab.prototype.beginActionTest=function(label,event,overrides,resolve,send){
        this.cancel();
        const c=this.model.script?.ctAnimVariants,u=this.ui;
        if(!c?.enabled){this.note('当前角色未启用 ctAnimVariants。',true);return;}
        const test=this.actionTest={driver:c,changes:[],elapsed:0,before:this.layer.activeState};
        u.actionLabel.textContent=label;
        u.actionStatus.textContent='等待响应';u.actionStatus.dataset.kind='';
        u.actionActual.textContent=u.actionExpected.textContent='—';
        u.actionDetail.textContent=event;
        try {
            if(c===this.actionCameraDriver && cameraReady(c) && u.actionFaceCamera.checked!==this.actionFaceInitial)
                overrides.faceCamera=u.actionFaceCamera.checked;
            for(const [key,value] of Object.entries(overrides)){
                if(c[key]===value)continue;
                test.changes.push([key,c[key],value]);
                c[key]=value;
            }
            const {target,group,reason}=resolve(c);
            if(reason)throw Error(reason);
            u.actionExpected.textContent=target;
            if(!this.states.includes(target))throw Error('当前角色未绑定 '+target);
            test.target=target;
            test.group=group && c.groups[target];
            send();
            this.note(event+' → '+target+(test.changes.length?' · 临时试配':' · 角色配置'));
        }catch(e){
            this.endActionTest();
            u.actionStatus.textContent='未触发';u.actionStatus.dataset.kind='warn';
            u.actionDetail.textContent=e.message;this.note(e.message,true);
        }
    };

    Lab.prototype.testRoute=function(key,value){
        const field=suffix(key);
        const overrides=value?{overrideEnabled:true,['receive'+field]:true,['target'+field]:value}:{};
        this.beginActionTest('导航 · '+labels[key],navName(key),overrides,c=>{
            const name=configured(c,key);
            return {target:name||nav[key],group:!!name};
        },()=>this.navigate(key));
    };

    Lab.prototype.testPoint=function(source,name,value){
        const controller=source==='controller',direct=source==='entity';
        const overrides=name==='explain'&&value?{overrideEnabled:true,explainTarget:value}:{};
        const label=controller?'导览助手':scope(direct);
        this.beginActionTest('点播 · '+label,'assistant_playAnim · '+name,overrides,c=>{
            if(!controller && this.assistant?._controller===(direct?this.model:this.app))
                return {reason:'此来源同时是助手控制器，请选择「导览助手」验证，避免混淆两种来源。'};
            const listening=controller?c.listenController:direct?c.listenEntity:c.listenApp;
            const accepts=c.bound && listening!==false && c.accepts(name);
            if(!accepts && (!controller || overrides.explainTarget))
                return {reason:'当前配置没有接收这条点播，请检查点播来源和动作范围。'};
            return {target:accepts && name==='explain' && c.explainTarget?.trim()||name,group:accepts};
        },()=>{
            if(controller){
                if(!this.assistant?.playAnim)throw Error('未找到导览助手');
                const bus=this.assistant._controller;
                if(typeof bus?.fire==='function')bus.fire('assistant_playAnim',name);
                else this.assistant.playAnim(name);
            }else (direct?this.model:this.app).fire('assistant_playAnim',name);
        });
    };

    Lab.prototype.testInteraction=function(value,entity){
        const s=this.savedInteraction,event=value?testEvent:s.name;
        const overrides=value?{customEvent:event,customEntity:entity,customTarget:value,customEnabled:true,overrideEnabled:true}:{};
        this.beginActionTest('互动 · '+scope(entity),event,overrides,c=>{
            if(!c.bound || !c.customEnabled || !validEvent(event) || eventOf(c)!==event)
                return {reason:'请启用互动动作，或选择临时试播动作。'};
            return {target:c.customTarget.trim(),group:true};
        },()=> (entity?this.model:this.app).fire(event));
    };

    Lab.prototype.observeAction=function(dt){
        const test=this.actionTest,u=this.ui,layer=this.layer;
        if(!test.driver.enabled || this.model.script?.ctAnimVariants!==test.driver){
            this.endActionTest();this.note('角色动作脚本已停用或更换，请重新测试。',true);return;
        }
        // Matching the state only confirms entry. Keep the temporary facing
        // value for the actual action and release it on exit or pause.
        const actual=layer.activeState;
        if(!layer.playing || (test.finished && test.selected!==actual && !(test.group && test.group.includes(actual)))){
            const i=test.changes.findIndex(change=>change[0]==='faceCamera');
            if(i>=0){
                const [,prior,value]=test.changes.splice(i,1)[0];
                if(test.driver.faceCamera===value)test.driver.faceCamera=prior;
            }
        }
        if(test.finished)return;
        if(!layer.playing)return;
        test.elapsed+=dt;
        // An already active state cannot prove a listener handled an event.
        if(actual!==test.before)test.changed=true;
        // Navigation resolves a group one frame later. Match the specific clip
        // that the driver selected, not another member reached by an exit edge.
        if(!test.selected && !test.driver.pending){
            test.selected=test.group?test.group[test.driver.last?.[test.target]]:test.target;
            if(test.selected && test.selected!==test.target)u.actionExpected.textContent=test.target+' → '+test.selected;
        }
        const matched=test.selected===actual;
        const confirmed=matched && actual!==test.before;
        const unchanged=matched && !test.changed;
        if(!confirmed && test.elapsed<1.5)return;
        test.finished=true;
        const id=this.model.anim.animationAssets['Base:'+actual]?.asset;
        u.actionActual.textContent=actual;
        u.actionStatus.textContent=confirmed?'已匹配':unchanged?'原已播放':'未匹配';
        u.actionStatus.dataset.kind=confirmed?'ok':'warn';
        u.actionDetail.textContent+=' · '+(id?'动画 #'+id:'无动画绑定');
        if(unchanged)this.note('触发前已在该动作。先播放其他动作再验证。');
        else if(!confirmed)this.note('未切换到预期动作，请核对绑定、监听来源和过渡。',true);
    };
})(Lab);
