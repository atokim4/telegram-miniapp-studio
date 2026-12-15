export type BlueprintId = "shop" | "booking" | "support";

export type Pane3TabId = "admin" | "security" | "code";

export type MobilePaneId = "chat" | "webapp" | "console";

export type WebAppColorScheme = "light" | "dark";

export interface TelegramUser {
  id: number;
  is_bot?: boolean;
  first_name: string;
  last_name?: string;
  username: string;
  language_code: string;
  is_premium?: boolean;
}

export interface InlineKeyboardButton {
  text: string;
  callbackData?: string;
  webAppBlueprint?: BlueprintId;
  starsInvoiceOrderId?: string;
  variant?: "default" | "primary" | "stars";
}

export interface StarsInvoicePayload {
  invoiceId: string;
  blueprint: BlueprintId;
  referenceId: string;
  title: string;
  description: string;
  amountStars: number;
  currency: "XTR";
  status: "pending" | "paid" | "cancelled";
}

export interface ChatMessage {
  id: string;
  blueprint: BlueprintId;
  sender: "user" | "bot" | "system";
  senderLabel: string;
  text: string;
  codeBlock?: string;
  inlineKeyboard?: InlineKeyboardButton[][];
  starsInvoice?: StarsInvoicePayload;
  fsmBadge?: string;
  createdAtIso: string;
}

export interface FsmSessionSnapshot {
  userId: number;
  blueprint: BlueprintId;
  fsmState: string;
  stateData: Record<string, unknown>;
  updatedAtIso: string;
}

export interface TelegramThemeParams {
  bg_color: string;
  secondary_bg_color: string;
  text_color: string;
  hint_color: string;
  link_color: string;
  button_color: string;
  button_text_color: string;
  header_bg_color: string;
}

export interface ParsedInitDataUnsafe {
  query_id?: string;
  user?: TelegramUser;
  auth_date?: number;
  start_param?: string;
  chat_type?: string;
  hash?: string;
}

export interface InitDataVerificationSteps {
  ok: boolean;
  httpStatus: 200 | 400 | 401 | 409 | 422;
  errorCode:
    | "HMAC_OK"
    | "MALFORMED_INIT_DATA"
    | "MISSING_HASH"
    | "HMAC_MISMATCH"
    | "MISSING_AUTH_DATE"
    | "AUTH_DATE_EXPIRED"
    | "AUTH_DATE_IN_FUTURE"
    | "REPLAY_NONCE_CONSUMED";
  summary: string;
  botTokenMasked: string;
  webAppDataSecretHex: string;
  dataCheckString: string;
  sortedPairs: Array<{ key: string; value: string }>;
  computedHashHex: string;
  providedHashHex: string;
  authDateUnix: number | null;
  authDateIso: string | null;
  ageSeconds: number | null;
  maxAgeSeconds: number;
  parsedUser: TelegramUser | null;
  queryId: string | null;
  replayConsumedAtIso?: string | null;
}

export type AttackScenarioId =
  "forged_user_id" | "expired_auth_date" | "replayed_query_id" | "tampered_price_or_race";

export interface AttackScenarioMeta {
  id: AttackScenarioId;
  title: string;
  threatVector: string;
  expectedHttpStatus: 401 | 409 | 422;
  expectedErrorCode: string;
  defenseLayer: string;
}

export interface AttackSimulationResult {
  scenarioId: AttackScenarioId;
  title: string;
  blocked: boolean;
  httpStatus: 401 | 409 | 422 | 200;
  errorCode: string;
  attackerGoal: string;
  rawInitDataSubmitted: string;
  payloadSummary: string;
  defenseVerdict: string;
  sqlOrCryptoGuard: string;
  verificationSteps: InitDataVerificationSteps;
  durationMs: number;
  executedAtIso: string;
}

export interface ShopProduct {
  id: string;
  category: "Coffee Beans" | "Brew Gear" | "Bundles";
  title: string;
  subtitle: string;
  variantLabel: string;
  priceStars: number;
  priceUsdCents: number;
  stockQty: number;
  badge: string | null;
}

export interface ShopCartLine {
  productId: string;
  title: string;
  variantLabel: string;
  qty: number;
  unitStars: number;
  unitUsdCents: number;
  lineStars: number;
  stockQty: number;
}

export interface ShopOrderRow {
  id: string;
  userId: number;
  customerName: string;
  paymentRail: "telegram_stars" | "stripe_handoff";
  status: "pending_invoice" | "paid" | "preparing" | "shipped" | "refunded";
  subtotalStars: number;
  discountStars: number;
  totalStars: number;
  totalUsdCents: number;
  couponCode: string | null;
  paymentChargeId: string | null;
  handoffToken: string | null;
  itemsSummary: string;
  createdAtIso: string;
  updatedAtIso: string;
}

export interface ShopBlueprintSnapshot {
  products: ShopProduct[];
  cart: ShopCartLine[];
  activeCoupon: { code: string; discountPct: number } | null;
  subtotalStars: number;
  discountStars: number;
  totalStars: number;
  totalUsdCents: number;
  orders: ShopOrderRow[];
  lastIdempotencyNotice: string | null;
}

export interface BookingResource {
  id: string;
  name: string;
  specialty: string;
  durationMin: number;
  depositStars: number;
}

export interface BookingSlotView {
  resourceId: string;
  slotStart: string;
  displayTime: string;
  status: "open" | "booked_by_you" | "booked_by_other";
  bookedByName: string | null;
  appointmentId: string | null;
}

export interface BookingAppointmentRow {
  id: string;
  resourceId: string;
  resourceName: string;
  slotStart: string;
  displayTime: string;
  userId: number;
  clientName: string;
  serviceNote: string;
  status: "confirmed" | "reminded" | "completed" | "cancelled";
  reminderSent: boolean;
  createdAtIso: string;
}

