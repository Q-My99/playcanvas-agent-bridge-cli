import {test,expect} from 'bun:test';
import {inspectJs,sources} from '../../plugins/custom-tools/src/script-index.js';

test('跨工程识别全局对象上的经典注册，保留仅针对名称的替换范围',()=>{
  for(const base of ['pc','window.pc','window["pc"]','globalThis.pc','self.pc']){
    const code='const Animation='+base+'["createScript"]("ctAnimVariants");';
    const info=inspectJs(code);
    expect(info.calls).toHaveLength(1);
    const [call]=info.calls;
    expect(call.name).toBe('ctAnimVariants');
    expect(code.slice(call.start,call.end)).toBe('"ctAnimVariants"');
    expect(info.dynamic).toBe(false);
    expect(info.nonClassic).toBe(false);
  }
  expect(inspectJs('service.pc.createScript("notGlobal");').calls).toHaveLength(0);
});

test('类注册只能提供冲突提示，不能按经典脚本隔离或原位升级',()=>{
  const info=inspectJs("class V extends pc.ScriptType {} window.pc.registerScript(V,'ctAnimVariants'); V.attributes.add('faceCamera',{});");
  expect(info.calls).toHaveLength(1);
  expect(info.calls[0]).toMatchObject({name:'ctAnimVariants',kind:'registerScript'});
  expect(info.nonClassic).toBe(true);
  expect(info.animFacing).toBeUndefined();
  const mixed=inspectJs('pc.createScript("ctAnimVariants"); pc.registerScript(V,"ctAnimVariants")');
  expect(mixed.calls.map(c=>c.name)).toEqual(['ctAnimVariants','ctAnimVariants']);
  expect(mixed.nonClassic).toBe(true);
});

test('动态注册和间接调用保持待核对，不从变量或类名猜测注册名',()=>{
  for(const code of [
    'window.pc.createScript(name);','pc.registerScript(V);','pc.registerScript(V, name);',
    'const make=pc.createScript; make("ctAnimVariants");',
    'const {registerScript:register}=window.pc; register(V,"ctAnimVariants");'
  ]){
    const info=inspectJs(code);
    expect(info.dynamic).toBe(true);
    expect(info.calls).toHaveLength(0);
    expect(info.animFacing).toBeUndefined();
  }
});

test('转向属性只认同一作用域中受支持的 ctAnimVariants 构造器',()=>{
  const source=sources.ctAnimVariants;
  expect(inspectJs(source).animFacing).toBe(true);
  const old=source.split('\n').filter(line=>!line.includes("attributes.add('faceCamera'")).join('\n');
  expect(inspectJs(old).animFacing).toBe(false);
  const head="const A=window.pc.createScript('ctAnimVariants');";
  const attrs="A.attributes.add('overrideEnabled',{}); A.attributes.add('rulesV1',{});";
  expect(inspectJs(head+attrs+"Other.attributes.add('faceCamera',{}); // A.attributes.add('faceCamera',{});").animFacing).toBe(false);
  expect(inspectJs("(function(){"+head+" A['attributes']['add']('faceCamera',{}); })();").animFacing).toBe(true);
  for(const text of [
    head, head+"Other.attributes.add('faceCamera',{});",head+attrs+"A.attributes.add(dynamic,{});",
    head+"function unrelated(A){A.attributes.add('faceCamera',{});}",
    head+"if (enabled) A.attributes.add('faceCamera',{});",
    head+"A=Other; A.attributes.add('faceCamera',{});",
    head+"A.attributes.add('faceCamera',{}); pc.createScript('ctAnimVariants');"
  ])expect(inspectJs(text).animFacing).toBeUndefined();
});
