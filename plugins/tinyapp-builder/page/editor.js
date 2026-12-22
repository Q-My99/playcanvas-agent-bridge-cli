// Runs in the PlayCanvas Editor page once the Editor is ready.
// In scope: plugin, editor, pc, pcui, runtimeApp.

function plainAssetJson(asset) {
  if (!asset) return null;
  if (typeof asset.json === "function") return asset.json();
  if (asset.observer && typeof asset.observer.json === "function") return asset.observer.json();
  return null;
}

function collectReachableEntities(entities, skippedIds) {
  if (!entities || typeof entities !== "object") return {};
  let primaryRootId = null;
  const undefinedParentIds = [];
  for (const [id, ent] of Object.entries(entities)) {
    if (!ent || (skippedIds && skippedIds.has(id))) continue;
    if (ent.parent === null) primaryRootId = id;
    else if (ent.parent === undefined) undefinedParentIds.push(id);
  }
  const roots = primaryRootId !== null ? [primaryRootId] : undefinedParentIds;
  if (roots.length === 0) return {};
  const reachable = {};
  const stack = [...roots];
  while (stack.length > 0) {
    const id = stack.pop();
    if (!id || reachable[id] || (skippedIds && skippedIds.has(id))) continue;
    const ent = entities[id];
    if (!ent) continue;
    reachable[id] = ent;
    if (Array.isArray(ent.children)) {
      for (const cid of ent.children) {
        if (typeof cid === "string" && !reachable[cid] && !(skippedIds && skippedIds.has(cid))) {
          stack.push(cid);
        }
      }
    }
  }
  return reachable;
}

function collectSubtreeIds(entities, rootId, includeRoot) {
  const result = new Set();
  const stack = includeRoot
    ? [rootId]
    : [...(Array.isArray(entities[rootId] && entities[rootId].children) ? entities[rootId].children : [])];
  while (stack.length > 0) {
    const id = stack.pop();
    if (!id || result.has(id)) continue;
    result.add(id);
    const ent = entities[id];
    if (ent && Array.isArray(ent.children)) {
      for (const cid of ent.children) {
        if (typeof cid === "string" && !result.has(cid)) stack.push(cid);
      }
    }
  }
  return result;
}

/**
 * 收集 sdsTinyRootHandler 裁剪后的子树 ID、R3/R4 关联子模板 ID 及 R4 模板原资产（供节点侧校验未 Apply 修改）。
 */
function inspectNestedHandlers(entities, assets, skippedIds) {
  const prunedIds = new Set();
  const childTemplateIds = new Set();
  const referencedTemplates = {};

  // 仅在根节点可达实体中找出启用中的顶层 sdsTinyRootHandler，忽略孤立实体上的 handler
  const reachable = collectReachableEntities(entities, skippedIds);
  const allHandlerIds = new Set();
  for (const [entityId, entity] of Object.entries(reachable)) {
    const scriptComp = entity && entity.components && entity.components.script;
    const handler = scriptComp && scriptComp.scripts && scriptComp.scripts.sdsTinyRootHandler;
    if (scriptComp && scriptComp.enabled !== false && handler && handler.enabled !== false) {
      allHandlerIds.add(entityId);
    }
  }
  const isDescendantOfHandler = (entityId) => {
    let cur = entities && entities[entityId] && entities[entityId].parent;
    const guard = new Set();
    while (typeof cur === "string" && entities[cur] && !guard.has(cur)) {
      guard.add(cur);
      if (allHandlerIds.has(cur)) return true;
      cur = entities[cur].parent;
    }
    return false;
  };
  const topHandlerIds = [...allHandlerIds].filter((id) => !isDescendantOfHandler(id));

  for (const entityId of topHandlerIds) {
    const entity = entities[entityId];
    const handler =
      entity &&
      entity.components &&
      entity.components.script &&
      entity.components.script.scripts &&
      entity.components.script.scripts.sdsTinyRootHandler;
    if (!handler) continue;

    // 规则 R1：handler 节点下所有子节点都会被裁剪
    for (const cid of collectSubtreeIds(entities, entityId, false)) {
      prunedIds.add(cid);
    }

    const attrs = (handler && handler.attributes) || {};
    const mode = typeof attrs.type === "string" ? attrs.type : "TinyAPP";
    if (mode.toLowerCase() !== "testtemplate") continue;

    if (Number.isInteger(attrs.testTemplate) && attrs.testTemplate > 0) {
      // 规则 R3
      childTemplateIds.add(String(attrs.testTemplate));
      continue;
    }

    // 规则 R4：检查唯一直接子节点的 template_id
    const directChildren = (Array.isArray(entity.children) ? entity.children : []).filter(
      (cid) => entities[cid] && !(skippedIds && skippedIds.has(cid))
    );
    if (directChildren.length === 1) {
      const childEnt = entities[directChildren[0]];
      const tplId = childEnt && Number(childEnt.template_id);
      if (Number.isInteger(tplId) && tplId > 0) {
        const key = String(tplId);
        childTemplateIds.add(key);
        if (!referencedTemplates[key]) {
          const tplAsset = assets.get(tplId);
          const tplJson = plainAssetJson(tplAsset);
          if (tplJson) referencedTemplates[key] = tplJson;
        }
      }
    }
  }

  return { prunedIds, childTemplateIds: [...childTemplateIds], referencedTemplates };
}

