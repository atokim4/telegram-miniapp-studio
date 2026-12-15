import type { PGlite } from "@electric-sql/pglite";
import { cancelBookingAppointment, simulateConcurrentBookingRace } from "../blueprints/booking-engine.ts";
import { applyShopCoupon, readShopSnapshot } from "../blueprints/shop-engine.ts";
import {
  askSupportAssistant,
  escalateSupportToHuman,
  startSupportProUpgradeInvoice,
} from "../blueprints/support-engine.ts";
import { appendChatMessage, readAdminMetrics, readFsmSession, updateFsmSession } from "../db/helpers.ts";
import type { BlueprintId, ConcurrentRaceReport, StarsInvoicePayload, TelegramUser } from "../types/protocol.ts";

export interface BotRouterDispatchResult {
  switchedBlueprint?: BlueprintId;
  openedInvoice?: StarsInvoicePayload;
  raceReport?: ConcurrentRaceReport;
  sqlSummary: string;
  notice?: string;
}

function botNameForBlueprint(bp: BlueprintId): string {
  if (bp === "shop") return "SampleRoasteryBot (aiogram 3)";
  if (bp === "booking") return "SampleClinicBot (aiogram 3)";
  return "SampleSupportBot (aiogram 3)";
}

export async function handleSlashCommand(
  db: PGlite,
  user: TelegramUser,
  activeBlueprint: BlueprintId,
  rawCommand: string,
): Promise<BotRouterDispatchResult> {
  const cmd = rawCommand.trim().split(/\s+/)[0]?.toLowerCase() ?? "/start";

  if (cmd === "/shop") {
    await updateFsmSession(db, user.id, "shop", "ShopStates:browsing_catalog", { command: "/shop" });
    await appendChatMessage(db, {
      blueprint: "shop",
      sender: "user",
      senderLabel: `${user.first_name} M.`,
      text: "/shop",
    });
    const snap = await readShopSnapshot(db, user.id);
    await appendChatMessage(db, {
      blueprint: "shop",
      sender: "bot",
      senderLabel: botNameForBlueprint("shop"),
      text: `Catalog loaded (${snap.products.length} items in Postgres, ${snap.cart.length} line(s) in persistent cart). Open the Mini App or apply coupon ROAST15.`,
      inlineKeyboard: [
        [
          { text: "Open Mini Shop WebApp", webAppBlueprint: "shop", variant: "primary" },
          { text: "Apply ROAST15 (-15%)", callbackData: "shop:coupon:ROAST15" },
        ],
      ],
      fsmBadge: "ShopStates:browsing_catalog",
    });
    return {
      switchedBlueprint: "shop",
      sqlSummary: `UPDATE bot_fsm_sessions SET blueprint='shop', fsm_state='ShopStates:browsing_catalog'`,
    };
  }

  if (cmd === "/book") {
    await updateFsmSession(db, user.id, "booking", "BookingStates:selecting_slot", { command: "/book" });
    await appendChatMessage(db, {
      blueprint: "booking",
      sender: "user",
      senderLabel: `${user.first_name} M.`,
      text: "/book",
    });
    await appendChatMessage(db, {
      blueprint: "booking",
      sender: "bot",
      senderLabel: botNameForBlueprint("booking"),
      text: "Clinic slot calendar ready. Pick an open slot in Pane 2 or run the 2-user 14:00 concurrency race against Postgres UNIQUE(resource_id, slot_start).",
      inlineKeyboard: [
        [
          { text: "Open Booking Calendar", webAppBlueprint: "booking", variant: "primary" },
          { text: "Race Test 14:00 Slot", callbackData: "booking:race:14:00" },
        ],
      ],
      fsmBadge: "BookingStates:selecting_slot",
    });
    return {
      switchedBlueprint: "booking",
      sqlSummary: `UPDATE bot_fsm_sessions SET blueprint='booking', fsm_state='BookingStates:selecting_slot'`,
    };
  }

  if (cmd === "/support") {
    await updateFsmSession(db, user.id, "support", "SupportStates:awaiting_question", { command: "/support" });
    await appendChatMessage(db, {
      blueprint: "support",
      sender: "user",
      senderLabel: `${user.first_name} M.`,
      text: "/support",
    });
    await appendChatMessage(db, {
      blueprint: "support",
      sender: "bot",
      senderLabel: botNameForBlueprint("support"),
      text: "AI Support & Stars Quota Assistant ready. Type any question about initData HMAC, Stars refunds, or order #ORD-2401.",
      inlineKeyboard: [
        [
          { text: "Open Support Mini App", webAppBlueprint: "support", variant: "primary" },
          { text: "Upgrade Quota (50 Stars)", callbackData: "support:upgrade_pro", variant: "stars" },
        ],
      ],
      fsmBadge: "SupportStates:awaiting_question",
    });
    return {
      switchedBlueprint: "support",
      sqlSummary: `UPDATE bot_fsm_sessions SET blueprint='support', fsm_state='SupportStates:awaiting_question'`,
    };
  }

  if (cmd === "/status" || cmd === "/admin") {
    const [fsm, metrics] = await Promise.all([readFsmSession(db, user.id), readAdminMetrics(db)]);
    await appendChatMessage(db, {
      blueprint: activeBlueprint,
      sender: "user",
      senderLabel: `${user.first_name} M.`,
      text: cmd,
    });
    const statusText =
      cmd === "/admin"
        ? `Merchant Admin snapshot (Pane 3):\n• Paid orders: ${metrics.paidOrdersCount} (${metrics.paidRevenueStars} Stars settled)\n• Active clinic bookings: ${metrics.activeBookingsCount}\n• Open support escalations: ${metrics.openEscalationsCount}\n• Blocked initData/SQL attacks: ${metrics.blockedAttacksCount}`
        : `Live aiogram 3 FSM session:\n• Active state: ${fsm.fsmState}\n• Blueprint: ${activeBlueprint}\n• Replay nonces locked: ${metrics.replayNoncesStored}`;
    await appendChatMessage(db, {
      blueprint: activeBlueprint,
      sender: "bot",
      senderLabel: botNameForBlueprint(activeBlueprint),
      text: statusText,
      fsmBadge: fsm.fsmState,
    });
    return {
      sqlSummary: `SELECT fsm_state FROM bot_fsm_sessions WHERE user_id=${user.id}; SELECT COUNT(*) FROM shop_orders, booking_appointments, support_tickets`,
    };
  }

  // Default: /start or /help
  await appendChatMessage(db, {
    blueprint: activeBlueprint,
    sender: "user",
    senderLabel: `${user.first_name} M.`,
    text: cmd,
  });
  const nextState =
    activeBlueprint === "shop"
      ? "ShopStates:browsing_catalog"
      : activeBlueprint === "booking"
        ? "BookingStates:selecting_slot"
        : "SupportStates:awaiting_question";
  await updateFsmSession(db, user.id, activeBlueprint, nextState, { command: cmd });
  await appendChatMessage(db, {
    blueprint: activeBlueprint,
    sender: "bot",
    senderLabel: botNameForBlueprint(activeBlueprint),
    text:
      "Commands: /shop (E-Commerce Stars & Stripe handoff), /book (Transactional slot calendar + 2-user race), " +
      "/support (Grounded AI FAQ + Stars quota ledger), /status (FSM session), /admin (Merchant KPIs).",
    inlineKeyboard: [
      [
        { text: "Shop Blueprint", callbackData: "nav:shop" },
        { text: "Booking Blueprint", callbackData: "nav:booking" },
        { text: "AI Support Blueprint", callbackData: "nav:support" },
      ],
    ],
    fsmBadge: nextState,
  });
  return {
    sqlSummary: `UPSERT bot_fsm_sessions (user_id=${user.id}, fsm_state='${nextState}')`,
  };
}

