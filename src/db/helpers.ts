import type { PGlite, Transaction } from "@electric-sql/pglite";
import type {
  AdminMetricsSummary,
  BlueprintId,
  ChatMessage,
  FsmSessionSnapshot,
  InlineKeyboardButton,
  ProtocolTraceEntry,
  StarsInvoicePayload,
} from "../types/protocol.ts";

export type SqlExecutor = Pick<PGlite, "query"> | Pick<Transaction, "query">;

let idCounter = 1000;

export function makeStudioId(prefix: string): string {
  idCounter += 1;
  return `${prefix}-${Date.now().toString(36)}-${idCounter}`;
}

export class ReplayNonceConflictError extends Error {
  readonly queryId: string;
  readonly consumedAtIso: string;

  constructor(queryId: string, consumedAtIso: string) {
    super(`Replay detected: query_id "${queryId}" was already consumed at ${consumedAtIso}.`);
    this.name = "ReplayNonceConflictError";
    this.queryId = queryId;
    this.consumedAtIso = consumedAtIso;
  }
}

export function isPgUniqueViolation(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const code = (err as { code?: unknown }).code;
  if (code === "23505") return true;
  const msg = err instanceof Error ? err.message : String(err);
  return msg.includes("duplicate key value violates unique constraint");
}

export async function consumeReplayNonce(
  db: SqlExecutor,
  queryId: string,
  userId: number,
  endpoint: string,
): Promise<void> {
  try {
    await db.query(
      `INSERT INTO auth_replay_nonces (query_id, user_id, endpoint)
       VALUES ($1, $2, $3)`,
      [queryId, userId, endpoint],
    );
  } catch (err) {
    if (isPgUniqueViolation(err)) {
      const existing = await db.query<{ consumed_at: string | Date }>(
        `SELECT consumed_at FROM auth_replay_nonces WHERE query_id = $1`,
        [queryId],
      );
      const rawTs = existing.rows[0]?.consumed_at;
      const iso = rawTs instanceof Date ? rawTs.toISOString() : String(rawTs ?? new Date().toISOString());
      throw new ReplayNonceConflictError(queryId, iso);
    }
    throw err;
  }
}

export async function updateFsmSession(
  db: SqlExecutor,
  userId: number,
  blueprint: BlueprintId,
  fsmState: string,
  stateData: Record<string, unknown> = {},
): Promise<FsmSessionSnapshot> {
  const res = await db.query<{
    user_id: string | number;
    blueprint: BlueprintId;
    fsm_state: string;
    state_data: Record<string, unknown>;
    updated_at: string | Date;
  }>(
    `INSERT INTO bot_fsm_sessions (user_id, blueprint, fsm_state, state_data, updated_at)
     VALUES ($1, $2, $3, $4::jsonb, NOW())
     ON CONFLICT (user_id) DO UPDATE
       SET blueprint = EXCLUDED.blueprint,
           fsm_state = EXCLUDED.fsm_state,
           state_data = EXCLUDED.state_data,
           updated_at = NOW()
     RETURNING user_id, blueprint, fsm_state, state_data, updated_at`,
    [userId, blueprint, fsmState, JSON.stringify(stateData)],
  );
  const row = res.rows[0]!;
  return {
    userId: Number(row.user_id),
    blueprint: row.blueprint,
    fsmState: row.fsm_state,
    stateData: row.state_data ?? {},
    updatedAtIso: row.updated_at instanceof Date ? row.updated_at.toISOString() : String(row.updated_at),
  };
}

export async function readFsmSession(db: SqlExecutor, userId: number): Promise<FsmSessionSnapshot> {
  const res = await db.query<{
    user_id: string | number;
    blueprint: BlueprintId;
    fsm_state: string;
    state_data: Record<string, unknown>;
    updated_at: string | Date;
  }>(`SELECT user_id, blueprint, fsm_state, state_data, updated_at FROM bot_fsm_sessions WHERE user_id = $1`, [
    userId,
  ]);

  const row = res.rows[0];
  if (!row) {
    return updateFsmSession(db, userId, "shop", "ShopStates:browsing_catalog", {});
  }
  return {
    userId: Number(row.user_id),
    blueprint: row.blueprint,
    fsmState: row.fsm_state,
    stateData: row.state_data ?? {},
    updatedAtIso: row.updated_at instanceof Date ? row.updated_at.toISOString() : String(row.updated_at),
  };
}

export async function appendChatMessage(
  db: SqlExecutor,
  input: {
    blueprint: BlueprintId;
    sender: "user" | "bot" | "system";
    senderLabel: string;
    text: string;
    codeBlock?: string;
    inlineKeyboard?: InlineKeyboardButton[][];
    starsInvoice?: StarsInvoicePayload;
    fsmBadge?: string;
  },
): Promise<ChatMessage> {
  const id = makeStudioId("msg");
  const res = await db.query<{ created_at: string | Date }>(
    `INSERT INTO chat_messages
      (id, blueprint, sender, sender_label, body_text, code_block, inline_keyboard_json, stars_invoice_json, fsm_badge)
     VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8::jsonb, $9)
     RETURNING created_at`,
    [
      id,
      input.blueprint,
      input.sender,
      input.senderLabel,
      input.text,
      input.codeBlock ?? null,
      input.inlineKeyboard ? JSON.stringify(input.inlineKeyboard) : null,
      input.starsInvoice ? JSON.stringify(input.starsInvoice) : null,
      input.fsmBadge ?? null,
    ],
  );
  const rawCreated = res.rows[0]?.created_at;
  return {
    id,
    blueprint: input.blueprint,
    sender: input.sender,
    senderLabel: input.senderLabel,
    text: input.text,
    codeBlock: input.codeBlock,
    inlineKeyboard: input.inlineKeyboard,
    starsInvoice: input.starsInvoice,
    fsmBadge: input.fsmBadge,
    createdAtIso:
      rawCreated instanceof Date ? rawCreated.toISOString() : String(rawCreated ?? new Date().toISOString()),
  };
}