function collectScriptSchemas(assets) {
  const map = new Map();
  if (!assets || typeof assets.list !== "function") return map;
  for (const asset of assets.list()) {
    if (!asset || typeof asset.get !== "function" || asset.get("type") !== "script") continue;
    const json = plainAssetJson(asset);
    const parsedScripts = json && json.data && json.data.scripts;
    if (!parsedScripts || typeof parsedScripts !== "object") continue;
    for (const [scriptName, meta] of Object.entries(parsedScripts)) {
      if (meta && meta.attributes && typeof meta.attributes === "object") {
        map.set(scriptName, meta.attributes);
      }
    }
  }
  return map;
}

function addAssetIdRecursive(assets, rawId, ids, scriptSchemas, depth, excludeTypes) {
  if (!Number.isInteger(rawId) || rawId <= 0 || depth > 100) return;
  const id = String(rawId);
  if (ids.has(id)) return;
  const referenced = assets.get(Number(rawId));
  if (!referenced) return;
  const type = typeof referenced.get === "function" ? referenced.get("type") : null;
  if (excludeTypes && type && excludeTypes.has(type)) return;
  if (typeof referenced.get === "function" && referenced.get("source") === true) return;
  ids.add(id);
  const json = plainAssetJson(referenced);
  if (json) collectAssetDataDependencies(assets, json, ids, scriptSchemas, depth + 1, excludeTypes);
}

function addAssetIdArray(assets, arr, ids, scriptSchemas, depth, excludeTypes) {
  if (!Array.isArray(arr)) return;
  for (const item of arr) addAssetIdRecursive(assets, item, ids, scriptSchemas, depth, excludeTypes);
}

function collectScriptAttrRefs(assets, value, attrSchema, ids, scriptSchemas, depth, excludeTypes) {
  if (!attrSchema || value === null || value === undefined) return;
  if (attrSchema.type === "asset") {
    if (attrSchema.array) addAssetIdArray(assets, value, ids, scriptSchemas, depth, excludeTypes);
    else addAssetIdRecursive(assets, value, ids, scriptSchemas, depth, excludeTypes);
    return;
  }
  if (attrSchema.type === "json" && Array.isArray(attrSchema.schema)) {
    const items = attrSchema.array && Array.isArray(value) ? value : [value];
    for (const item of items) {
      if (!item || typeof item !== "object") continue;
      for (const sub of attrSchema.schema) {
        if (sub && sub.name) {
          collectScriptAttrRefs(assets, item[sub.name], sub, ids, scriptSchemas, depth, excludeTypes);
        }
      }
    }
  }
}

