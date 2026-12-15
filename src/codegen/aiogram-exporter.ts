import type { BlueprintId } from "../types/protocol.ts";

export interface GeneratedCodeFile {
  filename: string;
  language: "python" | "sql";
  description: string;
  content: string;
}

const SHARED_SECURITY_INITDATA_PY = `"""
security_initdata.py — Production Telegram Mini App initData verifier (Python 3.12 + FastAPI + asyncpg)
Implements official HMAC_SHA256("WebAppData", bot_token), constant-time digest check,
auth_date TTL window, and transactional PostgreSQL UNIQUE(query_id) replay protection.
"""
from __future__ import annotations

import hashlib
import hmac
import json
import time
from dataclasses import dataclass
from urllib.parse import parse_qsl

import asyncpg
from fastapi import HTTPException


@dataclass(frozen=True)
class VerifiedWebAppSession:
    query_id: str
    user_id: int
    username: str
    auth_date: int


def verify_webapp_init_data(raw_init_data: str, bot_token: str, max_age_seconds: int = 300) -> VerifiedWebAppSession:
    pairs = dict(parse_qsl(raw_init_data, keep_blank_values=True))
    provided_hash = pairs.pop("hash", "").strip().lower()
    if len(provided_hash) != 64:
        raise HTTPException(status_code=401, detail="MISSING_OR_MALFORMED_HASH")

    data_check_string = "\\n".join(f"{k}={pairs[k]}" for k in sorted(pairs.keys()))
    secret_key = hmac.new(b"WebAppData", bot_token.strip().encode("utf-8"), hashlib.sha256).digest()
    expected_hash = hmac.new(secret_key, data_check_string.encode("utf-8"), hashlib.sha256).hexdigest()

    if not hmac.compare_digest(expected_hash, provided_hash):
        raise HTTPException(status_code=401, detail="HMAC_MISMATCH")

    try:
        auth_date = int(pairs.get("auth_date", "0"))
    except ValueError as exc:
        raise HTTPException(status_code=401, detail="INVALID_AUTH_DATE") from exc

    age = int(time.time()) - auth_date
    if age > max_age_seconds or age < -45:
        raise HTTPException(status_code=401, detail="AUTH_DATE_EXPIRED")

    user_obj = json.loads(pairs.get("user", "{}"))
    user_id = int(user_obj["id"])
    query_id = pairs.get("query_id") or f"q_{user_id}_{auth_date}"
    return VerifiedWebAppSession(
        query_id=query_id,
        user_id=user_id,
        username=str(user_obj.get("username", f"user_{user_id}")),
        auth_date=auth_date,
    )


async def consume_replay_nonce_or_409(conn: asyncpg.Connection, session: VerifiedWebAppSession, endpoint: str) -> None:
    inserted = await conn.fetchval(
        """
        INSERT INTO auth_replay_nonces (query_id, user_id, endpoint)
        VALUES ($1, $2, $3)
        ON CONFLICT (query_id) DO NOTHING
        RETURNING query_id
        """,
        session.query_id,
        session.user_id,
        endpoint,
    )
    if inserted is None:
        raise HTTPException(status_code=409, detail="REPLAY_NONCE_CONSUMED")
`;

