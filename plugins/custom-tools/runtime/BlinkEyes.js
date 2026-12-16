// Standard digital human. Compatible with the five Assistant_Demo attributes.
// Preserve keyed blinks, fill in only eyes with no moving eyelid track.
var BlinkEyes = pc.createScript('blinkEyes');
BlinkEyes.attributes.add('rightEyeMorphName',{type:'string',default:'eyeBlinkRight'});
BlinkEyes.attributes.add('leftEyeMorphName',{type:'string',default:'eyeBlinkLeft'});
BlinkEyes.attributes.add('blinkDuration',{type:'number',default:0.3});
BlinkEyes.attributes.add('blinkDelay',{type:'number',default:0.1});
BlinkEyes.attributes.add('blinkLoop',{type:'number',default:1.2});

BlinkEyes.prototype.initialize=function(){
    this.targets=[];
    this.lastTrack=null;
    this.time=-this.blinkDelay;
    this.on('disable',this.clearBlink,this);
    this.on('destroy',this.clearBlink,this);
};
BlinkEyes.prototype.clearBlink=function(){
    for(var i=0;i<this.targets.length;i++){
        var t=this.targets[i];
        if(!t.keyed && t.wrote)t.mi.setWeight(t.index,0);
        t.wrote=false;
    }
};
BlinkEyes.prototype.bindModel=function(model){
    this.model=model;this.targets.length=0;this.lastTrack=null;
    var meshes=model.meshInstances||[];
    for(var i=0;i<meshes.length;i++){
        var mi=meshes[i].morphInstance;
        if(!mi || !mi.morph)continue;
        for(var j=0;j<mi.morph.targets.length;j++){
            var name=mi.morph.targets[j].name;
            if(name===this.rightEyeMorphName || name===this.leftEyeMorphName){
                this.targets.push({mi:mi,index:j,name:name,node:meshes[i].node.name,keyed:false,wrote:false});
            }
        }
    }
};
BlinkEyes.prototype.bindTrack=function(track){
    this.lastTrack=track;
    var curves=track && track.curves || [];
    for(var i=0;i<this.targets.length;i++){
        var t=this.targets[i];t.keyed=false;
        for(var c=0;c<curves.length&&!t.keyed;c++){
            var curve=curves[c];
            for(var j=0;j<curve.paths.length;j++){
                var p=curve.paths[j],key=p.propertyPath[0];
                if(p.entityPath[p.entityPath.length-1]!==t.node ||
                   (key!=='weight.'+t.index && key!=='weight.name.'+t.name))continue;
                var values=track.outputs[curve.output].data;
                for(var k=0;k<values.length;k++){
                    if(Math.abs(values[k])>0.001){t.keyed=true;t.wrote=false;break;}
                }
            }
        }
    }
};
BlinkEyes.prototype.postUpdate=function(dt){
    var model=this.entity.model && this.entity.model.model;
    if(!model)return;
    if(model!==this.model)this.bindModel(model);
    var anim=this.entity.anim,layer=anim && anim.baseLayer;
    var binding=layer && anim.animationAssets && anim.animationAssets['Base:'+layer.activeState];
    var asset=binding && binding.asset && this.app.assets.get(binding.asset);
    var track=asset && asset.resource;
    if(track!==this.lastTrack)this.bindTrack(track);
    this.time+=dt;
    var duration=Math.max(.04,this.blinkDuration);
    var phase=this.time%(duration+Math.max(.1,this.blinkLoop));
    var amount=phase>0 && phase<duration?Math.sin(Math.PI*phase/duration):0;
    for(var i=0;i<this.targets.length;i++){
        var t=this.targets[i];
        if(t.keyed || (!amount&&!t.wrote))continue;
        t.mi.setWeight(t.index,amount);t.wrote=amount>0;
    }
};