function collectEntityAssetDependencies(assets, entities, ids, scriptSchemas, depth, excludeTypes) {
  if (!entities || typeof entities !== "object" || depth > 100) return;
  for (const ent of Object.values(entities)) {
    const comps = ent && ent.components;
    if (!comps || typeof comps !== "object") continue;
    if (comps.model) {
      addAssetIdRecursive(assets, comps.model.asset, ids, scriptSchemas, depth, excludeTypes);
      addAssetIdRecursive(assets, comps.model.materialAsset, ids, scriptSchemas, depth, excludeTypes);
      if (comps.model.mapping && typeof comps.model.mapping === "object") {
        for (const val of Object.values(comps.model.mapping)) {
          addAssetIdRecursive(assets, val, ids, scriptSchemas, depth, excludeTypes);
        }
      }
    }
    if (comps.render) {
      addAssetIdRecursive(assets, comps.render.asset, ids, scriptSchemas, depth, excludeTypes);
      addAssetIdRecursive(assets, comps.render.material, ids, scriptSchemas, depth, excludeTypes);
      addAssetIdArray(assets, comps.render.materialAssets, ids, scriptSchemas, depth, excludeTypes);
    }
    if (comps.collision) {
      addAssetIdRecursive(assets, comps.collision.asset, ids, scriptSchemas, depth, excludeTypes);
      addAssetIdRecursive(assets, comps.collision.renderAsset, ids, scriptSchemas, depth, excludeTypes);
    }
    if (comps.animation) {
      addAssetIdArray(assets, comps.animation.assets, ids, scriptSchemas, depth, excludeTypes);
    }
    if (comps.audiosource) {
      addAssetIdArray(assets, comps.audiosource.assets, ids, scriptSchemas, depth, excludeTypes);
    }
    if (comps.anim) {
      addAssetIdRecursive(assets, comps.anim.stateGraphAsset, ids, scriptSchemas, depth, excludeTypes);
      if (comps.anim.animationAssets && typeof comps.anim.animationAssets === "object") {
        for (const slot of Object.values(comps.anim.animationAssets)) {
          addAssetIdRecursive(assets, slot && slot.asset, ids, scriptSchemas, depth, excludeTypes);
        }
      }
    }
    if (comps.sound && comps.sound.slots && typeof comps.sound.slots === "object") {
      for (const slot of Object.values(comps.sound.slots)) {
        addAssetIdRecursive(assets, slot && slot.asset, ids, scriptSchemas, depth, excludeTypes);
      }
    }
    if (comps.element) {
      addAssetIdRecursive(assets, comps.element.fontAsset, ids, scriptSchemas, depth, excludeTypes);
      addAssetIdRecursive(assets, comps.element.textureAsset, ids, scriptSchemas, depth, excludeTypes);
      addAssetIdRecursive(assets, comps.element.spriteAsset, ids, scriptSchemas, depth, excludeTypes);
      addAssetIdRecursive(assets, comps.element.materialAsset, ids, scriptSchemas, depth, excludeTypes);
    }
    if (comps.button) {
      addAssetIdRecursive(assets, comps.button.hoverSpriteAsset, ids, scriptSchemas, depth, excludeTypes);
      addAssetIdRecursive(assets, comps.button.pressedSpriteAsset, ids, scriptSchemas, depth, excludeTypes);
      addAssetIdRecursive(assets, comps.button.inactiveSpriteAsset, ids, scriptSchemas, depth, excludeTypes);
      addAssetIdRecursive(assets, comps.button.hoverTextureAsset, ids, scriptSchemas, depth, excludeTypes);
      addAssetIdRecursive(assets, comps.button.pressedTextureAsset, ids, scriptSchemas, depth, excludeTypes);
      addAssetIdRecursive(assets, comps.button.inactiveTextureAsset, ids, scriptSchemas, depth, excludeTypes);
    }
    if (comps.sprite) {
      addAssetIdRecursive(assets, comps.sprite.spriteAsset, ids, scriptSchemas, depth, excludeTypes);
      if (comps.sprite.clips && typeof comps.sprite.clips === "object") {
        for (const clip of Object.values(comps.sprite.clips)) {
          addAssetIdRecursive(assets, clip && clip.spriteAsset, ids, scriptSchemas, depth, excludeTypes);
        }
      }
    }
    if (comps.particlesystem) {
      addAssetIdRecursive(assets, comps.particlesystem.colorMapAsset, ids, scriptSchemas, depth, excludeTypes);
      addAssetIdRecursive(assets, comps.particlesystem.normalMapAsset, ids, scriptSchemas, depth, excludeTypes);
      addAssetIdRecursive(assets, comps.particlesystem.mesh, ids, scriptSchemas, depth, excludeTypes);
      addAssetIdRecursive(assets, comps.particlesystem.meshAsset, ids, scriptSchemas, depth, excludeTypes);
      addAssetIdRecursive(assets, comps.particlesystem.renderAsset, ids, scriptSchemas, depth, excludeTypes);
    }
    if (comps.light) {
      addAssetIdRecursive(assets, comps.light.cookieAsset, ids, scriptSchemas, depth, excludeTypes);
    }
    if (comps.gsplat) {
      addAssetIdRecursive(assets, comps.gsplat.asset, ids, scriptSchemas, depth, excludeTypes);
    }
    if (comps.script && comps.script.scripts && typeof comps.script.scripts === "object") {
      for (const [scriptName, scriptCfg] of Object.entries(comps.script.scripts)) {
        const attrs = scriptCfg && scriptCfg.attributes;
        if (!attrs || typeof attrs !== "object") continue;
        const schemaMap = scriptSchemas.get(scriptName);
        if (!schemaMap) continue;
        for (const [attrName, attrVal] of Object.entries(attrs)) {
          if (scriptName === "sdsTinyRootHandler" && attrName === "testTemplate") continue;
          collectScriptAttrRefs(assets, attrVal, schemaMap[attrName], ids, scriptSchemas, depth, excludeTypes);
        }
      }
    }
  }
}

