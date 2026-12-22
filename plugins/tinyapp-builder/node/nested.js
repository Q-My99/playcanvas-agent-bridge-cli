// 嵌套 sdsTinyRootHandler（规则 R1-R4 与 B1）及实体子树裁剪通用逻辑

const IGNORE_ROOT_PATHS = new Set([
  "parent",
  "template_id",
  "template_ent_ids",
  "position",
  "rotation",
  "name",
]);

function isPlainObject(value) {
  return Boolean(value && typeof value === "object" && !Array.isArray(value));
}

function normalizeVec3(val) {
  if (!Array.isArray(val) || val.length < 3) return [0, 0, 0];
  return [Number(val[0]) || 0, Number(val[1]) || 0, Number(val[2]) || 0];
}

function isNonZeroVec3(vec) {
  if (!Array.isArray(vec) || vec.length < 3) return false;
  return Math.abs(vec[0]) > 1e-6 || Math.abs(vec[1]) > 1e-6 || Math.abs(vec[2]) > 1e-6;
}

function deepEqual(a, b) {
  if (a === b) return true;
  if (typeof a === "number" && typeof b === "number" && Number.isNaN(a) && Number.isNaN(b)) {
    return true;
  }
  if (Array.isArray(a) && Array.isArray(b)) {
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i += 1) {
      if (!deepEqual(a[i], b[i])) return false;
    }
    return true;
  }
  if (isPlainObject(a) && isPlainObject(b)) {
    const keysA = Object.keys(a);
    const keysB = Object.keys(b);
    if (keysA.length !== keysB.length) return false;
    for (const k of keysA) {
      if (!Object.prototype.hasOwnProperty.call(b, k)) return false;
      if (!deepEqual(a[k], b[k])) return false;
    }
    return true;
  }
  return false;
}

/**
 * 收集以 rootId 为根的子树实体 ID。
 */
export function collectSubtreeIds(entities, rootId, includeRoot = true) {
  const result = new Set();
  const stack = includeRoot ? [rootId] : [...(Array.isArray(entities[rootId]?.children) ? entities[rootId].children : [])];
  while (stack.length > 0) {
    const id = stack.pop();
    if (!id || result.has(id)) continue;
    result.add(id);
    const ent = entities[id];
    if (ent && Array.isArray(ent.children)) {
      for (const childId of ent.children) {
        if (typeof childId === "string" && !result.has(childId)) stack.push(childId);
      }
    }
  }
  return result;
}

function remapIds(value, map) {
  if (typeof value === "string") {
    return map.get(value) ?? value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => remapIds(item, map));
  }
  if (isPlainObject(value)) {
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      out[k] = remapIds(v, map);
    }
    return out;
  }
  return value;
}

function normalizeEntityForCompare(entity, isRoot, idMap) {
  const out = {};
  for (const [key, val] of Object.entries(entity || {})) {
    if (key === "resource_id") continue;
    if (isRoot && IGNORE_ROOT_PATHS.has(key)) continue;
    if (key === "tags") {
      out.tags = Array.isArray(val) ? [...val] : [];
      continue;
    }
    out[key] = remapIds(val, idMap);
  }
  if (!Object.prototype.hasOwnProperty.call(out, "tags")) out.tags = [];
  return out;
}

/**
 * 检测场景/父模板中的某个 Template 实例是否存在未 Apply 的修改（overrides）。
 * 忽略根节点自身的 parent/template_id/template_ent_ids/position/rotation/name。
 */
