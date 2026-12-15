import type { BlueprintId, Pane3TabId } from "../types/protocol.ts";

export type AttributionChannel = "upwork" | "pph" | "contra" | "default";

export interface MarketplaceOfferDoor {
  id: string;
  platform: "PeoplePerHour" | "Contra" | "Upwork";
  label: string;
  metaTag: string;
  turnaround: string;
  url: string;
  primary?: boolean;
}

export interface AttributionResolution {
  channel: AttributionChannel;
  heading: string;
  subcopy: string;
  offers: MarketplaceOfferDoor[];
  /** Only render open-source repository & digital starter links in default (non-marketplace) mode. */
  showExternalCodeLinks: boolean;
  ossRepoUrl?: string;
  starterKitUrl?: string;
}

const PPH_DOORS: MarketplaceOfferDoor[] = [
  {
    id: "pph-1139045",
    platform: "PeoplePerHour",
    label: "Python Telegram Bot & Mini App with Database (Offer #1139045)",
    metaTag: "Fixed-Scope Escrow",
    turnaround: "3–5 days",
    url: "https://www.peopleperhour.com/hourlie/x/1139045",
    primary: true,
  },
  {
    id: "pph-1139525",
    platform: "PeoplePerHour",
    label: "Web App, Webhook & Database Security Audit (Offer #1139525)",
    metaTag: "Audit + Fixes",
    turnaround: "2 days",
    url: "https://www.peopleperhour.com/hourlie/x/1139525",
  },
  {
    id: "pph-profile-chat",
    platform: "PeoplePerHour",
    label: "Message Sunnatulla E. in PeoplePerHour Chat",
    metaTag: "PPH Chat",
    turnaround: "Share bot brief",
    url: "https://www.peopleperhour.com/freelancer/technology-programming/sunnatulla-erkinov-full-stack-developer-react-next-js-zxnwxjxx",
  },
];

const CONTRA_DOORS: MarketplaceOfferDoor[] = [
  {
    id: "contra-s3-telegram",
    platform: "Contra",
    label: "Custom Telegram Bot & Mini App in Python (aiogram 3)",
    metaTag: "$100",
    turnaround: "5 days · 0% fee",
    url: "https://contra.com/s/Q6U6YrNY-custom-telegram-bot-in-python",
    primary: true,
  },
  {
    id: "contra-s2-webapp",
    platform: "Contra",
    label: "Custom Web App or Merchant Admin Dashboard (React / Next.js)",
    metaTag: "$400",
    turnaround: "2 weeks",
    url: "https://contra.com/s/vPrrsmNM-web-app-or-admin-dashboard-in-react-nextjs-or-vue",
  },
  {
    id: "contra-profile-chat",
    platform: "Contra",
    label: "Message Sunnatulla E. on Contra",
    metaTag: "Contra Chat",
    turnaround: "0% client fee",
    url: "https://contra.com/sunnatulla_dev",
  },
];

const UPWORK_DOORS: MarketplaceOfferDoor[] = [
  {
    id: "upwork-hire-profile",
    platform: "Upwork",
    label: "Hire or Message Sunnatulla E. on Upwork (Telegram Bots & Mini Apps)",
    metaTag: "$20/hr or Fixed",
    turnaround: "UTC+5",
    url: "https://www.upwork.com/freelancers/~01863728f2ee7efc87",
    primary: true,
  },
  {
    id: "upwork-catalog-bugfix",
    platform: "Upwork",
    label: "Fix One Bug in Your React, Next.js or Node Web App (Catalog)",
    metaTag: "$30",
    turnaround: "1 day",
    url: "https://www.upwork.com/services/product/development-it-a-bug-fixed-in-your-react-vue-next-js-or-node-js-web-app-2117813508364959520",
  },
  {
    id: "upwork-catalog-audit",
    platform: "Upwork",
    label: "Pre-Launch Database & Webhook Security Audit (Catalog)",
    metaTag: "$49",
    turnaround: "2 days",
    url: "https://www.upwork.com/services/product/development-it-a-security-audit-of-your-supabase-and-stripe-app-before-launch-2119630318413044276",
  },
];

export function parseAttributionChannel(search: string): AttributionChannel {
  const params = new URLSearchParams(search.startsWith("?") ? search : `?${search}`);
  const raw = (params.get("via") ?? "").trim().toLowerCase();
  if (raw === "pph" || raw === "peopleperhour") return "pph";
  if (raw === "contra") return "contra";
  if (raw === "upwork" || raw === "uw") return "upwork";
  return "default";
}

