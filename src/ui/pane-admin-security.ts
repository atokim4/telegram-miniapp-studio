import { exportBlueprintCodeFiles } from "../codegen/aiogram-exporter.ts";
import { ATTACK_SCENARIOS } from "../crypto/attacks.ts";
import type {
  AttackSimulationResult,
  InitDataVerificationSteps,
  Pane3TabId,
  StudioStateBundle,
} from "../types/protocol.ts";
import { escapeHtml } from "./dom.ts";
import { iconSvg } from "./icons.ts";

export interface Pane3UiState {
  activeTab: Pane3TabId;
  broadcastDraft: string;
  broadcastAttachCta: boolean;
  staffReplyDrafts: Record<string, string>;
  customBotToken: string;
  customInitData: string;
  customMaxAgeSeconds: number;
  customVerification: InitDataVerificationSteps | null;
  selectedCodeFileIdx: number;
  copiedFilename: string | null;
}

function renderAdminOrdersSection(bundle: StudioStateBundle): string {
  const rows = bundle.shop.orders
    .map((ord) => {
      const canPrep = ord.status === "paid";
      const canShip = ord.status === "paid" || ord.status === "preparing";
      const canReplayCharge = Boolean(ord.paymentChargeId);
      return `<tr data-testid="admin-order-${escapeHtml(ord.id)}">
        <td>
          <strong>${escapeHtml(ord.id)}</strong>
          <div class="table-sub">${escapeHtml(ord.itemsSummary)}</div>
        </td>
        <td>
          <span class="rail-badge">${ord.paymentRail === "telegram_stars" ? `${ord.totalStars} XTR` : `$${(ord.totalUsdCents / 100).toFixed(2)} Card`}</span>
          <div class="table-sub"><code>${escapeHtml(ord.paymentChargeId ?? ord.handoffToken ?? "pending")}</code></div>
        </td>
        <td><span class="status-chip status-chip--${escapeHtml(ord.status)}">${escapeHtml(ord.status)}</span></td>
        <td class="table-actions">
          ${
            canPrep
              ? `<button type="button" class="btn-xs" data-action="admin-order-status" data-order-id="${escapeHtml(ord.id)}" data-next="preparing">Preparing</button>`
              : ""
          }
          ${
            canShip
              ? `<button type="button" class="btn-xs btn-xs--primary" data-testid="btn-ship-${escapeHtml(ord.id)}" data-action="admin-order-status" data-order-id="${escapeHtml(ord.id)}" data-next="shipped">Mark Shipped</button>`
              : ""
          }
          ${
            canReplayCharge
              ? `<button type="button" class="btn-xs" data-testid="btn-replay-charge-${escapeHtml(ord.id)}" data-action="admin-replay-charge" data-order-id="${escapeHtml(ord.id)}" title="Test UNIQUE(payment_charge_id) duplicate webhook protection">23505 Replay</button>`
              : ""
          }
        </td>
      </tr>`;
    })
    .join("");

  return `<div class="admin-section">
    <div class="admin-section-head">
      <h3>Shop Orders &amp; Fulfillment Push</h3>
      <span class="admin-hint">Status changes push live messages to Pane 1</span>
    </div>
    ${
      bundle.shop.lastIdempotencyNotice
        ? `<div class="inline-notice" data-testid="shop-idempotency-banner">${iconSvg("shield", 14)} <span>${escapeHtml(bundle.shop.lastIdempotencyNotice)}</span></div>`
        : ""
    }
    <div class="table-scroll">
      <table class="studio-table">
        <thead>
          <tr><th>Order</th><th>Settlement</th><th>Status</th><th>Dispatch</th></tr>
        </thead>
        <tbody>${rows}</tbody>
      </table>
    </div>
  </div>`;
}

