"use strict";

// 执行工具调用：转换参数、发给 Bridge 服务，再整理成文字结果和页面数据。

const path = require("node:path");
const { isHardActionResultFailure, normalizeActionResult } = require("../../action-result");
const { isCommerceTool, toCommerceRequest } = require("../../commerce-tools");
const { isWebsiteTool, toWebsiteRequest } = require("../../website-tools");
const { isDiscoveryTool, toDiscoveryRequest } = require("../../discovery-tools");
const { isCommunityTool, toCommunityRequest } = require("../../community-tools");
const { isBatchTool, toBatchRequest, describeBatch } = require("../../batch-collect");
const { userActionMessage } = require("../../user-action");
const { partialHint } = require("../../partial-hint");
const { withCheckedCounts } = require("../../collect-limits");
const { LIST_TOOLS, argumentNames, requiredArguments, toolNames } = require("../tools/definitions");
const { insightPage } = require("../tools/page-data");
const { describeEntity, toEntity } = require("../results/entities");
const { resultIdOf } = require("../results/store");
const { DEFAULT_LIMIT, callResultTool, collectionPage, isResultTool } = require("../results/tools");
const { callMonitorTool, isMonitorTool } = require("../monitors/tools");
const { authStatus, login, loginBlock, openGecho } = require("./account");
const { ensureServiceRunning, getServiceInfo, request } = require("../service/lifecycle");

const COLLECT_TIMEOUT_MS = 900000; // 采集最长 10 分钟，另留等用户登录或验证的时间
const STATUS_TIMEOUT_MS = 15000;
const HEARTBEAT_MS = 10000;

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const failure = (text) => ({ content: [{ type: "text", text }], isError: true });

const SOCIAL_SEARCH_TOOLS = new Set(["youtube_shorts_search", "facebook_reels_search"]);

/** 没有存到指定位置，或没有存成功时说明原因。 */
const saveWarningLine = (warning) => warning ? `⚠️ 保存提示: ${warning}\n` : "";

/** 历次采集在同一个目录；有编号就可以继续读取和对比，不用重新采集。 */
const historyLine = (historyPath) => historyPath
  ? `🕘 本次与历次采集记录: ${path.dirname(historyPath)}\n🔖 结果编号: ${resultIdOf(historyPath)}（get_result 可筛选、排序、翻页和读取原始字段，compare_results 可和上次采集对比）\n`
  : "";

const hasNestedComments = (item) => Object.entries(item || {}).some(([name, value]) => /comment|repl/i.test(name) && Array.isArray(value) && value.length);

/**
 * 列表结果写成每条一行，其余字段用 get_result 读取。
 * 没有编号、带评论正文或无法识别时返回空字符串，由调用方给出完整内容，不丢数据。
 */
function describeList(toolName, action, data, historyPath) {
  if (!historyPath || !LIST_TOOLS.includes(toolName)) return "";
  const shown = data.slice(0, DEFAULT_LIMIT);
  const entities = shown.map((item, index) => toEntity(item, index, action));
  if (!shown.length || entities.includes(null) || shown.some(hasNestedComments)) return "";
  const rest = data.length - shown.length;
  return `${entities.map(describeEntity).join("\n")}${rest > 0 ? `\n还有 ${rest} 条，用 get_result 传 offset=${shown.length} 继续读取。` : ""}`;
}

// JSON Schema 的 default 只是注解，宿主不保证回填；这里在转发前显式补齐默认，
// 使省略参数的调用与工具 schema 声明的行为一致。旧调用只传 targetCount 时保持
// ranked 契约不变。
function applySocialSearchDefaults(toolName, args) {
  if (!SOCIAL_SEARCH_TOOLS.has(toolName) || !args || typeof args !== "object") return args;

  const next = { ...args };
  const hasMode = next.collectionMode === "list" || next.collectionMode === "ranked";
  const hasResultLimit = Number.isFinite(Number(next.resultLimit));
  const hasCandidateLimit = Number.isFinite(Number(next.candidateLimit));
  const hasTargetCount = Number.isFinite(Number(next.targetCount));
  const isLegacyRanked = !hasMode && !hasResultLimit && !hasCandidateLimit && hasTargetCount;

  if (!hasMode && !isLegacyRanked) next.collectionMode = "list";
  if (next.collectionMode === "list" && !hasResultLimit) next.resultLimit = 20;
  const effectiveMode = next.collectionMode || (isLegacyRanked ? "ranked" : "list");
  if (typeof next.includeComments !== "boolean") next.includeComments = effectiveMode === "ranked";
  return next;
}

