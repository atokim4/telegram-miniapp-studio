import type { StudioStateBundle, WebAppColorScheme } from "../types/protocol.ts";
import type { HapticPulseState, TelegramWebAppShimController } from "../webapp/telegram-shim.ts";
import { escapeHtml, formatUsdCents } from "./dom.ts";
import { iconSvg } from "./icons.ts";

export interface WebAppPaneUiState {
  shopCategoryFilter: "All" | "Coffee Beans" | "Brew Gear" | "Bundles";
  couponDraft: string;
  bookingNoteDraft: string;
  supportQuestionDraft: string;
  colorScheme: WebAppColorScheme;
  lastHaptic: HapticPulseState | null;
}

function renderShopMiniApp(bundle: StudioStateBundle, ui: WebAppPaneUiState): string {
  const { shop } = bundle;
  const categories: Array<WebAppPaneUiState["shopCategoryFilter"]> = [
    "All",
    "Coffee Beans",
    "Brew Gear",
    "Bundles",
  ];
  const filtered =
    ui.shopCategoryFilter === "All"
      ? shop.products
      : shop.products.filter((p) => p.category === ui.shopCategoryFilter);

  const qtyByProduct = new Map(shop.cart.map((c) => [c.productId, c.qty]));

  const catTabs = categories
    .map(
      (cat) =>
        `<button type="button" class="wa-chip ${ui.shopCategoryFilter === cat ? "wa-chip--active" : ""}" data-action="shop-filter-cat" data-cat="${escapeHtml(cat)}">${escapeHtml(cat)}</button>`,
    )
    .join("");

  const productCards = filtered
    .map((p) => {
      const inCart = qtyByProduct.get(p.id) ?? 0;
      const soldOut = p.stockQty <= 0;
      return `<div class="wa-card" data-testid="shop-product-${escapeHtml(p.id)}">
        <div class="wa-card-top">
          <div>
            <div class="wa-card-title-row">
              <strong class="wa-card-title">${escapeHtml(p.title)}</strong>
              ${p.badge ? `<span class="wa-tag">${escapeHtml(p.badge)}</span>` : ""}
            </div>
            <p class="wa-card-sub">${escapeHtml(p.variantLabel)} · ${escapeHtml(p.subtitle)}</p>
          </div>
        </div>
        <div class="wa-card-bottom">
          <div class="wa-price-group">
            <span class="wa-stars-price">${iconSvg("star", 13)} ${p.priceStars} XTR</span>
            <span class="wa-usd-price">${formatUsdCents(p.priceUsdCents)} · ${p.stockQty} left</span>
          </div>
          <div class="wa-qty-controls">
            ${
              inCart > 0
                ? `<button type="button" class="wa-qty-btn" aria-label="Decrease ${escapeHtml(p.title)}" data-action="shop-cart-delta" data-product-id="${escapeHtml(p.id)}" data-delta="-1">−</button>
                   <span class="wa-qty-val">${inCart}</span>`
                : ""
            }
            <button
              type="button"
              class="wa-qty-btn wa-qty-btn--add"
              aria-label="Add ${escapeHtml(p.title)}"
              data-action="shop-cart-delta"
              data-product-id="${escapeHtml(p.id)}"
              data-delta="1"
              ${soldOut || inCart >= p.stockQty ? "disabled" : ""}
            >${inCart > 0 ? "+" : "Add"}</button>
          </div>
        </div>
      </div>`;
    })
    .join("");

  return `<div class="wa-view">
    <div class="wa-store-banner">
      <div>
        <strong class="wa-store-name">Silk Road Roastery (Sample Store)</strong>
        <span class="wa-store-meta">Live PGlite stock · Stars &amp; Stripe handoff</span>
      </div>
      <span class="wa-cart-pill" data-testid="webapp-cart-count">${iconSvg("cart", 13)} ${shop.cart.reduce((s, c) => s + c.qty, 0)}</span>
    </div>

    <div class="wa-chip-row" role="tablist" aria-label="Product categories">${catTabs}</div>

    <div class="wa-product-list">${productCards}</div>

    <div class="wa-checkout-box" data-testid="webapp-shop-checkout">
      <div class="wa-coupon-row">
        <label for="wa-coupon-input" class="sr-only">Promo coupon code</label>
        <input
          id="wa-coupon-input"
          type="text"
          class="wa-input"
          data-testid="input-shop-coupon"
          placeholder="Coupon (ROAST15 or WELCOME20)"
          value="${escapeHtml(ui.couponDraft || shop.activeCoupon?.code || "")}"
        />
        <button type="button" class="wa-btn-secondary" data-testid="btn-apply-coupon" data-action="shop-apply-coupon">
          Apply
        </button>
      </div>
      <div class="wa-totals">
        <div class="wa-total-line">
          <span>Subtotal</span>
          <span>${shop.subtotalStars} XTR (${formatUsdCents(shop.cart.reduce((a, c) => a + c.qty * c.unitUsdCents, 0))})</span>
        </div>
        ${
          shop.activeCoupon
            ? `<div class="wa-total-line wa-total-line--discount">
                <span>Coupon ${escapeHtml(shop.activeCoupon.code)} (-${shop.activeCoupon.discountPct}%)</span>
                <span>−${shop.discountStars} XTR</span>
              </div>`
            : ""
        }
        <div class="wa-total-line wa-total-line--final">
          <strong>Total Due</strong>
          <strong data-testid="shop-total-stars">${shop.totalStars} XTR · ${formatUsdCents(shop.totalUsdCents)}</strong>
        </div>
      </div>
      <div class="wa-alt-rail">
        <button
          type="button"
          class="wa-btn-outline"
          data-testid="btn-stripe-handoff"
          data-action="shop-stripe-handoff"
          ${shop.cart.length === 0 ? "disabled" : ""}
        >
          ${iconSvg("external", 13)}
          <span>Stripe / WooCommerce Handoff (${formatUsdCents(shop.totalUsdCents)})</span>
        </button>
      </div>
    </div>
  </div>`;
}

