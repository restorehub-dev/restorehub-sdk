# Changelog

All notable changes to this project are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses
[Semantic Versioning](https://semver.org/).

## [Unreleased]

## [1.3.0] - 2026-12-10

### Added

- `oauth` helpers for "Login with Restore Hub" (OIDC, issuer `https://api.restorehub.net/api/oauth2`):
  `oauth.createAuthorizationUrl()` (PKCE S256, state, nonce), `oauth.exchangeCode()`, `oauth.refreshToken()`,
  `oauth.verifyIdToken()` (RS256 via the issuer JWKS, checks `iss`, `aud`, `exp`, `nonce`) and `oauth.userinfo()`.
- `OAuthError` (`error`, `errorDescription`, `status`) for token and userinfo errors.
- Exported types `TokenResponse`, `IdTokenClaims`, `UserInfo`.
- `members.checkMembership(body)` and `members.checkMembershipBatch(body)` (POST `/api/v1/members/membership`).
- README leads with Login with Restore Hub.

### Deprecated

- The widget. `verifyWidgetToken()` and `widget.verifyToken()`: use `oauth.verifyIdToken()` / `oauth.userinfo()`.
  `widget.checkMembership()` / `widget.checkMembershipBatch()`: use `members.checkMembership()` / `members.checkMembershipBatch()`.

## [1.2.0] - 2026-12-10

### Added

- Codegen turns `oneOf`/`anyOf` on an object into real union variants. `WidgetCheckMembershipBody` is now
  `{ token } | { discordUserId } | { discordUserIds }` (other identifiers typed `?: never`) instead of `unknown`.
- `widget.checkMembership` overloads: a single-user body returns `MembershipResult`, a `discordUserIds` body returns
  `MembershipBatchResult`. New `widget.checkMembershipBatch(body, options?)`.
- `WidgetVerifyTokenResponse` is a union discriminated on `valid`; `valid: true` carries `user: VerifiedWidgetUser` (`id` required).
- Exported types `VerifiedWidgetUser`, `MembershipBatchResult`, `MembershipBatchItemError`, `MembershipCheckBody`,
  `MembershipBatchBody`, and the `WidgetResource` class.
- `ResponseParseError`, thrown when a 2xx response body is not JSON (`status`, `body` snippet, `headers`).
- `interactive: true` preset (client or per call): `maxRetries: 0`, `timeout: 10_000`.
- `apiKey: null` disables the `RESTOREHUB_API_KEY` fallback.
- `WidgetTokenClaims.ev` (deprecated alias of `emv`) and `emailVerified`, set by `verifyWidgetToken` from `emv ?? ev`.
- README: "Calling while a user waits", membership single/batch, the `fetch` option.

### Changed

- `maxRetryAfter` defaults to 5 s (was 60 s): a longer `Retry-After` throws `RateLimitError` instead of sleeping.
- A custom `fetch` now receives the URL as a string (was a `URL` object).
- A non-JSON 2xx body now throws `ResponseParseError` (was returned as a string).

## [1.1.0] - 2026-12-10

### Added

- `Idempotency-Key` header (random UUID, reused across retries; override with `idempotencyKey`) on every POST/PUT/PATCH/DELETE.
- `retryWrites` client option (default `true`): writes are now retried on 5xx, 408 and network errors.
- Per-call `maxRetryAfter` and `idempotencyKey` request options (alongside `maxRetries`, `timeout`, `signal`).
- `emv` (email verified) on `WidgetTokenClaims`.
- README section listing the operations that work without an API key.

### Changed

- `MembershipResult.inGuild` is `boolean | null` (null when membership could not be determined).

## [1.0.0] - 2026-12-10

### Added

- Initial public release.
