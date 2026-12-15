import type { PGlite } from "@electric-sql/pglite";
import { settleShopStarsInvoice } from "../blueprints/shop-engine.ts";
import { appendChatMessage, updateFsmSession } from "../db/helpers.ts";
import type { BlueprintId, TelegramUser } from "../types/protocol.ts";

export async function adminUpdateOrderStatus(
  db: PGlite,
  userId: number,
  orderId: string,
  nextStatus: "preparing" | "shipped" | "refunded",
): Promise<{ notice: string; sqlSummary: string }> {
  const res = await db.query<{
    id: string;
    total_stars: number;
    items_summary: string;
    payment_charge_id: string | null;
  }>(
    `UPDATE shop_orders
     SET status = $1, updated_at = NOW()
     WHERE id = $2
     RETURNING id, total_stars, items_summary, payment_charge_id`,
    [nextStatus, orderId],
  );
  const row = res.rows[0];
  if (!row) {
    throw new Error(`Order ${orderId} not found.`);
  }

  const pushCopy =
    nextStatus === "preparing"
      ? `Merchant Admin update: ${row.id} (${row.items_summary}) is now roasting & packing.`
      : nextStatus === "shipped"
        ? `Order ${row.id} shipped! Courier dispatch manifest #TRK-${row.id.slice(-4)} pushed from Merchant Admin.`
        : `Order ${row.id} refunded (${row.total_stars} Stars returned via bot.refund_star_payment${row.payment_charge_id ? ` · ${row.payment_charge_id}` : ""}).`;

  const nextFsm = `ShopStates:order_${nextStatus}`;
  await updateFsmSession(db, userId, "shop", nextFsm, { orderId, status: nextStatus });
  await appendChatMessage(db, {
    blueprint: "shop",
    sender: "bot",
    senderLabel: "SampleRoasteryBot (Admin Push)",
    text: pushCopy,
    fsmBadge: nextFsm,
  });

  return {
    notice: `Order ${orderId} marked "${nextStatus}" and pushed to Telegram chat.`,
    sqlSummary: `UPDATE shop_orders SET status='${nextStatus}', updated_at=NOW() WHERE id='${orderId}'`,
  };
}

export async function adminTestDuplicatePaymentWebhook(
  db: PGlite,
  user: TelegramUser,
  orderId: string,
): Promise<{ notice: string; sqlSummary: string }> {
  const res = await db.query<{ payment_charge_id: string | null }>(
    `SELECT payment_charge_id FROM shop_orders WHERE id = $1`,
    [orderId],
  );
  const existingCharge = res.rows[0]?.payment_charge_id;
  if (!existingCharge) {
    throw new Error(`Order ${orderId} has no settled Telegram Stars payment_charge_id to replay.`);
  }

  const replayOutcome = await settleShopStarsInvoice(db, user, orderId, existingCharge);
  await appendChatMessage(db, {
    blueprint: "shop",
    sender: "system",
    senderLabel: "Webhook Idempotency Guard",
    text: `Replayed duplicate successful_payment for ${orderId} (charge_id=${existingCharge}) -> Blocked by Postgres UNIQUE(payment_charge_id) (SQLSTATE 23505). Stock unchanged.`,
  });

  return {
    notice: replayOutcome.duplicateBlocked
      ? `Duplicate charge ${existingCharge} rejected by UNIQUE(payment_charge_id) — 0 extra stock deducted.`
      : `Charge ${existingCharge} processed.`,
    sqlSummary: replayOutcome.sqlSummary,
  };
}

