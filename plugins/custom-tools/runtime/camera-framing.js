// Inlined only in the browser test rig. All bounds are in world space.
(function(Lab){
    const headBone=/(?:^|[^a-z])head(?:$|[._:\- ](?:m|x|jnt|bone|end|\d+)?$)|头部|头骨/i;
    const faceMesh=/(?:^|[^a-z])(?:face|head)(?:$|[^a-z])|脸部|面部|头部/i;
    const eyeMesh=/(?:^|[^a-z])eyes?(?:$|[^a-z])|眼睛/i;
    const valid=b=>b && Number.isFinite(b.center.x+b.center.y+b.center.z+
        b.halfExtents.x+b.halfExtents.y+b.halfExtents.z) &&
        Math.min(b.halfExtents.x,b.halfExtents.y,b.halfExtents.z)>=0 &&
        Math.max(b.halfExtents.x,b.halfExtents.y,b.halfExtents.z)>0;

    Lab.prototype.layout=function(){
        if(!this.cam || !this.ui)return;
        const rect=this.ui.screen.getBoundingClientRect();
        if(!rect.width||!rect.height||!innerWidth||!innerHeight)return;
        this.cam.camera.rect=new pc.Vec4(rect.left/innerWidth,1-rect.bottom/innerHeight,
            rect.width/innerWidth,rect.height/innerHeight);
        this.aspect=rect.width/rect.height;
        // Leave space for the full-width telemetry and header on phones.
        this.fitY=innerWidth<=810?limit(1-134/rect.height,.48,.84):.87;
        this.resetFit=true;
    };

    Lab.prototype.view=function(face){
        this.closeup=face;this.zoom=1;this.yaw=0;this.pitch=face ? .02 : .115;
        this.resetFit=true;
        this.ui.face.classList.toggle('active',face);this.ui.body.classList.toggle('active',!face);
    };

    function measure(lab){
        const f=lab.framing??={body:new pc.BoundingBox(),head:new pc.BoundingBox(),eyes:new pc.BoundingBox(),
            part:new pc.BoundingBox(),matrix:new pc.Mat4(),indices:new WeakMap(),frames:0};
        let body=false,head=false,eyes=false;
        const includeHead=b=>{
            if(!valid(b))return;
            if(head)f.head.add(b);else f.head.copy(b);
            head=true;
        };
        const meshes=(lab.model.model||lab.model.render)?.meshInstances||[];
        for(const mi of meshes){
            if(mi.visible===false || mi.node?.enabled===false)continue;
            const box=mi.aabb;
            if(!valid(box))continue;
            if(body)f.body.add(box);else f.body.copy(box);
            body=true;
            if(!lab.closeup)continue;
            if(eyeMesh.test(mi.node?.name||'')){
                if(eyes)f.eyes.add(box);else f.eyes.copy(box);
                eyes=true;
            }
            // Model pivot points are often at the feet. Bone origins can be
            // at the neck, so use the extent of vertices bound to the head.
            const skin=mi.skinInstance,bounds=mi.mesh?.boneAabb;
            if(skin?.bones && skin.skin?.inverseBindPose && bounds && f.part.setFromTransformedAabb){
                let indices=f.indices.get(skin);
                if(!indices){
                    indices=[];
                    skin.bones.forEach((bone,i)=>{if(headBone.test(bone?.name))indices.push(i);});
                    f.indices.set(skin,indices);
                }
                for(const i of indices){
                    const bone=skin.bones[i],bind=skin.skin.inverseBindPose[i];
                    if(!mi.mesh.boneUsed?.[i]||!bind||!bounds[i]||!bone?.getWorldTransform)continue;
                    f.matrix.mul2(bone.getWorldTransform(),bind);
                    f.part.setFromTransformedAabb(bounds[i],f.matrix);
                    // Long hair can be weighted to the head below the neck.
                    const y=bone.getPosition().y,c=f.part.center,h=f.part.halfExtents;
                    const bottom=Math.max(c.y-h.y,y-h.y*.18);
                    if(bottom<c.y+h.y){
                        h.y=(c.y+h.y-bottom)/2;c.y=bottom+h.y;
                        includeHead(f.part);
                    }
                }
            }
            if(faceMesh.test(mi.node?.name||''))includeHead(box);
        }
        if(!body || !(f.body.halfExtents.y>0))return null;
        const b=f.body,h=b.halfExtents.y*2;
        f.hasHead=head && f.head.halfExtents.y>h*.035 && f.head.halfExtents.y<h*.45 &&
            f.head.center.y>b.center.y-h*.1;
        if(lab.closeup && eyes && f.eyes.halfExtents.x>h*.04 && f.eyes.halfExtents.y<h*.22){
            // A large mascot's ears, headwear and hair can cover most of its
            // height. A dedicated eye mesh gives a more useful facial center.
            const eye=f.eyes.halfExtents,focus=f.eyes.center;
            const radius=limit(Math.max(eye.x*1.35,eye.y*2.2),h*.12,h*.245);
            f.head.center.set(focus.x,focus.y-radius*.10,focus.z);
            f.head.halfExtents.set(Math.max(radius,eye.x*1.32),radius,Math.max(radius*.6,eye.z));
            f.hasHead=true;
        }else if(lab.closeup && f.hasHead){
            const half=f.head.halfExtents;
            const drop=Math.min(half.y*.22,Math.max(0,half.y-h*.15)*.45);
            f.head.center.y-=drop;
            half.y=Math.min(half.y+drop,h*.26);
        }else if(lab.closeup){
            // No usable skeleton or dedicated face mesh. Frame the upper
            // portion conservatively, including an off-center model pivot.
            f.head.copy(b);
            f.head.center.y+=h*.265;
            f.head.halfExtents.set(Math.min(b.halfExtents.x,h*.34),h*.235,Math.min(b.halfExtents.z,h*.33));
        }
        return f;
    }

    Lab.prototype.camera=function(dt=1/60){
        const f=measure(this);
        if(!f){
            this.shadow.enabled=false;
            if((this.noBounds=(this.noBounds||0)+dt)>2 && !this.badBounds){
                this.badBounds=true;
                this.note('未取得有效尺寸，请检查模型缩放、网格及显示状态。',true);
            }
            return false;
        }
        if(this.badBounds){this.resetFit=true;this.note('已重新取得模型尺寸。');}
        this.badBounds=false;this.noBounds=0;
        const b=f.body,h=b.halfExtents.y*2,box=this.closeup?f.head:b;
        const scale=this.model.getWorldTransform?.().getScale?.(f.scale??=new pc.Vec3());
        const size=scale?scale.x+scale.y+scale.z:0;
        const reset=this.resetFit || f.frames<3 || h/this.height<.75 || h/this.height>1.33 ||
            (size>0 && Math.abs(size-f.size)>size*.005);
        f.size=size;
        const center=box.center,half=box.halfExtents;
        const ease=reset?1:1-Math.exp(-12*dt);
        // Follow movement immediately, damp small pose changes separately.
        const x=center.x-this.x;
        f.x=reset?x:f.x+(x-f.x)*ease;
        f.y=reset?center.y:f.y+(center.y-f.y)*ease;
        f.z=reset?center.z:f.z+(center.z-f.z)*ease;
        const cx=f.x+this.x,cy=f.y,cz=f.z;
        const camera=this.cam.camera;
        const aspect=this.aspect||1,halfFov=Math.tan(limit(camera.fov||36,1,179)*Math.PI/360);
        const tx=camera.horizontalFov?halfFov:halfFov*aspect;
        const ty=camera.horizontalFov?halfFov/aspect:halfFov;
        const sy=Math.sin(this.yaw),cyaw=Math.cos(this.yaw),sp=Math.sin(this.pitch),cp=Math.cos(this.pitch);
        const nx=sy*cp,ny=sp,nz=-cyaw*cp;
        // Solve each frustum plane against the world AABB. Include depth,
        // orbit angle and any residual movement of the smoothed focus point.
        const plane=(a,b,c)=>(center.x-cx)*a+(center.y-cy)*b+(center.z-cz)*c+
            Math.abs(a)*half.x+Math.abs(b)*half.y+Math.abs(c)*half.z;
        const range=(dx,dy)=>Math.max(plane(nx+cyaw*dx,ny,nz+sy*dx),plane(nx-cyaw*dx,ny,nz-sy*dx),
            plane(nx-sy*sp*dy,ny+cp*dy,nz+cyaw*sp*dy),plane(nx+sy*sp*dy,ny-cp*dy,nz-cyaw*sp*dy));
        const fit=range(1/(tx*.88),1/(ty*(this.fitY||.87)));
        if(!Number.isFinite(fit)||fit<=0)return false;
        // Do not zoom back and forth with breathing, nods or arm swings.
        // Follow deliberate changes of scale/view, and constrain the closest
        // safe distance even during a sudden animation transition.
        if(reset || f.yaw!==this.yaw || f.pitch!==this.pitch){
            f.range=fit;f.shrink=0;
        }else{
            const nearest=range(1/(tx*.96),1/(ty*Math.min(.95,(this.fitY||.87)*1.09)));
            f.shrink=fit<f.range*.84?f.shrink+dt:0;
            if(fit>f.range*1.03 || f.shrink>.6)f.range+=(fit-f.range)*(1-Math.exp(-3*dt));
            f.range=Math.max(nearest,f.range);
        }
        f.yaw=this.yaw;f.pitch=this.pitch;
        const distance=f.range*this.zoom;
        camera.nearClip=Math.max(1e-6,Math.min(h*.003,distance*.02));
        camera.farClip=distance+Math.max(h*20,half.x*4,half.z*4);
        this.cam.setPosition(cx+nx*distance,cy+ny*distance,cz+nz*distance);
        this.cam.lookAt(cx,cy,cz);
        if(reset||Math.abs(h-this.height)>this.height*.08){
            this.height=h;
            this.floor=b.center.y-h/2;
            this.shadow.setLocalScale(h*.76,1,h*.39);
        }
        this.shadow.enabled=!this.closeup;
        this.shadow.setPosition(b.center.x,this.floor,b.center.z);
        f.frames++;this.resetFit=false;
        return true;
    };
})(Lab);
