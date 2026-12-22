import { createHash, randomUUID } from "node:crypto";
import { createReadStream, existsSync } from "node:fs";
import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { extname, join } from "node:path";
import { GetObjectCommand, HeadObjectCommand, ListObjectsV2Command, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { transformAsync } from "@babel/core";
import presetEnv from "@babel/preset-env";
import { parse as parseEnv } from "dotenv";
import { minify } from "terser";
import {
  collectSubtreeIds,
  processTinyRootHandlers,
  pruneEntitiesInPlace,
  rewriteTinyRootHandlers,
} from "./nested.js";

const OMITTED_ASSET_FIELDS = new Set([
  "uniqueId",
  "createdAt",
  "modifiedAt",
  "scope",
  "user_id",
  "source_asset_id",
  "source",
  "revision",
  "region",
  "task",
  "path",
  "has_thumbnail",
  "thumbnail",
  "thumbnails",
]);

const IMMUTABLE_CACHE_CONTROL = "public, max-age=31536000, immutable";
const POINTER_CACHE_CONTROL = "no-cache, no-store, must-revalidate";

const ENV_EXAMPLE = `# Copy to .env and fill in the values. A project .env overrides the workspace .env.\n\
PCBRIDGE_S3_ENDPOINT=https://s3.example.com\n\
PCBRIDGE_S3_REGION=us-east-1\n\
PCBRIDGE_S3_BUCKET=my-bucket\n\
PCBRIDGE_S3_ACCESS_KEY_ID=\n\
PCBRIDGE_S3_SECRET_ACCESS_KEY=\n\
# PCBRIDGE_S3_SESSION_TOKEN=\n\
PCBRIDGE_S3_PUBLIC_BASE_URL=https://cdn.example.com\n\
PCBRIDGE_S3_PREFIX=assets\n\
PCBRIDGE_S3_FORCE_PATH_STYLE=false\n`;

function md5(value) {
  return createHash("md5").update(value).digest("hex");
}

function sha256(value) {
  return createHash("sha256").update(value).digest("hex");
}

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function stripCommentsForLint(code) {
  return String(code || "")
    .replace(/\/\*[\s\S]*?\*\//g, " ")
    .replace(/(^|[^:\\])\/\/.*$/gm, "$1 ");
}

async function transpileSingleScript(code, label) {
  const stripped = stripCommentsForLint(code);
  if (/^\s*(?:import|export)\s/m.test(stripped)) {
    throw new Error(
      `Script${label ? ` "${label}"` : ""} uses ES module import/export syntax; TinyApp/TinyScene scripts must use classic pc.createScript and compile to ES5.`,
    );
  }
  const transformed = await transformAsync(code, {
    ...(label ? { filename: label } : {}),
    babelrc: false,
    configFile: false,
    sourceType: "script",
    comments: false,
    presets: [[presetEnv, {
      targets: { ie: "11" },
      modules: false,
      useBuiltIns: false,
    }]],
  });
  if (!transformed?.code)
    throw new Error(`Babel produced no ES5 game script output${label ? ` for "${label}"` : ""}.`);
  return transformed.code;
}

export async function compileGameScript(input) {
  let joined;
  if (Array.isArray(input)) {
    const parts = [];
    for (const item of input) {
      if (!item || !String(item.code || "").trim()) continue;
      const es5 = await transpileSingleScript(item.code, item.filename || item.name);
      parts.push(`//-----script:${item.name || "script"}-----\n${es5}`);
    }
    joined = parts.join("\n;\n");
    if (!joined.trim()) return "";
  } else {
    joined = await transpileSingleScript(input, "");
  }
  const compressed = await minify(joined, {
    ecma: 5,
    compress: { arrows: false },
    mangle: true,
    keep_classnames: true,
    keep_fnames: true,
    format: {
      comments: false,
      ecma: 5,
    },
  });
  if (!compressed.code)
    throw new Error("Terser produced no compressed game script output.");
  return `${compressed.code}\n`;
}

function collectReachableEntities(entities) {
  if (!entities || typeof entities !== "object") return {};
  let primaryRootId = null;
  const undefinedParentIds = [];
  for (const [id, ent] of Object.entries(entities)) {
    if (!ent) continue;
    if (ent.parent === null) primaryRootId = id;
    else if (ent.parent === undefined) undefinedParentIds.push(id);
  }
  const roots = primaryRootId !== null ? [primaryRootId] : undefinedParentIds;
  if (roots.length === 0) return {};
  const reachable = {};
  const stack = [...roots];
  while (stack.length > 0) {
    const id = stack.pop();
    if (!id || reachable[id]) continue;
    const ent = entities[id];
    if (!ent) continue;
    reachable[id] = ent;
    if (Array.isArray(ent.children)) {
      for (const cid of ent.children) {
        if (typeof cid === "string" && !reachable[cid]) stack.push(cid);
      }
    }
  }
  return reachable;
}

async function mapWithConcurrency(values, limit, operation) {
  const results = new Array(values.length);
  let cursor = 0;
  const worker = async () => {
    while (cursor < values.length) {
      const index = cursor++;
      results[index] = await operation(values[index], index);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, values.length) }, () => worker()));
  return results;
}

function envValue(env, ...names) {
  for (const name of names) {
    const value = env[name];
    if (value && value.trim())
      return value.trim();
  }
  return undefined;
}

function booleanValue(value, fallback = false) {
  if (!value)
    return fallback;
  return ["1", "true", "yes", "on"].includes(value.toLowerCase());
}

function normalizePrefix(value) {
  const parts = String(value || "assets")
    .replaceAll("\\", "/")
    .split("/")
    .map((part) => part.trim())
    .filter(Boolean);
  if (parts.some((part) => part === "." || part === "..")) {
    throw new Error("S3 upload prefix cannot contain . or .. path segments.");
  }
  return parts.join("/");
}

function safeSegment(value, fallback) {
  const result = value
    .normalize("NFKC")
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, "-")
    .replace(/[. ]+$/g, "")
    .trim()
    .slice(0, 120);
  return result || fallback;
}

function safeExtension(filename, fallback = ".bin") {
  const raw = extname(String(filename || "")).toLowerCase();
  if (/^\.[a-z0-9]{1,10}$/.test(raw)) return raw;
  return fallback;
}

function timestamp() {
  const date = new Date();
  const part = (value) => String(value).padStart(2, "0");
  return `${date.getFullYear()}_${part(date.getMonth() + 1)}_${part(date.getDate())}-` +
    `${part(date.getHours())}_${part(date.getMinutes())}_${part(date.getSeconds())}`;
}

function workspaceResourceKey(assetId, filename) {
  return `${assetId}\0${filename.normalize("NFKC").toLocaleLowerCase()}`;
}

function contentType(path) {
  const types = {
    ".bin": "application/octet-stream",
    ".css": "text/css",
    ".dds": "application/octet-stream",
    ".gif": "image/gif",
    ".glb": "model/gltf-binary",
    ".gltf": "model/gltf+json",
    ".jpeg": "image/jpeg",
    ".jpg": "image/jpeg",
    ".js": "text/javascript; charset=utf-8",
    ".json": "application/json; charset=utf-8",
    ".ktx": "image/ktx",
    ".ktx2": "image/ktx2",
    ".mp3": "audio/mpeg",
    ".mp4": "video/mp4",
    ".ogg": "audio/ogg",
    ".png": "image/png",
    ".wasm": "application/wasm",
    ".webm": "video/webm",
    ".webp": "image/webp",
  };
  return types[extname(path).toLowerCase()] || "application/octet-stream";
}

function publicObjectUrl(base, key) {
  const encoded = key.split("/").map(encodeURIComponent).join("/");
  return `${base.replace(/\/$/, "")}/${encoded}`;
}

export function normalizeS3Endpoint(endpoint, bucket) {
  if (!endpoint)
    return undefined;
  try {
    const parsed = new URL(endpoint);
    const bucketPrefix = `${bucket.toLowerCase()}.`;
    if (!parsed.hostname.toLowerCase().startsWith(bucketPrefix))
      return endpoint;
    parsed.hostname = parsed.hostname.slice(bucketPrefix.length);
    return parsed.toString().replace(/\/$/, "");
  }
  catch {
    return endpoint;
  }
}

function sanitizeAsset(asset) {
  const result = clone(asset);
  for (const field of OMITTED_ASSET_FIELDS)
    delete result[field];
  if (result.type === "material") {
    result.data ||= {};
    if (!result.data.shader)
      result.data.shader = "blinn";
  }
  return result;
}

function isNotFoundS3Error(error) {
  const status = error?.$metadata?.httpStatusCode;
  const name = String(error?.name || error?.Code || "");
  return status === 404 || name === "NotFound" || name === "NoSuchKey";
}

function isPreconditionFailedS3Error(error) {
  const status = error?.$metadata?.httpStatusCode;
  const name = String(error?.name || error?.Code || "");
  return status === 412 || status === 409 || name === "PreconditionFailed" || name === "ConditionalRequestConflict";
}

function isNotImplementedS3Error(error) {
  const status = error?.$metadata?.httpStatusCode;
  const name = String(error?.name || error?.Code || "");
  return status === 501 || name === "NotImplemented";
}

async function s3ObjectExists(client, bucket, key) {
  try {
    await client.send(new HeadObjectCommand({ Bucket: bucket, Key: key }));
    return true;
  }
  catch (error) {
    if (isNotFoundS3Error(error)) return false;
    throw error;
  }
}

async function readRemoteJson(client, bucket, key) {
  try {
    const response = await client.send(new GetObjectCommand({ Bucket: bucket, Key: key }));
    if (!response.Body) return null;
    const text = typeof response.Body.transformToString === "function"
      ? await response.Body.transformToString("utf8")
      : await new Response(response.Body).text();
    return JSON.parse(text);
  }
  catch (error) {
    if (isNotFoundS3Error(error)) return null;
    throw error;
  }
}

/**
 * 读取远端 latest.json 指针中的版本号：仅当对象确认 404 缺失时返回 0；
 * 遇到鉴权/网络/5xx 或损坏 JSON 时直接抛错，避免误判为首次发布而覆盖既有版本。
 */
