import type { PGlite } from "@electric-sql/pglite";
import {
  appendChatMessage,
  isPgUniqueViolation,
  makeStudioId,
  type SqlExecutor,
  updateFsmSession,
} from "../db/helpers.ts";
import type {
  ShopBlueprintSnapshot,
  ShopCartLine,
  ShopOrderRow,
  ShopProduct,
  StarsInvoicePayload,
  TelegramUser,
} from "../types/protocol.ts";

let orderSeq = 2402;
let lastShopIdempotencyNotice: string | null = null;

export function resetShopEngineMemory(): void {
  orderSeq = 2402;
  lastShopIdempotencyNotice = null;
}

function nextOrderCode(): string {
  const code = `ORD-${orderSeq}`;
  orderSeq += 1;
  return code;
}

export async function readShopSnapshot(db: SqlExecutor, userId: number): Promise<ShopBlueprintSnapshot> {
  const productsRes = await db.query<{
    id: string;
    category: ShopProduct["category"];
    title: string;
    subtitle: string;
    variant_label: string;
    price_stars: number;
    price_usd_cents: number;
    stock_qty: number;
    badge: string | null;
  }>(
    `SELECT id, category, title, subtitle, variant_label, price_stars, price_usd_cents, stock_qty, badge
     FROM shop_products
     ORDER BY sort_order ASC`,
  );

  const products: ShopProduct[] = productsRes.rows.map((p) => ({
    id: p.id,
    category: p.category,
    title: p.title,
    subtitle: p.subtitle,
    variantLabel: p.variant_label.trim(),
    priceStars: Number(p.price_stars),
    priceUsdCents: Number(p.price_usd_cents),
    stockQty: Number(p.stock_qty),
    badge: p.badge,
  }));

  const cartRes = await db.query<{
    product_id: string;
    title: string;
    variant_label: string;
    qty: number;
    price_stars: number;
    price_usd_cents: number;
    stock_qty: number;
  }>(
    `SELECT c.product_id, p.title, p.variant_label, c.qty, p.price_stars, p.price_usd_cents, p.stock_qty
     FROM shop_cart_items c
     JOIN shop_products p ON p.id = c.product_id
     WHERE c.user_id = $1
     ORDER BY p.sort_order ASC`,
    [userId],
  );

  const cart: ShopCartLine[] = cartRes.rows.map((row) => {
    const qty = Number(row.qty);
    const unitStars = Number(row.price_stars);
    return {
      productId: row.product_id,
      title: row.title,
      variantLabel: row.variant_label.trim(),
      qty,
      unitStars,
      unitUsdCents: Number(row.price_usd_cents),
      lineStars: qty * unitStars,
      stockQty: Number(row.stock_qty),
    };
  });

  const couponRes = await db.query<{ code: string; discount_pct: number }>(
    `SELECT cp.code, cp.discount_pct
     FROM shop_cart_sessions cs
     JOIN shop_coupons cp ON cp.code = cs.coupon_code
     WHERE cs.user_id = $1 AND cp.active = TRUE AND cp.used_count < cp.max_uses`,
    [userId],
  );

  const activeCoupon = couponRes.rows[0]
    ? { code: couponRes.rows[0].code, discountPct: Number(couponRes.rows[0].discount_pct) }
    : null;

  const subtotalStars = cart.reduce((acc, item) => acc + item.lineStars, 0);
  const rawUsdCents = cart.reduce((acc, item) => acc + item.qty * item.unitUsdCents, 0);
  const discountStars = activeCoupon ? Math.floor((subtotalStars * activeCoupon.discountPct) / 100) : 0;
  const totalStars = Math.max(0, subtotalStars - discountStars);
  const discountUsd = activeCoupon ? Math.floor((rawUsdCents * activeCoupon.discountPct) / 100) : 0;
  const totalUsdCents = Math.max(0, rawUsdCents - discountUsd);

  const ordersRes = await db.query<{
    id: string;
    user_id: string | number;
    customer_name: string;
    payment_rail: ShopOrderRow["paymentRail"];
    status: ShopOrderRow["status"];
    subtotal_stars: number;
    discount_stars: number;
    total_stars: number;
    total_usd_cents: number;
    coupon_code: string | null;
    payment_charge_id: string | null;
    handoff_token: string | null;
    items_summary: string;
    created_at: string | Date;
    updated_at: string | Date;
  }>(
    `SELECT id, user_id, customer_name, payment_rail, status, subtotal_stars, discount_stars,
            total_stars, total_usd_cents, coupon_code, payment_charge_id, handoff_token,
            items_summary, created_at, updated_at
     FROM shop_orders
     ORDER BY created_at DESC
     LIMIT 12`,
  );

  const orders: ShopOrderRow[] = ordersRes.rows.map((o) => ({
    id: o.id,
    userId: Number(o.user_id),
    customerName: o.customer_name,
    paymentRail: o.payment_rail,
    status: o.status,
    subtotalStars: Number(o.subtotal_stars),
    discountStars: Number(o.discount_stars),
    totalStars: Number(o.total_stars),
    totalUsdCents: Number(o.total_usd_cents),
    couponCode: o.coupon_code,
    paymentChargeId: o.payment_charge_id,
    handoffToken: o.handoff_token,
    itemsSummary: o.items_summary,
    createdAtIso: o.created_at instanceof Date ? o.created_at.toISOString() : String(o.created_at),
    updatedAtIso: o.updated_at instanceof Date ? o.updated_at.toISOString() : String(o.updated_at),
  }));

  return {
    products,
    cart,
    activeCoupon,
    subtotalStars,
    discountStars,
    totalStars,
    totalUsdCents,
    orders,
    lastIdempotencyNotice: lastShopIdempotencyNotice,
  };
}