export async function adminSendBookingReminder(
  db: PGlite,
  userId: number,
  appointmentId: string,
): Promise<{ notice: string; sqlSummary: string }> {
  const res = await db.query<{
    id: string;
    slot_start: string;
    client_name: string;
    resource_id: string;
  }>(
    `UPDATE booking_appointments
     SET reminder_sent = TRUE,
         status = CASE WHEN status = 'confirmed' THEN 'reminded' ELSE status END
     WHERE id = $1
     RETURNING id, slot_start, client_name, resource_id`,
    [appointmentId],
  );
  const row = res.rows[0];
  if (!row) {
    throw new Error(`Appointment ${appointmentId} not found.`);
  }

  const resNameQuery = await db.query<{ name: string }>(`SELECT name FROM booking_resources WHERE id = $1`, [
    row.resource_id,
  ]);
  const doctorName = resNameQuery.rows[0]?.name ?? row.resource_id;
  const displayTime = row.slot_start.split("T")[1] ?? row.slot_start;

  await updateFsmSession(db, userId, "booking", "BookingStates:reminder_dispatched", {
    appointmentId,
    displayTime,
  });

  await appendChatMessage(db, {
    blueprint: "booking",
    sender: "bot",
    senderLabel: "SampleClinicBot (Staff Reminder)",
    text: `24h Reminder (${row.id}): ${row.client_name} is scheduled with ${doctorName} at ${displayTime}. Tap below if you need to free the slot.`,
    inlineKeyboard: [[{ text: `Cancel ${row.id}`, callbackData: `booking:cancel:${row.id}` }]],
    fsmBadge: "BookingStates:reminder_dispatched",
  });

  return {
    notice: `Dispatched 24h reminder for ${appointmentId} into Telegram chat.`,
    sqlSummary: `UPDATE booking_appointments SET reminder_sent=TRUE, status='reminded' WHERE id='${appointmentId}'`,
  };
}

export async function adminReplySupportTicket(
  db: PGlite,
  userId: number,
  ticketId: string,
  rawReply: string,
): Promise<{ notice: string; sqlSummary: string }> {
  const reply = rawReply.trim();
  if (!reply) {
    throw new Error("Write a staff reply before resolving the escalation.");
  }

  const res = await db.query<{ id: string; question: string }>(
    `UPDATE support_tickets
     SET status = 'resolved',
         staff_reply = $1,
         updated_at = NOW()
     WHERE id = $2
     RETURNING id, question`,
    [reply, ticketId],
  );
  const row = res.rows[0];
  if (!row) {
    throw new Error(`Support ticket ${ticketId} not found.`);
  }

  await updateFsmSession(db, userId, "support", "SupportStates:operator_replied", { ticketId });
  await appendChatMessage(db, {
    blueprint: "support",
    sender: "bot",
    senderLabel: "SampleSupportBot (Human Operator)",
    text: `Staff reply on ${row.id}:\n"${reply}"\n\nTicket marked resolved in Postgres.`,
    fsmBadge: "SupportStates:operator_replied",
  });

  return {
    notice: `Sent staff reply for ${ticketId} and marked resolved.`,
    sqlSummary: `UPDATE support_tickets SET status='resolved', staff_reply=$1 WHERE id='${ticketId}'`,
  };
}

export async function adminDispatchBroadcast(
  db: PGlite,
  blueprint: BlueprintId,
  rawMessage: string,
  attachMiniAppCta: boolean,
): Promise<{ notice: string; sqlSummary: string }> {
  const text = rawMessage.trim();
  if (!text) {
    throw new Error("Enter a broadcast announcement message.");
  }

  const ctaLabel =
    blueprint === "shop"
      ? "Open Mini Shop"
      : blueprint === "booking"
        ? "Open Booking Calendar"
        : "Open AI Support Desk";

  await appendChatMessage(db, {
    blueprint,
    sender: "bot",
    senderLabel: "Merchant Broadcast (aiogram 3)",
    text: `[Broadcast · Rate-limited 25 msg/sec]\n${text}`,
    inlineKeyboard: attachMiniAppCta
      ? [[{ text: ctaLabel, webAppBlueprint: blueprint, variant: "primary" }]]
      : undefined,
  });

  return {
    notice: `Broadcast delivered to ${blueprint} Telegram chat.`,
    sqlSummary: `INSERT INTO chat_messages (blueprint='${blueprint}', sender='bot', body_text=$broadcast)`,
  };
}
