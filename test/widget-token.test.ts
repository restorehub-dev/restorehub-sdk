import { describe, expect, it } from "vitest";
import { generateKeyPairSync, sign } from "node:crypto";
import { verifyWidgetToken, VerificationError } from "../src/index.js";

const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const jwk = { ...publicKey.export({ format: "jwk" }), kid: "k1", alg: "RS256", use: "sig" };
const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");

function makeToken(claims: Record<string, unknown>, kid = "k1") {
  const now = Math.floor(Date.now() / 1000);
  const h = b64({ alg: "RS256", kid, typ: "JWT" });
  const p = b64({ sub: "123", sid: "srv", iss: "restorehub.net", aud: "restorehub:widget", iat: now, exp: now + 600, ...claims });
  return `${h}.${p}.${sign("RSA-SHA256", Buffer.from(`${h}.${p}`), privateKey).toString("base64url")}`;
}

describe("verifyWidgetToken", () => {
  const jwks = { keys: [jwk] };
  it("verifies a good token", async () => {
    await expect(verifyWidgetToken(makeToken({}), { jwks, serverId: "srv" })).resolves.toMatchObject({ sub: "123", sid: "srv" });
  });
  it("rejects expired, wrong audience, wrong server, unknown kid and tampering", async () => {
    await expect(verifyWidgetToken(makeToken({ exp: 1 }), { jwks })).rejects.toThrow(/expired/);
    await expect(verifyWidgetToken(makeToken({ aud: "x" }), { jwks })).rejects.toThrow(/audience/);
    await expect(verifyWidgetToken(makeToken({}), { jwks, serverId: "other" })).rejects.toThrow(/another server/);
    await expect(verifyWidgetToken(makeToken({}, "nope"), { jwks })).rejects.toThrow(VerificationError);
    const t = makeToken({}).split(".");
    t[1] = b64({ sub: "evil", iss: "restorehub.net", aud: "restorehub:widget", exp: 9e9 });
    await expect(verifyWidgetToken(t.join("."), { jwks })).rejects.toThrow(/signature/);
  });
  it("fetches the JWKS when none is given", async () => {
    const f = (async () => new Response(JSON.stringify(jwks))) as unknown as typeof fetch;
    await expect(verifyWidgetToken(makeToken({}), { fetch: f, jwksUrl: "https://example.test/jwks" })).resolves.toBeTruthy();
  });
  it("normalizes emailVerified from emv, falling back to deprecated ev", async () => {
    expect((await verifyWidgetToken(makeToken({ emv: true, ev: false }), { jwks })).emailVerified).toBe(true);
    expect((await verifyWidgetToken(makeToken({ ev: false }), { jwks })).emailVerified).toBe(false);
    expect((await verifyWidgetToken(makeToken({}), { jwks })).emailVerified).toBeUndefined();
  });
});