export async function mutateShopCartQty(
  db: PGlite,
  userId: number,
  productId: string,
  delta: number,
): Promise<{ notice: string; sqlSummary: string }> {
  return db.transaction(async (tx) => {
    const prodRes = await tx.query<{ title: string; stock_qty: number }>(
      `SELECT title, stock_qty FROM shop_products WHERE id = $1 FOR UPDATE`,
      [productId],
    );
    const prod = prodRes.rows[0];
    if (!prod) {
      throw new Error(`Unknown product "${productId}".`);
    }

    const curRes = await tx.query<{ qty: number }>(
      `SELECT qty FROM shop_cart_items WHERE user_id = $1 AND product_id = $2`,
      [userId, productId],
    );
    const currentQty = Number(curRes.rows[0]?.qty ?? 0);
    const nextQty = currentQty + delta;

    if (nextQty <= 0) {
      await tx.query(`DELETE FROM shop_cart_items WHERE user_id = $1 AND product_id = $2`, [userId, productId]);
      await updateFsmSession(tx, userId, "shop", "ShopStates:editing_cart", { lastRemoved: productId });
      return {
        notice: `Removed ${prod.title} from cart.`,
        sqlSummary: `DELETE FROM shop_cart_items WHERE user_id=${userId} AND product_id='${productId}'`,
      };
    }

    if (nextQty > Number(prod.stock_qty)) {
      throw new Error(`Only ${prod.stock_qty} units of "${prod.title}" remain in live Postgres stock.`);
    }

    await tx.query(
      `INSERT INTO shop_cart_items (user_id, product_id, qty)
       VALUES ($1, $2, $3)
       ON CONFLICT (user_id, product_id) DO UPDATE SET qty = EXCLUDED.qty`,
      [userId, productId, nextQty],
    );
    await updateFsmSession(tx, userId, "shop", "ShopStates:editing_cart", { productId, qty: nextQty });
    return {
      notice: `Updated ${prod.title} to ${nextQty} in cart.`,
      sqlSummary: `INSERT INTO shop_cart_items VALUES (${userId}, '${productId}', ${nextQty}) ON CONFLICT DO UPDATE`,
    };
  });
}

