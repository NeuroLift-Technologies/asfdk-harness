// OTOI "Propose & Approve" workflow tests (NLT-HND-2026-003).
// Proves the fail-closed properties required by ADR-001 Decision R8:
// staging never writes the active charter; only an explicit [Approve] commits.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  APPROVE_CONFIRMATION,
  REJECT_CONFIRMATION,
  bumpMinorVersion,
  decideOtoiUpdate,
  mergeAgentProposals,
  proposeOtoiUpdate,
  type OtoiUpdateStore,
} from "../src/governance/otoi-updates.ts";

class MemoryKV {
  store = new Map<string, string>();
  async get(key: string): Promise<string | null> {
    return this.store.get(key) ?? null;
  }
  async put(key: string, value: string): Promise<void> {
    this.store.set(key, value);
  }
}

function createTestDb() {
  const requests = new Map<string, Record<string, any>>();
  const ledger: Array<Record<string, any>> = [];
  const exec = (sql: string, values: unknown[]): unknown => {
    if (sql.startsWith("INSERT INTO otoi_update_requests")) {
      const [id, status, proposedBy, proposalJson, charterAfterJson, createdAt] = values as string[];
      requests.set(id, {
        id, status, proposed_by: proposedBy, proposal_json: proposalJson,
        charter_after_json: charterAfterJson, created_at: createdAt, decided_at: null, decided_by: null,
      });
      return { success: true };
    }
    if (sql.startsWith("INSERT INTO otoi_charter_ledger")) {
      const [requestId, version, charterJson, appliedAt] = values as string[];
      ledger.push({ request_id: requestId, version, charter_json: charterJson, applied_at: appliedAt });
      return { success: true };
    }
    if (sql.startsWith("UPDATE otoi_update_requests")) {
      const row = requests.get(String(values[2]));
      if (!row) return { success: false };
      row.status = sql.includes("approved") ? "approved" : "rejected";
      row.decided_at = String(values[0]);
      row.decided_by = String(values[1]);
      return { success: true };
    }
    return { success: true };
  };
  const makeStmt = (sql: string, values: unknown[]) => ({
    sql,
    values,
    bind: (...v: unknown[]) => makeStmt(sql, v),
    run: async () => exec(sql, values),
    first: async () => {
      if (!sql.startsWith("SELECT") || !sql.includes("WHERE id = ?")) return null;
      return requests.get(String(values[0])) ?? null;
    },
    all: async () => ({
      results: [...requests.values()]
        .sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)))
        .map((r) => ({
          id: r.id, status: r.status, proposed_by: r.proposed_by, created_at: r.created_at,
          decided_at: r.decided_at, decided_by: r.decided_by,
        })),
    }),
  });
  return {
    requests,
    ledger,
    prepare: (sql: string) => makeStmt(sql, []),
    batch: async (stmts: Array<{ sql: string; values: unknown[] }>) => {
      stmts.forEach((s) => exec(s.sql, s.values));
      return [];
    },
  };
}

function validCharter(): Record<string, unknown> {
  return {
    $otoi: "1.0.0",
    identity: { author: "Test Charter" },
    agents: [{ id: "asfdk-harness", role: "control plane" }],
    enforcement: { mode: "enforced", on_conflict: "escalate", on_unsupported: "degrade", audit: true },
    toi_sources: [
      {
        tier: "personal",
        inline: {
          $toi: "1.0.0",
          $tier: "personal",
          identity: { author: "Test Principal" },
          privacy: { retention: "session-only" },
        },
      },
    ],
  };
}

function makeStore(opts: { withActive?: boolean; fallback?: string } = {}) {
  const kv = new MemoryKV();
  if (opts.withActive !== false) kv.store.set("otoi", JSON.stringify(validCharter()));
  const db = createTestDb();
  const store: OtoiUpdateStore = { db, kv, fallbackOtoi: opts.fallback };
  return { store, db, kv };
}

const CLINE = { id: "cline", role: "AI coding agent", modalities: ["code-editing"], affordances: ["read-files"] };

test("propose stages a pending request and does NOT write the active charter", async () => {
  const { store, db, kv } = makeStore();
  const before = kv.store.get("otoi");
  const result = await proposeOtoiUpdate(store, { update_type: "agents", agents: [CLINE], proposed_by: "cline-test" });
  assert.equal(result.status, "pending_human_approval");
  assert.ok(result.proposal_id.length > 0);
  assert.equal(result.version, "1.1.0");
  assert.equal(JSON.stringify(result.proposed_charter.agents).includes("cline"), true);
  assert.equal(kv.store.get("otoi"), before, "staging must not write KV");
  const row = db.requests.get(result.proposal_id);
  assert.ok(row, "staged row exists");
  assert.equal(row.status, "pending");
  assert.equal(row.proposed_by, "cline-test");
  assert.ok(String(row.charter_after_json).includes("cline"));
});