function renderBookingMiniApp(bundle: StudioStateBundle, ui: WebAppPaneUiState): string {
  const { booking } = bundle;
  const resourceButtons = booking.resources
    .map(
      (res) =>
        `<button
          type="button"
          class="wa-resource-tab ${res.id === booking.selectedResourceId ? "wa-resource-tab--active" : ""}"
          data-action="booking-select-resource"
          data-resource-id="${escapeHtml(res.id)}"
        >
          <strong>${escapeHtml(res.name)}</strong>
          <span>${escapeHtml(res.specialty)}</span>
        </button>`,
    )
    .join("");

  const slotButtons = booking.slots
    .map((slot) => {
      const isOpen = slot.status === "open";
      const cls =
        slot.status === "open"
          ? "wa-slot wa-slot--open"
          : slot.status === "booked_by_you"
            ? "wa-slot wa-slot--yours"
            : "wa-slot wa-slot--taken";
      const statusLabel =
        slot.status === "open" ? "Open" : slot.status === "booked_by_you" ? "Your Slot" : "Booked";

      return `<button
        type="button"
        class="${cls}"
        data-testid="slot-${escapeHtml(slot.displayTime)}"
        data-action="${isOpen ? "booking-claim-slot" : slot.appointmentId && slot.status === "booked_by_you" ? "booking-cancel-own" : ""}"
        data-resource-id="${escapeHtml(slot.resourceId)}"
        data-slot-start="${escapeHtml(slot.slotStart)}"
        data-appointment-id="${escapeHtml(slot.appointmentId ?? "")}"
        ${slot.status === "booked_by_other" ? "disabled" : ""}
      >
        <strong class="wa-slot-time">${escapeHtml(slot.displayTime)}</strong>
        <span class="wa-slot-state">${escapeHtml(statusLabel)}</span>
      </button>`;
    })
    .join("");

  const raceBanner = booking.lastRaceReport
    ? `<div class="wa-race-report" data-testid="booking-race-report">
        <div class="wa-race-head">
          ${iconSvg("shield", 15)}
          <strong>14:00 Concurrency Lock Proof (${booking.lastRaceReport.durationMs} ms)</strong>
        </div>
        <p><strong>Winner (201):</strong> ${escapeHtml(booking.lastRaceReport.winnerActor)} → <code>${escapeHtml(booking.lastRaceReport.winnerAppointmentId)}</code></p>
        <p><strong>Contender (409):</strong> ${escapeHtml(booking.lastRaceReport.loserActor)} → <code>SQLSTATE ${escapeHtml(booking.lastRaceReport.postgresSqlState)}</code> (Suggested: ${escapeHtml(booking.lastRaceReport.suggestedSlots.join(", ") || "next day")})</p>
        <p class="wa-race-zero">Double-bookings written to Postgres: <strong>${booking.lastRaceReport.doubleBookingCount}</strong></p>
      </div>`
    : "";

  return `<div class="wa-view">
    <div class="wa-store-banner">
      <div>
        <strong class="wa-store-name">Meridian Clinic (Sample Booking)</strong>
        <span class="wa-store-meta">Dec 16, 2026 · UNIQUE(resource_id, slot_start)</span>
      </div>
      <span class="wa-cart-pill">${iconSvg("calendar", 13)} Live</span>
    </div>

    <div class="wa-resource-list">${resourceButtons}</div>

    <div class="wa-field-group">
      <label for="wa-booking-note" class="wa-label">Visit reason / intake note</label>
      <input
        id="wa-booking-note"
        type="text"
        class="wa-input"
        data-testid="input-booking-note"
        placeholder="e.g. Checkup & consultation"
        value="${escapeHtml(ui.bookingNoteDraft)}"
      />
    </div>

    <div class="wa-slot-grid" role="group" aria-label="Available time slots">${slotButtons}</div>

    ${raceBanner}
  </div>`;
}