export async function applyShopCoupon(
  db: PGlite,
  userId: number,
  rawCode: string,
): Promise<{ notice: string; sqlSummary: string }> {
  const code = rawCode.trim().toUpperCase();
  await db.query(`INSERT INTO shop_cart_sessions (user_id) VALUES ($1) ON CONFLICT (user_id) DO NOTHING`, [userId]);

  if (!code) {
    await db.query(`UPDATE shop_cart_sessions SET coupon_code = NULL, updated_at = NOW() WHERE user_id = $1`, [
      userId,
    ]);
    return {
      notice: "Cleared active coupon code.",
      sqlSummary: `UPDATE shop_cart_sessions SET coupon_code = NULL WHERE user_id = ${userId}`,
    };
  }

  const res = await db.query<{ code: string; discount_pct: number; used_count: number; max_uses: number }>(
    `SELECT code, discount_pct, used_count, max_uses
     FROM shop_coupons
     WHERE code = $1 AND active = TRUE`,
    [code],
  );
  const coupon = res.rows[0];
  if (!coupon) {
    throw new Error(`Coupon "${code}" not found. Try ROAST15 or WELCOME20.`);
  }
  if (Number(coupon.used_count) >= Number(coupon.max_uses)) {
    throw new Error(`Coupon "${code}" has reached its max redemption limit (${coupon.max_uses}).`);
  }

  await db.query(`UPDATE shop_cart_sessions SET coupon_code = $1, updated_at = NOW() WHERE user_id = $2`, [
    code,
    userId,
  ]);
  await updateFsmSession(db, userId, "shop", "ShopStates:coupon_applied", { coupon: code });
  return {
    notice: `Applied coupon ${code} (-${coupon.discount_pct}%).`,
    sqlSummary: `UPDATE shop_cart_sessions SET coupon_code='${code}' WHERE user_id=${userId}`,
  };
}

export async function startShopStarsCheckout(
  db: PGlite,
  user: TelegramUser,
): Promise<{ invoice: StarsInvoicePayload; sqlSummary: string }> {
  return db.transaction(async (tx) => {
    const snap = await readShopSnapshot(tx, user.id);
    if (snap.cart.length === 0) {
      throw new Error("Your cart is empty. Add an item before creating a Telegram Stars invoice.");
    }

    // Lock product rows and verify live stock prior to issuing sendInvoice
    for (const line of snap.cart) {
      const lockRes = await tx.query<{ stock_qty: number }>(
        `SELECT stock_qty FROM shop_products WHERE id = $1 FOR UPDATE`,
        [line.productId],
      );
      const stock = Number(lockRes.rows[0]?.stock_qty ?? 0);
      if (stock < line.qty) {
        throw new Error(`Stock insufficient for ${line.title}: requested ${line.qty}, available ${stock}.`);
      }
    }

    const orderId = nextOrderCode();
    const itemsSummary = snap.cart.map((c) => `${c.qty}x ${c.title}`).join(", ");
    const customerLabel = `${user.first_name}${user.last_name ? ` ${user.last_name}` : ""} (@${user.username})`;

    await tx.query(
      `INSERT INTO shop_orders
        (id, user_id, customer_name, payment_rail, status, subtotal_stars, discount_stars, total_stars, total_usd_cents,
         coupon_code, items_json, items_summary)
       VALUES ($1, $2, $3, 'telegram_stars', 'pending_invoice', $4, $5, $6, $7, $8, $9::jsonb, $10)`,
      [
        orderId,
        user.id,
        customerLabel,
        snap.subtotalStars,
        snap.discountStars,
        snap.totalStars,
        snap.totalUsdCents,
        snap.activeCoupon?.code ?? null,
        JSON.stringify(snap.cart),
        itemsSummary,
      ],
    );

    const invoice: StarsInvoicePayload = {
      invoiceId: makeStudioId("inv"),
      blueprint: "shop",
      referenceId: orderId,
      title: `Order ${orderId} · Silk Road Roastery`,
      description: `${itemsSummary}${snap.activeCoupon ? ` (Coupon ${snap.activeCoupon.code})` : ""}`,
      amountStars: snap.totalStars,
      currency: "XTR",
      status: "pending",
    };

    await updateFsmSession(tx, user.id, "shop", "ShopStates:awaiting_pre_checkout", {
      orderId,
      invoiceId: invoice.invoiceId,
      amountStars: snap.totalStars,
    });

    await appendChatMessage(tx, {
      blueprint: "shop",
      sender: "bot",
      senderLabel: "SampleRoasteryBot (aiogram 3)",
      text: `Telegram Stars invoice created for ${orderId} (${snap.totalStars} XTR). Confirm payment in the Stars sheet to run pre_checkout_query -> successful_payment.`,
      starsInvoice: invoice,
      fsmBadge: "ShopStates:awaiting_pre_checkout",
    });

    return {
      invoice,
      sqlSummary: `BEGIN; SELECT stock_qty FROM shop_products FOR UPDATE; INSERT INTO shop_orders (id='${orderId}', status='pending_invoice', total_stars=${snap.totalStars}); COMMIT`,
    };
  });
}