function renderAdminBookingsSection(bundle: StudioStateBundle): string {
  const rows = bundle.booking.appointments
    .map((appt) => {
      const isActive = appt.status !== "cancelled";
      return `<tr data-testid="admin-booking-${escapeHtml(appt.id)}">
        <td>
          <strong>${escapeHtml(appt.id)} · ${escapeHtml(appt.displayTime)}</strong>
          <div class="table-sub">${escapeHtml(appt.resourceName)}</div>
        </td>
        <td>
          <div>${escapeHtml(appt.clientName)}</div>
          <div class="table-sub">${escapeHtml(appt.serviceNote)}</div>
        </td>
        <td><span class="status-chip status-chip--${escapeHtml(appt.status)}">${escapeHtml(appt.status)}</span></td>
        <td class="table-actions">
          ${
            isActive
              ? `<button type="button" class="btn-xs btn-xs--primary" data-testid="btn-remind-${escapeHtml(appt.id)}" data-action="admin-booking-remind" data-appointment-id="${escapeHtml(appt.id)}">Send Reminder</button>
                 <button type="button" class="btn-xs" data-action="admin-booking-cancel" data-appointment-id="${escapeHtml(appt.id)}">Free Slot</button>`
              : `<span class="table-sub">Slot reopened</span>`
          }
        </td>
      </tr>`;
    })
    .join("");

  return `<div class="admin-section">
    <div class="admin-section-head">
      <h3>Clinic Appointments &amp; Staff Reminders</h3>
      <span class="admin-hint">Backed by <code>booking_active_slot_uniq</code></span>
    </div>
    <div class="table-scroll">
      <table class="studio-table">
        <thead>
          <tr><th>Slot</th><th>Patient</th><th>State</th><th>Staff Action</th></tr>
        </thead>
        <tbody>${rows}</tbody>
      </table>
    </div>
  </div>`;
}

function renderAdminSupportSection(bundle: StudioStateBundle, ui: Pane3UiState): string {
  const cards = bundle.support.tickets
    .map((tkt) => {
      const draft =
        ui.staffReplyDrafts[tkt.id] ??
        "Confirmed: set up your 5 kg monthly espresso plan (-15%) and linked Stars/invoice billing.";
      return `<div class="ticket-card" data-testid="admin-ticket-${escapeHtml(tkt.id)}">
        <div class="ticket-head">
          <strong>${escapeHtml(tkt.id)} · ${escapeHtml(tkt.customerName)}</strong>
          <span class="status-chip status-chip--${escapeHtml(tkt.status)}">${escapeHtml(tkt.status)}</span>
        </div>
        <p class="ticket-q">${escapeHtml(tkt.question)}</p>
        <p class="ticket-draft">${escapeHtml(tkt.aiDraft)}</p>
        ${
          tkt.status === "resolved"
            ? `<div class="ticket-resolved"><strong>Operator reply sent:</strong> ${escapeHtml(tkt.staffReply)}</div>`
            : `<div class="ticket-reply-row">
                <label for="reply-${escapeHtml(tkt.id)}" class="sr-only">Operator reply for ${escapeHtml(tkt.id)}</label>
                <input
                  id="reply-${escapeHtml(tkt.id)}"
                  type="text"
                  class="studio-input"
                  data-testid="input-ticket-reply-${escapeHtml(tkt.id)}"
                  data-ticket-draft="${escapeHtml(tkt.id)}"
                  value="${escapeHtml(draft)}"
                />
                <button
                  type="button"
                  class="btn-xs btn-xs--primary"
                  data-testid="btn-resolve-${escapeHtml(tkt.id)}"
                  data-action="admin-reply-ticket"
                  data-ticket-id="${escapeHtml(tkt.id)}"
                >Reply &amp; Resolve</button>
              </div>`
        }
      </div>`;
    })
    .join("");

  return `<div class="admin-section">
    <div class="admin-section-head">
      <h3>Human-Operator Escalation Queue</h3>
      <span class="admin-hint">Replies post directly into Pane 1 Chat</span>
    </div>
    <div class="ticket-list">${cards}</div>
  </div>`;
}

