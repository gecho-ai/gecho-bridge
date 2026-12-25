// 采集过程中需要用户在浏览器里手动处理的状态（登录、人机验证）。

const REASONS = ["blocked", "checkpoint_required", "login_required"];

/** 从扩展上报的进度里读取等待状态；恢复采集时返回 null。 */
function toUserAction(progress, action) {
  if (progress?.stage !== "waiting_user") return null;
  const reason = REASONS.includes(progress.reason) ? progress.reason : "blocked";
  return { action: String(action || ""), reason, since: Date.now() };
}

/** 采集任务依次执行，取第一个正在等用户的任务。 */
function findUserAction(pendingRequests) {
  for (const pending of pendingRequests) if (pending.userAction) return pending.userAction;
  return null;
}

function userActionMessage(userAction) {
  if (!userAction) return "";
  return userAction.reason === "login_required"
    ? "采集已暂停：请用户在浏览器中登录该平台，完成后会自动继续。"
    : "采集已暂停：请用户在浏览器中完成人机验证，完成后会自动继续。";
}

module.exports = { toUserAction, findUserAction, userActionMessage };
