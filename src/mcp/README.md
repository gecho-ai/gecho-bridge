# Gecho MCP App 最小形态

在 Agent 对话里提供可操作的 Gecho 界面，并复用本机 Bridge 的真实采集链路：

```
宿主（Codex / Claude / ChatGPT）
  └─ 界面 workbench.html（沙箱 iframe，不直接联网）
       └─ tools/call ─→ mcp-app/server.js（本服务，:18794）
                          └─ HTTP ─→ Bridge Service（:18793）─→ Chrome 扩展 ─→ TikTok
```

## 架构规则（新增功能、适配新平台都要遵守）

```
core      mcp-app/server.js、bridge-client.js    工具定义与全部业务逻辑，与宿主无关
view      mcp-app/workbench.html                 只展示 core 返回的数据，不含业务逻辑，不直接联网
adapter   plugins/gecho、plugins/dsh-gecho、     每个宿主一层薄壳：只负责「怎么启动 core、怎么挂载 view」
          Claude Desktop 配置
```

1. **逻辑只写在工具里。** 界面里的每个操作都必须对应一个工具调用，界面自己不算数、不存状态；这样没有界面的宿主也能完整使用。
2. **工具结果必须自洽。** `content` 里的文字要让模型和用户在没有界面时也看得懂（结论、条数、关键字段、失败原因）；`structuredContent` 才是给界面的数据。
3. **界面只是增强。** 宿主不渲染界面时（Claude Code、DeepSeek Harness 等），功能不能缺失，只是少一层展示。
4. **适配层不改 core。** 新平台只能新增 `plugins/<host>/`；如果需要改 `server.js` 才能适配，说明规则被破坏了，先讨论。
5. **启动方式默认 stdio。** 它不经过代理和端口，在 Codex、Claude Desktop 里都更稳；HTTP 只用于 DeepSeek Harness 这类只认 HTTP 的宿主或调试。

各宿主现状（✅ 已实测，⏳ 待测）：

| 宿主 | 工具 | 对话内界面 | 独立界面 | 适配层 |
|---|---|---|---|---|
| Codex 桌面应用 | ✅ | ✅ | ✅ 侧栏入口 | `plugins/gecho` |
| Claude Desktop 聊天 | ✅ | ✅ | 无此形态 | `claude_desktop_config.json` |
| DeepSeek Harness | ✅ stdio，出现在「已安装插件」 | 不支持 | ❌ 需另写：浏览器半片注册 `sidebar.panellist` / `main` 插槽（参考 dsh-media-desk 的 `dsh.client` + `exports["./client"]`） | `plugins/dsh-gecho` |
| 网页版 Claude / ChatGPT | — | — | — | 暂不适配（需要云端 MCP） |

## 工具

| 工具 | 作用 |
|---|---|
| `open_gecho` | 打开工作台，返回 Bridge 与浏览器扩展的连接状态。Codex 全局侧栏入口挂在它上面 |
| `gecho_tiktok_search` | 用用户本机浏览器搜索 TikTok，参数 `query`、`resultLimit`（1–50，默认 20）。模型和界面都可调用 |
| `gecho_tiktok_insight` | 对关键词做商机洞察（异步）：立即返回 `jobId`，耗时数分钟 |
| `gecho_auth_status` | 查询 Gecho 账号是否已在扩展中登录 |
| `gecho_login` | 返回官网登录地址，引导用户登录 |
| `gecho_insight_status` | 按 `jobId` 查询洞察进度；完成后返回「需求簇」摘要（产品名、需求、热词、代表视频、各平台价格） |

洞察走 Bridge 现有的 `/async-action` 与 `/async-status`，模型和界面都用「启动 → 轮询」两步：界面点「洞察」后每 5 秒查询一次，模型按工具结果里的提示每 20–30 秒查询一次。结果只保留需求簇层面的摘要，完整数据（含评论摘要、证据视频）仍落盘在 `savePath`。

