// 结果文件写到哪里。save_dir 由 Agent 填写，可能指向用户已有的文件，不能直接覆盖。

const fs = require("fs");
const path = require("path");

const OWNED_FILES = ".result_files.json";
const isFilePath = (value) => /\.(?:json|csv)$/i.test(value);

function readOwned(dataDir) {
  try {
    const files = JSON.parse(fs.readFileSync(path.join(dataDir, OWNED_FILES), "utf8"));
    return Array.isArray(files) ? files : [];
  } catch (_e) {
    return [];
  }
}

function isOwnedFile(dataDir, file) {
  return readOwned(dataDir).includes(file) && fs.lstatSync(file).isFile();
}

function claim(dataDir, file) {
  const files = readOwned(dataDir);
  if (files.includes(file)) return;
  fs.mkdirSync(dataDir, { recursive: true });
  fs.writeFileSync(path.join(dataDir, OWNED_FILES), JSON.stringify([...files, file], null, 2), "utf8");
}

/**
 * saveDir 是目录时用自动文件名；是 .json 或 .csv 时写到该文件。
 * 指定的文件已存在且不是之前由 Gecho 创建的，改存到默认目录并说明原因，采集结果不会丢。
 */
function resolveResultTarget({ saveDir, dataDir, fileName }) {
  const requested = typeof saveDir === "string" ? saveDir.trim() : "";
  if (!requested) return { savePath: path.join(dataDir, fileName), warning: "" };
  if (!isFilePath(requested)) return { savePath: path.join(requested, fileName), warning: "" };

  const file = path.resolve(requested);
  const exists = Boolean(fs.lstatSync(file, { throwIfNoEntry: false }));
  if (exists && !isOwnedFile(dataDir, file)) {
    return { savePath: path.join(dataDir, fileName), warning: `${file} 已存在且不是 Gecho 创建的文件，没有覆盖，已改存到默认目录。` };
  }
  claim(dataDir, file);
  return { savePath: file, warning: "" };
}

module.exports = { resolveResultTarget };