/** 宿主不一定按 schema 校验，缺少必填内容时不必打开浏览器。 */
function assertRequiredText(toolName, args) {
  for (const name of requiredArguments(toolName)) {
    if (!String(args?.[name] ?? "").trim()) throw new Error(`${name} 不能为空`);
  }
}

// 多数工具名就是扩展动作名，参数补齐默认后透传；电商和社区工具按参数映射到具体动作。
function toServiceRequest(toolName, args) {
  if (isCommerceTool(toolName)) return toCommerceRequest(toolName, args);
  if (isCommunityTool(toolName)) return toCommunityRequest(args);
  if (isWebsiteTool(toolName)) return toWebsiteRequest(args);
  if (isDiscoveryTool(toolName)) return toDiscoveryRequest(args);
  if (isBatchTool(toolName)) return toBatchRequest(args, toServiceRequest, argumentNames);
  assertRequiredText(toolName, args);
  return { action: toolName, params: withCheckedCounts(toolName, applySocialSearchDefaults(toolName, args)) };
}

/** HTTP 错误状态也抛错。 */
async function requestResult(pathname, options) {
  const { statusCode, body } = await request(pathname, options);
  if (statusCode >= 400) throw new Error(body.error || `HTTP ${statusCode}`);
  return body;
}

/** 先确保服务可用；调用途中服务退出时，启动后重试一次。 */
async function withService(send) {
  await ensureServiceRunning();
  try {
    return await send();
  } catch (error) {
    if (!error.message.includes("communication error")) throw error;
    await ensureServiceRunning();
    return send();
  }
}

const isMissingJob = (error) => /not found|HTTP 404/i.test(error.message);

/** 任务刚创建时可能还查不到，短暂重试。 */
async function requestJobStatus(jobId) {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await requestResult(`/async-status?jobId=${encodeURIComponent(jobId)}`, { timeoutMs: STATUS_TIMEOUT_MS });
    } catch (error) {
      if (!isMissingJob(error) || attempt === 3) throw error;
      await wait(700);
    }
  }
}

