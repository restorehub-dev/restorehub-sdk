import { describe, expect, it } from "vitest";
import { createHash, generateKeyPairSync, sign } from "node:crypto";
import { oauth, OAuthError, VerificationError } from "../src/index.js";
import { mockFetch } from "./helpers.js";

const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const jwks = { keys: [{ ...publicKey.export({ format: "jwk" }), kid: "k1", alg: "RS256", use: "sig" }] };
const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");
function idToken(claims: Record<string, unknown>) {
  const now = Math.floor(Date.now() / 1000);
  const h = b64({ alg: "RS256", kid: "k1", typ: "JWT" });
  const p = b64({ sub: "42", iss: oauth.ISSUER, aud: "rhc_1", iat: now, exp: now + 600, nonce: "n1", ...claims });
  return `${h}.${p}.${sign("RSA-SHA256", Buffer.from(`${h}.${p}`), privateKey).toString("base64url")}`;
}

describe("oauth", () => {
  it("builds an authorize URL with PKCE S256", () => {
    const r = oauth.createAuthorizationUrl({ clientId: "rhc_1", redirectUri: "https://app.test/cb", scope: ["openid", "guilds"], prompt: "login" });
    const u = new URL(r.url);
    expect(u.origin + u.pathname).toBe("https://api.restorehub.net/api/oauth2/authorize");
    expect(Object.fromEntries(u.searchParams)).toMatchObject({
      response_type: "code", client_id: "rhc_1", redirect_uri: "https://app.test/cb", scope: "openid guilds",
      state: r.state, nonce: r.nonce, code_challenge_method: "S256", prompt: "login",
      code_challenge: createHash("sha256").update(r.codeVerifier).digest("base64url"),
    });
    expect(oauth.createAuthorizationUrl({ clientId: "c", redirectUri: "x:/", state: "s" }).state).toBe("s");
  });

  it("exchanges a code and refreshes, form-encoded", async () => {
    const tok = { access_token: "rha_x", token_type: "Bearer", expires_in: 3600, id_token: "t", scope: "openid" };
    const m = mockFetch({ body: tok }, { body: tok });
    await expect(oauth.exchangeCode({ clientId: "rhc_1", clientSecret: "sec", code: "c", redirectUri: "https://app.test/cb", codeVerifier: "v", fetch: m.fetch })).resolves.toEqual(tok);
    expect(m.calls[0]!.url.toString()).toBe(oauth.TOKEN_ENDPOINT);
    expect(Object.fromEntries(new URLSearchParams(String(m.calls[0]!.init.body)))).toEqual({
      grant_type: "authorization_code", code: "c", redirect_uri: "https://app.test/cb", code_verifier: "v", client_id: "rhc_1", client_secret: "sec",
    });
    await oauth.refreshToken({ clientId: "rhc_1", refreshToken: "rhr_y", fetch: m.fetch });
    expect(Object.fromEntries(new URLSearchParams(String(m.calls[1]!.init.body)))).toEqual({ grant_type: "refresh_token", refresh_token: "rhr_y", client_id: "rhc_1" });
  });

  it("throws OAuthError on token errors", async () => {
    const m = mockFetch({ status: 400, body: { error: "invalid_grant", error_description: "code already used" } });
    const err = await oauth.exchangeCode({ clientId: "c", code: "x", redirectUri: "r", codeVerifier: "v", fetch: m.fetch }).catch((e) => e);
    expect(err).toBeInstanceOf(OAuthError);
    expect(err).toMatchObject({ error: "invalid_grant", status: 400 });
  });

  it("verifies id_tokens: iss, aud, nonce, signature", async () => {
    await expect(oauth.verifyIdToken(idToken({}), { clientId: "rhc_1", nonce: "n1", jwks })).resolves.toMatchObject({ sub: "42" });
    await expect(oauth.verifyIdToken(idToken({ aud: "rhc_2" }), { clientId: "rhc_1", jwks })).rejects.toThrow(/audience/);
    await expect(oauth.verifyIdToken(idToken({ iss: "restorehub.net" }), { clientId: "rhc_1", jwks })).rejects.toThrow(/issuer/);
    await expect(oauth.verifyIdToken(idToken({}), { clientId: "rhc_1", nonce: "other", jwks })).rejects.toThrow(/Nonce/);
    await expect(oauth.verifyIdToken(idToken({ exp: 1 }), { clientId: "rhc_1", jwks })).rejects.toThrow(VerificationError);
  });

  it("fetches the issuer JWKS when none is given", async () => {
    const m = mockFetch({ body: jwks });
    await oauth.verifyIdToken(idToken({}), { clientId: "rhc_1", fetch: m.fetch });
    expect(m.calls[0]!.url.toString()).toBe(oauth.JWKS_URL);
  });

  it("calls userinfo with the bearer token", async () => {
    const m = mockFetch({ body: { sub: "42", guilds: [] } }, { status: 401, body: { error: "invalid_token" } });
    await expect(oauth.userinfo("rha_x", { fetch: m.fetch })).resolves.toMatchObject({ sub: "42" });
    expect(new Headers(m.calls[0]!.init.headers).get("authorization")).toBe("Bearer rha_x");
    await expect(oauth.userinfo("bad", { fetch: m.fetch })).rejects.toBeInstanceOf(OAuthError);
  });
});
