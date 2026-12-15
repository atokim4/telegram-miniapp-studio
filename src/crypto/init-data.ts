import type { InitDataVerificationSteps, ParsedInitDataUnsafe, TelegramUser } from "../types/protocol.ts";

const encoder = new TextEncoder();

export interface InitDataPayloadInput {
  queryId: string;
  user: TelegramUser;
  authDateUnix: number;
  startParam?: string;
  chatType?: string;
}

export interface VerifyInitDataOptions {
  nowUnix?: number;
  maxAgeSeconds?: number;
  maxFutureSkewSeconds?: number;
}

function bytesToHex(buffer: ArrayBuffer | Uint8Array): string {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  let out = "";
  for (let i = 0; i < bytes.length; i += 1) {
    out += (bytes[i] ?? 0).toString(16).padStart(2, "0");
  }
  return out;
}

/**
 * Constant-time hex digest comparison so timing differences never leak prefix bytes of the expected HMAC.
 */
export function timingSafeHexEqual(expectedHex: string, providedHex: string): boolean {
  const a = expectedHex.trim().toLowerCase();
  const b = providedHex.trim().toLowerCase();
  if (a.length !== 64 || b.length !== 64) {
    return false;
  }
  let diff = 0;
  for (let i = 0; i < 64; i += 1) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

export function maskBotToken(botToken: string): string {
  const trimmed = botToken.trim();
  const colonIdx = trimmed.indexOf(":");
  if (colonIdx <= 0 || trimmed.length < colonIdx + 8) {
    return trimmed.length > 6 ? `${trimmed.slice(0, 3)}***${trimmed.slice(-2)}` : "***";
  }
  const botId = trimmed.slice(0, colonIdx);
  const secretPart = trimmed.slice(colonIdx + 1);
  return `${botId}:${secretPart.slice(0, 4)}...${secretPart.slice(-4)}`;
}

async function hmacSha256(keyBytes: Uint8Array | ArrayBuffer, messageBytes: Uint8Array): Promise<ArrayBuffer> {
  const rawKey =
    keyBytes instanceof Uint8Array
      ? (keyBytes.buffer.slice(keyBytes.byteOffset, keyBytes.byteOffset + keyBytes.byteLength) as ArrayBuffer)
      : keyBytes;
  const cryptoKey = await crypto.subtle.importKey("raw", rawKey, { name: "HMAC", hash: "SHA-256" }, false, [
    "sign",
  ]);
  const rawMsg = messageBytes.buffer.slice(
    messageBytes.byteOffset,
    messageBytes.byteOffset + messageBytes.byteLength,
  ) as ArrayBuffer;
  return crypto.subtle.sign("HMAC", cryptoKey, rawMsg);
}

/**
 * Official Telegram Mini App secret derivation:
 *   secret_key = HMAC_SHA256(key = "WebAppData", message = bot_token)
 * Note: Telegram Login Widget uses SHA256(bot_token), whereas Mini Apps MUST use HMAC_SHA256("WebAppData", bot_token).
 */
export async function deriveWebAppSecretKey(botToken: string): Promise<ArrayBuffer> {
  return hmacSha256(encoder.encode("WebAppData"), encoder.encode(botToken.trim()));
}

/**
 * Builds the exact Telegram `data_check_string`:
 * 1. Exclude `hash` parameter.
 * 2. Sort remaining key-value pairs alphabetically by key (`a < b` code-unit order).
 * 3. Format as `key=value` joined by `\n` (decoded values, per URLSearchParams specification).
 */
export function buildDataCheckPairs(params: URLSearchParams): {
  sortedPairs: Array<{ key: string; value: string }>;
  dataCheckString: string;
} {
  const pairs: Array<{ key: string; value: string }> = [];
  for (const [key, value] of params.entries()) {
    if (key === "hash") continue;
    pairs.push({ key, value });
  }
  pairs.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  const dataCheckString = pairs.map((entry) => `${entry.key}=${entry.value}`).join("\n");
  return { sortedPairs: pairs, dataCheckString };
}

export async function computeInitDataHash(
  botToken: string,
  dataCheckString: string,
): Promise<{ secretHex: string; hashHex: string }> {
  const secretBuffer = await deriveWebAppSecretKey(botToken);
  const signatureBuffer = await hmacSha256(secretBuffer, encoder.encode(dataCheckString));
  return {
    secretHex: bytesToHex(secretBuffer),
    hashHex: bytesToHex(signatureBuffer),
  };
}

/**
 * Signs a valid `window.Telegram.WebApp.initData` query string using WebCrypto HMAC-SHA256.
 */
export async function signInitData(input: InitDataPayloadInput, botToken: string): Promise<string> {
  const params = new URLSearchParams();
  params.set("auth_date", String(Math.floor(input.authDateUnix)));
  if (input.chatType) {
    params.set("chat_type", input.chatType);
  }
  params.set("query_id", input.queryId);
  if (input.startParam) {
    params.set("start_param", input.startParam);
  }
  params.set("user", JSON.stringify(input.user));

  const { dataCheckString } = buildDataCheckPairs(params);
  const { hashHex } = await computeInitDataHash(botToken, dataCheckString);
  params.set("hash", hashHex);
  return params.toString();
}

export function parseInitDataUnsafe(rawInitData: string): ParsedInitDataUnsafe {
  const trimmed = rawInitData.trim().replace(/^\?/, "");
  if (!trimmed) return {};
  const params = new URLSearchParams(trimmed);
  const unsafe: ParsedInitDataUnsafe = {};

  const queryId = params.get("query_id");
  if (queryId) unsafe.query_id = queryId;

  const authDateRaw = params.get("auth_date");
  if (authDateRaw && /^\d+$/.test(authDateRaw)) {
    unsafe.auth_date = Number.parseInt(authDateRaw, 10);
  }

  const startParam = params.get("start_param");
  if (startParam) unsafe.start_param = startParam;

  const chatType = params.get("chat_type");
  if (chatType) unsafe.chat_type = chatType;

  const hash = params.get("hash");
  if (hash) unsafe.hash = hash;

  const userRaw = params.get("user");
  if (userRaw) {
    try {
      const parsed = JSON.parse(userRaw) as Partial<TelegramUser>;
      if (typeof parsed.id === "number" && typeof parsed.first_name === "string") {
        unsafe.user = {
          id: parsed.id,
          first_name: parsed.first_name,
          last_name: parsed.last_name,
          username: typeof parsed.username === "string" ? parsed.username : `user_${parsed.id}`,
          language_code: typeof parsed.language_code === "string" ? parsed.language_code : "en",
          is_premium: Boolean(parsed.is_premium),
        };
      }
    } catch {
      // Malformed JSON in user field is flagged during verification.
    }
  }
  return unsafe;
}

/**
 * Full WebCrypto verification pipeline with intermediate trace for the Cryptographic Inspector & Worker Gate.
 */
export async function verifyInitData(
  rawInitData: string,
  botToken: string,
  options: VerifyInitDataOptions = {},
): Promise<InitDataVerificationSteps> {
  const nowUnix = options.nowUnix ?? Math.floor(Date.now() / 1000);
  const maxAgeSeconds = options.maxAgeSeconds ?? 300;
  const maxFutureSkewSeconds = options.maxFutureSkewSeconds ?? 45;

  const normalized = rawInitData.trim().replace(/^\?/, "");
  const botTokenMasked = maskBotToken(botToken);

  if (!normalized || !normalized.includes("=")) {
    const { secretHex } = await computeInitDataHash(botToken, "");
    return {
      ok: false,
      httpStatus: 400,
      errorCode: "MALFORMED_INIT_DATA",
      summary: "initData query string is empty or missing key=value pairs.",
      botTokenMasked,
      webAppDataSecretHex: secretHex,
      dataCheckString: "",
      sortedPairs: [],
      computedHashHex: "",
      providedHashHex: "",
      authDateUnix: null,
      authDateIso: null,
      ageSeconds: null,
      maxAgeSeconds,
      parsedUser: null,
      queryId: null,
    };
  }

  const params = new URLSearchParams(normalized);
  const providedHashHex = (params.get("hash") ?? "").trim().toLowerCase();
  const { sortedPairs, dataCheckString } = buildDataCheckPairs(params);
  const { secretHex, hashHex } = await computeInitDataHash(botToken, dataCheckString);
  const unsafe = parseInitDataUnsafe(normalized);

  const authDateUnix = unsafe.auth_date ?? null;
  const authDateIso = authDateUnix !== null ? new Date(authDateUnix * 1000).toISOString() : null;
  const ageSeconds = authDateUnix !== null ? nowUnix - authDateUnix : null;

  if (!providedHashHex) {
    return {
      ok: false,
      httpStatus: 401,
      errorCode: "MISSING_HASH",
      summary: "Rejected (401): initData does not contain a cryptographic hash parameter.",
      botTokenMasked,
      webAppDataSecretHex: secretHex,
      dataCheckString,
      sortedPairs,
      computedHashHex: hashHex,
      providedHashHex: "",
      authDateUnix,
      authDateIso,
      ageSeconds,
      maxAgeSeconds,
      parsedUser: unsafe.user ?? null,
      queryId: unsafe.query_id ?? null,
    };
  }

  if (!timingSafeHexEqual(hashHex, providedHashHex)) {
    return {
      ok: false,
      httpStatus: 401,
      errorCode: "HMAC_MISMATCH",
      summary: "Rejected (401): HMAC-SHA256 digest mismatch. Payload or bot_token was tampered.",
      botTokenMasked,
      webAppDataSecretHex: secretHex,
      dataCheckString,
      sortedPairs,
      computedHashHex: hashHex,
      providedHashHex,
      authDateUnix,
      authDateIso,
      ageSeconds,
      maxAgeSeconds,
      parsedUser: unsafe.user ?? null,
      queryId: unsafe.query_id ?? null,
    };
  }

  if (authDateUnix === null || ageSeconds === null) {
    return {
      ok: false,
      httpStatus: 401,
      errorCode: "MISSING_AUTH_DATE",
      summary: "Rejected (401): HMAC matched, but numeric auth_date is missing.",
      botTokenMasked,
      webAppDataSecretHex: secretHex,
      dataCheckString,
      sortedPairs,
      computedHashHex: hashHex,
      providedHashHex,
      authDateUnix: null,
      authDateIso: null,
      ageSeconds: null,
      maxAgeSeconds,
      parsedUser: unsafe.user ?? null,
      queryId: unsafe.query_id ?? null,
    };
  }

  if (ageSeconds < -maxFutureSkewSeconds) {
    return {
      ok: false,
      httpStatus: 401,
      errorCode: "AUTH_DATE_IN_FUTURE",
      summary: `Rejected (401): auth_date is ${Math.abs(ageSeconds)}s in the future (exceeds ${maxFutureSkewSeconds}s skew limit).`,
      botTokenMasked,
      webAppDataSecretHex: secretHex,
      dataCheckString,
      sortedPairs,
      computedHashHex: hashHex,
      providedHashHex,
      authDateUnix,
      authDateIso,
      ageSeconds,
      maxAgeSeconds,
      parsedUser: unsafe.user ?? null,
      queryId: unsafe.query_id ?? null,
    };
  }

  if (ageSeconds > maxAgeSeconds) {
    return {
      ok: false,
      httpStatus: 401,
      errorCode: "AUTH_DATE_EXPIRED",
      summary: `Rejected (401): valid HMAC, but auth_date is ${ageSeconds}s old (TTL max_age = ${maxAgeSeconds}s).`,
      botTokenMasked,
      webAppDataSecretHex: secretHex,
      dataCheckString,
      sortedPairs,
      computedHashHex: hashHex,
      providedHashHex,
      authDateUnix,
      authDateIso,
      ageSeconds,
      maxAgeSeconds,
      parsedUser: unsafe.user ?? null,
      queryId: unsafe.query_id ?? null,
    };
  }

  return {
    ok: true,
    httpStatus: 200,
    errorCode: "HMAC_OK",
    summary: `Verified (200): WebAppData HMAC-SHA256 authentic and fresh (${ageSeconds}s <= ${maxAgeSeconds}s TTL).`,
    botTokenMasked,
    webAppDataSecretHex: secretHex,
    dataCheckString,
    sortedPairs,
    computedHashHex: hashHex,
    providedHashHex,
    authDateUnix,
    authDateIso,
    ageSeconds,
    maxAgeSeconds,
    parsedUser: unsafe.user ?? null,
    queryId: unsafe.query_id ?? null,
  };
}
