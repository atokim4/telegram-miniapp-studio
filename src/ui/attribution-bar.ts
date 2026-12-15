import type { AttributionResolution } from "../attribution/router.ts";
import { escapeHtml } from "./dom.ts";
import { iconSvg } from "./icons.ts";

export function renderHonestyBanner(): string {
  return `<aside class="honesty-disclosure" data-testid="honesty-disclaimer" aria-label="Sample data and zero-upload scope notice">
    ${iconSvg("lock", 15)}
    <p>
      <strong>Personal engineering project on sample business blueprints (not client data):</strong>
      Silk Road Roastery, Meridian Clinic, and Support Desk run 100% locally in your browser tab on WebAssembly Postgres 18 (PGlite) and WebCrypto.
      Custom bot tokens and <code>initData</code> pasted in the Security Lab never leave your device (enforced by <code>connect-src 'self'</code>).
    </p>
  </aside>`;
}

export function renderAttributionFooter(attribution: AttributionResolution): string {
  const offerCards = attribution.offers
    .map(
      (offer) => `<a
        class="cta-offer-card ${offer.primary ? "cta-offer-card--primary" : ""}"
        href="${escapeHtml(offer.url)}"
        target="_blank"
        rel="noopener noreferrer"
        data-testid="cta-offer-${escapeHtml(offer.id)}"
      >
        <div class="cta-offer-top">
          <span class="cta-platform-tag">${escapeHtml(offer.platform)}</span>
          <span class="cta-price-tag">${escapeHtml(offer.metaTag)} · ${escapeHtml(offer.turnaround)}</span>
        </div>
        <strong class="cta-offer-label">${escapeHtml(offer.label)}</strong>
      </a>`,
    )
    .join("");

  const externalCodeLinks =
    attribution.showExternalCodeLinks && attribution.ossRepoUrl
      ? `<div class="cta-oss-links" data-testid="default-oss-links">
          <a href="${escapeHtml(attribution.ossRepoUrl)}" target="_blank" rel="noopener noreferrer" class="cta-text-link">
            ${iconSvg("code", 14)}
            <span>Open-Source Studio Repository (MIT · GitHub)</span>
          </a>
          ${
            attribution.starterKitUrl
              ? `<a href="${escapeHtml(attribution.starterKitUrl)}" target="_blank" rel="noopener noreferrer" class="cta-text-link">
                  ${iconSvg("external", 14)}
                  <span>Python aiogram 3 Shop Bot Source Starter ($24 · Digital Product)</span>
                </a>`
              : ""
          }
        </div>`
      : "";

  return `<footer class="attribution-checkout-bar" data-testid="attribution-checkout-bar" data-channel="${escapeHtml(attribution.channel)}">
    <div class="cta-copy-col">
      <h2 class="cta-heading">${escapeHtml(attribution.heading)}</h2>
      <p class="cta-subcopy">${escapeHtml(attribution.subcopy)}</p>
      ${externalCodeLinks}
    </div>
    <div class="cta-offers-grid">
      ${offerCards}
    </div>
  </footer>`;
}
