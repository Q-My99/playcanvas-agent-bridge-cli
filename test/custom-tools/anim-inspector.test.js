import {test,expect} from 'bun:test';
import {mountAnimInspector} from '../../plugins/custom-tools/src/anim-inspector.js';

test('导航、点播和互动下拉通过 Editor 的 mousedown 过滤，选择仍写入原字段',async()=>{
  const keys=['targetStart','targetWait','targetWalk','targetRun','targetStop','targetOver','explainTarget','customTarget'];
  const saved=['document','Option','MutationObserver'].map(key=>[key,Object.getOwnPropertyDescriptor(globalThis,key)]);
  class Element extends EventTarget {
    constructor(tag){super();this.tagName=tag.toUpperCase();}
    style={};dataset={};options=[];className='';isConnected=true;
    classList={
      contains:key=>this.className.split(/\s+/).includes(key),
      add:key=>{this.className+=' '+key;},
      remove:key=>{this.className=this.className.split(/\s+/).filter(k=>k!==key).join(' ');},
      toggle(){}
    };
    setAttribute(){} append(){} before(){} remove(){}
    after(control){this.control=control;control.parentNode=this.parentNode;}
    replaceChildren(){this.options=[];}
    add(option){this.options.push(option);}
  }
  const fields=Object.fromEntries(['overrideEnabled',...keys].map(key=>{
    const dom=new Element('div'),row=new Element('div');
    dom.parentNode=row;
    return [key,{dom,parent:{dom:row},value:key==='targetWait'?'idle':'',readOnly:key==='targetRun'}];
  }));
  const inspector={getField:path=>fields[path.split('.').at(-1)]};
  const entity={get:path=>path==='components.anim.animationAssets'?{'Base:idle':{asset:1},'Base:wave':{asset:2}}:null};
  const ui={_scriptName:'ctAnimVariants',_attributesInspector:inspector,_entities:[entity]};
  const clips=new Map();
  const events=new EventTarget();
  const on=(name,fn)=>{
    events.addEventListener(name,fn);
    return {unbind:()=>events.removeEventListener(name,fn)};
  };
  for(const id of [1,2]){
    const item={name:'clip'+id,on,get:key=>key==='type'?'animation':item.name};
    clips.set(id,item);
  }
  const editor={call:()=>({dom:{querySelectorAll:()=>[{ui}]}}),api:{globals:{assets:{on,get:id=>clips.get(id)}}}};
  let dispose,scan;
  try {
    globalThis.document={createElement:tag=>new Element(tag),head:new Element('head')};
    globalThis.Option=class{constructor(text,value){this.text=text;this.value=value;}};
    globalThis.MutationObserver=class{constructor(fn){scan=fn;}observe(){}disconnect(){}};
    const late=fields.customTarget;
    delete fields.customTarget;
    mountAnimInspector(editor,{onDispose:fn=>{dispose=fn;}});
    fields.customTarget=late;
    scan();
    for(const key of keys){
      const field=fields[key],select=field.dom.control;
      expect(select.tagName).toBe('SELECT');
      // The Editor cancels default mouse actions on unmarked SELECT elements.
      select.addEventListener('mousedown',event=>{
        if(!event.target.classList.contains('selectable'))event.preventDefault();
      });
      expect(select.dispatchEvent(new Event('mousedown',{cancelable:true}))).toBe(true);
      expect(select.options.map(o=>o.value)).toEqual(['idle','wave','']);
      expect(select.value).toBe(field.value);
      expect(select.disabled).toBe(field.readOnly);
      select.value='wave';select.onchange();
      expect(field.value).toBe(field.readOnly?'':'wave');
    }
    // Older projects may gain the camera option only after parsing an upgrade.
    const facing=new Element('input'),facingRow=new Element('div');
    facing.parentNode=facingRow;
    fields.faceCamera={dom:facing,parent:{dom:facingRow},value:true};
    scan();
    expect(+facingRow.style.order).toBeGreaterThan(+fields.overrideEnabled.parent.dom.style.order);
    expect(+facingRow.style.order).toBeLessThan(+fields.targetStart.parent.dom.style.order);
    expect(fields.faceCamera.value).toBe(true);
    delete fields.faceCamera;
    scan();
    expect(fields.targetWait.dom.control?.tagName).toBe('SELECT');
    clips.get(2).name='举手挥动';
    events.dispatchEvent(new Event('name:set'));
    await Promise.resolve();
    const current=fields.targetWait.dom.control;
    expect(current.options[1].text).toContain('举手挥动');
    clips.delete(2);events.dispatchEvent(new Event('remove'));await Promise.resolve();
    expect(current.options[1].disabled).toBe(true);
    expect(current.options[1].text).toContain('未绑定');
    clips.clear();events.dispatchEvent(new Event('remove'));await Promise.resolve();
    expect(current.disabled).toBe(false);
    current.value='';current.onchange();
    expect(fields.targetWait.value).toBe('');
    fields.targetWait.dom.control=null;
    current.parentNode=null;
    scan();
    expect(fields.targetWait.dom.control?.tagName).toBe('SELECT');
  }finally{
    dispose?.();
    for(const [key,descriptor] of saved){
      if(descriptor)Object.defineProperty(globalThis,key,descriptor);
      else delete globalThis[key];
    }
  }
});