export async function handleChatFreeText(
  db: PGlite,
  user: TelegramUser,
  activeBlueprint: BlueprintId,
  rawText: string,
): Promise<BotRouterDispatchResult> {
  const trimmed = rawText.trim();
  if (!trimmed) {
    throw new Error("Message cannot be empty.");
  }
  if (trimmed.startsWith("/")) {
    return handleSlashCommand(db, user, activeBlueprint, trimmed);
  }

  if (activeBlueprint === "support") {
    const res = await askSupportAssistant(db, user, trimmed);
    return { sqlSummary: res.sqlSummary };
  }

  await appendChatMessage(db, {
    blueprint: activeBlueprint,
    sender: "user",
    senderLabel: `${user.first_name} M.`,
    text: trimmed,
  });

  if (activeBlueprint === "shop") {
    const upper = trimmed.toUpperCase();
    if (upper === "ROAST15" || upper === "WELCOME20") {
      const couponRes = await applyShopCoupon(db, user.id, upper);
      await appendChatMessage(db, {
        blueprint: "shop",
        sender: "bot",
        senderLabel: botNameForBlueprint("shop"),
        text: `${couponRes.notice} Open the Mini App cart in Pane 2 to pay with Stars or Stripe handoff.`,
        fsmBadge: "ShopStates:coupon_applied",
      });
      return { sqlSummary: couponRes.sqlSummary, notice: couponRes.notice };
    }

    const foundRes = await db.query<{ title: string; price_stars: number; stock_qty: number }>(
      `SELECT title, price_stars, stock_qty
       FROM shop_products
       WHERE LOWER(title) LIKE $1 OR LOWER(category) LIKE $1
       ORDER BY sort_order ASC
       LIMIT 3`,
      [`%${trimmed.toLowerCase()}%`],
    );
    const matches =
      foundRes.rows.length > 0
        ? foundRes.rows.map((r) => `• ${r.title} (${r.price_stars} Stars · ${r.stock_qty} in stock)`).join("\n")
        : "No direct title match. Try typing 'espresso', 'scale', or coupon code 'ROAST15', or tap a product in Pane 2.";
    await appendChatMessage(db, {
      blueprint: "shop",
      sender: "bot",
      senderLabel: botNameForBlueprint("shop"),
      text: matches,
      fsmBadge: "ShopStates:browsing_catalog",
    });
    return {
      sqlSummary: `SELECT title, price_stars, stock_qty FROM shop_products WHERE LOWER(title) LIKE '%${trimmed.slice(0, 18).toLowerCase()}%'`,
    };
  }

  // Booking free-text note / inquiry
  await appendChatMessage(db, {
    blueprint: "booking",
    sender: "bot",
    senderLabel: botNameForBlueprint("booking"),
    text: `Noted "${trimmed}" on your clinic intake context. Select any open time slot in Pane 2 or click 'Race Test 14:00 Slot' below.`,
    inlineKeyboard: [[{ text: "Race Test 14:00 Slot", callbackData: "booking:race:14:00" }]],
    fsmBadge: "BookingStates:selecting_slot",
  });
  return {
    sqlSummary: `UPDATE bot_fsm_sessions SET state_data = jsonb_set(state_data, '{intakeNote}', to_jsonb($note))`,
  };
}

