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
  - `otoi_charter_ledger`: `seq, request_id (UNIQUE), version, charter_json, applied_at`
  - `otoi_active_state`: singleton (`'otoi'`) tracker of the committed charter revision (`revision` = SHA-256 of the normalized charter JSON). Seeded by the first proposal (`ON CONFLICT DO NOTHING`), reconciled to the live charter under the publication lease for a fresh proposal, and advanced inside the atomic approval batch.
  - `otoi_publication_lease`: singleton cross-isolate lease held from the live-baseline check through KV publication and D1 finalization. It has no automatic expiry or same-owner reentry: ordinary failures release it for retry, while other invocations fail closed rather than allowing a delayed KV put to overwrite a newer charter. A genuinely interrupted lease requires the human reconciliation step below.
- **MCP tool:** `asfdk_propose_otoi_update` — registered ONLY on the Worker edge (`createMcpServer(harness, workerTools)`), never on local stdio/HTTP.
- **Human gate (REST, behind the bearer-token gate as `/mcp`):**
  - `GET /governance/otoi/proposals` — list staged proposals
  - `GET /governance/otoi/proposals/{id}` — proposal status
  - `POST /governance/otoi/proposals/{id}/approve` — body `{"confirmation": "[Approve]", "decided_by": "..."}` REQUIRED
  - `POST /governance/otoi/proposals/{id}/reject` — body `{"confirmation": "[Reject]"}`
- **Commit:** on `[Approve]`, the proposal first acquires the singleton D1 publication lease. While holding it, approval verifies that the live KV charter still matches `baseline_revision`, reconciles `otoi_active_state` for a fresh proposal when no older recovery is pending, then uses one D1 `batch()` to claim `pending→approved`, append at most one ledger row (`UNIQUE(request_id)`), and advance the tracked revision. KV publication and `published_at` finalization complete before the lease is released. A competing approval fails closed instead of overtaking an in-flight write. If KV publication fails, the proposal remains `approved` with `published_at` unset and the same approve call retries under the same lease. If KV succeeds but finalization fails, the route invalidates its local harness and returns a specific retry error. On success the memoized MCP harness cache is dropped; every other isolate converges via bounded revalidation (60s TTL + KV content comparison, with concurrent requests sharing one in-flight refresh).

## Fail-closed properties (tested in `test/otoi-updates.test.ts`)

1. Proposing never writes KV — staging only.
2. Validation (`otoi.parseCharter` via the SDK) runs BEFORE staging and again at decision time (tamper defense).
3. Approval requires the human-held bearer token AND the literal `"[Approve]"` string.
4. No baseline charter (KV + secret both absent) → proposal refused.
5. Already-decided or unknown proposals cannot be decided twice.
6. Stale proposals are refused against both the live KV charter and the D1 tracked revision — including direct KV edits made after staging; the proposal stays pending until rebuilt and re-reviewed.
7. The pending→decided UPDATE is the atomic claim: a lost claim records no ledger row and publishes nothing; the reject path checks its claim too, and `UNIQUE(request_id)` prevents duplicate ledger rows from same-tuple concurrent batches.
8. Initial and recovery publication share one non-expiring cross-isolate lease. A delayed initial or retry KV put cannot overwrite a newer approval; current-revision recovery remains possible, and a newer approval can proceed after the older write finishes.
9. A failed KV publication leaves the proposal recoverable (`approved`, `published_at` unset) without duplicating its decision or ledger entry. A post-KV D1 finalization failure produces a distinct retry error and invalidates the local harness because the active KV charter already changed.
10. Unless raw governance exposure is enabled, the MCP proposal response contains the proposed agent changes and approval instructions but omits the full `proposed_charter` snapshot.

## Runbook (Joshua — human sign-off required to deploy)

1. ~~Create the D1 database and set its `database_id` in `wrangler.jsonc`.~~ Done 2026-12-25: the existing `toi_otoi_registry` database (`13193339-05ba-4225-b9cb-fe9b470c71ca`) is used.
2. `npx wrangler d1 migrations apply toi_otoi_registry --remote` for each new migration (use `npx wrangler types` afterward to regenerate `worker-configuration.d.ts`). `0001_otoi_update_registry.sql` was applied 2026-12-25 and is recorded in `d1_migrations`.
3. **Interrupted-lease recovery (only when needed):** first confirm the owning Worker invocation has ended; never clear a lease while its KV put may still be in flight. Inspect with `npx wrangler d1 execute toi_otoi_registry --remote --command "SELECT * FROM otoi_publication_lease"`. After confirming interruption, delete only the stale singleton row (`DELETE FROM otoi_publication_lease WHERE id = 'otoi' AND owner = '<proposal-id>'`). Retry the same approval when its row is `pending` or `approved` with `published_at IS NULL`; if `published_at` is already set, no retry is needed. There is deliberately no automatic lease expiry.
4. Commit via PR: `[AGENT] feat(governance): OTOI propose & approve workflow (NLT-HND-2026-003/004)`.
5. `npx wrangler deploy` — only with explicit human sign-off (guardrail).