async function describeJob(jobId, statusResponse) {
  if (statusResponse.status === "running") {
    const elapsedSec = statusResponse.startTime
      ? Math.floor((Date.now() - statusResponse.startTime) / 1000)
      : -1;
    const stage = statusResponse.stage || "running";
    const attempt = Number(statusResponse.attempt || 0);
    const retryCount = Number(statusResponse.retryCount || 0);
    const lastUpdateSec = statusResponse.lastUpdateAt
      ? Math.floor((Date.now() - statusResponse.lastUpdateAt) / 1000)
      : -1;
    const waitingFor = userActionMessage((await getServiceInfo())?.userAction);
    const progressPart = typeof statusResponse.progress === "number"
      ? `, progress=${statusResponse.progress}`
      : "";
    return {
      content: [{
        type: "text",
        text:
          `⏳ 任务 [${jobId}] 仍在执行中 ` +
          `(已耗时 ${elapsedSec >= 0 ? elapsedSec : "未知"} 秒, stage=${stage}, attempt=${attempt}, retries=${retryCount}, lastUpdateAgo=${lastUpdateSec >= 0 ? lastUpdateSec : "未知"}s${progressPart})，请稍后再次查询。${waitingFor ? `\n${waitingFor}` : ""}`
      }]
    };
  }
  
  if (statusResponse.status === "error") {
    const stage = statusResponse.stage ? ` (stage=${statusResponse.stage})` : "";
    const retries = typeof statusResponse.retryCount === "number"
      ? `, retries=${statusResponse.retryCount}`
      : "";
    const errorCode = statusResponse.errorCode ? ` [${statusResponse.errorCode}]` : "";
    return {
      content: [{
        type: "text",
        text: `❌ 任务 [${jobId}] 执行失败${stage}${retries}${errorCode}: ${statusResponse.error || statusResponse.errorMessage || "未知错误"}`
      }],
      isError: true
    };
  }

  const statusResult = normalizeActionResult(statusResponse);
  const result = statusResult.data;
  if (isHardActionResultFailure(statusResult)) {
    const errorCode = statusResult.errorCode ? ` [${statusResult.errorCode}]` : "";
    return {
      content: [{
        type: "text",
        text: `❌ 任务 [${jobId}] 执行失败${errorCode}: ${statusResult.errorMessage || "未知错误"}`
      }],
      isError: true
    };
  }
  if (typeof result === 'object' && result !== null && result.error) {
    return { content: [{ type: "text", text: `❌ 业务错误: ${result.error}` }], isError: true };
  }

  if (!Array.isArray(result)) {
    return { content: [{ type: "text", text: `❌ 异常: 插件未返回数组格式的结果` }], isError: true };
  }

  if (statusResponse.action === "batch_collect") {
    const { ok = 0, partial = 0, failed = 0, skipped = 0 } = statusResult.meta || {};
    return {
      content: [{
        type: "text",
        text: `✅ 批量任务 [${jobId}] 已结束：完成 ${ok}，部分 ${partial}，失败 ${failed}，未执行 ${skipped}。\n${saveWarningLine(statusResponse.saveWarning)}${describeBatch(result, statusResponse.savePath)}`
      }]
    };
  }

  const savePath = statusResponse.savePath || "";
  const saveLine = saveWarningLine(statusResponse.saveWarning) + (savePath ? `📂 数据已存: ${savePath}\n${historyLine(statusResponse.historyPath)}\n` : "");
  const statusMetaLine = statusResult.meta
    ? `📊 采集状态: ${statusResult.meta.status || "unknown"}${statusResult.meta.reason ? ` (${statusResult.meta.reason})` : ""}\n${partialHint(statusResult.meta)}`
    : "";
  const top20 = result.slice(0, 20);

  return {
    content: [
      { 
          type: "text",
          text: `✅ 任务 [${jobId}] 执行成功！共获取 ${result.length} 条数据。\n` +
              saveLine +
              statusMetaLine +
              `以下是部分结果展示：\n` +
              JSON.stringify(top20, null, 2) 
      }
    ]
  };
}

async function checkJob(args) {
  const jobId = typeof args?.jobId === "string" ? args.jobId.trim() : "";
  if (!jobId) return failure("❌ 参数错误: jobId 不能为空");
  try {
    const job = await withService(() => requestJobStatus(jobId));
    const result = await describeJob(jobId, job);
    if (job.action === "batch_collect") return result; // 批量任务没有对应的页面
    const failed = result.isError && job.status !== "error";
    const page = insightPage(jobId, failed ? { ...job, status: "error", error: result.content[0].text } : job);
    return { ...result, structuredContent: page };
  } catch (error) {
    if (isMissingJob(error)) return failure(`❌ 找不到任务 [${jobId}]，可能已过期，请重新发起。`);
    return failure(`❌ 状态查询故障: ${error.message}`);
  }
}

