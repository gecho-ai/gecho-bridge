# dsh-gecho

DeepSeek Harness bundle for Gecho: search TikTok through your own browser.

- Spawns the bundled Gecho MCP server over stdio (`server/mcp-app.cjs`, self-contained) via `@deepseek-ai/dsh-mcp-client`; tools appear as `mcp__gecho__<tool>` (`open_gecho`, `gecho_tiktok_search`, `gecho_tiktok_insight`, `gecho_insight_status`).
- Tools only: DSH does not render MCP App UIs.
- Requires the local Gecho Bridge and the Gecho Chrome extension.

`server/` is generated: run `npm run build:mcp-app-plugin` in the gecho-bridge repo after changing `mcp-app/`.