async function readRemotePointerVersion(client, bucket, pointerKey) {
  const parsed = await readRemoteJson(client, bucket, pointerKey);
  if (parsed === null) return 0;
  const ver = Number(parsed?.version);
  if (!Number.isSafeInteger(ver) || ver < 1) {
    throw new Error(`Invalid version field in remote pointer ${pointerKey}.`);
  }
  return ver;
}

/**
 * 列出 S3 中该场景所有已发布的不可变版本目录，返回历史最高版本号（与 latest.json 解耦，防止回滚或禁用指针更新时复写旧版本）。
 */
async function findHighestExistingSceneVersion(client, bucket, prefix, sceneId) {
  const listPrefix = `${prefix}/scenes/${sceneId}-v`;
  const pattern = new RegExp(`^${listPrefix.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(\\d+)/tinyscene\\.json$`);
  let highest = 0;
  let continuationToken;
  try {
    do {
      const response = await client.send(new ListObjectsV2Command({
        Bucket: bucket,
        Prefix: listPrefix,
        ContinuationToken: continuationToken,
      }));
      for (const item of response.Contents || []) {
        const match = String(item?.Key || "").match(pattern);
        if (match) {
          const ver = Number(match[1]);
          if (Number.isSafeInteger(ver) && ver > highest) highest = ver;
        }
      }
      continuationToken = response.IsTruncated ? response.NextContinuationToken : undefined;
    } while (continuationToken);
  }
  catch (error) {
    // 某些受限 S3 桶未授予 ListBucket 权限时允许回退到 HeadObject 逐版探测，但不吞 403 外的明确异常
    if (error?.$metadata?.httpStatusCode === 403 || error?.$metadata?.httpStatusCode === 405 || isNotImplementedS3Error(error)) {
      return highest;
    }
    throw error;
  }
  return highest;
}

/**
 * 列出 S3 中该子模板所有已占用/已发布的不可变版本目录，返回历史最高版本号。
 */
async function findHighestExistingChildVersion(client, bucket, prefix, assetId, safeTpl) {
  const listPrefix = `${prefix}/${assetId}-${safeTpl}-v`;
  const escaped = listPrefix.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const pattern = new RegExp(`^${escaped}(\\d+)(?:-[a-f0-9]+)?/(?:tinyapp|\\.pcbridge-claim)\\.json$`);
  let highest = 0;
  let continuationToken;
  try {
    do {
      const response = await client.send(new ListObjectsV2Command({
        Bucket: bucket,
        Prefix: listPrefix,
        ContinuationToken: continuationToken,
      }));
      for (const item of response.Contents || []) {
        const match = String(item?.Key || "").match(pattern);
        if (match) {
          const ver = Number(match[1]);
          if (Number.isSafeInteger(ver) && ver > highest) highest = ver;
        }
      }
      continuationToken = response.IsTruncated ? response.NextContinuationToken : undefined;
    } while (continuationToken);
  }
  catch (error) {
    if (error?.$metadata?.httpStatusCode === 403 || error?.$metadata?.httpStatusCode === 405 || isNotImplementedS3Error(error)) {
      return highest;
    }
    throw error;
  }
  return highest;
}

/**
 * 在写入任何子包资源前先原子取得不可变版本目录的独占权：
 * - 支持条件写的 S3 网关通过 `.pcbridge-claim.json` + `IfNoneMatch: "*"` 原子占位，冲突自动递增版本号；
 * - 不支持条件写（返回 501）的旧版网关自动切换到带随机短后缀的单段唯一目录，彻底消除 HEAD+PUT 竞争窗口。
 */
async function claimImmutableChildDirectory({ settings, prefix, assetId, safeTpl, initialVersion, contentHash }) {
  let nextVer = Math.max(1, initialVersion);
  const maxAttempts = 16;
  const claimBody = Buffer.from(`${JSON.stringify({
    claimId: randomUUID(),
    templateAssetId: String(assetId),
    contentHash,
    createdAt: new Date().toISOString(),
  })}\n`, "utf8");
  const claimHash = md5(claimBody);
  const claimMd5Base64 = Buffer.from(claimHash, "hex").toString("base64");

  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    const buildName = `${assetId}-${safeTpl}-v${nextVer}`;
    const manifestKey = `${prefix}/${buildName}/tinyapp.json`;
    const claimKey = `${prefix}/${buildName}/.pcbridge-claim.json`;

    // 兼容历史上未写入 .pcbridge-claim.json 的已发布版本目录
    if (await s3ObjectExists(settings.client, settings.bucket, manifestKey)) {
      nextVer += 1;
      continue;
    }

    try {
      await settings.client.send(new PutObjectCommand({
        Bucket: settings.bucket,
        Key: claimKey,
        Body: claimBody,
        ContentLength: claimBody.length,
        ContentMD5: claimMd5Base64,
        ContentType: "application/json; charset=utf-8",
        CacheControl: IMMUTABLE_CACHE_CONTROL,
        Metadata: { "pcbridge-md5": claimHash },
        IfNoneMatch: "*",
      }));
      return { version: nextVer, buildName, claimKey };
    }
    catch (error) {
      if (isPreconditionFailedS3Error(error)) {
        nextVer += 1;
        continue;
      }
      if (isNotImplementedS3Error(error)) {
        // 网关不支持 IfNoneMatch 时改用唯一单段目录，避免多并发任务写同一目录互相覆写资源
        const uniqueToken = randomUUID().replaceAll("-", "").slice(0, 8);
        const uniqueBuildName = `${assetId}-${safeTpl}-v${nextVer}-${uniqueToken}`;
        const uniqueClaimKey = `${prefix}/${uniqueBuildName}/.pcbridge-claim.json`;
        await settings.client.send(new PutObjectCommand({
          Bucket: settings.bucket,
          Key: uniqueClaimKey,
          Body: claimBody,
          ContentLength: claimBody.length,
          ContentMD5: claimMd5Base64,
          ContentType: "application/json; charset=utf-8",
          CacheControl: IMMUTABLE_CACHE_CONTROL,
          Metadata: { "pcbridge-md5": claimHash },
        }));
        return { version: nextVer, buildName: uniqueBuildName, claimKey: uniqueClaimKey };
      }
      throw error;
    }
  }
  throw new Error(`Failed to claim an exclusive immutable directory for child Template ${assetId} after ${maxAttempts} attempts.`);
}

function normalizeChildStrategy(value) {
  return ["reuse-if-unchanged", "reuse-latest", "force-rebuild"].includes(value)
    ? value
    : "reuse-if-unchanged";
}

function canonicalJson(value) {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (value && typeof value === "object") {
    const keys = Object.keys(value).sort();
    return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJson(value[k])}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

async function readEnvFile(path) {
  if (!existsSync(path))
    return {};
  return parseEnv(await readFile(path, "utf8"));
}

async function loadS3Settings(rootDir, projectDirectory) {
  const workspacePath = join(rootDir, ".env");
  const projectPath = join(projectDirectory, ".env");
  if (!existsSync(workspacePath) && !existsSync(projectPath)) {
    await writeFile(join(rootDir, ".env.example"), ENV_EXAMPLE, { flag: "wx" }).catch(() => undefined);
  }
  const processValues = Object.fromEntries(Object.entries(process.env).filter((entry) => typeof entry[1] === "string"));
  const workspaceValues = await readEnvFile(workspacePath);
  const projectValues = await readEnvFile(projectPath);
  const env = { ...processValues, ...workspaceValues, ...projectValues };
  const source = existsSync(projectPath)
    ? "project"
    : existsSync(workspacePath) ? "workspace" : "environment";
  const endpoint = envValue(env, "PCBRIDGE_S3_ENDPOINT", "S3_ENDPOINT");
  const region = envValue(env, "PCBRIDGE_S3_REGION", "AWS_REGION", "S3_REGION") || "us-east-1";
  const bucket = envValue(env, "PCBRIDGE_S3_BUCKET", "S3_BUCKET");
  const accessKeyId = envValue(env, "PCBRIDGE_S3_ACCESS_KEY_ID", "AWS_ACCESS_KEY_ID", "S3_ACCESS_KEY_ID");
  const secretAccessKey = envValue(env, "PCBRIDGE_S3_SECRET_ACCESS_KEY", "AWS_SECRET_ACCESS_KEY", "S3_SECRET_ACCESS_KEY");
  const sessionToken = envValue(env, "PCBRIDGE_S3_SESSION_TOKEN", "AWS_SESSION_TOKEN", "S3_SESSION_TOKEN");
  if (!bucket)
    throw new Error("Missing PCBRIDGE_S3_BUCKET in the project or workspace .env file.");
  if (!accessKeyId || !secretAccessKey) {
    throw new Error("Missing PCBRIDGE_S3_ACCESS_KEY_ID or PCBRIDGE_S3_SECRET_ACCESS_KEY in the project or workspace .env file.");
  }
  const configuredBase = envValue(env, "PCBRIDGE_S3_PUBLIC_BASE_URL", "S3_PUBLIC_BASE_URL");
  let publicBaseUrl = configuredBase;
  if (!publicBaseUrl && endpoint)
    publicBaseUrl = `${endpoint.replace(/\/$/, "")}/${bucket}`;
  if (!publicBaseUrl)
    publicBaseUrl = `https://${bucket}.s3.${region}.amazonaws.com`;
  return {
    client: new S3Client({
      region,
      endpoint: normalizeS3Endpoint(endpoint, bucket),
      requestChecksumCalculation: "WHEN_REQUIRED",
      forcePathStyle: booleanValue(envValue(env, "PCBRIDGE_S3_FORCE_PATH_STYLE", "S3_FORCE_PATH_STYLE"), false),
      credentials: { accessKeyId, secretAccessKey, sessionToken },
    }),
    bucket,
    defaultPrefix: normalizePrefix(envValue(env, "PCBRIDGE_S3_PREFIX", "S3_PREFIX")),
    publicBaseUrl,
    source,
  };
}

function normalizeReferencedTemplates(value) {
  const map = new Map();
  if (!value || typeof value !== "object") return map;
  for (const [id, tpl] of Object.entries(value)) {
    if (tpl && typeof tpl === "object") map.set(String(id), tpl);
  }
  return map;
}

function descriptorFrom(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("PlayCanvas returned an invalid Template dependency descriptor.");
  }
  const candidate = value;
  if (!candidate.template || !Array.isArray(candidate.assets)) {
    throw new Error("PlayCanvas returned an incomplete Template dependency descriptor.");
  }
  return {
    template: candidate.template,
    assets: candidate.assets,
    scripts: Array.isArray(candidate.scripts) ? candidate.scripts : [],
    childTemplateIds: Array.isArray(candidate.childTemplateIds) ? candidate.childTemplateIds.map(String) : [],
    referencedTemplates: normalizeReferencedTemplates(candidate.referencedTemplates),
    projectUrl: typeof candidate.projectUrl === "string" ? candidate.projectUrl : null,
    sceneUrl: typeof candidate.sceneUrl === "string" ? candidate.sceneUrl : null,
  };
}

