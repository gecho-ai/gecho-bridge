# dsh-gecho

DeepSeek Harness bundle for Gecho: collect TikTok, X, Amazon and more through your own browser.

- Spawns the bundled Gecho MCP server over stdio (`server/mcp-app.cjs`, self-contained) via `@deepseek-ai/dsh-mcp-client`; tools appear as `mcp__gecho__<tool>` (`open_gecho`, `tiktok_search`, `tiktok_insight`, `check_insight_status`, and the rest).
- Ships the shared Gecho Skill (`skills/gecho`) through `@deepseek-ai/dsh-skill-filesystem`.
- DSH does not render MCP App UIs in the conversation; the web sidebar gets its own Gecho panel instead (DSH 0.1.5 or later). Analyzing picked items there opens a conversation with the request already typed in; you press send.
- Bundles the local Gecho Bridge (`server/server.cjs`) and starts it when needed. Only the Gecho Chrome extension has to be installed.

## Install

DSH cannot install a subdirectory of a Git repository, so install from a local checkout with an absolute path, then restart the profile:

```sh
dsh plugin --profile web add /path/to/gecho-bridge/plugins/dsh-gecho
```

## Develop

`server/` and `skills/` are generated: run `npm run build:mcp-app-plugin` in the gecho-bridge repo after changing the MCP server, the Bridge, the workbench page or `plugins/gecho/skills`.
