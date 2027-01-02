# Gecho Bridge 🚀

**Gecho Bridge 通过 MCP 和 Gecho Chrome 扩展，把 OpenClaw、Hermes、Trae、Claude Code 等 AI 客户端连接到真实 Chrome 浏览器。** 你可以用它搜索 TikTok 视频、YouTube Shorts、Facebook Reels、X 帖子和 Amazon 商品，采集结构化元数据、保存 JSON 结果，并运行异步的产品、趋势、竞品和内容洞察工作流。

## ⚠️ 重要前置：使用前必看

Gecho Bridge 不能只靠 README、Skill 页面或 MCP 配置单独运行。首次搜索平台内容或运行洞察任务前，必须同时满足下面 3 个条件：

1. **在 AI 客户端中配置 Gecho Bridge MCP**。
2. **安装 Gecho Chrome 扩展**，并在扩展中登录 Gecho 账号。
3. **在 Chrome 中登录目标平台**，并保持已登录的平台标签页打开。

如果任一条件缺失，即使 Skill 或 Plugin 已安装，所选平台的搜索功能也可能无法正常运行。

## 🚀 3 步快速上手

### 第一步：安装 Gecho Chrome 扩展

1. 打开 [Gecho Chrome 扩展下载页](https://chromewebstore.google.com/detail/pjkaeenpekolahdbccjfenjcmanemlbj?utm_source=item-share-cb)。
2. 点击 `添加至 Chrome`，然后确认 `添加扩展程序`。

### 第二步：登录 Gecho 扩展

在 Chrome 中打开 Gecho 扩展，登录 Gecho 账号，并保持扩展在线。

### 第三步：登录 TikTok 网页版

在 Chrome 中打开 TikTok 网页版并登录账号，使用 Gecho 时保持已登录的 TikTok 标签页打开。

完成后，回到 OpenClaw Dashboard、Hermes 或其他 MCP 客户端，直接发送：

- “Search 电脑 on TikTok”
- “Search 汉堡 on TikTok”
- “Run TikTok insight for portable blender”

## 🔗 官方链接与安装帮助

- **官网**：[https://gecho.ai/](https://gecho.ai/)
- **Chrome 扩展**：[前往 Chrome 网上应用店下载](https://chromewebstore.google.com/detail/pjkaeenpekolahdbccjfenjcmanemlbj?utm_source=item-share-cb)
- **OpenClaw 安装教程**：[OpenClaw + TikTok 安装视频](https://www.youtube.com/watch?v=ggwY9hISHcQ)
- **Hermes 安装教程**：[Hermes + TikTok 安装视频](https://www.youtube.com/watch?v=zHKnuWnxt_c)
- **YouTube 主页**：[@Gecho-AI](https://www.youtube.com/@Gecho-AI)
- **GitHub**：[https://github.com/gecho-ai/gecho-bridge](https://github.com/gecho-ai/gecho-bridge)
- **ClawHub 插件页**：[https://clawhub.ai/p/gecho-ai](https://clawhub.ai/p/gecho-ai)
- **Discord 支持**：[点击加入 Discord](https://discord.gg/RFDVZMR6Tn)
- **企业微信群**：[查看群二维码](https://github.com/gecho-ai/gecho-bridge/blob/main/qywx.jpg)
- **1 对 1 客服**：[查看客服二维码](https://github.com/gecho-ai/gecho-bridge/blob/main/wx.jpg)

| 企业微信群 | 1 对 1 客服 |
| :---: | :---: |
| <img src="https://raw.githubusercontent.com/gecho-ai/gecho-bridge/main/qywx.jpg" width="160" alt="企业微信群二维码" /> | <img src="https://raw.githubusercontent.com/gecho-ai/gecho-bridge/main/wx.jpg" width="160" alt="1 对 1 客服二维码" /> |

---

## 📦 安装与配置

本项目基于标准 MCP 协议开发，可以无缝接入任何支持 MCP 的 AI 客户端（如 OpenClaw、Hermes、Trae 等）。

**先说明一个关键点：**
ClawHub 上的 **Skill** 主要提供给大模型的调用指令，本身不是服务端。想要真正搜索 TikTok，你还需要把 `gecho-bridge` MCP 服务配置到客户端里，并安装浏览器扩展。

### 0. 前置环境要求
1. **Node.js**：>= 18（需支持 `npm` / `npx`）。
2. **浏览器扩展**：请先[点击此处安装 Gecho 浏览器扩展](https://chromewebstore.google.com/detail/pjkaeenpekolahdbccjfenjcmanemlbj?utm_source=item-share-cb)。
3. **Gecho 登录**：在 Chrome 中打开 Gecho 扩展，并登录 Gecho 账号，保持扩展在线。
4. **TikTok 登录**：在 Chrome 中打开 TikTok 网页版并登录账号，保持已登录的 TikTok 标签页打开。
5. **网络与状态**：确保本地网络可稳定访问 TikTok，且 TikTok 页面没有停在验证码、登录墙或卡死状态。

### 方式一：在 OpenClaw 中一键安装 (ClawHub)
ClawHub 中有两种安装方式：`Skill` 与 `Plugin`。

#### 方案 A：Skill 安装（需先配置 MCP）
如果你安装的是 ClawHub 上的 **Skill**，请注意：**只安装 Skill 页面还不够**。Skill 安装后会通过 MCP 调用执行，因此需要先完成以下 MCP 配置：
```bash
openclaw mcp set gecho-bridge '{"command":"npx","args":["-y","@gecho-ai/gecho-bridge@latest"]}'
openclaw gateway restart
```
*配置后，可通过 `openclaw mcp list` 检查状态。*
*完成 MCP 配置后，再回到 ClawHub 使用 Skill 即可。*

#### 方案 B：Plugin 安装（推荐）
```bash
openclaw plugins install clawhub:@gecho-ai/gecho-bridge-bundle
openclaw gateway restart
```
*这是更省心的安装方式。安装完成后，一般不需要再单独配置 Skill 所依赖的 MCP。*
*如需升级已安装的版本，使用 `openclaw plugins update clawhub:@gecho-ai/gecho-bridge-bundle` 即可。*
*插件会在需要时自动启动本地 Gecho Service。如果是先打开了客户端、后打开浏览器扩展，建议再执行一次 `openclaw gateway restart` 重新建立连接。*

### 腾讯 SkillHub 发布

腾讯 SkillHub 当前要求在 `SKILL.md` 顶层声明 `slug`、`version` 和 `displayName`。项目提供了独立发布脚本：每次执行都会在被 Git 忽略的 `tmp/tencent-skillhub-publish/` 中重新生成副本，不修改源 Skill。

每个分发 Skill 都有自己的 `publish.json`，分别维护 ClawHub、腾讯 SkillHub 和魔塔社区的 slug/displayName。腾讯 SkillHub 的中文配置会沿用已有条目的 slug，英文配置使用独立 slug，避免把更新误发成新 Skill。`publish.json` 只参与发布准备，不会被上传到平台。

```bash
# 只生成发布副本，默认处理全部中英文 Skill
npm run skillhub:tencent:stage

# 使用官方 CLI 做单个 Skill 的本地 dry-run
npm run skillhub:tencent:dry-run -- --skill tiktok-insight

# 使用个人/社区 Key，通过官方 CLI 发布单个 Skill
skillhub login --key skh_...
npm run skillhub:tencent:publish -- --community --skill tiktok-insight --locale zh-CN

# 检查所有 Skill 是否都有三个平台注册配置
npm run publish:config:check
```

公共社区发布使用 `skh_...` Key，并建议加 `--community`，避免脚本误用本机保存的企业凭证。当前官方 CLI `2026.8.5` 没有截图中的 `skillhub skill publish` 命令，`skillhub publish` 仍是公共社区发布接口。

企业 Key（`sk-ent-...`）目前可以登录企业源、搜索和安装团队 Skill，但不能直接调用团队上传接口。团队发布需要在[企业发布控制台](https://skillhub.cn/enterprise/dashboard/publish)完成；本脚本可以继续生成和检查上传副本。

```bash
# 公共社区发布：先登录 skh_...，再显式选择公共链路
skillhub login --key skh_...
npm run skillhub:tencent:publish -- \
  --community --skill tiktok-video-search --locale zh-CN --changelog '更新 Skill 内容'
```

企业 Key 会从 `~/.skillhub/credentials.json` 复用，但不会用于 `--community` 公共发布。中文目标配置为 `update-or-create`，英文目标通常配置为独立 slug 的 `create`，具体以各 Skill 的 `publish.json` 为准。

新建团队 Skill 还必须有至少一个团队分类 ID。已有 Skill 更新时脚本会从远端 Skill 详情继承分类；新建时可在对应 `publish.json` 的 `platforms.tencent-skillhub.categoryIds` 配置，或临时传 `--category-ids 12,13`。如果没有配置，脚本会先读取团队分类并在上传前给出可用 ID，不会提交一个必然失败的请求。

官方文档：[CLI 安装](https://skillhub.cn/install/skillhub.md)、[公共发布](https://skillhub.cn/ai/release.md)、[企业发布控制台](https://skillhub.cn/enterprise/dashboard/publish)、[企业 API Key](https://skillhub.cn/enterprise/dashboard/keys)。

### WorkBuddy Skill 发布准备

WorkBuddy 使用独立的 Skill 包格式，不能直接上传腾讯 SkillHub 副本。项目会从源 Skill 创建被 Git 忽略的
`tmp/workbuddy-publish/` 副本，补齐 `display_name`、`display_name_en`、`description_zh`、
`description_en`、`version` 和 `author`，并按 WorkBuddy 官方要求使用
`skills/<skill-name>/SKILL.md` 目录结构打包。

```bash
# 只生成 WorkBuddy 临时副本
npm run skillhub:workbuddy:stage

# 生成全部中英文 ZIP，并进行本地结构校验
npm run skillhub:workbuddy:dry-run

# 只准备一个中文 Skill
npm run skillhub:workbuddy:dry-run -- \
  --skill tiktok-video-search --locale zh-CN
```

输出的 ZIP 位于 `tmp/workbuddy-publish/archives/`（单个不超过 3MB），可在 [WorkBuddy 开放平台](https://open.workbuddy.cn/)
手动上传。脚本没有登录或自动提交功能，不会使用腾讯 SkillHub 的 `skh_...` 或 `sk-ent-...` Key。
WorkBuddy 官方格式参考：[Skill 文档](https://open.workbuddy.cn/docs/skill)。

### Aily SkillHub 发布

Aily 当前通过网页上传 Skill 压缩包。项目提供了浏览器自动化脚本，复用已登录的 Edge，
从 `tmp/manual-skill-packages/manifest.tsv` 读取压缩包，并使用每个 Skill 的
`publish.json` 中 `platforms.aily-skillhub.displayName` 自动填写展示名称。

首次使用需要完全退出 Edge 后，以远程调试端口启动，再在该窗口登录 Aily：

```bash
/Applications/Microsoft\ Edge.app/Contents/MacOS/Microsoft\ Edge \
  --remote-debugging-port=9222
```

然后执行：

```bash
npm run skill:package:manual
npm run skillhub:aily:dry-run -- --skill tiktok-shop-search --locale zh-CN
npm run skillhub:aily:publish -- --skill tiktok-shop-search --locale zh-CN
```

脚本只修改网页表单，不修改源 Skill，也不保存浏览器凭证；发布结果写入
`tmp/aily-browser-publish/results.json`。完整参数和批量发布方式见
[`scripts/README.md`](scripts/README.md)。

### 方式二：在 Hermes 中一键配置 (Hermes Skill Hub)
你可以通过以下命令将服务快捷添加到 Hermes 并重启：
```bash
hermes mcp add gecho-bridge --command npx --args="-y" --args="@gecho-ai/gecho-bridge@latest"

hermes restart
```
*重启后，可通过 `hermes mcp list` 检查安装状态。*
*仅供参考：如果你的机器已经安装了 Node，但 Hermes 仍提示 `npx` 或 `node` 不存在，这通常是 Hermes 自身 shell/PATH 环境的问题，不是 Gecho Bridge 的问题。在 macOS + Homebrew 下，一个常见绕过方式是改用绝对路径注册 MCP：`hermes mcp add gecho-bridge --command /opt/homebrew/bin/npx --args="-y" --args="@gecho-ai/gecho-bridge@latest"`，然后执行 `hermes restart`。*

### 方式三：在 Trae / Claude Desktop 等通用客户端配置
在支持手动配置的 MCP 客户端中，打开对应的 `mcp.json` 或 `claude_desktop_config.json` 文件，添加如下节点：
```json
{
  "mcpServers": {
    "gecho-bridge": {
      "command": "npx",
      "args": ["-y", "@gecho-ai/gecho-bridge@latest"]
    }
  }
}
```

### 方式四：在 Claude Code 中一键配置
推荐安装插件，它自带 Bridge 和使用说明，不需要另外安装 npm 包（需要 Claude Code 2.1.275 或更新版本）：
```text
/plugin install gecho --marketplace gecho-ai/gecho-bridge
```

也可以只添加 MCP 服务：
```bash
claude mcp add gecho-bridge -- npx -y @gecho-ai/gecho-bridge@latest
```
- 默认情况下，该配置保存在**项目级别**（`.claude/settings.json`）。
- 可以添加 `--scope user` 使其对所有项目生效，或使用 `--scope local` 仅在当前目录生效。
- 添加完成后，使用 `claude mcp list` 验证服务是否注册成功。
- 如果 MCP 工具没有立即出现，请重启 Claude Code。

### 方式五：在腾讯 WorkBuddy / CodeBuddy 中安装插件
插件自带 Bridge 和使用说明。

- WorkBuddy 桌面版：打开“专家·技能·连接器”→“技能”→“套件”，点右侧的“+”，市场源填 `gecho-ai/gecho-bridge`
  （本地调试填仓库的绝对路径），提交后在 `gecho-bridge` 下安装 `gecho`，再新建任务说“打开 Gecho”。
- CodeBuddy 命令行（电脑上需要有 Node.js 20 或更新版本）：

```text
/plugin marketplace add gecho-ai/gecho-bridge
/plugin install gecho@gecho-bridge
```

### 方式六：在 DeepSeek Harness 中安装插件
先克隆本仓库，再用绝对路径安装，然后重启该 profile：
```bash
dsh plugin --profile web add /path/to/gecho-bridge/plugins/dsh-gecho
```

---

## 🏁 快速开始与常见流程

环境配置完毕并重启 AI 客户端后，你可以直接通过自然语言向 AI 下达指令。

### ✅ 首次使用前自检
1. 已配置 `gecho-bridge` MCP，或已安装 `@gecho-ai/gecho-bridge-bundle` Plugin。
2. 已安装 [Gecho 浏览器扩展](https://chromewebstore.google.com/detail/pjkaeenpekolahdbccjfenjcmanemlbj?utm_source=item-share-cb)。
3. Chrome 中已打开目标平台并登录账号（按任务选择 TikTok、YouTube、Facebook、X 或 Amazon）。
4. Gecho 扩展已登录 Gecho 账号并处于在线状态。
5. TikTok 页面未卡住或未停在验证码页面。

### 🧩 Skills 说明

Gecho 提供四个聚合 Skill：

- **`amazon`**：覆盖 Amazon 搜索、商品详情和评论采集。
- **`tiktok-search`**：TikTok 聚合研究工作流，覆盖关键词视频搜索、视频详情、达人查询、洞察任务和洞察状态查询。
- **`tiktok-shop`**：TikTok Shop 搜索和商品详情。
- **`x`**：X 搜索和帖子详情。

同时提供单功能 Skill：

- **Amazon**：`amazon-search`、`amazon-product`、`amazon-reviews`。
- **TikTok**：`tiktok-video-search` 用于按关键词搜索视频；`tiktok-video` 用于指定视频的详情、评论和回复；另有 `tiktok-influencer`、`tiktok-insight`、`tiktok-product` 和 `tiktok-shop-search`。
- **X**：`x-search` 和 `x-post-detail`。
- **短视频**：`youtube-shorts-search` 用于 YouTube Shorts，`facebook-reels-search` 用于 Facebook Reels。

需要按关键词发现短视频时使用 `tiktok-video-search`、`youtube-shorts-search` 或 `facebook-reels-search`；已有视频 URL、需要获取视频详情时使用 `tiktok-video`。需要完整 TikTok 研究工作流时，使用 `tiktok-search`。

### 🔍 基础搜索 (`tiktok_search`)
适用于快速检索和收集视频数据。
**你可以这样说：**
- *"帮我搜索 TikTok 关键词 'portable blender'，返回点赞最高的前 10 条"*
- *"搜索 'cat toy'，并把完整结果保存到 /Users/yourname/gecho-data"*

**执行流程：**
1. AI 唤起本地浏览器的 Gecho 扩展进行搜索和自动滚动。
2. 抓取完成后，海量数据会自动落盘到本地。
3. AI 会在会话中为你精简总结前 20 条高赞结果。

### 📈 深度洞察 (`tiktok_insight`)
适用于品类调研和趋势分析。
**你可以这样说：**
- *"请对 'outdoor picnic mat' 做 tiktok_insight 分析"*
- *"对比 'desk setup' 和 'minimal desk' 的热视频风格与互动量"*

**执行流程：**
1. 插件会下发异步洞察任务，并立即返回一个 `jobId`。
2. **⚠️ 注意**：洞察分析涉及深度抓取和 AI 运算，耗时通常会**超过 5 分钟**。在执行期间，**请务必不要关闭浏览器插件或相关的 TikTok 页面**。
3. 等待一段时间后，对 AI 说：*“用 check_insight_status 查询刚才任务的执行状态”* 来获取最终的分析报告。
4. 如果返回 `running`，说明任务还在处理，请继续等待后再次查询。

---

### 📦 批量采集 (`batch_collect`)

一次后台任务最多采集 50 个目标，例如一批 TikTok 视频的详情和评论。

- `tool`：要使用的采集工具；`targets`：链接或关键词；`args`：所有目标共用的参数。
- `concurrency`：同时打开的窗口数，默认 3，最多 4。Amazon 搜索和 TikTok Shop 商品详情仍逐个进行。
- 用 `check_insight_status` 查看进度。采集窗口不要最小化或完全遮住，否则会停止加载。
- 大多数工具的 `targetCount` 最多 1000；`tiktok_video` 传 `0` 只取视频信息，不采评论。

## ⚙️ 存储配置

为了更好地管理数据资产，抓取的海量结果需要落盘保存。插件支持以下优先级配置方式：

1. **会话级（最高优先级）**：直接在对话时让 AI 指定 `save_dir`（必须为绝对路径）。
2. **全局级**：配置环境变量 `GECHO_DATA_DIR` 来指定默认的数据保存目录。
3. **默认回退**：若未指定，默认保存在 Gecho 的固定用户数据目录中，不受 npm/npx 缓存目录变化影响。

结果文件只保留同一目标最新一次的数据。每次采集另存一份到数据目录的 `history/<目标>/<时间>.json`，包含采集条件、背景（`meta.context`）和数据，方便对比变化；这些文件不会自动清理。

每条记录都有 `collectedAt`（采集时间）和 `platform`。能确定发布时间的还有 `publishedAt`，`publishedAtEvidence` 说明来源（`exact` 平台给出，`relative` 由“3 周前”推算，`id` 由视频或推文编号推算）和精度。

*(注：所有保存的文件名均会自动进行安全化处理，避免非法字符导致写入失败。)*

---

## 🛠️ 排障指南

### 1. 如何确认插件已加载？（以 OpenClaw 为例）
执行：
```bash
openclaw plugins info @gecho-ai/gecho-bridge-bundle
```
如果安装成功，你应看到 `Status: loaded` 以及 `MCP servers: gecho-tiktok-search`。

### 2. 关于本地后台服务的说明
- Gecho Bridge 会在需要时自动拉起本地服务，用来让 MCP 客户端和浏览器扩展通信。
- 这个服务只监听 `127.0.0.1`，在你使用插件期间保持可用属于正常行为。
- 也可以独立管理服务：`npm run server:start`、`npm run server:status`、`npm run server:stop`。有任务在执行时不会停止，加 `-- --force` 可强制停止。
- 多个客户端共用一个服务：旧版客户端直接使用已在运行的新版服务，新版只在空闲时替换旧版。1.1.38 及更早的客户端没有这条规则，仍会尝试关闭版本不同的服务，建议把各客户端统一升级。
- 如需用户登录后自动运行，可执行 `npx gecho-bridge-server install`；卸载启动项执行 `npx gecho-bridge-server uninstall`。
- 如果你重启了 Chrome 或扩展，随后请求开始失败，先执行一次 `openclaw gateway restart`，再重试。

### 3. 报错：提示扩展未连接
- 检查 Chrome 浏览器中的 Gecho 扩展是否已开启。
- 确认当前浏览器环境中已登录 TikTok 账号，且 TikTok 页面未处于崩溃或无响应状态。

### 4. 报错：请求超时
- 检查 TikTok 页面是否弹出了人机验证码（CAPTCHA），如果是，请手动滑动解决。
- 若目标关键词本身结果极少或网络卡顿，可尝试更换更具体的关键词后重试。

### 5. 报错：无法保存结果
- 检查你让 AI 指定的 `save_dir` 是否为合法的绝对路径。
- 确认当前系统用户是否具有该目标目录的写入权限。

---

## ❓ 常见问题（FAQ）

### 为什么一定要装 Chrome 插件？不能直接在网页用吗？

Gecho 需要从真实浏览器会话中获取实时平台数据，例如 TikTok 视频以及 Gecho 工作流中的其他平台数据。Chrome 扩展负责把 AI 工作流连接到你已登录的 Chrome 会话；仅靠 Skill 页面本身无法完成这些数据获取。

### 为什么还要登录 TikTok？不登录不能用吗？

TikTok 对未登录用户的内容访问权限有限。登录后，扩展才能访问你浏览器会话中可见的完整数据，例如视频文案/脚本、评论、互动数据以及其他可用信号。

Gecho 不会索取或收集你的 TikTok 密码、隐私信息，也不会代表你发布任何内容。

### 还有问题？

欢迎加入 [Discord](https://discord.gg/RFDVZMR6Tn)、扫描 [企业微信群二维码](https://github.com/gecho-ai/gecho-bridge/blob/main/qywx.jpg)，或扫描 [1 对 1 客服二维码](https://github.com/gecho-ai/gecho-bridge/blob/main/wx.jpg) 获取支持。

---

## 🧑‍💻 本地开发

对于希望基于本工具进行二次开发的开发者：
```bash
git clone https://github.com/gecho-ai/bridge.git
cd bridge
npm install
npm run server
```

**使用开发版扩展：** Bridge 只接受 Chrome 应用商店版 Gecho 扩展的连接。加载已解压的扩展 ID 不同，需要用 `node bridge-service.js allow-extension <扩展 ID>` 登记一次。ID 可在 `chrome://extensions` 查看，不用重启 Bridge。

**双层架构说明：**
- **Client 层** (`mcp-client.js`)：标准 MCP STDIO 接入层，负责与 OpenClaw/Hermes/Trae 等客户端通信，并声明 Tools 规范。实现与规则见 [`src/mcp/README.md`](src/mcp/README.md)。
- **Service 层** (`server.js`)：本地常驻服务层，负责与浏览器扩展通过 WebSocket 通信，执行实际抓取与落盘。（支持 Lazy Start 机制，仅在需要时自动拉起）。

自动飞轮的定时任务接口、Bridge 独立运行和用户级开机启动说明见 [`docs/scheduled-flywheel-bridge.md`](docs/scheduled-flywheel-bridge.md)。

## License

MIT
