#!/usr/bin/env node

// 生成 Claude Desktop 安装包 release/gecho-claude-desktop-<版本>.mcpb，双击即可安装。
// 内容是插件已打包的服务加 plugins/claude-desktop/manifest.json；先运行 build:mcp-app-plugin。

const { execFileSync } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");

const projectRoot = path.resolve(__dirname, "..");
const manifestPath = path.join(projectRoot, "plugins", "claude-desktop", "manifest.json");
const serverDir = path.join(projectRoot, "plugins", "gecho", "server");

/** 返回安装包路径。 */
function buildClaudeDesktop(outDir = path.join(projectRoot, "release")) {
  const { version } = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  const archivePath = path.join(path.resolve(outDir), `gecho-claude-desktop-${version}.mcpb`);
  const stageDir = fs.mkdtempSync(path.join(os.tmpdir(), "gecho-mcpb-"));
  try {
    fs.copyFileSync(manifestPath, path.join(stageDir, "manifest.json"));
    fs.copyFileSync(path.join(projectRoot, "LICENSE"), path.join(stageDir, "LICENSE"));
    fs.cpSync(serverDir, path.join(stageDir, "server"), { recursive: true });
    fs.mkdirSync(path.dirname(archivePath), { recursive: true });
    fs.rmSync(archivePath, { force: true });
    execFileSync("zip", ["-q", "-X", "-r", archivePath, "."], { cwd: stageDir });
    return archivePath;
  } finally {
    fs.rmSync(stageDir, { recursive: true, force: true });
  }
}

if (require.main === module) console.log(`Built ${buildClaudeDesktop()}`);

module.exports = { buildClaudeDesktop };
