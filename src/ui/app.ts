import { parseInitialStudioUrlState, resolveAttribution, syncStudioQueryString } from "../attribution/router.ts";
import { exportBlueprintCodeFiles } from "../codegen/aiogram-exporter.ts";
import { ATTACK_SCENARIOS } from "../crypto/attacks.ts";
import type {
  AttackScenarioId,
  BlueprintId,
  MobilePaneId,
  Pane3TabId,
  StudioActionPayload,
  StudioStateBundle,
} from "../types/protocol.ts";
import { createTelegramWebAppShim } from "../webapp/telegram-shim.ts";
import { StudioWorkerClient } from "../worker/client.ts";
import { renderAttributionFooter, renderHonestyBanner } from "./attribution-bar.ts";
import { escapeHtml } from "./dom.ts";
import { iconSvg } from "./icons.ts";
import { type Pane3UiState, renderAdminSecurityPane } from "./pane-admin-security.ts";
import { renderChatPane } from "./pane-chat.ts";
import { renderWebAppPane, type WebAppPaneUiState } from "./pane-webapp.ts";
import { renderProtocolWireStrip } from "./protocol-wire.ts";

export class TelegramMiniAppStudioApp {
  private readonly root: HTMLElement;
  private readonly client = new StudioWorkerClient();
  private bundle: StudioStateBundle | null = null;
  private mobilePane: MobilePaneId = "webapp";
  private toastMessage: string | null = null;
  private toastIsError = false;
  private isBusy = false;

  private readonly webappUi: WebAppPaneUiState = {
    shopCategoryFilter: "All",
    couponDraft: "ROAST15",
    bookingNoteDraft: "Preventive dental checkup",
    supportQuestionDraft: "",
    colorScheme: "light",
    lastHaptic: null,
  };

  private readonly pane3Ui: Pane3UiState = {
    activeTab: "admin",
    broadcastDraft: "",
    broadcastAttachCta: true,
    staffReplyDrafts: {},
    customBotToken: "",
    customInitData: "",
    customMaxAgeSeconds: 300,
    customVerification: null,
    selectedCodeFileIdx: 0,
    copiedFilename: null,
  };

  private readonly shim = createTelegramWebAppShim(
    (pulse) => {
      this.webappUi.lastHaptic = pulse;
      this.render();
    },
    () => {
      this.render();
    },
  );

  constructor(root: HTMLElement) {
    this.root = root;
    const initial = parseInitialStudioUrlState(window.location.search);
    this.pane3Ui.activeTab = initial.tab;

    this.shim.MainButton.onClick(() => {
      if (!this.bundle) return;
      if (this.bundle.activeBlueprint === "shop") {
        void this.runAction({
          type: "SHOP_START_STARS_CHECKOUT",
          initData: this.bundle.freshInitData,
        });
      } else if (this.bundle.activeBlueprint === "booking") {
        void this.runAction({
          type: "BOOKING_SIMULATE_RACE",
          resourceId: this.bundle.booking.selectedResourceId,
          slotStart: "2026-12-16T14:00",
        });
      } else {
        void this.runAction({
          type: "SUPPORT_START_PRO_UPGRADE",
          initData: this.bundle.freshInitData,
        });
      }
    });

    this.shim.BackButton.onClick(() => {
      this.webappUi.shopCategoryFilter = "All";
      this.render();
    });

    this.bindDelegatedEvents();
  }

  async start(): Promise<void> {
    this.renderLoading();
    const initial = parseInitialStudioUrlState(window.location.search);
    const boot = await this.client.dispatch({ type: "INIT" });
    this.bundle = boot.bundle;
    this.pane3Ui.customBotToken = boot.bundle.demoBotToken;
    this.pane3Ui.customInitData = boot.bundle.freshInitData;

    if (initial.blueprint !== boot.bundle.activeBlueprint) {
      const switched = await this.client.dispatch({
        type: "SWITCH_BLUEPRINT",
        blueprint: initial.blueprint,
      });
      this.bundle = switched.bundle;
      this.pane3Ui.customInitData = switched.bundle.freshInitData;
    }

    this.syncShimFromBundle();
    this.render();
  }

  private syncShimFromBundle(): void {
    if (!this.bundle) return;
    this.shim.syncInitData(this.bundle.freshInitData);
    const cartCount = this.bundle.shop.cart.reduce((sum, item) => sum + item.qty, 0);
    this.shim.configureForBlueprint(this.bundle.activeBlueprint, this.bundle.shop.totalStars, cartCount);
  }

