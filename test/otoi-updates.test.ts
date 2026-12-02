// OTOI "Propose & Approve" workflow tests (NLT-HND-2026-003).
// Proves the fail-closed properties required by ADR-001 Decision R8:
// staging never writes the active charter; only an explicit [Approve] commits;
// stale baseline snapshots are refused; the pending→decided UPDATE is an atomic
// claim (a lost claim records/publishes nothing); and a failed KV publication
// leaves a recoverable approved-unpublished state with an idempotent retry.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  APPROVE_CONFIRMATION,
  REJECT_CONFIRMATION,
  OtoiPublicationFinalizationError,
  bumpMinorVersion,
  charterRevision,
  decideOtoiUpdate,
  mergeAgentProposals,
  proposeOtoiUpdate,
  type OtoiUpdateStore,
} from "../src/governance/otoi-updates.ts";

class MemoryKV {
  store = new Map<string, string>();
  putCount = 0;
  /** Set to true to make the next put() throw once (simulated transient KV failure). */
  failNextPut = false;
  /** Optional gate used to hold one publication open while another approval runs. */
  beforeNextPut: (() => Promise<void>) | undefined;
  async get(key: string): Promise<string | null> {
    return this.store.get(key) ?? null;
  }
  async put(key: string, value: string): Promise<void> {
    this.putCount += 1;
    const gate = this.beforeNextPut;
    this.beforeNextPut = undefined;
    if (gate) await gate();
    if (this.failNextPut) {
      this.failNextPut = false;
      throw new Error("simulated transient KV failure");
    }
    this.store.set(key, value);
  }
}