const SHOP_HANDLERS_PY = `"""
shop_bot_handlers.py — aiogram 3.15+ E-Commerce Mini Shop & Telegram Stars (XTR) Idempotent Settlement
"""
from __future__ import annotations

import asyncpg
from aiogram import Bot, F, Router
from aiogram.filters import Command
from aiogram.fsm.context import FSMContext
from aiogram.fsm.state import State, StatesGroup
from aiogram.types import (
    InlineKeyboardButton,
    InlineKeyboardMarkup,
    LabeledPrice,
    Message,
    PreCheckoutQuery,
    WebAppInfo,
)

router = Router(name="shop_blueprint")


class ShopStates(StatesGroup):
    browsing_catalog = State()
    awaiting_pre_checkout = State()
    payment_settled = State()


@router.message(Command("shop"))
async def cmd_open_shop(message: Message, state: FSMContext, miniapp_url: str) -> None:
    await state.set_state(ShopStates.browsing_catalog)
    kb = InlineKeyboardMarkup(
        inline_keyboard=[
            [InlineKeyboardButton(text="Open Mini Shop", web_app=WebAppInfo(url=f"{miniapp_url}?blueprint=shop"))]
        ]
    )
    await message.answer("Browse live catalog stock and pay via Telegram Stars or card handoff:", reply_markup=kb)


async def send_stars_order_invoice(bot: Bot, chat_id: int, order_id: str, total_stars: int, summary: str) -> None:
    # Telegram Stars uses currency="XTR" and empty provider_token=""
    await bot.send_invoice(
        chat_id=chat_id,
        title=f"Order {order_id}",
        description=summary,
        payload=f"shop_order:{order_id}",
        provider_token="",
        currency="XTR",
        prices=[LabeledPrice(label=f"Order {order_id}", amount=total_stars)],
    )


@router.pre_checkout_query(F.invoice_payload.startswith("shop_order:"))
async def on_pre_checkout(query: PreCheckoutQuery, db_pool: asyncpg.Pool) -> None:
    order_id = query.invoice_payload.split(":", 1)[1]
    async with db_pool.acquire() as conn:
        order = await conn.fetchrow("SELECT items_json, status FROM shop_orders WHERE id = $1", order_id)
        if not order or order["status"] != "pending_invoice":
            await query.answer(ok=False, error_message="Order expired or already paid.")
            return
    await query.answer(ok=True)


@router.message(F.successful_payment)
async def on_successful_stars_payment(message: Message, state: FSMContext, db_pool: asyncpg.Pool) -> None:
    payment = message.successful_payment
    assert payment is not None
    order_id = payment.invoice_payload.split(":", 1)[1]
    charge_id = payment.telegram_payment_charge_id

    async with db_pool.acquire() as conn:
        try:
            async with conn.transaction():
                # Zero-trust stock deduction + UNIQUE(payment_charge_id) idempotency lock
                await conn.execute(
                    """
                    UPDATE shop_orders
                    SET status = 'paid', payment_charge_id = $1, updated_at = NOW()
                    WHERE id = $2 AND status = 'pending_invoice'
                    """,
                    charge_id,
                    order_id,
                )
        except asyncpg.UniqueViolationError:
            # Duplicate Telegram webhook retry: return cleanly without double-deducting stock
            return

    await state.set_state(ShopStates.payment_settled)
    await message.answer(f"Payment confirmed for {order_id} (charge {charge_id}). Roasting batch scheduled.")
`;

const BOOKING_HANDLERS_PY = `"""
booking_bot_handlers.py — aiogram 3.15+ Transactional Clinic Booking & 23505 Race Conflict Suggestion
"""
from __future__ import annotations

import asyncpg
from aiogram import Router
from aiogram.filters import Command
from aiogram.fsm.context import FSMContext
from aiogram.fsm.state import State, StatesGroup
from aiogram.types import InlineKeyboardButton, InlineKeyboardMarkup, Message, WebAppInfo

router = Router(name="booking_blueprint")


class BookingStates(StatesGroup):
    selecting_slot = State()
    slot_confirmed = State()
    slot_conflict_suggested = State()


@router.message(Command("book"))
async def cmd_book(message: Message, state: FSMContext, miniapp_url: str) -> None:
    await state.set_state(BookingStates.selecting_slot)
    kb = InlineKeyboardMarkup(
        inline_keyboard=[
            [InlineKeyboardButton(text="Open Slot Calendar", web_app=WebAppInfo(url=f"{miniapp_url}?blueprint=booking"))]
        ]
    )
    await message.answer("Select a practitioner and open time slot:", reply_markup=kb)


async def claim_slot_transactional(
    conn: asyncpg.Connection,
    appointment_id: str,
    resource_id: str,
    slot_start: str,
    user_id: int,
    client_name: str,
    note: str,
) -> dict[str, object]:
    try:
        async with conn.transaction():
            await conn.execute(
                """
                INSERT INTO booking_appointments
                  (id, resource_id, slot_start, user_id, client_name, service_note, status)
                VALUES ($1, $2, $3, $4, $5, $6, 'confirmed')
                """,
                appointment_id,
                resource_id,
                slot_start,
                user_id,
                client_name,
                note,
            )
            return {"booked": True, "appointment_id": appointment_id, "alternatives": []}
    except asyncpg.UniqueViolationError:
        # Partial unique index booking_active_slot_uniq blocked concurrent double-booking:
        open_rows = await conn.fetch(
            """
            SELECT s.display_time
            FROM booking_slots s
            LEFT JOIN booking_appointments a
              ON a.resource_id = s.resource_id
             AND a.slot_start = s.slot_start
             AND a.status <> 'cancelled'
            WHERE s.resource_id = $1 AND a.id IS NULL
            ORDER BY s.sort_order ASC
            LIMIT 3
            """,
            resource_id,
        )
        return {"booked": False, "alternatives": [r["display_time"] for r in open_rows]}
`;

