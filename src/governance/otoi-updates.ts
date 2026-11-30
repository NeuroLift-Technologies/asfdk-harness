/**
 * OTOI "Propose & Approve" workflow — NLT-HND-2026-003 / ADR-001 Decision R8.
 *
 * Fail-closed charter authority model:
 * - Agents PROPOSE: proposals are staged in the D1 `toi_otoi_registry` queue
 *   together with a baseline revision (SHA-256 of the active charter they were
 *   built against).
 * - Only a human APPROVES via the gated REST endpoint with the explicit
 *   "[Approve]" confirmation (behind the human-held bearer token enforced in
 *   src/server.ts). Approval atomically claims the pending proposal (baseline
 *   match included, so stale snapshots are refused), writes the audit ledger row
 *   only when the claim lands, then publishes the charter to the active
 *   GOVERNANCE KV registry (key "otoi") and marks `published_at`.
 * - A failed KV publication leaves the proposal `approved` with `published_at`
 *   unset — a recoverable state: re-running the same approve idempotently
 *   republishes the already-approved payload without a second decision or
 *   duplicate ledger row.
 * - This module never writes the active charter outside decideOtoiUpdate().
 */

import { createHash, randomUUID } from "node:crypto";
import { loadAsfdk } from "../asfdk-runtime.js";

export const OTOI_KV_KEY = "otoi";
export const APPROVE_CONFIRMATION = "[Approve]";
export const REJECT_CONFIRMATION = "[Reject]";
/** Singleton row id in `otoi_active_state` tracking the committed charter revision. */
export const ACTIVE_STATE_ID = "otoi";
const MAX_CHARTER_JSON_LENGTH = 400_000;

/** SHA-256 revision fingerprint of a normalized charter JSON string. */
export function charterRevision(charterJson: string): string {
  return createHash("sha256").update(charterJson).digest("hex");
}

/** Storage bound at the Worker edge. Local runtimes have no store, no write path. */
export interface OtoiUpdateStore {
  db: D1Database;
  kv: KVNamespace;
  /** Last-resort fallback for reading the current charter (Workers secret). */
  fallbackOtoi?: string | undefined;
}

export interface OtoiAgentProposal {
  id: string;
  role?: string;
  modalities?: string[];
  affordances?: string[];
}

/** Loose request shape at the MCP/REST seam; normalizeAgents enforces the rest. */
export interface OtoiProposalRequest {
  update_type?: string;
  agents?: unknown;
  justification?: string;
  proposed_by?: string;
}

export interface OtoiProposalResult {
  status: "pending_human_approval";
  proposal_id: string;
  version: string | undefined;
  proposed_charter: Record<string, unknown>;
  notice: string;
  instructions: { approve: string; reject: string; status: string; list: string };
}

export interface OtoiDecisionResult {
  status: "committed" | "rejected";
  proposal_id: string;
  version?: string | undefined;
  applied_at?: string | undefined;
  decided_at: string;
  decided_by: string;
}

export interface OtoiUpdateStatusRow {
  id: string;
  status: string;
  proposed_by: string;
  created_at: string;
  decided_at: string | null;
  decided_by: string | null;
}

export function bumpMinorVersion(version: string | undefined): string {
  const match = /^(\d+)\.(\d+)\.(\d+)/.exec(version ?? "");
  const major = match?.[1];
  const minor = match?.[2];
  if (!major || !minor || match?.[3] === undefined) return "1.1.0";
  return `${major}.${Number(minor) + 1}.0`;
}

