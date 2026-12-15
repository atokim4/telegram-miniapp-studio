import type { PGlite } from "@electric-sql/pglite";
import { appendChatMessage, makeStudioId, type SqlExecutor, updateFsmSession } from "../db/helpers.ts";
import type {
  StarsInvoicePayload,
  SupportBlueprintSnapshot,
  SupportKbArticle,
  SupportQuotaWallet,
  SupportTicketRow,
  SupportTurnPreview,
  TelegramUser,
} from "../types/protocol.ts";

let ticketSeq = 902;

export function resetSupportEngineMemory(): void {
  ticketSeq = 902;
}

function nextTicketId(): string {
  const id = `TKT-${ticketSeq}`;
  ticketSeq += 1;
  return id;
}

export async function readSupportSnapshot(db: SqlExecutor, userId: number): Promise<SupportBlueprintSnapshot> {
  const walletRes = await db.query<{
    user_id: string | number;
    plan_tier: SupportQuotaWallet["planTier"];
    daily_limit: number;
    used_today: number;
    upgraded_charge_id: string | null;
  }>(
    `SELECT user_id, plan_tier, daily_limit, used_today, upgraded_charge_id FROM support_quota_wallets WHERE user_id = $1`,
    [userId],
  );

  const w = walletRes.rows[0];
  const dailyLimit = Number(w?.daily_limit ?? 3);
  const usedToday = Number(w?.used_today ?? 0);
  const wallet: SupportQuotaWallet = {
    userId,
    planTier: w?.plan_tier ?? "free",
    dailyLimit,
    usedToday,
    remainingToday: Math.max(0, dailyLimit - usedToday),
    upgradedChargeId: w?.upgraded_charge_id ?? null,
  };

  const kbRes = await db.query<{
    id: string;
    topic: string;
    title: string;
    answer_body: string;
    citation_ref: string;
  }>(`SELECT id, topic, title, answer_body, citation_ref FROM support_kb_articles ORDER BY sort_order ASC`);

  const kbArticles: SupportKbArticle[] = kbRes.rows.map((k) => ({
    id: k.id,
    topic: k.topic,
    title: k.title,
    answerBody: k.answer_body,
    citationRef: k.citation_ref,
  }));

  const ticketsRes = await db.query<{
    id: string;
    user_id: string | number;
    customer_name: string;
    question: string;
    ai_draft: string;
    matched_tool: string;
    status: SupportTicketRow["status"];
    staff_reply: string | null;
    created_at: string | Date;
    updated_at: string | Date;
  }>(
    `SELECT id, user_id, customer_name, question, ai_draft, matched_tool, status, staff_reply, created_at, updated_at
     FROM support_tickets
     ORDER BY created_at DESC
     LIMIT 12`,
  );

  const tickets: SupportTicketRow[] = ticketsRes.rows.map((t) => ({
    id: t.id,
    userId: Number(t.user_id),
    customerName: t.customer_name,
    question: t.question,
    aiDraft: t.ai_draft,
    matchedTool: t.matched_tool,
    status: t.status,
    staffReply: t.staff_reply,
    createdAtIso: t.created_at instanceof Date ? t.created_at.toISOString() : String(t.created_at),
    updatedAtIso: t.updated_at instanceof Date ? t.updated_at.toISOString() : String(t.updated_at),
  }));

  const turnsRes = await db.query<{
    question: string;
    answer: string;
    matched_tool: string;
    citation_ref: string | null;
    quota_blocked: boolean;
  }>(
    `SELECT question, answer, matched_tool, citation_ref, quota_blocked
     FROM support_turns
     WHERE user_id = $1
     ORDER BY seq DESC
     LIMIT 6`,
    [userId],
  );

  const recentTurns: SupportTurnPreview[] = turnsRes.rows.map((tr) => ({
    question: tr.question,
    answer: tr.answer,
    matchedTool: tr.matched_tool,
    citationRef: tr.citation_ref,
    quotaBlocked: Boolean(tr.quota_blocked),
  }));

  return {
    wallet,
    kbArticles,
    tickets,
    recentTurns,
  };
}