function describeResult(toolName, serviceRequest, serviceResponse) {
  const actionResult = normalizeActionResult(serviceResponse);
  const actionResultMeta = actionResult.meta || {};
  const actionResultMetaLine = actionResult.meta
    ? `\n📊 采集状态: ${actionResultMeta.status || "unknown"}${actionResultMeta.reason ? ` (${actionResultMeta.reason})` : ""}\n${partialHint(actionResultMeta)}`
    : "";

  if (serviceResponse.error) {
    const errorCode = serviceResponse.errorCode ? ` [${serviceResponse.errorCode}]` : "";
    return {
      content: [{
        type: "text",
        text: `❌ 错误${errorCode}: ${serviceResponse.error}${actionResultMetaLine}`
      }],
      isError: true
    };
  }

  if (isHardActionResultFailure(actionResult) || serviceResponse.success === false) {
    const errorCode = actionResult.errorCode ? ` [${actionResult.errorCode}]` : "";
    return {
      content: [{
        type: "text",
        text: `❌ 业务错误${errorCode}: ${actionResult.errorMessage || "Bridge 未完成该任务"}${actionResultMetaLine}`
      }],
      isError: true
    };
  }

  // 鲁棒性修复：只要 serviceResponse 中包含 jobId，不论什么工具都按异步处理返回给 MCP
  if (serviceResponse.jobId) {
    const anticipatedPath = serviceResponse.savePath || "";
    const actionDesc = toolName === "tiktok_insight" ? "深度洞察任务" :
                       isBatchTool(toolName) ? `批量采集任务（${serviceRequest.params.items.length} 个目标，同时进行 ${serviceRequest.params.concurrency} 个）` :
                       toolName === "tiktok_influencer" ? "达人采集任务" : "异步采集任务";
    const pathMsg = anticipatedPath ? `\n\n📂 预期保存路径: ${anticipatedPath}\n(请在任务自动结束后前往该文件查看完整数据)` : "";
    
    return {
      content: [
        {
          type: "text",
          text: `✅ ${actionDesc}已启动。\n\n任务 ID (job_id): ${serviceResponse.jobId}${pathMsg}\n\n请使用 \`check_insight_status\` 工具并传入上述 jobId 来查询执行结果。建议你先等待 30-60 秒再进行第一次查询。`
        }
      ]
    };
  }

  // 如果不是异步启动，且响应成功，则校验数据
  const result = actionResult.data;
  if (serviceResponse.success && result === undefined) {
     // 针对某些同步接口可能只返回 success: true 的情况 (虽然目前 search 接口通常返回 data)
     return { content: [{ type: "text", text: "✅ 操作执行成功。" }] };
  }

  if (typeof result === 'object' && result !== null && result.error) {
    return { content: [{ type: "text", text: `❌ 业务错误: ${result.error}` }], isError: true };
  }

  if (!Array.isArray(result)) {
    // 如果不是数组也不是异步 jobId，记录更多上下文以便调试
    const rawResponse = JSON.stringify(serviceResponse).slice(0, 200);
    return {
      content: [{
        type: "text",
        text: `❌ 异常: 插件未返回数组格式的结果。\n工具: ${toolName}\n响应摘要: ${rawResponse}`
      }],
      isError: true
    };
  }

  const savePath = serviceResponse.savePath || "";
  const saveLine = saveWarningLine(serviceResponse.saveWarning) + (savePath
    ? `📂 数据已存: ${savePath}\n${historyLine(serviceResponse.historyPath)}\n`
    : "");
  
  if (toolName === "tiktok_video" && result.length > 0) {
    const video = result[0] || {};
    const { comment_list, comments: legacyComments, comment_items, ...detail } = video;
    const comments = Array.isArray(comment_list) ? comment_list :
      Array.isArray(legacyComments) ? legacyComments : [];
    // comment_items 带作者、点赞和时间，有就优先展示。
    const shown = (Array.isArray(comment_items) && comment_items.length ? comment_items : comments).slice(0, 20);
    const preview = {
      ...detail,
      comments: shown,
      commentsPreviewed: shown.length
    };
    return {
      content: [
        {
          type: "text",
          text: `✅ [${toolName}] 视频详情已获取，共采集 ${comments.length} 条评论${video.comment_count > comments.length ? `（页面显示共 ${video.comment_count} 条）` : ""}。\n` +
                saveLine +
                actionResultMetaLine +
                `以下仅展示前 ${preview.commentsPreviewed} 条评论，完整数据请查看保存文件：\n` +
                JSON.stringify(preview, null, 2)
        }
      ]
    };
  }

  if (toolName === "tiktok_product" && result.length > 0) {
    return {
      content: [
        {
          type: "text",
          text: `✅ [${toolName}] 商品详情获取成功！\n` +
                saveLine +
                actionResultMetaLine +
                JSON.stringify(result[0], null, 2)
        }
      ]
    };
  }

  const list = describeList(toolName, serviceRequest.action, result, serviceResponse.historyPath);
  return {
    content: [
      { 
        type: "text", 
        text: `✅ [${toolName}] 执行成功，共 ${result.length} 条数据。\n` +
              saveLine +
              actionResultMetaLine +
              (list || `以下是部分结果展示：\n${JSON.stringify(result.slice(0, DEFAULT_LIMIT), null, 2)}`)
      }
    ]
  };
}