export function normalizeAgents(agentsRaw: unknown): OtoiAgentProposal[] {
  if (!Array.isArray(agentsRaw) || agentsRaw.length === 0) {
    throw new Error("[propose] agents must be a non-empty array of { id, role?, modalities?, affordances? } entries.");
  }
  return agentsRaw.map((entry, index) => {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
      throw new Error(`[propose] agents[${index}] must be an object.`);
    }
    const record = entry as Record<string, unknown>;
    if (typeof record.id !== "string" || record.id.trim().length === 0) {
      throw new Error(`[propose] agents[${index}].id must be a non-empty string.`);
    }
    if (record.role !== undefined && typeof record.role !== "string") {
      throw new Error(`[propose] agents[${index}].role must be a string when present.`);
    }
    for (const key of ["modalities", "affordances"] as const) {
      const value = record[key];
      if (value !== undefined && (!Array.isArray(value) || value.some((item) => typeof item !== "string"))) {
        throw new Error(`[propose] agents[${index}].${key} must be an array of strings when present.`);
      }
    }
    const agent: OtoiAgentProposal = { id: record.id };
    if (typeof record.role === "string") agent.role = record.role;
    if (Array.isArray(record.modalities)) agent.modalities = [...record.modalities];
    if (Array.isArray(record.affordances)) agent.affordances = [...record.affordances];
    return agent;
  });
}

/** Upsert agents by id into a clone of the charter; bump $otoi (minor) + $updated. */
export function mergeAgentProposals(
  charter: Record<string, unknown>,
  agents: OtoiAgentProposal[],
): Record<string, unknown> {
  const existing = Array.isArray(charter.agents)
    ? [...(charter.agents as Record<string, unknown>[])]
    : [];
  const merged = [...existing];
  for (const agent of agents) {
    const index = merged.findIndex(
      (entry) => entry && typeof entry === "object" && entry.id === agent.id,
    );
    const entry: Record<string, unknown> = { ...agent };
    if (index >= 0) merged[index] = entry;
    else merged.push(entry);
  }
  return {
    ...charter,
    agents: merged,
    $otoi: bumpMinorVersion(typeof charter.$otoi === "string" ? charter.$otoi : undefined),
    $updated: new Date().toISOString().slice(0, 10),
  };
}

async function resolveActiveCharter(store: OtoiUpdateStore): Promise<Record<string, unknown>> {
  const content = (await store.kv.get(OTOI_KV_KEY)) ?? store.fallbackOtoi;
  if (!content) {
    throw new Error(
      "[propose] No active OTOI charter available (GOVERNANCE KV key 'otoi' and ASFDK_OTOI_CONTENT are both absent) — refusing to propose against an unknown baseline.",
    );
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(content);
  } catch {
    throw new Error("[propose] Active charter is not valid JSON — refusing to propose.");
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("[propose] Active charter must be a JSON object.");
  }
  return { ...(parsed as Record<string, unknown>) };
}

/**
 * Stage a proposed charter update. Fails closed: nothing is staged on any
 * validation error, and the active charter is never written here.
 */
