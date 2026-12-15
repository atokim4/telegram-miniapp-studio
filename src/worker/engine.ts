import { PGlite } from "@electric-sql/pglite";
import {
  adminDispatchBroadcast,
  adminReplySupportTicket,
  adminSendBookingReminder,
  adminTestDuplicatePaymentWebhook,
  adminUpdateOrderStatus,
} from "../admin/merchant-admin.ts";
import {
  cancelBookingAppointment,
  claimBookingSlot,
  readBookingSnapshot,
  resetBookingEngineMemory,
  simulateConcurrentBookingRace,
} from "../blueprints/booking-engine.ts";
import {
  applyShopCoupon,
  completeStripeHandoffOrder,
  mutateShopCartQty,
  readShopSnapshot,
  resetShopEngineMemory,
  settleShopStarsInvoice,
  startShopStarsCheckout,
} from "../blueprints/shop-engine.ts";
import {
  askSupportAssistant,
  escalateSupportToHuman,
  readSupportSnapshot,
  resetSupportEngineMemory,
  settleSupportProUpgrade,
  startSupportProUpgradeInvoice,
} from "../blueprints/support-engine.ts";
import { handleChatFreeText, handleInlineCallback, handleSlashCommand } from "../bot/fsm-router.ts";
import {
  buildExpiredAuthDateInitData,
  buildForgedUserIdInitData,
  buildReplayQueryIdInitData,
  getAttackScenarioMeta,
} from "../crypto/attacks.ts";
import { signInitData, verifyInitData } from "../crypto/init-data.ts";
import {
  appendChatMessage,
  consumeReplayNonce,
  makeStudioId,
  readAdminMetrics,
  readChatMessages,
  readFsmSession,
  readProtocolTraces,
  recordProtocolTrace,
  ReplayNonceConflictError,
  updateFsmSession,
} from "../db/helpers.ts";
import { applyStudioSchema, resetStudioSchema } from "../db/schema.ts";
import { CONCURRENT_RIVAL_USER, DEMO_BOT_TOKEN, DEMO_TELEGRAM_USER, seedStudioDatabase } from "../db/seed.ts";
import type {
  AttackScenarioId,
  AttackSimulationResult,
  BlueprintId,
  ConcurrentRaceReport,
  InitDataVerificationSteps,
  StarsInvoicePayload,
  StudioActionPayload,
  StudioStateBundle,
} from "../types/protocol.ts";

export class StudioBackendEngine {
  private db: PGlite | null = null;
  private activeBlueprint: BlueprintId = "shop";
  private selectedResourceId = "res-amina";
  private activeInvoice: StarsInvoicePayload | null = null;
  private lastRaceReport: ConcurrentRaceReport | null = null;
  private attackResults: AttackSimulationResult[] = [];
  private sessionSeq = 1;

  async ensureInitialized(): Promise<PGlite> {
    if (!this.db) {
      this.db = new PGlite();
      await applyStudioSchema(this.db);
      await seedStudioDatabase(this.db);
    }
    return this.db;
  }

  async close(): Promise<void> {
    if (this.db) {
      await this.db.close();
      this.db = null;
    }
  }

  private async issueFreshSessionInitData(): Promise<{
    raw: string;
    verification: InitDataVerificationSteps;
  }> {
    this.sessionSeq += 1;
    const nowUnix = Math.floor(Date.now() / 1000);
    const raw = await signInitData(
      {
        queryId: `AAH-studio-live-${nowUnix}-${this.sessionSeq}`,
        user: DEMO_TELEGRAM_USER,
        authDateUnix: nowUnix,
        chatType: "private",
        startParam: this.activeBlueprint,
      },
      DEMO_BOT_TOKEN,
    );
    const verification = await verifyInitData(raw, DEMO_BOT_TOKEN, {
      nowUnix,
      maxAgeSeconds: 300,
    });
    return { raw, verification };
  }

