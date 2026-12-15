import type { ProtocolTraceEntry } from "../types/protocol.ts";
import { escapeHtml, formatTimeShort } from "./dom.ts";
import { iconSvg } from "./icons.ts";

export function renderProtocolWireStrip(traces: ProtocolTraceEntry[]): string {
  const rows = traces
    .slice(0, 6)
    .map((tr) => {
      const ok = tr.httpStatus >= 200 && tr.httpStatus < 300;
      const statusCls = ok ? "wire-status wire-status--ok" : "wire-status wire-status--reject";
      return `<div class="wire-row" data-testid="protocol-wire-row">
        <time class="wire-time">${formatTimeShort(tr.timestampIso)}</time>
        <span class="wire-source">${escapeHtml(tr.source)}</span>
        <strong class="wire-action">${escapeHtml(tr.action)}</strong>
        <code class="wire-sql">${escapeHtml(tr.sqlSummary)}</code>
        <span class="${statusCls}">${tr.httpStatus} · ${escapeHtml(tr.verdict)}</span>
        <span class="wire-ms">${tr.durationMs.toFixed(1)} ms</span>
      </div>`;
    })
    .join("");

  return `<section class="protocol-wire-strip" data-testid="protocol-wire" aria-label="Live Bridge & PGlite SQL Ledger">
    <div class="wire-head">
      <div class="wire-title">
        ${iconSvg("wire", 16)}
        <strong>Live Bot ↔ WebApp ↔ PGlite Postgres 18 Transaction Wire</strong>
      </div>
      <span class="wire-caption">Every button click executes real SQL &amp; WebCrypto checks inside a dedicated Web Worker</span>
    </div>
    <div class="wire-list">${rows}</div>
  </section>`;
}