/** 有页面的工具附带页面数据。 */
function pageData(toolName, args, serviceRequest, serviceResponse) {
  if (serviceResponse.error || serviceResponse.success === false) return null;
  if (toolName === "tiktok_insight" && serviceResponse.jobId) {
    return { kind: "insight_job", jobId: String(serviceResponse.jobId), query: String(args.query) };
  }
  const { data, meta, historyPath } = serviceResponse;
  if (LIST_TOOLS.includes(toolName) && Array.isArray(data)) {
    return collectionPage({
      resultId: resultIdOf(historyPath), action: serviceRequest.action, params: serviceRequest.params,
      savedAt: new Date().toISOString(), data, meta
    });
  }
  return null;
}

/** 定时上报进度，防止宿主等待超时；等用户处理时附上原因。 */
function startHeartbeat(onProgress) {
  if (!onProgress) return () => {};
  let progress = 1;
  onProgress({ progress, total: 100 });
  const timer = setInterval(async () => {
    const message = userActionMessage((await getServiceInfo())?.userAction);
    progress = Math.min(progress + 5, 95);
    onProgress({ progress, total: 100, ...(message ? { message } : {}) });
  }, HEARTBEAT_MS);
  return () => clearInterval(timer);
}

async function collect(toolName, args, onProgress) {
  let serviceRequest;
  try {
    serviceRequest = toServiceRequest(toolName, args);
  } catch (error) {
    return failure(`❌ 参数错误: ${error.message}`);
  }

  const stopHeartbeat = startHeartbeat(onProgress);
  try {
    const blocked = await loginBlock(toolName);
    if (blocked) return blocked;
    const isAsyncTool = toolName === "tiktok_insight" || isBatchTool(toolName);
    const serviceResponse = await withService(() => requestResult(isAsyncTool ? "/async-action" : "/search", {
      method: "POST",
      body: { action: serviceRequest.action, ...serviceRequest.params },
      timeoutMs: COLLECT_TIMEOUT_MS
    }));
    const result = describeResult(toolName, serviceRequest, serviceResponse);
    const page = result.isError ? null : pageData(toolName, args, serviceRequest, serviceResponse);
    return page ? { ...result, structuredContent: page } : result;
  } catch (error) {
    return failure(`❌ 链路故障: ${error.message}`);
  } finally {
    stopHeartbeat();
  }
}

/** 结果保存在 Bridge 的数据目录，由正在运行的服务告知位置。 */
async function useResults(toolName, args) {
  try {
    await ensureServiceRunning();
    const dataDir = (await getServiceInfo())?.dataDir;
    if (!dataDir) throw new Error("无法确定采集结果的保存位置，请调用 open_gecho 检查 Bridge。");
    return await callResultTool(toolName, args, dataDir);
  } catch (error) {
    return failure(`❌ ${error.message}`);
  }
}

async function useMonitors(toolName, args) {
  try {
    // 监控复用批量采集的参数转换，写错的参数同样会被指出。
    const toItems = (tool, targets, shared) => toBatchRequest({ tool, targets, args: shared }, toServiceRequest, argumentNames).params.items;
    return await callMonitorTool(toolName, args, { toItems, argumentNames, send: (pathname, options) => withService(() => request(pathname, options)) });
  } catch (error) {
    return failure(`❌ ${error.message}`);
  }
}

/** 打开工作台；带 resultId 时同时显示那次采集结果。 */
async function openWorkbench(args) {
  const status = await openGecho();
  if (!args?.resultId) return status;
  const result = await useResults("get_result", { resultId: args.resultId });
  if (result.isError) return result;
  return { content: [...result.content, ...status.content], structuredContent: { ...status.structuredContent, collection: result.structuredContent } };
}

/** 调用一个工具。只接受已公开的工具名，未公开的扩展动作不会被转发。 */
async function callTool(toolName, args = {}, { onProgress } = {}) {
  if (!toolNames.includes(toolName)) throw new Error("Tool not found");
  if (toolName === "open_gecho") return openWorkbench(args);
  if (isResultTool(toolName)) return useResults(toolName, args);
  if (toolName === "gecho_login") return login();
  if (toolName === "gecho_auth_status") return authStatus();
  if (isMonitorTool(toolName)) return useMonitors(toolName, args);
  if (toolName === "check_insight_status") return checkJob(args);
  return collect(toolName, args, onProgress);
}

module.exports = { callTool };
