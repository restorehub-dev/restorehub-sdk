import { describe, expect, it } from "vitest";
import {
  RestoreHub, PlanError, PermissionDeniedError, NotFoundError, RateLimitError, AuthMissingError,
  APIConnectionError, BadRequestError, InternalServerError, operations,
} from "../src/index.js";
import { mockFetch } from "./helpers.js";

const key = "rh_test_key";

describe("requests", () => {
  it("sends auth, substitutes path params, builds query", async () => {
    const m = mockFetch({ body: { data: { id: "m1" } } });
    const rh = new RestoreHub({ apiKey: key, fetch: m.fetch });
    const res = await rh.members.get({ id: "srv 1", memberId: "m1" });
    expect(res).toEqual({ data: { id: "m1" } });
    const { url, init } = m.calls[0]!;
    expect(url.pathname).toBe("/api/v1/servers/srv%201/members/m1");
    expect((init.headers as Record<string, string>).Authorization).toBe(`Bearer ${key}`);
    expect(init.method).toBe("GET");
  });

  it("sends a JSON body and extra query params", async () => {
    const m = mockFetch({ status: 201, body: { data: { id: "b1" } } }, { body: { data: [] } });
    const rh = new RestoreHub({ apiKey: key, fetch: m.fetch });
    await rh.backups.restore({ id: "s", backupId: "b1" }, {} as never);
    expect(m.calls[0]!.init.method).toBe("POST");
    expect((m.calls[0]!.init.headers as Record<string, string>)["Content-Type"]).toBe("application/json");
    await rh.audit.list({ limit: 10 }, { query: { actor: "user" } });
    expect(m.calls[1]!.url.searchParams.get("actor")).toBe("user");
    expect(m.calls[1]!.url.searchParams.get("limit")).toBe("10");
  });

  it("omits Authorization on public endpoints and works without a key", async () => {
    const m = mockFetch({ body: { keys: [] } });
    const rh = new RestoreHub({ apiKey: undefined, fetch: m.fetch });
    await rh.widget.jwks();
    expect((m.calls[0]!.init.headers as Record<string, string>).Authorization).toBeUndefined();
  });

  it("new RestoreHub() with no key still runs public operations", async () => {
    const old = process.env.RESTOREHUB_API_KEY;
    delete process.env.RESTOREHUB_API_KEY;
    const m = mockFetch({ body: { valid: true } }, { body: {} });
    const rh = new RestoreHub({ fetch: m.fetch });
    await rh.widget.verifyToken({}, { token: "t" } as never);
    await rh.public.openapi();
    expect(m.calls.every((c) => !(c.init.headers as Record<string, string>).Authorization)).toBe(true);
    process.env.RESTOREHUB_API_KEY = old;
  });

  it("throws AuthMissingError without a key on private endpoints", async () => {
    const old = process.env.RESTOREHUB_API_KEY;
    delete process.env.RESTOREHUB_API_KEY;
    const rh = new RestoreHub({ fetch: mockFetch().fetch });
    await expect(rh.servers.list()).rejects.toBeInstanceOf(AuthMissingError);
    process.env.RESTOREHUB_API_KEY = old;
  });

  it("rejects a missing path param", async () => {
    const rh = new RestoreHub({ apiKey: key, fetch: mockFetch().fetch });
    await expect(rh.servers.get({ id: "" })).rejects.toThrow(/missing path parameter "id"/);
  });

  it("covers every spec operation", () => {
    expect(Object.keys(operations)).toHaveLength(182);
  });
});

describe("errors", () => {
  it("maps the plan error envelope to PlanError", async () => {
    const body = {
      error: "Server limit reached (1/1).", code: "MAX_SERVERS_REACHED",
      limit: { name: "maxServers", value: 1, current: 1 }, plan: "FREE", planSource: "account",
      requiredPlan: "STARTER", upgradeUrl: "https://restorehub.net/pricing",
    };
    const rh = new RestoreHub({ apiKey: key, fetch: mockFetch({ status: 403, body }).fetch });
    const err = await rh.servers.create({}, { guildId: "1" } as never).catch((e) => e);
    expect(err).toBeInstanceOf(PlanError);
    expect(err).toMatchObject({ status: 403, code: "MAX_SERVERS_REACHED", plan: "FREE", requiredPlan: "STARTER", upgradeUrl: body.upgradeUrl, limit: body.limit });
    expect(err.message).toBe(body.error);
  });

  it("exposes requiredScope on 403", async () => {
    const rh = new RestoreHub({ apiKey: key, fetch: mockFetch({ status: 403, body: { error: "Missing scope", details: { requiredScope: "servers:read" } } }).fetch });
    const err = await rh.servers.list().catch((e) => e);
    expect(err).toBeInstanceOf(PermissionDeniedError);
    expect(err.requiredScope).toBe("servers:read");
  });

  it("maps 400/404", async () => {
    const rh = new RestoreHub({ apiKey: key, maxRetries: 0, fetch: mockFetch({ status: 400, body: { error: "bad", details: { issues: [1] } } }, { status: 404, body: { error: "nope" } }).fetch });
    await expect(rh.servers.list()).rejects.toBeInstanceOf(BadRequestError);
    await expect(rh.servers.get({ id: "x" })).rejects.toBeInstanceOf(NotFoundError);
  });

  it("does not retry plan gates", async () => {
    const m = mockFetch({ status: 429, headers: { "retry-after": "0" }, body: { error: "x", code: "FEATURE_NOT_AVAILABLE", plan: "FREE", planSource: "account", upgradeUrl: "u" } });
    const rh = new RestoreHub({ apiKey: key, fetch: m.fetch });
    await expect(rh.servers.list()).rejects.toBeInstanceOf(PlanError);
    expect(m.calls).toHaveLength(1);
  });
});

