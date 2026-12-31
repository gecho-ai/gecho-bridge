// 本机登记的开发版扩展。存在数据目录里，不管 Bridge 由谁启动都有效。

const fs = require("fs");
const path = require("path");
const { extensionOrigins } = require("./local-access");

const FILE_NAME = "dev_extensions.json";

/** 文件不存在或写坏时按没有登记处理，正式扩展不受影响。 */
function readDevExtensions(dataDir) {
  try {
    const ids = JSON.parse(fs.readFileSync(path.join(dataDir, FILE_NAME), "utf8"));
    return Array.isArray(ids) ? ids.map(String) : [];
  } catch (_e) {
    return [];
  }
}

function allowDevExtension(dataDir, extensionId) {
  const id = String(extensionId || "").trim();
  if (!extensionOrigins([id]).size) throw new Error("扩展 ID 应为 32 位 a-p 字母，可在 chrome://extensions 查看。");
  const ids = [...new Set([...readDevExtensions(dataDir), id])];
  const file = path.join(dataDir, FILE_NAME);
  fs.mkdirSync(dataDir, { recursive: true });
  fs.writeFileSync(file, JSON.stringify(ids, null, 2), "utf8");
  return { status: "allowed", extensions: ids, file };
}

module.exports = { allowDevExtension, readDevExtensions };