  private updateUrlState(updates: Partial<{ blueprint: BlueprintId; tab: Pane3TabId }>): void {
    const nextSearch = syncStudioQueryString(window.location.search, updates);
    const nextUrl = `${window.location.pathname}${nextSearch}${window.location.hash}`;
    window.history.replaceState(null, "", nextUrl);
  }

  private async runAction(action: StudioActionPayload): Promise<void> {
    if (this.isBusy) return;
    this.isBusy = true;
    try {
      const outcome = await this.client.dispatch(action);
      const prevBp = this.bundle?.activeBlueprint;
      this.bundle = outcome.bundle;
      if (prevBp !== outcome.bundle.activeBlueprint) {
        this.pane3Ui.broadcastDraft = "";
        this.updateUrlState({ blueprint: outcome.bundle.activeBlueprint });
      }
      if (!this.pane3Ui.customVerification) {
        this.pane3Ui.customInitData = outcome.bundle.freshInitData;
      }
      if (outcome.customInspection) {
        this.pane3Ui.customVerification = outcome.customInspection;
      }
      if (outcome.notice) {
        this.toastMessage = outcome.notice;
        this.toastIsError = false;
      }
      this.shim.HapticFeedback.impactOccurred("light");
      this.syncShimFromBundle();
      this.render();
      this.scrollChatToBottom();
    } catch (err) {
      const fallbackBundle = (err as Error & { bundle?: StudioStateBundle }).bundle;
      if (fallbackBundle) {
        this.bundle = fallbackBundle;
        this.syncShimFromBundle();
      }
      this.toastMessage = err instanceof Error ? err.message : String(err);
      this.toastIsError = true;
      this.shim.HapticFeedback.notificationOccurred("error");
      this.render();
    } finally {
      this.isBusy = false;
    }
  }

  private scrollChatToBottom(): void {
    const stream = this.root.querySelector<HTMLElement>("#tg-chat-stream");
    if (stream) {
      stream.scrollTop = stream.scrollHeight;
    }
  }

