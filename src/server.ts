import { routeAgentRequest } from "agents";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { AsfdkHarness } from "./harness.js";
import { createMcpServer } from "./mcp-server.js";
import {
  decideOtoiUpdate,
  getOtoiUpdateStatus,
  listOtoiUpdates,
  OtoiPublicationFinalizationError,
  proposeOtoiUpdate,
  type OtoiDecisionResult,
  type OtoiUpdateStore,
} from "./governance/otoi-updates.js";

export { AsfdkGovernanceAgent } from "../agents/asfdk-governance/agent.js";

const MCP_PATH = "/mcp";

/**
 * Bound on how long any isolate may serve the memoized harness without
 * re-checking the governance KV keys. Local invalidation only covers the
 * isolate that served the approval, and KV is eventually consistent, so every
 * isolate revalidates at least this often — a committed charter converges
 * fleet-wide within this window (plus KV propagation delay) even for isolates
 * that never see the approval request.
 */
const HARNESS_REVALIDATION_INTERVAL_MS = 60_000;

interface HarnessCacheEntry {
  promise: Promise<AsfdkHarness>;
  builtAt: number;
  /** Governance content the harness was built from, for cross-isolate revalidation. */
  content?: { toi: string | undefined; otoi: string | undefined };
  /** One expired-entry refresh shared by every concurrent request in this isolate. */
  revalidation?: Promise<AsfdkHarness>;
}

let mcpHarnessCache: HarnessCacheEntry | undefined;

function authorizeRequest(request: Request, env: Env): string | Response {
  const expectedToken = (env as Env & { ASFDK_API_TOKEN?: string }).ASFDK_API_TOKEN;
  const authHeader = request.headers.get("Authorization") ?? "";
  const presentedToken = authHeader.toLowerCase().startsWith("bearer ")
    ? authHeader.slice("bearer ".length)
    : undefined;

  if (!expectedToken || presentedToken !== expectedToken) {
    return new Response("Unauthorized", { status: 401 });
  }

  return presentedToken;
}

/** Resolve governance content: prefer KV-stored content (updatable without redeploy); fall back to secrets. */
async function resolveGovernanceContent(
  env: Env,
): Promise<{ toi: string | undefined; otoi: string | undefined }> {
  const extEnv = env as Env & { ASFDK_TOI_CONTENT?: string; ASFDK_OTOI_CONTENT?: string };
  const [kvToi, kvOtoi] = await Promise.all([
    (env as Env & { GOVERNANCE: KVNamespace }).GOVERNANCE.get("toi"),
    (env as Env & { GOVERNANCE: KVNamespace }).GOVERNANCE.get("otoi"),
  ]);
  return { toi: kvToi ?? extEnv.ASFDK_TOI_CONTENT, otoi: kvOtoi ?? extEnv.ASFDK_OTOI_CONTENT };
}

async function buildMcpHarness(
  env: Env,
  resolvedContent?: { toi: string | undefined; otoi: string | undefined },
): Promise<AsfdkHarness> {
  const build = (async () => {
    const content = resolvedContent ?? (await resolveGovernanceContent(env));
    const harness = new AsfdkHarness({
      toiContent: content.toi,
      otoiContent: content.otoi,
    });
    await harness.start();
    return { harness, content };
  })();
  const entry: HarnessCacheEntry = { promise: build.then((b) => b.harness), builtAt: Date.now() };
  void build
    .then((b) => {
      entry.content = b.content;
    })
    .catch(() => {
      // Do not strand a failed build in the cache; the next request retries.
      if (mcpHarnessCache === entry) mcpHarnessCache = undefined;
    });
  mcpHarnessCache = entry;
  return entry.promise;
}

async function getMcpHarness(env: Env): Promise<AsfdkHarness> {
  const cached = mcpHarnessCache;
  if (cached) {
    if (Date.now() - cached.builtAt < HARNESS_REVALIDATION_INTERVAL_MS) {
      return cached.promise;
    }
    if (cached.content) {
      if (!cached.revalidation) {
        const revalidation = (async () => {
          try {
            // Every request awaiting this expired entry shares one KV refresh and,
            // when needed, one replacement build from the content just read.
            const fresh = await resolveGovernanceContent(env).catch(() => undefined);
            if (fresh && fresh.toi === cached.content?.toi && fresh.otoi === cached.content?.otoi) {
              cached.builtAt = Date.now();
              return cached.promise;
            }
            return buildMcpHarness(env, fresh);
          } finally {
            // Success clears the expired-entry marker; failure leaves the next
            // request free to retry instead of awaiting a rejected promise forever.
            cached.revalidation = undefined;
          }
        })();
        cached.revalidation = revalidation;
      }
      return cached.revalidation;
    }
  }

  return buildMcpHarness(env);
}

/**
 * Build the D1/KV store for the OTOI "Propose & Approve" workflow
 * (NLT-HND-2026-003). GOVERNANCE KV ("otoi" key) holds the active charter;
 * D1 `toi_otoi_registry` (binding: DB) is the staging queue + audit ledger.
 */
