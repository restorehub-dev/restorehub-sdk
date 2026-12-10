import { vi } from "vitest";

export type Reply = { status?: number; body?: unknown; headers?: Record<string, string> };

/** A fetch mock that answers with the queued replies in order and records calls. */
export function mockFetch(...replies: Reply[]) {
  const calls: { url: URL; init: RequestInit }[] = [];
  const fn = vi.fn(async (url: URL | string, init: RequestInit = {}) => {
    calls.push({ url: new URL(String(url)), init });
    const r = replies.shift() ?? { status: 500, body: { error: "no more replies" } };
    const text = r.body === undefined ? "" : typeof r.body === "string" ? r.body : JSON.stringify(r.body);
    return new Response(text, { status: r.status ?? 200, headers: r.headers });
  });
  return { fetch: fn as unknown as typeof fetch, calls };
}