describe("retries", () => {
  it("honors Retry-After on 429 then succeeds", async () => {
    const m = mockFetch({ status: 429, headers: { "retry-after": "0" }, body: { error: "slow down" } }, { body: { ok: true } });
    const rh = new RestoreHub({ apiKey: key, fetch: m.fetch });
    expect(await rh.members.pull({ id: "s", memberId: "m" })).toEqual({ ok: true });
    expect(m.calls).toHaveLength(2);
  });

  it("gives up when Retry-After exceeds maxRetryAfter", async () => {
    const m = mockFetch({ status: 429, headers: { "retry-after": "999" }, body: { error: "slow" } });
    const rh = new RestoreHub({ apiKey: key, fetch: m.fetch });
    const err = await rh.servers.list().catch((e) => e);
    expect(err).toBeInstanceOf(RateLimitError);
    expect(err.retryAfter).toBe(999);
    expect(m.calls).toHaveLength(1);
  });

  it("retries 5xx on GET, and on POST only when retryWrites", async () => {
    const m = mockFetch({ status: 502, body: { error: "x" } }, { body: { data: [] } }, { status: 502, body: { error: "x" } });
    const rh = new RestoreHub({ apiKey: key, fetch: m.fetch, maxRetryAfter: 0, retryWrites: false });
    await rh.servers.list({}, { maxRetries: 1 });
    expect(m.calls).toHaveLength(2);
    await expect(rh.backups.create({ id: "s" }, {} as never)).rejects.toBeInstanceOf(InternalServerError);
    expect(m.calls).toHaveLength(3);
  });

  it("retries writes on 5xx and network errors with one Idempotency-Key", async () => {
    let n = 0;
    const m = mockFetch({ status: 503, body: { error: "x" } }, { status: 201, body: { data: { id: "b" } } });
    const flaky = (async (u: URL, i: RequestInit) => { if (n++ === 0) throw new TypeError("reset"); return m.fetch(u, i); }) as never;
    const rh = new RestoreHub({ apiKey: key, fetch: flaky });
    await rh.backups.create({ id: "s" }, {} as never, { maxRetries: 2 });
    expect(m.calls).toHaveLength(2);
    const keys = m.calls.map((c) => (c.init.headers as Record<string, string>)["Idempotency-Key"]);
    expect(keys[0]).toMatch(/^[0-9a-f-]{36}$/);
    expect(keys[1]).toBe(keys[0]);
  });

  it("uses a caller idempotencyKey, a fresh key per call, and none on GET", async () => {
    const m = mockFetch({ body: {} }, { body: {} }, { body: { data: [] } });
    const rh = new RestoreHub({ apiKey: key, fetch: m.fetch });
    await rh.backups.create({ id: "s" }, {} as never, { idempotencyKey: "abc" });
    await rh.backups.create({ id: "s" }, {} as never);
    await rh.servers.list();
    const h = m.calls.map((c) => (c.init.headers as Record<string, string>)["Idempotency-Key"]);
    expect(h[0]).toBe("abc");
    expect(h[1]).not.toBe("abc");
    expect(h[2]).toBeUndefined();
  });

  it("per-call maxRetryAfter and maxRetries: 0 override the client", async () => {
    const m = mockFetch({ status: 429, headers: { "retry-after": "5" }, body: { error: "slow" } }, { status: 502, body: { error: "x" } });
    const rh = new RestoreHub({ apiKey: key, fetch: m.fetch });
    await expect(rh.servers.list({}, { maxRetryAfter: 1 })).rejects.toBeInstanceOf(RateLimitError);
    await expect(rh.widget.checkMembership({}, {} as never, { maxRetries: 0 })).rejects.toBeInstanceOf(InternalServerError);
    expect(m.calls).toHaveLength(2);
  });

  it("wraps network errors", async () => {
    const rh = new RestoreHub({ apiKey: key, maxRetries: 0, fetch: (async () => { throw new TypeError("fetch failed"); }) as never });
    await expect(rh.servers.list()).rejects.toBeInstanceOf(APIConnectionError);
  });
});

describe("pagination", () => {
  it("walks cursor pages", async () => {
    const m = mockFetch({ body: { items: [1, 2], nextCursor: "c1" } }, { body: { items: [3], nextCursor: null } });
    const rh = new RestoreHub({ apiKey: key, fetch: m.fetch });
    const out: number[] = [];
    for await (const x of rh.members.listPullsAll({ id: "s" })) out.push(x);
    expect(out).toEqual([1, 2, 3]);
    expect(m.calls[1]!.url.searchParams.get("cursor")).toBe("c1");
  });

  it("walks page-numbered pages", async () => {
    const m = mockFetch(
      { body: { data: [{ id: 1 }], pagination: { page: 1, totalPages: 2 } } },
      { body: { data: [{ id: 2 }], pagination: { page: 2, totalPages: 2 } } },
    );
    const rh = new RestoreHub({ apiKey: key, fetch: m.fetch });
    const out = [];
    for await (const s of rh.servers.listAll()) out.push(s.id);
    expect(out).toEqual([1, 2]);
    expect(m.calls[1]!.url.searchParams.get("page")).toBe("2");
  });
});