function renderSupportMiniApp(bundle: StudioStateBundle, ui: WebAppPaneUiState): string {
  const { support } = bundle;

  const quickPrompts = [
    "How does initData HMAC-SHA256 verification work?",
    "Where is my order #ORD-2401?",
    "How do Telegram Stars refunds and idempotency work?",
  ];

  const turnsHtml = support.recentTurns
    .map(
      (turn) => `<div class="wa-turn-card ${turn.quotaBlocked ? "wa-turn-card--blocked" : ""}">
        <div class="wa-turn-q"><strong>Q:</strong> ${escapeHtml(turn.question)}</div>
        <div class="wa-turn-a">${escapeHtml(turn.answer)}</div>
        <div class="wa-turn-meta">
          <code>${escapeHtml(turn.matchedTool)}</code>
          ${turn.citationRef ? `<span>${escapeHtml(turn.citationRef)}</span>` : ""}
        </div>
      </div>`,
    )
    .join("");

  return `<div class="wa-view">
    <div class="wa-store-banner">
      <div>
        <strong class="wa-store-name">AI Support &amp; Stars Quota Desk</strong>
        <span class="wa-store-meta">Plan: <strong>${support.wallet.planTier === "pro_stars" ? "Pro Stars (25/day)" : "Free Tier (3/day)"}</strong></span>
      </div>
      <span class="wa-cart-pill" data-testid="support-quota-pill">${support.wallet.usedToday}/${support.wallet.dailyLimit} used</span>
    </div>

    <progress
      class="wa-quota-progress"
      max="${support.wallet.dailyLimit}"
      value="${support.wallet.usedToday}"
      aria-label="Daily AI requests used"
    ></progress>

    <div class="wa-quick-prompts">
      ${quickPrompts
        .map(
          (q) =>
            `<button type="button" class="wa-prompt-btn" data-action="support-quick-ask" data-question="${escapeHtml(q)}">${escapeHtml(q)}</button>`,
        )
        .join("")}
    </div>

    <div class="wa-support-ask-row">
      <label for="wa-support-input" class="sr-only">Ask grounded AI assistant</label>
      <input
        id="wa-support-input"
        type="text"
        class="wa-input"
        data-testid="input-support-question"
        placeholder="Ask FAQ or order question..."
        value="${escapeHtml(ui.supportQuestionDraft)}"
      />
      <button type="button" class="wa-btn-secondary" data-testid="btn-support-ask" data-action="support-submit-ask">
        Ask
      </button>
    </div>

    <div class="wa-alt-rail">
      <button type="button" class="wa-btn-outline" data-testid="btn-support-escalate" data-action="support-escalate">
        ${iconSvg("headset", 14)}
        <span>Escalate to Human Operator (Pane 3 Queue)</span>
      </button>
    </div>

    <div class="wa-turns-list">${turnsHtml}</div>
  </div>`;
}