function sceneDescriptorFrom(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("PlayCanvas returned an invalid Scene dependency descriptor.");
  }
  const candidate = value;
  const rawSceneId = Number(candidate.sceneId);
  if (!Number.isSafeInteger(rawSceneId) || rawSceneId <= 0) {
    throw new Error("PlayCanvas returned an invalid sceneId.");
  }
  if (!candidate.entities || typeof candidate.entities !== "object") {
    throw new Error("PlayCanvas returned an incomplete Scene dependency descriptor.");
  }
  return {
    sceneId: rawSceneId,
    sceneUniqueId: candidate.sceneUniqueId ? String(candidate.sceneUniqueId) : "",
    sceneName: typeof candidate.sceneName === "string" && candidate.sceneName.trim()
      ? candidate.sceneName.trim()
      : `Scene ${rawSceneId}`,
    settings: candidate.settings && typeof candidate.settings === "object" ? candidate.settings : {},
    entities: candidate.entities,
    projectSettings: candidate.projectSettings && typeof candidate.projectSettings === "object"
      ? candidate.projectSettings
      : {},
    assets: Array.isArray(candidate.assets) ? candidate.assets : [],
    scripts: Array.isArray(candidate.scripts)
      ? candidate.scripts
          .filter((item) => item && typeof item === "object" && item.assetId !== undefined && item.assetId !== null)
          .map((item) => ({
            name: String(item.name || ""),
            names: Array.isArray(item.names) && item.names.length > 0 ? item.names.map(String) : [String(item.name || "")],
            assetId: String(item.assetId),
            filename: typeof item.filename === "string" ? item.filename : undefined,
            declaredNames: Array.isArray(item.declaredNames) ? item.declaredNames.map(String) : [],
          }))
      : [],
    skippedBuiltinScripts: Array.isArray(candidate.skippedBuiltinScripts)
      ? candidate.skippedBuiltinScripts.map(String)
      : [],
    scriptOrder: Array.isArray(candidate.scriptOrder)
      ? candidate.scriptOrder.map(Number).filter(Number.isFinite)
      : [],
    scriptSchemas: candidate.scriptSchemas && typeof candidate.scriptSchemas === "object" && !Array.isArray(candidate.scriptSchemas)
      ? candidate.scriptSchemas
      : {},
    referencedTemplates: normalizeReferencedTemplates(candidate.referencedTemplates),
    childTemplateIds: Array.isArray(candidate.childTemplateIds) ? candidate.childTemplateIds.map(String) : [],
    projectId: candidate.projectId ? String(candidate.projectId) : null,
    projectUrl: typeof candidate.projectUrl === "string" ? candidate.projectUrl : null,
    sceneUrl: typeof candidate.sceneUrl === "string" ? candidate.sceneUrl : null,
  };
}

/**
 * 裁剪场景设置中的冗余字段（priority_scripts 与 gsplat*）。
 */
function sanitizeSceneSettings(rawSettings) {
  const settings = clone(rawSettings || {});
  delete settings.priority_scripts;
  for (const key of Object.keys(settings)) {
    if (key.toLowerCase().includes("gsplat")) delete settings[key];
  }
  if (settings.render && typeof settings.render === "object") {
    for (const key of Object.keys(settings.render)) {
      if (key.toLowerCase().includes("gsplat")) delete settings.render[key];
    }
  }
  return settings;
}

/**
 * 仅保留运行时需要的极简项目配置（layers、layerOrder、batchGroups）。
 */
function sanitizeProjectSettings(rawProjectSettings) {
  const src = rawProjectSettings || {};
  const layers = src.layers && typeof src.layers === "object" ? clone(src.layers) : {};
  const layerOrder = Array.isArray(src.layerOrder) ? clone(src.layerOrder) : [];
  let batchGroups = [];
  if (Array.isArray(src.batchGroups)) {
    batchGroups = clone(src.batchGroups);
  } else if (src.batchGroups && typeof src.batchGroups === "object") {
    batchGroups = Object.values(src.batchGroups)
      .filter((item) => item && typeof item === "object")
      .map((item) => clone(item));
  }
  return { layers, layerOrder, batchGroups };
}

function addSceneAssetId(rawId, assetsById, outSet, scriptSchemas, depth) {
  if (typeof rawId !== "number" || !Number.isSafeInteger(rawId) || rawId <= 0 || depth > 100) return;
  const id = String(rawId);
  if (!assetsById.has(id) || outSet.has(id)) return;
  outSet.add(id);
  const asset = assetsById.get(id);
  collectSceneAssetDataDeps(asset, assetsById, outSet, scriptSchemas, depth + 1);
}

function addSceneAssetIdArray(arr, assetsById, outSet, scriptSchemas, depth) {
  if (!Array.isArray(arr)) return;
  for (const item of arr) addSceneAssetId(item, assetsById, outSet, scriptSchemas, depth);
}

function collectSceneScriptAttrRefs(value, attrSchema, assetsById, outSet, scriptSchemas, depth) {
  if (!attrSchema || value === null || value === undefined || depth > 100) return;
  if (attrSchema.type === "asset") {
    if (attrSchema.array) addSceneAssetIdArray(value, assetsById, outSet, scriptSchemas, depth);
    else addSceneAssetId(value, assetsById, outSet, scriptSchemas, depth);
    return;
  }
  if (attrSchema.type === "json" && Array.isArray(attrSchema.schema)) {
    const items = attrSchema.array && Array.isArray(value) ? value : [value];
    for (const item of items) {
      if (!item || typeof item !== "object") continue;
      for (const sub of attrSchema.schema) {
        if (sub?.name) {
          collectSceneScriptAttrRefs(item[sub.name], sub, assetsById, outSet, scriptSchemas, depth);
        }
      }
    }
  }
}

function collectSceneAssetDataDeps(asset, assetsById, outSet, scriptSchemas, depth) {
  const type = String(asset?.type || "");
  const data = asset?.data;
  if (!data || typeof data !== "object" || depth > 100) return;
  if (type === "material") {
    for (const [k, v] of Object.entries(data)) {
      if (k === "shader" || k.endsWith("Map")) addSceneAssetId(v, assetsById, outSet, scriptSchemas, depth);
    }
    return;
  }
  if (type === "cubemap") {
    addSceneAssetIdArray(data.textures, assetsById, outSet, scriptSchemas, depth);
    return;
  }
  if (type === "sprite") {
    addSceneAssetId(data.textureAtlasAsset, assetsById, outSet, scriptSchemas, depth);
    return;
  }
  if (type === "model" && Array.isArray(data.mapping)) {
    for (const item of data.mapping) addSceneAssetId(item?.material, assetsById, outSet, scriptSchemas, depth);
    return;
  }
  if (type === "render" || type === "container") {
    addSceneAssetId(data.containerAsset, assetsById, outSet, scriptSchemas, depth);
    addSceneAssetIdArray(data.materialAssets, assetsById, outSet, scriptSchemas, depth);
    return;
  }
  if (type === "bundle") {
    addSceneAssetIdArray(data.assets, assetsById, outSet, scriptSchemas, depth);
    return;
  }
  if (type === "font") {
    addSceneAssetId(data.jsonAsset, assetsById, outSet, scriptSchemas, depth);
    addSceneAssetIdArray(data.textureAssets, assetsById, outSet, scriptSchemas, depth);
    return;
  }
  if (type === "template") {
    collectUsedEntityAssetIds(data.entities, assetsById, outSet, scriptSchemas, depth);
  }
}

