import { createHmac, timingSafeEqual } from "node:crypto";
import { VerificationError } from "./errors.js";
import type { WebhookEvent } from "./generated/types.js";

export const SIGNATURE_HEADER = "x-restorehub-signature";

/** Parse `t=<unix>,v1=<hex>[,v1=<hex>]`. */
export function parseSignatureHeader(header: string): { t: number; v1: string[] } {
  let t = NaN;
  const v1: string[] = [];
  for (const part of header.split(",")) {
    const i = part.indexOf("=");
    if (i < 0) continue;
    const k = part.slice(0, i).trim();
    const v = part.slice(i + 1).trim();
    if (k === "t") t = Number(v);
    else if (k === "v1") v1.push(v);
  }
  return { t, v1 };
}

/** Compute the `X-RestoreHub-Signature` value for a body (handy in tests and local tools). */
export function signWebhook(rawBody: string | Uint8Array, secret: string, timestamp = Math.floor(Date.now() / 1000)): string {
  return `t=${timestamp},v1=${hmac(secret, timestamp, rawBody)}`;
}

function hmac(secret: string, t: number, rawBody: string | Uint8Array): string {
  return createHmac("sha256", secret).update(`${t}.`).update(rawBody).digest("hex");
}

/**
 * Verify a signed Restore Hub webhook and return the parsed event.
 * Pass the **raw** request body (before JSON parsing). Throws `VerificationError` on failure.
 *
 * @param toleranceSec max age of `t`, in seconds (default 300). Use 0 to skip the age check.
 */
export function verifyWebhook<E = WebhookEvent>(
  rawBody: string | Uint8Array,
  header: string | null | undefined,
  secret: string,
  toleranceSec = 300,
): E {
  if (!secret) throw new VerificationError("Missing webhook secret");
  if (!header) throw new VerificationError("Missing X-RestoreHub-Signature header");
  const { t, v1 } = parseSignatureHeader(header);
  if (!Number.isFinite(t) || !v1.length) throw new VerificationError("Malformed X-RestoreHub-Signature header");
  if (toleranceSec > 0 && Math.abs(Date.now() / 1000 - t) > toleranceSec) {
    throw new VerificationError(`Signature timestamp outside the ${toleranceSec}s tolerance`);
  }
  const expected = Buffer.from(hmac(secret, t, rawBody), "utf8");
  const ok = v1.some((sig) => {
    const got = Buffer.from(sig, "utf8");
    return got.length === expected.length && timingSafeEqual(got, expected);
  });
  if (!ok) throw new VerificationError("Signature mismatch");
  const text = typeof rawBody === "string" ? rawBody : Buffer.from(rawBody).toString("utf8");
  try {
    return JSON.parse(text) as E;
  } catch {
    throw new VerificationError("Body is not valid JSON");
  }
}
