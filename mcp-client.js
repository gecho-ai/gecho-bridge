#!/usr/bin/env node

"use strict";

// npm 包和插件的 MCP 入口。默认用 stdio 与宿主通信；--http 只用于调试和只认 HTTP 的宿主。
// 实现在 src/mcp，工具定义在 src/tools。

const { StdioServerTransport } = require("@modelcontextprotocol/sdk/server/stdio.js");
const { callTool } = require("./src/mcp/call-tool");
const { createHttpServer, createMcpServer } = require("./src/mcp/server");
const { ensureServiceRunning } = require("./src/mcp/service-client");
const { toolNames } = require("./src/tools/definitions");

const DEFAULT_HTTP_PORT = 18794;

async function main(argv = process.argv.slice(2)) {
  await ensureServiceRunning();
  if (!argv.includes("--http")) {
    await createMcpServer().connect(new StdioServerTransport());
    return;
  }
  const http = createHttpServer();
  http.listen(Number(process["env"].GECHO_MCP_APP_PORT ?? DEFAULT_HTTP_PORT), "127.0.0.1", () => {
    console.log(`Gecho MCP: http://127.0.0.1:${http.address().port}/mcp`);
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