export async function settleShopStarsInvoice(
  db: PGlite,
  user: TelegramUser,
  orderId: string,
  explicitChargeId?: string,
): Promise<{ chargeId: string; duplicateBlocked: boolean; sqlSummary: string }> {
  const chargeId =
    explicitChargeId ?? `stx_live_${orderId.toLowerCase().replace(/[^a-z0-9]/g, "")}_${Date.now().toString(36)}`;

  try {
    return await db.transaction(async (tx) => {
      const orderRes = await tx.query<{
        id: string;
        status: ShopOrderRow["status"];
        total_stars: number;
        coupon_code: string | null;
        items_json: ShopCartLine[];
        items_summary: string;
      }>(
        `SELECT id, status, total_stars, coupon_code, items_json, items_summary
         FROM shop_orders
         WHERE id = $1
         FOR UPDATE`,
        [orderId],
      );

      const order = orderRes.rows[0];
      if (!order) {
        throw new Error(`Order ${orderId} not found.`);
      }

      if (explicitChargeId) {
        // Admin idempotency test: try inserting a duplicate row carrying an already-settled payment_charge_id
        await tx.query(
          `INSERT INTO shop_orders
            (id, user_id, customer_name, payment_rail, status, subtotal_stars, discount_stars, total_stars,
             total_usd_cents, payment_charge_id, items_json, items_summary)
           VALUES ($1, $2, 'Duplicate Webhook Retry', 'telegram_stars', 'paid', $3, 0, $3, 1000, $4, '[]'::jsonb, 'retry')`,
          [`${orderId}-RETRY`, user.id, order.total_stars, explicitChargeId],
        );
      }

      // 1. pre_checkout_query stock deduction (protected by CHECK (stock_qty >= 0))
      for (const item of order.items_json) {
        const upd = await tx.query<{ stock_qty: number }>(
          `UPDATE shop_products
           SET stock_qty = stock_qty - $1
           WHERE id = $2 AND stock_qty >= $1
           RETURNING stock_qty`,
          [item.qty, item.productId],
        );
        if (upd.rows.length === 0) {
          throw new Error(`pre_checkout_query aborted: "${item.title}" sold out before settlement.`);
        }
      }

      if (order.coupon_code) {
        await tx.query(`UPDATE shop_coupons SET used_count = used_count + 1 WHERE code = $1`, [order.coupon_code]);
      }

      // 2. Record UNIQUE telegram_payment_charge_id
      await tx.query(
        `UPDATE shop_orders
         SET status = 'paid',
             payment_charge_id = $1,
             updated_at = NOW()
         WHERE id = $2`,
        [chargeId, orderId],
      );

      // 3. Clear buyer's cart
      await tx.query(`DELETE FROM shop_cart_items WHERE user_id = $1`, [user.id]);
      await tx.query(`UPDATE shop_cart_sessions SET coupon_code = NULL WHERE user_id = $1`, [user.id]);

      await updateFsmSession(tx, user.id, "shop", "ShopStates:payment_settled", {
        orderId,
        paymentChargeId: chargeId,
      });

      await appendChatMessage(tx, {
        blueprint: "shop",
        sender: "bot",
        senderLabel: "SampleRoasteryBot (aiogram 3)",
        text: `Payment confirmed for ${orderId} (${order.total_stars} Stars). Stock deducted transactionally and charge ${chargeId} locked in Postgres UNIQUE(payment_charge_id).`,
        inlineKeyboard: [[{ text: `Track ${orderId}`, callbackData: `shop:order_status:${orderId}` }]],
        fsmBadge: "ShopStates:payment_settled",
      });

      lastShopIdempotencyNotice = `Charge ${chargeId} committed cleanly (stock decremented once).`;
      return {
        chargeId,
        duplicateBlocked: false,
        sqlSummary: `BEGIN; UPDATE shop_products SET stock_qty = stock_qty - qty; UPDATE shop_orders SET status='paid', payment_charge_id='${chargeId}' WHERE id='${orderId}'; COMMIT`,
      };
    });
  } catch (err) {
    if (isPgUniqueViolation(err)) {
      lastShopIdempotencyNotice = `Idempotency verified (SQLSTATE 23505): duplicate webhook for charge ${chargeId} blocked — 0 extra stock deducted.`;
      return {
        chargeId,
        duplicateBlocked: true,
        sqlSummary: `ROLLBACK · SQLSTATE 23505 duplicate key violates shop_orders_payment_charge_id_key ('${chargeId}')`,
      };
    }
    throw err;
  }
}

