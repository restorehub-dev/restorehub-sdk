import { createPublicKey, verify as cryptoVerify, type JsonWebKey } from "node:crypto";
import { VerificationError } from "./errors.js";
import { DEFAULT_BASE_URL } from "./core.js";

export const WIDGET_JWT_ISSUER = "restorehub.net";
export const WIDGET_JWT_AUDIENCE = "restorehub:widget";
export const WIDGET_JWKS_URL = `${DEFAULT_BASE_URL}/api/v1/.well-known/jwks.json`;

/** Claims in a widget JWT. `sub` is the Discord user id, `sid` the Restore Hub server id. */
export interface WidgetTokenClaims {
  sub: string;
  sid: string;
  gid?: string;
  usr?: string;
  ava?: string | null;
  eml?: string | null;
  gn?: string | null;
  src?: string;
  /** Email verified on Discord (canonical claim). */
  emv?: boolean;
  /** @deprecated Old alias of `emv`, still emitted. Read `emailVerified` instead. */
  ev?: boolean;
  /** Set by `verifyWidgetToken`: `emv ?? ev`. Not a JWT claim. */
  emailVerified?: boolean;
  iss: string;
  aud: string | string[];
  exp: number;
  iat?: number;
  [claim: string]: unknown;
}

export interface VerifyWidgetTokenOptions {
  /** A JWKS document to use instead of fetching one. */
  jwks?: { keys: JsonWebKey[] };
  jwksUrl?: string;
  /** Reject tokens whose `sid` is not this server id. Recommended. */
  serverId?: string;
  /** Allowed clock skew in seconds. Default 60. */
  clockToleranceSec?: number;
  fetch?: typeof fetch;
}

const jwksCache = new Map<string, { at: number; keys: JsonWebKey[] }>();
const JWKS_TTL_MS = 10 * 60 * 1000;

async function loadKeys(opts: VerifyWidgetTokenOptions, forceRefresh: boolean): Promise<JsonWebKey[]> {
  if (opts.jwks) return opts.jwks.keys;
  const url = opts.jwksUrl ?? WIDGET_JWKS_URL;
  const hit = jwksCache.get(url);
  if (hit && !forceRefresh && Date.now() - hit.at < JWKS_TTL_MS) return hit.keys;
  const res = await (opts.fetch ?? fetch)(url, { headers: { Accept: "application/json" } });
  if (!res.ok) throw new VerificationError(`Could not fetch JWKS (${res.status})`);
  const doc = (await res.json()) as { keys?: JsonWebKey[] };
  const keys = doc.keys ?? [];
  jwksCache.set(url, { at: Date.now(), keys });
  return keys;
}

const b64url = (s: string) => Buffer.from(s, "base64url");

/** Verify an RS256 JWT's signature (against a JWKS) plus exp/nbf. Shared by widget and OIDC tokens. */
export async function verifyRs256Jwt<T extends { exp?: unknown; nbf?: unknown }>(
  token: string, opts: VerifyWidgetTokenOptions, defaultJwksUrl: string,
): Promise<T> {
  const parts = token.split(".");
  if (parts.length !== 3) throw new VerificationError("Not a JWT");
  const [h, p, s] = parts as [string, string, string];
  let header: { alg?: string; kid?: string };
  let claims: T;
  try {
    header = JSON.parse(b64url(h).toString("utf8"));
    claims = JSON.parse(b64url(p).toString("utf8"));
  } catch {
    throw new VerificationError("Malformed JWT");
  }
  if (header.alg !== "RS256") throw new VerificationError(`Unsupported alg ${header.alg}`);

  const o = { ...opts, jwksUrl: opts.jwksUrl ?? defaultJwksUrl };
  const pick = (keys: JsonWebKey[]) => keys.find((k) => k.kty === "RSA" && (!header.kid || k.kid === header.kid));
  let jwk = pick(await loadKeys(o, false));
  if (!jwk && !opts.jwks) jwk = pick(await loadKeys(o, true)); // key rotated since we cached
  if (!jwk) throw new VerificationError(`No JWKS key for kid ${header.kid}`);

  const ok = cryptoVerify("RSA-SHA256", Buffer.from(`${h}.${p}`), createPublicKey({ key: jwk, format: "jwk" }), b64url(s));
  if (!ok) throw new VerificationError("Bad signature");

  const now = Date.now() / 1000;
  const skew = opts.clockToleranceSec ?? 60;
  if (typeof claims.exp !== "number" || claims.exp + skew < now) throw new VerificationError("Token expired");
  if (typeof claims.nbf === "number" && claims.nbf - skew > now) throw new VerificationError("Token not yet valid");
  return claims;
}

/**
 * Verify a widget JWT locally (RS256 against the public JWKS) and return its claims.
 * @deprecated The widget is deprecated. Use Login with Restore Hub: `oauth.verifyIdToken()`.
 * Throws `VerificationError`. For the full identity plus `autoPull`, call
 * `client.widget.verifyToken({}, { token })` instead.
 */
export async function verifyWidgetToken(token: string, opts: VerifyWidgetTokenOptions = {}): Promise<WidgetTokenClaims> {
  const claims = await verifyRs256Jwt<WidgetTokenClaims>(token, opts, WIDGET_JWKS_URL);
  if (claims.iss !== WIDGET_JWT_ISSUER) throw new VerificationError("Wrong issuer");
  const aud = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
  if (!aud.includes(WIDGET_JWT_AUDIENCE)) throw new VerificationError("Wrong audience");
  if (opts.serverId && claims.sid !== opts.serverId) throw new VerificationError("Token belongs to another server");
  const emailVerified = claims.emv ?? claims.ev;
  return emailVerified === undefined ? claims : { ...claims, emailVerified };
}
