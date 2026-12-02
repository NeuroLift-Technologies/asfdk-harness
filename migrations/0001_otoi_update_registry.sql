-- OTOI "Propose & Approve" workflow (NLT-HND-2026-003)
-- Staging queue + audit ledger for the D1 `toi_otoi_registry` database.
-- ADR-001 Decision R8: agents propose; only a human approves and commits. The
-- ACTIVE charter lives in the GOVERNANCE KV namespace (key "otoi"); these tables
-- only ever hold staged proposals and an applied-update ledger.

CREATE TABLE IF NOT EXISTS otoi_update_requests (
  id TEXT PRIMARY KEY,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  proposed_by TEXT NOT NULL DEFAULT 'unknown-agent',
  proposal_json TEXT NOT NULL,
  charter_after_json TEXT NOT NULL,
  -- SHA-256 of the active charter this proposal was staged against. Approval
  -- refuses the commit when the tracked active revision has moved on (stale
  -- snapshots must be rebuilt and re-reviewed).
  baseline_revision TEXT NOT NULL,
  created_at TEXT NOT NULL,
  decided_at TEXT,
  decided_by TEXT,
  -- Set only after the approved charter was successfully published to the
  -- GOVERNANCE KV "otoi" key. status='approved' AND published_at IS NULL is the
  -- recoverable "approved, publication pending" state: re-running the same
  -- approve republishes idempotently (no duplicate decision or ledger row).
  published_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_otoi_update_requests_status
  ON otoi_update_requests (status, created_at);

-- Singleton ('otoi') tracker of the committed active-charter revision. Seeded by
-- the first proposal (ON CONFLICT DO NOTHING) and advanced inside the atomic
-- approval claim batch, so D1's write lock serializes commits and stale
-- baselines lose the claim.
CREATE TABLE IF NOT EXISTS otoi_active_state (
  id TEXT PRIMARY KEY,
  revision TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS otoi_charter_ledger (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  request_id TEXT NOT NULL,
  version TEXT NOT NULL,
  charter_json TEXT NOT NULL,
  applied_at TEXT NOT NULL
);

-- Exactly one audit row may exist for a proposal, even if concurrent decision
-- batches use the same status/decided_at/decided_by tuple.
CREATE UNIQUE INDEX IF NOT EXISTS idx_otoi_charter_ledger_request
  ON otoi_charter_ledger (request_id);

-- Cross-isolate lease held from the live-baseline check through KV publication
-- and D1 finalization. No automatic expiry or same-owner reentry is safe with
-- non-conditional KV puts. Ordinary failures release in finally; an interrupted
-- lease requires human reconciliation before another proposal can publish.
CREATE TABLE IF NOT EXISTS otoi_publication_lease (
  id TEXT PRIMARY KEY,
  owner TEXT NOT NULL,
  acquired_at TEXT NOT NULL
);
