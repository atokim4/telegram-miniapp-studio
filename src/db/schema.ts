import type { PGlite } from "@electric-sql/pglite";

export const STUDIO_POSTGRES_DDL = `
-- Core Bot FSM + WebApp Cryptographic Replay Nonce Ledger + Chat & Wire Audit Log
CREATE TABLE IF NOT EXISTS bot_fsm_sessions (
  user_id BIGINT PRIMARY KEY,
  blueprint TEXT NOT NULL CHECK (blueprint IN ('shop', 'booking', 'support')),
  fsm_state TEXT NOT NULL,
  state_data JSONB NOT NULL DEFAULT '{}'::jsonb,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS auth_replay_nonces (
  query_id TEXT PRIMARY KEY,
  user_id BIGINT NOT NULL,
  endpoint TEXT NOT NULL,
  consumed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS security_blocked_events (
  id TEXT PRIMARY KEY,
  scenario_id TEXT NOT NULL,
  http_status INT NOT NULL,
  error_code TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS chat_messages (
  seq BIGSERIAL PRIMARY KEY,
  id TEXT NOT NULL UNIQUE,
  blueprint TEXT NOT NULL CHECK (blueprint IN ('shop', 'booking', 'support')),
  sender TEXT NOT NULL CHECK (sender IN ('user', 'bot', 'system')),
  sender_label TEXT NOT NULL,
  body_text TEXT NOT NULL,
  code_block TEXT,
  inline_keyboard_json JSONB,
  stars_invoice_json JSONB,
  fsm_badge TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS protocol_traces (
  seq BIGSERIAL PRIMARY KEY,
  id TEXT NOT NULL UNIQUE,
  source TEXT NOT NULL CHECK (source IN ('chat_bot', 'webapp_bridge', 'merchant_admin', 'security_lab')),
  action_name TEXT NOT NULL,
  sql_summary TEXT NOT NULL,
  http_status INT NOT NULL,
  verdict TEXT NOT NULL,
  duration_ms NUMERIC(8, 2) NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Blueprint A: E-Commerce Mini Shop & Catalog Handoff
CREATE TABLE IF NOT EXISTS shop_products (
  id TEXT PRIMARY KEY,
  category TEXT NOT NULL CHECK (category IN ('Coffee Beans', 'Brew Gear', 'Bundles')),
  title TEXT NOT NULL,
  subtitle TEXT NOT NULL,
  variant_label TEXT NOT NULL,
  price_stars INT NOT NULL CHECK (price_stars > 0),
  price_usd_cents INT NOT NULL CHECK (price_usd_cents > 0),
  stock_qty INT NOT NULL CHECK (stock_qty >= 0),
  badge TEXT,
  sort_order INT NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS shop_coupons (
  code TEXT PRIMARY KEY,
  discount_pct INT NOT NULL CHECK (discount_pct BETWEEN 1 AND 90),
  max_uses INT NOT NULL CHECK (max_uses > 0),
  used_count INT NOT NULL DEFAULT 0 CHECK (used_count >= 0 AND used_count <= max_uses),
  active BOOLEAN NOT NULL DEFAULT TRUE
);

CREATE TABLE IF NOT EXISTS shop_cart_sessions (
  user_id BIGINT PRIMARY KEY,
  coupon_code TEXT REFERENCES shop_coupons(code),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS shop_cart_items (
  user_id BIGINT NOT NULL,
  product_id TEXT NOT NULL REFERENCES shop_products(id) ON DELETE CASCADE,
  qty INT NOT NULL CHECK (qty > 0),
  PRIMARY KEY (user_id, product_id)
);

CREATE TABLE IF NOT EXISTS shop_orders (
  id TEXT PRIMARY KEY,
  user_id BIGINT NOT NULL,
  customer_name TEXT NOT NULL,
  payment_rail TEXT NOT NULL CHECK (payment_rail IN ('telegram_stars', 'stripe_handoff')),
  status TEXT NOT NULL CHECK (status IN ('pending_invoice', 'paid', 'preparing', 'shipped', 'refunded')),
  subtotal_stars INT NOT NULL CHECK (subtotal_stars > 0),
  discount_stars INT NOT NULL DEFAULT 0 CHECK (discount_stars >= 0),
  total_stars INT NOT NULL CHECK (total_stars > 0),
  total_usd_cents INT NOT NULL CHECK (total_usd_cents > 0),
  coupon_code TEXT,
  payment_charge_id TEXT UNIQUE,
  handoff_token TEXT UNIQUE,
  items_json JSONB NOT NULL,
  items_summary TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Blueprint B: Appointment & Service Booking Bot + Mini App
CREATE TABLE IF NOT EXISTS booking_resources (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  specialty TEXT NOT NULL,
  duration_min INT NOT NULL CHECK (duration_min > 0),
  deposit_stars INT NOT NULL CHECK (deposit_stars > 0),
  sort_order INT NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS booking_slots (
  resource_id TEXT NOT NULL REFERENCES booking_resources(id) ON DELETE CASCADE,
  slot_start TEXT NOT NULL,
  display_time TEXT NOT NULL,
  sort_order INT NOT NULL DEFAULT 0,
  PRIMARY KEY (resource_id, slot_start)
);

CREATE TABLE IF NOT EXISTS booking_appointments (
  id TEXT PRIMARY KEY,
  resource_id TEXT NOT NULL REFERENCES booking_resources(id) ON DELETE CASCADE,
  slot_start TEXT NOT NULL,
  user_id BIGINT NOT NULL,
  client_name TEXT NOT NULL,
  service_note TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('confirmed', 'reminded', 'completed', 'cancelled')),
  reminder_sent BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Critical concurrency guard: prevents double-booking the same resource & slot while allowing re-booking if cancelled
CREATE UNIQUE INDEX IF NOT EXISTS booking_active_slot_uniq
  ON booking_appointments (resource_id, slot_start)
  WHERE status <> 'cancelled';

-- Blueprint C: AI Support & Stars Quota Assistant
CREATE TABLE IF NOT EXISTS support_kb_articles (
  id TEXT PRIMARY KEY,
  topic TEXT NOT NULL,
  title TEXT NOT NULL,
  keywords TEXT NOT NULL,
  answer_body TEXT NOT NULL,
  citation_ref TEXT NOT NULL,
  sort_order INT NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS support_quota_wallets (
  user_id BIGINT PRIMARY KEY,
  plan_tier TEXT NOT NULL CHECK (plan_tier IN ('free', 'pro_stars')),
  daily_limit INT NOT NULL CHECK (daily_limit > 0),
  used_today INT NOT NULL DEFAULT 0 CHECK (used_today >= 0),
  upgraded_charge_id TEXT UNIQUE,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS support_turns (
  seq BIGSERIAL PRIMARY KEY,
  user_id BIGINT NOT NULL,
  question TEXT NOT NULL,
  answer TEXT NOT NULL,
  matched_tool TEXT NOT NULL,
  citation_ref TEXT,
  quota_blocked BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS support_tickets (
  id TEXT PRIMARY KEY,
  user_id BIGINT NOT NULL,
  customer_name TEXT NOT NULL,
  question TEXT NOT NULL,
  ai_draft TEXT NOT NULL,
  matched_tool TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('open_escalated', 'answered_by_staff', 'resolved')),
  staff_reply TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
`;

export const DROP_ALL_STUDIO_TABLES_SQL = `
DROP TABLE IF EXISTS
  support_tickets,
  support_turns,
  support_quota_wallets,
  support_kb_articles,
  booking_appointments,
  booking_slots,
  booking_resources,
  shop_orders,
  shop_cart_items,
  shop_cart_sessions,
  shop_coupons,
  shop_products,
  protocol_traces,
  chat_messages,
  security_blocked_events,
  auth_replay_nonces,
  bot_fsm_sessions
CASCADE;
`;

export async function applyStudioSchema(db: PGlite): Promise<void> {
  await db.exec(STUDIO_POSTGRES_DDL);
}

export async function resetStudioSchema(db: PGlite): Promise<void> {
  await db.exec(DROP_ALL_STUDIO_TABLES_SQL);
  await db.exec(STUDIO_POSTGRES_DDL);
}