function renderStarsModal(bundle: StudioStateBundle): string {
  const inv = bundle.activeInvoice;
  if (!inv) return "";
  return `<div class="wa-invoice-overlay" data-testid="stars-payment-modal" role="dialog" aria-modal="true" aria-label="Telegram Stars Payment Sheet">
    <div class="wa-invoice-sheet">
      <div class="wa-invoice-sheet-head">
        <span class="wa-stars-badge-lg">${iconSvg("star", 18)}</span>
        <div>
          <strong>${escapeHtml(inv.title)}</strong>
          <p>${escapeHtml(inv.description)}</p>
        </div>
      </div>
      <div class="wa-invoice-breakdown">
        <div><span>Currency</span><code>XTR (Telegram Stars)</code></div>
        <div><span>Pre-Checkout Lock</span><code>SELECT ... FOR UPDATE</code></div>
        <div><span>Idempotency Key</span><code>UNIQUE (payment_charge_id)</code></div>
      </div>
      <div class="wa-invoice-actions">
        <button type="button" class="btn-primary btn-stars-pay" data-testid="btn-confirm-stars" data-action="complete-stars-invoice" data-invoice-id="${escapeHtml(inv.invoiceId)}">
          ${iconSvg("star", 15)}
          <span>Pay ${inv.amountStars} Stars Now</span>
        </button>
        <button type="button" class="wa-btn-cancel" data-action="cancel-stars-invoice" data-invoice-id="${escapeHtml(inv.invoiceId)}">
          Cancel
        </button>
      </div>
    </div>
  </div>`;
}

export function renderWebAppPane(
  bundle: StudioStateBundle,
  shim: TelegramWebAppShimController,
  ui: WebAppPaneUiState,
): string {
  const isRecentHaptic = ui.lastHaptic && Date.now() - ui.lastHaptic.timestampMs < 3500;
  const hapticBadge = isRecentHaptic
    ? `<span class="haptic-pill haptic-pill--active" data-testid="haptic-indicator">Haptic: ${escapeHtml(ui.lastHaptic?.kind)}</span>`
    : `<span class="haptic-pill" data-testid="haptic-indicator">Haptic Ready</span>`;

  const bodyHtml =
    bundle.activeBlueprint === "shop"
      ? renderShopMiniApp(bundle, ui)
      : bundle.activeBlueprint === "booking"
        ? renderBookingMiniApp(bundle, ui)
        : renderSupportMiniApp(bundle, ui);

  return `<section class="studio-pane studio-pane--webapp" data-testid="pane-webapp" aria-label="Isolated Telegram Mini App Viewport">
    <header class="pane-header">
      <div class="pane-title-row">
        <span class="pane-icon-badge">${iconSvg("phone", 16)}</span>
        <div>
          <h2 class="pane-heading">Telegram.WebApp Viewport</h2>
          <p class="pane-subtitle">Signed <code>initData</code> shim, <code>themeParams</code> &amp; <code>MainButton</code></p>
        </div>
      </div>
      <div class="webapp-header-controls">
        ${hapticBadge}
        <button
          type="button"
          class="theme-toggle-btn"
          data-testid="btn-webapp-theme"
          data-action="toggle-webapp-theme"
          title="Toggle Telegram.WebApp.colorScheme (light / dark themeParams)"
        >
          ${shim.colorScheme === "dark" ? iconSvg("sun", 14) : iconSvg("moon", 14)}
          <span>${shim.colorScheme === "dark" ? "Light" : "Dark"}</span>
        </button>
      </div>
    </header>

    <div class="phone-device-shell" data-scheme="${shim.colorScheme}">
      <div class="phone-topbar">
        <div class="phone-topbar-left">
          ${
            shim.BackButton.isVisible
              ? `<button type="button" class="phone-back-btn" data-action="webapp-back-btn" aria-label="WebApp BackButton">${iconSvg("arrowLeft", 15)}</button>`
              : ""
          }
          <strong class="phone-miniapp-title">
            ${
              bundle.activeBlueprint === "shop"
                ? "Mini Shop WebApp"
                : bundle.activeBlueprint === "booking"
                  ? "Clinic Booking WebApp"
                  : "Support Quota WebApp"
            }
          </strong>
        </div>
        <span class="phone-hmac-chip" title="Signed with WebAppData HMAC-SHA256">
          ${iconSvg("lock", 12)}
          <code>200 HMAC</code>
        </span>
      </div>

      <div class="phone-scroll-body">
        ${bodyHtml}
      </div>

      ${
        shim.MainButton.isVisible
          ? `<div class="phone-mainbtn-bar">
              <button
                type="button"
                class="phone-mainbtn"
                data-testid="webapp-main-button"
                data-action="webapp-main-btn"
                ${shim.MainButton.isActive ? "" : "disabled"}
              >
                ${escapeHtml(shim.MainButton.text)}
              </button>
            </div>`
          : ""
      }

      ${renderStarsModal(bundle)}
    </div>
  </section>`;
}
