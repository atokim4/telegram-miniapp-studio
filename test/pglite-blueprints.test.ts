import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { StudioBackendEngine } from "../src/worker/engine.ts";

describe("PGlite Postgres 18 Blueprints, Concurrency Locks, Stars Idempotency & 4 Attack Probes", () => {
  let engine: StudioBackendEngine;

  beforeAll(async () => {
    engine = new StudioBackendEngine();
    await engine.dispatch({ type: "INIT" });
  });

  afterAll(async () => {
    await engine.close();
  });

  it("applies coupon, settles Telegram Stars invoice transactionally, and blocks duplicate payment_charge_id (23505)", async () => {
    const init = await engine.dispatch({ type: "RESET_DB" });
    const initialStock = init.bundle.shop.products.find((p) => p.id === "prod-espresso-250")?.stockQty ?? 0;
    expect(initialStock).toBe(7);

    // Apply ROAST15 (-15% on 145 XTR = -21 XTR -> 124 XTR)
    const afterCoupon = await engine.dispatch({
      type: "SHOP_APPLY_COUPON",
      initData: init.bundle.freshInitData,
      code: "ROAST15",
    });
    expect(afterCoupon.bundle.shop.activeCoupon?.code).toBe("ROAST15");
    expect(afterCoupon.bundle.shop.totalStars).toBe(124);

    // Open Telegram Stars invoice
    const invoiceOut = await engine.dispatch({
      type: "SHOP_START_STARS_CHECKOUT",
      initData: afterCoupon.bundle.freshInitData,
    });
    const activeInv = invoiceOut.bundle.activeInvoice;
    expect(activeInv).not.toBeNull();
    expect(activeInv?.amountStars).toBe(124);
    expect(invoiceOut.bundle.fsm.fsmState).toBe("ShopStates:awaiting_pre_checkout");

    // Settle Stars payment
    const settled = await engine.dispatch({
      type: "COMPLETE_STARS_INVOICE",
      invoiceId: activeInv!.invoiceId,
    });
    expect(settled.bundle.activeInvoice).toBeNull();
    const afterStock = settled.bundle.shop.products.find((p) => p.id === "prod-espresso-250")?.stockQty ?? 0;
    expect(afterStock).toBe(6);

    const newOrder = settled.bundle.shop.orders.find((o) => o.id === activeInv!.referenceId);
    expect(newOrder?.status).toBe("paid");
    expect(newOrder?.paymentChargeId).toMatch(/^stx_live_/);

    // Replay duplicate payment_charge_id webhook -> blocked by UNIQUE(payment_charge_id), stock stays 6!
    const dup = await engine.dispatch({
      type: "ADMIN_TEST_DUPLICATE_CHARGE",
      orderId: newOrder!.id,
    });
    const stockAfterReplay = dup.bundle.shop.products.find((p) => p.id === "prod-espresso-250")?.stockQty ?? 0;
    expect(stockAfterReplay).toBe(6);
    expect(dup.bundle.shop.lastIdempotencyNotice).toContain("SQLSTATE 23505");

    // Dispatch "Mark Shipped" from Merchant Admin -> updates order & pushes bot message to Pane 1
    const shipped = await engine.dispatch({
      type: "ADMIN_ORDER_STATUS",
      orderId: newOrder!.id,
      nextStatus: "shipped",
    });
    const shippedRow = shipped.bundle.shop.orders.find((o) => o.id === newOrder!.id);
    expect(shippedRow?.status).toBe("shipped");
    const lastChat = shipped.bundle.messages.at(-1);
    expect(lastChat?.text).toContain(`Order ${newOrder!.id} shipped!`);
  });

  it("settles Stripe / WooCommerce external checkout handoff with single-use handoff_token", async () => {
    const boot = await engine.dispatch({ type: "INIT" });
    const added = await engine.dispatch({
      type: "SHOP_SET_CART_QTY",
      initData: boot.bundle.freshInitData,
      productId: "prod-filter-250",
      delta: 1,
    });
    const handoff = await engine.dispatch({
      type: "SHOP_START_STRIPE_HANDOFF",
      initData: added.bundle.freshInitData,
    });
    const latest = handoff.bundle.shop.orders[0]!;
    expect(latest.paymentRail).toBe("stripe_handoff");
    expect(latest.status).toBe("paid");
    expect(latest.handoffToken).toMatch(/^chk_handoff_/);
  });

  it("proves 2 concurrent users racing for 14:00 results in 1 commit (201) + 1 SQLSTATE 23505 conflict (0 double-bookings), and cancellation frees the slot", async () => {
    const raceOut = await engine.dispatch({
      type: "BOOKING_SIMULATE_RACE",
      resourceId: "res-amina",
      slotStart: "2026-12-16T14:00",
    });

    const report = raceOut.bundle.booking.lastRaceReport;
    expect(report).not.toBeNull();
    expect(report?.winnerStatus).toBe(201);
    expect(report?.loserStatus).toBe(409);
    expect(report?.postgresSqlState).toBe("23505");
    expect(report?.doubleBookingCount).toBe(0);
    expect(report?.suggestedSlots.length).toBeGreaterThan(0);

    // Send 24h staff reminder
    const reminded = await engine.dispatch({
      type: "ADMIN_BOOKING_REMINDER",
      appointmentId: report!.winnerAppointmentId,
    });
    const appt = reminded.bundle.booking.appointments.find((a) => a.id === report!.winnerAppointmentId);
    expect(appt?.reminderSent).toBe(true);
    expect(appt?.status).toBe("reminded");

    // Cancel appointment -> partial unique index frees 14:00 so it becomes open again!
    const cancelled = await engine.dispatch({
      type: "BOOKING_CANCEL",
      appointmentId: report!.winnerAppointmentId,
      actor: "admin",
    });
    const slot14 = cancelled.bundle.booking.slots.find((s) => s.displayTime === "14:00");
    expect(slot14?.status).toBe("open");
  });

  it("enforces per-user AI Support daily quota in PGlite, unlocks 25/day via 50-Stars upgrade, and resolves human escalations", async () => {
    const sw = await engine.dispatch({ type: "SWITCH_BLUEPRINT", blueprint: "support" });
    expect(sw.bundle.support.wallet.usedToday).toBe(2);
    expect(sw.bundle.support.wallet.dailyLimit).toBe(3);

    // 3rd request succeeds and hits 3/3
    const ask1 = await engine.dispatch({
      type: "SUPPORT_ASK_AI",
      initData: sw.bundle.freshInitData,
      question: "How does initData HMAC verification work?",
    });
    expect(ask1.bundle.support.wallet.usedToday).toBe(3);
    expect(ask1.bundle.support.recentTurns[0]?.quotaBlocked).toBe(false);

    // 4th request is blocked by PGlite quota ledger (3/3)
    const ask2 = await engine.dispatch({
      type: "SUPPORT_ASK_AI",
      initData: ask1.bundle.freshInitData,
      question: "Can I refund a Stars payment?",
    });
    expect(ask2.bundle.support.recentTurns[0]?.quotaBlocked).toBe(true);
    expect(ask2.bundle.fsm.fsmState).toBe("SupportStates:quota_exhausted");

    // Upgrade to Pro via 50 Stars
    const upgInv = await engine.dispatch({
      type: "SUPPORT_START_PRO_UPGRADE",
      initData: ask2.bundle.freshInitData,
    });
    const upgPaid = await engine.dispatch({
      type: "COMPLETE_STARS_INVOICE",
      invoiceId: upgInv.bundle.activeInvoice!.invoiceId,
    });
    expect(upgPaid.bundle.support.wallet.planTier).toBe("pro_stars");
    expect(upgPaid.bundle.support.wallet.dailyLimit).toBe(25);

    // Escalate to human staff and reply from Admin
    const esc = await engine.dispatch({
      type: "SUPPORT_ESCALATE_HUMAN",
      initData: upgPaid.bundle.freshInitData,
      question: "Need custom webhook SLA review.",
    });
    const openTicket = esc.bundle.support.tickets[0]!;
    expect(openTicket.status).toBe("open_escalated");

    const resolved = await engine.dispatch({
      type: "ADMIN_REPLY_TICKET",
      ticketId: openTicket.id,
      staffReply: "Reviewed your webhook endpoint and enabled retry alerts.",
    });
    const updatedTicket = resolved.bundle.support.tickets.find((t) => t.id === openTicket.id);
    expect(updatedTicket?.status).toBe("resolved");
    expect(resolved.bundle.messages.at(-1)?.text).toContain("Staff reply on");
  });

  it("blocks forged WebApp mutations and blocks all 4 adversarial attack simulations (401, 401, 409, 422)", async () => {
    await expect(
      engine.dispatch({
        type: "SHOP_APPLY_COUPON",
        initData: "query_id=bad&auth_date=1700000000&hash=0000",
        code: "ROAST15",
      }),
    ).rejects.toThrow(/Rejected \(401\)/);

    const a1 = await engine.dispatch({
      type: "RUN_ATTACK_SIMULATION",
      scenarioId: "forged_user_id",
    });
    expect(a1.bundle.attackResults[0]?.blocked).toBe(true);
    expect(a1.bundle.attackResults[0]?.httpStatus).toBe(401);
    expect(a1.bundle.attackResults[0]?.errorCode).toBe("HMAC_MISMATCH");

    const a2 = await engine.dispatch({
      type: "RUN_ATTACK_SIMULATION",
      scenarioId: "expired_auth_date",
    });
    expect(a2.bundle.attackResults[0]?.blocked).toBe(true);
    expect(a2.bundle.attackResults[0]?.httpStatus).toBe(401);
    expect(a2.bundle.attackResults[0]?.errorCode).toBe("AUTH_DATE_EXPIRED");

    const a3 = await engine.dispatch({
      type: "RUN_ATTACK_SIMULATION",
      scenarioId: "replayed_query_id",
    });
    expect(a3.bundle.attackResults[0]?.blocked).toBe(true);
    expect(a3.bundle.attackResults[0]?.httpStatus).toBe(409);
    expect(a3.bundle.attackResults[0]?.errorCode).toBe("REPLAY_NONCE_CONSUMED");

    const a4 = await engine.dispatch({
      type: "RUN_ATTACK_SIMULATION",
      scenarioId: "tampered_price_or_race",
    });
    expect(a4.bundle.attackResults[0]?.blocked).toBe(true);
    expect(a4.bundle.attackResults[0]?.httpStatus).toBe(422);
    expect(a4.bundle.attackResults[0]?.errorCode).toBe("CLIENT_PRICE_TAMPER_REJECTED");
  });
});