export async function proposeOtoiUpdate(
  store: OtoiUpdateStore,
  request: OtoiProposalRequest,
): Promise<OtoiProposalResult> {
  const agents = normalizeAgents(request.agents);
  const charter = await resolveActiveCharter(store);
  const charterAfter = mergeAgentProposals(charter, agents);
  const charterAfterJson = JSON.stringify(charterAfter, null, 2);
  if (charterAfterJson.length > MAX_CHARTER_JSON_LENGTH) {
    throw new Error("[propose] Proposed charter exceeds the maximum serialized size.");
  }
  // Validate BEFORE staging so the human only ever approves well-formed charters.
  const { otoi } = await loadAsfdk();
  otoi.parseCharter(charterAfter);

  const proposalId = randomUUID();
  const createdAt = new Date().toISOString();
  const proposedBy = request.proposed_by?.trim() || "unknown-agent";
  // Baseline revision: fingerprint of the active charter this proposal was built
  // against. Approval refuses to commit when the active charter has moved on
  // (stale snapshot), forcing a rebuild + fresh human review.
  const baselineRevision = charterRevision(JSON.stringify(charter, null, 2));

  // Seed the revision tracker once (first proposal against the current active
  // charter); approvals advance it inside the atomic claim batch. ON CONFLICT DO
  // NOTHING so a newer propose can never clobber the revision recorded by an
  // approved-but-not-yet-published commit.
  await store.db.batch([
    store.db
      .prepare(
        "INSERT INTO otoi_active_state (id, revision, updated_at) VALUES (?, ?, ?) ON CONFLICT(id) DO NOTHING",
      )
      .bind(ACTIVE_STATE_ID, baselineRevision, createdAt),
    store.db
      .prepare(
        "INSERT INTO otoi_update_requests (id, status, proposed_by, proposal_json, charter_after_json, created_at, baseline_revision) VALUES (?, ?, ?, ?, ?, ?, ?)",
      )
      .bind(
        proposalId,
        "pending",
        proposedBy,
        JSON.stringify(
          { update_type: "agents", agents, justification: request.justification ?? null },
          null,
          2,
        ),
        charterAfterJson,
        createdAt,
        baselineRevision,
      ),
  ]);

  return {
    status: "pending_human_approval",
    proposal_id: proposalId,
    version: typeof charterAfter.$otoi === "string" ? charterAfter.$otoi : undefined,
    proposed_charter: charterAfter,
    notice:
      "Proposal staged for human approval. ADR-001 Decision R8: nothing was written to the active charter — an unapproved proposal cannot bypass this queue.",
    instructions: {
      approve: `POST /governance/otoi/proposals/${proposalId}/approve with JSON body {"confirmation": "${APPROVE_CONFIRMATION}"}`,
      reject: `POST /governance/otoi/proposals/${proposalId}/reject with JSON body {"confirmation": "${REJECT_CONFIRMATION}"}`,
      status: `GET /governance/otoi/proposals/${proposalId}`,
      list: "GET /governance/otoi/proposals",
    },
  };
}

export async function getOtoiUpdateStatus(
  store: OtoiUpdateStore,
  proposalId: string,
): Promise<OtoiUpdateStatusRow | null> {
  return store.db
    .prepare(
      "SELECT id, status, proposed_by, created_at, decided_at, decided_by FROM otoi_update_requests WHERE id = ?",
    )
    .bind(proposalId)
    .first<OtoiUpdateStatusRow>();
}

export async function listOtoiUpdates(store: OtoiUpdateStore, limit = 50): Promise<OtoiUpdateStatusRow[]> {
  const result = await store.db
    .prepare(
      "SELECT id, status, proposed_by, created_at, decided_at, decided_by FROM otoi_update_requests ORDER BY created_at DESC LIMIT ?",
    )
    .bind(limit)
    .all<OtoiUpdateStatusRow>();
  return result.results ?? [];
}

const DEFAULT_DECIDED_BY = "human (API token holder)";

/** Re-validate the staged charter JSON at decision time (tamper/drift defense). */
async function parseStagedCharter(charterAfterJson: string): Promise<{
  charterAfterJson: string;
  version: string | undefined;
  revision: string;
}> {
  let charterAfter: Record<string, unknown>;
  try {
    charterAfter = JSON.parse(charterAfterJson) as Record<string, unknown>;
  } catch {
    throw new Error("[decide] Staged charter_after_json is not valid JSON — refusing to commit.");
  }
  const { otoi } = await loadAsfdk();
  otoi.parseCharter(charterAfter);
  const normalized = JSON.stringify(charterAfter, null, 2);
  return {
    charterAfterJson: normalized,
    version: typeof charterAfter.$otoi === "string" ? charterAfter.$otoi : undefined,
    revision: charterRevision(normalized),
  };
}

/**
 * Human decision gate. Requires the exact confirmation token (callers must also
 * enforce human authentication — the Worker route is behind the bearer-token
 * gate in src/server.ts).
 *
 * Decision-integrity guarantees:
 * - The pending→decided UPDATE is the atomic claim; an affected-row count other
 *   than 1 means a concurrent decision won, and nothing is recorded or
 *   published here.
 * - Approvals claim only when the proposal's baseline revision still matches
 *   the tracked active-charter revision — stale snapshots are refused until
 *   rebuilt and re-reviewed by a human.
 * - The audit ledger row and the tracked-revision advance ride the same D1
 *   batch (one transaction), guarded so they land only when the claim did.
 * - The KV publication happens after the claim; if it fails, the proposal stays
 *   "approved" with "published_at" unset — a recoverable state the same approve
 *   call republishes idempotently (no second decision, no duplicate ledger row).
 */
