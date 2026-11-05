# HealthTracker

Live, game-style health tracker: calories, protein, water, sleep, runs, lifting, stretching, vitamins and weight, organised into goals (main quests) with rewards. XP, streaks and achievements carry across goals.

Hosted on Cloudflare Pages with a D1 database (binding `DB`). No build step; the repo root is the output directory.

- `index.html`, `style.css`, `app.js` – the page. It reads `/api/data`, refreshes every 30 seconds and celebrates new unlocks.
- `functions/api/data.js` – `GET /api/data`, public, read-only.
- `functions/api/setup.js` – `POST /api/setup {token}`, sets the write token once.
- `functions/mcp/[token].js` – remote MCP server at `/mcp/<token>` (Streamable HTTP). Tools: `log_food`, `log_foods`, `edit_food`, `delete_food`, `update_day`, `get_day`, `get_history`, `get_progress`, `get_goals`, `create_goal`, `update_goal`, `set_targets`.
- `lib/store.js` – schema (foods, days, goals), migrations and the logic behind the tools.
- `lib/stats.js` – the game layer: day scores and S–D ranks, XP and levels, streaks, achievements, goal progress.

The token is secret: anyone with the MCP URL can write to the log. It is either the `MCP_TOKEN` secret set in the Cloudflare project (Settings → Variables and secrets), or the one set once through `/api/setup`, of which only a SHA-256 hash is stored.
