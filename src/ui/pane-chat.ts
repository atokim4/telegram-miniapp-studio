import type { ChatMessage, InlineKeyboardButton, StudioStateBundle } from "../types/protocol.ts";
import { escapeHtml, formatTimeShort } from "./dom.ts";
import { iconSvg } from "./icons.ts";

const SLASH_COMMANDS = ["/shop", "/book", "/support", "/status", "/admin", "/start"] as const;

function renderInlineKeyboard(rows: InlineKeyboardButton[][] | undefined): string {
  if (!rows || rows.length === 0) return "";
  const rowsHtml = rows
    .map((row) => {
      const btns = row
        .map((btn) => {
          const variantClass =
            btn.variant === "primary"
              ? "tg-inline-btn tg-inline-btn--primary"
              : btn.variant === "stars"
                ? "tg-inline-btn tg-inline-btn--stars"
                : "tg-inline-btn";
          if (btn.webAppBlueprint) {
            return `<button type="button" class="${variantClass}" data-action="launch-webapp" data-blueprint="${escapeHtml(btn.webAppBlueprint)}">
              ${iconSvg("phone", 14)}
              <span>${escapeHtml(btn.text)}</span>
            </button>`;
          }
          return `<button type="button" class="${variantClass}" data-action="inline-callback" data-callback="${escapeHtml(btn.callbackData ?? "")}">
            ${btn.variant === "stars" ? iconSvg("star", 14) : ""}
            <span>${escapeHtml(btn.text)}</span>
          </button>`;
        })
        .join("");
      return `<div class="tg-inline-row">${btns}</div>`;
    })
    .join("");
  return `<div class="tg-inline-keyboard">${rowsHtml}</div>`;
}

function renderMessageCard(msg: ChatMessage, activeInvoiceId: string | null): string {
  const roleClass =
    msg.sender === "user"
      ? "tg-msg tg-msg--user"
      : msg.sender === "system"
        ? "tg-msg tg-msg--system"
        : "tg-msg tg-msg--bot";

  const invoiceCard = msg.starsInvoice
    ? `<div class="tg-invoice-card">
        <div class="tg-invoice-header">
          ${iconSvg("star", 15)}
          <strong>${escapeHtml(msg.starsInvoice.title)}</strong>
          <span class="tg-stars-pill">${msg.starsInvoice.amountStars} XTR</span>
        </div>
        <p class="tg-invoice-desc">${escapeHtml(msg.starsInvoice.description)}</p>
        ${
          activeInvoiceId === msg.starsInvoice.invoiceId
            ? `<button type="button" class="tg-inline-btn tg-inline-btn--stars" data-action="complete-stars-invoice" data-invoice-id="${escapeHtml(msg.starsInvoice.invoiceId)}">
                ${iconSvg("star", 14)}
                <span>Confirm ${msg.starsInvoice.amountStars} Stars Payment</span>
              </button>`
            : `<span class="tg-invoice-settled">Invoice processed via Telegram Stars (XTR)</span>`
        }
      </div>`
    : "";

  return `<article class="${roleClass}" data-msg-id="${escapeHtml(msg.id)}">
    <div class="tg-msg-meta">
      <span class="tg-msg-author">${escapeHtml(msg.senderLabel)}</span>
      ${msg.fsmBadge ? `<code class="tg-msg-fsm">${escapeHtml(msg.fsmBadge)}</code>` : ""}
      <time class="tg-msg-time">${formatTimeShort(msg.createdAtIso)}</time>
    </div>
    <div class="tg-msg-body">${escapeHtml(msg.text).replace(/\n/g, "<br/>")}</div>
    ${msg.codeBlock ? `<pre class="tg-msg-code"><code>${escapeHtml(msg.codeBlock)}</code></pre>` : ""}
    ${invoiceCard}
    ${renderInlineKeyboard(msg.inlineKeyboard)}
  </article>`;
}

export function renderChatPane(bundle: StudioStateBundle): string {
  const activeInvoiceId = bundle.activeInvoice?.invoiceId ?? null;
  const cmdPills = SLASH_COMMANDS.map(
    (cmd) =>
      `<button type="button" class="cmd-pill" data-action="bot-command" data-command="${cmd}">${cmd}</button>`,
  ).join("");

  const placeholder =
    bundle.activeBlueprint === "shop"
      ? "Type /status, espresso, or ROAST15..."
      : bundle.activeBlueprint === "booking"
        ? "Type /book, /status, or a visit note..."
        : "Ask about #ORD-2401, initData, or Stars...";

  return `<section class="studio-pane studio-pane--chat" data-testid="pane-chat" aria-label="Telegram Bot Chat & FSM Client">
    <header class="pane-header">
      <div class="pane-title-row">
        <span class="pane-icon-badge">${iconSvg("bot", 16)}</span>
        <div>
          <h2 class="pane-heading">Telegram Chat &amp; aiogram 3 FSM</h2>
          <p class="pane-subtitle">Slash commands, inline callbacks &amp; Admin push notifications</p>
        </div>
      </div>
      <div class="fsm-live-badge" data-testid="fsm-state-badge" title="Active aiogram 3 StatesGroup persisted in PGlite">
        <span class="status-dot status-dot--ok"></span>
        <code>${escapeHtml(bundle.fsm.fsmState)}</code>
      </div>
    </header>

    <div class="cmd-pill-bar" role="toolbar" aria-label="Quick bot slash commands">
      ${cmdPills}
    </div>

    <div class="tg-chat-stream" id="tg-chat-stream" data-testid="chat-stream">
      ${bundle.messages.map((m) => renderMessageCard(m, activeInvoiceId)).join("")}
    </div>

    <form class="tg-chat-composer" id="tg-chat-form" data-action="chat-submit">
      <label for="tg-chat-input" class="sr-only">Send message or slash command to bot</label>
      <input
        id="tg-chat-input"
        name="chatText"
        type="text"
        class="tg-chat-input"
        data-testid="chat-input"
        autocomplete="off"
        placeholder="${escapeHtml(placeholder)}"
      />
      <button type="submit" class="btn-primary btn-send" data-testid="btn-chat-send">
        ${iconSvg("send", 15)}
        <span>Send</span>
      </button>
    </form>
  </section>`;
}
