import { describe, expect, it } from "vitest";
import { createHmac } from "node:crypto";
import { verifyWebhook, signWebhook, VerificationError, type WebhookEvent } from "../src/index.js";

const secret = "whsec_test";
const body = JSON.stringify({ id: "evt_1", type: "member.verified", createdAt: "2026-12-09T12:00:00.000Z", serverId: "s1", data: { memberId: "m", discordUserId: "123456789012345678", username: "u" } });

describe("verifyWebhook", () => {
  it("accepts a valid signature (matches the documented algorithm)", () => {
    const t = Math.floor(Date.now() / 1000);
    const v1 = createHmac("sha256", secret).update(`${t}.${body}`).digest("hex");
    const ev = verifyWebhook<WebhookEvent>(body, `t=${t},v1=${v1}`, secret);
    expect(ev.type).toBe("member.verified");
    expect(signWebhook(body, secret, t)).toBe(`t=${t},v1=${v1}`);
  });

  it("accepts Buffer bodies", () => {
    expect(verifyWebhook(Buffer.from(body), signWebhook(body, secret), secret)).toMatchObject({ id: "evt_1" });
  });

  it("rejects a tampered body, wrong secret, stale timestamp and bad header", () => {
    const h = signWebhook(body, secret);
    expect(() => verifyWebhook(body + " ", h, secret)).toThrow(VerificationError);
    expect(() => verifyWebhook(body, h, "other")).toThrow(/mismatch/);
    expect(() => verifyWebhook(body, signWebhook(body, secret, 1000), secret, 300)).toThrow(/tolerance/);
    expect(verifyWebhook(body, signWebhook(body, secret, 1000), secret, 0)).toBeTruthy();
    expect(() => verifyWebhook(body, "garbage", secret)).toThrow(/Malformed/);
    expect(() => verifyWebhook(body, undefined, secret)).toThrow(/Missing/);
  });
});
