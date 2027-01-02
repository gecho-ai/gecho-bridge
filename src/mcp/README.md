# Gecho MCP 服务与工作台

一份 MCP 服务，供 npm 包和各宿主插件共用：

```
宿主（Claude / Codex / DSH / OpenClaw …）
  │ stdio
  ▼
mcp-client.js ─ src/mcp（协议与调用）─ src/tools（工具定义）─ src/results（结果读取与对比）─ src/monitors（监控）─ src/ui/workbench.html（页面）
  │ 本机 HTTP :18793
  ▼
server.js（Bridge 服务）── WebSocket :18792 ──→ Chrome 扩展 ──→ 平台页面
```

## 规则

1. **逻辑只写在工具里。** 页面的每个操作都对应一次工具调用。页面不能自己发请求，只能显示名单内域名的封面图。
2. **文字结果必须完整。** `content` 要让没有页面的宿主也能完成任务；`structuredContent` 只是页面数据，只保留页面需要的字段。
3. **已发布的工具名不改不删。** 新工具加在 `src/tools/definitions.js`，并写明标题和是否只读。
4. **插件只是薄适配层。** `plugins/<宿主>/` 只负责怎么启动服务、怎么挂载页面。

## 页面

挂了工作台的工具：`open_gecho`、`gecho_login`、`tiktok_insight`，以及所有返回一组条目的采集工具（`definitions.js` 的 `LIST_TOOLS`），它们共用一个结果页。`gecho_auth_status` 和 `save_selection` 只给页面用。

用户在页面勾选后点“分析所选”：页面用 `save_selection` 保存，再用 `ui/message` 把编号发进对话。宿主不支持发消息时，提示用户自己说一句，Agent 用 `selectionId=latest` 读取。

Claude Code 不显示页面，并且会用 `structuredContent` 代替文字，因此只返回文字；其他宿主同时返回两份。宿主声明支持 `io.modelcontextprotocol/ui` 时始终返回页面数据。

## 采集结果

Bridge 把每次采集存到数据目录的 `history/<目标>/<时间>.json`。`src/results` 直接读取这些文件，不另建索引，旧记录也能用：

- `store.js`：编号、查找、上一次采集、勾选。编号由文件的相对位置算出；工具只接受编号，不接受路径。
- `entities.js`：把各平台字段统一成内容、商品、账号、评论。没有采到的数量是 `null`，不是 0。
- `compare.js`：按平台编号对应两次采集；任何一次没有采到的数值不算变化。
- `tools.js`：`get_result`、`list_results`、`compare_results`、`save_selection`。

列表采集的文字结果每条一行，并附上编号，其余字段用 `get_result` 的 `fields` 读取。没有编号、带评论正文或字段无法识别时，仍返回完整 JSON。

封面图由宿主直接加载，允许的域名在 `src/results/covers.js`，通过资源的 `csp.resourceDomains` 声明。不由 Bridge 下载，是因为很多用户的浏览器走代理而 Node 不走。加载不了的封面不显示。

## 监控

`create_monitor`、`list_monitors`、`update_monitor` 定时重复同一种采集，并和上一次对比。逻辑在 `src/monitors`，运行在 Bridge 里：

- 时间计算、补跑和存储沿用 `scheduled-task*.js`，数据单独存在 `.monitors.json`，官网的 `/scheduled-jobs` 接口读不到。
- 每次执行就是一次批量采集，因此同样有编号和历史记录，也会阻止 Bridge 在执行时被替换。
- Bridge 没有运行时不会执行，下次启动后补一次。需要一直运行可以用 `gecho-bridge-server` 的开机启动。
- 只报告能确定的变化：不报告“不再出现”；内容按发布时间判断是否新增；数量没有采到时不算变化。
- 连续失败 3 次自动暂停，恢复后重新计数。
- 最多 20 个监控，每个最多 20 个目标，启用的合计最多 50 个目标。
- 没有主动推送，`open_gecho` 会说明最近一天的更新和失败数量。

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

| 宿主 | 目录 | 安装 |
|---|---|---|
| Claude Code | `plugins/gecho`（`.claude-plugin/`） | `/plugin install gecho --marketplace gecho-ai/gecho-bridge` |
| Codex | `plugins/gecho`（`.codex-plugin/`、`codex.mcp.json`） | `codex plugin marketplace add gecho-ai/gecho-bridge`，再 `codex plugin add gecho@gecho-bridge` |
| Claude Desktop | `plugins/claude-desktop` | 双击 `.mcpb` 安装包 |
| DeepSeek Harness | `plugins/dsh-gecho` | `dsh plugin --profile web add <仓库绝对路径>/plugins/dsh-gecho`，再重启该 profile |
| 腾讯 WorkBuddy、CodeBuddy | `plugins/gecho`（`.codebuddy-plugin/`） | WorkBuddy 桌面版：技能 → 套件 → “+”，填 `gecho-ai/gecho-bridge` 或本地仓库绝对路径，再安装 `gecho`；CodeBuddy 命令行：`/plugin marketplace add gecho-ai/gecho-bridge`，再 `/plugin install gecho@gecho-bridge` |

```sh
npm run build:mcp-app-plugin   # 改过 MCP 服务、Bridge 或页面后重新生成，产物需要提交
npm run build:claude-desktop   # 同时生成 release/gecho-claude-desktop-<版本>.mcpb，不提交
```

本地测试时，把 `gecho-ai/gecho-bridge` 换成仓库的绝对路径。发布新版本时，各宿主清单的版本号要一起改（测试会检查）。插件内容有改动就必须升版本号：WorkBuddy 按版本号缓存，版本不变时刷新、更新、卸载重装都还是旧文件。

`plugins/gecho` 里不能有 `.mcp.json`：Claude Code 会自动读取它，但不认 Codex 的相对路径。使用方法写在 `plugins/gecho/skills/gecho/SKILL.md`，Claude Code、Codex 和 WorkBuddy 共用；DeepSeek Harness 用构建时复制的一份。

插件自带 MCP 服务（`mcp-app.cjs`）和 Bridge（`server.cjs`），不依赖 node_modules，也不需要另外安装 Bridge。用户只需要安装 Chrome 扩展。

不用安装包时，Claude Desktop 可以在 `claude_desktop_config.json` 的 `mcpServers` 里加入：

```json
"gecho": { "command": "node", "args": ["/path/to/gecho-bridge/plugins/gecho/server/mcp-app.cjs"] }
```

## 选工具测试

`scripts/eval-tool-selection.js` 用 40 条常见请求检查 Agent 会不会选对工具。增删工具或改描述后运行：

```sh
node scripts/eval-tool-selection.js prompt > /tmp/prompt.txt   # 交给任意模型，把回复存成文件
node scripts/eval-tool-selection.js score /tmp/reply.txt
```

## 调试

`node mcp-client.js --http` 在 `http://127.0.0.1:18794/mcp` 提供同样的服务（`GECHO_MCP_APP_PORT` 换端口）。它没有鉴权，只绑定本机并拒绝所有带 `Origin` 的请求，不要直接暴露到公网。

```sh
node --test test/mcp-server.test.js test/results.test.js test/monitors.test.js test/mcp-app-plugin.test.js test/service-lifecycle.test.js
```
