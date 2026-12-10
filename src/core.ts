import { operations, type OperationId } from "./generated/operations.js";
import { AuthMissingError, APIConnectionError, APIError, APITimeoutError, PlanError, ResponseParseError, makeAPIError, retryAfterSeconds } from "./errors.js";

export const VERSION = "1.2.0";
export const DEFAULT_BASE_URL = "https://api.restorehub.net";

export interface ClientOptions {
  /**
   * `rh_...` API key. `undefined` falls back to `process.env.RESTOREHUB_API_KEY`;
   * `null` disables that fallback (public operations only, e.g. in a browser or multi-tenant code).
   */
  apiKey?: string | null;
  /** API origin. Default `https://api.restorehub.net`. Paths include `/api/v1`. */
  baseUrl?: string;
  /** Retries for 429, 5xx and network errors. Default 3 (0 when `interactive`). */
  maxRetries?: number;
  /** Per-attempt timeout in ms. Default 30000 (10000 when `interactive`). */
  timeout?: number;
  /**
   * Preset for calls made while a user waits on the response: `maxRetries: 0`, `timeout: 10_000`.
   * Explicit `maxRetries` / `timeout` still win.
   */
  interactive?: boolean;
  /** Longest `Retry-After` (seconds) the client will sleep for. Longer waits throw. Default 5. */
  maxRetryAfter?: number;
  /** Retry POST/PUT/PATCH/DELETE on 5xx/408/network errors (safe: each call sends one `Idempotency-Key`). Default true. */
  retryWrites?: boolean;
  /**
   * Custom fetch (tests, proxies, instrumentation). Called as `fetch(url: string, init)` where `url` is
   * the full request URL as a string. Defaults to global fetch.
   */
  fetch?: typeof fetch;
  /** Extra headers on every request. */
  headers?: Record<string, string>;
}

export interface RequestOptions {
  /** Extra query params not in the spec (e.g. `actor` on the audit log). */
  query?: Record<string, string | number | boolean | undefined>;
  headers?: Record<string, string>;
  signal?: AbortSignal;
  timeout?: number;
  maxRetries?: number;
  maxRetryAfter?: number;
  /** Interactive preset for this call: `maxRetries: 0`, `timeout: 10_000` unless set explicitly. */
  interactive?: boolean;
  /** `Idempotency-Key` for this write. Default: a random UUID, reused across its retries. */
  idempotencyKey?: string;
}

export interface RawRequest {
  method: string;
  path: string;
  query?: Record<string, unknown>;
  body?: unknown;
  /** Send without the Authorization header. */
  public?: boolean;
  /** Body encoding. Default JSON. */
  bodyType?: string | null;
  /** Retry network errors and 5xx. Default: GET/HEAD always, writes when `retryWrites`. */
  idempotent?: boolean;
}

/** What generated resource classes need from the client. */
export interface Requester {
  call(op: OperationId, params: Record<string, unknown>, body: unknown, options?: RequestOptions): Promise<unknown>;
  paginate(op: OperationId, params: Record<string, unknown>, options?: RequestOptions): AsyncIterable<any>;
}

const sleep = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    const t = setTimeout(resolve, ms);
    signal?.addEventListener("abort", () => { clearTimeout(t); reject(signal.reason); }, { once: true });
  });

export class BaseClient implements Requester {
  readonly apiKey: string | undefined;
  readonly baseUrl: string;
  readonly maxRetries: number;
  readonly timeout: number;
  readonly maxRetryAfter: number;
  readonly retryWrites: boolean;
  private readonly fetchImpl: typeof fetch;
  private readonly defaultHeaders: Record<string, string>;

  constructor(opts: ClientOptions = {}) {
    this.apiKey = opts.apiKey === null ? undefined : opts.apiKey ?? (typeof process !== "undefined" ? process.env?.RESTOREHUB_API_KEY : undefined);
    this.baseUrl = (opts.baseUrl ?? DEFAULT_BASE_URL).replace(/\/+$/, "");
    this.maxRetries = opts.maxRetries ?? (opts.interactive ? 0 : 3);
    this.timeout = opts.timeout ?? (opts.interactive ? 10_000 : 30_000);
    this.maxRetryAfter = opts.maxRetryAfter ?? 5;
    this.retryWrites = opts.retryWrites ?? true;
    this.fetchImpl = opts.fetch ?? globalThis.fetch.bind(globalThis);
    this.defaultHeaders = opts.headers ?? {};
  }