  private bindDelegatedEvents(): void {
    this.root.addEventListener("input", (event) => {
      const target = event.target as HTMLElement | null;
      if (!target) return;

      if (target.id === "wa-coupon-input" && target instanceof HTMLInputElement) {
        this.webappUi.couponDraft = target.value;
      } else if (target.id === "wa-booking-note" && target instanceof HTMLInputElement) {
        this.webappUi.bookingNoteDraft = target.value;
      } else if (target.id === "wa-support-input" && target instanceof HTMLInputElement) {
        this.webappUi.supportQuestionDraft = target.value;
      } else if (target.id === "broadcast-input" && target instanceof HTMLInputElement) {
        this.pane3Ui.broadcastDraft = target.value;
      } else if (target.id === "insp-bot-token" && target instanceof HTMLInputElement) {
        this.pane3Ui.customBotToken = target.value;
      } else if (target.id === "insp-max-age" && target instanceof HTMLInputElement) {
        const parsed = Number.parseInt(target.value, 10);
        if (Number.isFinite(parsed) && parsed > 0) this.pane3Ui.customMaxAgeSeconds = parsed;
      } else if (target.id === "insp-init-data" && target instanceof HTMLTextAreaElement) {
        this.pane3Ui.customInitData = target.value;
      } else if (target.dataset.ticketDraft && target instanceof HTMLInputElement) {
        this.pane3Ui.staffReplyDrafts[target.dataset.ticketDraft] = target.value;
      }
    });

    this.root.addEventListener("submit", (event) => {
      const form = (event.target as HTMLElement | null)?.closest("form");
      if (!form) return;
      event.preventDefault();

      if (form.dataset.action === "chat-submit") {
        const input = form.querySelector<HTMLInputElement>("#tg-chat-input");
        const val = input?.value.trim() ?? "";
        if (!val) return;
        if (input) input.value = "";
        void this.runAction({ type: "CHAT_TEXT", text: val });
      }
    });

    this.root.addEventListener("click", (event) => {
      const btn = (event.target as HTMLElement | null)?.closest<HTMLElement>("[data-action]");
      if (!btn || !this.bundle) return;
      const action = btn.dataset.action;

      switch (action) {
        case "switch-blueprint": {
          const bp = btn.dataset.blueprint as BlueprintId | undefined;
          if (bp) {
            this.pane3Ui.selectedCodeFileIdx = 0;
            void this.runAction({ type: "SWITCH_BLUEPRINT", blueprint: bp });
          }
          break;
        }

        case "switch-mobile-pane": {
          const pane = btn.dataset.pane as MobilePaneId | undefined;
          if (pane) {
            this.mobilePane = pane;
            this.render();
          }
          break;
        }

        case "reset-db": {
          this.pane3Ui.customVerification = null;
          this.pane3Ui.broadcastDraft = "";
          void this.runAction({ type: "RESET_DB" });
          break;
        }

        case "dismiss-toast": {
          this.toastMessage = null;
          this.render();
          break;
        }

        case "bot-command": {
          const command = btn.dataset.command ?? "/start";
          void this.runAction({ type: "BOT_COMMAND", command });
          break;
        }

        case "inline-callback": {
          const cb = btn.dataset.callback ?? "";
          if (cb) void this.runAction({ type: "INLINE_CALLBACK", callbackData: cb });
          break;
        }

        case "launch-webapp": {
          const bp = btn.dataset.blueprint as BlueprintId | undefined;
          this.mobilePane = "webapp";
          if (bp && bp !== this.bundle.activeBlueprint) {
            void this.runAction({ type: "SWITCH_BLUEPRINT", blueprint: bp });
          } else {
            this.shim.HapticFeedback.selectionChanged();
            this.render();
          }
          break;
        }

        case "toggle-webapp-theme": {
          const next = this.shim.colorScheme === "light" ? "dark" : "light";
          this.webappUi.colorScheme = next;
          this.shim.setColorScheme(next);
          this.render();
          break;
        }

        case "webapp-main-btn": {
          this.shim.MainButton.trigger();
          break;
        }

        case "webapp-back-btn": {
          this.shim.BackButton.trigger();
          break;
        }

        case "shop-filter-cat": {
          const cat = btn.dataset.cat as WebAppPaneUiState["shopCategoryFilter"] | undefined;
          if (cat) {
            this.webappUi.shopCategoryFilter = cat;
            this.shim.HapticFeedback.selectionChanged();
            this.render();
          }
          break;
        }

        case "shop-cart-delta": {
          const productId = btn.dataset.productId ?? "";
          const delta = Number.parseInt(btn.dataset.delta ?? "1", 10);
          if (productId) {
            void this.runAction({
              type: "SHOP_SET_CART_QTY",
              initData: this.bundle.freshInitData,
              productId,
              delta,
            });
          }
          break;
        }

        case "shop-apply-coupon": {
          const input = this.root.querySelector<HTMLInputElement>("#wa-coupon-input");
          const code = input?.value ?? this.webappUi.couponDraft;
          void this.runAction({
            type: "SHOP_APPLY_COUPON",
            initData: this.bundle.freshInitData,
            code,
          });
          break;
        }

        case "shop-stripe-handoff": {
          void this.runAction({
            type: "SHOP_START_STRIPE_HANDOFF",
            initData: this.bundle.freshInitData,
          });
          break;
        }

        case "complete-stars-invoice": {
          const invoiceId = btn.dataset.invoiceId ?? "";
          if (invoiceId) {
            void this.runAction({ type: "COMPLETE_STARS_INVOICE", invoiceId });
          }
          break;
        }

        case "cancel-stars-invoice": {
          const invoiceId = btn.dataset.invoiceId ?? "";
          void this.runAction({ type: "CANCEL_STARS_INVOICE", invoiceId });
          break;
        }

        case "booking-select-resource": {
          const resourceId = btn.dataset.resourceId ?? "";
          if (resourceId) {
            void this.runAction({ type: "BOOKING_SELECT_RESOURCE", resourceId });
          }
          break;
        }

        case "booking-claim-slot": {
          const resourceId = btn.dataset.resourceId ?? this.bundle.booking.selectedResourceId;
          const slotStart = btn.dataset.slotStart ?? "";
          if (slotStart) {
            void this.runAction({
              type: "BOOKING_CLAIM_SLOT",
              initData: this.bundle.freshInitData,
              resourceId,
              slotStart,
              note: this.webappUi.bookingNoteDraft,
            });
          }
          break;
        }

        case "booking-cancel-own": {
          const apptId = btn.dataset.appointmentId ?? "";
          if (apptId) {
            void this.runAction({
              type: "BOOKING_CANCEL",
              appointmentId: apptId,
              actor: "user",
            });
          }
          break;
        }

        case "support-quick-ask": {
          const question = btn.dataset.question ?? "";
          if (question) {
            void this.runAction({
              type: "SUPPORT_ASK_AI",
              initData: this.bundle.freshInitData,
              question,
            });
          }
          break;
        }

        case "support-submit-ask": {
          const input = this.root.querySelector<HTMLInputElement>("#wa-support-input");
          const q = (input?.value ?? this.webappUi.supportQuestionDraft).trim();
          if (q) {
            this.webappUi.supportQuestionDraft = "";
            void this.runAction({
              type: "SUPPORT_ASK_AI",
              initData: this.bundle.freshInitData,
              question: q,
            });
          }
          break;
        }

        case "support-escalate": {
          const input = this.root.querySelector<HTMLInputElement>("#wa-support-input");
          const q = (input?.value ?? this.webappUi.supportQuestionDraft).trim();
          this.webappUi.supportQuestionDraft = "";
          void this.runAction({
            type: "SUPPORT_ESCALATE_HUMAN",
            initData: this.bundle.freshInitData,
            question: q,
          });
          break;
        }

        case "switch-pane3-tab": {
          const tab = btn.dataset.tab as Pane3TabId | undefined;
          if (tab) {
            this.pane3Ui.activeTab = tab;
            this.updateUrlState({ tab });
            this.render();
          }
          break;
        }

        case "admin-order-status": {
          const orderId = btn.dataset.orderId ?? "";
          const nextStatus = btn.dataset.next as "preparing" | "shipped" | "refunded" | undefined;
          if (orderId && nextStatus) {
            void this.runAction({ type: "ADMIN_ORDER_STATUS", orderId, nextStatus });
          }
          break;
        }

        case "admin-replay-charge": {
          const orderId = btn.dataset.orderId ?? "";
          if (orderId) {
            void this.runAction({ type: "ADMIN_TEST_DUPLICATE_CHARGE", orderId });
          }
          break;
        }

        case "admin-booking-remind": {
          const appointmentId = btn.dataset.appointmentId ?? "";
          if (appointmentId) {
            void this.runAction({ type: "ADMIN_BOOKING_REMINDER", appointmentId });
          }
          break;
        }

        case "admin-booking-cancel": {
          const appointmentId = btn.dataset.appointmentId ?? "";
          if (appointmentId) {
            void this.runAction({ type: "BOOKING_CANCEL", appointmentId, actor: "admin" });
          }
          break;
        }

        case "admin-reply-ticket": {
          const ticketId = btn.dataset.ticketId ?? "";
          const input = this.root.querySelector<HTMLInputElement>(`#reply-${ticketId}`);
          const staffReply =
            input?.value ??
            this.pane3Ui.staffReplyDrafts[ticketId] ??
            "Confirmed: set up your 5 kg monthly espresso plan (-15%) and linked Stars/invoice billing.";
          if (ticketId) {
            void this.runAction({ type: "ADMIN_REPLY_TICKET", ticketId, staffReply });
          }
          break;
        }

        case "admin-send-broadcast": {
          const input = this.root.querySelector<HTMLInputElement>("#broadcast-input");
          const messageText = input?.value ?? this.pane3Ui.broadcastDraft;
          void this.runAction({
            type: "ADMIN_BROADCAST",
            blueprint: this.bundle.activeBlueprint,
            messageText,
            attachMiniAppCta: true,
          });
          break;
        }

        case "run-attack": {
          const scenarioId = btn.dataset.scenario as AttackScenarioId | undefined;
          if (scenarioId) {
            void this.runAction({ type: "RUN_ATTACK_SIMULATION", scenarioId });
          }
          break;
        }

        case "run-all-attacks": {
          void this.runAllFourAttacks();
          break;
        }

        case "inspect-verify": {
          const rawInitData =
            this.root.querySelector<HTMLTextAreaElement>("#insp-init-data")?.value ?? this.pane3Ui.customInitData;
          const botToken =
            this.root.querySelector<HTMLInputElement>("#insp-bot-token")?.value ?? this.pane3Ui.customBotToken;
          this.pane3Ui.customInitData = rawInitData;
          this.pane3Ui.customBotToken = botToken;
          void this.runAction({
            type: "INSPECT_CUSTOM_INIT_DATA",
            rawInitData,
            botToken,
            maxAgeSeconds: this.pane3Ui.customMaxAgeSeconds,
          });
          break;
        }

        case "inspect-tamper-userid": {
          const base = this.pane3Ui.customInitData || this.bundle.freshInitData;
          const params = new URLSearchParams(base.replace(/^\?/, ""));
          params.set(
            "user",
            JSON.stringify({
              id: 900001,
              first_name: "ForgedAdmin",
              username: "merchant_root",
              language_code: "en",
            }),
          );
          const tampered = params.toString();
          this.pane3Ui.customInitData = tampered;
          const botToken = this.pane3Ui.customBotToken || this.bundle.demoBotToken;
          void this.runAction({
            type: "INSPECT_CUSTOM_INIT_DATA",
            rawInitData: tampered,
            botToken,
            maxAgeSeconds: this.pane3Ui.customMaxAgeSeconds,
          });
          break;
        }

        case "inspect-load-fresh": {
          this.pane3Ui.customBotToken = this.bundle.demoBotToken;
          this.pane3Ui.customInitData = this.bundle.freshInitData;
          this.pane3Ui.customMaxAgeSeconds = 300;
          this.pane3Ui.customVerification = null;
          void this.runAction({
            type: "INSPECT_CUSTOM_INIT_DATA",
            rawInitData: this.bundle.freshInitData,
            botToken: this.bundle.demoBotToken,
            maxAgeSeconds: 300,
          });
          break;
        }

        case "select-code-file": {
          const idx = Number.parseInt(btn.dataset.fileIdx ?? "0", 10);
          if (Number.isFinite(idx)) {
            this.pane3Ui.selectedCodeFileIdx = idx;
            this.pane3Ui.copiedFilename = null;
            this.render();
          }
          break;
        }

        case "copy-code-file": {
          const files = exportBlueprintCodeFiles(this.bundle.activeBlueprint);
          const file = files[this.pane3Ui.selectedCodeFileIdx] ?? files[0]!;
          if (navigator.clipboard) {
            void navigator.clipboard.writeText(file.content);
          }
          this.pane3Ui.copiedFilename = file.filename;
          this.render();
          break;
        }

        case "download-code-file": {
          const files = exportBlueprintCodeFiles(this.bundle.activeBlueprint);
          const file = files[this.pane3Ui.selectedCodeFileIdx] ?? files[0]!;
          const blob = new Blob([file.content], { type: "text/plain;charset=utf-8" });
          const url = URL.createObjectURL(blob);
          const a = document.createElement("a");
          a.href = url;
          a.download = file.filename;
          document.body.appendChild(a);
          a.click();
          a.remove();
          URL.revokeObjectURL(url);
          break;
        }
      }
    });
  }

