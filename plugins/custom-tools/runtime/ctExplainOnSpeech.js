// Art-directed characters: follow the existing assistant audio slot.
// This script never plays audio, changes the model or writes morph weights.
var CtExplainOnSpeech = pc.createScript('ctExplainOnSpeech');
CtExplainOnSpeech.attributes.add('slotName',{type:'string',default:'assistant'});
CtExplainOnSpeech.attributes.add('releaseDelay',{type:'number',default:0.12});

CtExplainOnSpeech.prototype.initialize=function () {
    this.ownsExplain=false;
    this.waiting=false;
    this.quiet=0;
    this.on('disable',this.resetExplain,this);
};

CtExplainOnSpeech.prototype.resetExplain=function () {
    var anim=this.entity.anim, layer=anim && anim.baseLayer;
    if (this.ownsExplain && layer && layer.activeState==='explain') anim.setTrigger('idle',true);
    this.ownsExplain=false;
    this.waiting=false;
    this.quiet=0;
};

CtExplainOnSpeech.prototype.update=function (dt) {
    var player=this.entity.audioPlayer;
    var slot=player && player.getSlot(this.slotName);
    var anim=this.entity.anim, layer=anim && anim.baseLayer;
    if (!layer || !anim.enabled || !anim.playing) return;
    var state=layer.activeState;
    var playing=!!(slot && slot.isPlaying && !slot.isPaused);
    if (!playing) {
        this.waiting=false;
        if (!this.ownsExplain) return;
        if (state!=='explain') {this.ownsExplain=false;return;}
        this.quiet+=dt;
        // Bridge short gaps between consecutive items in the assistant queue.
        if (this.quiet>=this.releaseDelay || (slot && slot.isPaused)) this.resetExplain();
        return;
    }
    this.quiet=0;
    if (state==='explain') {
        this.waiting=false;
        return;
    }
    if (layer.transitioning) return;
    this.ownsExplain=false;
    var bindings=anim.animationAssets;
    var rest=bindings && bindings['Base:idle'];
    var current=bindings && bindings['Base:'+state];
    var talk=bindings && bindings['Base:explain'];
    if (!rest || !talk || !talk.asset || talk.asset===rest.asset) return;
    // Some models use idle as their intro or arrival pose. Real gestures,
    // locomotion and host-triggered actions keep priority.
    var atRest=state==='idle' || ((state==='start'||state==='stop') && current && current.asset===rest.asset);
    if (!atRest || (this.entity.script.sdsAssistant && this.entity.script.sdsAssistant._isMoving)) {
        this.waiting=false;return;
    }
    if (this.waiting) return;
    this.waiting=true;
    this.ownsExplain=true;
    anim.setTrigger('explain',true);
};