function renderMerchantAdminTab(bundle: StudioStateBundle, ui: Pane3UiState): string {
  const { metrics } = bundle;
  const activeTable =
    bundle.activeBlueprint === "shop"
      ? renderAdminOrdersSection(bundle)
      : bundle.activeBlueprint === "booking"
        ? renderAdminBookingsSection(bundle)
        : renderAdminSupportSection(bundle, ui);

  const defaultBroadcast =
    ui.broadcastDraft ||
    (bundle.activeBlueprint === "shop"
      ? "Fresh Highland Apricot roast lot (4 bags) just dropped: use ROAST15 in the Mini Shop."
      : bundle.activeBlueprint === "booking"
        ? "Two afternoon checkup slots opened for tomorrow: book directly in the Mini App."
        : "Pro AI Support tier (25 queries/day for 50 Stars) now includes instant order lookup.");

  return `<div class="pane3-body" data-testid="tab-panel-admin">
    <div class="kpi-strip">
      <div class="kpi-cell">
        <span class="kpi-label">Settled Stars</span>
        <strong class="kpi-val" data-testid="kpi-stars">${metrics.paidRevenueStars} XTR</strong>
      </div>
      <div class="kpi-cell">
        <span class="kpi-label">Paid Orders</span>
        <strong class="kpi-val">${metrics.paidOrdersCount}</strong>
      </div>
      <div class="kpi-cell">
        <span class="kpi-label">Active Bookings</span>
        <strong class="kpi-val">${metrics.activeBookingsCount}</strong>
      </div>
      <div class="kpi-cell">
        <span class="kpi-label">Blocked Attacks</span>
        <strong class="kpi-val kpi-val--shield" data-testid="kpi-blocked">${metrics.blockedAttacksCount}</strong>
      </div>
    </div>

    ${activeTable}

    <div class="admin-section broadcast-box">
      <div class="admin-section-head">
        <h3>${iconSvg("broadcast", 15)} Broadcast Composer</h3>
        <span class="admin-hint">aiogram 3 rate-limited push -> Pane 1</span>
      </div>
      <div class="broadcast-controls">
        <label for="broadcast-input" class="sr-only">Broadcast message text</label>
        <input
          id="broadcast-input"
          type="text"
          class="studio-input"
          data-testid="input-broadcast"
          value="${escapeHtml(defaultBroadcast)}"
        />
        <button type="button" class="btn-primary" data-testid="btn-send-broadcast" data-action="admin-send-broadcast">
          Dispatch
        </button>
      </div>
    </div>
  </div>`;
}

function renderAttackResultCard(res: AttackSimulationResult): string {
  return `<div class="attack-result-card" data-testid="attack-result-${escapeHtml(res.scenarioId)}">
    <div class="attack-result-top">
      <strong>${escapeHtml(res.title)}</strong>
      <span class="verdict-pill verdict-pill--blocked">${res.httpStatus} ${escapeHtml(res.errorCode)}</span>
    </div>
    <p class="attack-detail"><strong>Payload:</strong> ${escapeHtml(res.payloadSummary)}</p>
    <p class="attack-detail"><strong>Defense:</strong> ${escapeHtml(res.defenseVerdict)}</p>
    <code class="attack-code">${escapeHtml(res.sqlOrCryptoGuard)}</code>
  </div>`;
}

