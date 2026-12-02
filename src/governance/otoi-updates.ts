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

async function resolveActiveCharter(
  store: OtoiUpdateStore,
  operation: "propose" | "decide" = "propose",
): Promise<Record<string, unknown>> {
  const content = (await store.kv.get(OTOI_KV_KEY)) ?? store.fallbackOtoi;
  if (!content) {
    throw new Error(
      `[${operation}] No active OTOI charter available (GOVERNANCE KV key 'otoi' and ASFDK_OTOI_CONTENT are both absent) — refusing to proceed against an unknown baseline.`,
    );
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(content);
  } catch {
    throw new Error(`[${operation}] Active charter is not valid JSON — refusing to proceed.`);
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error(`[${operation}] Active charter must be a JSON object.`);
  }
  return { ...(parsed as Record<string, unknown>) };
}

async function resolveActiveCharterRevision(
  store: OtoiUpdateStore,
  operation: "propose" | "decide" = "decide",
): Promise<string> {
  const active = await resolveActiveCharter(store, operation);
  return charterRevision(JSON.stringify(active, null, 2));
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
const PUBLICATION_LEASE_ID = "otoi";

/** KV changed, but D1 did not record publication; the Worker must invalidate its cache. */
export class OtoiPublicationFinalizationError extends Error {
  readonly proposalId: string;

  constructor(proposalId: string, cause: unknown) {
    super(
      `[decide] Proposal ${proposalId} was published to GOVERNANCE KV, but recording publication failed (${cause instanceof Error ? cause.message : String(cause)}). The active charter has changed; retry the same approve call to finish recording publication.`,
    );
    this.name = "OtoiPublicationFinalizationError";
    this.proposalId = proposalId;
  }
}

/**
 * Acquire the cross-isolate publication lease. It deliberately has no automatic
 * expiry or same-owner reentry: either could let a second invocation release the
 * lease while the original KV write is still in flight. Ordinary failures release
 * in finally, so retries work; an interrupted lease requires human reconciliation.
 */
async function acquirePublicationLease(store: OtoiUpdateStore, proposalId: string): Promise<void> {
  const result = await store.db
    .prepare("INSERT INTO otoi_publication_lease (id, owner, acquired_at) VALUES (?, ?, ?) ON CONFLICT(id) DO NOTHING")
    .bind(PUBLICATION_LEASE_ID, proposalId, new Date().toISOString())
    .run();
  if ((result.meta?.changes ?? 0) !== 1) {
    throw new Error(
      `[decide] Another proposal is publishing (or an interrupted lease requires recovery). Proposal ${proposalId} started no new decision or KV write; retry after the active publication finishes.`,
    );
  }
}

async function releasePublicationLease(store: OtoiUpdateStore, proposalId: string): Promise<void> {
  await store.db
    .prepare("DELETE FROM otoi_publication_lease WHERE id = ? AND owner = ?")
    .bind(PUBLICATION_LEASE_ID, proposalId)
    .run();
}

interface StagedCharter {
  charterAfterJson: string;
  version: string | undefined;
  revision: string;
}

/** Re-validate the staged charter JSON at decision time (tamper/drift defense). */
async function parseStagedCharter(charterAfterJson: string): Promise<StagedCharter> {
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

/** Publish and finalize while the caller holds the proposal's publication lease. */
async function publishApprovedCharter(
  store: OtoiUpdateStore,
  proposalId: string,
  staged: StagedCharter,
  decidedAt: string,
  decidedBy: string,
  liveRevision: string,
): Promise<OtoiDecisionResult> {
  if (liveRevision !== staged.revision) {
    try {
      await store.kv.put(OTOI_KV_KEY, staged.charterAfterJson);
    } catch (error) {
      throw new Error(
        `[decide] Proposal ${proposalId} was approved and recorded, but KV publication failed (${error instanceof Error ? error.message : String(error)}). The proposal remains 'approved' (unpublished) — retry the same approve call to complete publication.`,
      );
    }
  }

  let publishedAt = new Date().toISOString();
  try {
    const finalized = await store.db
      .prepare(
        "UPDATE otoi_update_requests SET published_at = ? WHERE id = ? AND status = 'approved' AND published_at IS NULL",
      )
      .bind(publishedAt, proposalId)
      .run();
    if ((finalized.meta?.changes ?? 0) !== 1) {
      // A concurrent retry of the same proposal may have finalized already.
      const current = await store.db
        .prepare("SELECT published_at FROM otoi_update_requests WHERE id = ? AND status = 'approved'")
        .bind(proposalId)
        .first<{ published_at: string | null }>();
      if (!current?.published_at) throw new Error("D1 publication finalization affected 0 rows");
      publishedAt = current.published_at;
    }
  } catch (error) {
    throw new OtoiPublicationFinalizationError(proposalId, error);
  }

  return {
    status: "committed",
    proposal_id: proposalId,
    version: staged.version,
    applied_at: publishedAt,
    decided_at: decidedAt,
    decided_by: decidedBy,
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
 * - Approval and recovery share a non-expiring cross-isolate publication lease;
 *   no competing or same-proposal invocation can overtake an in-flight KV put.
 * - Approvals require the proposal baseline to match both live KV and the tracked
 *   revision — direct KV edits and stale snapshots are refused until re-reviewed.
 * - The audit ledger row and the tracked-revision advance ride the same D1
 *   batch (one transaction), guarded by the claim and UNIQUE(request_id).
 * - If KV publication fails, the proposal stays "approved" with "published_at"
 *   unset — the same approve retries after the failed invocation releases its lease.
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

  // Recovery uses the same non-expiring lease as a new approval. No newer
  // publication can pass its revision check and race this KV write.
  if (row.status === "approved" && !row.published_at) {
    if (decision !== "approve") {
      throw new Error(
        `[decide] Proposal ${proposalId} is already approved (publication pending) — refusing to reject a decided proposal. Retry the approve call to complete publication.`,
      );
    }
    await acquirePublicationLease(store, proposalId);
    try {
      const staged = await parseStagedCharter(row.charter_after_json);
      const state = await store.db
        .prepare("SELECT revision FROM otoi_active_state WHERE id = ?")
        .bind(ACTIVE_STATE_ID)
        .first<{ revision: string }>();
      if (state?.revision !== staged.revision) {
        throw new Error(
          `[decide] Proposal ${proposalId} cannot be published: a newer charter revision was committed after its publication failed. The active charter is unchanged; re-propose this update against the current charter.`,
        );
      }
      const liveRevision = await resolveActiveCharterRevision(store);
      if (liveRevision !== row.baseline_revision && liveRevision !== staged.revision) {
        throw new Error(
          `[decide] Proposal ${proposalId} cannot be published: the live active charter changed independently after staging. Refusing to overwrite it; re-propose against the current charter.`,
        );
      }
      return await publishApprovedCharter(
        store,
        proposalId,
        staged,
        row.decided_at ?? new Date().toISOString(),
        row.decided_by?.trim() || decidedByInput?.trim() || DEFAULT_DECIDED_BY,
        liveRevision,
      );
    } finally {
      await releasePublicationLease(store, proposalId);
    }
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

  await acquirePublicationLease(store, proposalId);
  try {
    // Finish an older approved-unpublished proposal before advancing another
    // revision; otherwise its recovery would become permanently stranded.
    const unpublished = await store.db
      .prepare("SELECT id FROM otoi_update_requests WHERE status = 'approved' AND published_at IS NULL LIMIT 1")
      .first<{ id: string }>();
    if (unpublished) {
      throw new Error(
        `[decide] Approved proposal ${unpublished.id} still requires publication recovery. Proposal ${proposalId} was not decided; retry proposal ${unpublished.id} first.`,
      );
    }

    // Check the live KV charter as well as the D1 tracker. Direct KV edits are
    // reconciled for fresh proposals only under this lease, with no recovery pending.
    const liveRevision = await resolveActiveCharterRevision(store);
    if (row.baseline_revision !== liveRevision) {
      throw new Error(
        `[decide] Proposal ${proposalId} is stale: the live active charter changed since this proposal was staged. Rebuild and re-review it against the current charter. No change was applied.`,
      );
    }
    await store.db
      .prepare(
        "INSERT INTO otoi_active_state (id, revision, updated_at) VALUES (?, ?, ?) ON CONFLICT(id) DO UPDATE SET revision = excluded.revision, updated_at = excluded.updated_at WHERE otoi_active_state.revision <> excluded.revision",
      )
      .bind(ACTIVE_STATE_ID, liveRevision, decidedAt)
      .run();

    // The conditional UPDATE remains the atomic claim. UNIQUE(request_id) makes
    // a same-tuple concurrent batch roll back instead of adding a second audit row.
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

    return await publishApprovedCharter(store, proposalId, staged, decidedAt, decidedBy, liveRevision);
  } finally {
    await releasePublicationLease(store, proposalId);
  }
}
