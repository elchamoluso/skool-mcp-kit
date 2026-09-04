# skool-mcp-kit (EN)

An **MCP server** + Claude Code **skill** to operate and analyze your **Skool** community with your own session: view the **meeting/events calendar**, read the feed and posts, inspect the community/classroom/members, search, and **post/comment** on your behalf (with confirmation). Mirrors the author's LinkedIn kit pattern. **Zero npm dependencies** (Node ≥ 18, global `fetch`).

> ⚠️ Skool has no public API — this uses its internal API via your authenticated session. It is against Skool's ToS; use it only with **your** account, at **human pace**, at your own risk. Not affiliated with Skool.

## Architecture

- **Reads (primary):** authenticated Next.js SSR routes `www.skool.com/_next/data/{buildId}/…json` (session cookies; `self` populated = authenticated). `buildId` is scraped live.
- **api2.skool.com:** member search, a post's comments, public metadata, and the **writes** (`POST /posts`, `POST /comments`).
- **Auth:** cookies `auth_token` (JWT, ~1yr) + `client_id` + `aws-waf-token` (~3 days, browser-minted). Stored in `~/.skool-mcp/session.json` (chmod 600), never committed.

## Install

```bash
git clone https://github.com/elchamoluso/skool-mcp-kit.git && cd skool-mcp-kit
bash install.sh
node bin/skool-session.js seed --from <storageState.json>   # or: node bin/skool-session.js login
node bin/skool-session.js status
#   or: node bin/skool-session.js refresh                    # re-seed from the logged-in browser profile, no window
# Restart Claude Code to load the MCP server.
```

## Tools (`mcp__skool__*`)

Reads: `skool_status`, `skool_community_info`, `skool_calendar`, `skool_event`, `skool_feed`, `skool_post`, `skool_members`, `skool_search`, `skool_classroom`.
Writes (⚠️ require `confirm:true`): `skool_create_post`, `skool_create_comment`.

Writes are gated in the server (`confirm:true`) plus the skill's guardrails: per-action confirmation, no bulk, conservative daily caps, human pacing, stop-on-checkpoint.

## Session expiry / WAF block

If `status` reports `token_valid:false`, or a read returns 403, run `node bin/skool-session.js login` — a real browser re-mints a fresh `aws-waf-token` and re-seeds `session.json`.

## Credits

Original code (MCP stdio plumbing modeled on `nt-mcp-server`). Skool internal-API knowledge documented from [`louiewoof2026/skool-mcp`](https://github.com/louiewoof2026/skool-mcp) (`API-DISCOVERY.md`), reimplemented without copying code. **MIT** licensed.
