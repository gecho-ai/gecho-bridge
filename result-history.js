// 每次采集单独存一份，结果文件只保留最新一次；同一目标隔几天再采，前后可以对比。

const fs = require("fs");
const path = require("path");

const HISTORY_DIR = "history";
/** 只控制本次运行，与采集条件无关。 */
const RUN_PARAMS = new Set(["save_dir", "windowSlot", "collectLimitMs"]);

/** 20251226-083000-123，按文件名排序就是时间顺序。 */
const timeStamp = (time) => new Date(time).toISOString().replace(/[-:]/g, "").replace("T", "-").replace(".", "-").replace("Z", "");

const conditions = (params) => Object.fromEntries(Object.entries(params || {}).filter(([name]) => !RUN_PARAMS.has(name)));

/**
 * 保存到 history/<目标>/<时间>.json，返回文件路径；没有数据时返回空字符串。
 * fileName 是结果文件名，同一目标的历次采集因此归在一起。
 */
async function saveResultHistory({ dataDir, fileName, action, params, data, meta, now = Date.now() }) {
  if (!Array.isArray(data) || !data.some((item) => item && item.error !== true)) return "";
  const dir = path.join(dataDir, HISTORY_DIR, fileName.replace(/_results\.json$/, ""));
  await fs.promises.mkdir(dir, { recursive: true });
  const record = { action, params: conditions(params), savedAt: new Date(now).toISOString(), count: data.length, ...(meta ? { meta } : {}), data };
  // 同一毫秒内保存两次时换一个名字，不覆盖已有文件。
  for (let copy = 0; ; copy++) {
    const file = path.join(dir, `${timeStamp(now)}${copy ? `-${copy}` : ""}.json`);
    try {
      await fs.promises.writeFile(file, JSON.stringify(record, null, 2), { encoding: "utf8", flag: "wx" });
      return file;
    } catch (error) {
      if (error.code !== "EEXIST") throw error;
    }
  }
}

module.exports = { saveResultHistory };
