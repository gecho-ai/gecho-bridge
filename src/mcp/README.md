# Gecho MCP 服务与工作台

一份 MCP 服务，供 npm 包和各宿主插件共用：

```
宿主（Claude / Codex / DSH / OpenClaw …）
  │ stdio
  ▼
mcp-client.js ─ src/mcp（协议与调用）─ src/tools（工具定义、页面数据）─ src/ui/workbench.html（页面）
  │ 本机 HTTP :18793
  ▼
server.js（Bridge 服务）── WebSocket :18792 ──→ Chrome 扩展 ──→ 平台页面
```

## 规则

1. **逻辑只写在工具里。** 页面的每个操作都对应一次工具调用，页面不直接联网。
2. **文字结果必须完整。** `content` 要让没有页面的宿主也能完成任务；`structuredContent` 只是页面数据，只保留页面需要的字段。
3. **已发布的工具名不改不删。** 新工具加在 `src/tools/definitions.js`，并写明标题和是否只读。
4. **插件只是薄适配层。** `plugins/<宿主>/` 只负责怎么启动服务、怎么挂载页面。

## 页面

挂了工作台的工具：`open_gecho`、`gecho_login`、`tiktok_search`、`tiktok_insight`。`gecho_auth_status` 只给页面用，用来等待登录完成。

Claude Code 不显示页面，并且会用 `structuredContent` 代替文字，因此只返回文字；其他宿主同时返回两份。宿主声明支持 `io.modelcontextprotocol/ui` 时始终返回页面数据。

## 登录

登录在官网完成，官网把令牌同步给浏览器扩展；Bridge 和 MCP 服务不接触令牌，只向扩展询问是否已登录。

只有 `tiktok_insight`、`tiktok_video`、`tiktok_product` 需要 Gecho 账号。确认未登录时直接提示登录，不打开浏览器；状态未知（例如扩展版本较旧）时照常执行，由扩展决定。

## 启动和版本共存

MCP 服务先响应宿主，再在后台启动 Bridge。启动失败不会让 MCP 服务退出，原因由 `open_gecho` 和采集工具返回。

端口只有一个，多个宿主共用同一个 Bridge：

| 正在运行的 Bridge | 处理 |
|---|---|
| 协议相同，版本相同或更新 | 直接使用 |
| 协议相同，版本更旧 | 空闲时替换；有任务时先用着 |
| 协议更旧 | 空闲时替换；有任务时提示稍后重试 |
| 协议更新 | 提示升级当前插件 |

有任务时 `/shutdown` 返回 409（`BRIDGE_BUSY`）。`gecho-bridge-server stop` 和 `restart` 同样会拒绝，加 `--force` 才强制停止。

环境变量：`GECHO_BRIDGE_URL` 指向自行管理的 Bridge，这时只连接，不启动也不替换；`GECHO_WEB_URL` 覆盖官网地址。

## 插件

```sh
npm run build:mcp-app-plugin   # 改过 MCP 服务、Bridge 或页面后重新生成，产物需要提交
codex plugin marketplace add /path/to/gecho-bridge   # 本地；GitHub 用 owner/repo@ref
codex plugin add gecho@gecho-bridge
```

插件自带 MCP 服务（`mcp-app.cjs`）和 Bridge（`server.cjs`），不依赖 node_modules，也不需要另外安装 Bridge。用户只需要安装 Chrome 扩展。

Claude Desktop 在 `claude_desktop_config.json` 的 `mcpServers` 里加入：

```json
"gecho": { "command": "node", "args": ["/path/to/gecho-bridge/plugins/gecho/server/mcp-app.cjs"] }
```

## 调试

`node mcp-client.js --http` 在 `http://127.0.0.1:18794/mcp` 提供同样的服务（`GECHO_MCP_APP_PORT` 换端口）。它没有鉴权，只绑定本机并拒绝所有带 `Origin` 的请求，不要直接暴露到公网。

```sh
node --test test/mcp-server.test.js test/mcp-app-plugin.test.js test/service-lifecycle.test.js
```