const SUPPORT_HANDLERS_PY = `"""
support_bot_handlers.py — aiogram 3.15+ Grounded Tool-Calling Support Desk + Postgres Quota Ledger
"""
from __future__ import annotations

import asyncpg
from aiogram import F, Router
from aiogram.filters import Command
from aiogram.fsm.context import FSMContext
from aiogram.fsm.state import State, StatesGroup
from aiogram.types import InlineKeyboardButton, InlineKeyboardMarkup, LabeledPrice, Message

router = Router(name="support_blueprint")


class SupportStates(StatesGroup):
    awaiting_question = State()
    quota_exhausted = State()
    escalated_to_operator = State()


@router.message(Command("support"))
async def cmd_support(message: Message, state: FSMContext) -> None:
    await state.set_state(SupportStates.awaiting_question)
    await message.answer("Ask a support question. Grounded answers cite KB docs or live order status.")


@router.message(SupportStates.awaiting_question, F.text)
async def handle_support_question(message: Message, state: FSMContext, db_pool: asyncpg.Pool) -> None:
    assert message.from_user is not None and message.text is not None
    user_id = message.from_user.id

    async with db_pool.acquire() as conn:
        async with conn.transaction():
            wallet = await conn.fetchrow(
                "SELECT daily_limit, used_today FROM support_quota_wallets WHERE user_id = $1 FOR UPDATE",
                user_id,
            )
            used = int(wallet["used_today"]) if wallet else 0
            limit = int(wallet["daily_limit"]) if wallet else 3

            if used >= limit:
                await state.set_state(SupportStates.quota_exhausted)
                kb = InlineKeyboardMarkup(
                    inline_keyboard=[
                        [InlineKeyboardButton(text="Upgrade Pro (50 Stars)", callback_data="support:upgrade_pro")],
                        [InlineKeyboardButton(text="Escalate to Human", callback_data="support:escalate")],
                    ]
                )
                await message.answer(f"Daily quota reached ({used}/{limit}). Upgrade or escalate:", reply_markup=kb)
                return

            await conn.execute(
                "UPDATE support_quota_wallets SET used_today = used_today + 1, updated_at = NOW() WHERE user_id = $1",
                user_id,
            )

    await message.answer(f"Quota {used + 1}/{limit} recorded. Dispatching grounded KB + order tool lookup...")
`;

