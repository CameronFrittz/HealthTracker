# Thanksgiving Cut

Live progress page for the road to 162 lb by Thanksgiving: calories, protein, water, sleep, miles and weight.

Hosted on Cloudflare Pages with a D1 database (binding `DB`). No build step; the repo root is the output directory.

- `index.html`, `style.css`, `app.js` – the page. It reads `/api/data`, refreshes every 30 seconds and celebrates new unlocks.
- `functions/api/data.js` – `GET /api/data`, public, read-only.
- `functions/api/setup.js` – `POST /api/setup {token}`, sets the write token once.
- `functions/mcp/[token].js` – remote MCP server at `/mcp/<token>` (Streamable HTTP). Tools: `log_food`, `log_foods`, `edit_food`, `delete_food`, `update_day`, `get_day`, `get_history`, `get_progress`, `set_targets`.
- `lib/store.js` – schema, targets and the logic behind the tools.
- `lib/stats.js` – the game layer: day scores and S–D ranks, XP and levels, streaks, achievements.

The token is secret: anyone with the MCP URL can write to the log. It is either the `MCP_TOKEN` secret set in the Cloudflare project (Settings → Variables and secrets), or the one set once through `/api/setup`, of which only a SHA-256 hash is stored.
