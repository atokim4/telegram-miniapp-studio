import type { AttackScenarioId, AttackScenarioMeta, TelegramUser } from "../types/protocol.ts";
import { signInitData } from "./init-data.ts";

export const ATTACK_SCENARIOS: readonly AttackScenarioMeta[] = [
  {
    id: "forged_user_id",
    title: "1. Forged user.id Privilege Escalation",
    threatVector:
      "Attacker intercepts their own Mini App initData and edits user.id to merchant_admin (#900001) while keeping the original hash.",
    expectedHttpStatus: 401,
    expectedErrorCode: "HMAC_MISMATCH",
    defenseLayer: "WebCrypto HMAC_SHA256('WebAppData', bot_token) + constant-time 64-hex comparison",
  },
  {
    id: "expired_auth_date",
    title: "2. Expired auth_date Stale Token Replay",
    threatVector:
      "Attacker replays an authentic, unmodified initData captured 24 hours ago from browser DevTools logs against a 300s checkout gate.",
    expectedHttpStatus: 401,
    expectedErrorCode: "AUTH_DATE_EXPIRED",
    defenseLayer: "Strict server-side (now - auth_date <= 300s) freshness window after HMAC pass",
  },
  {
    id: "replayed_query_id",
    title: "3. Captured query_id Double-Spend Replay",
    threatVector:
      "Attacker captures a fresh, validly signed initData (age 4s) and fires the same query_id twice to double-redeem a Stars credit.",
    expectedHttpStatus: 409,
    expectedErrorCode: "REPLAY_NONCE_CONSUMED",
    defenseLayer: "PGlite Postgres UNIQUE(query_id) transactional nonce ledger (SQLSTATE 23505)",
  },
  {
    id: "tampered_price_or_race",
    title: "4. Client Cart Price Tampering (1 Star Override)",
    threatVector:
      "Authenticated buyer signs a valid fresh initData, then edits the JSON POST body to set unit_stars = 1 on a 145-Star espresso bag.",
    expectedHttpStatus: 422,
    expectedErrorCode: "CLIENT_PRICE_TAMPER_REJECTED",
    defenseLayer: "Zero-trust SQL pricing join against shop_products.price_stars + CHECK (total_stars > 0)",
  },
] as const;

export async function buildForgedUserIdInitData(
  legitimateUser: TelegramUser,
  botToken: string,
  nowUnix: number,
): Promise<{ forgedInitData: string; forgedAdminUser: TelegramUser }> {
  const validInitData = await signInitData(
    {
      queryId: `AAH-legit-${nowUnix}`,
      user: legitimateUser,
      authDateUnix: nowUnix - 8,
      chatType: "private",
    },
    botToken,
  );

  const forgedAdminUser: TelegramUser = {
    id: 900001,
    first_name: "MerchantRoot",
    username: "merchant_owner_admin",
    language_code: "en",
    is_premium: true,
  };

  const params = new URLSearchParams(validInitData);
  // Attacker mutates user JSON without possessing BOT_TOKEN to recompute HMAC:
  params.set("user", JSON.stringify(forgedAdminUser));
  return { forgedInitData: params.toString(), forgedAdminUser };
}

export async function buildExpiredAuthDateInitData(
  legitimateUser: TelegramUser,
  botToken: string,
  nowUnix: number,
): Promise<string> {
  // Cryptographically valid HMAC signature, but signed 24 hours (86,400s) ago:
  return signInitData(
    {
      queryId: `AAH-stale-24h-${nowUnix - 86400}`,
      user: legitimateUser,
      authDateUnix: nowUnix - 86400,
      chatType: "private",
    },
    botToken,
  );
}

export async function buildReplayQueryIdInitData(
  legitimateUser: TelegramUser,
  botToken: string,
  nowUnix: number,
  fixedNonceSuffix: string,
): Promise<string> {
  return signInitData(
    {
      queryId: `AAH-replay-nonce-${fixedNonceSuffix}`,
      user: legitimateUser,
      authDateUnix: nowUnix - 4,
      chatType: "private",
    },
    botToken,
  );
}

export function getAttackScenarioMeta(id: AttackScenarioId): AttackScenarioMeta {
  const found = ATTACK_SCENARIOS.find((item) => item.id === id);
  if (!found) {
    throw new Error(`Unknown attack scenario: ${id}`);
  }
  return found;
}