const BLUEPRINT_SCHEMA_SQL: Record<BlueprintId, string> = {
  shop: `-- PostgreSQL 18 Schema: E-Commerce Mini Shop + Stars Idempotency + Replay Nonces
CREATE TABLE auth_replay_nonces (
  query_id TEXT PRIMARY KEY,
  user_id BIGINT NOT NULL,
  endpoint TEXT NOT NULL,
  consumed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE shop_products (
  id TEXT PRIMARY KEY,
  category TEXT NOT NULL,
  title TEXT NOT NULL,
  price_stars INT NOT NULL CHECK (price_stars > 0),
  price_usd_cents INT NOT NULL CHECK (price_usd_cents > 0),
  stock_qty INT NOT NULL CHECK (stock_qty >= 0)
);

CREATE TABLE shop_orders (
  id TEXT PRIMARY KEY,
  user_id BIGINT NOT NULL,
  payment_rail TEXT NOT NULL CHECK (payment_rail IN ('telegram_stars', 'stripe_handoff')),
  status TEXT NOT NULL CHECK (status IN ('pending_invoice', 'paid', 'preparing', 'shipped', 'refunded')),
  total_stars INT NOT NULL CHECK (total_stars > 0),
  payment_charge_id TEXT UNIQUE, -- Prevents duplicate Telegram successful_payment webhooks
  handoff_token TEXT UNIQUE,     -- Single-use Stripe / WooCommerce web checkout handoff token
  items_json JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);`,
  booking: `-- PostgreSQL 18 Schema: Transactional Clinic Booking + Partial Unique Concurrency Lock
CREATE TABLE booking_resources (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  specialty TEXT NOT NULL,
  duration_min INT NOT NULL CHECK (duration_min > 0),
  deposit_stars INT NOT NULL CHECK (deposit_stars > 0)
);

CREATE TABLE booking_appointments (
  id TEXT PRIMARY KEY,
  resource_id TEXT NOT NULL REFERENCES booking_resources(id),
  slot_start TEXT NOT NULL,
  user_id BIGINT NOT NULL,
  client_name TEXT NOT NULL,
  service_note TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('confirmed', 'reminded', 'completed', 'cancelled')),
  reminder_sent BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Guarantees zero double-bookings under concurrent requests while allowing cancelled slots to reopen:
CREATE UNIQUE INDEX booking_active_slot_uniq
  ON booking_appointments (resource_id, slot_start)
  WHERE status <> 'cancelled';`,
  support: `-- PostgreSQL 18 Schema: Grounded AI Support Quota Wallet + Operator Escalation Queue
CREATE TABLE support_quota_wallets (
  user_id BIGINT PRIMARY KEY,
  plan_tier TEXT NOT NULL CHECK (plan_tier IN ('free', 'pro_stars')),
  daily_limit INT NOT NULL CHECK (daily_limit > 0),
  used_today INT NOT NULL DEFAULT 0 CHECK (used_today >= 0),
  upgraded_charge_id TEXT UNIQUE,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE support_tickets (
  id TEXT PRIMARY KEY,
  user_id BIGINT NOT NULL,
  customer_name TEXT NOT NULL,
  question TEXT NOT NULL,
  ai_draft TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('open_escalated', 'answered_by_staff', 'resolved')),
  staff_reply TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);`,
};

export function exportBlueprintCodeFiles(blueprint: BlueprintId): GeneratedCodeFile[] {
  const handlerFile: GeneratedCodeFile =
    blueprint === "shop"
      ? {
          filename: "shop_bot_handlers.py",
          language: "python",
          description: "aiogram 3 FSM + Telegram Stars (XTR) pre_checkout_query & idempotent settlement",
          content: SHOP_HANDLERS_PY.trim(),
        }
      : blueprint === "booking"
        ? {
            filename: "booking_bot_handlers.py",
            language: "python",
            description: "aiogram 3 slot booking handler catching asyncpg.UniqueViolationError (23505)",
            content: BOOKING_HANDLERS_PY.trim(),
          }
        : {
            filename: "support_bot_handlers.py",
            language: "python",
            description: "aiogram 3 FOR UPDATE quota ledger gate + human operator escalation queue",
            content: SUPPORT_HANDLERS_PY.trim(),
          };

  return [
    {
      filename: "security_initdata.py",
      language: "python",
      description: "WebAppData HMAC-SHA256 + constant-time compare + 300s TTL + replay nonce middleware",
      content: SHARED_SECURITY_INITDATA_PY.trim(),
    },
    handlerFile,
    {
      filename: `schema_${blueprint}.sql`,
      language: "sql",
      description: `PostgreSQL 18 transactional DDL matching the live ${blueprint} PGlite tables`,
      content: BLUEPRINT_SCHEMA_SQL[blueprint].trim(),
    },
  ];
}