function renderSecurityLabTab(bundle: StudioStateBundle, ui: Pane3UiState): string {
  const inspection = ui.customVerification ?? bundle.initDataVerification;
  const rawValue = ui.customInitData || bundle.freshInitData;
  const tokenValue = ui.customBotToken || bundle.demoBotToken;

  const resultByScenario = new Map(bundle.attackResults.map((r) => [r.scenarioId, r]));

  const attackButtons = ATTACK_SCENARIOS.map((sc) => {
    const ran = resultByScenario.get(sc.id);
    return `<div class="attack-probe-row">
      <div class="attack-probe-info">
        <strong>${escapeHtml(sc.title)}</strong>
        <p>${escapeHtml(sc.threatVector)}</p>
      </div>
      <button
        type="button"
        class="btn-attack"
        data-testid="btn-attack-${escapeHtml(sc.id)}"
        data-action="run-attack"
        data-scenario="${escapeHtml(sc.id)}"
      >
        ${ran ? `Re-Run (${ran.httpStatus})` : `Simulate -> ${sc.expectedHttpStatus}`}
      </button>
    </div>`;
  }).join("");

  return `<div class="pane3-body" data-testid="tab-panel-security">
    <div class="admin-section">
      <div class="admin-section-head">
        <h3>Live PGlite + WebCrypto Attack Simulations</h3>
        <button type="button" class="btn-xs btn-xs--primary" data-testid="btn-run-all-attacks" data-action="run-all-attacks">
          Run All 4 Attack Probes
        </button>
      </div>
      <div class="attack-probe-list">${attackButtons}</div>
      ${
        bundle.attackResults.length > 0
          ? `<div class="attack-results-stack" data-testid="attack-results-list">
              ${bundle.attackResults.map(renderAttackResultCard).join("")}
             </div>`
          : ""
      }
    </div>

    <div class="admin-section">
      <div class="admin-section-head">
        <h3>Zero-Upload WebCrypto <code>initData</code> Inspector</h3>
        <span class="zero-upload-tag">0 Bytes Sent Over Network</span>
      </div>

      <div class="inspector-grid">
        <div>
          <label for="insp-bot-token" class="field-label">Test Bot Token (HMAC secret key input)</label>
          <input
            id="insp-bot-token"
            type="text"
            class="studio-input mono-input"
            data-testid="input-inspector-token"
            value="${escapeHtml(tokenValue)}"
          />
        </div>
        <div>
          <label for="insp-max-age" class="field-label">Freshness TTL (sec)</label>
          <input
            id="insp-max-age"
            type="number"
            min="10"
            max="86400"
            class="studio-input mono-input"
            data-testid="input-inspector-ttl"
            value="${ui.customMaxAgeSeconds}"
          />
        </div>
      </div>

      <div class="inspector-field">
        <label for="insp-init-data" class="field-label">Raw <code>window.Telegram.WebApp.initData</code> Query String</label>
        <textarea
          id="insp-init-data"
          rows="3"
          class="studio-textarea mono-input"
          data-testid="input-inspector-initdata"
        >${escapeHtml(rawValue)}</textarea>
      </div>

      <div class="inspector-btn-row">
        <button type="button" class="btn-primary" data-testid="btn-verify-initdata" data-action="inspect-verify">
          ${iconSvg("shield", 14)}
          <span>Verify HMAC-SHA256 Locally</span>
        </button>
        <button type="button" class="btn-xs" data-testid="btn-tamper-initdata" data-action="inspect-tamper-userid">
          Tamper user.id -> 900001
        </button>
        <button type="button" class="btn-xs" data-action="inspect-load-fresh">
          Reset to Fresh Valid initData
        </button>
      </div>

      <div class="crypto-trace-box ${inspection.ok ? "crypto-trace-box--ok" : "crypto-trace-box--fail"}" data-testid="crypto-verdict-box">
        <div class="crypto-verdict-head">
          <strong>${inspection.ok ? iconSvg("check", 15) : iconSvg("alert", 15)} ${escapeHtml(inspection.summary)}</strong>
          <code>HTTP ${inspection.httpStatus} · ${escapeHtml(inspection.errorCode)}</code>
        </div>
        <dl class="crypto-dl">
          <div>
            <dt>1. <code>HMAC_SHA256("WebAppData", bot_token)</code></dt>
            <dd><code>${escapeHtml(inspection.webAppDataSecretHex)}</code></dd>
          </div>
          <div>
            <dt>2. Sorted <code>data_check_string</code> (<code>key=value\n</code>)</dt>
            <dd><pre class="crypto-pre"><code>${escapeHtml(inspection.dataCheckString || "(empty)")}</code></pre></dd>
          </div>
          <div>
            <dt>3. Expected vs Provided Hex Digest</dt>
            <dd>
              <div>Expected: <code>${escapeHtml(inspection.computedHashHex || "—")}</code></div>
              <div>Provided: <code>${escapeHtml(inspection.providedHashHex || "—")}</code></div>
            </dd>
          </div>
          <div>
            <dt>4. <code>auth_date</code> Freshness Check</dt>
            <dd><code>age=${inspection.ageSeconds ?? "n/a"}s</code> (max TTL: <code>${inspection.maxAgeSeconds}s</code> · ISO: <code>${escapeHtml(inspection.authDateIso ?? "n/a")}</code>)</dd>
          </div>
        </dl>
      </div>
    </div>
  </div>`;
}

