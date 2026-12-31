# dsh-gecho

DeepSeek Harness bundle for Gecho: collect TikTok, X, Amazon and more through your own browser.

- Spawns the bundled Gecho MCP server over stdio (`server/mcp-app.cjs`, self-contained) via `@deepseek-ai/dsh-mcp-client`; tools appear as `mcp__gecho__<tool>` (`open_gecho`, `tiktok_search`, `tiktok_insight`, `check_insight_status`, and the rest).
- Tools only: DSH does not render MCP App UIs.
- Bundles the local Gecho Bridge (`server/server.cjs`) and starts it when needed. Only the Gecho Chrome extension has to be installed.

`server/` is generated: run `npm run build:mcp-app-plugin` in the gecho-bridge repo after changing the MCP server, the Bridge or the workbench page.