export async function completeStripeHandoffOrder(
  db: PGlite,
  user: TelegramUser,
): Promise<{ orderId: string; handoffToken: string; sqlSummary: string }> {
  return db.transaction(async (tx) => {
    const snap = await readShopSnapshot(tx, user.id);
    if (snap.cart.length === 0) {
      throw new Error("Add at least one product to test the Stripe / WooCommerce checkout handoff.");
    }

    for (const item of snap.cart) {
      const upd = await tx.query<{ stock_qty: number }>(
        `UPDATE shop_products
         SET stock_qty = stock_qty - $1
         WHERE id = $2 AND stock_qty >= $1
         RETURNING stock_qty`,
        [item.qty, item.productId],
      );
      if (upd.rows.length === 0) {
        throw new Error(`Cannot reserve "${item.title}" — stock exhausted.`);
      }
    }

    if (snap.activeCoupon) {
      await tx.query(`UPDATE shop_coupons SET used_count = used_count + 1 WHERE code = $1`, [
        snap.activeCoupon.code,
      ]);
    }

    const orderId = nextOrderCode();
    const handoffToken = `chk_handoff_${orderId.toLowerCase()}_${Date.now().toString(36)}`;
    const itemsSummary = snap.cart.map((c) => `${c.qty}x ${c.title}`).join(", ");
    const customerLabel = `${user.first_name}${user.last_name ? ` ${user.last_name}` : ""} (@${user.username})`;

    await tx.query(
      `INSERT INTO shop_orders
        (id, user_id, customer_name, payment_rail, status, subtotal_stars, discount_stars, total_stars, total_usd_cents,
         coupon_code, handoff_token, items_json, items_summary)
       VALUES ($1, $2, $3, 'stripe_handoff', 'paid', $4, $5, $6, $7, $8, $9, $10::jsonb, $11)`,
      [
        orderId,
        user.id,
        customerLabel,
        snap.subtotalStars,
        snap.discountStars,
        snap.totalStars,
        snap.totalUsdCents,
        snap.activeCoupon?.code ?? null,
        handoffToken,
        JSON.stringify(snap.cart),
        itemsSummary,
      ],
    );

    await tx.query(`DELETE FROM shop_cart_items WHERE user_id = $1`, [user.id]);
    await tx.query(`UPDATE shop_cart_sessions SET coupon_code = NULL WHERE user_id = $1`, [user.id]);

    await updateFsmSession(tx, user.id, "shop", "ShopStates:handoff_paid", {
      orderId,
      handoffToken,
    });

    const usdFormatted = `$${(snap.totalUsdCents / 100).toFixed(2)}`;
    await appendChatMessage(tx, {
      blueprint: "shop",
      sender: "bot",
      senderLabel: "SampleRoasteryBot (aiogram 3)",
      text: `External Card / WooCommerce checkout settled for ${orderId} (${usdFormatted}) via single-use token ${handoffToken}. Order queued in Merchant Admin.`,
      inlineKeyboard: [[{ text: `Inspect ${orderId}`, callbackData: `shop:order_status:${orderId}` }]],
      fsmBadge: "ShopStates:handoff_paid",
    });

    return {
      orderId,
      handoffToken,
      sqlSummary: `BEGIN; INSERT INTO shop_orders (id='${orderId}', payment_rail='stripe_handoff', handoff_token='${handoffToken}'); COMMIT`,
    };
  });
}
