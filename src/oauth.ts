/**
 * "Login with Restore Hub": helpers for the standard OIDC provider at
 * https://api.restorehub.net/api/oauth2 (authorization code + PKCE S256).
 * Each client (rhc_…) is bound to one Restore Hub server; `sub` is the Discord user id.
 */
import { createHash, randomBytes, type JsonWebKey } from "node:crypto";
import { RestoreHubError, VerificationError } from "./errors.js";
import { DEFAULT_BASE_URL } from "./core.js";
import { verifyRs256Jwt } from "./widget-token.js";

export const ISSUER = `${DEFAULT_BASE_URL}/api/oauth2`;
export const AUTHORIZATION_ENDPOINT = `${ISSUER}/authorize`;
export const TOKEN_ENDPOINT = `${ISSUER}/token`;
export const USERINFO_ENDPOINT = `${ISSUER}/userinfo`;
export const REVOCATION_ENDPOINT = `${ISSUER}/revoke`;
export const JWKS_URL = `${ISSUER}/.well-known/jwks.json`;
export const DISCOVERY_URL = `${DEFAULT_BASE_URL}/.well-known/openid-configuration`;

/** The token endpoint (or userinfo) answered with an OAuth error. */
export class OAuthError extends RestoreHubError {
  override name = "OAuthError";
  constructor(public readonly error: string, public readonly errorDescription: string | undefined, public readonly status: number) {
    super(errorDescription ? `${error}: ${errorDescription}` : error);
  }
}

export interface TokenResponse {
  access_token: string;
  token_type: "Bearer";
  expires_in: number;
  id_token: string;
  scope: string;
  /** Only when `offline_access` was granted. Rotated on every refresh. */
  refresh_token?: string;
}

export interface IdTokenClaims {
  /** Discord user id. */
  sub: string;
  iss: string;
  aud: string | string[];
  exp: number;
  iat: number;
  nonce?: string;
  name?: string;
  picture?: string;
  email?: string;
  email_verified?: boolean;
  discord_id: string;
  discord_guild_id: string;
  restorehub_server_id: string;
  [claim: string]: unknown;
}

export interface UserInfo {
  sub: string;
  discord_id: string;
  discord_guild_id: string;
  restorehub_server_id: string;
  name?: string;
  picture?: string | null;
  email?: string;
  email_verified?: boolean;
  /** With the `guilds` scope. */
  guilds?: unknown[];
  [claim: string]: unknown;
}

interface Common { fetch?: typeof fetch; issuer?: string }

const rand = () => randomBytes(32).toString("base64url");

export interface CreateAuthorizationUrlOptions extends Common {
  clientId: string;
  redirectUri: string;
  /** Default "openid profile email". `openid` is required. */
  scope?: string | string[];
  state?: string;
  nonce?: string;
  prompt?: string;
}

/**
 * Build the authorize URL with a fresh PKCE verifier (S256), state and nonce.
 * Store `codeVerifier`, `state` and `nonce` (e.g. in a signed cookie) for the callback.
 */
export function createAuthorizationUrl(opts: CreateAuthorizationUrlOptions) {
  const codeVerifier = rand();
  const state = opts.state ?? rand();
  const nonce = opts.nonce ?? rand();
  const scope = Array.isArray(opts.scope) ? opts.scope.join(" ") : (opts.scope ?? "openid profile email");
  const url = new URL(`${opts.issuer ?? ISSUER}/authorize`);
  url.search = new URLSearchParams({
    response_type: "code",
    client_id: opts.clientId,
    redirect_uri: opts.redirectUri,
    scope,
    state,
    nonce,
    code_challenge: createHash("sha256").update(codeVerifier).digest("base64url"),
    code_challenge_method: "S256",
    ...(opts.prompt ? { prompt: opts.prompt } : {}),
  }).toString();
  return { url: url.toString(), codeVerifier, state, nonce };
}

async function tokenRequest(opts: Common & { clientId: string; clientSecret?: string }, form: Record<string, string>) {
  // client_secret_post for confidential clients; public PKCE clients send only client_id.
  const body = new URLSearchParams({ ...form, client_id: opts.clientId, ...(opts.clientSecret ? { client_secret: opts.clientSecret } : {}) });
  const res = await (opts.fetch ?? fetch)(`${opts.issuer ?? ISSUER}/token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
    body: body.toString(),
  });
  const json = (await res.json().catch(() => ({}))) as Record<string, string>;
  if (!res.ok) throw new OAuthError(json.error ?? "server_error", json.error_description, res.status);
  return json as unknown as TokenResponse;
}

export interface ExchangeCodeOptions extends Common {
  clientId: string;
  /** Omit for public clients. */
  clientSecret?: string;
  code: string;
  redirectUri: string;
  codeVerifier: string;
}

/** Exchange the callback `code` for tokens. Verify `id_token` with `verifyIdToken` afterwards. */
export function exchangeCode(opts: ExchangeCodeOptions): Promise<TokenResponse> {
  return tokenRequest(opts, { grant_type: "authorization_code", code: opts.code, redirect_uri: opts.redirectUri, code_verifier: opts.codeVerifier });
}

export interface RefreshTokenOptions extends Common {
  clientId: string;
  clientSecret?: string;
  refreshToken: string;
}

/** Trade a refresh token for a new set. The old refresh token is revoked: store the new one. */
export function refreshToken(opts: RefreshTokenOptions): Promise<TokenResponse> {
  return tokenRequest(opts, { grant_type: "refresh_token", refresh_token: opts.refreshToken });
}

export interface VerifyIdTokenOptions extends Common {
  clientId: string;
  /** The nonce you sent; required to match when given. */
  nonce?: string;
  jwks?: { keys: JsonWebKey[] };
  clockToleranceSec?: number;
}

/** Verify an id_token (RS256 via the issuer JWKS, iss, aud, exp, nonce) and return its claims. Throws `VerificationError`. */
export async function verifyIdToken(idToken: string, opts: VerifyIdTokenOptions): Promise<IdTokenClaims> {
  const issuer = opts.issuer ?? ISSUER;
  const claims = await verifyRs256Jwt<IdTokenClaims>(idToken, { ...opts, jwksUrl: `${issuer}/.well-known/jwks.json` }, JWKS_URL);
  if (claims.iss !== issuer) throw new VerificationError("Wrong issuer");
  const aud = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
  if (!aud.includes(opts.clientId)) throw new VerificationError("Wrong audience");
  if (opts.nonce !== undefined && claims.nonce !== opts.nonce) throw new VerificationError("Nonce mismatch");
  return claims;
}

/** Fetch the current claims for an access token (includes `guilds` with that scope). */
export async function userinfo(accessToken: string, opts: Common = {}): Promise<UserInfo> {
  const res = await (opts.fetch ?? fetch)(`${opts.issuer ?? ISSUER}/userinfo`, {
    headers: { Authorization: `Bearer ${accessToken}`, Accept: "application/json" },
  });
  const json = (await res.json().catch(() => ({}))) as Record<string, string>;
  if (!res.ok) throw new OAuthError(json.error ?? "server_error", json.error_description, res.status);
  return json as unknown as UserInfo;
}
