/* Custom Tools 1.3.0 | Tiny Runtime 0.10.6 | standalone PlayCanvas classic script.
 * Tiny Builder includes this non-sds script in gamescript.js. Keep it after sdsAssistant.
 */
var CtMouthDriver = pc.createScript('ctMouthDriver');
CtMouthDriver.attributes.add('mouthDriveMode',{type:'string',default:'hybrid'});
CtMouthDriver.attributes.add('profileV1',{type:'string',default:''});

(function (Driver) {
    function clamp(v) { return v>0 ? (v<1?v:1) : 0; }
    function decode(s) {
        var alphabet='ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
        var size=s.length;
        while(size && s.charAt(size-1)==='=')size--;
        var a=new Uint8Array(Math.floor(size*6/8)), bits=0,buffer=0,j=0;
        for(var i=0;i<size;i++){
            var k=alphabet.indexOf(s.charAt(i));
            if(k<0)throw Error('ctMouthDriver: invalid samples');
            buffer=(buffer<<6)|k;
            bits+=6;
            if(bits>=8){ bits-=8; a[j++]=(buffer>>bits)&255; }
        }
        return a;
    }
    function at(values,phase) {
        var pos=clamp(phase)*(values.length-1),i=Math.floor(pos),j=Math.min(i+1,values.length-1);
        return values[i]+(values[j]-values[i])*(pos-i);
    }
    function channel(data,phase) {
        if(!data || !data.length)return null;
        if(typeof data[0]==='number')return clamp(at(data,phase));
        var f=data[Math.min(data.length-1,Math.floor(clamp(phase)*data.length))];
        if(!f)return null;
        if(f.length===52)return clamp(f[17]);
        if(f.length===116)return clamp(f[73]);
        return f.length===1?clamp(f[0]):null;
    }
    Driver.prototype.initialize=function(){
        var p=this.profile=JSON.parse(this.profileV1);
        if(!p || p.version!==1) throw Error('ctMouthDriver: unsupported profile');
        this.states=Object.create(null);
        for(var i=0;i<p.states.length;i++)this.states[p.states[i].name]=p.states[i];
        for(var j=0;j<p.curves.length;j++){
            var c=p.curves[j];c.values=decode(c.bytes);delete c.bytes;
        }
        this.targets=[];this.model=null;this.time=0;this.output=0;this.releaseLeft=0;
        this.wasPlaying=false;this.activity=1;this.frames=null;this.signal=null;
        this.analyser=null;this.bins=null;this.lastLevel=0;this.untilAnalysis=0;
        this.on('destroy',this.disposeDriver,this);
        this.on('disable',this.resetMouth,this);
        this.entity.on('ct:voiceActivity',this.setVoiceActivity,this);
        this.entity.on('ct:analyser',this.setAnalyser,this);
        this.attach();
    };
    Driver.prototype.attach=function(){
        if(this.bound)return true;
        var a=this.entity.script.sdsAssistant;
        if(!a || !this.entity.audioPlayer || !this.entity.audioPlayer.getSlot('assistant'))return false;
        if(this.entity.script.sdsLipSync || !('_useLipSync' in a) || typeof a.say!=='function')
            throw Error('ctMouthDriver: incompatible assistant or duplicate lip writer');
        this.assistant=a;
        this.slot=this.entity.audioPlayer.getSlot('assistant');
        this.previous={lip:a.lipSync,use:a._useLipSync,morph:a._morphInstance,say:a.say};
        // Reuse the built-in playback queue. Prevent its final 52-channel reset
        // from overwriting the animated eyelids and the pure-animation jaw.
        a._morphInstance=null;
        a.lipSync=this;a._useLipSync=true;
        var say=a.say;
        a.say=function(items,callback){
            // Carry precomputed single-channel data without expanding it to ARKit.
            // Wrap raw frames so the host need not convert 116 channels to 52.
            var input=items.map(function(item){
                if(!item.audioUrl)return item;
                return {audioUrl:item.audioUrl,blendShape:{ctJawV1:true,
                    frames:item.mouthCurve||item.blendShape,activity:item.voiceActivity}};
            });
            return say.call(this,input,callback);
        };
        this.bound=true;
        return true;
    };
    Driver.prototype.postInitialize=function(){
        if(!this.attach())throw Error('ctMouthDriver: assistant audio slot unavailable');
    };
    Driver.prototype.setVoiceActivity=function(value){this.activity=clamp(value);};
    // Optional host-owned WebAudio node. Never allocates an AudioContext or
    // attaches a second audio source. No node is needed on WeChat.
    Driver.prototype.setAnalyser=function(node){
        this.analyser=this.profile.spectrum && node && node.getByteFrequencyData?node:null;
        this.bins=this.analyser?new Uint8Array(this.analyser.frequencyBinCount):null;
        this.untilAnalysis=0;
    };
    Driver.prototype.level=function(dt){
        if(!this.analyser || !this.bins.length)return null;
        this.untilAnalysis-=dt;
        if(this.untilAnalysis<=0){
            this.untilAnalysis=0.05;
            this.analyser.getByteFrequencyData(this.bins);
            var n=Math.min(this.bins.length,64),sum=0;
            for(var i=0;i<n;i++)sum+=this.bins[i];
            this.lastLevel=clamp(sum/(n*115));
        }
        return this.lastLevel;
    };
    Driver.prototype.finish=function(error){
        if(this.removeError)this.removeError();
        this.removeError=null;
        var done=this.done;
        this.done=null;this.frames=null;this.signal=null;this.activity=1;
        if(done)done(error);
    };
    Driver.prototype.play=function(url,data){
        if(!this.bound && !this.attach())return Promise.reject(Error('assistant not initialized'));
        if(this.done)this.stop();
        var self=this,slot=this.slot;
        this.time=0;
        this.frames=data&&data.ctJawV1?data.frames:data;
        this.signal=data&&data.ctJawV1?data.activity:null;
        return new Promise(function(resolve,reject){
            self.done=function(error){if(error)reject(error);else resolve();};
            var ctx=slot.context;
            var failed=function(){
                slot.stop();self.finish(Error('ctMouthDriver: audio playback failed'));
            };
            try {
                if(ctx && ctx.onError && ctx.offError){
                    ctx.onError(failed);
                    self.removeError=function(){ctx.offError(failed);};
                }else if(ctx && ctx.addEventListener){
                    ctx.addEventListener('error',failed);
                    self.removeError=function(){ctx.removeEventListener('error',failed);};
                }
                slot.setUrl(url);
                slot.play();
            }catch(e){self.finish(e);}
        });
    };
    Driver.prototype.stop=function(){
        if(this.slot)this.slot.stop();
        this.finish();
    };
    Driver.prototype.cacheTargets=function(){
        var model=this.entity.model && this.entity.model.model;
        if(!model || model===this.model)return;
        this.model=model;this.targets.length=0;
        var list=model.morphInstances||[];
        for(var i=0;i<list.length;i++){
            var mi=list[i],targets=mi.morph.targets;
            for(var j=0;j<targets.length;j++)if(targets[j].name==='jawOpen'){
                this.targets.push({mi:mi,index:j});break;
            }
        }
    };
    Driver.prototype.writeJaw=function(v){
        this.cacheTargets();
        this.output=clamp(v);
        for(var i=0;i<this.targets.length;i++){
            var t=this.targets[i];t.mi.setWeight(t.index,this.output);
        }
    };
    Driver.prototype.resetMouth=function(){
        if(this.lastMode && this.lastMode!=='animation')this.writeJaw(0);
        this.releaseLeft=0;this.wasPlaying=false;
    };
    Driver.prototype.postUpdate=function(dt){
        if(!this.bound)return;
        var slot=this.slot,playing=slot.isPlaying,paused=slot.isPaused;
        var layer=this.entity.anim && this.entity.anim.baseLayer;
        var row=this.states[layer && layer.activeState], mode=row?row.mode:this.mouthDriveMode;
        if(!playing && !paused && this.done)this.finish();
        if(playing){
            if(!this.wasPlaying && !this.resuming)this.time=0;
            this.time+=dt;
        }
        this.resuming=paused;
        if(mode==='animation'){
            // For a clip with no channel, release the previous owner's last
            // weight once. Never overwrite a keyed pure-animation pose.
            if(row && row.kind==='missing' && this.lastMode && this.lastMode!=='animation' && this.output>0)
                this.writeJaw(0);
            this.wasPlaying=playing;this.output=0;this.lastMode=mode;this.releaseLeft=0;
            return;
        }
        var p=this.profile;
        if(!playing){
            if(this.wasPlaying){this.releaseFrom=this.output;this.releaseLeft=p.release;}
            this.wasPlaying=false;
            this.releaseLeft=Math.max(0,this.releaseLeft-dt);
            var closing=this.releaseLeft>0?this.releaseFrom*this.releaseLeft/p.release:0;
            // With a baked nonzero channel the animator writes every frame.
            if(this.output!==closing || !row || row.kind==='animated' || row.kind==='fixed' || this.lastMode!==mode)
                this.writeJaw(closing);
            this.lastMode=mode;return;
        }
        this.wasPlaying=true;this.lastMode=mode;this.releaseLeft=0;
        // A plain hybrid loop never polls the native WeChat audio clock.
        var timed=!!this.signal || (!!this.frames && (mode==='code' || !row || row.curve<0));
        var duration=timed?slot.duration:0;
        var phase=duration>0?clamp(slot.currentTime/duration):0;
        var activity=this.activity,amount=null;
        if(this.signal && this.signal.length)activity*=clamp(at(this.signal,phase));
        if(mode==='hybrid' && row && row.curve>=0){
            var curve=p.curves[row.curve];
            amount=at(curve.values,(this.time%curve.duration)/curve.duration)/255;
        }else if(mode==='code' || p.compensate){
            amount=duration>0?channel(this.frames,phase):null;
            if(amount===null)amount=this.level(dt);
            if(amount===null){
                var x=(this.time*1.5)%2;
                amount=0.8*(1-Math.abs(1-x));
            }
        }
        this.writeJaw((amount || 0)*activity*p.mouthScale);
    };
    Driver.prototype.disposeDriver=function(){
        this.entity.off('ct:voiceActivity',this.setVoiceActivity,this);
        this.entity.off('ct:analyser',this.setAnalyser,this);
        if(this.bound){
            var a=this.assistant,old=this.previous;
            if(a.lipSync===this){
                a.lipSync=old.lip;a._useLipSync=old.use;a._morphInstance=old.morph;a.say=old.say;
            }
            this.bound=false;
        }
        this.finish();this.targets.length=0;this.model=null;this.bins=null;this.analyser=null;
    };
})(CtMouthDriver);
