import type { PGlite } from "@electric-sql/pglite";
import type { InlineKeyboardButton, TelegramUser } from "../types/protocol.ts";

export const DEMO_BOT_TOKEN = "0000000000:DEMO_SANDBOX_TOKEN_NOT_REAL";

export const DEMO_TELEGRAM_USER: TelegramUser = {
  id: 704112,
  first_name: "Aziza",
  last_name: "M.",
  username: "sample_buyer_aziza",
  language_code: "en",
  is_premium: true,
};

export const CONCURRENT_RIVAL_USER: TelegramUser = {
  id: 819405,
  first_name: "Daniel",
  last_name: "V.",
  username: "sample_buyer_daniel",
  language_code: "en",
  is_premium: false,
};

export async function seedStudioDatabase(db: PGlite): Promise<void> {
  // 1. Bot FSM initial state
  await db.query(
    `INSERT INTO bot_fsm_sessions (user_id, blueprint, fsm_state, state_data)
     VALUES ($1, 'shop', 'ShopStates:browsing_catalog', $2::jsonb)
     ON CONFLICT (user_id) DO NOTHING`,
    [DEMO_TELEGRAM_USER.id, JSON.stringify({ activeCategory: "All", lastCommand: "/shop" })],
  );

  // 2. Blueprint A: Sample Store ("Sample Store: Silk Road Coffee & Gear")
  const products: Array<
    [
      string,
      "Coffee Beans" | "Brew Gear" | "Bundles",
      string,
      string,
      string,
      number,
      number,
      number,
      string | null,
      number,
    ]
  > = [
    [
      "prod-espresso-250",
      "Coffee Beans",
      "Samarkand Velvet Espresso",
      "Washed-process arabica, dark cacao & toasted hazelnut roast",
      "250g Whole Bean",
      145,
      1450,
      7,
      "Top Seller",
      1,
    ],
    [
      "prod-filter-250",
      "Coffee Beans",
      "Highland Apricot Pour-Over",
      "Light-medium omni roast with dried apricot & bergamot finish",
      "250g Filter Roast",
      165,
      1650,
      4,
      "Limited Lot",
      2,
    ],
    [
      "prod-dripper-v02",
      "Brew Gear",
      "Ceramic Ribbed Dripper V02",
      "High-thermal-mass stoneware cone + 40 unbleached paper filters",
      "Matte Sand · Size 02",
      240,
      2400,
      3,
      null,
      3,
    ],
    [
      "prod-scale-pro",
      "Brew Gear",
      "Barista Flow Timer Scale",
      "0.1g precision USB-C scale with auto-tare pour-rate readout",
      " Brushed Slate",
      380,
      3800,
      2,
      "Low Stock",
      4,
    ],
    [
      "prod-taster-box",
      "Bundles",
      "Sample Roastery Flight (3 x 150g)",
      "Three single-origin sample bags + brew recipe card",
      "3 x 150g Gift Tin",
      290,
      2900,
      6,
      "Save 15%",
      5,
    ],
  ];

  for (const row of products) {
    await db.query(
      `INSERT INTO shop_products
        (id, category, title, subtitle, variant_label, price_stars, price_usd_cents, stock_qty, badge, sort_order)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
       ON CONFLICT (id) DO NOTHING`,
      row,
    );
  }

  await db.query(
    `INSERT INTO shop_coupons (code, discount_pct, max_uses, used_count, active)
     VALUES
       ('ROAST15', 15, 25, 3, TRUE),
       ('WELCOME20', 20, 10, 2, TRUE)
     ON CONFLICT (code) DO NOTHING`,
  );

  await db.query(
    `INSERT INTO shop_cart_sessions (user_id, coupon_code) VALUES ($1, NULL) ON CONFLICT (user_id) DO NOTHING`,
    [DEMO_TELEGRAM_USER.id],
  );

  // Pre-seed 1 item in cart so the visitor can test Stars or Stripe handoff in 1 click immediately
  await db.query(
    `INSERT INTO shop_cart_items (user_id, product_id, qty)
     VALUES ($1, 'prod-espresso-250', 1)
     ON CONFLICT (user_id, product_id) DO NOTHING`,
    [DEMO_TELEGRAM_USER.id],
  );

  // Pre-seed 1 historical paid order in Admin table so Merchant Admin has immediate live data to dispatch ("Mark Shipped")
  await db.query(
    `INSERT INTO shop_orders
      (id, user_id, customer_name, payment_rail, status, subtotal_stars, discount_stars, total_stars, total_usd_cents,
       coupon_code, payment_charge_id, handoff_token, items_json, items_summary)
     VALUES ($1, $2, $3, 'telegram_stars', 'paid', 290, 0, 290, 2900, NULL, $4, NULL, $5::jsonb, $6)
     ON CONFLICT (id) DO NOTHING`,
    [
      "ORD-2401",
      DEMO_TELEGRAM_USER.id,
      "Aziza M. (@sample_buyer_aziza)",
      "stx_charge_seed_2401_9f1c",
      JSON.stringify([
        { productId: "prod-taster-box", title: "Sample Roastery Flight (3 x 150g)", qty: 1, unitStars: 290 },
      ]),
      "1x Sample Roastery Flight (3 x 150g)",
    ],
  );

  // 3. Blueprint B: Sample Clinic ("Sample Clinic: Meridian Dental & Physio")
  await db.query(
    `INSERT INTO booking_resources (id, name, specialty, duration_min, deposit_stars, sort_order)
     VALUES
       ('res-amina', 'Dr. Amina K. (Sample Clinic)', 'Preventive Dental Checkup · 30 min', 30, 80, 1),
       ('res-timur', 'Timur R. (Sample Physio)', 'Sports Mobility Assessment · 45 min', 45, 110, 2)
     ON CONFLICT (id) DO NOTHING`,
  );

  const slots: Array<[string, string, string, number]> = [
    ["res-amina", "2026-12-16T10:00", "10:00", 1],
    ["res-amina", "2026-12-16T11:30", "11:30", 2],
    ["res-amina", "2026-12-16T14:00", "14:00", 3],
    ["res-amina", "2026-12-16T14:30", "14:30", 4],
    ["res-amina", "2026-12-16T16:00", "16:00", 5],
    ["res-amina", "2026-12-16T17:30", "17:30", 6],
    ["res-timur", "2026-12-16T10:30", "10:30", 1],
    ["res-timur", "2026-12-16T13:00", "13:00", 2],
    ["res-timur", "2026-12-16T14:00", "14:00", 3],
    ["res-timur", "2026-12-16T15:30", "15:30", 4],
  ];

  for (const s of slots) {
    await db.query(
      `INSERT INTO booking_slots (resource_id, slot_start, display_time, sort_order)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (resource_id, slot_start) DO NOTHING`,
      s,
    );
  }

  // Seed one occupied morning slot (11:30) leaving 14:00 open for the 1-click 2-user concurrency race test
  await db.query(
    `INSERT INTO booking_appointments
      (id, resource_id, slot_start, user_id, client_name, service_note, status, reminder_sent)
     VALUES
      ('BKG-510', 'res-amina', '2026-12-16T11:30', 884012, 'Sample Patient · Nodira S.', 'Annual cleaning & X-ray check', 'confirmed', FALSE)
     ON CONFLICT (id) DO NOTHING`,
  );

  // 4. Blueprint C: Sample SaaS AI Support & Stars Quota Assistant
  const kbRows: Array<[string, string, string, string, string, string, number]> = [
    [
      "kb-initdata",
      "Security",
      "How Mini App initData HMAC-SHA256 validation works",
      "initdata hmac signature hash auth_date webappdata 401 token",
      "Derive secret = HMAC_SHA256('WebAppData', bot_token), sort all non-hash fields alphabetically as key=value joined by \\n, verify hex digest in constant time, and enforce auth_date <= 300s.",
      "docs/security-initdata.md#hmac-sha256",
      1,
    ],
    [
      "kb-stars-refund",
      "Billing",
      "Telegram Stars (XTR) invoices, idempotency & refunds",
      "stars xtr invoice refund charge_id payment pre_checkout_query",
      "Stars invoices use currency='XTR' with empty provider_token. Store telegram_payment_charge_id in a UNIQUE column before fulfilling, and call bot.refund_star_payment(user_id, charge_id) for instant refunds.",
      "docs/stars-payments.md#idempotency",
      2,
    ],
    [
      "kb-shipping",
      "Orders",
      "Roastery dispatch cutoff & courier tracking",
      "shipping delivery courier order dispatch roast tracking",
      "Paid orders placed before 16:00 UTC+5 roast and ship same-day. When staff mark an order Shipped in Merchant Admin, aiogram pushes an instant tracking message to the buyer's Telegram chat.",
      "docs/fulfillment-sla.md#cutoff",
      3,
    ],
  ];

  for (const kb of kbRows) {
    await db.query(
      `INSERT INTO support_kb_articles (id, topic, title, keywords, answer_body, citation_ref, sort_order)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       ON CONFLICT (id) DO NOTHING`,
      kb,
    );
  }

  // Start wallet at 2 / 3 daily requests used so user sees 1 instant AI tool call succeed and the next hit the Stars quota gate!
  await db.query(
    `INSERT INTO support_quota_wallets (user_id, plan_tier, daily_limit, used_today, upgraded_charge_id)
     VALUES ($1, 'free', 3, 2, NULL)
     ON CONFLICT (user_id) DO NOTHING`,
    [DEMO_TELEGRAM_USER.id],
  );

  await db.query(
    `INSERT INTO support_turns (user_id, question, answer, matched_tool, citation_ref, quota_blocked)
     VALUES ($1, $2, $3, 'lookup_order_status + search_kb', 'docs/fulfillment-sla.md#cutoff', FALSE)`,
    [
      DEMO_TELEGRAM_USER.id,
      "Where is my Sample Roastery Flight order #ORD-2401?",
      "Order #ORD-2401 (290 Stars · Paid) is queued for today's 16:00 roast batch. As soon as staff click Mark Shipped in Admin, you will receive an instant push update here.",
    ],
  );

  await db.query(
    `INSERT INTO support_tickets
      (id, user_id, customer_name, question, ai_draft, matched_tool, status, staff_reply)
     VALUES ($1, $2, $3, $4, $5, 'escalate_to_human', 'open_escalated', NULL)
     ON CONFLICT (id) DO NOTHING`,
    [
      "TKT-901",
      DEMO_TELEGRAM_USER.id,
      "Aziza M. (@sample_buyer_aziza)",
      "Can we set up a recurring 5 kg office espresso subscription with monthly Stars or invoice billing?",
      "Drafted wholesale tier summary (15% off >= 4 kg/mo); escalated for merchant custom invoice link.",
    ],
  );

  // 5. Initial Chat Transcript per Blueprint
  const shopKeyboard: InlineKeyboardButton[][] = [
    [
      { text: "Open Mini Shop WebApp", webAppBlueprint: "shop", variant: "primary" },
      { text: "Apply ROAST15 (-15%)", callbackData: "shop:coupon:ROAST15" },
    ],
    [{ text: "Check Order #ORD-2401 Status", callbackData: "shop:order_status:ORD-2401" }],
  ];

  await db.query(
    `INSERT INTO chat_messages (id, blueprint, sender, sender_label, body_text, inline_keyboard_json, fsm_badge)
     VALUES
      ('msg-seed-shop-1', 'shop', 'user', 'Aziza M.', '/shop', NULL, 'ShopStates:browsing_catalog'),
      ('msg-seed-shop-2', 'shop', 'bot', 'SampleRoasteryBot (aiogram 3)',
       'Welcome to Silk Road Coffee & Gear (Sample Store). Browse live stock in the Mini App, pay with Telegram Stars (XTR) or a single-use Stripe/WooCommerce checkout token, and watch Merchant Admin updates arrive in this chat.',
       $1::jsonb, 'ShopStates:browsing_catalog'),
      ('msg-seed-book-1', 'booking', 'bot', 'SampleClinicBot (aiogram 3)',
       'Meridian Dental & Physio (Sample Clinic) booking assistant ready. Pick an open slot in the Mini App or run the 2-user 14:00 concurrency race against Postgres UNIQUE(resource_id, slot_start).',
       $2::jsonb, 'BookingStates:selecting_slot'),
      ('msg-seed-sup-1', 'support', 'bot', 'SampleSupportBot (aiogram 3)',
       'AI Support & Stars Quota Desk active (2/3 free daily queries used). Ask a question to run grounded tool-calling over orders + KB, upgrade quota with Stars, or escalate to a human operator in Pane 3.',
       $3::jsonb, 'SupportStates:awaiting_question')
     ON CONFLICT (id) DO NOTHING`,
    [
      JSON.stringify(shopKeyboard),
      JSON.stringify([
        [
          { text: "Open Booking Calendar", webAppBlueprint: "booking", variant: "primary" },
          { text: "Race Test 14:00 Slot", callbackData: "booking:race:14:00" },
        ],
      ]),
      JSON.stringify([
        [
          { text: "Open AI Support Desk", webAppBlueprint: "support", variant: "primary" },
          { text: "Upgrade to Pro (50 Stars)", callbackData: "support:upgrade_pro", variant: "stars" },
        ],
      ]),
    ],
  );

  // 6. Initial Protocol Wire Trace
  await db.query(
    `INSERT INTO protocol_traces (id, source, action_name, sql_summary, http_status, verdict, duration_ms)
     VALUES (
       'trc-boot-001',
       'webapp_bridge',
       'PGlite Postgres 18 Boot + WebAppData HMAC Gate',
       'CREATE TABLE shop_orders (..., payment_charge_id TEXT UNIQUE); CREATE UNIQUE INDEX booking_active_slot_uniq ...',
       200,
       'HMAC_OK · 3 Blueprints Ready',
       4.2
     )
     ON CONFLICT (id) DO NOTHING`,
  );
}
