export { RestoreHub, WebhooksResource, WidgetResource, MembersResource, type MembershipCheckBody, type MembershipBatchBody } from "./client.js";
export { BaseClient, VERSION, DEFAULT_BASE_URL, type ClientOptions, type RequestOptions, type RawRequest } from "./core.js";
export * from "./errors.js";
export { verifyWebhook, signWebhook, parseSignatureHeader, SIGNATURE_HEADER } from "./webhooks.js";
export {
  verifyWidgetToken, WIDGET_JWKS_URL, WIDGET_JWT_AUDIENCE, WIDGET_JWT_ISSUER,
  type WidgetTokenClaims, type VerifyWidgetTokenOptions,
} from "./widget-token.js";
export { operations, type OperationId, type OperationInfo } from "./generated/operations.js";
export * from "./generated/types.js";
export * as oauth from "./oauth.js";
export {
  OAuthError,
  type TokenResponse, type IdTokenClaims, type UserInfo,
  type CreateAuthorizationUrlOptions, type ExchangeCodeOptions, type RefreshTokenOptions, type VerifyIdTokenOptions,
} from "./oauth.js";