function collectUsedEntityAssetIds(entities, assetsById, outSet, scriptSchemas = {}, depth = 0) {
  if (!entities || typeof entities !== "object" || depth > 100) return;
  for (const ent of Object.values(entities)) {
    const comps = ent?.components;
    if (!comps || typeof comps !== "object") continue;
    if (comps.model) {
      addSceneAssetId(comps.model.asset, assetsById, outSet, scriptSchemas, depth);
      addSceneAssetId(comps.model.materialAsset, assetsById, outSet, scriptSchemas, depth);
      if (comps.model.mapping && typeof comps.model.mapping === "object") {
        for (const val of Object.values(comps.model.mapping)) addSceneAssetId(val, assetsById, outSet, scriptSchemas, depth);
      }
    }
    if (comps.render) {
      addSceneAssetId(comps.render.asset, assetsById, outSet, scriptSchemas, depth);
      addSceneAssetId(comps.render.material, assetsById, outSet, scriptSchemas, depth);
      addSceneAssetIdArray(comps.render.materialAssets, assetsById, outSet, scriptSchemas, depth);
    }
    if (comps.collision) {
      addSceneAssetId(comps.collision.asset, assetsById, outSet, scriptSchemas, depth);
      addSceneAssetId(comps.collision.renderAsset, assetsById, outSet, scriptSchemas, depth);
    }
    if (comps.animation) addSceneAssetIdArray(comps.animation.assets, assetsById, outSet, scriptSchemas, depth);
    if (comps.audiosource) addSceneAssetIdArray(comps.audiosource.assets, assetsById, outSet, scriptSchemas, depth);
    if (comps.anim) {
      addSceneAssetId(comps.anim.stateGraphAsset, assetsById, outSet, scriptSchemas, depth);
      if (comps.anim.animationAssets && typeof comps.anim.animationAssets === "object") {
        for (const slot of Object.values(comps.anim.animationAssets)) addSceneAssetId(slot?.asset, assetsById, outSet, scriptSchemas, depth);
      }
    }
    if (comps.sound?.slots && typeof comps.sound.slots === "object") {
      for (const slot of Object.values(comps.sound.slots)) addSceneAssetId(slot?.asset, assetsById, outSet, scriptSchemas, depth);
    }
    if (comps.element) {
      addSceneAssetId(comps.element.fontAsset, assetsById, outSet, scriptSchemas, depth);
      addSceneAssetId(comps.element.textureAsset, assetsById, outSet, scriptSchemas, depth);
      addSceneAssetId(comps.element.spriteAsset, assetsById, outSet, scriptSchemas, depth);
      addSceneAssetId(comps.element.materialAsset, assetsById, outSet, scriptSchemas, depth);
    }
    if (comps.button) {
      addSceneAssetId(comps.button.hoverSpriteAsset, assetsById, outSet, scriptSchemas, depth);
      addSceneAssetId(comps.button.pressedSpriteAsset, assetsById, outSet, scriptSchemas, depth);
      addSceneAssetId(comps.button.inactiveSpriteAsset, assetsById, outSet, scriptSchemas, depth);
      addSceneAssetId(comps.button.hoverTextureAsset, assetsById, outSet, scriptSchemas, depth);
      addSceneAssetId(comps.button.pressedTextureAsset, assetsById, outSet, scriptSchemas, depth);
      addSceneAssetId(comps.button.inactiveTextureAsset, assetsById, outSet, scriptSchemas, depth);
    }
    if (comps.sprite) {
      addSceneAssetId(comps.sprite.spriteAsset, assetsById, outSet, scriptSchemas, depth);
      if (comps.sprite.clips && typeof comps.sprite.clips === "object") {
        for (const clip of Object.values(comps.sprite.clips)) addSceneAssetId(clip?.spriteAsset, assetsById, outSet, scriptSchemas, depth);
      }
    }
    if (comps.particlesystem) {
      addSceneAssetId(comps.particlesystem.colorMapAsset, assetsById, outSet, scriptSchemas, depth);
      addSceneAssetId(comps.particlesystem.normalMapAsset, assetsById, outSet, scriptSchemas, depth);
      addSceneAssetId(comps.particlesystem.mesh, assetsById, outSet, scriptSchemas, depth);
      addSceneAssetId(comps.particlesystem.meshAsset, assetsById, outSet, scriptSchemas, depth);
      addSceneAssetId(comps.particlesystem.renderAsset, assetsById, outSet, scriptSchemas, depth);
    }
    if (comps.light) addSceneAssetId(comps.light.cookieAsset, assetsById, outSet, scriptSchemas, depth);
    if (comps.gsplat) addSceneAssetId(comps.gsplat.asset, assetsById, outSet, scriptSchemas, depth);
    if (comps.script?.scripts && typeof comps.script.scripts === "object") {
      for (const [scriptName, scriptCfg] of Object.entries(comps.script.scripts)) {
        const attrs = scriptCfg?.attributes;
        if (!attrs || typeof attrs !== "object") continue;
        const schemaMap = scriptSchemas?.[scriptName];
        if (!schemaMap || typeof schemaMap !== "object") continue;
        for (const [attrName, attrVal] of Object.entries(attrs)) {
          if (scriptName === "sdsTinyRootHandler" && attrName === "testTemplate") continue;
          collectSceneScriptAttrRefs(attrVal, schemaMap[attrName], assetsById, outSet, scriptSchemas, depth);
        }
      }
    }
  }
}

/**
 * 基于 PlayCanvas 已知字段与脚本属性 Schema 精确收集场景保留实体与渲染设置实际引用的资产 ID（避免普通数值与资产 ID 碰撞）。
 */
function collectUsedSceneAssetIds(settings, entities, assetsById, outSet, scriptSchemas = {}) {
  if (settings?.render) {
    addSceneAssetId(settings.render.skybox, assetsById, outSet, scriptSchemas, 0);
  }
  collectUsedEntityAssetIds(entities, assetsById, outSet, scriptSchemas, 0);
}

/**
 * 收集需要向 workspace 预拉取的变体纹理与多页字体资源列表。
 */
function collectAssetResourceRequests(assets, resourceRequests) {
  for (const asset of assets) {
    const id = String(asset.id);
    for (const variant of Object.values(asset.file?.variants || {})) {
      if (!variant.url || !variant.filename) continue;
      resourceRequests.set(workspaceResourceKey(id, variant.filename), {
        assetId: id,
        filename: variant.filename,
        url: variant.url,
        hash: variant.hash,
      });
    }
    const fontMaps = asset.type === "font" && Array.isArray(asset.data?.info?.maps)
      ? asset.data.info.maps
      : [];
    if (!asset.file?.url || !asset.file.filename || fontMaps.length <= 1) continue;
    for (let index = 1; index < fontMaps.length; index += 1) {
      const filename = asset.file.filename.replace(/(\.[^.]*)$/, `${index}$1`);
      const url = asset.file.url.replace(/(\.[^.]*)$/, `${index}$1`);
      resourceRequests.set(workspaceResourceKey(id, filename), {
        assetId: id,
        filename,
        url,
      });
    }
  }
}

export class BuilderManager {
  rootDir;
  #collectDependencies;
  #collectSceneDependencies;
  #workspace;
  #jobs = new Map();
  #activeRuns = new Set();
  #activeClients = new Set();
  #closing = false;

  constructor(options) {
    this.rootDir = options.rootDir;
    this.#collectDependencies = options.collectDependencies;
    this.#collectSceneDependencies = options.collectSceneDependencies;
    this.#workspace = options.workspace;
  }