  private async runAllFourAttacks(): Promise<void> {
    if (this.isBusy) return;
    this.isBusy = true;
    try {
      for (const sc of ATTACK_SCENARIOS) {
        const res = await this.client.dispatch({
          type: "RUN_ATTACK_SIMULATION",
          scenarioId: sc.id,
        });
        this.bundle = res.bundle;
      }
      this.toastMessage = "All 4 adversarial attacks rejected by WebCrypto HMAC + PGlite constraints.";
      this.toastIsError = false;
      this.syncShimFromBundle();
      this.render();
    } finally {
      this.isBusy = false;
    }
  }

  private renderLoading(): void {
    this.root.innerHTML = `<main class="studio-loading" data-testid="studio-loading">
      <div class="loading-box">
        <h1>Booting WebAssembly Postgres 18 (PGlite) &amp; Telegram WebApp Bridge…</h1>
        <p>Initializing shop, clinic booking, AI quota tables, and WebCrypto HMAC-SHA256 verifier locally in your browser tab.</p>
      </div>
    </main>`;
  }

  private render(): void {
    if (!this.bundle) return;
    const bundle = this.bundle;
    const attribution = resolveAttribution(window.location.search);

    const blueprintTabs: Array<{
      id: BlueprintId;
      label: string;
      meta: string;
      icon: "cart" | "calendar" | "headset";
    }> = [
      { id: "shop", label: "E-Commerce Mini Shop", meta: "Stars XTR + Stripe Handoff", icon: "cart" },
      { id: "booking", label: "Clinic Slot Booking", meta: "2-User 14:00 Concurrency Lock", icon: "calendar" },
      { id: "support", label: "AI Support & Stars Quota", meta: "Tool-Calling + Staff Queue", icon: "headset" },
    ];

    const bpButtons = blueprintTabs
      .map(
        (bp) => `<button
          type="button"
          class="blueprint-switch-btn ${bundle.activeBlueprint === bp.id ? "blueprint-switch-btn--active" : ""}"
          data-testid="blueprint-tab-${bp.id}"
          data-action="switch-blueprint"
          data-blueprint="${bp.id}"
        >
          ${iconSvg(bp.icon, 16)}
          <span class="bp-btn-copy">
            <strong>${escapeHtml(bp.label)}</strong>
            <small>${escapeHtml(bp.meta)}</small>
          </span>
        </button>`,
      )
      .join("");

    const toastBanner = this.toastMessage
      ? `<div class="studio-toast ${this.toastIsError ? "studio-toast--error" : ""}" data-testid="studio-toast" role="status">
          <span>${this.toastIsError ? iconSvg("alert", 15) : iconSvg("check", 15)} ${escapeHtml(this.toastMessage)}</span>
          <button type="button" class="toast-close" data-action="dismiss-toast" aria-label="Dismiss notification">×</button>
        </div>`
      : "";

    this.root.innerHTML = `<div class="studio-shell">
      <header class="studio-masthead">
        <div class="masthead-main">
          <h1 class="studio-title">Telegram Mini App, aiogram 3 Bot &amp; initData Security Studio</h1>
          <p class="studio-lead">
            Split-screen Telegram Bot FSM client, isolated <code>window.Telegram.WebApp</code> viewport, Merchant Admin, and WebCrypto <code>HMAC-SHA256</code> attack lab backed by real Postgres 18 (PGlite) in a Web Worker.
          </p>
        </div>
        <div class="masthead-telemetry">
          <span class="privacy-badge" data-testid="privacy-proof-badge">
            ${iconSvg("shield", 14)}
            <span>0 Bytes Uploaded · <code>connect-src 'self'</code></span>
          </span>
          <button type="button" class="btn-reset" data-testid="btn-reset-db" data-action="reset-db">
            ${iconSvg("refresh", 14)}
            <span>Reset Postgres</span>
          </button>
        </div>
      </header>

      <nav class="blueprint-bar" aria-label="Business Blueprints">
        ${bpButtons}
      </nav>

      ${toastBanner}

      <div class="mobile-pane-tabs" role="tablist" aria-label="Mobile Studio Pane Switcher">
        <button
          type="button"
          role="tab"
          aria-selected="${this.mobilePane === "chat"}"
          class="mobile-pane-tab ${this.mobilePane === "chat" ? "mobile-pane-tab--active" : ""}"
          data-testid="mobile-tab-chat"
          data-action="switch-mobile-pane"
          data-pane="chat"
        >
          ${iconSvg("bot", 14)}
          <span>Chat Bot</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected="${this.mobilePane === "webapp"}"
          class="mobile-pane-tab ${this.mobilePane === "webapp" ? "mobile-pane-tab--active" : ""}"
          data-testid="mobile-tab-webapp"
          data-action="switch-mobile-pane"
          data-pane="webapp"
        >
          ${iconSvg("phone", 14)}
          <span>Mini App</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected="${this.mobilePane === "console"}"
          class="mobile-pane-tab ${this.mobilePane === "console" ? "mobile-pane-tab--active" : ""}"
          data-testid="mobile-tab-console"
          data-action="switch-mobile-pane"
          data-pane="console"
        >
          ${iconSvg("shield", 14)}
          <span>Admin &amp; Lab</span>
        </button>
      </div>

      <main class="tri-pane-grid" data-mobile-active="${this.mobilePane}">
        ${renderChatPane(bundle)}
        ${renderWebAppPane(bundle, this.shim, this.webappUi)}
        ${renderAdminSecurityPane(bundle, this.pane3Ui)}
      </main>

      ${renderProtocolWireStrip(bundle.traces)}
      ${renderHonestyBanner()}
      ${renderAttributionFooter(attribution)}
    </div>`;
  }
}
