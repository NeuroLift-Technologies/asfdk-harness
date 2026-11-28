# Escalation record (open) — asfdk_update_preferences TOI validation rejects an OTOI charter payload

**Date:** 2026-11-28
**Agent / session:** Cline, session 2026-11-28-cline-otoi-propose-approve
**Branch:** cline/otoi-propose-approve-workflow (PR #49)
**OTOI:** ORG-DEV-OTOI-1.0.4
**Status:** Open — escalated to Joshua W. Dorsey, Sr.; routed around, no fix applied.

## Why this is an escalation
Joshua directed the `.otoi` agents-charter amendment to go through `asfdk_update_preferences` (the governed TOI/OTOI preference seam). The seam could not validate the payload, and the tool contract mandates presenting the validated result rather than retrying in-session.

## What happened (repro)
1. First call (OTOI-shaped object without a TOI envelope) returned:
   `TOI validation failed: $toi expected string; $tier must be personal|community|project; identity expected object`.
2. Second call added a conformant TOI envelope (`$toi: 1.0.0`, `$tier: personal`, `identity.author`). The interaction succeeded (`responseType: preference_update`) but embedded `toiValidation.valid: false` with `PARSE: "A .toi document must be a JSON object"` — indicating the foundation's updatePreferences path parses the preferences as a JSON-string `.toi` document while the MCP input schema delivers an object record.

## Impact
The governed seam cannot currently persist structured OTOI amendments (e.g. adding agent `cline` to the charter). No charter mutation occurred (`.otoi` untouched), preserving the read-only governance posture (ADR-001 Decision R8).

## Routing / workaround
- The charter amendment is re-routed through the OTOI Propose & Approve workflow (D1/KV) introduced in PR #49, which gives every ecosystem change a human approval gate rather than a direct file/seam write.
- Suggested fix path for the seam: align the MCP tool input with the foundation's updatePreferences validation (JSON-string vs object record), guarded by a TOI-schema roundtrip unit test. Not fixed by this session — MCP implementation is THREAD-002 territory per src/CLAUDE.md.

## Outcome
Escalated; repro payload and results preserved in `docs/agent-log/registrations/2026-11-28-cline-a2a-card-redaction-otoi.json` and the session handoff (NLT-HND-2026-004).
