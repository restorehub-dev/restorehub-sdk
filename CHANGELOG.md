# Changelog

All notable changes to this project are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses
[Semantic Versioning](https://semver.org/).

## [Unreleased]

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
