#!/usr/bin/env node

const fs = require("fs");
const path = require("path");
const esbuild = require("esbuild");

// Codex 插件安装时会把插件目录复制到缓存，那里没有 node_modules。
// 所以把 MCP App 服务打成单文件，并把界面 HTML 放在同一目录（服务按 __dirname 读取）。
// 产物需要提交到仓库：通过 Git 安装插件时没有构建步骤。
const projectRoot = path.resolve(__dirname, "..");
// 每个宿主的适配层各带一份产物（安装时只复制各自的插件目录）。
const outDirs = ["gecho", "dsh-gecho"].map((name) => path.join(projectRoot, "plugins", name, "server"));

async function build() {
  const outDir = outDirs[0];
  fs.rmSync(outDir, { recursive: true, force: true });
  fs.mkdirSync(outDir, { recursive: true });

  await esbuild.build({
    entryPoints: [path.join(projectRoot, "mcp-app", "server.js")],
    outfile: path.join(outDir, "mcp-app.cjs"),
    bundle: true,
    platform: "node",
    format: "cjs",
    target: "node20",
    sourcemap: false,
    legalComments: "none",
  });
  fs.copyFileSync(path.join(projectRoot, "mcp-app", "workbench.html"), path.join(outDir, "workbench.html"));

  for (const dir of outDirs.slice(1)) {
    fs.rmSync(dir, { recursive: true, force: true });
    fs.cpSync(outDir, dir, { recursive: true });
  }

  console.log(`Built MCP App plugin server in ${outDirs.join(", ")}`);
}

build().catch((error) => {
  console.error(error);
  process.exit(1);
});