function collectAssetDataDependencies(assets, assetJson, ids, scriptSchemas, depth, excludeTypes) {
  const type = String((assetJson && assetJson.type) || "");
  const data = assetJson && assetJson.data;
  if (!data || typeof data !== "object" || depth > 100) return;

  if (type === "material") {
    for (const [k, v] of Object.entries(data)) {
      if (k === "shader" || k.endsWith("Map")) {
        addAssetIdRecursive(assets, v, ids, scriptSchemas, depth, excludeTypes);
      }
    }
    return;
  }
  if (type === "cubemap") {
    addAssetIdArray(assets, data.textures, ids, scriptSchemas, depth, excludeTypes);
    return;
  }
  if (type === "sprite") {
    addAssetIdRecursive(assets, data.textureAtlasAsset, ids, scriptSchemas, depth, excludeTypes);
    return;
  }
  if (type === "model") {
    if (Array.isArray(data.mapping)) {
      for (const item of data.mapping) {
        addAssetIdRecursive(assets, item && item.material, ids, scriptSchemas, depth, excludeTypes);
      }
    }
    return;
  }
  if (type === "render" || type === "container") {
    addAssetIdRecursive(assets, data.containerAsset, ids, scriptSchemas, depth, excludeTypes);
    addAssetIdArray(assets, data.materialAssets, ids, scriptSchemas, depth, excludeTypes);
    return;
  }
  if (type === "bundle") {
    addAssetIdArray(assets, data.assets, ids, scriptSchemas, depth, excludeTypes);
    return;
  }
  if (type === "font") {
    addAssetIdRecursive(assets, data.jsonAsset, ids, scriptSchemas, depth, excludeTypes);
    addAssetIdArray(assets, data.textureAssets, ids, scriptSchemas, depth, excludeTypes);
    return;
  }
  if (type === "template") {
    collectEntityAssetDependencies(assets, data.entities, ids, scriptSchemas, depth, excludeTypes);
  }
}

function templateScriptNames(entities, skippedIds) {
  const names = new Set();
  for (const [id, entity] of Object.entries(entities || {})) {
    if (skippedIds && skippedIds.has(id)) continue;
    const scripts =
      entity &&
      entity.components &&
      entity.components.script &&
      entity.components.script.scripts;
    for (const name of Object.keys(scripts || {})) names.add(name);
  }
  return [...names];
}

function readProjectSettings() {
  let rawProjectSettings = {};
  if (typeof editor.call === "function") {
    const ps = editor.call("settings:project");
    if (ps && typeof ps.json === "function") rawProjectSettings = ps.json();
  }
  if (!rawProjectSettings || Object.keys(rawProjectSettings).length === 0) {
    rawProjectSettings = (window.config && window.config.project && window.config.project.settings) || {};
  }
  return rawProjectSettings || {};
}

function findScriptAssetForName(assets, name) {
  const direct =
    (typeof assets.getAssetForScript === "function" && assets.getAssetForScript(name)) ||
    (editor.assets &&
      typeof editor.assets.getAssetForScript === "function" &&
      editor.assets.getAssetForScript(name));
  if (direct && direct.get("type") === "script" && direct.get("source") !== true) {
    return direct;
  }
  const list = typeof assets.list === "function" ? assets.list() : [];
  for (const asset of list) {
    if (!asset || asset.get("type") !== "script" || asset.get("source") === true) continue;
    if (asset.get("data.scripts." + name) !== undefined) return asset;
    const json = plainAssetJson(asset);
    if (
      json &&
      json.data &&
      json.data.scripts &&
      Object.prototype.hasOwnProperty.call(json.data.scripts, name)
    ) {
      return asset;
    }
  }
  const expectedFile = name + ".js";
  return list.find((asset) => {
    if (!asset || asset.get("type") !== "script" || asset.get("source") === true) return false;
    if (asset.get("name") === name) return true;
    const json = plainAssetJson(asset);
    return Boolean(json && json.file && json.file.filename === expectedFile);
  });
}

