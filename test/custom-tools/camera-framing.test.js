import {expect,test} from 'bun:test';
import {labSource} from '../../plugins/custom-tools/src/test-scene.js';

class Vec {
  constructor(x=0,y=0,z=0){this.set(x,y,z);}
  set(x,y,z){Object.assign(this,{x,y,z});return this;}
}
class Box {
  constructor(center=[0,0,0],half=[0,0,0]){
    this.center=new Vec(...center);this.halfExtents=new Vec(...half);
  }
  copy(b){Object.assign(this.center,b.center);Object.assign(this.halfExtents,b.halfExtents);return this;}
  add(b){
    for(const k of ['x','y','z']){
      const min=Math.min(this.center[k]-this.halfExtents[k],b.center[k]-b.halfExtents[k]);
      const max=Math.max(this.center[k]+this.halfExtents[k],b.center[k]+b.halfExtents[k]);
      this.center[k]=(min+max)/2;this.halfExtents[k]=(max-min)/2;
    }
  }
  setFromTransformedAabb(b,matrix){this.copy(b);this.center.y+=matrix.y;}
}
function rig(meshes){
  class Lab{}
  Lab.attributes={add(){}};
  const pc={createScript:()=>Lab,BoundingBox:Box,Vec3:Vec,Vec4:class{constructor(...v){this.v=v;}},
    Mat4:class{mul2(transform){this.y=transform.y;}}};
  new Function('pc','document','innerWidth','innerHeight',labSource)(pc,{},400,800);
  const button={classList:{toggle(){}}};
  return Object.assign(new Lab(),{
    ui:{face:button,body:button,screen:{getBoundingClientRect:()=>({left:0,bottom:432,width:400,height:432})}},
    model:{model:{meshInstances:meshes}},height:1,x:0,aspect:1.6,
    cam:{camera:{fov:36},setPosition(...v){this.pos=v;},lookAt(...v){this.focus=v;}},
    shadow:{setLocalScale(){},setPosition(...v){this.pos=v;}},note(msg){this.lastMessage=msg;}
  });
}

// Independently project all eight corners, including those nearest the lens.
function occupancy(lab,box){
  const {pitch,yaw,cam,aspect}=lab;
  const tx=Math.tan(cam.camera.fov*Math.PI/360)*(cam.camera.horizontalFov?1:aspect);
  let worst=0;
  for(let i=0;i<8;i++){
    const [x,y,z]=['x','y','z'].map((k,j)=>box.center[k]+((i>>j)&1?1:-1)*box.halfExtents[k]-cam.pos[j]);
    const right=Math.cos(yaw)*x+Math.sin(yaw)*z;
    const forward=Math.cos(yaw)*z-Math.sin(yaw)*x;
    const depth=forward*Math.cos(pitch)-Math.sin(pitch)*y;
    const up=y*Math.cos(pitch)+Math.sin(pitch)*forward;
    if(!(depth>cam.camera.nearClip && depth<cam.camera.farClip))return Infinity;
    worst=Math.max(worst,Math.abs(right)/(tx*depth),Math.abs(up)*aspect/(tx*depth));
  }
  return worst;
}
test('全身跟随偏心、非均匀尺寸和场景缩放，横竖 FOV 与旋转时均留在画面',()=>{
  const b=new Box(),lab=rig([{aabb:b},{visible:false,aabb:new Box([500,0,0],[100,100,100])}]);
  lab.view(false);
  for(const scale of [.0001,.02,1,42.76,500])for(const aspect of [.45,1,1.65,3]){
    b.center.set(.62*scale,scale,-.4*scale);
    b.halfExtents.set(.98*scale,.8*scale,.6*scale);
    for(const horizontalFov of [true,false])for(const [yaw,pitch] of [[0,.115],[1.1,-.42],[2.5,.88]]){
      Object.assign(lab,{yaw,pitch,aspect});
      lab.cam.camera.horizontalFov=horizontalFov;
      expect(lab.camera(1/60)).toBe(true);
      expect(occupancy(lab,b)).toBeLessThan(.97);
      expect(lab.cam.focus[0]).toBeCloseTo(b.center.x);
    }
  }
});
test('头骨蒙皮范围优先于固定身高，隐藏网格不会拉远镜头，点头时抑制抽动',()=>{
  const body=new Box([.3,1,-.1],[1,1,.5]),head=new Box([.38,.3,-.15],[.42,.43,.34]);
  const bone={name:'DEF-Head',getWorldTransform:()=>({y:1.1}),getPosition:()=>({y:1.08})};
  const lab=rig([{aabb:body,mesh:{boneAabb:[head],boneUsed:[true]},skinInstance:{bones:[bone],skin:{inverseBindPose:[{}]}}}]);
  lab.view(false);lab.camera();
  const full=lab.framing.range;
  lab.view(true);lab.camera();
  expect(lab.framing.hasHead).toBe(true);
  expect(lab.cam.focus[0]).toBeCloseTo(.38);
  expect(lab.cam.focus[1]).toBeLessThan(1.45);
  expect(lab.framing.range).toBeLessThan(full);
  expect(occupancy(lab,lab.framing.head)).toBeLessThan(.91);
  lab.camera();lab.camera();
  const prior=lab.framing.range;
  head.center.y+=.002;lab.camera();
  expect(lab.framing.range).toBe(prior);
  expect(lab.shadow.enabled).toBe(false);
});
test('面部独立网格、无骨骼回退、零尺寸恢复和手机画布切换',()=>{
  const meshes=[{aabb:new Box()}],lab=rig(meshes);
  lab.view(true);expect(lab.camera(3)).toBe(false);expect(lab.lastMessage).toContain('尺寸');
  meshes[0].aabb=new Box([2,1,3],[.6,1,.4]);
  lab.layout();expect(lab.cam.camera.rect.v[3]).toBe(.54);
  expect(lab.camera()).toBe(true);
  expect(lab.cam.focus[0]).toBe(2);
  expect(lab.cam.focus[1]).toBeGreaterThan(1);
  expect(lab.framing.hasHead).toBe(false);
  meshes.push({node:{name:'pasted__Face'},aabb:new Box([1.9,1.7,2.7],[.2,.2,.2])});
  lab.camera();expect(lab.framing.hasHead).toBe(true);
  expect(lab.cam.focus[1]).toBeCloseTo(1.7);
  expect(occupancy(lab,lab.framing.head)).toBeLessThan(.91);
});
test('大头角色优先以独立眼睛网格为中心，切回全身时仍完整包含头饰和身体',()=>{
  const body=new Box([.6,1,0],[.8,1,.7]),eyes=new Box([.45,1.15,-.28],[.24,.13,.13]);
  const lab=rig([{node:{name:'pasted__Face'},aabb:body},{node:{name:'pasted__eye'},aabb:eyes}]);
  lab.view(true);lab.camera();
  expect(lab.cam.focus[0]).toBeCloseTo(.45);
  expect(lab.cam.focus[1]).toBeLessThan(1.15);
  expect(occupancy(lab,eyes)).toBeLessThan(.95);
  const faceDistance=lab.framing.range;
  lab.view(false);lab.camera();
  expect(lab.framing.range).toBeGreaterThan(faceDistance*1.6);
  expect(occupancy(lab,body)).toBeLessThan(.95);
});
