import { BaseClient, type ClientOptions, type RequestOptions } from "./core.js";
import type * as T from "./generated/types.js";
import * as R from "./generated/resources.js";
import { verifyWebhook } from "./webhooks.js";

/** Widget webhooks: secret rotation plus local signature checks. */
export class WebhooksResource {
  constructor(private readonly widget: R.WidgetResource) {}
  /** Rotate the widget webhook secret. Returns `{ data: { webhookSecret } }` once. Scope `widget:write`. */
  rotateSecret(serverId: string) {
    return this.widget.rotateWebhookSecret({ id: serverId });
  }
  /** Same as the top-level `verifyWebhook`. */
  verify = verifyWebhook;
}

/** `checkMembership` body for one user (`token` or `discordUserId`). */
export type MembershipCheckBody = Exclude<T.WidgetCheckMembershipBody, { discordUserIds: string[] }>;
/** `checkMembership` body for up to 100 users (`discordUserIds`). */
export type MembershipBatchBody = Extract<T.WidgetCheckMembershipBody, { discordUserIds: string[] }>;

/**
 * Widget operations. The widget is deprecated: use Login with Restore Hub (`oauth` helpers)
 * and `members.checkMembership`.
 */
export class WidgetResource extends R.WidgetResource {
  /** @deprecated The widget is deprecated. Use `oauth.verifyIdToken()` / `oauth.userinfo()` (Login with Restore Hub). */
  override verifyToken(params: T.WidgetVerifyTokenParams, body: T.WidgetVerifyTokenBody, options?: RequestOptions): Promise<T.WidgetVerifyTokenResponse> {
    return super.verifyToken(params, body, options);
  }

  /** @deprecated Use `members.checkMembership()` (POST /api/v1/members/membership). */
  override checkMembership(params: T.WidgetCheckMembershipParams, body: MembershipBatchBody, options?: RequestOptions): Promise<T.MembershipBatchResult>;
  /** @deprecated Use `members.checkMembership()` (POST /api/v1/members/membership). */
  override checkMembership(params: T.WidgetCheckMembershipParams, body: MembershipBatchBody, options?: RequestOptions): Promise<T.MembershipBatchResult>;
  override checkMembership(params: T.WidgetCheckMembershipParams, body: MembershipCheckBody, options?: RequestOptions): Promise<T.MembershipResult>;
  override checkMembership(params: T.WidgetCheckMembershipParams, body: T.WidgetCheckMembershipBody, options?: RequestOptions): Promise<T.WidgetCheckMembershipResponse>;
  override checkMembership(params: T.WidgetCheckMembershipParams = {}, body: T.WidgetCheckMembershipBody, options?: RequestOptions): Promise<T.WidgetCheckMembershipResponse> {
    return super.checkMembership(params, body, options);
  }

  /** @deprecated Use `members.checkMembershipBatch()`. */
  checkMembershipBatch(body: Omit<MembershipBatchBody, "token" | "discordUserId">, options?: RequestOptions): Promise<T.MembershipBatchResult> {
    return this.checkMembership({}, body as MembershipBatchBody, options);
  }
}

/** Members, plus `checkMembership` (POST /api/v1/members/membership, scope `members:read`). */
export class MembersResource extends R.MembersResource {
  /** Is this Discord user (or these up to 100 users) verified on, and in, your server? */
  checkMembership(body: MembershipBatchBody, options?: RequestOptions): Promise<T.MembershipBatchResult>;
  checkMembership(body: MembershipCheckBody, options?: RequestOptions): Promise<T.MembershipResult>;
  checkMembership(body: T.WidgetCheckMembershipBody, options?: RequestOptions): Promise<T.WidgetCheckMembershipResponse> {
    return (this.client as BaseClient).request({ method: "POST", path: "/api/v1/members/membership", body }, options) as Promise<T.WidgetCheckMembershipResponse>;
  }

  /** Check up to 100 users in one call. Returns `{ results }`; failed items carry `code`. */
  checkMembershipBatch(body: Omit<MembershipBatchBody, "token" | "discordUserId">, options?: RequestOptions): Promise<T.MembershipBatchResult> {
    return this.checkMembership(body as MembershipBatchBody, options);
  }
}

/**
 * Restore Hub API client.
 *
 * ```ts
 * const rh = new RestoreHub({ apiKey: process.env.RESTOREHUB_API_KEY });
 * for await (const s of rh.servers.listAll()) console.log(s.name);
 * ```
 */
export class RestoreHub extends BaseClient {
  readonly public = new R.PublicResource(this);
  readonly widget = new WidgetResource(this);
  readonly account = new R.AccountResource(this);
  readonly servers = new R.ServersResource(this);
  readonly analytics = new R.AnalyticsResource(this);
  readonly serverConfig = new R.ServerConfigResource(this);
  readonly members = new MembersResource(this);
  readonly jobs = new R.JobsResource(this);
  readonly bots = new R.BotsResource(this);
  readonly backups = new R.BackupsResource(this);
  readonly templates = new R.TemplatesResource(this);
  readonly panels = new R.PanelsResource(this);
  readonly alerts = new R.AlertsResource(this);
  readonly teams = new R.TeamsResource(this);
  readonly domains = new R.DomainsResource(this);
  readonly firewall = new R.FirewallResource(this);
  readonly whitelist = new R.WhitelistResource(this);
  readonly oauthClients = new R.OauthClientsResource(this);
  readonly oauth = new R.OauthResource(this);
  readonly billing = new R.BillingResource(this);
  readonly marketplace = new R.MarketplaceResource(this);
  readonly ads = new R.AdsResource(this);
  readonly audit = new R.AuditResource(this);
  readonly blacklist = new R.BlacklistResource(this);
  readonly discord = new R.DiscordResource(this);
  readonly upload = new R.UploadResource(this);
  readonly apiKeys = new R.ApiKeysResource(this);
  readonly webhooks = new WebhooksResource(this.widget);

  constructor(options: ClientOptions = {}) {
    super(options);
  }
}
