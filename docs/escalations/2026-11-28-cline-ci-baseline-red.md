# Escalation record (open) — CI baseline red on main (push workflows + security analyzers)

**Date:** 2026-11-28
**Agent / session:** Cline, session 2026-11-28-cline-otoi-propose-approve
**Branch:** cline/otoi-propose-approve-workflow (PR #49)
**OTOI:** ORG-DEV-OTOI-1.0.4
**Status:** Open — requires Joshua's triage (owner of CI configuration).

## Why this is an escalation
Investigating PR #49's check results (after Joshua flagged the body for template compliance) surfaced that the repo's CI is red on `main` independent of any PR content. CI configuration is Joshua-owned and off-limits to agents per repository rules.

## Evidence (2026-11-28)
- `gh run list --branch main`: every recent "Push on main" workflow run concludes `failure`; the "Scheduled" dependabot run also failed at least once.
- PR #49 checks: CodeRabbit ✅, GitGuardian ✅; "Security Checks Analyze (javascript-typescript)", "Analyze (python)", "Analyze (rust)" all FAIL — identical to the main baseline. No Actions runs execute against the PR branch; these are GitHub-side CodeQL default-setup check-runs configured with a language matrix (python/rust) this JS/TS-only repository cannot satisfy.
- Dependabot's automation is mostly stalled: for 92 open alerts there is a single open remediation PR (#35, ip-address → 10.7.2 — below the current 10.7.3+ fix floor), consistent with the `agents@0.20.1` ↔ `@cloudflare/codemode` peer conflict that makes strict npm resolution ERESOLVE.

## Impact
- Red-on-main masks real regressions: agent PRs inherit failing checks they did not cause, weakening merge signals.
- Security update automation cannot make progress on its own, while the production chain carries a critical alert (proxy-addr) and 12 highs.

## Recommendation
1. Triage the "Push on main" failure from a recent run log (owner action; agents cannot modify CI).
2. Reconfigure the CodeQL default-setup language matrix (keep javascript-typescript; remove python/rust) and confirm it completes on main.
3. Land the Wave-1 dependency refresh PR (clears the critical + ~2/3 of alerts) and schedule THREAD-011 (agents major bump) to un-block strict resolution and Dependabot.

## Outcome
Pending owner triage. PR #49 documents the identical-on-main status so its red analyzers are not misread as regressions from this change.