function collectOrderedScripts(assets, keptEntities, scriptOrder, skipNames) {
  const rank = new Map();
  if (Array.isArray(scriptOrder)) {
    scriptOrder.forEach((rawId, idx) => {
      const id = Number(rawId);
      if (Number.isFinite(id) && !rank.has(id)) rank.set(id, idx);
    });
  }
  const byAssetId = new Map();
  const skippedBuiltinScripts = new Set();

  for (const name of templateScriptNames(keptEntities, null)) {
    if (skipNames && skipNames.has(name)) continue;
    if (name.startsWith("sds")) {
      skippedBuiltinScripts.add(name);
      continue;
    }
    const scriptAsset = findScriptAssetForName(assets, name);
    if (!scriptAsset) {
      if (name === "tween") skippedBuiltinScripts.add(name);
      continue;
    }
    const scriptJson = plainAssetJson(scriptAsset);
    const filename = scriptJson && scriptJson.file && scriptJson.file.filename;
    if (String(filename || (scriptJson && scriptJson.name) || "").startsWith("sds")) {
      skippedBuiltinScripts.add(name);
      continue;
    }
    const assetId = String(scriptAsset.get("id"));
    const declaredScripts = scriptJson && scriptJson.data && scriptJson.data.scripts;
    const declaredNames =
      declaredScripts && typeof declaredScripts === "object" ? Object.keys(declaredScripts) : [];
    const bucket = byAssetId.get(assetId) || {
      name,
      names: [],
      assetId,
      filename: String(filename || (scriptJson && scriptJson.name) || `${name}.js`),
      declaredNames,
    };
    if (!bucket.names.includes(name)) bucket.names.push(name);
    byAssetId.set(assetId, bucket);
  }

  const ordered = [...byAssetId.values()].sort((a, b) => {
    const ra = rank.has(Number(a.assetId)) ? rank.get(Number(a.assetId)) : Number.MAX_SAFE_INTEGER;
    const rb = rank.has(Number(b.assetId)) ? rank.get(Number(b.assetId)) : Number.MAX_SAFE_INTEGER;
    return ra !== rb ? ra - rb : Number(a.assetId) - Number(b.assetId);
  });

  return {
    scripts: ordered,
    skippedBuiltinScripts: [...skippedBuiltinScripts].sort(),
  };
}

function activeProjectUrl() {
  return window.config && window.config.project && window.config.project.id
    ? new URL("/project/" + window.config.project.id + "/overview", location.href).href
    : null;
}

plugin.handle("collectTemplateDependencies", (params) => {
  const assets = editor.api.globals.assets;
  const template = assets.get(Number(params.assetId));
  if (!template || template.get("type") !== "template") {
    throw new Error("Template asset not found: " + params.assetId);
  }
  const templateJson = plainAssetJson(template);
  if (!templateJson || !templateJson.data) {
    throw new Error("Template asset has no serializable data: " + params.assetId);
  }

  const rawEntities = (templateJson.data && templateJson.data.entities) || {};
  const nested = inspectNestedHandlers(rawEntities, assets, null);

  // 仅从裁剪后且根节点可达的实体中收集资产与脚本，避免把 handler 子树或孤立实体资源打进父包
  const keptEntities = collectReachableEntities(rawEntities, nested.prunedIds);

  const rawProjectSettings = readProjectSettings();
  const scriptOrder = Array.isArray(rawProjectSettings.scripts) ? rawProjectSettings.scripts : [];
  const scriptSchemas = collectScriptSchemas(assets);
  const ids = new Set();
  collectEntityAssetDependencies(assets, keptEntities, ids, scriptSchemas, 0, null);
  const { scripts } = collectOrderedScripts(assets, keptEntities, scriptOrder, null);
  for (const script of scripts) {
    ids.add(script.assetId);
  }

  return {
    template: templateJson,
    assets: [...ids].map((id) => plainAssetJson(assets.get(Number(id)))).filter(Boolean),
    scripts,
    childTemplateIds: nested.childTemplateIds,
    referencedTemplates: nested.referencedTemplates,
    projectUrl: activeProjectUrl(),
    sceneUrl: location.href,
  };
});