function deferred(): { promise: Promise<void>; resolve: () => void } {
  let resolve!: () => void;
  const promise = new Promise<void>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

function createTestDb() {
  const requests = new Map<string, Record<string, any>>();
  const ledger: Array<Record<string, any>> = [];
  const activeState = new Map<string, { revision: string; updated_at: string }>();
  const leases = new Map<string, { owner: string; acquired_at: string }>();
  const failures = { finalization: false };
  const ok = (changes: number) => ({ success: true, meta: { changes } });
  // Guard used by the claim batch: the ledger INSERT ... SELECT and the
  // active-state advance land only when the claim wrote exactly this decision.
  const claimedBy = (id: string, decidedAt: string, decidedBy: string) => {
    const row = requests.get(id);
    return !!row && row.status === "approved" && row.decided_at === decidedAt && row.decided_by === decidedBy;
  };
  const exec = (sql: string, values: unknown[]): unknown => {
    if (sql.startsWith("INSERT INTO otoi_update_requests")) {
      const [id, status, proposedBy, proposalJson, charterAfterJson, createdAt, baselineRevision] = values as string[];
      requests.set(id, {
        id, status, proposed_by: proposedBy, proposal_json: proposalJson,
        charter_after_json: charterAfterJson, created_at: createdAt, baseline_revision: baselineRevision,
        decided_at: null, decided_by: null, published_at: null,
      });
      return ok(1);
    }
    if (sql.startsWith("INSERT INTO otoi_publication_lease")) {
      const [id, owner, acquiredAt] = values as string[];
      const current = leases.get(id);
      if (current) return ok(0);
      leases.set(id, { owner, acquired_at: acquiredAt });
      return ok(1);
    }
    if (sql.startsWith("DELETE FROM otoi_publication_lease")) {
      const [id, owner] = values as string[];
      const current = leases.get(id);
      if (!current || current.owner !== owner) return ok(0);
      leases.delete(id);
      return ok(1);
    }
    if (sql.startsWith("INSERT INTO otoi_active_state")) {
      const [id, revision, updatedAt] = values as string[];
      const current = activeState.get(id);
      if (current && sql.includes("DO NOTHING")) return ok(0);
      if (current && current.revision === revision) return ok(0);
      activeState.set(id, { revision, updated_at: updatedAt });
      return ok(1);
    }
    if (sql.startsWith("INSERT INTO otoi_charter_ledger")) {
      const [requestId, version, charterJson, appliedAt, guardId, guardDecidedAt, guardDecidedBy] = values as string[];
      if (!claimedBy(guardId, guardDecidedAt, guardDecidedBy)) return ok(0);
      if (ledger.some((entry) => entry.request_id === requestId)) {
        throw new Error("UNIQUE constraint failed: otoi_charter_ledger.request_id");
      }
      ledger.push({ request_id: requestId, version, charter_json: charterJson, applied_at: appliedAt });
      return ok(1);
    }
    if (sql.startsWith("UPDATE otoi_active_state")) {
      const [revision, updatedAt, id, guardId, guardDecidedAt, guardDecidedBy] = values as string[];
      if (!claimedBy(guardId, guardDecidedAt, guardDecidedBy)) return ok(0);
      activeState.set(id, { revision, updated_at: updatedAt });
      return ok(1);
    }
    if (sql.startsWith("UPDATE otoi_update_requests SET published_at")) {
      if (failures.finalization) {
        failures.finalization = false;
        throw new Error("simulated D1 finalization failure");
      }
      const [publishedAt, id] = values as string[];
      const row = requests.get(id);
      if (!row || row.status !== "approved" || row.published_at !== null) return ok(0);
      row.published_at = publishedAt;
      return ok(1);
    }
    if (sql.startsWith("UPDATE otoi_update_requests")) {
      const status = /SET status = '(\w+)'/.exec(sql)?.[1] ?? "";
      const [decidedAt, decidedBy, id] = values as string[];
      const row = requests.get(id);
      if (!row || row.status !== "pending") return ok(0); // WHERE ... AND status = 'pending'
      if (sql.includes("baseline_revision = (SELECT revision FROM otoi_active_state")) {
        const state = activeState.get(String(values[3]));
        if (!state || row.baseline_revision !== state.revision) return ok(0); // stale baseline loses the claim
      }
      row.status = status;
      row.decided_at = decidedAt;
      row.decided_by = decidedBy;
      return ok(1);
    }
    return ok(0);
  };
  const makeStmt = (sql: string, values: unknown[]) => ({
    sql,
    values,
    bind: (...v: unknown[]) => makeStmt(sql, v),
    run: async () => exec(sql, values),
    first: async () => {
      if (sql.startsWith("SELECT revision FROM otoi_active_state")) {
        return activeState.get(String(values[0])) ?? null;
      }
      if (sql.startsWith("SELECT id FROM otoi_update_requests WHERE status = 'approved' AND published_at IS NULL")) {
        const row = [...requests.values()].find(
          (entry) => entry.status === "approved" && entry.published_at === null,
        );
        return row ? { id: row.id } : null;
      }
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
    activeState,
    leases,
    failures,
    prepare: (sql: string) => makeStmt(sql, []),
    batch: async (stmts: Array<{ sql: string; values: unknown[] }>) =>
      stmts.map((s) => exec(s.sql, s.values)),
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
const CODEX = { id: "codex", role: "AI review agent", modalities: ["text"], affordances: ["review"] };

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
  assert.ok(db.requests.get(id)?.published_at, "publication finalized after the KV put succeeded");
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

test("sequential approvals of same-baseline proposals: the stale snapshot is refused", async () => {
  const { store, db, kv } = makeStore();
  const a = await proposeOtoiUpdate(store, { agents: [CLINE], proposed_by: "agent-a" });
  const b = await proposeOtoiUpdate(store, { agents: [CODEX], proposed_by: "agent-b" });
  await decideOtoiUpdate(store, a.proposal_id, "approve", APPROVE_CONFIRMATION);
  await assert.rejects(
    () => decideOtoiUpdate(store, b.proposal_id, "approve", APPROVE_CONFIRMATION),
    /stale/,
    "second proposal was staged against the pre-A charter and must be refused",
  );
  assert.equal(db.requests.get(b.proposal_id)?.status, "pending", "stale proposal stays pending (fail-closed)");
  assert.equal(db.ledger.length, 1, "no ledger row for the refused stale commit");
  const active = JSON.parse(kv.store.get("otoi") ?? "{}");
  assert.equal(JSON.stringify(active.agents).includes("codex"), false, "stale snapshot never published");
});

test("approval detects direct KV drift and a fresh proposal reconciles the tracker", async () => {
  const { store, db, kv } = makeStore();
  const stale = await proposeOtoiUpdate(store, { agents: [CLINE] });
  const independentlyChanged = {
    ...validCharter(),
    $otoi: "1.0.1",
    agents: [{ id: "operator", role: "direct KV edit" }],
  };
  kv.store.set("otoi", JSON.stringify(independentlyChanged));

  await assert.rejects(
    () => decideOtoiUpdate(store, stale.proposal_id, "approve", APPROVE_CONFIRMATION),
    /live active charter changed/,
  );
  assert.equal(db.requests.get(stale.proposal_id)?.status, "pending");
  assert.equal(db.ledger.length, 0);
  assert.equal(JSON.parse(kv.store.get("otoi") ?? "{}").agents[0].id, "operator");

  const fresh = await proposeOtoiUpdate(store, { agents: [CODEX] });
  await decideOtoiUpdate(store, fresh.proposal_id, "approve", APPROVE_CONFIRMATION);
  const published = kv.store.get("otoi") ?? "";
  assert.equal(JSON.stringify(JSON.parse(published).agents).includes("codex"), true);
  assert.equal(
    db.activeState.get("otoi")?.revision,
    charterRevision(JSON.stringify(JSON.parse(published), null, 2)),
    "D1 tracks the live published revision after reconciliation",
  );
});

test("failed KV publication leaves a recoverable approved state; retry republishes without duplicating decision or ledger", async () => {
  const { store, db, kv } = makeStore();
  const before = kv.store.get("otoi");
  const { proposal_id: id, version } = await proposeOtoiUpdate(store, { agents: [CLINE] });
  kv.failNextPut = true;
  await assert.rejects(
    () => decideOtoiUpdate(store, id, "approve", APPROVE_CONFIRMATION, "Joshua W. Dorsey, Sr."),
    /KV publication failed/,
  );
  assert.equal(db.requests.get(id)?.status, "approved", "decision claim survived the failed publication");
  assert.equal(db.requests.get(id)?.published_at, null, "publication not finalized");
  assert.equal(db.ledger.length, 1);
  assert.equal(kv.store.get("otoi"), before, "active charter unchanged after failed publication");

  const retry = await decideOtoiUpdate(store, id, "approve", APPROVE_CONFIRMATION);
  assert.equal(retry.status, "committed");
  assert.equal(retry.version, version);
  assert.equal(retry.decided_by, "Joshua W. Dorsey, Sr.", "recovery reuses the original decision identity");
  assert.equal(db.ledger.length, 1, "no duplicate ledger row on recovery");
  assert.ok(db.requests.get(id)?.published_at, "publication finalized on retry");
  const active = JSON.parse(kv.store.get("otoi") ?? "{}");
  assert.equal(active.$otoi, "1.1.0");
  assert.equal(JSON.stringify(active.agents).includes("cline"), true);

  await assert.rejects(
    () => decideOtoiUpdate(store, id, "approve", APPROVE_CONFIRMATION),
    /already approved/,
    "a fully published proposal cannot be decided again",
  );
});

test("a delayed recovery write holds the same lease as new approvals", async () => {
  const { store, db, kv } = makeStore();
  const a = await proposeOtoiUpdate(store, { agents: [CLINE] });
  kv.failNextPut = true;
  await assert.rejects(
    () => decideOtoiUpdate(store, a.proposal_id, "approve", APPROVE_CONFIRMATION),
    /KV publication failed/,
  );
  const b = await proposeOtoiUpdate(store, { agents: [CODEX] });

  const putStarted = deferred();
  const finishPut = deferred();
  kv.beforeNextPut = () => {
    putStarted.resolve();
    return finishPut.promise;
  };
  const recovering = decideOtoiUpdate(store, a.proposal_id, "approve", APPROVE_CONFIRMATION);
  await putStarted.promise;
  await assert.rejects(
    () => decideOtoiUpdate(store, b.proposal_id, "approve", APPROVE_CONFIRMATION),
    /Another proposal is publishing/,
  );
  assert.equal(db.leases.get("otoi")?.owner, a.proposal_id);

  finishPut.resolve();
  await recovering;
  assert.equal(db.requests.get(a.proposal_id)?.status, "approved");
  assert.ok(db.requests.get(a.proposal_id)?.published_at);
  assert.equal(db.ledger.length, 1, "recovery did not duplicate the original decision");
  await assert.rejects(
    () => decideOtoiUpdate(store, b.proposal_id, "approve", APPROVE_CONFIRMATION),
    /stale/,
  );

  const fresh = await proposeOtoiUpdate(store, { agents: [CODEX] });
  await decideOtoiUpdate(store, fresh.proposal_id, "approve", APPROVE_CONFIRMATION);
  const published = kv.store.get("otoi") ?? "";
  assert.equal(
    db.activeState.get("otoi")?.revision,
    charterRevision(JSON.stringify(JSON.parse(published), null, 2)),
    "a later approval advances only after recovery completes",
  );
});

test("a held KV publication excludes other approvals and never leaves D1/KV at different revisions", async () => {
  const { store, db, kv } = makeStore();
  const a = await proposeOtoiUpdate(store, { agents: [CLINE], proposed_by: "agent-a" });
  const putStarted = deferred();
  const finishPut = deferred();
  kv.beforeNextPut = () => {
    putStarted.resolve();
    return finishPut.promise;
  };
  const publishing = decideOtoiUpdate(store, a.proposal_id, "approve", APPROVE_CONFIRMATION);
  await putStarted.promise;

  const b = await proposeOtoiUpdate(store, { agents: [CODEX], proposed_by: "agent-b" });
  await assert.rejects(
    () => decideOtoiUpdate(store, b.proposal_id, "approve", APPROVE_CONFIRMATION),
    /Another proposal is publishing/,
  );
  assert.equal(db.requests.get(b.proposal_id)?.status, "pending");
  await assert.rejects(
    () => decideOtoiUpdate(store, a.proposal_id, "approve", APPROVE_CONFIRMATION),
    /Another proposal is publishing/,
    "same-proposal reentry cannot steal or release the active invocation's lease",
  );
  assert.equal(db.leases.get("otoi")?.owner, a.proposal_id);

  finishPut.resolve();
  await publishing;
  assert.equal(db.leases.size, 0);
  await assert.rejects(
    () => decideOtoiUpdate(store, b.proposal_id, "approve", APPROVE_CONFIRMATION),
    /stale/,
  );

  const fresh = await proposeOtoiUpdate(store, { agents: [CODEX], proposed_by: "agent-b" });
  await decideOtoiUpdate(store, fresh.proposal_id, "approve", APPROVE_CONFIRMATION);
  const published = kv.store.get("otoi") ?? "";
  assert.equal(JSON.stringify(JSON.parse(published).agents).includes("codex"), true);
  assert.equal(
    db.activeState.get("otoi")?.revision,
    charterRevision(JSON.stringify(JSON.parse(published), null, 2)),
  );
});

test("KV success followed by D1 finalization failure has a specific recoverable error", async () => {
  const { store, db, kv } = makeStore();
  const { proposal_id: id } = await proposeOtoiUpdate(store, { agents: [CLINE] });
  db.failures.finalization = true;
  await assert.rejects(
    () => decideOtoiUpdate(store, id, "approve", APPROVE_CONFIRMATION),
    (error) => {
      assert.ok(error instanceof OtoiPublicationFinalizationError);
      assert.match(error.message, /published to GOVERNANCE KV/);
      assert.match(error.message, /retry the same approve call/);
      return true;
    },
  );
  assert.equal(JSON.stringify(JSON.parse(kv.store.get("otoi") ?? "{}").agents).includes("cline"), true);
  assert.equal(db.requests.get(id)?.published_at, null);
  assert.equal(db.leases.size, 0, "failed finalization releases only its own lease");

  const putsBeforeRetry = kv.putCount;
  const retry = await decideOtoiUpdate(store, id, "approve", APPROVE_CONFIRMATION);
  assert.equal(retry.status, "committed");
  assert.equal(kv.putCount, putsBeforeRetry, "an already-visible revision is finalized without another KV put");
  assert.ok(db.requests.get(id)?.published_at);
  assert.equal(db.ledger.length, 1);
});

test("a lost decision claim publishes nothing (concurrent decision wins)", async () => {
  const { store, db, kv } = makeStore();
  const before = kv.store.get("otoi");
  const { proposal_id: id } = await proposeOtoiUpdate(store, { agents: [CLINE] });
  // Simulate a concurrent decision winning the claim between the row read and
  // the batch: every claim-batch statement affects 0 rows.
  const conflicted = {
    ...store,
    db: {
      ...db,
      batch: async (stmts: Array<{ sql: string; values: unknown[] }>) =>
        stmts.map(() => ({ success: true, meta: { changes: 0 } })),
    },
  } as unknown as OtoiUpdateStore;
  await assert.rejects(
    () => decideOtoiUpdate(conflicted, id, "approve", APPROVE_CONFIRMATION),
    /concurrently decided|stale/,
  );
  assert.equal(db.ledger.length, 0, "no ledger row without a successful claim");
  assert.equal(kv.store.get("otoi"), before, "no publication without a successful claim");
  assert.equal(db.requests.get(id)?.status, "pending");
});

test("reject checks its claim: a concurrently decided proposal is not reported as rejected", async () => {
  const { store, db } = makeStore();
  const { proposal_id: id } = await proposeOtoiUpdate(store, { agents: [CLINE] });
  const conflicted = {
    ...store,
    db: {
      ...db,
      prepare: (sql: string) => {
        // Wrap bind() too: decide chains prepare(...).bind(...).run(), and the
        // override must survive binding to simulate the lost claim.
        const wrap = (stmt: ReturnType<typeof db.prepare>): typeof stmt =>
          sql.startsWith("UPDATE otoi_update_requests SET status")
            ? {
                ...stmt,
                bind: (...v: unknown[]) => wrap(stmt.bind(...v)),
                run: async () => ({ success: true, meta: { changes: 0 } }),
              }
            : stmt;
        return wrap(db.prepare(sql));
      },
    },
  } as unknown as OtoiUpdateStore;
  await assert.rejects(
    () => decideOtoiUpdate(conflicted, id, "reject", REJECT_CONFIRMATION),
    /concurrently decided/,
  );
  assert.equal(db.requests.get(id)?.status, "pending", "row untouched when the claim loses");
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