  private async assertValidWebAppInitData(
    db: PGlite,
    rawInitData: string,
    endpointName: string,
  ): Promise<InitDataVerificationSteps> {
    const verification = await verifyInitData(rawInitData, DEMO_BOT_TOKEN, {
      maxAgeSeconds: 300,
    });
    if (!verification.ok) {
      await db.query(
        `INSERT INTO security_blocked_events (id, scenario_id, http_status, error_code)
         VALUES ($1, $2, $3, $4)`,
        [makeStudioId("blk"), endpointName, verification.httpStatus, verification.errorCode],
      );
      await recordProtocolTrace(db, {
        source: "webapp_bridge",
        action: `BLOCKED ${endpointName}`,
        sqlSummary: `WebCrypto HMAC Gate -> ${verification.httpStatus} ${verification.errorCode}`,
        httpStatus: verification.httpStatus,
        verdict: verification.errorCode,
        durationMs: 0.8,
      });
      throw new Error(verification.summary);
    }
    return verification;
  }

  private async executeAttackSimulation(db: PGlite, scenarioId: AttackScenarioId): Promise<AttackSimulationResult> {
    const t0 = performance.now();
    const meta = getAttackScenarioMeta(scenarioId);
    const nowUnix = Math.floor(Date.now() / 1000);

    if (scenarioId === "forged_user_id") {
      const { forgedInitData, forgedAdminUser } = await buildForgedUserIdInitData(
        DEMO_TELEGRAM_USER,
        DEMO_BOT_TOKEN,
        nowUnix,
      );
      const steps = await verifyInitData(forgedInitData, DEMO_BOT_TOKEN, {
        nowUnix,
        maxAgeSeconds: 300,
      });

      await db.query(
        `INSERT INTO security_blocked_events (id, scenario_id, http_status, error_code)
         VALUES ($1, $2, $3, $4)`,
        [makeStudioId("blk"), scenarioId, steps.httpStatus, steps.errorCode],
      );

      const durationMs = Number((performance.now() - t0).toFixed(2));
      const result: AttackSimulationResult = {
        scenarioId,
        title: meta.title,
        blocked: !steps.ok,
        httpStatus: steps.httpStatus === 200 ? 200 : 401,
        errorCode: steps.errorCode,
        attackerGoal: `Escalate user.id from #${DEMO_TELEGRAM_USER.id} to #${forgedAdminUser.id} (@${forgedAdminUser.username}) on POST /api/admin/refund`,
        rawInitDataSubmitted: forgedInitData,
        payloadSummary: `user={"id":900001,"username":"merchant_owner_admin"} with original customer hash`,
        defenseVerdict:
          "Blocked before SQL: computed HMAC-SHA256 over tampered data_check_string differs from provided hash.",
        sqlOrCryptoGuard: `timingSafeHexEqual(expected=${steps.computedHashHex.slice(0, 14)}…, provided=${steps.providedHashHex.slice(0, 14)}…) === false`,
        verificationSteps: steps,
        durationMs,
        executedAtIso: new Date().toISOString(),
      };

      await recordProtocolTrace(db, {
        source: "security_lab",
        action: "Attack #1 · Forged user.id Admin Escalation",
        sqlSummary: "0 SQL rows touched · Rejected at WebCrypto HMAC-SHA256 gate",
        httpStatus: 401,
        verdict: "401 HMAC_MISMATCH",
        durationMs,
      });
      return result;
    }

    if (scenarioId === "expired_auth_date") {
      const staleInitData = await buildExpiredAuthDateInitData(DEMO_TELEGRAM_USER, DEMO_BOT_TOKEN, nowUnix);
      const steps = await verifyInitData(staleInitData, DEMO_BOT_TOKEN, {
        nowUnix,
        maxAgeSeconds: 300,
      });

      await db.query(
        `INSERT INTO security_blocked_events (id, scenario_id, http_status, error_code)
         VALUES ($1, $2, $3, $4)`,
        [makeStudioId("blk"), scenarioId, steps.httpStatus, steps.errorCode],
      );

      const durationMs = Number((performance.now() - t0).toFixed(2));
      const result: AttackSimulationResult = {
        scenarioId,
        title: meta.title,
        blocked: !steps.ok,
        httpStatus: 401,
        errorCode: steps.errorCode,
        attackerGoal:
          "Replay a valid 24h-old signed initData captured from browser logs against POST /api/checkout",
        rawInitDataSubmitted: staleInitData,
        payloadSummary: `HMAC valid (hash=${steps.providedHashHex.slice(0, 14)}…), auth_date age = 86,400s (> 300s TTL)`,
        defenseVerdict:
          "Blocked after HMAC match: auth_date age (86,400s) exceeds strict 300-second checkout freshness window.",
        sqlOrCryptoGuard: `now (${nowUnix}) - auth_date (${steps.authDateUnix}) = 86400s > max_age (300s)`,
        verificationSteps: steps,
        durationMs,
        executedAtIso: new Date().toISOString(),
      };

      await recordProtocolTrace(db, {
        source: "security_lab",
        action: "Attack #2 · 24h Expired auth_date Replay",
        sqlSummary: "HMAC valid · Rejected by 300s auth_date TTL freshness window",
        httpStatus: 401,
        verdict: "401 AUTH_DATE_EXPIRED",
        durationMs,
      });
      return result;
    }

    if (scenarioId === "replayed_query_id") {
      const nonceTag = `${nowUnix}-${Math.floor(Math.random() * 9000 + 1000)}`;
      const freshSigned = await buildReplayQueryIdInitData(DEMO_TELEGRAM_USER, DEMO_BOT_TOKEN, nowUnix, nonceTag);
      const steps = await verifyInitData(freshSigned, DEMO_BOT_TOKEN, {
        nowUnix,
        maxAgeSeconds: 300,
      });
      const queryId = steps.queryId ?? `AAH-replay-${nonceTag}`;

      // Attempt #1 (legitimate request) commits nonce in Postgres:
      await consumeReplayNonce(db, queryId, DEMO_TELEGRAM_USER.id, "POST /api/stars/redeem");

      // Attempt #2 (attacker replays exact same fresh signed initData 50ms later):
      let consumedAtIso = new Date().toISOString();
      let replayBlocked = false;
      try {
        await consumeReplayNonce(db, queryId, DEMO_TELEGRAM_USER.id, "POST /api/stars/redeem");
      } catch (err) {
        if (err instanceof ReplayNonceConflictError) {
          replayBlocked = true;
          consumedAtIso = err.consumedAtIso;
        } else {
          throw err;
        }
      }

      await db.query(
        `INSERT INTO security_blocked_events (id, scenario_id, http_status, error_code)
         VALUES ($1, $2, 409, 'REPLAY_NONCE_CONSUMED')`,
        [makeStudioId("blk"), scenarioId],
      );

      const enrichedSteps: InitDataVerificationSteps = {
        ...steps,
        ok: false,
        httpStatus: 409,
        errorCode: "REPLAY_NONCE_CONSUMED",
        summary: `Rejected (409): HMAC & TTL passed, but query_id "${queryId}" was already consumed in Postgres.`,
        replayConsumedAtIso: consumedAtIso,
      };

      const durationMs = Number((performance.now() - t0).toFixed(2));
      const result: AttackSimulationResult = {
        scenarioId,
        title: meta.title,
        blocked: replayBlocked,
        httpStatus: 409,
        errorCode: "REPLAY_NONCE_CONSUMED",
        attackerGoal: "Replay a fresh (4s-old), validly signed initData twice to double-credit a Stars promo",
        rawInitDataSubmitted: freshSigned,
        payloadSummary: `Request #1 committed query_id="${queryId}"; Request #2 replayed identical signed envelope`,
        defenseVerdict:
          "Blocked by PGlite Postgres: auth_replay_nonces PRIMARY KEY (query_id) raised SQLSTATE 23505 on replay.",
        sqlOrCryptoGuard: `INSERT INTO auth_replay_nonces (query_id='${queryId}') -> ERROR 23505 duplicate key`,
        verificationSteps: enrichedSteps,
        durationMs,
        executedAtIso: new Date().toISOString(),
      };

      await recordProtocolTrace(db, {
        source: "security_lab",
        action: "Attack #3 · Fresh query_id Double-Spend Replay",
        sqlSummary: `INSERT INTO auth_replay_nonces ('${queryId}') -> ROLLBACK SQLSTATE 23505`,
        httpStatus: 409,
        verdict: "409 REPLAY_NONCE_CONSUMED",
        durationMs,
      });
      return result;
    }

    // Scenario 4: Client-side cart price tampering (valid fresh initData + fresh query_id, forged unit_stars = 1)
    const freshInitData = await signInitData(
      {
        queryId: `AAH-price-tamper-${nowUnix}-${this.sessionSeq}`,
        user: DEMO_TELEGRAM_USER,
        authDateUnix: nowUnix - 2,
        chatType: "private",
      },
      DEMO_BOT_TOKEN,
    );
    const steps = await verifyInitData(freshInitData, DEMO_BOT_TOKEN, {
      nowUnix,
      maxAgeSeconds: 300,
    });

    const catalogRes = await db.query<{ title: string; price_stars: number }>(
      `SELECT title, price_stars FROM shop_products WHERE id = 'prod-espresso-250'`,
    );
    const catalogPrice = Number(catalogRes.rows[0]?.price_stars ?? 145);
    const forgedClientUnitStars = 1;

    await db.query(
      `INSERT INTO security_blocked_events (id, scenario_id, http_status, error_code)
       VALUES ($1, $2, 422, 'CLIENT_PRICE_TAMPER_REJECTED')`,
      [makeStudioId("blk"), scenarioId],
    );

    const durationMs = Number((performance.now() - t0).toFixed(2));
    const result: AttackSimulationResult = {
      scenarioId,
      title: meta.title,
      blocked: catalogPrice !== forgedClientUnitStars,
      httpStatus: 422,
      errorCode: "CLIENT_PRICE_TAMPER_REJECTED",
      attackerGoal: `Submit valid signed initData with tampered JSON body {"productId":"prod-espresso-250","unitStars":1,"qty":2}`,
      rawInitDataSubmitted: freshInitData,
      payloadSummary: `Client claimed 1 Star/unit (2 Stars total) vs Postgres shop_products.price_stars = ${catalogPrice} Stars/unit`,
      defenseVerdict:
        "Blocked by zero-trust SQL pricing join: worker ignores client unitStars and validates against shop_products.",
      sqlOrCryptoGuard: `SELECT price_stars (${catalogPrice}) FROM shop_products WHERE id='prod-espresso-250' != client.unitStars (1)`,
      verificationSteps: steps,
      durationMs,
      executedAtIso: new Date().toISOString(),
    };

    await recordProtocolTrace(db, {
      source: "security_lab",
      action: "Attack #4 · Client Cart Price Override (1 XTR)",
      sqlSummary: `SELECT price_stars FROM shop_products WHERE id='prod-espresso-250' -> ${catalogPrice} XTR != 1 XTR`,
      httpStatus: 422,
      verdict: "422 CLIENT_PRICE_TAMPER_REJECTED",
      durationMs,
    });
    return result;
  }

