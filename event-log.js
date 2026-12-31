const fs = require("node:fs");

// 需要长期保留的事件；连接检查和进度太频繁，只留在内存里。
const KEPT_EVENTS = new Set([
  "action_dispatched", "action_timeout", "extension_result", "connection_unavailable", "connection_failed",
  "extension_handshake", "extension_disconnected", "extension_socket_error", "extension_origin_rejected", "user_action", "batch_finished", "batch_stopped"
]);
const MAX_BYTES = 1024 * 1024;

/** 把关键事件写入本机文件，超过大小时保留上一份。只有任务编号、动作和结果，没有关键词和采集网址。 */
function createEventLog(filePath, maxBytes = MAX_BYTES) {
  let writes = Promise.resolve();

  const append = async (line) => {
    try {
      const { size } = await fs.promises.stat(filePath);
      if (size > maxBytes) await fs.promises.rename(filePath, `${filePath}.1`);
    } catch (_e) {
      // 文件还不存在。
    }
    await fs.promises.appendFile(filePath, line, "utf8");
  };

  return (entry) => {
    if (!KEPT_EVENTS.has(entry.event)) return writes;
    writes = writes.then(() => append(`${JSON.stringify(entry)}\n`)).catch(() => {});
    return writes;
  };
}

module.exports = { createEventLog };