export async function handleInlineCallback(
  db: PGlite,
  user: TelegramUser,
  rivalUser: TelegramUser,
  activeBlueprint: BlueprintId,
  selectedResourceId: string,
  callbackData: string,
): Promise<BotRouterDispatchResult> {
  if (callbackData.startsWith("nav:")) {
    const bp = callbackData.slice(4) as BlueprintId;
    if (bp === "shop" || bp === "booking" || bp === "support") {
      return handleSlashCommand(db, user, bp, bp === "booking" ? "/book" : `/${bp}`);
    }
  }

  if (callbackData.startsWith("shop:coupon:")) {
    const code = callbackData.slice("shop:coupon:".length);
    const res = await applyShopCoupon(db, user.id, code);
    await appendChatMessage(db, {
      blueprint: "shop",
      sender: "bot",
      senderLabel: botNameForBlueprint("shop"),
      text: `${res.notice} Totals updated live in Pane 2 Mini App.`,
      fsmBadge: "ShopStates:coupon_applied",
    });
    return { switchedBlueprint: "shop", sqlSummary: res.sqlSummary, notice: res.notice };
  }

  if (callbackData.startsWith("shop:order_status:")) {
    const orderId = callbackData.slice("shop:order_status:".length);
    const res = await db.query<{
      id: string;
      status: string;
      total_stars: number;
      payment_rail: string;
      payment_charge_id: string | null;
      handoff_token: string | null;
    }>(
      `SELECT id, status, total_stars, payment_rail, payment_charge_id, handoff_token
       FROM shop_orders
       WHERE id = $1`,
      [orderId],
    );
    const row = res.rows[0];
    const msg = row
      ? `Order ${row.id}: status="${row.status.toUpperCase()}" · ${row.total_stars} Stars (${row.payment_rail}) · ref=${row.payment_charge_id ?? row.handoff_token ?? "pending"}`
      : `Order ${orderId} not found in Postgres.`;
    await appendChatMessage(db, {
      blueprint: "shop",
      sender: "bot",
      senderLabel: botNameForBlueprint("shop"),
      text: msg,
      fsmBadge: "ShopStates:tracking_order",
    });
    return {
      switchedBlueprint: "shop",
      sqlSummary: `SELECT id, status, payment_charge_id FROM shop_orders WHERE id='${orderId}'`,
    };
  }

  if (callbackData === "booking:race:14:00") {
    const race = await simulateConcurrentBookingRace(db, user, rivalUser, selectedResourceId, "2026-12-16T14:00");
    return {
      switchedBlueprint: "booking",
      raceReport: race.report,
      sqlSummary: race.sqlSummary,
      notice: `14:00 race complete: 1 committed (${race.report.winnerAppointmentId}), 1 rejected with SQLSTATE 23505.`,
    };
  }

  if (callbackData.startsWith("booking:cancel:")) {
    const apptId = callbackData.slice("booking:cancel:".length);
    const res = await cancelBookingAppointment(db, user.id, apptId, "user");
    return {
      switchedBlueprint: "booking",
      sqlSummary: res.sqlSummary,
      notice: `Cancelled ${apptId} and freed slot.`,
    };
  }

  if (callbackData.startsWith("booking:handoff:")) {
    const apptId = callbackData.slice("booking:handoff:".length);
    await appendChatMessage(db, {
      blueprint: "booking",
      sender: "bot",
      senderLabel: botNameForBlueprint("booking"),
      text: `Clinic receptionist alerted for ${apptId}. Staff can trigger an instant reminder from Pane 3 Merchant Admin.`,
      fsmBadge: "BookingStates:staff_notified",
    });
    return {
      switchedBlueprint: "booking",
      sqlSummary: `NOTIFY clinic_staff_channel '${apptId}'`,
    };
  }

  if (callbackData === "support:upgrade_pro") {
    const res = await startSupportProUpgradeInvoice(db, user);
    return {
      switchedBlueprint: "support",
      openedInvoice: res.invoice,
      sqlSummary: res.sqlSummary,
    };
  }

  if (callbackData === "support:escalate_last") {
    const res = await escalateSupportToHuman(db, user, "");
    return {
      switchedBlueprint: "support",
      sqlSummary: res.sqlSummary,
      notice: `Escalated ticket ${res.ticketId} to Merchant Admin.`,
    };
  }

  await appendChatMessage(db, {
    blueprint: activeBlueprint,
    sender: "bot",
    senderLabel: botNameForBlueprint(activeBlueprint),
    text: `Callback "${callbackData}" acknowledged.`,
  });
  return { sqlSummary: `CALLBACK '${callbackData}'` };
}