**登录**：Gecho 账号在官网登录（Google / 微信），官网会把令牌同步给浏览器扩展；Bridge 和本服务从不接触令牌。
- `gecho_auth_status`：向扩展询问是否已登录（扩展的 `get_auth_state` 动作，只回报是否登录和头像，不含令牌）。状态为 `logged_in` / `logged_out` / `unsupported`（扩展版本较旧）/ `offline` / `unknown`。
- `gecho_login`：返回官网登录地址（默认 `https://gecho.ai`，可用 `GECHO_WEB_URL` 覆盖）。界面用 `ui/open-link` 打开，并每 3 秒查询一次，登录完成后自动刷新；没有界面的宿主由模型把地址告诉用户。
- 搜索和洞察在已确认「未登录」时直接拦下（不拉起浏览器）；状态未知（旧扩展）则照常发起，失败后再提示登录。
- 登录是一道接缝：工具契约不变，以后要换成「授权握手」，只需替换 `bridge-client.js` 里的 `getAuthState` 与 `gecho_login` 的实现。

**界面**：同一个页面有两种形态，按宿主的 `displayMode` 切换。`inline` 是对话里的小窗（搜索框、状态、前 3 条结果、前 2 个需求簇，右上角「展开」）；`fullscreen` 是大页（双列卡片）。样式取自 gecho-web 的设计变量，浅色/深色跟随宿主。
界面里的搜索按钮调用的就是 `gecho_tiktok_search`；模型调用它时，结果同样渲染在对话里的工作台中。界面只展示标题、作者、点赞、评论、播放和视频链接，其余字段在服务端丢弃，视频链接仅接受 http(s)。

尚未接入：由本服务直接发起的 Gecho 登录与后端 API、其他平台（Amazon、YouTube Shorts 等）。

## 启动

先确保 Bridge 在运行（需要 Chrome 扩展已连接）：

```sh
npm run server:start
```

再在仓库根目录启动本服务：

```sh
node mcp-app/server.js
```

默认监听 `http://127.0.0.1:18794/mcp`。环境变量：`GECHO_MCP_APP_PORT` 切换端口，`GECHO_BRIDGE_URL` 指向其他 Bridge 地址。

本服务会驱动用户的浏览器采集，且没有鉴权：只绑定 127.0.0.1，并拒绝所有带 `Origin` 头的请求（防止网页访问本机服务）。经隧道暴露给 ChatGPT 之前，需要先补上鉴权。

## 作为 Codex 插件安装

仓库根目录就是一个 Codex 插件市场（`.agents/plugins/marketplace.json`），插件在 `plugins/gecho/`。插件里是打成单文件的服务（`server/mcp-app.cjs`，stdio 模式由 Codex 自己拉起，不需要手动启动，也不依赖 node_modules）。

```sh
npm run build:mcp-app-plugin   # 改过 mcp-app/ 后重新生成，产物需要提交
codex plugin marketplace add /path/to/gecho-bridge   # 本地；GitHub 用 owner/repo@ref
codex plugin add gecho@gecho-bridge
```

插件只负责工具和界面，仍需要 Bridge 在本机运行并已连接浏览器扩展。侧栏入口不在插件清单里声明，而是工具 `_meta` 里的 `openai/ui.entrypoints`（见 `server.js`）。

## 在 Claude Desktop 里用 stdio 接入

在 `claude_desktop_config.json` 的 `mcpServers` 里加入（路径换成本机实际路径），重启 Claude Desktop：

```json
"gecho": { "command": "node", "args": ["/path/to/gecho-bridge/plugins/gecho/server/mcp-app.cjs", "--stdio"] }
```

## 测试

```sh
node --test test/mcp-app.test.js test/mcp-app-plugin.test.js
```

前者用假 Bridge 验证工具、参数校验、字段过滤、错误透传和 Origin 拒绝；后者校验插件清单，并在没有 node_modules 的副本里启动打包后的服务。都不需要浏览器和扩展。

## 在宿主里验收

1. 用 Secure MCP Tunnel 或临时 HTTPS 转发连上本机服务；本机宿主（Codex、Claude Desktop）可直接连 `http://127.0.0.1:18794/mcp`。
2. 添加自定义 MCP 服务器，鉴权选择无。
3. 发送「打开 Gecho」，确认对话中出现工作台，右上角显示扩展连接状态。
4. 在工作台搜索「charger」，确认浏览器被拉起并返回列表，「打开视频」能跳转。
5. 在 Codex 的全局侧栏打开 Gecho，确认主区域显示同一个工作台。

[连接和测试 MCP 插件](https://developers.openai.com/plugins/deploy/connect-chatgpt) · [全局侧栏入口](https://developers.openai.com/plugins/build/extensions#sidebar-apps)