export function detectTemplateInstanceOverrides(entities, rootEntityId, templateAssetData) {
  const rootEntity = entities[rootEntityId];
  if (!rootEntity) return { hasOverrides: false, summary: "" };
  const tplEntities = isPlainObject(templateAssetData?.entities) ? templateAssetData.entities : null;
  if (!tplEntities) return { hasOverrides: false, summary: "" };

  // 定位 Template 资产中的根节点
  let tplRootId = null;
  for (const [id, ent] of Object.entries(tplEntities)) {
    if (!ent?.parent || !tplEntities[ent.parent]) {
      tplRootId = id;
      break;
    }
  }
  if (!tplRootId) return { hasOverrides: false, summary: "" };

  const entIdMap = isPlainObject(rootEntity.template_ent_ids) ? rootEntity.template_ent_ids : {};
  const instanceToTemplate = new Map();
  instanceToTemplate.set(rootEntityId, tplRootId);
  for (const [instId, tplId] of Object.entries(entIdMap)) {
    if (typeof instId === "string" && typeof tplId === "string") {
      instanceToTemplate.set(instId, tplId);
    }
  }

  const instanceIds = collectSubtreeIds(entities, rootEntityId, true);
  const templateIds = collectSubtreeIds(tplEntities, tplRootId, true);
  const diffs = [];

  for (const instId of instanceIds) {
    const mappedTplId = instanceToTemplate.get(instId);
    if (!mappedTplId || !templateIds.has(mappedTplId)) {
      const name = entities[instId]?.name || instId;
      diffs.push(`新增未应用节点 "${name}"`);
      continue;
    }
    const normInst = normalizeEntityForCompare(entities[instId], instId === rootEntityId, instanceToTemplate);
    const normTpl = normalizeEntityForCompare(tplEntities[mappedTplId], mappedTplId === tplRootId, new Map());
    if (!deepEqual(normInst, normTpl)) {
      const name = entities[instId]?.name || instId;
      diffs.push(`节点 "${name}" 存在未应用属性修改`);
    }
  }

  const mappedTemplateIds = new Set([...instanceIds].map((id) => instanceToTemplate.get(id)).filter(Boolean));
  for (const tplId of templateIds) {
    if (!mappedTemplateIds.has(tplId)) {
      const name = tplEntities[tplId]?.name || tplId;
      diffs.push(`删除了模板原节点 "${name}"`);
    }
  }

  if (diffs.length === 0) return { hasOverrides: false, summary: "" };
  const preview = diffs.slice(0, 3).join("；");
  return {
    hasOverrides: true,
    summary: diffs.length > 3 ? `${preview} 等共 ${diffs.length} 处修改` : preview,
  };
}