function renderCodeExporterTab(bundle: StudioStateBundle, ui: Pane3UiState): string {
  const files = exportBlueprintCodeFiles(bundle.activeBlueprint);
  const idx = Math.min(files.length - 1, Math.max(0, ui.selectedCodeFileIdx));
  const current = files[idx]!;

  const fileTabs = files
    .map(
      (f, i) =>
        `<button
          type="button"
          class="code-file-tab ${i === idx ? "code-file-tab--active" : ""}"
          data-action="select-code-file"
          data-file-idx="${i}"
        >${escapeHtml(f.filename)}</button>`,
    )
    .join("");

  return `<div class="pane3-body" data-testid="tab-panel-code">
    <div class="admin-section">
      <div class="admin-section-head">
        <h3>Production Python (<code>aiogram 3</code>) &amp; Postgres 18 DDL</h3>
        <div class="code-actions">
          <button type="button" class="btn-xs" data-testid="btn-copy-code" data-action="copy-code-file">
            ${iconSvg("copy", 13)}
            <span>${ui.copiedFilename === current.filename ? "Copied" : "Copy"}</span>
          </button>
          <button type="button" class="btn-xs btn-xs--primary" data-testid="btn-download-code" data-action="download-code-file">
            ${iconSvg("download", 13)}
            <span>Download ${escapeHtml(current.filename)}</span>
          </button>
        </div>
      </div>
      <p class="code-desc">${escapeHtml(current.description)}</p>
      <div class="code-file-tabs">${fileTabs}</div>
      <pre class="code-export-pre" data-testid="exported-code-block"><code>${escapeHtml(current.content)}</code></pre>
    </div>
  </div>`;
}

export function renderAdminSecurityPane(bundle: StudioStateBundle, ui: Pane3UiState): string {
  const tabBody =
    ui.activeTab === "admin"
      ? renderMerchantAdminTab(bundle, ui)
      : ui.activeTab === "security"
        ? renderSecurityLabTab(bundle, ui)
        : renderCodeExporterTab(bundle, ui);

  return `<section class="studio-pane studio-pane--console" data-testid="pane-console" aria-label="Merchant Admin, initData Security Lab, and aiogram 3 Code">
    <header class="pane-header pane-header--tabs">
      <div class="pane3-tabs" role="tablist" aria-label="Operational Console Views">
        <button
          type="button"
          role="tab"
          aria-selected="${ui.activeTab === "admin"}"
          class="pane3-tab ${ui.activeTab === "admin" ? "pane3-tab--active" : ""}"
          data-testid="tab-btn-admin"
          data-action="switch-pane3-tab"
          data-tab="admin"
        >
          <span>Merchant Admin</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected="${ui.activeTab === "security"}"
          class="pane3-tab ${ui.activeTab === "security" ? "pane3-tab--active" : ""}"
          data-testid="tab-btn-security"
          data-action="switch-pane3-tab"
          data-tab="security"
        >
          ${iconSvg("shield", 14)}
          <span>initData Attack Lab</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected="${ui.activeTab === "code"}"
          class="pane3-tab ${ui.activeTab === "code" ? "pane3-tab--active" : ""}"
          data-testid="tab-btn-code"
          data-action="switch-pane3-tab"
          data-tab="code"
        >
          ${iconSvg("code", 14)}
          <span>aiogram 3 + SQL</span>
        </button>
      </div>
    </header>
    ${tabBody}
  </section>`;
}