  /** Call any endpoint. `path` is relative to the origin, e.g. `/api/v1/servers`. */
  async request<T = any>(req: RawRequest, options: RequestOptions = {}): Promise<T> {
    const url = new URL(this.baseUrl + (req.path.startsWith("/") ? req.path : `/${req.path}`));
    for (const [k, v] of Object.entries({ ...req.query, ...options.query })) {
      if (v === undefined || v === null) continue;
      if (Array.isArray(v)) for (const x of v) url.searchParams.append(k, String(x));
      else url.searchParams.set(k, String(v));
    }
    const method = req.method.toUpperCase();
    const headers: Record<string, string> = {
      Accept: "application/json",
      "User-Agent": `restorehub-sdk-js/${VERSION}`,
      ...this.defaultHeaders,
      ...options.headers,
    };
    if (!req.public) {
      if (!this.apiKey) throw new AuthMissingError();
      headers.Authorization = `Bearer ${this.apiKey}`;
    }
    let body: string | undefined;
    if (req.body !== undefined && method !== "GET") {
      if (req.bodyType === "application/x-www-form-urlencoded") {
        headers["Content-Type"] = req.bodyType;
        body = new URLSearchParams(req.body as Record<string, string>).toString();
      } else {
        headers["Content-Type"] = "application/json";
        body = JSON.stringify(req.body);
      }
    }
    const isWrite = ["POST", "PUT", "PATCH", "DELETE"].includes(method);
    if (isWrite) headers["Idempotency-Key"] = options.idempotencyKey ?? headers["Idempotency-Key"] ?? crypto.randomUUID();
    const idempotent = req.idempotent ?? (!isWrite || this.retryWrites);
    const maxRetryAfter = options.maxRetryAfter ?? this.maxRetryAfter;
    const maxRetries = options.maxRetries ?? (options.interactive ? 0 : this.maxRetries);
    const timeout = options.timeout ?? (options.interactive ? Math.min(10_000, this.timeout) : this.timeout);

    for (let attempt = 0; ; attempt++) {
      const ctrl = new AbortController();
      const onAbort = () => ctrl.abort(options.signal?.reason);
      options.signal?.addEventListener("abort", onAbort, { once: true });
      const timer = setTimeout(() => ctrl.abort(new APITimeoutError(`Request timed out after ${timeout}ms`)), timeout);
      let res: Response;
      try {
        res = await this.fetchImpl(url.toString(), { method, headers, body, signal: ctrl.signal });
      } catch (err) {
        clearTimeout(timer);
        options.signal?.removeEventListener("abort", onAbort);
        if (options.signal?.aborted) throw err;
        const e = err instanceof APITimeoutError ? err : ctrl.signal.reason instanceof APITimeoutError ? ctrl.signal.reason : new APIConnectionError(`Network error: ${(err as Error)?.message ?? err}`, { cause: err });
        // Writes are retried only when retryWrites is on; the Idempotency-Key makes the server replay, not re-apply.
        if (idempotent && attempt < maxRetries) { await sleep(backoff(attempt), options.signal); continue; }
        throw e;
      }
      clearTimeout(timer);
      options.signal?.removeEventListener("abort", onAbort);

      const text = await res.text();
      let parsed: unknown = text;
      let parseFailed = false;
      if (text) { try { parsed = JSON.parse(text); } catch { parseFailed = true; } } else parsed = undefined;
      // A 2xx that isn't JSON is a proxy/CDN page or a broken deploy, never a valid result.
      if (res.ok) { if (parseFailed) throw new ResponseParseError(res.status, text, res.headers); return parsed as T; }

      const error = makeAPIError(res.status, parsed, res.headers);
      if (attempt < maxRetries && this.shouldRetry(error, idempotent)) {
        const ra = retryAfterSeconds(res.headers, parsed);
        if (ra !== undefined && ra > maxRetryAfter) throw error;
        await sleep(ra !== undefined ? ra * 1000 : backoff(attempt), options.signal);
        continue;
      }
      throw error;
    }
  }

  private shouldRetry(e: APIError, idempotent: boolean): boolean {
    if (e.status === 429) {
      // Plan gates and read-only plans never clear by waiting; cooldowns and rate limits do.
      if (e instanceof PlanError) return e.code === "RATE_LIMITED" || e.code === "COOLDOWN_ACTIVE" || e.code === "PULL_COOLDOWN_ACTIVE";
      return true; // 429 means the request was rejected, so a retry cannot double-apply.
    }
    return idempotent && (e.status === 408 || e.status >= 500);
  }

  async call(op: OperationId, params: Record<string, unknown> = {}, body?: unknown, options?: RequestOptions): Promise<unknown> {
    const info = operations[op];
    let path: string = info.path;
    for (const p of info.pathParams) {
      const v = params[p];
      if (v === undefined || v === null || v === "") throw new TypeError(`${op}: missing path parameter "${p}"`);
      path = path.replace(`{${p}}`, encodeURIComponent(String(v)));
    }
    const query: Record<string, unknown> = {};
    for (const q of info.queryParams) if (params[q] !== undefined) query[q] = params[q];
    return this.request({ method: info.method, path, query, body, public: info.public, bodyType: info.bodyType }, options);
  }

  /**
   * Iterate every item of a paginated list. Handles both shapes the API uses:
   * `{ items, nextCursor }` / `{ data, pagination: { nextCursor } }` (cursor) and
   * `{ data, pagination: { page, totalPages } }` (page).
   */
  async *paginate(op: OperationId, params: Record<string, unknown> = {}, options?: RequestOptions): AsyncGenerator<any> {
    const info = operations[op];
    let p = { ...params };
    for (;;) {
      const page = (await this.call(op, p, undefined, options)) as any;
      const items = extractItems(page);
      yield* items;
      const pag = page?.pagination ?? page?.data?.pagination ?? page;
      const cursor = pag?.nextCursor ?? page?.nextCursor;
      if (info.paginate === "cursor" || (cursor && info.queryParams.includes("cursor" as never))) {
        if (!cursor) return;
        p = { ...p, cursor };
        continue;
      }
      const current = Number(pag?.page ?? p.page ?? 1);
      const total = Number(pag?.totalPages);
      if (!items.length || (Number.isFinite(total) ? current >= total : items.length < Number(pag?.limit ?? p.limit ?? 25))) return;
      p = { ...p, page: current + 1 };
    }
  }
}

function extractItems(page: any): any[] {
  if (Array.isArray(page)) return page;
  for (const c of [page?.items, page?.data, page?.data?.items, page?.results]) if (Array.isArray(c)) return c;
  if (page?.data && typeof page.data === "object") {
    const arr = Object.values(page.data).find(Array.isArray);
    if (arr) return arr as any[];
  }
  return [];
}

const backoff = (attempt: number) => Math.min(8000, 500 * 2 ** attempt) * (0.75 + Math.random() * 0.5);