export function collectReachableEntities(entities, skippedIds = null) {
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

/**
 * 解析实体集合中的所有 sdsTinyRootHandler（规则 R1-R4 与 B1）。
 */
export function processTinyRootHandlers(entities, templateAssetsById, skippedIds = new Set()) {
  const prunedEntityIds = new Set();
  const handlers = [];
  const unappliedOverrides = [];
  const errors = [];

  // 仅在根节点可达实体中查找启用中的顶层 handler（避免孤立实体或嵌套子模板内的 handler 误触发 R1-R4）
  const reachableEntities = collectReachableEntities(entities, skippedIds);
  const allHandlerIds = new Set();
  for (const [entityId, entity] of Object.entries(reachableEntities)) {
    const scriptComp = entity?.components?.script;
    const handler = scriptComp?.scripts?.sdsTinyRootHandler;
    if (scriptComp?.enabled !== false && handler && handler.enabled !== false) {
      allHandlerIds.add(entityId);
    }
  }
  const isDescendantOfHandler = (entityId) => {
    let cur = entities?.[entityId]?.parent;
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
    const handler = entity?.components?.script?.scripts?.sdsTinyRootHandler;
    if (!handler) continue;

    // 规则 R1：挂载了 sdsTinyRootHandler 的实体，其所有子节点在打包时全部裁剪
    const descendants = collectSubtreeIds(entities, entityId, false);
    for (const id of descendants) prunedEntityIds.add(id);

    const attrs = isPlainObject(handler.attributes) ? handler.attributes : {};
    const mode = typeof attrs.type === "string" ? attrs.type : "TinyAPP";
    // 规则 R2：非 testTemplate（如 TinyAPP / gltf）保留原配置
    if (mode.toLowerCase() !== "testtemplate") continue;

    const entityName = String(entity?.name || entityId);
    const rawTplId = attrs.testTemplate;
    const explicitTplId =
      typeof rawTplId === "number" && Number.isSafeInteger(rawTplId) && rawTplId > 0
        ? String(rawTplId)
        : typeof rawTplId === "string" && /^\d+$/.test(rawTplId.trim())
          ? rawTplId.trim()
          : null;

    // 规则 R3：testTemplate 属性非空，直接联动打包该 Template
    if (explicitTplId) {
      handlers.push({
        entityId,
        entityName,
        childTemplateId: explicitTplId,
        source: "attr",
      });
      continue;
    }

    // 规则 R4：testTemplate 为空，必须且仅有一个直接子节点，且该子节点必须是 Template 实例
    const directChildren = (Array.isArray(entity.children) ? entity.children : []).filter(
      (cid) => typeof cid === "string" && entities[cid] && !skippedIds.has(cid),
    );
    if (directChildren.length === 0) {
      errors.push(
        `实体 "${entityName}" 的 sdsTinyRootHandler（testTemplate 模式）未配置 testTemplate 属性，且下方没有 Template 子节点。`,
      );
      continue;
    }
    if (directChildren.length > 1) {
      errors.push(
        `实体 "${entityName}" 的 sdsTinyRootHandler（testTemplate 模式）下方存在 ${directChildren.length} 个直接子节点；仅允许放置 1 个 Template 实例子节点。`,
      );
      continue;
    }

    const childId = directChildren[0];
    const childEnt = entities[childId];
    const childName = String(childEnt?.name || childId);
    const childTplId =
      typeof childEnt?.template_id === "number" && Number.isSafeInteger(childEnt.template_id) && childEnt.template_id > 0
        ? String(childEnt.template_id)
        : typeof childEnt?.template_id === "string" && /^\d+$/.test(childEnt.template_id.trim())
          ? childEnt.template_id.trim()
          : null;

    if (!childTplId) {
      errors.push(
        `实体 "${entityName}" 的 sdsTinyRootHandler 子节点 "${childName}" 不是 Template 实例（缺少 template_id）。`,
      );
      continue;
    }

    // 细节 B1：检查子 Template 实例是否有未 Apply 修改，有则阻断打包
    const tplAsset = templateAssetsById?.get(childTplId);
    if (tplAsset?.data) {
      const check = detectTemplateInstanceOverrides(entities, childId, tplAsset.data);
      if (check.hasOverrides) {
        const templateName = String(tplAsset.name || `Template #${childTplId}`);
        unappliedOverrides.push({
          handlerEntityId: entityId,
          handlerEntityName: entityName,
          childEntityId: childId,
          childEntityName: childName,
          templateAssetId: Number(childTplId),
          templateName,
          summary: check.summary,
        });
        errors.push(
          `实体 "${entityName}" 下的模板实例 "${childName}"（${templateName}）存在未 Apply 修改（${check.summary}），请先在编辑器中 Apply 或 Revert 后再发布。`,
        );
        continue;
      }
    }

    handlers.push({
      entityId,
      entityName,
      childTemplateId: childTplId,
      source: "child-instance",
      childEntityId: childId,
      instancePosition: normalizeVec3(childEnt?.position),
      instanceRotation: normalizeVec3(childEnt?.rotation),
    });
  }

  return { prunedEntityIds, handlers, unappliedOverrides, errors };
}

/**
 * 将已解析的子 TinyApp URL 回写到 sdsTinyRootHandler。
 */
export function rewriteTinyRootHandlers(entities, handlers, resolvedUrlByTemplateId) {
  for (const h of handlers) {
    const ent = entities[h.entityId];
    const scriptObj = ent?.components?.script?.scripts?.sdsTinyRootHandler;
    if (!scriptObj) continue;
    const url = resolvedUrlByTemplateId.get(h.childTemplateId);
    if (!url) continue;
    scriptObj.attributes = isPlainObject(scriptObj.attributes) ? scriptObj.attributes : {};
    delete scriptObj.attributes.testTemplate;
    scriptObj.attributes.type = "TinyAPP";
    scriptObj.attributes.tinyAppUrl = url;
    if (h.source === "child-instance" && isNonZeroVec3(h.instancePosition)) {
      scriptObj.attributes.childPosition = [...h.instancePosition];
    } else {
      delete scriptObj.attributes.childPosition;
    }
    if (h.source === "child-instance" && isNonZeroVec3(h.instanceRotation)) {
      scriptObj.attributes.childRotation = [...h.instanceRotation];
    } else {
      delete scriptObj.attributes.childRotation;
    }
  }
}

/**
 * 删除指定实体集合，并清理残留父节点的 children 引用。
 */
export function pruneEntitiesInPlace(entities, removeIds) {
  for (const id of removeIds) {
    delete entities[id];
  }
  for (const ent of Object.values(entities)) {
    if (Array.isArray(ent?.children)) {
      ent.children = ent.children.filter((cid) => !removeIds.has(cid) && Boolean(entities[cid]));
    }
  }
}
