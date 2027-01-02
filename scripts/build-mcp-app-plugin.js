#!/usr/bin/env node

const fs = require("fs");
const path = require("path");
const esbuild = require("esbuild");

// Codex 插件安装时会把插件目录复制到缓存，那里没有 node_modules。
// 所以把 MCP 服务和 Bridge 服务各打成单文件，并把界面 HTML 放在同一目录（服务按 __dirname 读取）。
// 产物需要提交到仓库：通过 Git 安装插件时没有构建步骤。
const projectRoot = path.resolve(__dirname, "..");
// 每个宿主的适配层各带一份产物（安装时只复制各自的插件目录）。
const outDirs = ["gecho", "dsh-gecho"].map((name) => path.join(projectRoot, "plugins", name, "server"));

async function build() {
  const outDir = outDirs[0];
  fs.rmSync(outDir, { recursive: true, force: true });
  fs.mkdirSync(outDir, { recursive: true });

  await esbuild.build({
    // server.cjs 是 Bridge 服务，由 MCP 服务按所在目录找到并启动。
    entryPoints: { "mcp-app": path.join(projectRoot, "mcp-client.js"), server: path.join(projectRoot, "server.js") },
    outdir: outDir,
    outExtension: { ".js": ".cjs" },
    bundle: true,
    platform: "node",
    format: "cjs",
    target: "node20",
    sourcemap: false,
    legalComments: "none",
  });
  fs.copyFileSync(path.join(projectRoot, "src", "ui", "workbench.html"), path.join(outDir, "workbench.html"));

  for (const dir of outDirs.slice(1)) {
    fs.rmSync(dir, { recursive: true, force: true });
    fs.cpSync(outDir, dir, { recursive: true });
  }

  // DeepSeek Harness 只安装自己的目录，所以带一份共用 Skill。
  const dshSkills = path.join(projectRoot, "plugins", "dsh-gecho", "skills");
  fs.rmSync(dshSkills, { recursive: true, force: true });
  fs.cpSync(path.join(projectRoot, "plugins", "gecho", "skills"), dshSkills, { recursive: true });

  console.log(`Built MCP App plugin server in ${outDirs.join(", ")}`);
}

build().catch((error) => {
  console.error(error);
  process.exit(1);
});