test("propose rejects invalid agent payloads and stages nothing", async () => {
  const { store, db, kv } = makeStore();
  const before = kv.store.get("otoi");
  for (const bad of [[], [{ role: "no id" }], [{ id: "   " }], "not-an-array"]) {
    await assert.rejects(() => proposeOtoiUpdate(store, { agents: bad }), /propose/);
  }
  await assert.rejects(() => proposeOtoiUpdate(store, { agents: [{ id: "x", modalities: ["ok", 42] }] }), /modalities/);
  assert.equal(db.requests.size, 0, "nothing staged on invalid input");
  assert.equal(kv.store.get("otoi"), before);
});

test("propose fails closed when no active charter baseline exists", async () => {
  const { store } = makeStore({ withActive: false });
  await assert.rejects(
    () => proposeOtoiUpdate(store, { agents: [CLINE] }),
    /No active OTOI charter/,
  );
});

test("approval without the explicit [Approve] confirmation fails closed", async () => {
  const { store, db, kv } = makeStore();
  const { proposal_id: id } = await proposeOtoiUpdate(store, { agents: [CLINE] });
  const before = kv.store.get("otoi");
  await assert.rejects(() => decideOtoiUpdate(store, id, "approve", "yes"), /confirmation/);
  assert.equal(db.requests.get(id)?.status, "pending");
  assert.equal(kv.store.get("otoi"), before, "no confirmation means no commit");
});

test("explicit [Approve] commits the staged charter to the active registry", async () => {
  const { store, db, kv } = makeStore();
  const { proposal_id: id, version } = await proposeOtoiUpdate(store, { agents: [CLINE] });
  const result = await decideOtoiUpdate(store, id, "approve", APPROVE_CONFIRMATION, "Joshua W. Dorsey, Sr.");
  assert.equal(result.status, "committed");
  assert.equal(result.version, version);
  const active = JSON.parse(kv.store.get("otoi") ?? "{}");
  assert.equal(JSON.stringify(active.agents).includes("cline"), true, "charter committed to KV");
  assert.equal(active.$otoi, "1.1.0");
  assert.equal(db.requests.get(id)?.status, "approved");
  assert.equal(db.requests.get(id)?.decided_by, "Joshua W. Dorsey, Sr.");
  assert.equal(db.ledger.length, 1, "audit ledger row appended");
  assert.equal(db.ledger[0]?.request_id, id);
});

test("already-decided or unknown proposals cannot be decided twice", async () => {
  const { store } = makeStore();
  const { proposal_id: id } = await proposeOtoiUpdate(store, { agents: [CLINE] });
  await decideOtoiUpdate(store, id, "approve", APPROVE_CONFIRMATION);
  await assert.rejects(() => decideOtoiUpdate(store, id, "approve", APPROVE_CONFIRMATION), /already approved/);
  await assert.rejects(
    () => decideOtoiUpdate(store, "00000000-0000-4000-8000-000000000000", "approve", APPROVE_CONFIRMATION),
    /not found/,
  );
});

test("[Reject] marks the proposal rejected without touching the active charter", async () => {
  const { store, db, kv } = makeStore();
  const before = kv.store.get("otoi");
  const { proposal_id: id } = await proposeOtoiUpdate(store, { agents: [CLINE] });
  const result = await decideOtoiUpdate(store, id, "reject", REJECT_CONFIRMATION, "Joshua W. Dorsey, Sr.");
  assert.equal(result.status, "rejected");
  assert.equal(db.requests.get(id)?.status, "rejected");
  assert.equal(kv.store.get("otoi"), before, "rejection must not write KV");
  assert.equal(db.ledger.length, 0);
});

test("mergeAgentProposals bumps versions, upserts by id, and clones", () => {
  const charter = validCharter();
  const merged = mergeAgentProposals(charter, [CLINE, CLINE]);
  assert.equal(merged.$otoi, "1.1.0");
  assert.equal((merged.agents as Array<{ id: string }>).filter((a) => a.id === "cline").length, 1);
  assert.equal((merged.agents as Array<{ id: string }>)[0]?.id, "asfdk-harness", "existing order preserved");
  assert.equal((charter as { agents?: unknown[] }).agents?.length, 1, "input charter not mutated");
  const bumped = mergeAgentProposals({ ...charter, $otoi: "2.3.4" }, [CLINE]);
  assert.equal(bumped.$otoi, "2.4.0");
  assert.equal(bumpMinorVersion(undefined), "1.1.0");
});
