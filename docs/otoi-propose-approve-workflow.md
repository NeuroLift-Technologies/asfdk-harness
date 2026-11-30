# OTOI "Propose & Approve" Workflow — Worker Edge

```json
{
  "artifact_metadata": {
    "document_type": "Spec",
    "document_id": "NLT-SPEC-2026-001",
    "timestamp": "2026-11-28T15:30:00Z",
    "version": "v1.0.0",
    "version_notes": "Initial implementation spec for the Propose & Approve OTOI update workflow.",
    "status": "Implemented — pending Joshua's commit/PR and D1 provisioning",
    "classification": "Internal",
    "entity": "NeuroLift Technologies, LLC — asfdk-harness (Solidarity Framework)",
    "human_collaborator": "Joshua W. Dorsey, Sr.",
    "agent_lineage": [
      { "name": "Gemini 1.5 Pro", "role": "Handoff compilation and architectural translation" },
      { "name": "Cline", "role": "Implementation" }
    ],
    "related_documents": ["NLT-ADR-2026-001", "NLT-HND-2026-003"]
  }
}
```

## Purpose

Lets any generative AI assistant propose additions to the OTOI ecosystem (charter agents, capabilities, settings) with zero-friction UX, while ADR-001 Decision R8 holds absolutely: **agents can never write governance**. Proposals stage into a queue; a human `[Approve]` executes the write.

## Architecture

- **Active charter store:** `GOVERNANCE` KV namespace, key `"otoi"` (unchanged — updatable without redeploy).
- **Staging queue + audit ledger:** D1 database `toi_otoi_registry` (binding `DB`), Migration `migrations/0001_otoi_update_registry.sql`:
  - `otoi_update_requests`: `id, status ('pending'|'approved'|'rejected'), proposed_by, proposal_json, charter_after_json, baseline_revision, created_at, decided_at, decided_by, published_at`
  - `otoi_charter_ledger`: `seq, request_id, version, charter_json, applied_at`
  - `otoi_active_state`: singleton (`'otoi'`) tracker of the committed charter revision (`revision` = SHA-256 of the normalized charter JSON). Seeded by the first proposal (`ON CONFLICT DO NOTHING`), advanced inside the atomic approval batch.
- **MCP tool:** `asfdk_propose_otoi_update` — registered ONLY on the Worker edge (`createMcpServer(harness, workerTools)`), never on local stdio/HTTP.
- **Human gate (REST, behind the bearer-token gate as `/mcp`):**
  - `GET /governance/otoi/proposals` — list staged proposals
  - `GET /governance/otoi/proposals/{id}` — proposal status
  - `POST /governance/otoi/proposals/{id}/approve` — body `{"confirmation": "[Approve]", "decided_by": "..."}` REQUIRED
  - `POST /governance/otoi/proposals/{id}/reject` — body `{"confirmation": "[Reject]"}`
- **Commit:** on `[Approve]`, a single D1 `batch()` (one transaction) atomically claims the pending proposal (`pending→approved`, only while its `baseline_revision` still matches `otoi_active_state.revision` — stale snapshots lose the claim), appends the ledger row guarded on the claim, and advances the tracked revision. The charter is then published to KV `"otoi"` and `published_at` is set. If the KV publish fails, the proposal remains `approved` with `published_at` unset — a recoverable state: re-running the same approve republishes the already-approved payload idempotently (no second decision, no duplicate ledger row). On success the memoized MCP harness cache is dropped (this isolate), and every other isolate converges via bounded revalidation (60s TTL + KV content comparison in `getMcpHarness`).

## Fail-closed properties (tested in `test/otoi-updates.test.ts`)

1. Proposing never writes KV — staging only.
2. Validation (`otoi.parseCharter` via the SDK) runs BEFORE staging and again at decision time (tamper defense).
3. Approval requires the human-held bearer token AND the literal `"[Approve]"` string.
4. No baseline charter (KV + secret both absent) → proposal refused.
5. Already-decided or unknown proposals cannot be decided twice.
6. Stale proposals (active charter changed since staging) are refused — the baseline revision check rides inside the atomic claim; the proposal stays pending until rebuilt and re-reviewed.
7. The pending→decided UPDATE is the atomic claim: a lost claim (concurrent decision) records no ledger row and publishes nothing; the reject path checks its claim too.
8. A failed KV publication leaves the proposal recoverable (`approved`, `published_at` unset); the same approve call retries publication without duplicating the decision or ledger entry, and refuses to republish if a newer charter revision committed in the meantime.

## Runbook (Joshua — human sign-off required to deploy)

1. `npx wrangler d1 create toi_otoi_registry` → paste the `database_id` into `wrangler.jsonc` (replacing `REPLACE_WITH_TOI_OTOI_REGISTRY_DATABASE_ID`).
2. `npx wrangler d1 migrations apply toi_otoi_registry --remote` (use `npx wrangler types` afterward to regenerate `worker-configuration.d.ts`).
3. Commit via PR: `[AGENT] feat(governance): OTOI propose & approve workflow (NLT-HND-2026-003/004)`.
4. `npx wrangler deploy` — only with explicit human sign-off (guardrail).
