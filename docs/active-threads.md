# Active Threads — NeuroLift-Technologies/asfdk-harness

> This file tracks active work threads. Agents must read this at session start and update it during and at the end of each session.

**Last updated:** 2026-11-04T20:55:00Z

---

## Active Threads

### THREAD-015 — Harden policy.ts guardrail gaps; read protocol files once; redact protocol paths
| Field | Value |
|---|---|
| **Thread ID** | THREAD-015 |
| **Status** | 🟡 In Progress (draft PR) |
| **Started** | 2026-11-04 |
| **Owner** | Claude Code (owner-directed from nlt-pi) |
| **Branch** | `ccr-0d5033af-1rkbla` |
| **Task** | Fix gaps found while vendoring the harness into nlt-pi: policy.ts allowed `rm -fr ~`, `rm -rf -- /etc`, `rm -r -f /`, `rm --recursive --force ~`, `cat .en?`, `cat .e*`; protocols.ts access()+readFile() file race (CodeQL js/file-system-race); asfdk_protocol_status returned unredacted absolute paths. |
| **Scope** | `src/policy.ts`, `src/protocols.ts`, `src/tools.ts`, tests, `docs/agent-log/*`, `docs/escalations/*`, this file |
| **Blockers** | 3 unit tests fail on the unmodified base in the cloud environment (not investigated); `npm ci` fails on main because package-lock.json references a local tarball path. |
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
| **Status** | 🟡 In Progress |
| **Started** | 2026-09-18 |
| **Owner** | opencode-big-pickle |
| **Branch** | `feat/universal-installer` |
| **Task** | Make ASFDK installable into any agent runtime with one command; ship the corrected opencode/kilo plugins (SDK >= 1.18 API). |
| **Scope** | `scripts/install.mjs` (new), `INSTALL.md` (new), `opencode-plugin/` (new canonical plugin sources: `asfdk-deploy.ts`, `a2a-task-watch.ts`, `index.ts`, `package.json`, `README.md`), `kilo-plugin/` (mirror — `asfdk-deploy.ts` `chat.message` → `output.parts` fix, `index.ts` mirror, `README.md`), `package.json` (`install:runtimes` script), `docs/agent-log/`, this file |
| **Blockers** | None. Other-runtime (kilo/hermes/openclaw/zed/pi) adapters are best-effort — their config formats aren't fully specified in-repo; opencode is the only locally verifiable runtime. |
| **Related PR** | TBD from `feat/universal-installer` |
| **Notes** | Installer: no external deps, Node 20+, cross-platform; opencode/kilo fully automated (config-dir deps via npm, plugin file copy, MCP `asfdk-governance` local stdio → `dist/mcp-server.js`, timeout 180000, env TOI/OTOI paths, config backup + merge, raw `initialize` handshake verification); hermes/openclaw/zed/pi print documented commands when CLIs absent. Plugin refresh: canonical sources now live in `opencode-plugin/`, `kilo-plugin/` mirrors them (manual-sync policy, READMEs added). Includes hard-won opencode lessons (timeouts, Defender exclusions, LSP trim, no-esbuild-zod-v4, output.parts) in INSTALL.md Troubleshooting. Prior MCP connection work (asfdk-governance live in opencode) completed in an earlier session. |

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

---

### THREAD-010 — OTOI Propose & Approve workflow (Worker edge) + A2A card path redaction

| Field | Value |
|---|---|
| **Thread ID** | THREAD-010 |
| **Status** | 🟡 In Progress — implementation complete and validated in the working tree; awaiting Joshua's commit/PR, D1 provisioning, and deploy sign-off |
| **Started** | 2026-11-28 |
| **Owner** | Cline (executive handoff NLT-HND-2026-003 from Gemini 1.5 Pro; Joshua-directed) |
| **Branch** | `main` (local working tree only — no commits per PR-only guardrail) |
| **Task** | 1) Fix raw-SDK A2A Agent Card path redaction (governance.toiPath/otoiPath, metadata.cwd, path-like diagnostics) — done. 2) Implement `asfdk_propose_otoi_update` MCP tool (Worker-only registration), D1 `toi_otoi_registry` staging queue + audit ledger, human `[Approve]`/`[Reject]` REST gate, KV commit + harness-cache invalidation, per ADR-001 Decision R8. |
| **Scope** | `src/redact.ts` (new), `src/a2a.ts`, `src/harness.ts`, `test/harness.test.ts`, `README.md`, `src/mcp-server.ts`, `src/server.ts`, `src/governance/otoi-updates.ts` (new), `migrations/0001_otoi_update_registry.sql` (new), `migrations/`, `wrangler.jsonc`, `tsconfig.workers.json`, `test/otoi-updates.test.ts` (new), `docs/otoi-propose-approve-workflow.md` (new), agent-log records, this file |
| **Overlap scan** | THREAD-002 (MCP ownership) normally fences `src/mcp-server.ts`; entry into that file was authorized by executive handoff NLT-HND-2026-003 + Joshua's in-session direction ("proceed with this handoff") and is additive: one new tool registered only when a Worker-edge handler is supplied. THREAD-009 (C5 provenance) files untouched. Escalate-list (`governance/*`, `authority/`, `policy.ts`, `ASFDK_TOOL_SKILLS`, `src/cli.ts`) respected except the authorized new governance module. |
| **Blockers** | D1 database `toi_otoi_registry` not provisioned — `wrangler.jsonc` `database_id` is a placeholder until Joshua runs `npx wrangler d1 create toi_otoi_registry`. Runbook in `docs/otoi-propose-approve-workflow.md`. |
| **Related PR** | TBD — Joshua reviews and opens |
| **Notes** | Fail-closed per R8, verified by 8 new tests (test/otoi-updates.test.ts): staging never writes the active GOVERNANCE KV charter; approval requires the human-held bearer token AND the literal `[Approve]` string; commit lands audit ledger + queue state atomically via D1 batch() before the KV write; double-decide refused; reject leaves KV untouched; charter validated via `otoi.parseCharter` at stage AND commit time. Validation: `npm run check` ✅, `cf:check` ✅ (after TS2688 fix — installed `@cloudflare/workers-types` no longer ships root types; runtime globals come from regenerated `worker-configuration.d.ts`), `cf:typegen` ✅ (DB binding present), full suite 104 tests / 101 pass / 3 pre-existing environmental failures (asfdk 0.2.4 vs lockfile 0.2.2; broken nested typebox install breaking extension-load; Windows-only `text.includes(process.cwd())` escaping assertion). Repaired corrupted node_modules locally (`ai`, `workers-ai-provider`, `vfile` — missing/truncated declaration files) with `--no-save --no-package-lock`. asfdk_update_preferences returned TOI validation `valid:false` (`A .toi document must be a JSON object`) for a nested OTOI payload — seam bug escalated; `.otoi` file left untouched pending explicit authorization. nlt-pi mirror intentionally not hand-edited (vendored: re-sync from upstream after commit). |