export function parseInitialStudioUrlState(search: string): {
  channel: AttributionChannel;
  blueprint: BlueprintId;
  tab: Pane3TabId;
} {
  const params = new URLSearchParams(search.startsWith("?") ? search : `?${search}`);
  const bpRaw = (params.get("blueprint") ?? "").trim().toLowerCase();
  const blueprint: BlueprintId = bpRaw === "booking" ? "booking" : bpRaw === "support" ? "support" : "shop";

  const tabRaw = (params.get("tab") ?? "").trim().toLowerCase();
  const tab: Pane3TabId = tabRaw === "security" ? "security" : tabRaw === "code" ? "code" : "admin";

  return {
    channel: parseAttributionChannel(search),
    blueprint,
    tab,
  };
}

/**
 * Resolves strict Rule-2 ToS-safe marketplace routing:
 * - `?via=pph`: ONLY PeoplePerHour offers & PPH chat (zero Upwork, Contra, GitHub, or store links).
 * - `?via=contra`: ONLY Contra services & Contra chat (zero Upwork, PPH, GitHub, or store links).
 * - `?via=upwork`: ONLY Upwork profile & Project Catalog (zero PPH, Contra, GitHub, or store links).
 * - `default`: Clean multi-marketplace checkout bar + open-source GitHub repo & starter reference.
 * Zero email, t.me, phone, WhatsApp, or off-platform payment links exist in any mode.
 */
export function resolveAttribution(search: string): AttributionResolution {
  const channel = parseAttributionChannel(search);

  if (channel === "pph") {
    return {
      channel: "pph",
      heading: "Book your custom Python Telegram bot or Mini App on PeoplePerHour",
      subcopy:
        "Order fixed-scope aiogram 3 bot + Mini App delivery with verified initData HMAC security and Postgres/SQLite storage through PeoplePerHour escrow, or send your flow in PeoplePerHour chat.",
      offers: PPH_DOORS,
      showExternalCodeLinks: false,
    };
  }

  if (channel === "contra") {
    return {
      channel: "contra",
      heading: "Book custom Python Telegram bot & Mini App build on Contra",
      subcopy:
        "Order a tailored aiogram 3 Telegram bot, Stars/card checkout Mini App, or React merchant admin panel directly on Contra with 0% client marketplace fee.",
      offers: CONTRA_DOORS,
      showExternalCodeLinks: false,
    };
  }

  if (channel === "upwork") {
    return {
      channel: "upwork",
      heading: "Hire or message Sunnatulla E. on Upwork",
      subcopy:
        "Need a custom Python (aiogram 3) Telegram bot, Mini App with initData HMAC validation, Stars/Stripe checkout, or web admin panel? All scoping and contracts stay strictly on Upwork.",
      offers: UPWORK_DOORS,
      showExternalCodeLinks: false,
    };
  }

  return {
    channel: "default",
    heading: "Need a production Python (aiogram 3) Telegram bot + Mini App built for your business?",
    subcopy:
      "Book a fixed-scope Telegram bot, Stars/Stripe Mini App, booking calendar, or merchant dashboard on your preferred freelance marketplace:",
    offers: [CONTRA_DOORS[0]!, PPH_DOORS[0]!, UPWORK_DOORS[0]!, UPWORK_DOORS[1]!],
    showExternalCodeLinks: true,
    ossRepoUrl: "https://github.com/atokim4/telegram-miniapp-studio",
    starterKitUrl: "https://sunnatulladev.gumroad.com/l/telegram-shop-bot-python",
  };
}

/** Preserves `?via=` whenever `?blueprint=` or `?tab=` updates in the address bar. */
export function syncStudioQueryString(
  currentSearch: string,
  updates: Partial<{ blueprint: BlueprintId; tab: Pane3TabId }>,
): string {
  const params = new URLSearchParams(currentSearch.startsWith("?") ? currentSearch : `?${currentSearch}`);
  if (updates.blueprint) {
    params.set("blueprint", updates.blueprint);
  }
  if (updates.tab) {
    params.set("tab", updates.tab);
  }
  const encoded = params.toString();
  return encoded ? `?${encoded}` : "";
}