plugin.handle("collectSceneDependencies", () => {
  const assets = editor.api.globals.assets;
  const realtimeScene =
    editor.api &&
    editor.api.globals &&
    editor.api.globals.realtime &&
    editor.api.globals.realtime.scenes &&
    editor.api.globals.realtime.scenes.current;

  const sceneId = Number(
    (window.config && window.config.scene && window.config.scene.id) ||
      (realtimeScene && realtimeScene.id)
  );
  if (!Number.isSafeInteger(sceneId) || sceneId <= 0) {
    throw new Error("No active PlayCanvas scene found in the Editor.");
  }

  const sceneUniqueId = String(
    (window.config && window.config.scene && window.config.scene.uniqueId) ||
      (realtimeScene && realtimeScene.uniqueId) ||
      ""
  );
  const sceneName = String(
    (window.config && window.config.scene && window.config.scene.name) ||
      (realtimeScene && realtimeScene.data && realtimeScene.data.name) ||
      (typeof editor.call === "function" && editor.call("scene:name")) ||
      `Scene ${sceneId}`
  );

  // 读取场景设置
  let settings = {};
  if (
    editor.api &&
    editor.api.globals &&
    editor.api.globals.settings &&
    editor.api.globals.settings.scene &&
    typeof editor.api.globals.settings.scene.json === "function"
  ) {
    settings = editor.api.globals.settings.scene.json();
  } else if (typeof editor.call === "function") {
    const legacy = editor.call("sceneSettings");
    if (legacy && typeof legacy.json === "function") settings = legacy.json();
  }

  // 读取项目级 layers / layerOrder / batchGroups / scripts 加载顺序
  const rawProjectSettings = readProjectSettings();

  // 收集当前场景实体树
  const entities = {};
  const entitiesApi = editor.api && editor.api.globals && editor.api.globals.entities;
  if (entitiesApi && typeof entitiesApi.list === "function") {
    for (const ent of entitiesApi.list()) {
      const json = plainAssetJson(ent);
      if (json && json.resource_id) entities[json.resource_id] = json;
    }
  } else if (realtimeScene && realtimeScene.data && realtimeScene.data.entities) {
    Object.assign(entities, realtimeScene.data.entities);
  }

  // 预计算 EditorOnly 与 handler 子树以便精确筛选资产
  const editorOnlyIds = new Set();
  for (const [id, ent] of Object.entries(entities)) {
    const tags = Array.isArray(ent && ent.tags) ? ent.tags : [];
    if (tags.includes("EditorOnly")) {
      for (const sid of collectSubtreeIds(entities, id, true)) editorOnlyIds.add(sid);
    }
  }
  const nested = inspectNestedHandlers(entities, assets, editorOnlyIds);
  const excludedIds = new Set([...editorOnlyIds, ...nested.prunedIds]);
  const keptEntities = collectReachableEntities(entities, excludedIds);

  const excludeTypes = new Set(["script", "folder"]);
  const scriptSchemas = collectScriptSchemas(assets);
  const assetIds = new Set();
  if (settings && settings.render) {
    addAssetIdRecursive(assets, settings.render.skybox, assetIds, scriptSchemas, 0, excludeTypes);
  }
  collectEntityAssetDependencies(assets, keptEntities, assetIds, scriptSchemas, 0, excludeTypes);

  // 仅导出保留实体实际用到的脚本属性 schema，供 Node 端最终筛选与页面端使用完全一致的脚本资产依赖规则
  const usedScriptSchemas = {};
  for (const scriptName of templateScriptNames(keptEntities, null)) {
    const schema = scriptSchemas.get(scriptName);
    if (schema) usedScriptSchemas[scriptName] = schema;
  }

  // 收集场景保留实体挂载的非内置脚本（已排除 EditorOnly、R1-R4 子 TinyApp 子树、initTinyAppRoot 及 sds*）
  const scriptOrder = Array.isArray(rawProjectSettings.scripts) ? rawProjectSettings.scripts : [];
  const collectedScripts = collectOrderedScripts(
    assets,
    keptEntities,
    scriptOrder,
    new Set(["initTinyAppRoot"])
  );

  return {
    sceneId,
    sceneUniqueId,
    sceneName,
    settings,
    entities,
    projectSettings: {
      layers: rawProjectSettings.layers || {},
      layerOrder: rawProjectSettings.layerOrder || [],
      batchGroups: rawProjectSettings.batchGroups || {},
    },
    assets: [...assetIds].map((id) => plainAssetJson(assets.get(Number(id)))).filter(Boolean),
    scripts: collectedScripts.scripts,
    skippedBuiltinScripts: collectedScripts.skippedBuiltinScripts,
    scriptOrder,
    scriptSchemas: usedScriptSchemas,
    referencedTemplates: nested.referencedTemplates,
    childTemplateIds: nested.childTemplateIds,
    projectId: window.config && window.config.project && window.config.project.id
      ? String(window.config.project.id)
      : null,
    projectUrl: activeProjectUrl(),
    sceneUrl: location.href,
  };
});

let panel = null;
let refreshTimer = null;
let activePanelKey = null;
let selectedTemplateAsset = null;

function selectedState() {
  let type = null;
  try {
    if (typeof editor.call === "function") {
      type = editor.call("selector:type") || null;
      const items = editor.call("selector:items");
      if (Array.isArray(items)) return { known: true, type, items };
    }
  } catch {
    // 回退到公共 selection API
  }
  const selection = editor.api && editor.api.globals && editor.api.globals.selection;
  const items =
    selection &&
    ((Array.isArray(selection.items) && selection.items) ||
      (typeof selection.list === "function" && selection.list()) ||
      (typeof selection.get === "function" && selection.get()));
  return Array.isArray(items)
    ? { known: true, type, items }
    : { known: false, type: null, items: [] };
}

function destroyPanel() {
  if (panel && typeof panel.destroy === "function") panel.destroy();
  panel = null;
  activePanelKey = null;
  selectedTemplateAsset = null;
}

function panelIsAttached(layout) {
  if (!panel || panel.destroyed === true) return false;
  if (panel.dom && typeof panel.dom.isConnected === "boolean") return panel.dom.isConnected;
  if ("parent" in panel) return panel.parent === layout;
  return true;
}

function appendRow(container, labelText, control) {
  const row = new pcui.Container();
  row.flex = true;
  row.flexDirection = "row";
  row.append(new pcui.Label({ text: labelText }));
  row.append(control);
  container.append(row);
}