  start(info, templateAssetId, options = {}) {
    if (this.#closing)
      throw new Error("Tiny Builder is stopping with the daemon.");
    const now = new Date().toISOString();
    const job = {
      id: `build_${randomUUID()}`,
      kind: "template",
      target: info.id,
      templateAssetId,
      state: "queued",
      message: "Queued",
      completedFiles: 0,
      totalFiles: 0,
      createdAt: now,
      updatedAt: now,
      outputPath: null,
      publicUrl: null,
      configSource: null,
      error: null,
      info,
      options,
    };
    this.#registerJob(job);
    const run = this.#runTemplate(job);
    this.#activeRuns.add(run);
    void run.finally(() => this.#activeRuns.delete(run));
    return this.#publicJob(job);
  }

  startScene(info, options = {}) {
    if (this.#closing)
      throw new Error("Tiny Builder is stopping with the daemon.");
    if (typeof this.#collectSceneDependencies !== "function") {
      throw new Error("TinyScene builder is not wired with collectSceneDependencies.");
    }
    const now = new Date().toISOString();
    const job = {
      id: `scene_${randomUUID()}`,
      kind: "scene",
      target: info.id,
      sceneId: null,
      sceneName: null,
      version: null,
      state: "queued",
      message: "Queued",
      completedFiles: 0,
      uploadedFiles: 0,
      reusedFiles: 0,
      totalFiles: 0,
      createdAt: now,
      updatedAt: now,
      outputPath: null,
      publicUrl: null,
      pointerUrl: null,
      configSource: null,
      warnings: [],
      error: null,
      info,
      options,
    };
    this.#registerJob(job);
    const run = this.#runScene(job);
    this.#activeRuns.add(run);
    void run.finally(() => this.#activeRuns.delete(run));
    return this.#publicJob(job);
  }

  #registerJob(job) {
    this.#jobs.set(job.id, job);
    while (this.#jobs.size > 100)
      this.#jobs.delete(this.#jobs.keys().next().value);
  }

  async close() {
    this.#closing = true;
    for (const client of this.#activeClients)
      client.destroy();
    await Promise.allSettled(this.#activeRuns);
  }

  get(jobId) {
    const job = this.#jobs.get(jobId);
    return job ? this.#publicJob(job) : null;
  }

  #update(job, values) {
    Object.assign(job, values, { updatedAt: new Date().toISOString() });
  }

  #publicJob(job) {
    const { info: _info, options: _options, ...status } = job;
    return status;
  }

  async #descriptor(info, assetId) {
    return descriptorFrom(await this.#collectDependencies(info, assetId));
  }

  /**
   * 递归收集模板及其 R3/R4 嵌套子模板依赖，同时校验 R1-R4 与 B1。
   */
  async #collectTemplateGraph(info, rootIds, descriptors, handlerMetaByTemplate) {
    const visit = async (assetId, stack) => {
      if (descriptors.has(assetId)) return;
      if (stack.has(assetId)) {
        throw new Error(`Template dependency cycle detected at asset ${assetId}.`);
      }
      const nextStack = new Set(stack).add(assetId);
      const descriptor = await this.#descriptor(info, assetId);
      const rawEntities = descriptor.template?.data?.entities && typeof descriptor.template.data.entities === "object"
        ? descriptor.template.data.entities
        : {};
      const nested = processTinyRootHandlers(rawEntities, descriptor.referencedTemplates);
      if (nested.errors.length > 0) {
        throw new Error(nested.errors.join("\n"));
      }
      descriptors.set(assetId, descriptor);
      handlerMetaByTemplate.set(assetId, nested);
      const childIds = new Set([
        ...descriptor.childTemplateIds,
        ...nested.handlers.map((h) => h.childTemplateId),
      ]);
      for (const childId of childIds) {
        await visit(childId, nextStack);
      }
    };
    for (const rootId of rootIds) {
      await visit(String(rootId), new Set());
    }
  }

  /**
   * 计算某个 Template 及其裁剪后实体、资产与子依赖的确定性内容指纹（供 R5 跨发布复用）。
   */
  async #computeTemplateContentHash({
    assetId,
    descriptor,
    nested,
    preparedById,
    preparedResourceByKey,
    built,
  }) {
    const prunedEntities = clone(descriptor.template?.data?.entities || {});
    if (nested.prunedEntityIds.size > 0) {
      pruneEntitiesInPlace(prunedEntities, nested.prunedEntityIds);
    }
    const scriptIds = new Set(descriptor.scripts.map((s) => s.assetId));
    const assetFingerprints = [];
    for (const asset of descriptor.assets) {
      const id = String(asset.id);
      if (scriptIds.has(id) || asset.type === "script") continue;
      const local = preparedById.get(id);
      const fileHash = local?.path
        ? (local.hash || md5(await readFile(local.path)))
        : (asset.file?.hash || null);
      const variantHashes = {};
      for (const [vk, variant] of Object.entries(asset.file?.variants || {})) {
        if (!variant?.filename) continue;
        const res = preparedResourceByKey.get(workspaceResourceKey(id, variant.filename));
        variantHashes[vk] = res?.hash || variant.hash || null;
      }
      assetFingerprints.push({
        id,
        type: asset.type,
        name: asset.name,
        data: asset.data || null,
        fileHash,
        variantHashes,
      });
    }
    assetFingerprints.sort((a, b) => Number(a.id) - Number(b.id));

    const scriptFingerprints = [];
    for (const script of descriptor.scripts) {
      const local = preparedById.get(script.assetId);
      const code = local?.path ? await readFile(local.path, "utf8") : "";
      scriptFingerprints.push({ assetId: script.assetId, name: script.name, hash: md5(code) });
    }

    const childBindings = nested.handlers.map((h) => ({
      entityId: h.entityId,
      childTemplateId: h.childTemplateId,
      source: h.source,
      instancePosition: h.instancePosition || null,
      instanceRotation: h.instanceRotation || null,
      childHash: built.get(h.childTemplateId)?.contentHash || null,
      childUrl: built.get(h.childTemplateId)?.publicUrl || null,
    }));

    return sha256(canonicalJson({
      format: "tinyapp-v1",
      entities: prunedEntities,
      assets: assetFingerprints,
      scripts: scriptFingerprints,
      childBindings,
    }));
  }

  /**
   * 构建单个 Template（TinyApp）并填充待上传文件表。
   * 当 `isNestedChild = true` 时执行规则 R5 跨发布复用（按 `_index/{assetId}.json` + `childStrategy`）并分配不可变版本目录。
   */
  async #buildTemplateArtifacts({
    assetId,
    descriptors,
    handlerMetaByTemplate,
    prepared,
    preparedById,
    preparedResourceByKey,
    settings,
    prefix,
    suffixTemplate,
    childStrategy = "reuse-if-unchanged",
    isNestedChild = false,
    uploads,
    postUploads,
    built,
  }) {
    const existing = built.get(assetId);
    if (existing) return existing;
    const descriptor = descriptors.get(assetId);
    if (!descriptor) throw new Error(`Missing descriptor for Template ${assetId}.`);
    const nested = handlerMetaByTemplate.get(assetId) || {
      prunedEntityIds: new Set(),
      handlers: [],
    };
    const childIds = new Set([
      ...descriptor.childTemplateIds,
      ...nested.handlers.map((h) => h.childTemplateId),
    ]);
    for (const childId of childIds) {
      await this.#buildTemplateArtifacts({
        assetId: childId,
        descriptors,
        handlerMetaByTemplate,
        prepared,
        preparedById,
        preparedResourceByKey,
        settings,
        prefix,
        suffixTemplate,
        childStrategy,
        isNestedChild: true,
        uploads,
        postUploads,
        built,
      });
    }

    const contentHash = await this.#computeTemplateContentHash({
      assetId,
      descriptor,
      nested,
      preparedById,
      preparedResourceByKey,
      built,
    });

    // 规则 R5：嵌套子 TinyApp 跨发布按 S3 轻量索引复用，并确保新版本 URL 不可变
    let buildName;
    let allocatedChildVersion = null;
    let indexKey = null;
    if (isNestedChild) {
      indexKey = `${prefix}/tinyapps/_index/${assetId}.json`;
      const remoteIndex = await readRemoteJson(settings.client, settings.bucket, indexKey);
      const canReuse = Boolean(
        remoteIndex?.publicUrl &&
        ((childStrategy === "reuse-if-unchanged" && remoteIndex.contentHash === contentHash) ||
          childStrategy === "reuse-latest"),
      );
      if (canReuse) {
        const reusedResult = {
          key: remoteIndex.key || null,
          publicUrl: remoteIndex.publicUrl,
          buildName: remoteIndex.buildName || null,
          version: remoteIndex.version || 1,
          contentHash: remoteIndex.contentHash || contentHash,
          reused: true,
        };
        built.set(assetId, reusedResult);
        return reusedResult;
      }

      const safeTpl = safeSegment(String(descriptor.template.name || `template-${assetId}`), `template-${assetId}`);
      const indexVer = (Number.isSafeInteger(Number(remoteIndex?.version)) && Number(remoteIndex.version) > 0)
        ? Number(remoteIndex.version)
        : 0;
      const highestListed = await findHighestExistingChildVersion(
        settings.client,
        settings.bucket,
        prefix,
        assetId,
        safeTpl,
      );
      const claimed = await claimImmutableChildDirectory({
        settings,
        prefix,
        assetId,
        safeTpl,
        initialVersion: Math.max(indexVer, highestListed) + 1,
        contentHash,
      });
      allocatedChildVersion = claimed.version;
      buildName = claimed.buildName;
    } else {
      const suffix = String(suffixTemplate || "").replaceAll("${time}", timestamp());
      buildName = safeSegment(`${descriptor.template.name}${suffix}`, `template-${assetId}`);
    }

    const buildRoot = join(prepared.tmpDirectory, "builds", buildName);
    await mkdir(buildRoot, { recursive: true });
    const rootData = {
      projectUrl: descriptor.projectUrl,
      sceneUrl: descriptor.sceneUrl,
      template: clone(descriptor.template.data || {}),
      assets: {},
    };
    const templateData = rootData.template;
    const entities = templateData.entities && typeof templateData.entities === "object"
      ? templateData.entities
      : {};

    // 应用规则 R1：裁剪所有 sdsTinyRootHandler 子节点
    if (nested.prunedEntityIds.size > 0) {
      pruneEntitiesInPlace(entities, nested.prunedEntityIds);
    }

    // 应用规则 R3/R4：将子 TinyApp URL 与 R4 摆放偏移回写到 sdsTinyRootHandler
    const resolvedUrlMap = new Map();
    for (const [childId, info] of built.entries()) {
      resolvedUrlMap.set(childId, info.publicUrl);
    }
    rewriteTinyRootHandlers(entities, nested.handlers, resolvedUrlMap);

    // 兼容旧版直接依赖 testTemplate 属性且未走 nested 的情况
    for (const entity of Object.values(entities)) {
      const values = entity?.components?.script?.scripts?.sdsTinyRootHandler?.attributes;
      const childId = values && Number.isInteger(values.testTemplate)
        ? String(values.testTemplate)
        : null;
      if (!childId || !built.has(childId)) continue;
      delete values.testTemplate;
      values.type = "TinyAPP";
      values.tinyAppUrl = built.get(childId).publicUrl;
    }

    const assetOutput = rootData.assets;
    const scriptIds = new Set(descriptor.scripts.map((script) => script.assetId));
    for (const asset of descriptor.assets) {
      const id = String(asset.id);
      if (scriptIds.has(id) || asset.type === "script") continue;
      const output = sanitizeAsset(asset);
      const originalFileUrl = asset.file?.url;
      const originalFilename = asset.file?.filename;
      const local = preparedById.get(id);
      if (output.file && local?.path && local.filename) {
        const relativeUrl = `${buildName}/${id}/${safeSegment(local.filename, `asset-${id}`)}`;
        const key = `${prefix}/${relativeUrl}`;
        const hash = local.hash || md5(await readFile(local.path));
        const fileInfo = await stat(local.path);
        output.file.url = relativeUrl;
        output.file.hash = hash;
        output.file.size = fileInfo.size;
        uploads.set(key, {
          key,
          path: local.path,
          contentType: contentType(local.path),
          hash,
          ...(isNestedChild ? { cacheControl: IMMUTABLE_CACHE_CONTROL } : {}),
        });
      }
      for (const variant of Object.values(output.file?.variants || {})) {
        if (!variant.url || !variant.filename) continue;
        const resource = preparedResourceByKey.get(workspaceResourceKey(id, variant.filename));
        if (!resource) {
          throw new Error(`Asset ${id} resource ${variant.filename} was not prepared.`);
        }
        const relativeUrl = `${buildName}/${id}/${safeSegment(variant.filename, "variant.bin")}`;
        const key = `${prefix}/${relativeUrl}`;
        variant.url = relativeUrl;
        variant.hash = resource.hash;
        uploads.set(key, {
          key,
          path: resource.path,
          contentType: contentType(resource.path),
          hash: resource.hash,
          ...(isNestedChild ? { cacheControl: IMMUTABLE_CACHE_CONTROL } : {}),
        });
      }
      const fontMaps = asset.type === "font" && Array.isArray(asset.data?.info?.maps)
        ? asset.data.info.maps
        : [];
      if (originalFileUrl && originalFilename && fontMaps.length > 1) {
        for (let index = 1; index < fontMaps.length; index += 1) {
          const filename = originalFilename.replace(/(\.[^.]*)$/, `${index}$1`);
          const resource = preparedResourceByKey.get(workspaceResourceKey(id, filename));
          if (!resource) {
            throw new Error(`Asset ${id} resource ${filename} was not prepared.`);
          }
          const key = `${prefix}/${buildName}/${id}/${safeSegment(filename, `font-map-${index}`)}`;
          uploads.set(key, {
            key,
            path: resource.path,
            contentType: contentType(resource.path),
            hash: resource.hash,
            ...(isNestedChild ? { cacheControl: IMMUTABLE_CACHE_CONTROL } : {}),
          });
        }
      }
      assetOutput[id] = output;
    }

    const scriptParts = [];
    for (const script of descriptor.scripts) {
      const local = preparedById.get(script.assetId);
      if (!local?.path) continue;
      scriptParts.push({
        name: script.name,
        filename: script.filename || `${script.name}.js`,
        code: await readFile(local.path, "utf8"),
      });
    }
    const gameScript = scriptParts.length > 0 ? await compileGameScript(scriptParts) : "";
    if (gameScript) {
      const scriptPath = join(buildRoot, "gamescript.js");
      await writeFile(scriptPath, gameScript);
      const relativeUrl = `${buildName}/gamescript.js`;
      const key = `${prefix}/${relativeUrl}`;
      rootData.scriptUrl = relativeUrl;
      uploads.set(key, {
        key,
        path: scriptPath,
        contentType: contentType(scriptPath),
        hash: md5(gameScript),
        ...(isNestedChild ? { cacheControl: IMMUTABLE_CACHE_CONTROL } : {}),
      });
    }

    const rootPath = join(buildRoot, "tinyapp.json");
    const rootContent = `${JSON.stringify(rootData)}\n`;
    await writeFile(rootPath, rootContent);
    const key = `${prefix}/${buildName}/tinyapp.json`;
    const result = {
      key,
      publicUrl: publicObjectUrl(settings.publicBaseUrl, key),
      buildName,
      version: allocatedChildVersion,
      contentHash,
      reused: false,
    };
    uploads.set(key, {
      key,
      path: rootPath,
      contentType: contentType(rootPath),
      hash: md5(rootContent),
      isManifest: true,
      ...(isNestedChild ? { cacheControl: IMMUTABLE_CACHE_CONTROL, createOnly: true } : {}),
    });

    // 仅在子包所有对象上传完成后再写入 _index/{assetId}.json 供后续 R5 跨发布复用
    if (isNestedChild && indexKey && postUploads) {
      const indexBody = {
        templateAssetId: assetId,
        version: allocatedChildVersion,
        contentHash,
        key,
        buildName,
        publicUrl: result.publicUrl,
        updatedAt: new Date().toISOString(),
      };
      const indexPath = join(buildRoot, "_index.json");
      const indexContent = `${JSON.stringify(indexBody)}\n`;
      await writeFile(indexPath, indexContent);
      postUploads.set(indexKey, {
        key: indexKey,
        path: indexPath,
        contentType: "application/json; charset=utf-8",
        hash: md5(indexContent),
        cacheControl: POINTER_CACHE_CONTROL,
        childIndexVersion: allocatedChildVersion,
      });
    }

    built.set(assetId, result);
    return result;
  }

  async #uploadFile(settings, file) {
    const info = await stat(file.path);
    const buildInput = (includeIfNoneMatch) => {
      const input = {
        Bucket: settings.bucket,
        Key: file.key,
        Body: createReadStream(file.path),
        ContentLength: info.size,
        ContentMD5: Buffer.from(file.hash, "hex").toString("base64"),
        ContentType: file.contentType,
        Metadata: { "pcbridge-md5": file.hash },
      };
      if (file.cacheControl) {
        input.CacheControl = file.cacheControl;
      }
      if (includeIfNoneMatch) {
        input.IfNoneMatch = "*";
      }
      return input;
    };

    if (file.createOnly) {
      try {
        await settings.client.send(new PutObjectCommand(buildInput(true)));
        return;
      }
      catch (error) {
        // 兼容不支持 IfNoneMatch 的旧版 S3 网关：仅当 501 且 HeadObject 确认不存在时回退普通 PutObject
        if (isNotImplementedS3Error(error)) {
          const exists = await s3ObjectExists(settings.client, settings.bucket, file.key);
          if (exists) {
            const conflict = new Error(`Immutable object ${file.key} already exists.`);
            conflict.$metadata = { httpStatusCode: 412 };
            conflict.name = "PreconditionFailed";
            throw conflict;
          }
          await settings.client.send(new PutObjectCommand(buildInput(false)));
          return;
        }
        throw error;
      }
    }

    await settings.client.send(new PutObjectCommand(buildInput(false)));
  }

  async #runTemplate(job) {
    let activeClient = null;
    try {
      if (this.#closing)
        throw new Error("Build cancelled because the daemon is stopping.");
      this.#update(job, { state: "collecting", message: "Collecting Template dependencies" });
      const descriptors = new Map();
      const handlerMetaByTemplate = new Map();
      await this.#collectTemplateGraph(job.info, [job.templateAssetId], descriptors, handlerMetaByTemplate);

      this.#update(job, { state: "syncing", message: "Synchronizing dependency files" });
      const allAssetIds = new Set();
      const resourceRequests = new Map();
      for (const descriptor of descriptors.values()) {
        for (const asset of descriptor.assets) allAssetIds.add(String(asset.id));
        collectAssetResourceRequests(descriptor.assets, resourceRequests);
      }
      const prepared = await this.#workspace.prepareAssetFiles(job.info, [...allAssetIds]);
      const preparedById = new Map(prepared.assets.map((asset) => [asset.id, asset]));
      const preparedResources = await this.#workspace.prepareAssetResources(job.info, [...resourceRequests.values()]);
      const preparedResourceByKey = new Map(preparedResources.map((resource) => [
        workspaceResourceKey(resource.assetId, resource.filename),
        resource,
      ]));

      const settings = await loadS3Settings(this.rootDir, prepared.projectDirectory);
      activeClient = settings.client;
      this.#activeClients.add(activeClient);
      if (this.#closing)
        throw new Error("Build cancelled because the daemon is stopping.");
      job.configSource = settings.source;
      const prefix = normalizePrefix(job.options.prefix || settings.defaultPrefix);
      const uploads = new Map();
      const postUploads = new Map();
      const built = new Map();
      const childStrategy = normalizeChildStrategy(job.options.childStrategy);

      this.#update(job, { state: "preparing", message: "Preparing upload manifest" });
      const root = await this.#buildTemplateArtifacts({
        assetId: job.templateAssetId,
        descriptors,
        handlerMetaByTemplate,
        prepared,
        preparedById,
        preparedResourceByKey,
        settings,
        prefix,
        suffixTemplate: job.options.suffix,
        childStrategy,
        isNestedChild: false,
        uploads,
        postUploads,
        built,
      });

      job.totalFiles = uploads.size + postUploads.size;
      const allUploadFiles = [...uploads.values()];
      const dataUploadFiles = allUploadFiles.filter((file) => !file.isManifest);
      const manifestUploadFiles = allUploadFiles.filter((file) => file.isManifest);
      this.#update(job, { state: "uploading", message: `Uploading 0/${job.totalFiles} files` });
      for (const batch of [dataUploadFiles, manifestUploadFiles]) {
        await mapWithConcurrency(batch, 4, async (file) => {
          if (this.#closing)
            throw new Error("Build cancelled because the daemon is stopping.");
          await this.#uploadFile(settings, file);
          job.completedFiles += 1;
          this.#update(job, {
            message: `Uploading ${job.completedFiles}/${job.totalFiles} files`,
          });
        });
      }
      for (const idxFile of postUploads.values()) {
        if (idxFile.childIndexVersion) {
          const latestIdx = await readRemoteJson(settings.client, settings.bucket, idxFile.key).catch(() => null);
          if (latestIdx && Number(latestIdx.version) > idxFile.childIndexVersion) {
            job.completedFiles += 1;
            continue;
          }
        }
        await this.#uploadFile(settings, idxFile);
        job.completedFiles += 1;
      }
      this.#update(job, {
        state: "completed",
        message: `Uploaded ${allUploadFiles.length} files`,
        outputPath: join(prepared.tmpDirectory, "builds", root.buildName, "tinyapp.json"),
        publicUrl: root.publicUrl,
      });
    }
    catch (error) {
      this.#update(job, {
        state: "error",
        message: "Build failed",
        error: error instanceof Error ? error.message : String(error),
      });
    }
    finally {
      if (activeClient) {
        this.#activeClients.delete(activeClient);
        activeClient.destroy();
      }
    }
  }

  async #runScene(job) {
    let activeClient = null;
    try {
      if (this.#closing)
        throw new Error("Build cancelled because the daemon is stopping.");
      this.#update(job, { state: "collecting", message: "Collecting Scene configuration and dependencies" });
      const sceneDesc = sceneDescriptorFrom(await this.#collectSceneDependencies(job.info));
      job.sceneId = sceneDesc.sceneId;
      job.sceneName = sceneDesc.sceneName;

      const stripFlyCamera = job.options.stripFlyCamera !== false;
      const updatePointer = job.options.updatePointer !== false;
      const warnings = [];

      // 1. 克隆并裁剪实体树（EditorOnly、R1-R4/B1、sdsFlyCamera、gsplat）
      const entities = clone(sceneDesc.entities);
      const editorOnlyIds = new Set();
      for (const [id, ent] of Object.entries(entities)) {
        const tags = Array.isArray(ent?.tags) ? ent.tags : [];
        if (tags.includes("EditorOnly")) {
          for (const subId of collectSubtreeIds(entities, id, true)) {
            editorOnlyIds.add(subId);
          }
        }
      }

      const nested = processTinyRootHandlers(entities, sceneDesc.referencedTemplates, editorOnlyIds);
      if (nested.errors.length > 0) {
        throw new Error(nested.errors.join("\n"));
      }

      const removeIds = new Set([...editorOnlyIds, ...nested.prunedEntityIds]);
      if (removeIds.size > 0) {
        pruneEntitiesInPlace(entities, removeIds);
      }

      // 过滤不可达孤立实体，避免字典中的孤立相机或节点进入最终 tinyscene.json 清单
      const reachableEntities = collectReachableEntities(entities);
      for (const id of Object.keys(entities)) {
        if (!reachableEntities[id]) delete entities[id];
      }

      // 始终剥离编辑态 initTinyAppRoot，按选项剥离 sdsFlyCamera，移除 gsplat，并统计保留实体挂载的非内置脚本名
      const stripTargets = new Set(["initTinyAppRoot"]);
      if (stripFlyCamera) stripTargets.add("sdsFlyCamera");
      const mountedSceneScriptRefs = new Map();
      for (const [, ent] of Object.entries(entities)) {
        if (ent?.components?.gsplat) {
          delete ent.components.gsplat;
        }
        const scriptComp = ent?.components?.script;
        if (!scriptComp?.scripts || typeof scriptComp.scripts !== "object") continue;
        let removedAny = false;
        for (const name of stripTargets) {
          if (Object.prototype.hasOwnProperty.call(scriptComp.scripts, name)) {
            delete scriptComp.scripts[name];
            removedAny = true;
          }
        }
        if (removedAny && Array.isArray(scriptComp.order)) {
          scriptComp.order = scriptComp.order.filter((name) => !stripTargets.has(name));
        }
        for (const scriptName of Object.keys(scriptComp.scripts)) {
          if (!scriptName.startsWith("sds")) {
            const list = mountedSceneScriptRefs.get(scriptName) || [];
            list.push(String(ent.name || ent.resource_id));
            mountedSceneScriptRefs.set(scriptName, list);
          }
        }
        if (Object.keys(scriptComp.scripts).length === 0) {
          delete ent.components.script;
        }
      }

      // 仅保留最终场景保留实体实际引用的非内置脚本（按 settings.scripts 顺序排序并按 assetId 去重）
      const scriptOrderRank = new Map(sceneDesc.scriptOrder.map((id, idx) => [String(id), idx]));
      const skippedBuiltinSet = new Set(sceneDesc.skippedBuiltinScripts || []);
      const keptSceneScriptMap = new Map();
      const matchedSceneScriptNames = new Set();
      for (const item of sceneDesc.scripts) {
        const names = item.names.filter(
          (name) => name && !name.startsWith("sds") && !stripTargets.has(name) && mountedSceneScriptRefs.has(name),
        );
        if (names.length === 0) continue;
        const bucket = keptSceneScriptMap.get(item.assetId) || {
          assetId: item.assetId,
          name: names[0],
          names: [],
          filename: item.filename || `${names[0]}.js`,
          declaredNames: Array.isArray(item.declaredNames) ? item.declaredNames : [],
        };
        for (const name of names) {
          if (!bucket.names.includes(name)) bucket.names.push(name);
          matchedSceneScriptNames.add(name);
        }
        keptSceneScriptMap.set(item.assetId, bucket);
      }
      const keptSceneScripts = [...keptSceneScriptMap.values()].sort((a, b) => {
        const ra = scriptOrderRank.has(a.assetId) ? scriptOrderRank.get(a.assetId) : Number.MAX_SAFE_INTEGER;
        const rb = scriptOrderRank.has(b.assetId) ? scriptOrderRank.get(b.assetId) : Number.MAX_SAFE_INTEGER;
        return ra !== rb ? ra - rb : Number(a.assetId) - Number(b.assetId);
      });
      for (const item of keptSceneScripts) {
        const extraDeclared = (item.declaredNames || []).filter((n) => !item.names.includes(n));
        if (extraDeclared.length > 0) {
          warnings.push(
            `脚本资产 "${item.filename}" 还包含未直接挂载在场景保留实体上的脚本 [${extraDeclared.join(", ")}]，已按整文件打包以保留共用逻辑。`,
          );
        }
      }
      for (const [scriptName, entNames] of mountedSceneScriptRefs.entries()) {
        if (matchedSceneScriptNames.has(scriptName) || skippedBuiltinSet.has(scriptName) || scriptName === "tween") {
          continue;
        }
        warnings.push(`实体 "${entNames[0]}" 挂载了非内置脚本 "${scriptName}"，但未找到对应的脚本资产。`);
      }

      const sanitizedSettings = sanitizeSceneSettings(sceneDesc.settings);
      const sanitizedProjectSettings = sanitizeProjectSettings(sceneDesc.projectSettings);

      // 2. 收集场景保留节点实际引用的资产（剔除 script / folder / source 与被裁剪子树独占资产）
      const sceneAssetMap = new Map();
      for (const asset of sceneDesc.assets) {
        if (!asset || asset.type === "script" || asset.type === "folder" || asset.source === true) continue;
        sceneAssetMap.set(String(asset.id), asset);
      }
      const usedSceneAssetIds = new Set();
      collectUsedSceneAssetIds(
        sanitizedSettings,
        reachableEntities,
        sceneAssetMap,
        usedSceneAssetIds,
        sceneDesc.scriptSchemas,
      );
      const keptSceneAssets = [...usedSceneAssetIds].map((id) => sceneAssetMap.get(id)).filter(Boolean);

      // 提示 Legacy DDS 天空盒
      const skyboxId = sanitizedSettings?.render?.skybox ? String(sanitizedSettings.render.skybox) : null;
      if (skyboxId && sceneAssetMap.has(skyboxId)) {
        const skybox = sceneAssetMap.get(skyboxId);
        const skyFilename = String(skybox?.file?.filename || "").toLowerCase();
        if (skyFilename.endsWith(".dds")) {
          warnings.push(`天空盒 "${skybox.name || skyboxId}" 使用了 Legacy DDS 预过滤格式，建议在编辑器重新 Prefilter 为 PNG envAtlas。`);
        }
      }

      // 3. 递归收集联动子 TinyApp（规则 R3/R4）
      const childDescriptors = new Map();
      const childHandlerMeta = new Map();
      const rootChildIds = [...new Set(nested.handlers.map((h) => h.childTemplateId))];
      if (rootChildIds.length > 0) {
        await this.#collectTemplateGraph(job.info, rootChildIds, childDescriptors, childHandlerMeta);
      }

      // 4. 统一向 workspace 拉取所需资产文件及变体/多页字体
      this.#update(job, { state: "syncing", message: "Synchronizing Scene and child TinyApp assets" });
      const allAssetIds = new Set();
      const resourceRequests = new Map();
      for (const asset of keptSceneAssets) allAssetIds.add(String(asset.id));
      for (const script of keptSceneScripts) allAssetIds.add(String(script.assetId));
      collectAssetResourceRequests(keptSceneAssets, resourceRequests);
      for (const desc of childDescriptors.values()) {
        for (const asset of desc.assets) allAssetIds.add(String(asset.id));
        collectAssetResourceRequests(desc.assets, resourceRequests);
      }
      const prepared = await this.#workspace.prepareAssetFiles(job.info, [...allAssetIds]);
      const preparedById = new Map(prepared.assets.map((asset) => [asset.id, asset]));
      const preparedResources = await this.#workspace.prepareAssetResources(job.info, [...resourceRequests.values()]);
      const preparedResourceByKey = new Map(preparedResources.map((resource) => [
        workspaceResourceKey(resource.assetId, resource.filename),
        resource,
      ]));

      const settings = await loadS3Settings(this.rootDir, prepared.projectDirectory);
      activeClient = settings.client;
      this.#activeClients.add(activeClient);
      if (this.#closing)
        throw new Error("Build cancelled because the daemon is stopping.");
      job.configSource = settings.source;
      const prefix = normalizePrefix(job.options.prefix || settings.defaultPrefix);

      // 5. 确定本次发布版本号（与 latest.json 解耦，严禁覆盖既有 immutable 版本）
      const pointerKey = `${prefix}/scenes/${sceneDesc.sceneId}/latest.json`;
      const explicitVersion = job.options.version !== undefined && job.options.version !== null;
      let version;
      if (explicitVersion) {
        version = Number(job.options.version);
        if (!Number.isSafeInteger(version) || version < 1) {
          throw new Error(`Invalid explicit TinyScene version: ${job.options.version}`);
        }
        const explicitKey = `${prefix}/scenes/${sceneDesc.sceneId}-v${version}/tinyscene.json`;
        if (await s3ObjectExists(settings.client, settings.bucket, explicitKey)) {
          throw new Error(`TinyScene version v${version} already exists at ${explicitKey} and is immutable.`);
        }
      } else {
        const [highestListed, pointerVer] = await Promise.all([
          findHighestExistingSceneVersion(settings.client, settings.bucket, prefix, sceneDesc.sceneId),
          readRemotePointerVersion(settings.client, settings.bucket, pointerKey),
        ]);
        version = Math.max(highestListed, pointerVer) + 1;
        while (await s3ObjectExists(settings.client, settings.bucket, `${prefix}/scenes/${sceneDesc.sceneId}-v${version}/tinyscene.json`)) {
          version += 1;
        }
      }
      job.version = version;

      this.#update(job, { state: "preparing", message: `Preparing TinyScene v${version} manifest` });

      const uploads = new Map();
      const postUploads = new Map();
      const builtChildren = new Map();
      const childStrategy = normalizeChildStrategy(job.options.childStrategy);

      // 6. 先按 R5 策略复用或构建联动子 TinyApp，再回写 sdsTinyRootHandler
      for (const childId of rootChildIds) {
        await this.#buildTemplateArtifacts({
          assetId: childId,
          descriptors: childDescriptors,
          handlerMetaByTemplate: childHandlerMeta,
          prepared,
          preparedById,
          preparedResourceByKey,
          settings,
          prefix,
          suffixTemplate: job.options.suffix || `-${timestamp()}`,
          childStrategy,
          isNestedChild: true,
          uploads,
          postUploads,
          built: builtChildren,
        });
      }
      if (nested.handlers.length > 0) {
        const resolvedUrlMap = new Map();
        for (const [childId, info] of builtChildren.entries()) {
          resolvedUrlMap.set(childId, info.publicUrl);
        }
        rewriteTinyRootHandlers(entities, nested.handlers, resolvedUrlMap);
      }
      job.children = [...builtChildren.entries()].map(([id, info]) => ({
        templateAssetId: id,
        publicUrl: info.publicUrl,
        version: info.version,
        reused: Boolean(info.reused),
      }));

      // 7. 组装场景资产并写入共享 blobs 池路径（../blobs/...）
      const sceneAssetsOutput = {};
      for (const asset of keptSceneAssets) {
        const id = String(asset.id);
        const output = sanitizeAsset(asset);
        // 强制 preload = false，确保启动零阻塞
        output.preload = false;
        const originalFileUrl = asset.file?.url;
        const originalFilename = asset.file?.filename;
        const local = preparedById.get(id);
        const fontMaps = asset.type === "font" && Array.isArray(asset.data?.info?.maps)
          ? asset.data.info.maps
          : [];

        if (output.file && local?.path && local.filename) {
          const baseHash = local.hash || md5(await readFile(local.path));
          const fileInfo = await stat(local.path);
          const ext = safeExtension(local.filename, ".bin");

          if (originalFileUrl && originalFilename && fontMaps.length > 1) {
            // 多页字体打包到同一 content-addressed 目录下，保持 PlayCanvas 按 index 拼页规则
            const extraPages = [];
            for (let index = 1; index < fontMaps.length; index += 1) {
              const filename = originalFilename.replace(/(\.[^.]*)$/, `${index}$1`);
              const resource = preparedResourceByKey.get(workspaceResourceKey(id, filename));
              if (!resource) {
                throw new Error(`Font asset ${id} page ${filename} was not prepared.`);
              }
              extraPages.push({ index, resource });
            }
            const bundleHash = md5([baseHash, ...extraPages.map((p) => p.resource.hash)].join(":"));
            const baseRel = `../blobs/fonts/${bundleHash}/font${ext}`;
            const baseKey = `${prefix}/scenes/blobs/fonts/${bundleHash}/font${ext}`;
            output.file.url = baseRel;
            output.file.hash = baseHash;
            output.file.size = fileInfo.size;
            uploads.set(baseKey, {
              key: baseKey,
              path: local.path,
              contentType: contentType(local.path),
              hash: baseHash,
              cacheControl: IMMUTABLE_CACHE_CONTROL,
              shared: true,
            });
            for (const page of extraPages) {
              const pageExt = safeExtension(page.resource.filename, ext);
              const pageKey = `${prefix}/scenes/blobs/fonts/${bundleHash}/font${page.index}${pageExt}`;
              uploads.set(pageKey, {
                key: pageKey,
                path: page.resource.path,
                contentType: contentType(page.resource.path),
                hash: page.resource.hash,
                cacheControl: IMMUTABLE_CACHE_CONTROL,
                shared: true,
              });
            }
          } else {
            const relUrl = `../blobs/${baseHash}${ext}`;
            const key = `${prefix}/scenes/blobs/${baseHash}${ext}`;
            output.file.url = relUrl;
            output.file.hash = baseHash;
            output.file.size = fileInfo.size;
            uploads.set(key, {
              key,
              path: local.path,
              contentType: contentType(local.path),
              hash: baseHash,
              cacheControl: IMMUTABLE_CACHE_CONTROL,
              shared: true,
            });
          }
        }

        for (const variant of Object.values(output.file?.variants || {})) {
          if (!variant.url || !variant.filename) continue;
          const resource = preparedResourceByKey.get(workspaceResourceKey(id, variant.filename));
          if (!resource) {
            throw new Error(`Asset ${id} resource ${variant.filename} was not prepared.`);
          }
          const ext = safeExtension(variant.filename, ".bin");
          const relUrl = `../blobs/${resource.hash}${ext}`;
          const key = `${prefix}/scenes/blobs/${resource.hash}${ext}`;
          variant.url = relUrl;
          variant.hash = resource.hash;
          uploads.set(key, {
            key,
            path: resource.path,
            contentType: contentType(resource.path),
            hash: resource.hash,
            cacheControl: IMMUTABLE_CACHE_CONTROL,
            shared: true,
          });
        }

        sceneAssetsOutput[id] = output;
      }

      // 7.5 逐文件编译场景脚本并写入共享 blobs 池（../blobs/{hash}.js）
      let sceneScriptRelUrl = null;
      let sceneScriptHash = null;
      if (keptSceneScripts.length > 0) {
        const sceneScriptParts = [];
        for (const script of keptSceneScripts) {
          const local = preparedById.get(script.assetId);
          if (!local?.path) {
            throw new Error(`Scene script asset ${script.assetId} (${script.name}) was not prepared.`);
          }
          sceneScriptParts.push({
            name: script.name,
            filename: script.filename || `${script.name}.js`,
            code: await readFile(local.path, "utf8"),
          });
        }
        const compiledSceneScript = sceneScriptParts.length > 0 ? await compileGameScript(sceneScriptParts) : "";
        if (compiledSceneScript) {
          sceneScriptHash = md5(compiledSceneScript);
          const blobsDir = join(prepared.tmpDirectory, "scenes", "blobs");
          await mkdir(blobsDir, { recursive: true });
          const scriptTmpPath = join(blobsDir, `${sceneScriptHash}.js`);
          await writeFile(scriptTmpPath, compiledSceneScript);
          sceneScriptRelUrl = `../blobs/${sceneScriptHash}.js`;
          const scriptKey = `${prefix}/scenes/blobs/${sceneScriptHash}.js`;
          uploads.set(scriptKey, {
            key: scriptKey,
            path: scriptTmpPath,
            contentType: "text/javascript; charset=utf-8",
            hash: sceneScriptHash,
            cacheControl: IMMUTABLE_CACHE_CONTROL,
            shared: true,
          });
        }
      }

      // 8. 计算确定性内容指纹，先上传所有共享 blobs 与联动子 TinyApp 文件
      const contentHash = sha256(canonicalJson({
        name: sceneDesc.sceneName,
        settings: sanitizedSettings,
        projectSettings: sanitizedProjectSettings,
        entities,
        assets: sceneAssetsOutput,
        ...(sceneScriptHash ? { scriptHash: sceneScriptHash } : {}),
      }));

      const preUploadFiles = [...uploads.values()];
      const preDataFiles = preUploadFiles.filter((file) => !file.isManifest);
      const preManifestFiles = preUploadFiles.filter((file) => file.isManifest);
      job.totalFiles = preUploadFiles.length + postUploads.size + 1 + (updatePointer ? 1 : 0);
      this.#update(job, {
        state: "uploading",
        warnings,
        message: `Uploading 0/${job.totalFiles} files`,
      });

      for (const batch of [preDataFiles, preManifestFiles]) {
        await mapWithConcurrency(batch, 4, async (file) => {
          if (this.#closing)
            throw new Error("Build cancelled because the daemon is stopping.");
          if (file.shared) {
            const exists = await s3ObjectExists(settings.client, settings.bucket, file.key);
            if (exists) {
              job.reusedFiles += 1;
              job.completedFiles += 1;
              this.#update(job, {
                message: `Syncing ${job.completedFiles}/${job.totalFiles} files (${job.reusedFiles} reused)`,
              });
              return;
            }
          }
          await this.#uploadFile(settings, file);
          job.uploadedFiles += 1;
          job.completedFiles += 1;
          this.#update(job, {
            message: `Syncing ${job.completedFiles}/${job.totalFiles} files (${job.reusedFiles} reused)`,
          });
        });
      }

      // 8.5 子 TinyApp 对象全部就绪后写入其 _index 索引，供后续跨发布 R5 复用（避免并发低版本覆写高版本索引）
      for (const idxFile of postUploads.values()) {
        if (idxFile.childIndexVersion) {
          const latestIdx = await readRemoteJson(settings.client, settings.bucket, idxFile.key).catch(() => null);
          if (latestIdx && Number(latestIdx.version) > idxFile.childIndexVersion) {
            job.completedFiles += 1;
            continue;
          }
        }
        await this.#uploadFile(settings, idxFile);
        job.uploadedFiles += 1;
        job.completedFiles += 1;
      }

      // 9. 条件创建不可变版本清单 tinyscene.json（IfNoneMatch: "*"），严禁覆写已有版本；自动版本号遇并发 412 时自动顺延重试
      let sceneBuildSlug = "";
      let buildRoot = "";
      let manifestPath = "";
      let manifestKey = "";
      let manifestPublicUrl = "";
      const maxAttempts = explicitVersion ? 1 : 8;
      for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
        sceneBuildSlug = `${sceneDesc.sceneId}-v${version}`;
        buildRoot = join(prepared.tmpDirectory, "scenes", sceneBuildSlug);
        await mkdir(buildRoot, { recursive: true });
        const manifest = {
          format: "tinyscene-v1",
          schemaVersion: 1,
          generatedAt: new Date().toISOString(),
          sceneId: sceneDesc.sceneId,
          version,
          contentHash,
          name: sceneDesc.sceneName,
          projectUrl: sceneDesc.projectUrl,
          sceneUrl: sceneDesc.sceneUrl,
          settings: sanitizedSettings,
          projectSettings: sanitizedProjectSettings,
          entities,
          assets: sceneAssetsOutput,
          ...(sceneScriptRelUrl ? { scriptUrl: sceneScriptRelUrl } : {}),
        };
        manifestPath = join(buildRoot, "tinyscene.json");
        const manifestContent = `${JSON.stringify(manifest)}\n`;
        await writeFile(manifestPath, manifestContent);
        manifestKey = `${prefix}/scenes/${sceneBuildSlug}/tinyscene.json`;
        manifestPublicUrl = publicObjectUrl(settings.publicBaseUrl, manifestKey);
        try {
          await this.#uploadFile(settings, {
            key: manifestKey,
            path: manifestPath,
            contentType: "application/json; charset=utf-8",
            hash: md5(manifestContent),
            cacheControl: IMMUTABLE_CACHE_CONTROL,
            createOnly: true,
          });
          job.version = version;
          job.uploadedFiles += 1;
          job.completedFiles += 1;
          break;
        }
        catch (err) {
          if (isPreconditionFailedS3Error(err)) {
            if (explicitVersion) {
              throw new Error(`TinyScene version v${version} already exists at ${manifestKey} and cannot be overwritten.`);
            }
            if (attempt + 1 >= maxAttempts) {
              throw new Error(`Failed to allocate a unique TinyScene version after ${maxAttempts} concurrent collisions.`);
            }
            version += 1;
            continue;
          }
          throw err;
        }
      }

      // 10. 全部内容就绪后再原子写入 latest.json 指针
      let pointerUrl = null;
      if (updatePointer) {
        const pointerBody = {
          format: "tinyscene-pointer-v1",
          sceneId: sceneDesc.sceneId,
          version,
          contentHash,
          manifestUrl: `../${sceneBuildSlug}/tinyscene.json`,
          updatedAt: new Date().toISOString(),
        };
        const pointerPath = join(buildRoot, "latest.json");
        const pointerContent = `${JSON.stringify(pointerBody)}\n`;
        await writeFile(pointerPath, pointerContent);
        await this.#uploadFile(settings, {
          key: pointerKey,
          path: pointerPath,
          contentType: "application/json; charset=utf-8",
          hash: md5(pointerContent),
          cacheControl: POINTER_CACHE_CONTROL,
        });
        job.uploadedFiles += 1;
        job.completedFiles += 1;
        pointerUrl = publicObjectUrl(settings.publicBaseUrl, pointerKey);
      }

      this.#update(job, {
        state: "completed",
        message: job.reusedFiles > 0
          ? `Uploaded ${job.uploadedFiles} files (${job.reusedFiles} blobs reused)`
          : `Uploaded ${job.uploadedFiles} files`,
        outputPath: manifestPath,
        publicUrl: manifestPublicUrl,
        pointerUrl,
        warnings,
      });
    }
    catch (error) {
      this.#update(job, {
        state: "error",
        message: "Scene build failed",
        error: error instanceof Error ? error.message : String(error),
      });
    }
    finally {
      if (activeClient) {
        this.#activeClients.delete(activeClient);
        activeClient.destroy();
      }
    }
  }
}
