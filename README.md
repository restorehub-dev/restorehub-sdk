# @restorehub/sdk

[![CI](https://github.com/restorehub-dev/restorehub-sdk/actions/workflows/ci.yml/badge.svg)](https://github.com/restorehub-dev/restorehub-sdk/actions/workflows/ci.yml)
[![npm](https://img.shields.io/npm/v/@restorehub/sdk.svg)](https://www.npmjs.com/package/@restorehub/sdk)
[![types](https://img.shields.io/npm/types/@restorehub/sdk.svg)](https://www.npmjs.com/package/@restorehub/sdk)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

Official TypeScript client for the [Restore Hub](https://restorehub.net) API.
Zero runtime dependencies, ESM + CommonJS, full types for all 182 operations.

- Typed resource namespaces generated from the [OpenAPI spec](https://github.com/restorehub-dev/restorehub-openapi)
- Async iterators over every paginated list (cursor and page styles)
- Retries on 429 (honoring `Retry-After`) and on 5xx/network errors for safe methods
- Typed errors that mirror the API's error envelope, including `PlanError`
- `verifyWebhook()` for `X-RestoreHub-Signature` and `verifyWidgetToken()` for widget JWTs
- `oauth` helpers for Login with Restore Hub (PKCE, code exchange, id_token verification)

Requires Node.js 20 or newer.

## Login with Restore Hub (OIDC)

The main way to add Restore Hub to your app. Restore Hub is a standard OpenID Connect provider:

- Issuer `https://api.restorehub.net/api/oauth2`, discovery at `https://api.restorehub.net/.well-known/openid-configuration`
- Authorization code + PKCE (S256), refresh tokens with `offline_access`
- Scopes `openid profile email guilds offline_access`
- Each OAuth client (`rhc_...`) is bound to one Restore Hub server. Signing in verifies the member on that
  server, and `sub` is their Discord user id.

Any OIDC library works (Auth.js, openid-client, Passport). Or use the built-in helpers:

```ts
import { oauth } from "@restorehub/sdk";

// 1. Redirect to Restore Hub. Keep codeVerifier, state and nonce (e.g. in an httpOnly cookie).
const { url, codeVerifier, state, nonce } = oauth.createAuthorizationUrl({
  clientId: "rhc_...",
  redirectUri: "https://app.example.com/callback",
  scope: "openid profile email guilds",
});

// 2. On the callback, check `state`, then exchange the code.
const tokens = await oauth.exchangeCode({
  clientId: "rhc_...",
  clientSecret: process.env.RESTOREHUB_CLIENT_SECRET, // omit for public clients
  code, redirectUri: "https://app.example.com/callback", codeVerifier,
});

// 3. Verify the id_token (RS256 via JWKS, iss, aud, exp, nonce).
const claims = await oauth.verifyIdToken(tokens.id_token, { clientId: "rhc_...", nonce });
claims.sub;                 // Discord user id
claims.restorehub_server_id;

// Fresh claims (including `guilds` with that scope), and refresh with offline_access:
const info = await oauth.userinfo(tokens.access_token);
const next = await oauth.refreshToken({ clientId: "rhc_...", clientSecret, refreshToken: tokens.refresh_token! });
```

Token endpoint errors throw `OAuthError` (`error`, `errorDescription`, `status`). A bad id_token throws `VerificationError`.

## Install

```bash
npm install @restorehub/sdk
```

## Quick start

```ts
import { RestoreHub } from "@restorehub/sdk";

const rh = new RestoreHub({ apiKey: process.env.RESTOREHUB_API_KEY }); // rh_...

const me = await rh.apiKeys.me();               // scopes, plan, writesAllowed
const { data: server } = await rh.servers.get({ id: "srv_123" });

for await (const member of rh.members.listAll({ id: "srv_123" })) {
  console.log(member.username);
}
```

CommonJS works too: `const { RestoreHub } = require("@restorehub/sdk");`

### Calling convention

Every method takes `(params, body?, options?)`:

- `params`: path and query parameters, named as in the spec (`id`, `memberId`, `limit`, ...)
- `body`: the JSON request body, when the operation has one
- `options`: `{ query, headers, signal, timeout, maxRetries }` per request

```ts
await rh.backups.create({ id: serverId }, { name: "before-migration" });
await rh.backups.restore({ id: serverId, backupId }, { /* restore options */ });
await rh.widget.updateConfig({ id: serverId, dryRun: "1" }, { isEnabled: true, allowedOrigins: ["https://example.com"], buttonText: "Verify", buttonColor: "#5865F2", buttonTextColor: "#ffffff" });
await rh.audit.list({ limit: 50 }, { query: { actor: "user" } });
```

Anything else: `rh.request({ method: "GET", path: "/api/v1/servers" })`.

### Namespaces

`account`, `ads`, `alerts`, `analytics`, `apiKeys`, `audit`, `backups`, `billing`, `blacklist`, `bots`,
`discord`, `domains`, `firewall`, `jobs`, `marketplace`, `members`, `oauth`, `oauthClients`, `panels`,
`public`, `serverConfig`, `servers`, `teams`, `templates`, `upload`, `webhooks`, `whitelist`, `widget`.

The generated table `operations` maps each method (e.g. `"members.pull"`) to its HTTP method, path and scope.

## Pagination

Every list operation with `page` or `cursor` gets an `...All` iterator that fetches pages lazily:

```ts
for await (const entry of rh.audit.listAll({ limit: 100 })) { /* ... */ }
for await (const pull of rh.members.listPullsAll({ id: serverId, source: "widget" })) { /* ... */ }
```

Pages are fetched one at a time, never in parallel, so the rate limiter stays happy.

## Errors

```ts
import { PlanError, PermissionDeniedError, RateLimitError, APIError } from "@restorehub/sdk";

try {
  await rh.servers.create({}, { guildId: "123" } as any);
} catch (err) {
  if (err instanceof PlanError) {
    console.log(err.code, err.plan, err.requiredPlan, err.upgradeUrl, err.limit); // MAX_SERVERS_REACHED ...
  } else if (err instanceof PermissionDeniedError) {
    console.log("key is missing scope", err.requiredScope);
  } else if (err instanceof APIError) {
    console.log(err.status, err.message, err.details);
  }
}
```

| Class | When |
| --- | --- |
| `BadRequestError` | 400, validation (`details.issues`) |
| `AuthenticationError` | 401 |
| `PermissionDeniedError` | 403 missing scope or not yours (`requiredScope`) |
| `NotFoundError` | 404 |
| `ConflictError` | 409 |
| `PlanError` | 403/429 plan, limit, rate-limit or cooldown gate (`code`, `plan`, `requiredPlan`, `upgradeUrl`, `limit`, `retryAfter`) |
| `RateLimitError` | 429 without a plan body (`retryAfter`) |
| `InternalServerError` | 5xx |
| `APIConnectionError` / `APITimeoutError` | no response |
| `ResponseParseError` | 2xx whose body is not JSON, e.g. a proxy page (`status`, `body`: first 500 chars) |
| `AuthMissingError` | no API key configured |
| `VerificationError` | webhook or widget token failed verification |

All extend `RestoreHubError`.

### Retries

- **429**: retried up to `maxRetries` (default 3), sleeping for `Retry-After`. If the server asks for longer than
  `maxRetryAfter` (default 5 s) the error is thrown instead. Plan gates (`PLAN_READ_ONLY`, `FEATURE_NOT_AVAILABLE`,
  `MAX_*_REACHED`) are never retried.
- **5xx, 408, network errors**: retried with exponential backoff. This includes writes: every `POST`/`PUT`/`PATCH`/`DELETE`
  sends an `Idempotency-Key` header (a random UUID, the same on every retry of that call), and the API replays the
  stored response for a repeated key for 24 h instead of applying the write twice. Pass your own key with
  `{ idempotencyKey }` to make a write safe across process restarts. Set `retryWrites: false` on the client to only
  retry `GET`.

### Per-call options

Every method takes a last `options` argument that overrides the client for that call:

```ts
await rh.backups.create({ id }, { name: "nightly" }, {
  maxRetries: 2, timeout: 10_000, signal, maxRetryAfter: 5, idempotencyKey: `nightly-${date}`,
});
```

### Calling while a user waits

On a request path (a page load, a login, a button click), fail fast instead of retrying. `interactive: true`
means `maxRetries: 0` and `timeout: 10_000` (explicit values still win). Set it per call, or on a client you
only use for request paths:

```ts
const m = await rh.members.checkMembership({ discordUserId, guildId }, { interactive: true });
// m.inGuild / m.matched are null when they could not be determined; if m.needsReconsent, send the user to m.reconsentUrl

const fast = new RestoreHub({ interactive: true });
```

Safe to call while a user waits (fast reads, one round trip):

- `widget.verifyToken` (public), `verifyWidgetToken()` (local, no API call after the JWKS is cached)
- `members.checkMembership` for a single user, with `interactive: true` (Discord rate limits surface as a 429 instead of a wait)
- `widget.accessToken`, `widget.refreshToken`, `widget.getConfig`
- `apiKeys.me`, `servers.get`, `members.get`, `jobs.get`

Not for request paths: batch membership checks (`checkMembershipBatch`, up to 100 users, 3 at a time), pulls, mass
actions, backups and restores, and the `...All` iterators. Run those in a background job.

### Membership checks: single or batch

`checkMembership` takes exactly one of `token`, `discordUserId` or `discordUserIds`, and its return type follows
the body. `widget.checkMembership` still works as a deprecated alias:

```ts
const one = await rh.members.checkMembership({ token, guildId, roleIds });       // MembershipResult
const many = await rh.members.checkMembershipBatch({ discordUserIds: ids, guildId }); // MembershipBatchResult
for (const r of many.results) if ("code" in r) console.warn(r.discordUserId, r.code); // MembershipBatchItemError
```

## Webhooks

```ts
import express from "express";
import { verifyWebhook, VerificationError, type WebhookEvent } from "@restorehub/sdk";

app.post("/webhooks/restorehub", express.raw({ type: "application/json" }), (req, res) => {
  let event: WebhookEvent;
  try {
    event = verifyWebhook(req.body, req.get("X-RestoreHub-Signature"), process.env.RESTOREHUB_WEBHOOK_SECRET!, 300);
  } catch (e) {
    return res.sendStatus(400);
  }
  if (event.type === "member.verified") console.log(event.data.discordUserId);
  res.sendStatus(204); // de-duplicate on event.id: deliveries can repeat
});
```

`verifyWebhook(rawBody, header, secret, toleranceSec = 300)` checks the HMAC in constant time and the timestamp age,
then returns the parsed event. Get a secret with `await rh.webhooks.rotateSecret(serverId)`. `signWebhook()` builds
a valid header for tests.

## Widget tokens (deprecated)

The widget is deprecated. New integrations should use [Login with Restore Hub](#login-with-restore-hub-oidc) and `oauth.verifyIdToken()`. For existing widget integrations, check the JWT on your server:

```ts
import { verifyWidgetToken } from "@restorehub/sdk";

const claims = await verifyWidgetToken(token, { serverId: "srv_123" }); // RS256 via the public JWKS (cached 10 min)
console.log(claims.sub); // Discord user id
```

`claims.emailVerified` is the email-verified flag: the `emv` claim, or the deprecated `ev` alias for older tokens.

Or ask the API, which also returns the user's profile and the auto-pull outcome:

```ts
const r = await rh.widget.verifyToken({}, { token, include: ["guilds"] });
if (r.valid) console.log(r.user.id, r.user.emailVerified); // r.user: VerifiedWidgetUser
```

An invalid or expired token throws `AuthenticationError` (401).

## Public operations (no API key)

`new RestoreHub()` without a key works for operations with no security requirement in the spec. Only operations
that need auth throw `AuthMissingError`, and only when called. Public operations:

- `public.openapi`, `public.listTemplates`, `public.getTemplate`
- `widget.jwks`, `widget.verifyToken`, `widget.accessToken`, `widget.refreshToken`
- `oauth.discovery`, `oauth.jwks`, `oauth.authorize`, `oauth.token`, `oauth.userinfo`, `oauth.revoke` (OAuth2/OIDC; these use their own client or bearer credentials)

Each method's doc comment says "Public: no API key needed." when it is one; `operations[id].public` is the source of truth.

## Configuration

```ts
new RestoreHub({
  apiKey: "rh_...",                         // default: process.env.RESTOREHUB_API_KEY; null = no key, no env fallback
  baseUrl: "https://api.restorehub.net",    // default
  maxRetries: 3,
  timeout: 30_000,
  maxRetryAfter: 5,                         // seconds; a longer Retry-After throws instead of sleeping
  interactive: false,                       // true: maxRetries 0, timeout 10s (see "Calling while a user waits")
  retryWrites: true,                        // retry writes (with Idempotency-Key) on 5xx/network errors
  fetch: customFetch,
  headers: { "X-Trace": "..." },
});
```

`fetch` is called as `fetch(url, init)` with `url` the full request URL as a **string** and `init` holding
`method`, `headers`, `body` and `signal`. It must return a standard `Response`. Use it for proxies, tracing or tests:

```ts
const rh = new RestoreHub({
  fetch: (url, init) => { console.log(init?.method, url); return fetch(url, init); },
});
```

Pass `apiKey: null` to ignore `RESTOREHUB_API_KEY` (e.g. a public-only client in code that shares an environment
with a keyed one); private operations then throw `AuthMissingError`.

## Development

```bash
npm ci
npm run codegen   # regenerate src/generated from openapi.json (copy the latest from restorehub-openapi first)
npm run lint && npm run typecheck && npm test && npm run build
```

`src/generated/` is committed. CI fails if it is stale (`npm run codegen:check`).

## License

MIT © Restore Hub. See [LICENSE](LICENSE).
