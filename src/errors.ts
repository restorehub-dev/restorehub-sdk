/** Fields the Restore Hub API puts in every error body: `{ error, code?, details?, ... }`. */
export interface ErrorBody {
  error?: string;
  code?: string;
  details?: Record<string, unknown> & { issues?: unknown[]; requiredScope?: string };
  requiredScope?: string;
  yourScopes?: string[];
  [key: string]: unknown;
}

export interface PlanLimit {
  name: string;
  value: number;
  current?: number;
}

/** Base class for every error the SDK throws. */
export class RestoreHubError extends Error {
  override name = "RestoreHubError";
}

/** No API key was configured. */
export class AuthMissingError extends RestoreHubError {
  override name = "AuthMissingError";
  constructor() {
    super("No API key. Pass { apiKey: \"rh_...\" } or set RESTOREHUB_API_KEY. Create one at https://restorehub.net/dashboard/api-keys");
  }
}

/** The API answered with a non-2xx status. */
export class APIError extends RestoreHubError {
  override name = "APIError";
  readonly status: number;
  readonly code: string | undefined;
  readonly details: ErrorBody["details"];
  readonly body: unknown;
  readonly headers: Headers;
  /** The scope the key was missing (403 only). */
  readonly requiredScope: string | undefined;

  constructor(status: number, body: unknown, headers: Headers) {
    const b = (body && typeof body === "object" ? body : {}) as ErrorBody;
    super(b.error ?? (typeof body === "string" && body ? body : `HTTP ${status}`));
    this.status = status;
    this.body = body;
    this.headers = headers;
    this.code = b.code;
    this.details = b.details;
    this.requiredScope = b.requiredScope ?? b.details?.requiredScope;
  }
}

export class BadRequestError extends APIError { override name = "BadRequestError"; }
export class AuthenticationError extends APIError { override name = "AuthenticationError"; }
export class PermissionDeniedError extends APIError { override name = "PermissionDeniedError"; }
export class NotFoundError extends APIError { override name = "NotFoundError"; }
export class ConflictError extends APIError { override name = "ConflictError"; }
export class InternalServerError extends APIError { override name = "InternalServerError"; }

/** The API answered 2xx with a body that is not JSON. `body` holds the first 500 characters. */
export class ResponseParseError extends RestoreHubError {
  override name = "ResponseParseError";
  readonly status: number;
  readonly body: string;
  readonly headers: Headers;
  constructor(status: number, text: string, headers: Headers) {
    const body = text.slice(0, 500);
    super(`Expected JSON from the API but got HTTP ${status} ${headers.get("content-type") ?? "without a content-type"}: ${body.slice(0, 100)}`);
    this.status = status;
    this.body = body;
    this.headers = headers;
  }
}

/** 429 without a plan body: plain rate limit. `retryAfter` is in seconds. */
export class RateLimitError extends APIError {
  override name = "RateLimitError";
  readonly retryAfter: number | undefined;
  constructor(status: number, body: unknown, headers: Headers) {
    super(status, body, headers);
    this.retryAfter = retryAfterSeconds(headers, body);
  }
}

/**
 * A plan, plan-limit, rate-limit or cooldown gate (403/429 with `upgradeUrl`).
 * Show `upgradeUrl` to the user. Don't retry plan gates.
 */
export class PlanError extends APIError {
  override name = "PlanError";
  readonly plan: string;
  readonly planSource: string;
  readonly requiredPlan: string | undefined;
  readonly upgradeUrl: string;
  readonly limit: PlanLimit | undefined;
  readonly retryAfter: number | undefined;
  constructor(status: number, body: unknown, headers: Headers) {
    super(status, body, headers);
    const b = body as Record<string, any>;
    this.plan = b.plan;
    this.planSource = b.planSource;
    this.requiredPlan = b.requiredPlan;
    this.upgradeUrl = b.upgradeUrl;
    this.limit = b.limit;
    this.retryAfter = retryAfterSeconds(headers, body);
  }
}

/** Network failure or timeout: no response from the API. */
export class APIConnectionError extends RestoreHubError {
  override name = "APIConnectionError";
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
  }
}
export class APITimeoutError extends APIConnectionError { override name = "APITimeoutError"; }

/** A webhook or widget token failed verification. */
export class VerificationError extends RestoreHubError { override name = "VerificationError"; }

export function retryAfterSeconds(headers: Headers, body?: unknown): number | undefined {
  const h = headers.get("retry-after");
  if (h) {
    const n = Number(h);
    if (Number.isFinite(n)) return n;
    const at = Date.parse(h);
    if (!Number.isNaN(at)) return Math.max(0, (at - Date.now()) / 1000);
  }
  const b = body as Record<string, unknown> | undefined;
  if (typeof b?.retryAfter === "number") return b.retryAfter;
  if (typeof b?.cooldownRemainingMs === "number") return b.cooldownRemainingMs / 1000;
  return undefined;
}

export function isPlanErrorBody(body: unknown): boolean {
  return !!body && typeof body === "object" && typeof (body as any).upgradeUrl === "string" && typeof (body as any).code === "string";
}

export function makeAPIError(status: number, body: unknown, headers: Headers): APIError {
  if ((status === 403 || status === 429) && isPlanErrorBody(body)) return new PlanError(status, body, headers);
  if (status === 400 || status === 422) return new BadRequestError(status, body, headers);
  if (status === 401) return new AuthenticationError(status, body, headers);
  if (status === 403) return new PermissionDeniedError(status, body, headers);
  if (status === 404) return new NotFoundError(status, body, headers);
  if (status === 409) return new ConflictError(status, body, headers);
  if (status === 429) return new RateLimitError(status, body, headers);
  if (status >= 500) return new InternalServerError(status, body, headers);
  return new APIError(status, body, headers);
}