function otoiUpdateStore(env: Env): OtoiUpdateStore {
  const withSecrets = env as Env & { ASFDK_OTOI_CONTENT?: string };
  return {
    db: env.DB,
    kv: env.GOVERNANCE,
    fallbackOtoi: withSecrets.ASFDK_OTOI_CONTENT,
  };
}

/** Drop the memoized harness so future requests in this isolate re-read the charter after a commit. */
function invalidateMcpHarnessCache(): void {
  mcpHarnessCache = undefined;
}

const JSON_HEADERS = { "content-type": "application/json; charset=utf-8" };

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body, null, 2), { status, headers: JSON_HEADERS });
}

async function readBodyJson(request: Request): Promise<Record<string, unknown>> {
  try {
    const body: unknown = await request.json();
    return body && typeof body === "object" && !Array.isArray(body)
      ? (body as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

/**
 * Human-gated OTOI proposal endpoints — behind the same bearer-token gate as /mcp.
 * Approval/rejection require the human-held API token AND the explicit
 * "[Approve]"/"[Reject]" confirmation string (ADR-001 Decision R8).
 */
async function handleOtoiProposals(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url);
  const segments = url.pathname
    .slice("/governance/otoi/proposals".length)
    .split("/")
    .filter(Boolean);
  const method = request.method.toUpperCase();
  const store = otoiUpdateStore(env);
  const proposalId = segments.length > 0 ? segments[0] : null;

  try {
    // Collection: GET lists staged proposals. Staging happens via the MCP tool only.
    if (segments.length === 0) {
      if (method !== "GET") {
        return json(405, {
          error: "Proposals are staged via the asfdk_propose_otoi_update MCP tool. Use GET to list staged proposals.",
        });
      }
      const proposals = await listOtoiUpdates(store, 50);
      return json(200, { proposals });
    }

    // Item status: GET /governance/otoi/proposals/{id}
    if (segments.length === 1 && method === "GET") {
      const id = segments[0];
      if (id === undefined) return json(404, { error: "Proposal not found." });
      const proposal = await getOtoiUpdateStatus(store, id);
      return proposal ? json(200, { proposal }) : json(404, { error: "Proposal not found." });
    }

    // Human gate: POST /governance/otoi/proposals/{id}/approve|reject
    if (
      segments.length === 2 &&
      method === "POST" &&
      (segments[1] === "approve" || segments[1] === "reject")
    ) {
      const decision = segments[1] === "approve" ? "approve" : "reject";
      const body = await readBodyJson(request);
      const confirmation = typeof body.confirmation === "string" ? body.confirmation : "";
      const id = segments[0];
      if (id === undefined) return json(404, { error: "Proposal not found." });
      const decidedBy = typeof body.decided_by === "string" ? body.decided_by : undefined;
      let result: OtoiDecisionResult;
      try {
        result = await decideOtoiUpdate(store, id, decision, confirmation, decidedBy);
      } catch (error) {
        if (error instanceof OtoiPublicationFinalizationError) {
          // KV already changed even though D1 finalization failed. Rebuild from
          // the published charter and preserve the specific retry error below.
          invalidateMcpHarnessCache();
        }
        throw error;
      }
      if (result.status === "committed") {
        // Charter published to KV — drop the memoized harness so subsequent
        // requests in this isolate resolve the new charter. Other isolates
        // converge via the bounded revalidation in getMcpHarness().
        invalidateMcpHarnessCache();
      }
      return json(200, result);
    }

    return json(404, { error: "Not found." });
  } catch (error) {
    // Decision/validation failures leave KV untouched. The finalization error
    // above explicitly reports the one case where KV published but D1 did not.
    return json(400, {
      error: error instanceof Error ? error.message : String(error),
      proposal_id: proposalId,
    });
  }
}

// Stateless Streamable HTTP requires a fresh server + transport per request;
// the SDK throws "Stateless transport cannot be reused across requests" otherwise.
// Only the harness (expensive ASFDK init) is memoized and shared.
async function handleMcpRequest(request: Request, env: Env): Promise<Response> {
  const server = createMcpServer(await getMcpHarness(env), {
    // OtoiProposalResult is an interface (no implicit index signature), so cast to
    // the Record shape the shared MCP registration expects for structured output.
    proposeOtoiUpdate: (input) =>
      proposeOtoiUpdate(otoiUpdateStore(env), input).then(
        (result) => result as unknown as Record<string, unknown>,
      ),
  });
  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
  });
  await server.connect(transport);
  // Do not close() here: handleRequest returns a streamed Response whose body is
  // still being produced after this returns. Closing would abort the stream and
  // truncate the body. The per-request server/transport are GC'd once the
  // response completes.
  return transport.handleRequest(request);
}

export default {
  async fetch(request: Request, env: Env) {
    const authorized = authorizeRequest(request, env);
    if (authorized instanceof Response) {
      return authorized;
    }

    const url = new URL(request.url);
    if (url.pathname === MCP_PATH) {
      return handleMcpRequest(request, env);
    }
    if (
      url.pathname === "/governance/otoi/proposals" ||
      url.pathname.startsWith("/governance/otoi/proposals/")
    ) {
      return handleOtoiProposals(request, env);
    }

    return (
      (await routeAgentRequest(request, env)) ??
      new Response("Not found", { status: 404 })
    );
  },
} satisfies ExportedHandler<Env>;