export async function decideOtoiUpdate(
  store: OtoiUpdateStore,
  proposalId: string,
  decision: "approve" | "reject",
  confirmation: string,
  decidedByInput?: string,
): Promise<OtoiDecisionResult> {
  const expected = decision === "approve" ? APPROVE_CONFIRMATION : REJECT_CONFIRMATION;
  if (confirmation !== expected) {
    throw new Error(
      `[decide] Human confirmation missing: ${decision} requires the explicit token ${expected}. No change was applied.`,
    );
  }

  const row = await store.db
    .prepare(
      "SELECT status, charter_after_json, baseline_revision, decided_at, decided_by, published_at FROM otoi_update_requests WHERE id = ?",
    )
    .bind(proposalId)
    .first<{
      status: string;
      charter_after_json: string;
      baseline_revision: string | null;
      decided_at: string | null;
      decided_by: string | null;
      published_at: string | null;
    }>();
  if (!row) {
    throw new Error(`[decide] Proposal ${proposalId} not found.`);
  }

  // Recovery path: a previous approve claimed the decision and recorded the
  // ledger row, but the KV publication failed. The proposal stays recoverable
  // via the same approve call; republishing reuses the already-approved payload
  // — no new decision, no duplicate ledger entry.
  if (row.status === "approved" && !row.published_at) {
    if (decision !== "approve") {
      throw new Error(
        `[decide] Proposal ${proposalId} is already approved (publication pending) — refusing to reject a decided proposal. Retry the approve call to complete publication.`,
      );
    }
    const staged = await parseStagedCharter(row.charter_after_json);
    // If a newer proposal committed after this one's publication failed, the
    // tracked revision moved on; republishing this payload would silently
    // revert the newer charter, so refuse instead.
    const state = await store.db
      .prepare("SELECT revision FROM otoi_active_state WHERE id = ?")
      .bind(ACTIVE_STATE_ID)
      .first<{ revision: string }>();
    if (state?.revision !== staged.revision) {
      throw new Error(
        `[decide] Proposal ${proposalId} cannot be published: a newer charter revision was committed after its publication failed. The active charter is unchanged; re-propose this update against the current charter.`,
      );
    }
    await store.kv.put(OTOI_KV_KEY, staged.charterAfterJson);
    const publishedAt = new Date().toISOString();
    await store.db
      .prepare(
        "UPDATE otoi_update_requests SET published_at = ? WHERE id = ? AND status = 'approved' AND published_at IS NULL",
      )
      .bind(publishedAt, proposalId)
      .run();
    return {
      status: "committed",
      proposal_id: proposalId,
      version: staged.version,
      applied_at: publishedAt,
      decided_at: row.decided_at ?? publishedAt,
      decided_by: row.decided_by?.trim() || decidedByInput?.trim() || DEFAULT_DECIDED_BY,
    };
  }

  if (row.status !== "pending") {
    throw new Error(`[decide] Proposal ${proposalId} is already ${row.status} — refusing to decide twice.`);
  }

  const decidedBy = decidedByInput?.trim() || DEFAULT_DECIDED_BY;
  const decidedAt = new Date().toISOString();

  if (decision === "reject") {
    // The conditional UPDATE is the claim: if a concurrent decision already
    // flipped the row, changes is 0 and this request must not report "rejected".
    const claim = await store.db
      .prepare(
        "UPDATE otoi_update_requests SET status = 'rejected', decided_at = ?, decided_by = ? WHERE id = ? AND status = 'pending'",
      )
      .bind(decidedAt, decidedBy, proposalId)
      .run();
    if ((claim.meta?.changes ?? 0) !== 1) {
      throw new Error(
        `[decide] Proposal ${proposalId} was concurrently decided by another request — no change was applied.`,
      );
    }
    return { status: "rejected", proposal_id: proposalId, decided_at: decidedAt, decided_by: decidedBy };
  }

  // Approve: revalidate the staged charter (defense in depth against
  // staging-time validation drift or tampered rows).
  const staged = await parseStagedCharter(row.charter_after_json);
  if (!row.baseline_revision) {
    throw new Error(
      `[decide] Proposal ${proposalId} has no recorded baseline revision — refusing to commit a charter of unknown provenance. Re-propose against the current active charter.`,
    );
  }

  // Atomic decision claim, serialized under D1's write lock (single transaction):
  // 1. the claim flips pending→approved ONLY while the stored baseline revision
  //    still matches the tracked active-charter revision (stale snapshots lose);
  // 2. the ledger INSERT ... SELECT lands only if the claim won (guarded on the
  //    exact status/decided_at/decided_by the claim wrote);
  // 3. the tracked revision advances to the committed charter under the same guard.
  // Any statement affecting ≠ 1 row means a concurrent decision won or the
  // baseline went stale — nothing is published here.
  const [claim, ledger, revision] = await store.db.batch([
    store.db
      .prepare(
        "UPDATE otoi_update_requests SET status = 'approved', decided_at = ?, decided_by = ? WHERE id = ? AND status = 'pending' AND baseline_revision = (SELECT revision FROM otoi_active_state WHERE id = ?)",
      )
      .bind(decidedAt, decidedBy, proposalId, ACTIVE_STATE_ID),
    store.db
      .prepare(
        "INSERT INTO otoi_charter_ledger (request_id, version, charter_json, applied_at) SELECT ?, ?, ?, ? FROM otoi_update_requests WHERE id = ? AND status = 'approved' AND decided_at = ? AND decided_by = ?",
      )
      .bind(proposalId, staged.version ?? "", staged.charterAfterJson, decidedAt, proposalId, decidedAt, decidedBy),
    store.db
      .prepare(
        "UPDATE otoi_active_state SET revision = ?, updated_at = ? WHERE id = ? AND EXISTS (SELECT 1 FROM otoi_update_requests WHERE id = ? AND status = 'approved' AND decided_at = ? AND decided_by = ?)",
      )
      .bind(staged.revision, decidedAt, ACTIVE_STATE_ID, proposalId, decidedAt, decidedBy),
  ]);
  const claimed = (claim?.meta?.changes ?? 0) === 1;
  if (!claimed || (ledger?.meta?.changes ?? 0) !== 1 || (revision?.meta?.changes ?? 0) !== 1) {
    const current = await store.db
      .prepare("SELECT status FROM otoi_update_requests WHERE id = ?")
      .bind(proposalId)
      .first<{ status: string }>();
    if (!claimed && current && current.status !== "pending") {
      throw new Error(
        `[decide] Proposal ${proposalId} was concurrently decided (${current.status}) by another request — no change was applied.`,
      );
    }
    throw new Error(
      `[decide] Proposal ${proposalId} is stale: the active charter changed since this proposal was staged. The stale snapshot must be rebuilt and re-reviewed — re-propose against the current charter. No change was applied.`,
    );
  }

  // KV publication is the final step. If it fails, the proposal stays
  // "approved" with published_at unset — the same approve call retries the
  // publication idempotently (no duplicate decision or ledger row).
  try {
    await store.kv.put(OTOI_KV_KEY, staged.charterAfterJson);
  } catch (error) {
    throw new Error(
      `[decide] Proposal ${proposalId} was approved and recorded, but KV publication failed (${
        error instanceof Error ? error.message : String(error)
      }). The proposal remains 'approved' (unpublished) — retry the same approve call to complete publication.`,
    );
  }
  const publishedAt = new Date().toISOString();
  await store.db
    .prepare(
      "UPDATE otoi_update_requests SET published_at = ? WHERE id = ? AND status = 'approved' AND published_at IS NULL",
    )
    .bind(publishedAt, proposalId)
    .run();

  return {
    status: "committed",
    proposal_id: proposalId,
    version: staged.version,
    applied_at: publishedAt,
    decided_at: decidedAt,
    decided_by: decidedBy,
  };
}
