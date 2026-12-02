# Escalation record (mitigated) — local node_modules corruption pattern on the dev machine

**Date:** 2026-11-28
**Agent / session:** Cline, session 2026-11-28-cline-otoi-propose-approve
**Branch:** cline/otoi-propose-approve-workflow (PR #49)
**OTOI:** ORG-DEV-OTOI-1.0.4
**Status:** Mitigated via targeted local repairs; root cause open — recommends machine-wide reconciliation after the Wave-1 dependency PR.

## Why this is an escalation
Agents building on this machine operated against a partially corrupt dependency tree; checks produced contradictory results (lockfile-based tools versus installed tree) and required environment surgery agents should not normally perform. Joshua directed the vulnerability review that surfaced the systemic picture.

## Evidence (all from 2026-11-28)
- `package-lock.json` pins `@neurolift-technologies/asfdk` 0.2.2; the installed tree held 0.2.4 (breaks the lockfile-consistency unit test on this machine only).
- `node_modules/@earendil-works/pi-coding-agent/node_modules/typebox/build/index.mjs` missing → `test/extension-load.test.ts` ERR_MODULE_NOT_FOUND.
- `ai@6.0.211` shipped `package.json` declaring `types: ./dist/index.d.ts` while the file was absent (TS7016 + implicit-any cascade into `agents/asfdk-governance/agent.ts`).
- `workers-ai-provider@3.2.1` missing its declared `dist/index.d.mts`.
- `vfile`'s `lib/index.d.ts` truncated mid-comment (374 lines → TS1010 parse abort).

## Actions taken (node_modules only; no manifest writes)
`npm install ai workers-ai-provider --no-save --no-package-lock --legacy-peer-deps` plus a targeted delete/reinstall for `workers-ai-provider` and `vfile`. After repairs: `npm run cf:check` green; the full suite returned to 104 tests / 101 pass with the same 3 machine-specific failures (asfdk drift persists until the lockfile refresh lands; Windows-only escaping assertion; see PR #49 Tests section).

## Recommendation
After the Wave-1 dependency PR merges (re-syncs the lockfile to current in-range patched versions), run a clean `npm ci --legacy-peer-deps` on every machine using this repo — the unflagged `npm ci` still fails on the `agents@0.20.1` ↔ `@cloudflare/codemode` peer conflict if Wave-1 lands before THREAD-011, so the `--legacy-peer-deps` flag is the interim step until that peer knot is resolved (THREAD-011) and strict resolution works again.

**ASFDK tarball prerequisite:** this PR's current `package-lock.json` resolves `@neurolift-technologies/asfdk` to `file:../wt-asfdk-provenance/packages/asfdk/neurolift-technologies-asfdk-0.2.2.tgz`. Before `npm ci`, provision that sibling checkout and exact tarball (or restore the lockfile to a registry resolution). A fresh npm cache alone cannot supply the local file. If Wave-1 replaces this `file:` entry with a registry tarball and integrity hash, the sibling-checkout prerequisite no longer applies.

## Outcome
Environment repaired far enough to honestly validate PR #49; systemic drift remains open and tracked via the dependency wave.