export async function askSupportAssistant(
  db: PGlite,
  user: TelegramUser,
  rawQuestion: string,
): Promise<{ quotaBlocked: boolean; matchedTool: string; sqlSummary: string }> {
  const question = rawQuestion.trim();
  if (!question) {
    throw new Error("Enter a support question first.");
  }

  return db.transaction(async (tx) => {
    const walletRes = await tx.query<{
      plan_tier: "free" | "pro_stars";
      daily_limit: number;
      used_today: number;
    }>(`SELECT plan_tier, daily_limit, used_today FROM support_quota_wallets WHERE user_id = $1 FOR UPDATE`, [
      user.id,
    ]);

    const wallet = walletRes.rows[0] ?? { plan_tier: "free" as const, daily_limit: 3, used_today: 0 };
    if (Number(wallet.used_today) >= Number(wallet.daily_limit)) {
      const msg =
        `Daily free AI quota reached (${wallet.used_today}/${wallet.daily_limit} requests used in Postgres ledger). ` +
        `Upgrade to Pro (50 Stars -> 25/day) or escalate directly to a human operator.`;

      await tx.query(
        `INSERT INTO support_turns (user_id, question, answer, matched_tool, citation_ref, quota_blocked)
         VALUES ($1, $2, $3, 'quota_ledger_gate', NULL, TRUE)`,
        [user.id, question, msg],
      );

      await updateFsmSession(tx, user.id, "support", "SupportStates:quota_exhausted", {
        usedToday: wallet.used_today,
        dailyLimit: wallet.daily_limit,
      });

      await appendChatMessage(tx, {
        blueprint: "support",
        sender: "user",
        senderLabel: `${user.first_name} M.`,
        text: question,
      });

      await appendChatMessage(tx, {
        blueprint: "support",
        sender: "bot",
        senderLabel: "SampleSupportBot (aiogram 3)",
        text: msg,
        inlineKeyboard: [
          [
            { text: "Upgrade Quota (50 Stars)", callbackData: "support:upgrade_pro", variant: "stars" },
            { text: "Escalate to Human Staff", callbackData: "support:escalate_last" },
          ],
        ],
        fsmBadge: "SupportStates:quota_exhausted",
      });

      return {
        quotaBlocked: true,
        matchedTool: "quota_ledger_gate",
        sqlSummary: `SELECT used_today, daily_limit FROM support_quota_wallets WHERE user_id=${user.id} FOR UPDATE -> 429 QUOTA_EXHAUSTED (${wallet.used_today}/${wallet.daily_limit})`,
      };
    }

    // Consume 1 unit in PGlite quota ledger
    await tx.query(
      `UPDATE support_quota_wallets
       SET used_today = used_today + 1, updated_at = NOW()
       WHERE user_id = $1`,
      [user.id],
    );

    const lower = question.toLowerCase();
    let matchedTool = "search_kb_articles";
    let answer = "";
    let citationRef: string | null = null;

    if (lower.includes("ord-") || lower.includes("order") || lower.includes("ship") || lower.includes("where is")) {
      matchedTool = "lookup_order_status(user_id)";
      const ordRes = await tx.query<{ id: string; status: string; total_stars: number; items_summary: string }>(
        `SELECT id, status, total_stars, items_summary
         FROM shop_orders
         WHERE user_id = $1
         ORDER BY created_at DESC
         LIMIT 1`,
        [user.id],
      );
      const latestOrder = ordRes.rows[0];
      if (latestOrder) {
        answer =
          `Tool lookup_order_status found ${latestOrder.id}: status="${latestOrder.status}" (${latestOrder.total_stars} Stars · ${latestOrder.items_summary}). ` +
          `Orders placed before 16:00 UTC+5 ship same-day.`;
        citationRef = "sql:shop_orders + docs/fulfillment-sla.md#cutoff";
      }
    }

    if (!answer) {
      const kbRes = await tx.query<{
        title: string;
        keywords: string;
        answer_body: string;
        citation_ref: string;
      }>(`SELECT title, keywords, answer_body, citation_ref FROM support_kb_articles ORDER BY sort_order ASC`);

      const tokens = lower.split(/[^a-z0-9_]+/).filter((t) => t.length >= 3);
      let bestScore = 0;
      let bestKb: (typeof kbRes.rows)[number] | null = null;

      for (const row of kbRes.rows) {
        const hay = `${row.title} ${row.keywords} ${row.answer_body}`.toLowerCase();
        let score = 0;
        for (const tok of tokens) {
          if (hay.includes(tok)) score += 1;
        }
        if (score > bestScore) {
          bestScore = score;
          bestKb = row;
        }
      }

      if (bestKb && bestScore > 0) {
        matchedTool = "search_kb_articles";
        answer = `${bestKb.answer_body} [Source: ${bestKb.citation_ref}]`;
        citationRef = bestKb.citation_ref;
      } else {
        matchedTool = "fallback_refusal_guard";
        answer =
          "I do not have a verified KB article matching that question. Click 'Escalate to Human Operator' to route your question directly into the Merchant Admin queue.";
        citationRef = null;
      }
    }

    await tx.query(
      `INSERT INTO support_turns (user_id, question, answer, matched_tool, citation_ref, quota_blocked)
       VALUES ($1, $2, $3, $4, $5, FALSE)`,
      [user.id, question, answer, matchedTool, citationRef],
    );

    const nextUsed = Number(wallet.used_today) + 1;
    await updateFsmSession(tx, user.id, "support", "SupportStates:answered_grounded", {
      matchedTool,
      usedToday: nextUsed,
      dailyLimit: wallet.daily_limit,
    });

    await appendChatMessage(tx, {
      blueprint: "support",
      sender: "user",
      senderLabel: `${user.first_name} M.`,
      text: question,
    });

    await appendChatMessage(tx, {
      blueprint: "support",
      sender: "bot",
      senderLabel: "SampleSupportBot (aiogram 3)",
      text: `${answer}\n\nQuota ledger: ${nextUsed}/${wallet.daily_limit} daily requests used.`,
      inlineKeyboard: [[{ text: "Escalate to Human Staff", callbackData: "support:escalate_last" }]],
      fsmBadge: "SupportStates:answered_grounded",
    });

    return {
      quotaBlocked: false,
      matchedTool,
      sqlSummary: `BEGIN; UPDATE support_quota_wallets SET used_today = ${nextUsed}/${wallet.daily_limit}; Tool=${matchedTool}; COMMIT`,
    };
  });
}

