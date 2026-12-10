import { afterEach, describe, expect, expectTypeOf, it, vi } from "vitest";
import {
  RestoreHub, ResponseParseError, AuthMissingError, RateLimitError, APITimeoutError,
  type MembershipResult, type MembershipBatchResult, type VerifiedWidgetUser, type WidgetVerifyTokenResponse,
  type WidgetCheckMembershipBody,
} from "../src/index.js";
import { mockFetch } from "./helpers.js";

const key = "rh_test_key";
const guildId = "123456789012345678";
const uid = "234567890123456789";

describe("members.checkMembership", () => {
  it("posts to /api/v1/members/membership, single and batch", async () => {
    const m = mockFetch({ body: { inGuild: true } }, { body: { results: [] } });
    const rh = new RestoreHub({ apiKey: key, fetch: m.fetch });
    const single = await rh.members.checkMembership({ discordUserId: uid, guildId });
    expectTypeOf(single).toEqualTypeOf<MembershipResult>();
    const batch = await rh.members.checkMembershipBatch({ discordUserIds: [uid], guildId });
    expectTypeOf(batch).toEqualTypeOf<MembershipBatchResult>();
    expect(m.calls.map((c) => [c.init.method, c.url.pathname])).toEqual([["POST", "/api/v1/members/membership"], ["POST", "/api/v1/members/membership"]]);
    expect(JSON.parse(String(m.calls[1]!.init.body))).toEqual({ discordUserIds: [uid], guildId });
  });
});

describe("widget.checkMembership (deprecated)", () => {
  it("types the result by body and sends the batch body", async () => {
    const m = mockFetch({ body: { inGuild: true } }, { body: { results: [] } }, { body: { results: [] } });
    const rh = new RestoreHub({ apiKey: key, fetch: m.fetch });
    const single = await rh.widget.checkMembership({}, { discordUserId: uid, guildId });
    expectTypeOf(single).toEqualTypeOf<MembershipResult>();
    const batch = await rh.widget.checkMembership({}, { discordUserIds: [uid], guildId });
    expectTypeOf(batch).toEqualTypeOf<MembershipBatchResult>();
    const b2 = await rh.widget.checkMembershipBatch({ discordUserIds: [uid], guildId, roleIds: [guildId] });
    expectTypeOf(b2).toEqualTypeOf<MembershipBatchResult>();
    expect(JSON.parse(String(m.calls[2]!.init.body))).toEqual({ discordUserIds: [uid], guildId, roleIds: [guildId] });
    expect(m.calls[2]!.url.pathname).toBe("/api/v1/widget/membership");
  });

  it("body is a real union: exactly one identifier", () => {
    expectTypeOf<{ token: string; guildId: string }>().toMatchTypeOf<WidgetCheckMembershipBody>();
    expectTypeOf<{ discordUserIds: string[]; guildId: string }>().toMatchTypeOf<WidgetCheckMembershipBody>();
    // @ts-expect-error two identifiers at once
    const bad: WidgetCheckMembershipBody = { token: "t", discordUserId: uid, guildId };
    // @ts-expect-error no identifier
    const none: WidgetCheckMembershipBody = { guildId };
    void bad; void none;
  });
});

describe("widget.verifyToken types", () => {
  it("narrows on valid to a user with a required id", () => {
    const r = {} as WidgetVerifyTokenResponse;
    if (r.valid) expectTypeOf(r.user).toEqualTypeOf<VerifiedWidgetUser>();
    else expectTypeOf(r).not.toHaveProperty("user");
    expectTypeOf<VerifiedWidgetUser["id"]>().toEqualTypeOf<string>();
  });
});

describe("transport", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("throws ResponseParseError on a non-JSON 2xx", async () => {
    const m = mockFetch({ status: 200, body: "<html>Cloudflare</html>", headers: { "content-type": "text/html" } });
    const err = await new RestoreHub({ apiKey: key, fetch: m.fetch }).servers.list().catch((e) => e);
    expect(err).toBeInstanceOf(ResponseParseError);
    expect(err.status).toBe(200);
    expect(err.body).toContain("Cloudflare");
  });

  it("passes a string URL to custom fetch", async () => {
    const m = mockFetch({ body: {} });
    await new RestoreHub({ apiKey: key, fetch: m.fetch }).servers.list({ limit: 5 } as never);
    expect(typeof (m.fetch as any).mock.calls[0][0]).toBe("string");
  });

  it("apiKey: null disables the env fallback", async () => {
    vi.stubEnv("RESTOREHUB_API_KEY", "rh_from_env");
    expect(new RestoreHub().apiKey).toBe("rh_from_env");
    const rh = new RestoreHub({ apiKey: null, fetch: mockFetch().fetch });
    expect(rh.apiKey).toBeUndefined();
    await expect(rh.servers.list()).rejects.toBeInstanceOf(AuthMissingError);
  });
});

describe("retry defaults and interactive", () => {
  it("defaults maxRetryAfter to 5s", async () => {
    const m = mockFetch({ status: 429, headers: { "retry-after": "6" }, body: { error: "slow" } });
    const rh = new RestoreHub({ apiKey: key, fetch: m.fetch });
    expect(rh.maxRetryAfter).toBe(5);
    await expect(rh.servers.list()).rejects.toBeInstanceOf(RateLimitError);
    expect(m.calls).toHaveLength(1);
  });

  it("client interactive preset: no retries, 10s timeout; explicit values win", () => {
    const rh = new RestoreHub({ apiKey: key, interactive: true });
    expect([rh.maxRetries, rh.timeout]).toEqual([0, 10_000]);
    expect(new RestoreHub({ apiKey: key, interactive: true, maxRetries: 2 }).maxRetries).toBe(2);
  });

  it("per-call interactive does not retry and caps the timeout", async () => {
    const m = mockFetch({ status: 503, body: { error: "down" } }, { body: {} });
    const rh = new RestoreHub({ apiKey: key, fetch: m.fetch });
    await expect(rh.servers.list({}, { interactive: true })).rejects.toMatchObject({ status: 503 });
    expect(m.calls).toHaveLength(1);

    vi.useFakeTimers();
    const hang = (async (_u: string, init: RequestInit) => new Promise((_, rej) => init.signal!.addEventListener("abort", () => rej(init.signal!.reason)))) as unknown as typeof fetch;
    const p = new RestoreHub({ apiKey: key, fetch: hang }).servers.list({}, { interactive: true }).catch((e) => e);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(await p).toBeInstanceOf(APITimeoutError);
    vi.useRealTimers();
  });
});
