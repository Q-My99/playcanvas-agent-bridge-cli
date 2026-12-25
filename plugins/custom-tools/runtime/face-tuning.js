// Inlined into ctHumanTest at build time. Only the plugin can persist edits.
(function(Lab){
    const fields='__FACE_FIELDS__';
    function snapshot(model,canBlink){
        const {sdsLipSync:lip,ctMouthDriver:driver,blinkEyes:blink}=model.script;
        const base={};
        const read=(name,obj)=>{
            base[name]=Object.fromEntries(Object.entries(fields[name]).map(([key,f])=>
                [key,obj?.[key]??(f.length===3?f[1]:f[4])]));
        };
        if(lip?.enabled&&!driver)read('sdsLipSync',lip);
        if(driver?.enabled&&!lip&&driver.profile?.version===1)read('ctMouthDriver',driver.profile);
        if(canBlink&&(!blink||blink.enabled))read('blinkEyes',blink);
        return {base,values:structuredClone(base),missing:!blink,attach:false,auto:false,retimed:false};
    }
    function changes(f){
        const result={};
        for(const [name,values] of Object.entries(f.values)){
            const adding=name==='blinkEyes'&&f.missing;
            if(adding&&!f.attach)continue;
            const diff=Object.entries(values).filter(([k,v])=>adding||v!==f.base[name][k]);
            if(diff.length)result[name]=Object.fromEntries(diff);
        }
        return result;
    }
    function setLip(lab,name,key,value){
        const lip=lab.model.script[name];
        lab.releaseJaw();
        if(name==='ctMouthDriver'){
            lip.profile[key]=value;
            return;
        }
        lip[key]=value;
        // Tiny copies these values at initialization. Updating the attribute alone has no effect.
        if(key==='gain'&&lip.audioAnalysisStrategy?.options)lip.audioAnalysisStrategy.options.gain=value;
        if(key==='mouthSpeed'&&lip.simpleCycleStrategy){
            lip.simpleCycleStrategy.mouthSpeed=value;
            if(lip.simpleCycleStrategy.options)lip.simpleCycleStrategy.options.mouthSpeed=value;
        }
        if(key==='useSimpleCycle'){
            if(lab.speech)lab.speak();
            else lip.selectDefaultStrategy?.();
        }
    }
    function edit(lab,name,key,value){
        const f=lab.face;
        f.values[name][key]=value;
        if(name==='blinkEyes'){
            const script=lab.model.script.blinkEyes;
            if(script)script[key]=value;
            // The standard script closes over an initialization-time tween. Preview its sine curve live.
            f.auto=true;
            lab.ui.repeatBlink.checked=true;
            if(key==='blinkDuration')lab.blink(3);
            else {
                lab.eye=null;
                lab.nextBlink=value;
            }
        }else setLip(lab,name,key,value);
        lab.faceStatus();
    }
    function renderFields(lab,box,name){
        const f=lab.face;
        box.replaceChildren();
        if(!f.values[name])return;
        for(const [key,spec] of Object.entries(fields[name])){
            const label=document.createElement('label'),input=document.createElement('input');
            const caption=document.createElement('span');
            caption.textContent=spec[0];label.title=spec.at(-1);
            input.setAttribute('aria-label',spec[0]);input.id='tune-'+key;
            const value=f.values[name][key];
            if(spec.length===3){
                label.className='line';input.type='checkbox';input.checked=value;
                input.onchange=()=>edit(lab,name,key,input.checked);
                label.append(input,caption);
            }else{
                label.className='faceField';
                const slider=document.createElement('input');
                slider.type='range';input.type='number';
                slider.setAttribute('aria-label',spec[0]+'滑块');
                for(const n of [input,slider]){
                    n.min=spec[1];n.max=spec[2];n.step=n===input?'any':spec[3];n.value=value;
                    n.oninput=()=>{
                        if(n.value===''||!n.validity.valid)return;
                        (n===input?slider:input).value=n.value;
                        edit(lab,name,key,Number(n.value));
                    };
                }
                input.onblur=()=>{input.value=f.values[name][key];};
                label.append(caption,slider,input);
            }
            box.append(label);lab.faceControls.push({label,input,name,key});
        }
    }
    Lab.prototype.faceStatus=function(message,bad=false){
        const f=this.face,ui=this.ui;
        if(!ui||!f)return;
        const delta=changes(f),count=Object.values(delta).reduce((n,d)=>n+Object.keys(d).length,0);
        let dirty=false;
        for(const {label,input,name,key} of this.faceControls){
            const changed=f.values[name][key]!==f.base[name][key];
            dirty ||= changed;
            label.classList.toggle('changed',changed);
            const cycle=f.values.sdsLipSync?.useSimpleCycle || !this.model.script.sdsLipSync?.audioAnalysisStrategy;
            const inactive=(key==='mouthSpeed'&&!cycle)||(key==='gain'&&cycle);
            label.hidden=inactive;
            input.disabled=!!this.savingFace;
            const slider=label.querySelector('input[type=range]');
            if(slider)slider.disabled=!!this.savingFace;
        }
        ui.attachRow.hidden=!f.missing||!f.values.blinkEyes;
        ui.autoPreview.hidden=!f.values.blinkEyes;
        ui.autoPreview.textContent=f.auto?'暂停预览':'自动预览';
        ui.autoPreview.classList.toggle('active',f.auto);
        ui.attachBlink.checked=f.attach;
        ui.attachBlink.disabled=!!this.savingFace||!this.canAttachBlink;
        ui.eyeTitle.textContent=f.missing?'未挂载':'blinkEyes';
        ui.resetFace.disabled=!!this.savingFace||!(dirty||f.attach||f.auto);
        ui.applyFace.disabled=!!this.savingFace||!count||!this.saveFace;
        const skip=f.missing&&!f.attach&&f.values.blinkEyes&&Object.keys(f.values.blinkEyes).some(k=>f.values.blinkEyes[k]!==f.base.blinkEyes[k]);
        const hint=skip?'眨眼仅预览。':'';
        ui.faceInfo.className=bad?'bad':message&&!this.savingFace?'saved':'';
        ui.faceInfo.textContent=message||(!this.saveFace?'当前仅预览。应用参数需要连接 Custom Tools 插件及同一 TestScene 编辑器。':
            hint+(count?'将写入 '+this.role.name+' 的 '+count+' 项参数，不改模板。':'调整即时预览，仅应用后写入 TestScene 实例。'));
    };
    Lab.prototype.buildFace=function(){
        const ui=this.ui,model=this.model;
        this.faceDrafts ||= new WeakMap();
        const eyes=this.channels[1].length&&this.channels[2].length;
        const first=model.model?.model?.morphInstances?.[0];
        this.canAttachBlink=!!(this.app.scripts.get('blinkEyes')&&model.tween&&pc.SineInOut&&
            this.channels[1].some(t=>t.m===first)&&this.channels[2].some(t=>t.m===first));
        if(!this.faceDrafts.has(model))this.faceDrafts.set(model,snapshot(model,eyes));
        const f=this.face=this.faceDrafts.get(model);
        this.faceControls=[];
        const lip=f.values.sdsLipSync?'sdsLipSync':f.values.ctMouthDriver?'ctMouthDriver':null;
        ui.lipTitle.textContent=lip||'未启用';
        renderFields(this,ui.lipFields,lip);
        renderFields(this,ui.eyeFields,'blinkEyes');
        const hint=(box,text)=>{const p=document.createElement('p');p.textContent=text;box.append(p);};
        if(!lip)hint(ui.lipFields,'未找到可调口型驱动，保留角色原有动画。');
        else hint(ui.lipFields,lip==='sdsLipSync'?'试听使用「讲解」页所选音频。切换循环模式会重播。':'只影响代码和混合口型，手工动画不变。');
        if(!f.values.blinkEyes)hint(ui.eyeFields,eyes?'眨眼脚本已停用。':'缺少左右眼通道，可用手动检查查看现有通道。');
        else if(f.missing&&!this.canAttachBlink)hint(ui.eyeFields,'缺少标准眨眼脚本、Tween 或首个网格的眼部通道，当前仅可预览。');
        ui.testBlink.disabled=!eyes;
        ui.testBlink.onclick=()=>this.blink(3);
        ui.autoPreview.onclick=()=>{ui.repeatBlink.checked=!f.auto;ui.repeatBlink.onchange();};
        ui.testTalk.onclick=()=>{if(this.speech){this.cancel();this.play('idle');this.note('已停止试听');}else this.speak();};
        ui.attachBlink.onchange=()=>{f.attach=ui.attachBlink.checked&&this.canAttachBlink;this.faceStatus();};
        ui.resetFace.onclick=()=>{
            const restart=this.speech&&f.values.sdsLipSync?.useSimpleCycle!==f.base.sdsLipSync?.useSimpleCycle;
            if(restart)this.cancel();
            for(const [name,values] of Object.entries(f.base))for(const [k,v] of Object.entries(values)){
                if(name==='blinkEyes'){
                    if(model.script.blinkEyes)model.script.blinkEyes[k]=v;
                }else if(v!==f.values[name][k])setLip(this,name,k,v);
            }
            this.eye=null;this.write(1,null);this.write(2,null);
            f.values=structuredClone(f.base);f.attach=false;f.auto=f.retimed;
            this.buildFace();
            if(restart)this.speak();
        };
        ui.applyFace.onclick=async()=>{
            if(this.savingFace||!this.saveFace||!Object.keys(changes(f)).length)return;
            const patch=changes(f);
            this.savingFace=true;ui.actor.disabled=true;
            this.faceStatus('正在保存到 TestScene…');
            let result,failed=false;
            try{
                const id=model.getGuid();
                const saved=await this.saveFace({rig:this.entity.getGuid(),role:this.role.getGuid(),model:id,
                    asset:model.model?.asset??model.render?.asset,changes:patch,before:f.base,attach:f.attach});
                if(!saved?.saved||saved.model!==id)throw Error('编辑器未确认保存。');
                for(const [name,delta] of Object.entries(patch))Object.assign(f.base[name],delta);
                if(patch.blinkEyes){
                    f.missing=false;f.attach=false;f.retimed=true;f.auto=true;ui.repeatBlink.checked=true;
                    this.nextBlink=f.values.blinkEyes.blinkDelay;
                    ui.channels.textContent=ui.channels.textContent.replace('未挂载眨眼脚本','已保存眨眼脚本，重新 Launch 后加载');
                }
                result='已应用到 TestScene / '+this.role.name+'。'+(f.missing&&f.auto?'眨眼未勾选，仅预览。':'原模板未改动。');
            }catch(e){result=e.message||'无法写入，请检查编辑器连接。';failed=true;}
            finally{
                this.savingFace=false;ui.actor.disabled=false;
                if(this.ui)this.faceStatus(result,failed);
            }
        };
        ui.repeatBlink.checked=f.auto;
        this.nextBlink=f.values.blinkEyes?.blinkDelay??4;
        this.faceStatus();
    };
})(Lab);
