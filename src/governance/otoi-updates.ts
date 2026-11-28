/**
 * OTOI "Propose & Approve" workflow — NLT-HND-2026-003 / ADR-001 Decision R8.
 *
 * Fail-closed charter authority model:
 * - Agents PROPOSE: proposals are staged in the D1 `toi_otoi_registry` queue.
 * - Only a human APPROVES via the gated REST endpoint with the explicit
 *   "[Approve]" confirmation; only then is the charter committed to the active
 *   GOVERNANCE KV registry (key "otoi").
 * - This module never writes the active charter outside decideOtoiUpdate(), and
 *   that path is unreachable without the human-held bearer token (enforced in
 *   src/server.ts) plus the exact confirmation string.
 */

import { randomUUID } from "node:crypto";
import { loadAsfdk } from "../asfdk-runtime.js";

export const OTOI_KV_KEY = "otoi";
export const APPROVE_CONFIRMATION = "[Approve]";
export const REJECT_CONFIRMATION = "[Reject]";
const MAX_CHARTER_JSON_LENGTH = 400_000;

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
  await store.db
    .prepare(
      "INSERT INTO otoi_update_requests (id, status, proposed_by, proposal_json, charter_after_json, created_at) VALUES (?, ?, ?, ?, ?, ?)",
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
    )
    .run();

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

/**
 * Human decision gate. Requires the exact confirmation token (callers must also
 * enforce human authentication — the Worker route is behind the bearer-token gate).
 * Fail-closed: any error leaves both the queue and the active charter untouched.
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
    .prepare("SELECT status, charter_after_json FROM otoi_update_requests WHERE id = ?")
    .bind(proposalId)
    .first<{ status: string; charter_after_json: string }>();
  if (!row) {
    throw new Error(`[decide] Proposal ${proposalId} not found.`);
  }
  if (row.status !== "pending") {
    throw new Error(`[decide] Proposal ${proposalId} is already ${row.status} — refusing to decide twice.`);
  }

  const decidedBy = decidedByInput?.trim() || "human (API token holder)";
  const decidedAt = new Date().toISOString();

  if (decision === "reject") {
    await store.db
      .prepare(
        "UPDATE otoi_update_requests SET status = 'rejected', decided_at = ?, decided_by = ? WHERE id = ? AND status = 'pending'",
      )
      .bind(decidedAt, decidedBy, proposalId)
      .run();
    return { status: "rejected", proposal_id: proposalId, decided_at: decidedAt, decided_by: decidedBy };
  }

  // Approve: revalidate the staged charter (defense in depth against staging-time
  // validation drift or tampered rows), then commit.
  let charterAfter: Record<string, unknown>;
  try {
    charterAfter = JSON.parse(row.charter_after_json) as Record<string, unknown>;
  } catch {
    throw new Error("[decide] Staged charter_after_json is not valid JSON — refusing to commit.");
  }
  const { otoi } = await loadAsfdk();
  otoi.parseCharter(charterAfter);
  const charterAfterJson = JSON.stringify(charterAfter, null, 2);
  const version = typeof charterAfter.$otoi === "string" ? charterAfter.$otoi : undefined;

  // Audit ledger + queue state land atomically via D1 batch(); the KV put LAST is
  // the commit point. If anything throws before it, the active charter is unchanged.
  await store.db.batch([
    store.db
      .prepare("INSERT INTO otoi_charter_ledger (request_id, version, charter_json, applied_at) VALUES (?, ?, ?, ?)")
      .bind(proposalId, version ?? "", charterAfterJson, decidedAt),
    store.db
      .prepare("UPDATE otoi_update_requests SET status = 'approved', decided_at = ?, decided_by = ? WHERE id = ? AND status = 'pending'")
      .bind(decidedAt, decidedBy, proposalId),
  ]);
  await store.kv.put(OTOI_KV_KEY, charterAfterJson);

  return {
    status: "committed",
    proposal_id: proposalId,
    version,
    applied_at: decidedAt,
    decided_at: decidedAt,
    decided_by: decidedBy,
  };
}