function showTemplatePanel(asset) {
  const type = asset && typeof asset.get === "function" ? asset.get("type") : null;
  const id = asset && typeof asset.get === "function" ? String(asset.get("id")) : null;
  if (type !== "template" || !id) {
    destroyPanel();
    return;
  }
  const layout = typeof editor.call === "function" && editor.call("layout.attributes");
  if (!pcui || !pcui.Container || !pcui.Button || !pcui.Label || !pcui.TextInput || !layout) return;
  const panelKey = `template:${id}`;
  if (panel && activePanelKey === panelKey && panelIsAttached(layout)) return;
  destroyPanel();

  const projectId =
    window.config && window.config.project && window.config.project.id
      ? String(window.config.project.id)
      : "project";
  const suffixKey = `pcbridge:builder:${id}:suffix`;
  const prefixKey = `pcbridge:builder:${projectId}:prefix`;
  const urlKey = `pcbridge:builder:${id}:url`;
  const container = new pcui.Container();
  container.flex = true;
  container.flexDirection = "column";
  if (container.class && typeof container.class.add === "function") {
    container.class.add("pcbridge-tiny-builder");
  }
  container.append(new pcui.Label({ text: "pcbridge Tiny Builder" }));
  const prefixInput = new pcui.TextInput({ value: localStorage.getItem(prefixKey) || "" });
  const suffixInput = new pcui.TextInput({ value: localStorage.getItem(suffixKey) || "" });
  if (typeof prefixInput.on === "function") {
    prefixInput.on("change", () => localStorage.setItem(prefixKey, String(prefixInput.value || "")));
    suffixInput.on("change", () => localStorage.setItem(suffixKey, String(suffixInput.value || "")));
  }
  appendRow(container, "上传目录", prefixInput);
  appendRow(container, "文件后缀", suffixInput);
  const pathLabel = new pcui.Label({ text: localStorage.getItem(urlKey) || "" });
  appendRow(container, "引用路径", pathLabel);
  const buildButton = new pcui.Button({ text: "构建并上传到 S3" });
  const copyButton = new pcui.Button({ text: "复制引用路径" });
  const logLabel = new pcui.Label({ text: "从项目 .env 或工作区 .env 读取 S3 配置" });
  copyButton.on("click", () => {
    if (pathLabel.text) void navigator.clipboard.writeText(pathLabel.text);
  });
  buildButton.on("click", async () => {
    buildButton.enabled = false;
    try {
      let job = await plugin.call("start", {
        templateAssetId: id,
        suffix: String(suffixInput.value || ""),
        prefix: String(prefixInput.value || ""),
      });
      while (job.state !== "completed" && job.state !== "error") {
        logLabel.text = job.message || job.state;
        await new Promise((resolve) => setTimeout(resolve, 1000));
        job = await plugin.call("status", { jobId: job.id }, 30000);
      }
      if (job.state === "error") throw new Error(job.error || "Template build failed.");
      pathLabel.text = job.publicUrl || "";
      localStorage.setItem(urlKey, pathLabel.text);
      logLabel.text = job.message || "上传完成";
    } catch (error) {
      logLabel.text = "构建失败: " + String((error && error.message) || error);
    } finally {
      buildButton.enabled = true;
    }
  });
  container.append(buildButton);
  container.append(copyButton);
  container.append(logLabel);
  layout.append(container);
  panel = container;
  activePanelKey = panelKey;
  selectedTemplateAsset = asset;
}