export async function startSupportProUpgradeInvoice(
  db: PGlite,
  user: TelegramUser,
): Promise<{ invoice: StarsInvoicePayload; sqlSummary: string }> {
  const invoice: StarsInvoicePayload = {
    invoiceId: makeStudioId("inv-sup"),
    blueprint: "support",
    referenceId: `PRO-${user.id}`,
    title: "Pro AI Support Quota (25 requests / day)",
    description: "Unlocks 25 grounded AI tool-calling queries/day + priority operator handoff.",
    amountStars: 50,
    currency: "XTR",
    status: "pending",
  };

  await updateFsmSession(db, user.id, "support", "SupportStates:awaiting_stars_upgrade", {
    invoiceId: invoice.invoiceId,
    amountStars: 50,
  });

  await appendChatMessage(db, {
    blueprint: "support",
    sender: "bot",
    senderLabel: "SampleSupportBot (aiogram 3)",
    text: "Telegram Stars invoice issued: Upgrade to Pro AI Quota (50 XTR -> 25 daily queries). Confirm in the Stars modal.",
    starsInvoice: invoice,
    fsmBadge: "SupportStates:awaiting_stars_upgrade",
  });

  return {
    invoice,
    sqlSummary: `bot.send_invoice(currency='XTR', amount=50, payload='PRO-${user.id}')`,
  };
}

export async function settleSupportProUpgrade(
  db: PGlite,
  user: TelegramUser,
): Promise<{ chargeId: string; sqlSummary: string }> {
  const chargeId = `stx_pro_quota_${Date.now().toString(36)}`;
  await db.transaction(async (tx) => {
    await tx.query(
      `UPDATE support_quota_wallets
       SET plan_tier = 'pro_stars',
           daily_limit = 25,
           upgraded_charge_id = $1,
           updated_at = NOW()
       WHERE user_id = $2`,
      [chargeId, user.id],
    );

    await updateFsmSession(tx, user.id, "support", "SupportStates:pro_active", {
      planTier: "pro_stars",
      dailyLimit: 25,
      chargeId,
    });

    await appendChatMessage(tx, {
      blueprint: "support",
      sender: "bot",
      senderLabel: "SampleSupportBot (aiogram 3)",
      text: `Pro Quota activated (50 Stars · charge ${chargeId}). Your Postgres quota wallet now allows 25 requests/day.`,
      fsmBadge: "SupportStates:pro_active",
    });
  });

  return {
    chargeId,
    sqlSummary: `UPDATE support_quota_wallets SET plan_tier='pro_stars', daily_limit=25, upgraded_charge_id='${chargeId}' WHERE user_id=${user.id}`,
  };
}

export async function escalateSupportToHuman(
  db: PGlite,
  user: TelegramUser,
  rawQuestion: string,
): Promise<{ ticketId: string; sqlSummary: string }> {
  let question = rawQuestion.trim();
  if (!question) {
    const lastTurn = await db.query<{ question: string }>(
      `SELECT question FROM support_turns WHERE user_id = $1 ORDER BY seq DESC LIMIT 1`,
      [user.id],
    );
    question = lastTurn.rows[0]?.question ?? "Requesting human operator review on account & order setup.";
  }

  const ticketId = nextTicketId();
  const customerName = `${user.first_name}${user.last_name ? ` ${user.last_name}` : ""} (@${user.username})`;

  await db.transaction(async (tx) => {
    await tx.query(
      `INSERT INTO support_tickets
        (id, user_id, customer_name, question, ai_draft, matched_tool, status)
       VALUES ($1, $2, $3, $4, $5, 'escalate_to_human', 'open_escalated')`,
      [
        ticketId,
        user.id,
        customerName,
        question,
        "Context attached from PGlite session (recent order & quota state) for 1-click operator reply in Pane 3.",
      ],
    );

    await updateFsmSession(tx, user.id, "support", "SupportStates:escalated_to_operator", {
      ticketId,
    });

    await appendChatMessage(tx, {
      blueprint: "support",
      sender: "bot",
      senderLabel: "SampleSupportBot (aiogram 3)",
      text: `Escalated to human operator as ticket ${ticketId}. Switch to Pane 3 (Merchant Admin) to send a live staff reply back into this chat.`,
      fsmBadge: "SupportStates:escalated_to_operator",
    });
  });

  return {
    ticketId,
    sqlSummary: `INSERT INTO support_tickets (id='${ticketId}', status='open_escalated', user_id=${user.id})`,
  };
}
