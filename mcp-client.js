#!/usr/bin/env node

"use strict";

// npm 包和插件的 MCP 入口。默认用 stdio 与宿主通信；--http 只用于调试和只认 HTTP 的宿主。
// 实现在 src/mcp，工具定义在 src/tools。

const { StdioServerTransport } = require("@modelcontextprotocol/sdk/server/stdio.js");
const { callTool } = require("./src/mcp/call-tool");
const { createHttpServer, createMcpServer } = require("./src/mcp/server");
const { ensureServiceRunning } = require("./src/service/lifecycle");
const { toolNames } = require("./src/tools/definitions");

const DEFAULT_HTTP_PORT = 18794;

/** 先响应宿主再启动 Bridge，避免宿主等待超时；失败原因由 open_gecho 和采集工具告诉用户。 */
function startServiceInBackground() {
  ensureServiceRunning().catch((error) => console.error(`gecho: ${error.message}`));
}

async function main(argv = process.argv.slice(2)) {
  if (!argv.includes("--http")) {
    await createMcpServer().connect(new StdioServerTransport());
    startServiceInBackground();
    return;
  }
  const http = createHttpServer();
  http.listen(Number(process["env"].GECHO_MCP_APP_PORT ?? DEFAULT_HTTP_PORT), "127.0.0.1", () => {
    console.log(`Gecho MCP: http://127.0.0.1:${http.address().port}/mcp`);
    startServiceInBackground();
  });
}

if (require.main === module) {
  main().catch((error) => {
    console.error(`gecho: ${error.message || error}`);
    process.exit(1);
  });
}

// 供同进程的适配层（如 DeepSeek Harness 面板）直接调用，行为与 MCP 工具调用一致。
module.exports = { callTool, createHttpServer, createMcpServer, main, toolNames };