function showScenePanel() {
  const sceneId =
    window.config && window.config.scene && window.config.scene.id
      ? String(window.config.scene.id)
      : null;
  if (!sceneId) {
    destroyPanel();
    return;
  }
  const layout = typeof editor.call === "function" && editor.call("layout.attributes");
  if (!pcui || !pcui.Container || !pcui.Button || !pcui.Label || !pcui.TextInput || !layout) return;
  const panelKey = `scene:${sceneId}`;
  if (panel && activePanelKey === panelKey && panelIsAttached(layout)) return;
  destroyPanel();

  const projectId =
    window.config && window.config.project && window.config.project.id
      ? String(window.config.project.id)
      : "project";
  const prefixKey = `pcbridge:builder:${projectId}:prefix`;
  const stripKey = `pcbridge:builder:scene:${sceneId}:stripFlyCamera`;
  const pointerUrlKey = `pcbridge:builder:scene:${sceneId}:pointerUrl`;
  const versionUrlKey = `pcbridge:builder:scene:${sceneId}:publicUrl`;

  const container = new pcui.Container();
  container.flex = true;
  container.flexDirection = "column";
  if (container.class && typeof container.class.add === "function") {
    container.class.add("pcbridge-tiny-builder");
  }
  container.append(new pcui.Label({ text: `pcbridge TinyScene Builder (#${sceneId})` }));

  const prefixInput = new pcui.TextInput({ value: localStorage.getItem(prefixKey) || "" });
  if (typeof prefixInput.on === "function") {
    prefixInput.on("change", () => localStorage.setItem(prefixKey, String(prefixInput.value || "")));
  }
  appendRow(container, "上传目录", prefixInput);

  let stripFlyCamera = localStorage.getItem(stripKey) !== "false";
  if (pcui.BooleanInput) {
    const stripInput = new pcui.BooleanInput({ value: stripFlyCamera });
    if (typeof stripInput.on === "function") {
      stripInput.on("change", (val) => {
        stripFlyCamera = Boolean(val);
        localStorage.setItem(stripKey, String(stripFlyCamera));
      });
    }
    appendRow(container, "剥离 FlyCamera", stripInput);
  }

  const pointerLabel = new pcui.Label({ text: localStorage.getItem(pointerUrlKey) || "" });
  appendRow(container, "稳定入口", pointerLabel);
  const versionLabel = new pcui.Label({ text: localStorage.getItem(versionUrlKey) || "" });
  appendRow(container, "版本地址", versionLabel);

  const buildButton = new pcui.Button({ text: "发布 TinyScene 到 S3" });
  const copyPointerButton = new pcui.Button({ text: "复制 latest.json" });
  const copyVersionButton = new pcui.Button({ text: "复制版本地址" });
  const logLabel = new pcui.Label({ text: "从项目 .env 或工作区 .env 读取 S3 配置" });

  copyPointerButton.on("click", () => {
    if (pointerLabel.text) void navigator.clipboard.writeText(pointerLabel.text);
  });
  copyVersionButton.on("click", () => {
    if (versionLabel.text) void navigator.clipboard.writeText(versionLabel.text);
  });

  buildButton.on("click", async () => {
    buildButton.enabled = false;
    try {
      let job = await plugin.call("startScene", {
        prefix: String(prefixInput.value || ""),
        stripFlyCamera,
        updatePointer: true,
      });
      while (job.state !== "completed" && job.state !== "error") {
        logLabel.text = job.message || job.state;
        await new Promise((resolve) => setTimeout(resolve, 1000));
        job = await plugin.call("status", { jobId: job.id }, 30000);
      }
      if (job.state === "error") throw new Error(job.error || "Scene build failed.");
      pointerLabel.text = job.pointerUrl || "";
      versionLabel.text = job.publicUrl || "";
      localStorage.setItem(pointerUrlKey, pointerLabel.text);
      localStorage.setItem(versionUrlKey, versionLabel.text);
      logLabel.text = job.message || `v${job.version} 发布完成`;
    } catch (error) {
      logLabel.text = "发布失败: " + String((error && error.message) || error);
    } finally {
      buildButton.enabled = true;
    }
  });

  container.append(buildButton);
  container.append(copyPointerButton);
  container.append(copyVersionButton);
  container.append(logLabel);
  layout.append(container);
  panel = container;
  activePanelKey = panelKey;
  selectedTemplateAsset = null;
}

function isSceneRootEntity(item) {
  if (!item || typeof item.get !== "function") return false;
  return Boolean(item.get("resource_id")) && !item.get("parent");
}

function refreshPanel(fallbackAsset) {
  const state = selectedState();
  if (!state.known) {
    showTemplatePanel(fallbackAsset || selectedTemplateAsset);
    return;
  }
  const first = state.items[0] || null;
  if (first && typeof first.get === "function" && first.get("type") === "template") {
    showTemplatePanel(first);
    return;
  }
  if (
    state.type === "editorSettings" ||
    (state.items.length === 1 && isSceneRootEntity(first))
  ) {
    showScenePanel();
    return;
  }
  destroyPanel();
}

function scheduleRefresh(asset) {
  if (refreshTimer !== null) clearTimeout(refreshTimer);
  refreshTimer = setTimeout(() => {
    refreshTimer = null;
    refreshPanel(asset);
  }, 150);
}

const subscriptions = [];
for (const selection of [editor.selection, editor.api && editor.api.globals && editor.api.globals.selection]) {
  if (!selection || typeof selection.on !== "function") continue;
  subscriptions.push(selection.on("add", (item) => scheduleRefresh(item)));
  subscriptions.push(selection.on("remove", () => scheduleRefresh()));
  subscriptions.push(selection.on("change", () => scheduleRefresh()));
}
// The Inspector rebuilds its layout on reselection, so the panel is re-attached periodically.
const attachTimer = setInterval(() => refreshPanel(), 1000);
refreshPanel();

plugin.onDispose(() => {
  clearInterval(attachTimer);
  if (refreshTimer !== null) clearTimeout(refreshTimer);
  for (const handle of subscriptions) {
    if (handle && typeof handle.unbind === "function") handle.unbind();
  }
  destroyPanel();
});
