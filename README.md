# Telegram Mini App, aiogram 3 Bot & initData Security Studio

Most Telegram Mini App bugs show up where the chat bot, the WebView, and the database meet. Teams validate `initDataUnsafe` in the browser instead of checking the `HMAC-SHA256` signature on the server, trust client-submitted prices, deduct stock twice when Telegram retries a `successful_payment` update, or double-book an appointment slot when two people tap `14:00` at the same time.

This open-source studio runs all three layers side by side in a single browser tab, backed by real PostgreSQL 18 in WebAssembly (`@electric-sql/pglite`) inside a dedicated Web Worker and browser `SubtleCrypto` (`connect-src 'self'`, zero bytes sent over the network).

Live studio: **https://telegram-miniapp-studio.netlify.app**

## What runs in the browser tab

1. **Telegram Chat & `aiogram 3` FSM Client (Pane 1):** slash commands (`/shop`, `/book`, `/support`, `/status`, `/admin`, `/start`), inline callback buttons, Telegram Stars (`XTR`) invoice cards, and a live `StatesGroup` FSM badge persisted in Postgres.
2. **Isolated `window.Telegram.WebApp` Viewport (Pane 2):** authentic `initData` signed with WebCrypto, `initDataUnsafe`, Day/Night `themeParams` switcher, `MainButton`, `BackButton`, visual `HapticFeedback` indicator, and interactive Stars payment sheet.
3. **Merchant Admin, `initData` Attack Lab & Code Exporter (Pane 3):**
   - **Merchant Admin:** dispatch order statuses (`Preparing`, `Mark Shipped`), send 24-hour appointment reminders, resolve human-operator support escalations, replay a duplicate `payment_charge_id` to verify `SQLSTATE 23505` idempotency, and send rate-limited broadcasts back into Pane 1.
   - **Zero-Upload `initData` Inspector & 4 Live Attack Probes:** test any custom `initData` query string and test bot token locally in your browser without sending a single byte over HTTP, or run four one-click attacks against the PGlite worker:
     1. Forged `user.id` privilege escalation (`#704112` -> `#900001`) without `BOT_TOKEN` -> `401 HMAC_MISMATCH`
     2. Stale 24-hour `auth_date` session replay against a 300-second checkout gate -> `401 AUTH_DATE_EXPIRED`
     3. Captured fresh `query_id` double-spend replay -> `409 REPLAY_NONCE_CONSUMED` (`UNIQUE (query_id)`)
     4. Client cart price override (`1 Star` on a `145-Star` item) -> `422 CLIENT_PRICE_TAMPER_REJECTED`
   - **Production Python & SQL Exporter:** inspect, copy, or download matching Python 3.12 (`aiogram 3.15+`, `FastAPI`, `asyncpg`) handlers, `WebAppData` `hmac.compare_digest` middleware, and PostgreSQL 18 DDL.

## Three switchable transactional blueprints

- **E-Commerce Mini Shop (`?blueprint=shop`):** live product stock (`CHECK (stock_qty >= 0)`), persistent cart, coupon limits (`ROAST15`, `WELCOME20`), Telegram Stars lifecycle (`sendInvoice` -> `pre_checkout_query` -> `successful_payment` locked by `UNIQUE (payment_charge_id)`), and single-use Stripe / WooCommerce external checkout handoff tokens.
- **Clinic Appointment Booking (`?blueprint=booking`):** practitioner time-slot matrix guarded by a PostgreSQL partial unique index (`CREATE UNIQUE INDEX booking_active_slot_uniq ON booking_appointments (resource_id, slot_start) WHERE status <> 'cancelled'`). Includes a **Simulate 2 Concurrent Users @ 14:00** button where one transaction commits (`201`) and the second receives `409 Conflict` (`SQLSTATE 23505`) with neighboring open slot suggestions and zero double-bookings.
- **AI Support & Stars Quota Assistant (`?blueprint=support`):** grounded FAQ + live order tool-calling gated by a transactional `SELECT ... FOR UPDATE` daily quota wallet in Postgres, a 50-Stars Pro upgrade (`25/day`), and a human-operator escalation queue.

## Run locally

Requires Node.js `>= 22.18`. No `.env` file, database server, or Telegram token is needed to run the browser studio.

```bash
npm install
npm run dev
```

Run type-checking, ESLint, Prettier, Vitest (WebCrypto vectors + real PGlite integration tests), production build, and headless Chromium E2E checks:

```bash
npm run check
npm run e2e
```

## Note on sample data

Silk Road Roastery, Meridian Clinic, and the Support Desk inside this studio are fictional sample blueprints created for this personal engineering project, not client systems.

## Need a custom Telegram bot or Mini App built?

If you want a production Python (`aiogram 3`) Telegram bot, Telegram Mini App with Stars or Stripe/WooCommerce checkout, booking system, or merchant dashboard built for your business, you can hire Sunnatulla E. on:

- Contra (0% client marketplace fee): https://contra.com/s/Q6U6YrNY-custom-telegram-bot-in-python
- PeoplePerHour (fixed-scope offer): https://www.peopleperhour.com/hourlie/x/1139045
- Upwork: https://www.upwork.com/freelancers/~01863728f2ee7efc87

Prefer starting from a ready Python (`aiogram 3`) codebase? Check out my self-serve templates on Gumroad: [Telegram Shop Bot with Admin Panel ($24)](https://sunnatulladev.gumroad.com/l/telegram-shop-bot-python) and [AI Telegram Bot with OpenAI, Claude & Telegram Stars Plans ($24)](https://sunnatulladev.gumroad.com/l/telegram-ai-assistant-bot).

## License

MIT