export async function readChatMessages(db: SqlExecutor, blueprint: BlueprintId): Promise<ChatMessage[]> {
  const res = await db.query<{
    id: string;
    blueprint: BlueprintId;
    sender: "user" | "bot" | "system";
    sender_label: string;
    body_text: string;
    code_block: string | null;
    inline_keyboard_json: InlineKeyboardButton[][] | null;
    stars_invoice_json: StarsInvoicePayload | null;
    fsm_badge: string | null;
    created_at: string | Date;
  }>(
    `SELECT id, blueprint, sender, sender_label, body_text, code_block, inline_keyboard_json, stars_invoice_json, fsm_badge, created_at
     FROM chat_messages
     WHERE blueprint = $1
     ORDER BY seq ASC
     LIMIT 60`,
    [blueprint],
  );

  return res.rows.map((r) => ({
    id: r.id,
    blueprint: r.blueprint,
    sender: r.sender,
    senderLabel: r.sender_label,
    text: r.body_text,
    codeBlock: r.code_block ?? undefined,
    inlineKeyboard: r.inline_keyboard_json ?? undefined,
    starsInvoice: r.stars_invoice_json ?? undefined,
    fsmBadge: r.fsm_badge ?? undefined,
    createdAtIso: r.created_at instanceof Date ? r.created_at.toISOString() : String(r.created_at),
  }));
}

export async function recordProtocolTrace(
  db: SqlExecutor,
  input: {
    source: ProtocolTraceEntry["source"];
    action: string;
    sqlSummary: string;
    httpStatus: number;
    verdict: string;
    durationMs: number;
  },
): Promise<void> {
  const id = makeStudioId("trc");
  await db.query(
    `INSERT INTO protocol_traces (id, source, action_name, sql_summary, http_status, verdict, duration_ms)
     VALUES ($1, $2, $3, $4, $5, $6, $7)`,
    [
      id,
      input.source,
      input.action,
      input.sqlSummary,
      input.httpStatus,
      input.verdict,
      Number(input.durationMs.toFixed(2)),
    ],
  );
}

export async function readProtocolTraces(db: SqlExecutor): Promise<ProtocolTraceEntry[]> {
  const res = await db.query<{
    id: string;
    source: ProtocolTraceEntry["source"];
    action_name: string;
    sql_summary: string;
    http_status: number;
    verdict: string;
    duration_ms: string | number;
    created_at: string | Date;
  }>(
    `SELECT id, source, action_name, sql_summary, http_status, verdict, duration_ms, created_at
     FROM protocol_traces
     ORDER BY seq DESC
     LIMIT 14`,
  );

  return res.rows.map((r) => ({
    id: r.id,
    source: r.source,
    action: r.action_name,
    sqlSummary: r.sql_summary,
    httpStatus: Number(r.http_status),
    verdict: r.verdict,
    durationMs: Number(r.duration_ms),
    timestampIso: r.created_at instanceof Date ? r.created_at.toISOString() : String(r.created_at),
  }));
}

export async function readAdminMetrics(db: SqlExecutor): Promise<AdminMetricsSummary> {
  const [ordersRes, bookingsRes, ticketsRes, blockedRes, noncesRes] = await Promise.all([
    db.query<{ paid_count: string | number; revenue_stars: string | number }>(
      `SELECT COUNT(*)::int AS paid_count, COALESCE(SUM(total_stars), 0)::int AS revenue_stars
       FROM shop_orders
       WHERE status IN ('paid', 'preparing', 'shipped')`,
    ),
    db.query<{ active_count: string | number }>(
      `SELECT COUNT(*)::int AS active_count
       FROM booking_appointments
       WHERE status IN ('confirmed', 'reminded')`,
    ),
    db.query<{ open_count: string | number }>(
      `SELECT COUNT(*)::int AS open_count
       FROM support_tickets
       WHERE status = 'open_escalated'`,
    ),
    db.query<{ blocked_count: string | number }>(
      `SELECT COUNT(*)::int AS blocked_count FROM security_blocked_events`,
    ),
    db.query<{ nonces_count: string | number }>(`SELECT COUNT(*)::int AS nonces_count FROM auth_replay_nonces`),
  ]);

  return {
    paidOrdersCount: Number(ordersRes.rows[0]?.paid_count ?? 0),
    paidRevenueStars: Number(ordersRes.rows[0]?.revenue_stars ?? 0),
    activeBookingsCount: Number(bookingsRes.rows[0]?.active_count ?? 0),
    openEscalationsCount: Number(ticketsRes.rows[0]?.open_count ?? 0),
    blockedAttacksCount: Number(blockedRes.rows[0]?.blocked_count ?? 0),
    replayNoncesStored: Number(noncesRes.rows[0]?.nonces_count ?? 0),
  };
}
