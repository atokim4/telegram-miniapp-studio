import { parseInitDataUnsafe } from "../crypto/init-data.ts";
import type {
  BlueprintId,
  ParsedInitDataUnsafe,
  TelegramThemeParams,
  WebAppColorScheme,
} from "../types/protocol.ts";

export const TELEGRAM_LIGHT_THEME: TelegramThemeParams = {
  bg_color: "#ffffff",
  secondary_bg_color: "#f2f4f7",
  text_color: "#141b24",
  hint_color: "#526071",
  link_color: "#1a73b8",
  button_color: "#1a73b8",
  button_text_color: "#ffffff",
  header_bg_color: "#f8f9fb",
};

export const TELEGRAM_DARK_THEME: TelegramThemeParams = {
  bg_color: "#17212b",
  secondary_bg_color: "#0e1621",
  text_color: "#f5f7fa",
  hint_color: "#8fa2b7",
  link_color: "#5eb5f7",
  button_color: "#2b87d3",
  button_text_color: "#ffffff",
  header_bg_color: "#17212b",
};

export interface HapticPulseState {
  kind: string;
  timestampMs: number;
}

export interface MainButtonConfig {
  text: string;
  isVisible: boolean;
  isActive: boolean;
  isProgressVisible: boolean;
}

export interface TelegramWebAppShimController {
  colorScheme: WebAppColorScheme;
  themeParams: TelegramThemeParams;
  initData: string;
  initDataUnsafe: ParsedInitDataUnsafe;
  isExpanded: boolean;
  viewportHeight: number;
  MainButton: MainButtonConfig & {
    setText(text: string): void;
    show(): void;
    hide(): void;
    onClick(cb: () => void): void;
    trigger(): void;
  };
  BackButton: {
    isVisible: boolean;
    show(): void;
    hide(): void;
    onClick(cb: () => void): void;
    trigger(): void;
  };
  HapticFeedback: {
    impactOccurred(style: "light" | "medium" | "heavy" | "rigid" | "soft"): void;
    notificationOccurred(type: "error" | "success" | "warning"): void;
    selectionChanged(): void;
  };
  syncInitData(rawInitData: string): void;
  setColorScheme(scheme: WebAppColorScheme): void;
  configureForBlueprint(blueprint: BlueprintId, cartTotalStars: number, cartCount: number): void;
  openInvoice(urlOrSlug: string, callback?: (status: "paid" | "cancelled") => void): void;
  ready(): void;
  expand(): void;
}

declare global {
  interface Window {
    Telegram?: {
      WebApp: TelegramWebAppShimController;
    };
  }
}

export function createTelegramWebAppShim(
  onHapticPulse: (pulse: HapticPulseState) => void,
  onInvoiceRequested?: (slug: string) => void,
): TelegramWebAppShimController {
  let mainClickHandlers: Array<() => void> = [];
  let backClickHandlers: Array<() => void> = [];

  const controller: TelegramWebAppShimController = {
    colorScheme: "light",
    themeParams: { ...TELEGRAM_LIGHT_THEME },
    initData: "",
    initDataUnsafe: {},
    isExpanded: true,
    viewportHeight: 620,
    MainButton: {
      text: "Pay with Telegram Stars",
      isVisible: true,
      isActive: true,
      isProgressVisible: false,
      setText(text: string) {
        this.text = text;
      },
      show() {
        this.isVisible = true;
      },
      hide() {
        this.isVisible = false;
      },
      onClick(cb: () => void) {
        mainClickHandlers = [cb];
      },
      trigger() {
        if (!this.isActive) return;
        controller.HapticFeedback.impactOccurred("medium");
        for (const fn of mainClickHandlers) fn();
      },
    },
    BackButton: {
      isVisible: false,
      show() {
        this.isVisible = true;
      },
      hide() {
        this.isVisible = false;
      },
      onClick(cb: () => void) {
        backClickHandlers = [cb];
      },
      trigger() {
        controller.HapticFeedback.selectionChanged();
        for (const fn of backClickHandlers) fn();
      },
    },
    HapticFeedback: {
      impactOccurred(style) {
        onHapticPulse({ kind: `impact:${style}`, timestampMs: Date.now() });
      },
      notificationOccurred(type) {
        onHapticPulse({ kind: `notify:${type}`, timestampMs: Date.now() });
      },
      selectionChanged() {
        onHapticPulse({ kind: "selection", timestampMs: Date.now() });
      },
    },
    syncInitData(rawInitData: string) {
      this.initData = rawInitData;
      this.initDataUnsafe = parseInitDataUnsafe(rawInitData);
    },
    setColorScheme(scheme: WebAppColorScheme) {
      this.colorScheme = scheme;
      this.themeParams = scheme === "dark" ? { ...TELEGRAM_DARK_THEME } : { ...TELEGRAM_LIGHT_THEME };
      this.HapticFeedback.selectionChanged();
    },
    configureForBlueprint(blueprint: BlueprintId, cartTotalStars: number, cartCount: number) {
      if (blueprint === "shop") {
        this.BackButton.isVisible = cartCount > 0;
        if (cartCount > 0) {
          this.MainButton.isVisible = true;
          this.MainButton.isActive = true;
          this.MainButton.text = `Pay ${cartTotalStars} Stars (XTR)`;
        } else {
          this.MainButton.isVisible = true;
          this.MainButton.isActive = false;
          this.MainButton.text = "Select an Item to Checkout";
        }
      } else if (blueprint === "booking") {
        this.BackButton.isVisible = false;
        this.MainButton.isVisible = true;
        this.MainButton.isActive = true;
        this.MainButton.text = "Simulate 2 Concurrent Users @ 14:00";
      } else {
        this.BackButton.isVisible = false;
        this.MainButton.isVisible = true;
        this.MainButton.isActive = true;
        this.MainButton.text = "Upgrade Quota · 50 Stars (25/day)";
      }
    },
    openInvoice(urlOrSlug: string, callback?: (status: "paid" | "cancelled") => void) {
      this.HapticFeedback.notificationOccurred("warning");
      if (onInvoiceRequested) {
        onInvoiceRequested(urlOrSlug);
      }
      if (callback) {
        // Callback fires after invoice modal resolves in the studio host
      }
    },
    ready() {
      this.isExpanded = true;
    },
    expand() {
      this.isExpanded = true;
    },
  };

  if (typeof window !== "undefined") {
    window.Telegram = { WebApp: controller };
  }
  return controller;
}
