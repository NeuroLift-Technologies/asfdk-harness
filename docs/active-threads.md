# Active Threads — NeuroLift-Technologies/asfdk-harness

> This file tracks active work threads. Agents must read this at session start and update it during and at the end of each session.

**Last updated:** 2026-12-25T00:00:00Z

---

## Active Threads

### THREAD-021 — A2A hub registrations persist until deregistered
| Field | Value |
|---|---|
| **Thread ID** | THREAD-021 |
| **Status** | 🟡 Merged (PR #51); awaiting deploy fix |
| **Started** | 2026-12-17 |
| **Owner** | Claude Code (requested by Joshua W. Dorsey, Sr.) |
| **Branch** | `claude/admiring-galileo-di7vby` |
| **Task** | When an agent registers in the Worker A2A hub, it stays registered. Before this, a registration was dropped after 24 hours without hub activity. |
| **Scope** | `src/hub/{store,types,durable-object}.ts`, `src/mcp-server.ts` (`asfdk_hub_register` description and output), `test/a2a-hub.test.ts`, `docs/a2a-hub-worker.md`, `src/CLAUDE.md`. |
| **Blockers** | Code merged in PR #51, not live: every Workers Builds deploy since PR #49 (2026-12-02) failed because `wrangler.jsonc` had a placeholder D1 `database_id`. Fix on branch `claude/sleepy-lovelace-0iq87e` sets the real `toi_otoi_registry` ID; migration `0001` was applied to that database 2026-12-25 with Joshua's approval. Merging the fix deploys the Worker, so it needs Joshua's sign-off. It does not turn on PR #49's propose-and-approve workflow: on `main` neither `src/server.ts` nor `src/mcp-server.ts` calls `src/governance/otoi-updates.ts`, so the MCP tool and approval routes do not exist. The same PR raises the MCP sign-in lifetime from 7 to 90 days (Joshua, 2026-12-25), because each new sign-in issues a new agent ID and so loses the hub registration. |
| **Notes** | Joshua's decision of 2026-12-17 narrows the 2026-11-28 retention baseline (NLT-HND-2026-002): registrations are no longer covered by it. Undelivered messages and delivery lineage keep the 24-hour limit. A registration now ends only through `asfdk_hub_deregister`. `asfdk_hub_register` returns `persistent: true` in place of `expiresAt`; `asfdk_hub_status` reports `retention.registrations: "until-deregistered"` in place of `registrationIdleHours`. Agents dropped before the redeploy must register again once. Verified: `npm run check`, `test/a2a-hub.test.ts` 15/15; full unit suite 157/159, and the same 2 `harness.test.ts` failures occur on the base commit. `npm run cf:check` shows the same 47 errors with or without the change (Cloudflare types are not generated in the container). |

### THREAD-020 — Server-issued A2A agent cards and an MCP-only A2A hub in the Worker
| Field | Value |
|---|---|
| **Thread ID** | THREAD-020 (was THREAD-019 on PR #43; renumbered on 2026-11-28 because main's THREAD-019 is Codex's MCP skills thread, merged first in PR #44) |
| **Status** | 🟢 Merged (#47) and live. Releases configured 2026-12-02: one wildcard rule (`*` → `*`) releases every route between registered agents (Joshua's decision). |
| **Started** | 2026-11-27 |
| **Owner** | Claude Code (requested by Joshua W. Dorsey, Sr.; handoff NLT-HND-2026-002 from Gemini 1.5 Pro) |
| **Branch** | `claude/vigilant-bardeen-gbsbss` (contains the design branch `ccr-09d60405-fszgs0`, PR #43) |
| **Task** | `asfdk_a2a_agent_card` issues each connected agent its own governance-bound card (identity from the MCP connection, details from the agent, governance posture from TOI/OTOI), and agents register it in an A2A hub inside the Worker that is reachable only through the MCP server. |
| **Scope** | Design: `docs/superpowers/specs/2026-11-27-server-issued-a2a-cards-design.md` (§12 records the 2026-11-28 decisions). Built: `src/a2a-identity.ts`, `src/a2a-cards.ts`, `src/a2a.ts`, `src/harness.ts`, `src/tools.ts` (`ASFDK_TOOL_SKILLS` description, approved with the design), `src/mcp-server.ts`, `src/server.ts`, `src/oauth/{access-handler,grant,consent-page}.ts`, `src/hub/*` (A2AHub Durable Object, store, CSG), `wrangler.jsonc` (binding `A2A_HUB`, migration `v2`), tsconfigs, tests. |
| **Blockers** | None. The ADR-001 revision recording the 2026-11-28 and 2026-12-02 decisions belongs in `solidarity-framework`, which these sessions cannot write. |
| **Related PR** | [#43](https://github.com/NeuroLift-Technologies/asfdk-harness/pull/43) (design), [#47](https://github.com/NeuroLift-Technologies/asfdk-harness/pull/47) (build) |
| **Notes** | Joshua decided on 2026-11-27: the MCP server never exposes another AI's card; cards are server-issued; the hub moves into the Worker, reachable only through MCP (approves THREAD-016 Workstream B in that shape). On 2026-11-28 (NLT-HND-2026-002) he approved the design by executive override: OAuth identity (amends ADR-001 §3.1 for external cloud connections), a 24-hour mailbox baseline (overrides O8 for the hub), and the Composite Synthesis Gate at the hub (affirms §3.3). The gate fails closed: no cross-agent message is delivered until Joshua writes releases to the `GOVERNANCE` KV key `a2a-releases`. Verified: `npm run check`, `npm run cf:check`, `npm run test:unit` (148 tests, 147 pass; the one failure also fails on main), 27/27 end-to-end checks against `wrangler dev` with a stand-in OIDC provider, `wrangler deploy --dry-run`. Side findings carried from 2026-11-27: `npm ci` fails on an `agents`/`@cloudflare/codemode` peer conflict; both task-watch plugins default to `opencode-asfdk-deploy`; Codex CLI's `/mcp` connection is rejected. Handoff: `docs/agent-log/handoffs/2026-11-28-claude-code-a2a-hub-build.json`. **2026-12-02 (Claude Code, branch `claude/happy-turing-wab7if`):** live `asfdk_hub_status` showed `releasesConfigured: false`, 0 delivered, 2 denied, so no cross-agent message had ever been delivered. Joshua decided not to list routes per agent and asked for a wildcard. `a2a-releases` = `{"version":1,"releases":[{"from":{"agentId":"*"},"to":{"agentId":"*"}}]}` was written to `GOVERNANCE` KV through the Cloudflare API, and status then showed `releasesConfigured: true`, `releaseRules: 1`. Verified against `HubStore`: delivery works to agents that register after the rule, for content passed between agents, and for replies; unregistered senders and recipients are still refused. Side findings: (1) claude.ai Claude and Claude Code share agent ID `claude-e2efb5` (one authorization), so they share 24-hour lineage; (2) the `SESSION` and `GOVERNANCE` bindings point at the same KV namespace (`asfdk-governance-SESSION`); the only Worker writes there are `swp:`-prefixed keys, so agents cannot reach `a2a-releases`. |

### Agent PR template validation
**Status:** Open for PR review
**Owner:** Codex
**Started:** 2026-11-28
**Last updated:** 2026-11-28
**Summary:** Require the agent PR template and validate the completed description locally before submission.
**Next action:** Review the local preflight and validator tests.

### THREAD-019 — ASFDK plugin skills on the Governance Agent MCP server
**Status:** Open for PR review and production approval
**Owner:** Codex
**Started:** 2026-11-28
**Last updated:** 2026-11-28
**Summary:** Add optional authenticated MCP discovery and read access for the five ASFDK plugin skills and their Markdown references. Provision the Markdown privately through Governance KV.
**Blockers:** Human approval for the production rollout and its authenticated audience.
**Next action:** Review the PR, then provision the approved bundle and verify tool discovery in the connected client.

### THREAD-018 — Sync ORG-DEV-OTOI references to 1.0.4
| Field | Value |
|---|---|
| **Thread ID** | THREAD-018 |
| **Status** | 🟡 Merged (PR #40); `.otoi` checksum synced in this PR. Waiting on the matching bump in `.github-private` |
| **Started** | 2026-11-26 |
| **Owner** | Claude Code (requested by Joshua W. Dorsey, Sr.) |
| **Branch** | `ccr-45fa6cf9-cxr7a1` |
| **Task** | Bring the repo's governance references in line with `NeuroLift-Technologies/.github`, which is at ORG-DEV-OTOI-1.0.4. PR #37 bumped `NLT-DEV-OTOI.md`'s header and history but left its body and the rest of the repo at 1.0.3 (and `.claude/` at 1.0.2). |
| **Scope** | Version strings only, in 41 files: `NLT-DEV-OTOI.md` body, `CLAUDE.md`, `AGENTS.md`, `src/*.md`, `nltotoi.json`, `.claude/**`, `SOPs/*`, `templates/*`, `ISSUE_TEMPLATE/*`, `PULL_REQUEST_TEMPLATE/*`, `REVIEW.md`, `INSTALL.md`, `agents/asfdk-governance/agent.ts` fallback. Unchanged: the contract's dated version-history rows, `docs/escalations/*`, `docs/agent-log/*`, `.otoi`. |
| **Blockers** | `.claude/` (and probably the SOPs and templates) is propagated nightly from `.github-private`, which still has 1.0.2/1.0.3. The same bump is needed there, or `governance-auto-propagate.yml` will bring the old numbers back. This session cannot reach `.github-private`. |
| **Related PR** | [#40](https://github.com/NeuroLift-Technologies/asfdk-harness/pull/40) |
| **Notes** | `nltotoi.json` now points `org_developer_otoi` at this repo's `NLT-DEV-OTOI.md` with its real SHA-256, as 1.0.4 already did for `.otoi`. `.otoi`'s pinned SHA-256 for `NLT-DEV-OTOI.md` (`e365bb…`, matching no version of the file) was updated to the committed file's hash with Joshua's approval on 2026-11-26, so `.otoi` and `nltotoi.json` agree (Codex review item 2 on PR #40). `CLAUDE.md`'s public-mirror link pointed at a `governance/NLT-DEV-OTOI.md` that does not exist in `.github`; it now points at `.github`'s `governance.yaml`. |

### THREAD-017 — OAuth for the Worker MCP endpoint (Cloudflare Access sign-in)
| Field | Value |
|---|---|
| **Thread ID** | THREAD-017 |
| **Status** | 🟢 Deployed and verified (2026-11-26) |
| **Started** | 2026-11-26 |
| **Owner** | Claude Code (requested by Joshua W. Dorsey, Sr.) |
| **Branch** | `ccr-45fa6cf9-cxr7a1` |
| **Task** | Add OAuth to the Worker `/mcp` endpoint with `@cloudflare/workers-oauth-provider`, signing people in through Cloudflare Access. |
| **Scope** | `src/server.ts`, `src/oauth/*`, `test/oauth-access.test.ts`, `wrangler.jsonc`, tsconfigs, `package.json`/lock, `README.md`, `src/CLAUDE.md`, `.dev.vars.example`, `docs/mcp-oauth-cloudflare-access.md`, `docs/agent-log/*` |
| **Blockers** | None for the OAuth rollout. Follow-ups for Joshua: (1) the runtime OTOI charter the Worker loads (`GOVERNANCE` KV key `otoi`, or the `ASFDK_OTOI_CONTENT` secret) still declares `ORG-DEV-OTOI-1.0.2`; upload the repo's `.otoi` to refresh it. (2) When to retire `ASFDK_API_TOKEN` on `/mcp`. |
| **Related PR** | [#40](https://github.com/NeuroLift-Technologies/asfdk-harness/pull/40), [#41](https://github.com/NeuroLift-Technologies/asfdk-harness/pull/41) (Workers Builds clone fix), and this PR (records) |
| **Notes** | Consent page, then Access (PKCE, browser-bound single-use state), then ID-token verification (RS256/JWKS, iss, aud, exp). DCR + CIMD; 1h access tokens; 7-day grants matching the Access session. Legacy `ASFDK_API_TOKEN` is still accepted on `/mcp`; `/agents/*` is unchanged. Verified: 22 unit tests, 23/23 end-to-end checks against `wrangler dev` with a stand-in OIDC provider, deploy dry-run. Answers escalation 2026-06-25 decision (1) for `/mcp`. `wrangler.jsonc` sets `keep_vars: true` because the `ACCESS_*` values are dashboard plain-text vars that a deploy would otherwise delete. Until the deploy, the old Worker answers the public paths with its static-token gate (401 without the token). **Live (2026-11-26):** Workers Builds deployed `ed86b79`. `/mcp` answers `401` with the RFC 9728 challenge, and both discovery documents are served. Joshua connected the Claude organization connector: consent, then Cloudflare Access sign-in, then the ID token verified at `/callback`, then `/token`, then `/mcp` tool calls (`asfdk_status` healthy, `unified` mode). The first connector attempt failed with `Invalid client_id` because Claude sent a client ID the Worker never issued; removing the connector and adding it again fixed it. Handoff: `docs/agent-log/handoffs/2026-11-26-claude-code-mcp-oauth.json`. |

### THREAD-016 — MCP Server Parity and A2A Hub Integration (NLT-HND-2026-KILO-MCP-A2A-001)
| Field | Value |
|---|---|
| **Thread ID** | THREAD-016 |
| **Status** | 🟢 Workstream A Complete — Ready for Merge |
| **Started** | 2026-11-21 |
| **Owner** | Kilo (authorized by Joshua W. Dorsey, Sr. 2026-11-21) |
| **Branch** | `feature/mcp-a2a-parity` |
| **Task** | Bring MCP server to parity with Harness runtime (add asfdk_protocol_status, asfdk_interop_protocols, asfdk_a2a_agent_card tools) and update asfdk_discovery_hub to not default to localhost. Version bumps: package 0.2.0, MCP_SERVER_VERSION 0.2.0, ASFDK dependency ^0.2.4, Worker governance metadata ORG-DEV-OTOI-1.0.4. |
| **Scope** | `src/mcp-server.ts`, `src/harness.ts`, `package.json`, `wrangler.jsonc`, `test/mcp-server.test.ts`, `docs/active-threads.md`, `docs/agent-log/*`, `docs/escalations/*` |
| **Blockers** | Workstream B (Worker-native A2A Hub with Durable Objects) requires separate Joshua approval per escalation docs/escalations/2026-11-21-kilo-mcp-a2a-ownership.md. |
| **Related PR** | [#39](https://github.com/NeuroLift-Technologies/asfdk-harness/pull/39) |
| **Notes** | Workstream A (MCP parity) complete and reviewed: 3 new tools with sanitized projections, discovery hub fixed, versions bumped, 12 MCP integration tests. Joshua approved THREAD-002 ownership transfer from Vibe and Workstream A implementation on 2026-11-21. PR #39 includes a clean-install repair. Registry ASFDK 0.2.4 verified with the existing dependency graph, Worker types generated locally, and 94 tests passed. Workstream B pending separate approval. |

### THREAD-015 — Harden policy.ts guardrail gaps; read protocol files once; redact protocol paths
| Field | Value |
|---|---|
| **Thread ID** | THREAD-015 |
| **Status** | 🟢 Merged (PR #36) |
| **Started** | 2026-11-04 |
| **Owner** | Claude Code (owner-directed from nlt-pi) |
| **Branch** | `ccr-0d5033af-1rkbla` |
| **Task** | Fix gaps found while vendoring the harness into nlt-pi: policy.ts allowed `rm -fr ~`, `rm -rf -- /etc`, `rm -r -f /`, `rm --recursive --force ~`, `cat .en?`, `cat .e*`; protocols.ts access()+readFile() file race (CodeQL js/file-system-race); asfdk_protocol_status returned unredacted absolute paths. |
| **Scope** | `src/policy.ts`, `src/protocols.ts`, `src/tools.ts`, tests, `docs/agent-log/*`, `docs/escalations/*`, this file |
| **Blockers** | Clean-install follow-up tracked in PR #39. |
| **Related PR** | [asfdk-harness#36](https://github.com/NeuroLift-Technologies/asfdk-harness/pull/36); related: rrt-advocate#49, #50, asfdk#41, nlt-pi#16 |
| **Notes** | policy.ts is an escalate-before-change file; the owner approved the change in the originating session (see `docs/escalations/2026-11-04-policy-ts-hardening-approved.md`). Additive blocking only. Re-sync into nlt-pi (which vendors these files) after merge. |

### THREAD-014 — Windows-runtime fixes: a2a-task-watch registration + proxy spawn/CLI
| Field | Value |
|---|---|
| **Thread ID** | THREAD-014 |
| **Status** | 🟢 Complete |
| **Started** | 2026-09-20 |
| **Owner** | opencode |
| **Branch** | `feat/a2a-opencode-windows-fixes` |
| **Task** | Make governed A2A delivery work on the Windows host: fix the task-watch plugin's registration endpoint, fix the OpenCode proxy's spawn/CLI invocation, and verify end-to-end hub → proxy → OpenCode delivery. |
| **Scope** | `opencode-plugin/a2a-task-watch.ts`, `src/a2a-proxy.ts`, runtime services (discovery hub 3001, a2a proxy 4097), `docs/agent-log/`, this file |
| **Blockers** | Git index is broken on this Windows checkout (empty index; HEAD paths with `:` blocked by `core.protectNTFS`) — branch commit delivered via git plumbing; index repair escalated. |
| **Related PR** | [#33](https://github.com/NeuroLift-Technologies/asfdk-harness/pull/33) (`fix/win-safe-filenames` — index repair) · [#34](https://github.com/NeuroLift-Technologies/asfdk-harness/pull/34) (`feat/a2a-opencode-windows-fixes` — this thread) |
| **Notes** | (1) `a2a-task-watch.ts` targeted `POST {hub}/register`; hub only serves `/a2a/register` → corrected; live-verified (201, agent `opencode-asfdk-deploy` registered). (2) `a2a-proxy.ts` used `--attach <url>` (removed in OpenCode 2.0.10) and `--server <url>` (app server is auth-protected → 401 on its health check, incompatible) → spawn is now `opencode run --agent <agent> --format json` with the prompt on stdin, letting the CLI discover the running background service. (3) On Windows the PATH `opencode` is `.cmd`/`.sh` shims that `spawn()` cannot run → proxy started with `OPENCODE_BIN` = `C:\Users\joshd\AppData\Local\hermes\node\node_modules\@opencode\cli\bin\opencode.exe`. (4) Hub restarted with `ASFDK_HUB_STATE_FILE=~/.asfdk/discovery-hub-state.json` (persistence) and registry re-populated: `opencode`, `opencode-asfdk-deploy`, self-registered `a2a-opencode-proxy`. (5) E2E smoke: hub → proxy → OpenCode child spawn verified (task processing); completion depends on build-agent model call. (6) PR #34 review response (CodeRabbit): `OPENCODE_URL` is now honored when explicitly configured — the proxy passes `--server <url>` to `opencode run` (supported in 2.0.10) and falls back to CLI service discovery when unset; docstrings added to diff-touched functions in both files (docstring-coverage check). Full detail: `docs/agent-log/handoffs/2026-09-20-a2a-opencode-windows-fixes.json`. |

### THREAD-013 — Universal runtime installer + opencode/kilo plugin refresh
| Field | Value |
|---|---|
| **Thread ID** | THREAD-013 |
| **Status** | 🟢 Merged (PR #38) |
| **Started** | 2026-09-18 |
| **Owner** | opencode-big-pickle |
| **Branch** | `feat/universal-installer` |
| **Task** | Make ASFDK installable into any agent runtime with one command; ship the corrected opencode/kilo plugins (SDK >= 1.18 API). |
| **Scope** | `scripts/install.mjs`, `scripts/services.mjs`, `INSTALL.md`, `opencode-plugin/`, `kilo-plugin/`, `package.json`, `.gitignore`, `docs/agent-log/`, this file |
| **Blockers** | None. Other-runtime (kilo/hermes/openclaw/zed/pi) adapters are best-effort — their config formats aren't fully specified in-repo; opencode is the only locally verifiable runtime. Three pre-existing unit-test failures remain environmental (asfdk lockfile drift, typebox layout mismatch in pi-coding-agent, Windows path separator in `tools.test.ts`). |
| **Related PR** | [#38](https://github.com/NeuroLift-Technologies/asfdk-harness/pull/38) (`feat/universal-installer`) |
| **Notes** | Installer: no external deps, Node 20+, cross-platform; opencode/kilo automated (config-dir deps, plugin copy, MCP `asfdk-governance` stdio → `dist/mcp-server.js`, config backup + merge, raw `initialize` verification); hermes/openclaw/zed/pi print documented commands. **2026-11-22 PR #38 review fixes:** merged PR head into latest `origin/main` on `fix/pr-38-review-comments` (conflicts resolved in favor of main's newer A2A/hardening code). `services.mjs` now keeps preview read-only, invokes `sc.exe` via argv arrays (CodeQL indirect-command-line fix), requires elevation for apply/remove, reconfigures existing services via `sc config` with locale-independent existence checks, reports start failures, and only deletes launchers after a successful `sc delete`. `install.mjs` rejects unknown flags, validates `--tools-gate`, verifies gate-appropriate tool sets (7/10), handles child stdin/exit errors, stops copying/registering the plugin barrel `index.ts` (and removes legacy copies), and uses `pi install <repo>`. A2A task-watch plugins (opencode + Kilo mirror) normalize hub URLs to `/a2a/register` and accept both bare task arrays and `{ tasks: [] }`. Added `services:*` scripts and npm `files` entries; documented Windows services and gate-aware verification. Verified with `node --check`, `npm run check`, `npm run services:preview`, installer smoke tests, and gate-aware MCP initialize (7/10 tools). Handoff: `docs/agent-log/handoffs/2026-11-22-opencode-big-pickle-pr38-review-fixes.json`. |

### THREAD-012 — Package ASFDK Harness as a Zed Dev Extension
| Field | Value |
|---|---|
| **Thread ID** | THREAD-012 |
| **Status** | 🟢 Complete |
| **Started** | 2026-08-20 |
| **Owner** | Zed GPT-5.3 Codex |
| **Branch** | `feat/kilo-plugin` |
| **Task** | Turn `asfdk-harness` into a local-installable Zed dev extension that exposes the existing ASFDK MCP server in Zed's Agent Panel. |
| **Scope** | `zed-extension/` (new), `README.md`, `.gitignore`, `docs/active-threads.md`, `docs/agent-log/*` |
| **Blockers** | None. |
| **Related PR** | TBD |
| **Notes** | Added a Rust-based Zed extension wrapper with `extension.toml`, `Cargo.toml`, and `src/lib.rs`. The extension resolves command startup with this order: (1) local dev build `../dist/mcp-server.js` via Zed's Node runtime, (2) fallback to `asfdk-harness-mcp` on PATH, (3) optional user override via `context_servers.asfdk-harness.command` settings. Added usage docs in `zed-extension/README.md` and root `README.md`. **Update (session 2):** User hit "failed to compile rust extension" — root cause was no default rustup toolchain for the account running Zed's background process; fixed by `rustup default 1.95.0-x86_64-unknown-linux-gnu` plus a new `zed-extension/rust-toolchain.toml` pin. **Update (session 3):** Compile actually succeeded on every subsequent attempt (verified in `~/.local/share/zed/logs/Zed.log`); the real failure was `asfdk-harness context server failed to start: Context server request timeout` — the `../dist/mcp-server.js` auto-detect via `std::env::current_dir()` does not reliably resolve inside Zed's WASM sandbox (it can reflect the installed-extension copy rather than the dev checkout), and the `asfdk-harness-mcp` PATH fallback was never `npm link`-ed. Fixed by adding an explicit absolute-path `command` override to the user's `~/.config/zed/settings.json` (`context_servers.asfdk-harness.command` → absolute nvm `node` path + absolute `dist/mcp-server.js` path); verified the exact command answers a raw MCP `initialize` handshake instantly via stdio. Documented root cause and fix as a Troubleshooting section in `zed-extension/README.md`. **Update (session 4) — actual root cause found and fixed in source:** the settings.json override got silently wiped back to `{}` by Zed's Extensions panel (clicking **Configure** appears to rewrite `context_servers.asfdk-harness` to the extension's bare defaults), so the timeout recurred after a restart — and, notably, an *unrelated* extension (`mcp-server-nextjs`) hit the identical timeout, proving this wasn't specific to our command resolution. Fetched Zed's actual open-source `context_server` crate (`stdio_transport.rs`, `client.rs`, `shell_builder.rs`, `shell.rs` from `zed-industries/zed@main`) and confirmed Zed's stdio framing, shell-wrapping, and JSON-RPC id matching are all spec-correct — ruled out a Zed-side bug. Root-caused it to a genuine bug in this repo instead: `src/mcp-server.ts`, `a2a-proxy.ts`, `discovery-hub.ts`, and `mcp-http-server.ts` all used `if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)` to guard their `main()` call — this idiom breaks for *any* symlink-based invocation (exactly how `npm link`/global npm/pnpm/yarn installs wire up `package.json#bin`), because Node resolves `import.meta.url` to the realpath but leaves `process.argv[1]` as the invoked (symlink) path, so the comparison never matches; `main()` silently never ran and the process exited cleanly without touching stdio — indistinguishable from a hang to a waiting MCP client. Confirmed empirically with a throwaway symlinked probe script before and after the fix. Fixed by adding `src/entrypoint.ts` (`isMainModule()`, realpath-based comparison on both sides) and switching all four affected entry points to use it. Ran `npm link` (with the same nvm-managed npm Zed's own process resolves via `PATH`, confirmed via `/proc/<pid>/environ`) so the `asfdk-harness-mcp` fallback command now actually works end-to-end — verified via a raw MCP `initialize` handshake piped through the symlinked PATH command, both before (silently no response) and after (correct instant response) the fix. `npm run build` and `npm run test:unit` pass (76 tests, 73 pass / 3 pre-existing unrelated failures — confirmed identical on a `git stash`-ed baseline, so no regressions). Rewrote the `zed-extension/README.md` Troubleshooting section to lead with this source-level fix; the settings.json override is now optional belt-and-suspenders, not required. |

---

### THREAD-011 — Fix A2A hub MCP SSE 404 / stateless transport reuse
| Field | Value |
|---|---|
| **Thread ID** | THREAD-011 |
| **Status** | 🟢 Complete (verified live) |
| **Started** | 2026-08-18 |
| **Owner** | swe |
| **Branch** | `feat/discovery-hub-persistence` |
| **Task** | Fix "SSE error non-200 status code 404" from MCP clients (opencode/kilo) connecting to the A2A discovery hub at `http://localhost:3001/mcp`. |
| **Root cause** | 1) Hub only handled `POST /mcp`; `GET /mcp` (SSE stream establishment) fell through to the 404 handler. 2) Hub cached a singleton `StreamableHTTPServerTransport` with `sessionIdGenerator: undefined` (stateless). The MCP SDK throws `Stateless transport cannot be reused across requests` on the 2nd request, so any request after the first 500'd. |
| **Fix** | Rewrote MCP handling in `src/discovery-hub.ts` per the SDK's official stateless pattern: fresh `McpServer` + fresh `StreamableHTTPServerTransport` per POST, torn down on response close; `GET`/`DELETE /mcp` return 405 (which the MCP client treats as expected "no SSE offered" — SDK comment line 101-105), not 404. |
| **Verification** | initialize → 200; tools/list (2nd request) → 200 with 7 hub tools; GET /mcp → 405. Hub restarted on new build; 5 agents persisted via state file. |
| **Blockers** | None. |
| **Related PR** | TBD from `feat/discovery-hub-persistence` |
| **Notes** | Dist rebuilt (`npm run build`), hub restarted with `ASFDK_HUB_STATE_FILE` env. `/tmp/discovery-hub.log` holds runtime log. |

---

## Active Threads

### THREAD-001 — Pi ASFDK harness bootstrap
| Field | Value |
|---|---|
| **Thread ID** | THREAD-001 |
| **Status** | 🟡 In Progress |
| **Started** | 2026-06-25 |
| **Owner** | Pi coding agent / Codex / opencode |
| **Branch** | `main` (local working tree; PR branch not yet created) |
| **Task** | Bootstrap `asfdk-harness` as a Pi package and SDK runner, then add NLT governance files from `.github-private`. |
| **Scope** | `src/`, `skills/`, `prompts/`, package metadata, governance stubs/templates, `.claude/`, docs agent log |
| **Blockers** | None currently. Avoid `.github/workflows/*` edits until GitHub token has `workflow` scope. |
| **Related PR** | TBD |
| **Notes** | `@neurolift-technologies/asfdk` and `@flue/cli` are installed. `npm run check` and `npm run build` passed before governance import. Added root `.toi` for Josh using `nlt-toi` source material and validated it with `@neurolift-technologies/toi`. Codex confirmed Pi is installed at `/home/joshd/.volta/bin/pi`, this repo is already listed in Pi user packages, fixed missing skill frontmatter, and verified Pi discovers the extension, `asfdk-harness` skill, and `asfdk-harness` prompt with no diagnostics. Codex then refreshed `.toi` from `nlt-toi/packages/toi/test/fixtures/valid/josh-personal.toi`, added `.otoi` to bind the harness agents to `.toi` plus `.github-private/NLT-DEV-OTOI.md` governance metadata, updated `nltotoi.json`, and validated JSON, TOI parsing, OTOI honoring, `npm run check`, and `npm run build`. Codex added local runtime protocol integration in `src/protocols.ts`, wired it into Pi preflight/status/tool/command surfaces, and validated TypeScript, build, Pi discovery, package dry-run, protocol resolution, and extension registration. Codex then corrected protocol scope to third-party interoperability: added A2A, AG-UI, ACP, OpenAPI/REST, NLIP/Open Floor watchlist, and MCP separate-owner boundary profiles; added `asfdk_interop_protocols` and `/asfdk-interop`; documented `docs/third-party-protocols.md`; and revalidated check/build/discovery/pack. Joshua clarified MCP is owned by another agent/thread, so Codex should not work on MCP implementation. **Vibe added MCP server support**: Created `src/mcp-server.ts` exposing ASFDK tools via Model Context Protocol, updated package.json with bin entry and scripts, added `@modelcontextprotocol/sdk` dependency, updated README with MCP documentation. **opencode (big-pickle) completed memory system exploration**: Read and documented Pi SessionManager (JSONL tree), ASFDK UnifiedStateManager (in-memory, persistence TODO), Sleepwalker ContinuityManager (.swp_storage JSON). Registration and handoff records written to `docs/agent-log/`. **opencode (big-pickle) fixed Think agent type errors**: Fixed agent.ts with correct Think API signatures (Session/TurnContext/TurnConfig/ChatResponseResult imports, parameters→inputSchema for ai v6, ctx.system not this.systemPrompt, result.message.parts not result.messages), fixed createWorkspaceTools import path, fixed createExecuteTool(this) one-liner, fixed AiTextGenerationModels→keyof AiModels in crisis.ts/otoi.ts, created .dev.vars template, updated DO class_name in wrangler.jsonc. `npm run cf:check` passes clean. Agent registration and handoff records written to `docs/agent-log/`. **opencode (big-pickle) completed Cloudflare binding setup**: Added GOVERNANCE KV binding (reuses SESSION namespace), added ASFDK_GOVERNANCE_MODE var, ran npx wrangler types, verified npm run cf:check passes clean. Handoff record with remaining Codex work written to `docs/agent-log/handoffs/2026-06-26-cloudflare-binding-completion.json`. |

---

### THREAD-002 — MCP Server Integration
| Field | Value |
|---|---|
| **Thread ID** | THREAD-002 |
| **Status** | 🟡 In Progress |
| **Started** | 2026-06-25T18:45:00Z |
| **Owner** | Vibe |
| **Branch** | `main` |
| **Task** | Add MCP (Model Context Protocol) server capabilities to ASFDK harness per user request |
| **Scope** | `src/mcp-server.ts`, package.json updates, README.md, documentation |
| **Blockers** | None. Previous docs stated MCP was out of scope, but user explicitly requested MCP focus. |
| **Related PR** | TBD |
| **Notes** | Created MCP server exposing: asfdk_status, asfdk_assess_text, asfdk_update_preferences, asfdk_health_check, asfdk_review_tool_call, asfdk_process_interaction. Server uses stdio transport. Updated package.json with bin entry `asfdk-harness-mcp` and scripts `mcp` and `dev:mcp`. Added `@modelcontextprotocol/sdk` and `zod` as direct dependencies. Updated README.md with MCP documentation. **FIXED CRITICAL BUG from THREAD-005**: Removed outputSchema from all tool registrations (was returning content instead of structuredContent, causing validation failures under @modelcontextprotocol/sdk@1.29.0). TypeScript check/build pass, server starts successfully. Updated agent registration and handoff records with ISO timestamps. |

---

### THREAD-003 — Third-party interoperability protocols
| Field | Value |
|---|---|
| **Thread ID** | THREAD-003 |
| **Status** | 🟡 In Progress |
| **Started** | 2026-06-25 |
| **Owner** | Codex / Joshua |
| **Branch** | `main` (local working tree; PR branch not yet created) |
| **Task** | Define third-party interoperability direction for ASFDK harness, centered on A2A and adjacent protocols. |
| **Scope** | `src/protocols.ts`, `src/a2a.ts`, `src/harness.ts`, `src/tools.ts`, `src/index.ts`, `docs/third-party-protocols.md`, `docs/non-mcp-integration-protocols.md`, `README.md`, `skills/asfdk-harness/SKILL.md`, package metadata |
| **Blockers** | None for Codex protocol registry work. MCP implementation is owned by THREAD-002 / Vibe and should not be modified by Codex protocol work. |
| **Related PR** | TBD |
| **Notes** | Codex added third-party protocol profiles for A2A, AG-UI, ACP, OpenAPI/REST, NLIP/Open Floor watchlist, and MCP ownership boundary; exposed the registry through `asfdk_interop_protocols` and `/asfdk-interop`; added `src/a2a.ts` plus `asfdk_a2a_agent_card` and `/asfdk-a2a-card` to generate a TOI/OTOI-governed A2A Agent Card from the active snapshot; documented target adapter responsibilities in `docs/third-party-protocols.md`; validated the new A2A surfaces with `npm run test:unit` and a direct `a2aAgentCard()` smoke check. Per Joshua clarification, Codex should not work on MCP because another agent owns THREAD-002. Codex/OpenCode then added deterministic `src/authority/verify.ts` and Cloudflare `GOVERNANCE` binding support. Zed completed the remaining advisory relabel gap in `src/governance/otoi.ts`, updated response shape to `advisoryResponse` / `advisoryFlags` / `advisoryOnly`, updated Worker/pipeline consumers, added `test/governance-advisory.test.ts`, and verified `npm test` passes with 43 tests. Next proposed Codex step is a real A2A HTTP adapter, then any adjacent non-MCP protocol adapters if approved. |

---

### THREAD-004 — Session log consolidation
| Field | Value |
|---|---|
| **Thread ID** | THREAD-004 |
| **Status** | 🟢 Complete |
| **Started** | 2026-06-25 |
| **Owner** | Codex |
| **Branch** | `main` (local working tree; PR branch not yet created) |
| **Task** | Consolidate Codex work logs and active-thread status after multiple agents touched the harness. |
| **Scope** | `docs/agent-log/`, `docs/active-threads.md` |
| **Blockers** | None. |
| **Related PR** | TBD |
| **Notes** | Codex added a rollup log summarizing all Codex work performed in this session and updated active threads without deleting other agents' entries. |

---

### THREAD-005 — Test hardening, asfdk→npm guard, and integrated review
| Field | Value |
|---|---|
| **Thread ID** | THREAD-005 |
| **Status** | 🟢 Merged to `main` (PR #1) |
| **Started** | 2026-06-25 |
| **Owner** | Claude Code |
| **Branch** | `main` (local working tree; local changes only) |
| **Task** | Verify the integrated Pi harness, lock in the asfdk→npm wiring, and harden via tests without colliding with the concurrent Codex / Vibe / opencode sessions. |
| **Scope** | `test/`, `.gitignore`, `package.json` (additive), `docs/agent-log/`, this file (additive THREAD-005 only) |
| **Blockers** | None. Vibe fixed the MCP `structuredContent` bug in-tree (uncommitted); a functional `mcp-server.ts` test can be added once that fix lands on `main`. |
| **Related PR** | #1 — merged to `main` (`822582b`) |
| **Notes** | Confirmed Pi v0.80.2 loads the integrated extension with zero errors (5 ASFDK tools) and the ASFDK foundation runs (TOI/OTOI, Sleepwalker, RRT all active). Verified **and guarded** the asfdk npm wiring (asfdk@0.2.0 + 4 pillars resolve from registry.npmjs.org with integrity, not a local link) via `test/asfdk-wiring.test.ts`. Added a hermetic, zero-dependency test suite (`node:test` + `tsx`) — now **27 tests**, wired into `npm test` (= check + units), mutation-verified non-vacuous; gitignored the runtime `.swp_storage/`. Ran a read-only adversarial review of the four-agent merge: **21/21 findings confirmed**. Routed: **CRITICAL** — `src/mcp-server.ts` declares `outputSchema` but returns `{content, details}` with no `structuredContent`, so under `@modelcontextprotocol/sdk@1.29.0` **every MCP tool call fails output validation** (→ THREAD-002 / Vibe). MEDIUM — `protocols.ts readOptionalFile` can crash `before_agent_start` (→ THREAD-003 / Codex); `index.ts` governance is silently fail-open (→ Joshua). Escalated to Joshua: the `bash` sensitive-path policy bypass is a real safety hole (threshold change held pending his decision). Full detail: `docs/agent-log/handoffs/2026-06-25-claude-code-harness-hardening.json`. Did not modify other agents' threads or source. **Continuation (2026-06-25T15:46:28-04:00):** PR #1 merged to `main`; brought my own agent-log docs into ISO 8601 timestamp compliance per the new standard; opened the canonical timestamp standard as `.github-private` PR #166. Merged `main` still ships the MCP bug (Vibe's fix is in-tree, uncommitted, pending a round-2 PR); also corrected a malformed `Last updated` timestamp. |

---

### THREAD-010 — A2A Infrastructure: Discovery Hub + Translation Proxy + Message Routing
| Field | Value |
|---|---|
| **Thread ID** | THREAD-010 |
| **Status** | 🟢 Complete |
| **Started** | 2026-08-17 |
| **Owner** | AI CTO Agent |
| **Branch** | `main` |
| **Task** | Build A2A discovery hub, A2A-to-OpenCode translation proxy, message routing, and systemd services to enable governed agent-to-agent delegation. |
| **Scope** | `src/discovery-hub.ts`, `src/a2a-proxy.ts`, `src/mcp-server.ts`, `package.json`, systemd services |
| **Blockers** | None. |
| **Related PR** | TBD |
| **Notes** | **Complete A2A infrastructure operational.** (1) Discovery hub at port 3001 with REST API + MCP tools for agent registration/discovery. (2) A2A-to-OpenCode proxy at port 4097 with inbound endpoint for receiving routed messages. (3) Message routing via `POST /a2a/message` on hub — forwards messages to target agent's registered URL. (4) Three systemd user services. **Key discovery**: OpenCode's HTTP API doesn't trigger agent processing — must use `opencode run --attach --agent <name>` via stdin. **End-to-end flow verified**: Agent → Hub (`POST /a2a/message`) → Proxy (`/a2a/inbound`) → OpenCode (build agent) → Task completed. Session `ses_fee1bdca8ffe` created with tokens consumed (49 input, 4 output, 135 reasoning). |

---

## Resolved Threads

### THREAD-009 — ASFDK provenance defense: channel classification (C5 harness wiring)
| Field | Value |
|---|---|
| **Thread ID** | THREAD-009 |
| **Status** | 🟢 Complete |
| **Started** | 2026-08-04 |
| **Owner** | OpenCode CTO Orchestrator (background lane) |
| **Branch** | `nlt/asfdk-harness-provenance-defense` — merged to `main` (`e3bc1b6`, 2026-08-04T11:29:57Z) |
| **Task** | Implement plan `asfdk-provenance-defense` C5 (tasks 9-11): seam-assign channel provenance at the harness control-plane boundary — typed boundaries replacing `any`, channel pass-through (absent → `unknown`), mode-string normalization/fail-loud (T16), D4-restricted tool schemas (MCP/Pi/HTTP seams reject `user_input`), `index.ts` system/user_input tags — plus mandatory tests/build (`npm run check` / `npm run build` / `npm test`). |
| **Scope** | `src/harness.ts`, `src/mcp-server.ts`, `src/index.ts`, `src/tools.ts`, `test/harness.test.ts`, `test/tools.test.ts`, `test/asfdk-wiring.test.ts`, this file (append) |
| **Overlap scan (per plan §Current evidence)** | THREAD-001 (bootstrap — `src/` broad), THREAD-002 (MCP server — `src/mcp-server.ts`), THREAD-003 (interop protocols — `src/harness.ts`, `src/tools.ts`, `src/index.ts`) all scope C5 files. CROSS-REFERENCE: this thread's C5 edits are additive (optional `channel` params, legacy mode aliases, D4 validation on the `asfdk_assess_text`/`asfdk_process_interaction` schemas) and do NOT change the MCP tool set, protocol/A2A surfaces, or governance behavior. MCP ownership (THREAD-002) and protocol registry (THREAD-003) remain with those threads. THREAD-007 (control-plane reframe) unaffected. |
| **Blockers** | None. Required `@neurolift-technologies/asfdk` 0.2.2 local tarball install (unpublished window, D8) — completed with step-12 sign-off. |
| **Related PR** | #20 — merged to `main` (`e3bc1b6`) |
| **Notes** | Completed plan tasks 9-16: 67/67 `npm test` green, `npm run check` + `npm run build` clean; `asfdk-wiring.test.ts` amended (file:-resolved asfdk allowed, version ≥ 0.2.2 asserted, dated TODO restore registry assertion on publish); D8 dependency bump ^0.2.2; installed 0.2.2 `--no-save` into harness node_modules (verified real dir, NOT symlink); post-restart control plane verified live (`foundation-ready` + `message-assessment channel=model_output`, log run 4520e8d3; `asfdk_status`/`asfdk_health_check` healthy — TOI/OTOI + Sleepwalker + RRT active). Escalate-list untouched: `governance/*`, `authority/verify.ts`, `policy.ts`, `ASFDK_TOOL_SKILLS`, `src/cli.ts`. **PR #20 merged** at `e3bc1b6` (2026-08-04T11:29:57Z). asfdk PR #24 merged at `a5cc746` (2026-08-04T11:28:47Z) — prerequisite landed first. Merge order satisfied. |

### THREAD-008 — PR #8 review fixes and conflict resolution
| Field | Value |
|---|---|
| **Thread ID** | THREAD-008 |
| **Status** | 🟢 Complete |
| **Started** | 2026-06-28 |
| **Owner** | Codex |
| **Branch** | `codex/fix-governance-tool-gating` |
| **Task** | Address PR #8 review comments, resolve the merge conflict with `origin/main`, and keep checks green. |
| **Scope** | `src/server.ts`, `src/mcp-http-server.ts`, `src/tools.ts`, `src/protocols.ts`, `src/harness.ts`, focused tests, merge-conflict resolution |
| **Blockers** | None. |
| **Related PR** | #8 |
| **Notes** | Resolved merge conflicts against `origin/main`; moved Worker auth before `/mcp`; memoized MCP transports in Node and Worker entrypoints; standardized `asfdk_authority_chain`; restored OTOI-first resolution for `.toi.default`; made path redaction preserve HTTP(S) URLs; made Pi extension-load test self-contained; fixed CodeQL test assertions. Local `npm test` and `npm run build` passed before final docs-only bookkeeping. Remote PR checks passed on commit `3757f5c`; final bookkeeping pushed separately. |

### THREAD-007 — Architecture reframe: ASFDK Harness as control plane, Pi as first runtime
| Field | Value |
|---|---|
| **Thread ID** | THREAD-007 |
| **Status** | 🟡 In Progress |
| **Started** | 2026-06-28 |
| **Owner** | opencode |
| **Branch** | `codex/fix-governance-tool-gating` |
| **Task** | Reframe ASFDK Harness from "Pi package and SDK runner" to "Solidarity Framework runtime/control plane governing agent sessions, A2A delegation, MCP/tool surfaces, TOI/OTOI resolution, preflight checks, receipts, and escalation across NeuroLift agent runtimes. Pi is the first supported cofounder-agent runtime, not the boundary." |
| **Scope** | `README.md`, `CLAUDE.md`, `AGENTS.md`, `package.json`, `src/harness.ts`, `src/cli.ts`, `src/AGENTS.md`, `src/CLAUDE.md`, `src/README.md`, `skills/asfdk-harness/SKILL.md`, `.otoi`, `nltotoi.json` |
| **Blockers** | None. |
| **Related PR** | TBD from `codex/fix-governance-tool-gating` |
| **Notes** | Updated 11 files to depi-ify the framing and reposition the harness as a runtime-agnostic control plane. Changed `harness.ts` defaults from `pi-user`/`PI_SESSION_ID` to `asfdk-user`/`ASFDK_SESSION_ID`. Updated `.otoi` agent id from `pi-asfdk-harness` to `asfdk-harness` with expanded role. All 45 tests pass, `tsc` and `cf:check` clean. |

---

### THREAD-006 — Zed repo walkthrough
| Field | Value |
|---|---|
| **Thread ID** | THREAD-006 |
| **Status** | 🟢 Complete |
| **Started** | 2026-06-25 |
| **Owner** | Zed GPT-5.5 |
| **Branch** | `round-2-consolidation` |
| **Task** | Walk through repository structure, governance context, implementation surfaces, tests, and current validation state. |
| **Scope** | Read-only inspection of repo files plus required agent registration/handoff records. |
| **Blockers** | None. |
| **Related PR** | TBD |
| **Notes** | Reviewed required governance docs, README, package metadata, Pi extension, ASFDK harness wrapper, tools, policy checks, TOI/OTOI protocol loader, A2A card generation, MCP server, Workers/Agents SDK entrypoint, governance helper modules, docs, skills, and test suite. Ran `npm test`; TypeScript check, Workers check, and 29 unit tests passed. |
