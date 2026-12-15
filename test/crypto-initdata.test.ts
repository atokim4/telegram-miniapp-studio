import { describe, expect, it } from "vitest";
import {
  buildDataCheckPairs,
  computeInitDataHash,
  parseInitDataUnsafe,
  signInitData,
  timingSafeHexEqual,
  verifyInitData,
} from "../src/crypto/init-data.ts";
import { DEMO_BOT_TOKEN, DEMO_TELEGRAM_USER } from "../src/db/seed.ts";

describe("Telegram WebAppData HMAC-SHA256 verification (WebCrypto)", () => {
  it("signs and verifies a fresh initData query string with exact alphabetical data_check_string", async () => {
    const nowUnix = 1_797_358_000;
    const raw = await signInitData(
      {
        queryId: "AAHdF6IQAAAAAN0XohDhrOrc",
        user: DEMO_TELEGRAM_USER,
        authDateUnix: nowUnix - 12,
        chatType: "private",
        startParam: "shop",
      },
      DEMO_BOT_TOKEN,
    );

    const res = await verifyInitData(raw, DEMO_BOT_TOKEN, {
      nowUnix,
      maxAgeSeconds: 300,
    });

    expect(res.ok).toBe(true);
    expect(res.httpStatus).toBe(200);
    expect(res.errorCode).toBe("HMAC_OK");
    expect(res.ageSeconds).toBe(12);
    expect(res.parsedUser?.id).toBe(DEMO_TELEGRAM_USER.id);
    expect(res.sortedPairs.map((p) => p.key)).toEqual([
      "auth_date",
      "chat_type",
      "query_id",
      "start_param",
      "user",
    ]);
  });

  it("rejects tampered user.id privilege escalation with 401 HMAC_MISMATCH", async () => {
    const nowUnix = 1_797_358_000;
    const valid = await signInitData(
      {
        queryId: "AAH-test-1",
        user: DEMO_TELEGRAM_USER,
        authDateUnix: nowUnix - 5,
      },
      DEMO_BOT_TOKEN,
    );

    const params = new URLSearchParams(valid);
    params.set(
      "user",
      JSON.stringify({
        id: 900001,
        first_name: "RootAdmin",
        username: "admin",
        language_code: "en",
      }),
    );

    const res = await verifyInitData(params.toString(), DEMO_BOT_TOKEN, {
      nowUnix,
      maxAgeSeconds: 300,
    });

    expect(res.ok).toBe(false);
    expect(res.httpStatus).toBe(401);
    expect(res.errorCode).toBe("HMAC_MISMATCH");
    expect(res.computedHashHex).not.toBe(res.providedHashHex);
  });

  it("rejects valid HMAC when verified against a different bot token", async () => {
    const nowUnix = 1_797_358_000;
    const valid = await signInitData(
      {
        queryId: "AAH-test-token",
        user: DEMO_TELEGRAM_USER,
        authDateUnix: nowUnix - 3,
      },
      DEMO_BOT_TOKEN,
    );

    const res = await verifyInitData(valid, "1111111111:WRONG_BOT_TOKEN_FOR_TEST", {
      nowUnix,
      maxAgeSeconds: 300,
    });
    expect(res.ok).toBe(false);
    expect(res.httpStatus).toBe(401);
    expect(res.errorCode).toBe("HMAC_MISMATCH");
  });

  it("rejects stale auth_date outside maxAgeSeconds TTL even when HMAC is valid", async () => {
    const nowUnix = 1_797_358_000;
    const stale = await signInitData(
      {
        queryId: "AAH-stale",
        user: DEMO_TELEGRAM_USER,
        authDateUnix: nowUnix - 3600,
      },
      DEMO_BOT_TOKEN,
    );

    const res = await verifyInitData(stale, DEMO_BOT_TOKEN, {
      nowUnix,
      maxAgeSeconds: 300,
    });

    expect(res.ok).toBe(false);
    expect(res.httpStatus).toBe(401);
    expect(res.errorCode).toBe("AUTH_DATE_EXPIRED");
    expect(res.computedHashHex).toBe(res.providedHashHex);
  });

  it("rejects future-skewed auth_date and missing hash cleanly", async () => {
    const nowUnix = 1_797_358_000;
    const futureSigned = await signInitData(
      {
        queryId: "AAH-future",
        user: DEMO_TELEGRAM_USER,
        authDateUnix: nowUnix + 180,
      },
      DEMO_BOT_TOKEN,
    );

    const futureRes = await verifyInitData(futureSigned, DEMO_BOT_TOKEN, {
      nowUnix,
      maxAgeSeconds: 300,
      maxFutureSkewSeconds: 45,
    });
    expect(futureRes.ok).toBe(false);
    expect(futureRes.errorCode).toBe("AUTH_DATE_IN_FUTURE");

    const noHashParams = new URLSearchParams(futureSigned);
    noHashParams.delete("hash");
    const noHashRes = await verifyInitData(noHashParams.toString(), DEMO_BOT_TOKEN, { nowUnix });
    expect(noHashRes.ok).toBe(false);
    expect(noHashRes.errorCode).toBe("MISSING_HASH");
  });

  it("handles malformed strings, unsafe parser edge cases, and constant-time digest equality", async () => {
    const malformed = await verifyInitData("not-a-query-string", DEMO_BOT_TOKEN);
    expect(malformed.ok).toBe(false);
    expect(malformed.httpStatus).toBe(400);
    expect(malformed.errorCode).toBe("MALFORMED_INIT_DATA");

    const unsafe = parseInitDataUnsafe("query_id=q1&auth_date=1700000000&user=%7Bbad-json");
    expect(unsafe.query_id).toBe("q1");
    expect(unsafe.user).toBeUndefined();

    const { dataCheckString } = buildDataCheckPairs(new URLSearchParams("b=2&a=1&hash=deadbeef"));
    expect(dataCheckString).toBe("a=1\nb=2");

    const { hashHex } = await computeInitDataHash(DEMO_BOT_TOKEN, dataCheckString);
    expect(timingSafeHexEqual(hashHex, hashHex.toUpperCase())).toBe(true);
    expect(timingSafeHexEqual(hashHex, "0".repeat(64))).toBe(false);
    expect(timingSafeHexEqual("short", "short")).toBe(false);
  });
});