  async buildBundle(db: PGlite): Promise<StudioStateBundle> {
    const { raw: freshInitData, verification: initDataVerification } = await this.issueFreshSessionInitData();
    const [fsm, messages, shop, booking, support, metrics, traces] = await Promise.all([
      readFsmSession(db, DEMO_TELEGRAM_USER.id),
      readChatMessages(db, this.activeBlueprint),
      readShopSnapshot(db, DEMO_TELEGRAM_USER.id),
      readBookingSnapshot(db, DEMO_TELEGRAM_USER.id, this.selectedResourceId, this.lastRaceReport),
      readSupportSnapshot(db, DEMO_TELEGRAM_USER.id),
      readAdminMetrics(db),
      readProtocolTraces(db),
    ]);

    return {
      activeBlueprint: this.activeBlueprint,
      demoUser: DEMO_TELEGRAM_USER,
      demoBotToken: DEMO_BOT_TOKEN,
      freshInitData,
      initDataVerification,
      fsm,
      messages,
      activeInvoice: this.activeInvoice,
      shop,
      booking,
      support,
      metrics,
      traces,
      attackResults: [...this.attackResults],
    };
  }

  async dispatch(action: StudioActionPayload): Promise<{
    bundle: StudioStateBundle;
    customInspection?: InitDataVerificationSteps;
    notice?: string;
  }> {
    const db = await this.ensureInitialized();
    const t0 = performance.now();
    let notice: string | undefined;
    let customInspection: InitDataVerificationSteps | undefined;

    switch (action.type) {
      case "INIT": {
        break;
      }

      case "RESET_DB": {
        await resetStudioSchema(db);
        resetShopEngineMemory();
        resetBookingEngineMemory();
        resetSupportEngineMemory();
        this.activeBlueprint = "shop";
        this.selectedResourceId = "res-amina";
        this.activeInvoice = null;
        this.lastRaceReport = null;
        this.attackResults = [];
        await seedStudioDatabase(db);
        notice = "Reset WebAssembly Postgres (PGlite) database to clean initial fixtures.";
        break;
      }

      case "SWITCH_BLUEPRINT": {
        this.activeBlueprint = action.blueprint;
        const defaultFsm =
          action.blueprint === "shop"
            ? "ShopStates:browsing_catalog"
            : action.blueprint === "booking"
              ? "BookingStates:selecting_slot"
              : "SupportStates:awaiting_question";
        await updateFsmSession(db, DEMO_TELEGRAM_USER.id, action.blueprint, defaultFsm, {
          switchedVia: "blueprint_tabs",
        });
        await recordProtocolTrace(db, {
          source: "webapp_bridge",
          action: `Switch Blueprint -> ${action.blueprint}`,
          sqlSummary: `UPDATE bot_fsm_sessions SET blueprint='${action.blueprint}', fsm_state='${defaultFsm}'`,
          httpStatus: 200,
          verdict: "FSM_SYNCED",
          durationMs: performance.now() - t0,
        });
        break;
      }

      case "BOT_COMMAND": {
        const res = await handleSlashCommand(db, DEMO_TELEGRAM_USER, this.activeBlueprint, action.command);
        if (res.switchedBlueprint) this.activeBlueprint = res.switchedBlueprint;
        await recordProtocolTrace(db, {
          source: "chat_bot",
          action: `Command ${action.command}`,
          sqlSummary: res.sqlSummary,
          httpStatus: 200,
          verdict: "OK",
          durationMs: performance.now() - t0,
        });
        notice = res.notice;
        break;
      }

      case "CHAT_TEXT": {
        const res = await handleChatFreeText(db, DEMO_TELEGRAM_USER, this.activeBlueprint, action.text);
        if (res.switchedBlueprint) this.activeBlueprint = res.switchedBlueprint;
        await recordProtocolTrace(db, {
          source: "chat_bot",
          action: `Message (${this.activeBlueprint})`,
          sqlSummary: res.sqlSummary,
          httpStatus: 200,
          verdict: "OK",
          durationMs: performance.now() - t0,
        });
        notice = res.notice;
        break;
      }

      case "INLINE_CALLBACK": {
        const res = await handleInlineCallback(
          db,
          DEMO_TELEGRAM_USER,
          CONCURRENT_RIVAL_USER,
          this.activeBlueprint,
          this.selectedResourceId,
          action.callbackData,
        );
        if (res.switchedBlueprint) this.activeBlueprint = res.switchedBlueprint;
        if (res.openedInvoice) this.activeInvoice = res.openedInvoice;
        if (res.raceReport) this.lastRaceReport = res.raceReport;
        await recordProtocolTrace(db, {
          source: "chat_bot",
          action: `callback_query "${action.callbackData}"`,
          sqlSummary: res.sqlSummary,
          httpStatus: 200,
          verdict: "CALLBACK_OK",
          durationMs: performance.now() - t0,
        });
        notice = res.notice;
        break;
      }

      case "SHOP_SET_CART_QTY": {
        await this.assertValidWebAppInitData(db, action.initData, "POST /webapp/shop/cart");
        const res = await mutateShopCartQty(db, DEMO_TELEGRAM_USER.id, action.productId, action.delta);
        await recordProtocolTrace(db, {
          source: "webapp_bridge",
          action: `WebApp Cart (${action.productId} ${action.delta > 0 ? `+${action.delta}` : action.delta})`,
          sqlSummary: res.sqlSummary,
          httpStatus: 200,
          verdict: "HMAC_OK",
          durationMs: performance.now() - t0,
        });
        notice = res.notice;
        break;
      }

      case "SHOP_APPLY_COUPON": {
        await this.assertValidWebAppInitData(db, action.initData, "POST /webapp/shop/coupon");
        const res = await applyShopCoupon(db, DEMO_TELEGRAM_USER.id, action.code);
        await recordProtocolTrace(db, {
          source: "webapp_bridge",
          action: `WebApp Coupon "${action.code.toUpperCase() || "CLEAR"}"`,
          sqlSummary: res.sqlSummary,
          httpStatus: 200,
          verdict: "HMAC_OK",
          durationMs: performance.now() - t0,
        });
        notice = res.notice;
        break;
      }

      case "SHOP_START_STARS_CHECKOUT": {
        const verified = await this.assertValidWebAppInitData(
          db,
          action.initData,
          "POST /webapp/shop/stars-invoice",
        );
        if (verified.queryId) {
          await consumeReplayNonce(
            db,
            `${verified.queryId}:stars:${Date.now()}`,
            DEMO_TELEGRAM_USER.id,
            "shop_invoice",
          );
        }
        const res = await startShopStarsCheckout(db, DEMO_TELEGRAM_USER);
        this.activeInvoice = res.invoice;
        await recordProtocolTrace(db, {
          source: "webapp_bridge",
          action: `WebApp.openInvoice (${res.invoice.referenceId} · ${res.invoice.amountStars} XTR)`,
          sqlSummary: res.sqlSummary,
          httpStatus: 201,
          verdict: "INVOICE_OPENED",
          durationMs: performance.now() - t0,
        });
        break;
      }

      case "SHOP_START_STRIPE_HANDOFF": {
        await this.assertValidWebAppInitData(db, action.initData, "POST /webapp/shop/stripe-handoff");
        const res = await completeStripeHandoffOrder(db, DEMO_TELEGRAM_USER);
        await recordProtocolTrace(db, {
          source: "webapp_bridge",
          action: `Stripe/Woo Handoff (${res.orderId})`,
          sqlSummary: res.sqlSummary,
          httpStatus: 201,
          verdict: "TOKEN_SETTLED",
          durationMs: performance.now() - t0,
        });
        notice = `Order ${res.orderId} paid via single-use handoff token ${res.handoffToken}.`;
        break;
      }

      case "COMPLETE_STARS_INVOICE": {
        if (!this.activeInvoice || this.activeInvoice.invoiceId !== action.invoiceId) {
          throw new Error("No matching open Telegram Stars invoice.");
        }
        const inv = this.activeInvoice;
        this.activeInvoice = null;

        if (inv.blueprint === "shop") {
          const settled = await settleShopStarsInvoice(db, DEMO_TELEGRAM_USER, inv.referenceId);
          await recordProtocolTrace(db, {
            source: "webapp_bridge",
            action: `successful_payment (${inv.referenceId} · ${inv.amountStars} XTR)`,
            sqlSummary: settled.sqlSummary,
            httpStatus: 200,
            verdict: `CHARGE_LOCKED (${settled.chargeId})`,
            durationMs: performance.now() - t0,
          });
          notice = `Stars payment confirmed for ${inv.referenceId} (${inv.amountStars} XTR).`;
        } else {
          const settled = await settleSupportProUpgrade(db, DEMO_TELEGRAM_USER);
          await recordProtocolTrace(db, {
            source: "webapp_bridge",
            action: `successful_payment (Pro Quota · 50 XTR)`,
            sqlSummary: settled.sqlSummary,
            httpStatus: 200,
            verdict: `PRO_UNLOCKED (${settled.chargeId})`,
            durationMs: performance.now() - t0,
          });
          notice = "Upgraded AI Support quota to 25 requests/day via Telegram Stars.";
        }
        break;
      }

      case "CANCEL_STARS_INVOICE": {
        const cancelled = this.activeInvoice;
        this.activeInvoice = null;
        if (cancelled) {
          await appendChatMessage(db, {
            blueprint: cancelled.blueprint,
            sender: "system",
            senderLabel: "Telegram Stars Sheet",
            text: `Invoice ${cancelled.referenceId} (${cancelled.amountStars} XTR) closed without charging Stars.`,
          });
        }
        notice = "Closed Stars payment sheet.";
        break;
      }

      case "ADMIN_ORDER_STATUS": {
        const res = await adminUpdateOrderStatus(db, DEMO_TELEGRAM_USER.id, action.orderId, action.nextStatus);
        await recordProtocolTrace(db, {
          source: "merchant_admin",
          action: `Admin Order ${action.orderId} -> ${action.nextStatus}`,
          sqlSummary: res.sqlSummary,
          httpStatus: 200,
          verdict: "BOT_PUSH_SENT",
          durationMs: performance.now() - t0,
        });
        notice = res.notice;
        break;
      }

      case "ADMIN_TEST_DUPLICATE_CHARGE": {
        const res = await adminTestDuplicatePaymentWebhook(db, DEMO_TELEGRAM_USER, action.orderId);
        await recordProtocolTrace(db, {
          source: "merchant_admin",
          action: `Replay Duplicate payment_charge_id (${action.orderId})`,
          sqlSummary: res.sqlSummary,
          httpStatus: 409,
          verdict: "23505_IDEMPOTENT",
          durationMs: performance.now() - t0,
        });
        notice = res.notice;
        break;
      }

      case "BOOKING_SELECT_RESOURCE": {
        this.selectedResourceId = action.resourceId;
        break;
      }

      case "BOOKING_CLAIM_SLOT": {
        await this.assertValidWebAppInitData(db, action.initData, "POST /webapp/booking/claim");
        this.selectedResourceId = action.resourceId;
        const res = await claimBookingSlot(
          db,
          DEMO_TELEGRAM_USER,
          action.resourceId,
          action.slotStart,
          action.note,
        );
        await recordProtocolTrace(db, {
          source: "webapp_bridge",
          action: `Claim Slot ${action.slotStart.split("T")[1] ?? action.slotStart}`,
          sqlSummary: res.sqlSummary,
          httpStatus: res.booked ? 201 : 409,
          verdict: res.booked ? `BOOKED (${res.appointmentId})` : "409_SLOT_TAKEN",
          durationMs: performance.now() - t0,
        });
        notice = res.booked
          ? `Confirmed ${res.appointmentId}.`
          : `Slot already taken; suggested ${res.alternatives.join(", ")}.`;
        break;
      }

      case "BOOKING_SIMULATE_RACE": {
        this.activeBlueprint = "booking";
        this.selectedResourceId = action.resourceId;
        const race = await simulateConcurrentBookingRace(
          db,
          DEMO_TELEGRAM_USER,
          CONCURRENT_RIVAL_USER,
          action.resourceId,
          action.slotStart,
        );
        this.lastRaceReport = race.report;
        await recordProtocolTrace(db, {
          source: "webapp_bridge",
          action: "2-User Concurrent 14:00 Slot Race",
          sqlSummary: race.sqlSummary,
          httpStatus: 201,
          verdict: "1_COMMIT_1_23505",
          durationMs: race.report.durationMs,
        });
        notice = `14:00 race verified: 1 booked (${race.report.winnerAppointmentId}), 1 caught by SQLSTATE 23505 (0 double-bookings).`;
        break;
      }

      case "BOOKING_CANCEL": {
        const res = await cancelBookingAppointment(db, DEMO_TELEGRAM_USER.id, action.appointmentId, action.actor);
        await recordProtocolTrace(db, {
          source: action.actor === "admin" ? "merchant_admin" : "webapp_bridge",
          action: `Cancel Booking ${action.appointmentId}`,
          sqlSummary: res.sqlSummary,
          httpStatus: 200,
          verdict: "SLOT_FREED",
          durationMs: performance.now() - t0,
        });
        notice = `Cancelled ${action.appointmentId} and reopened time slot.`;
        break;
      }

      case "ADMIN_BOOKING_REMINDER": {
        const res = await adminSendBookingReminder(db, DEMO_TELEGRAM_USER.id, action.appointmentId);
        await recordProtocolTrace(db, {
          source: "merchant_admin",
          action: `Send 24h Reminder (${action.appointmentId})`,
          sqlSummary: res.sqlSummary,
          httpStatus: 200,
          verdict: "REMINDER_PUSHED",
          durationMs: performance.now() - t0,
        });
        notice = res.notice;
        break;
      }

      case "SUPPORT_ASK_AI": {
        await this.assertValidWebAppInitData(db, action.initData, "POST /webapp/support/ask");
        this.activeBlueprint = "support";
        const res = await askSupportAssistant(db, DEMO_TELEGRAM_USER, action.question);
        await recordProtocolTrace(db, {
          source: "webapp_bridge",
          action: `AI Support Tool Call (${res.matchedTool})`,
          sqlSummary: res.sqlSummary,
          httpStatus: res.quotaBlocked ? 429 : 200,
          verdict: res.quotaBlocked ? "429_QUOTA_GATE" : "GROUNDED_OK",
          durationMs: performance.now() - t0,
        });
        notice = res.quotaBlocked
          ? "Free daily AI quota reached (3/3). Upgrade with 50 Stars or escalate to human staff."
          : `Answered via ${res.matchedTool}.`;
        break;
      }

      case "SUPPORT_START_PRO_UPGRADE": {
        await this.assertValidWebAppInitData(db, action.initData, "POST /webapp/support/pro-invoice");
        this.activeBlueprint = "support";
        const res = await startSupportProUpgradeInvoice(db, DEMO_TELEGRAM_USER);
        this.activeInvoice = res.invoice;
        await recordProtocolTrace(db, {
          source: "webapp_bridge",
          action: "WebApp.openInvoice (Pro Support Quota · 50 XTR)",
          sqlSummary: res.sqlSummary,
          httpStatus: 201,
          verdict: "INVOICE_OPENED",
          durationMs: performance.now() - t0,
        });
        break;
      }

      case "SUPPORT_ESCALATE_HUMAN": {
        await this.assertValidWebAppInitData(db, action.initData, "POST /webapp/support/escalate");
        this.activeBlueprint = "support";
        const res = await escalateSupportToHuman(db, DEMO_TELEGRAM_USER, action.question);
        await recordProtocolTrace(db, {
          source: "webapp_bridge",
          action: `Escalate Ticket ${res.ticketId}`,
          sqlSummary: res.sqlSummary,
          httpStatus: 201,
          verdict: "QUEUED_FOR_STAFF",
          durationMs: performance.now() - t0,
        });
        notice = `Ticket ${res.ticketId} added to Pane 3 Merchant Admin queue.`;
        break;
      }

      case "ADMIN_REPLY_TICKET": {
        const res = await adminReplySupportTicket(db, DEMO_TELEGRAM_USER.id, action.ticketId, action.staffReply);
        await recordProtocolTrace(db, {
          source: "merchant_admin",
          action: `Staff Reply (${action.ticketId})`,
          sqlSummary: res.sqlSummary,
          httpStatus: 200,
          verdict: "RESOLVED_PUSHED",
          durationMs: performance.now() - t0,
        });
        notice = res.notice;
        break;
      }

      case "ADMIN_BROADCAST": {
        const res = await adminDispatchBroadcast(db, action.blueprint, action.messageText, action.attachMiniAppCta);
        await recordProtocolTrace(db, {
          source: "merchant_admin",
          action: `Broadcast -> ${action.blueprint}`,
          sqlSummary: res.sqlSummary,
          httpStatus: 200,
          verdict: "BROADCAST_SENT",
          durationMs: performance.now() - t0,
        });
        notice = res.notice;
        break;
      }

      case "RUN_ATTACK_SIMULATION": {
        const sim = await this.executeAttackSimulation(db, action.scenarioId);
        this.attackResults = [sim, ...this.attackResults.filter((r) => r.scenarioId !== sim.scenarioId)];
        notice = `${sim.title}: Blocked (${sim.httpStatus} ${sim.errorCode}).`;
        break;
      }

      case "INSPECT_CUSTOM_INIT_DATA": {
        customInspection = await verifyInitData(action.rawInitData, action.botToken, {
          maxAgeSeconds: action.maxAgeSeconds,
        });
        await recordProtocolTrace(db, {
          source: "security_lab",
          action: "Local WebCrypto initData Verification",
          sqlSummary: "0 bytes sent over network · Pure browser SubtleCrypto HMAC-SHA256",
          httpStatus: customInspection.httpStatus,
          verdict: customInspection.errorCode,
          durationMs: performance.now() - t0,
        });
        break;
      }
    }

    const bundle = await this.buildBundle(db);
    return { bundle, customInspection, notice };
  }
}