export interface ConcurrentRaceReport {
  slotStart: string;
  displayTime: string;
  resourceName: string;
  winnerActor: string;
  winnerStatus: number;
  winnerAppointmentId: string;
  loserActor: string;
  loserStatus: number;
  postgresSqlState: string;
  suggestedSlots: string[];
  doubleBookingCount: number;
  durationMs: number;
}

export interface BookingBlueprintSnapshot {
  resources: BookingResource[];
  selectedResourceId: string;
  slots: BookingSlotView[];
  appointments: BookingAppointmentRow[];
  lastRaceReport: ConcurrentRaceReport | null;
}

export interface SupportKbArticle {
  id: string;
  topic: string;
  title: string;
  answerBody: string;
  citationRef: string;
}

export interface SupportQuotaWallet {
  userId: number;
  planTier: "free" | "pro_stars";
  dailyLimit: number;
  usedToday: number;
  remainingToday: number;
  upgradedChargeId: string | null;
}

export interface SupportTicketRow {
  id: string;
  userId: number;
  customerName: string;
  question: string;
  aiDraft: string;
  matchedTool: string;
  status: "open_escalated" | "answered_by_staff" | "resolved";
  staffReply: string | null;
  createdAtIso: string;
  updatedAtIso: string;
}

export interface SupportTurnPreview {
  question: string;
  answer: string;
  matchedTool: string;
  citationRef: string | null;
  quotaBlocked: boolean;
}

export interface SupportBlueprintSnapshot {
  wallet: SupportQuotaWallet;
  kbArticles: SupportKbArticle[];
  tickets: SupportTicketRow[];
  recentTurns: SupportTurnPreview[];
}

export interface ProtocolTraceEntry {
  id: string;
  timestampIso: string;
  source: "chat_bot" | "webapp_bridge" | "merchant_admin" | "security_lab";
  action: string;
  sqlSummary: string;
  httpStatus: number;
  verdict: string;
  durationMs: number;
}

export interface AdminMetricsSummary {
  paidRevenueStars: number;
  paidOrdersCount: number;
  activeBookingsCount: number;
  openEscalationsCount: number;
  blockedAttacksCount: number;
  replayNoncesStored: number;
}

export interface StudioStateBundle {
  activeBlueprint: BlueprintId;
  demoUser: TelegramUser;
  demoBotToken: string;
  freshInitData: string;
  initDataVerification: InitDataVerificationSteps;
  fsm: FsmSessionSnapshot;
  messages: ChatMessage[];
  activeInvoice: StarsInvoicePayload | null;
  shop: ShopBlueprintSnapshot;
  booking: BookingBlueprintSnapshot;
  support: SupportBlueprintSnapshot;
  metrics: AdminMetricsSummary;
  traces: ProtocolTraceEntry[];
  attackResults: AttackSimulationResult[];
}

export type StudioActionPayload =
  | { type: "INIT" | "RESET_DB" }
  | { type: "SWITCH_BLUEPRINT"; blueprint: BlueprintId }
  | { type: "BOT_COMMAND"; command: string }
  | { type: "CHAT_TEXT"; text: string }
  | { type: "INLINE_CALLBACK"; callbackData: string }
  | { type: "SHOP_SET_CART_QTY"; initData: string; productId: string; delta: number }
  | { type: "SHOP_APPLY_COUPON"; initData: string; code: string }
  | { type: "SHOP_START_STARS_CHECKOUT"; initData: string }
  | { type: "SHOP_START_STRIPE_HANDOFF"; initData: string }
  | { type: "COMPLETE_STARS_INVOICE"; invoiceId: string }
  | { type: "CANCEL_STARS_INVOICE"; invoiceId: string }
  | { type: "ADMIN_ORDER_STATUS"; orderId: string; nextStatus: "preparing" | "shipped" | "refunded" }
  | { type: "ADMIN_TEST_DUPLICATE_CHARGE"; orderId: string }
  | { type: "BOOKING_SELECT_RESOURCE"; resourceId: string }
  | { type: "BOOKING_CLAIM_SLOT"; initData: string; resourceId: string; slotStart: string; note: string }
  | { type: "BOOKING_SIMULATE_RACE"; resourceId: string; slotStart: string }
  | { type: "BOOKING_CANCEL"; appointmentId: string; actor: "user" | "admin" }
  | { type: "ADMIN_BOOKING_REMINDER"; appointmentId: string }
  | { type: "SUPPORT_ASK_AI"; initData: string; question: string }
  | { type: "SUPPORT_START_PRO_UPGRADE"; initData: string }
  | { type: "SUPPORT_ESCALATE_HUMAN"; initData: string; question: string }
  | { type: "ADMIN_REPLY_TICKET"; ticketId: string; staffReply: string }
  | { type: "ADMIN_BROADCAST"; blueprint: BlueprintId; messageText: string; attachMiniAppCta: boolean }
  | { type: "RUN_ATTACK_SIMULATION"; scenarioId: AttackScenarioId }
  | { type: "INSPECT_CUSTOM_INIT_DATA"; rawInitData: string; botToken: string; maxAgeSeconds: number };

export interface StudioWorkerRequest {
  requestId: string;
  action: StudioActionPayload;
}

export type StudioWorkerResponse =
  | {
      requestId: string;
      ok: true;
      bundle: StudioStateBundle;
      customInspection?: InitDataVerificationSteps;
      notice?: string;
    }
  | {
      requestId: string;
      ok: false;
      error: string;
      bundle?: StudioStateBundle;
    };
