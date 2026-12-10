#!/usr/bin/env node
// Generates src/generated/*.ts from openapi.json. Run: npm run codegen
import { readFileSync, writeFileSync } from "node:fs";

const spec = JSON.parse(readFileSync(new URL("../openapi.json", import.meta.url), "utf8"));
const METHODS = ["get", "post", "put", "patch", "delete"];

const TAG_NS = {
  Public: "public", Widget: "widget", Account: "account", Servers: "servers", Analytics: "analytics",
  ServerConfig: "serverConfig", Members: "members", Bots: "bots", Backups: "backups", Templates: "templates",
  Panels: "panels", Alerts: "alerts", Teams: "teams", Domains: "domains", Firewall: "firewall",
  Whitelist: "whitelist", "OAuth Clients": "oauthClients", "OAuth Provider": "oauth", Billing: "billing",
  Marketplace: "marketplace", Ads: "ads", AuditLog: "audit", Blacklist: "blacklist", DiscordGlue: "discord",
  Upload: "upload", ApiKeys: "apiKeys",
};

// Hand-picked names where the path-derived one reads badly. Key: "METHOD path".
const OVERRIDES = {
  "GET /api/v1/openapi.json": "public.openapi",
  "GET /api/v1/public/templates": "public.listTemplates",
  "GET /api/v1/public/templates/{id}": "public.getTemplate",
  "GET /api/v1/.well-known/jwks.json": "widget.jwks",
  "GET /api/v1/servers/{id}/widget": "widget.getConfig",
  "PUT /api/v1/servers/{id}/widget": "widget.updateConfig",
  "POST /api/v1/servers/{id}/widget/webhook-secret": "widget.rotateWebhookSecret",
  "GET /api/v1/servers/{id}/widget/domain-connect-url": "widget.domainConnectUrl",
  "GET /api/v1/servers/{id}/pulls": "members.listPulls",
  "POST /api/v1/servers/{id}/pull": "members.pullAll",
  "GET /api/v1/pulls/{id}": "members.getPull",
  "POST /api/v1/servers/{id}/members/{memberId}/pull": "members.pull",
  "GET /api/v1/servers/{id}/members/{memberId}/reconsent-url": "members.reconsentUrl",
  "POST /api/v1/servers/{id}/mass-verify": "members.massVerify",
  "POST /api/v1/servers/{id}/massdm": "members.massDm",
  "GET /api/v1/jobs/{jobId}": "jobs.get",
  "GET /api/v1/jobs": "jobs.list",
  "GET /api/v1/audit-log": "audit.list",
  "GET /api/v1/servers/{id}/audit-log": "audit.listForServer",
  "GET /api/v1/overview": "analytics.overview",
  "GET /api/v1/servers/{id}/analytics": "analytics.server",
  "GET /api/v1/servers/{id}/backup-schedule": "backups.listSchedules",
  "POST /api/v1/servers/{id}/backup-schedule": "backups.createSchedule",
  "PUT /api/v1/servers/{id}/backup-schedule/{scheduleId}": "backups.updateSchedule",
  "DELETE /api/v1/servers/{id}/backup-schedule/{scheduleId}": "backups.deleteSchedule",
  "POST /api/v1/servers/{id}/apply-template": "templates.apply",
  "POST /api/v1/templates/from-backup": "templates.createFromBackup",
  "POST /api/v1/servers/{id}/team/invite": "teams.invite",
  "POST /api/v1/servers/{id}/team/accept": "teams.accept",
  "POST /api/v1/servers/{id}/team/transfer": "teams.transferOwnership",
  "GET /api/v1/servers/{id}/blacklist": "blacklist.listForServer",
  "POST /api/v1/servers/{id}/blacklist": "blacklist.addToServer",
  "DELETE /api/v1/servers/{id}/blacklist/{blacklistId}": "blacklist.removeFromServer",
  "POST /api/v1/blacklist": "blacklist.add",
  "DELETE /api/v1/blacklist/{id}": "blacklist.remove",
  "POST /api/v1/servers/{id}/members/{memberId}/blacklist": "members.blacklist",
  "GET /api/v1/servers/{id}/discord-channels": "discord.channels",
  "GET /api/v1/servers/{id}/discord-roles": "discord.roles",
  "GET /api/v1/discord/guilds": "discord.guilds",
  "GET /api/v1/pull/roles": "discord.pullRoles",
  "GET /api/v1/pull/target-servers": "discord.pullTargetServers",
  "GET /api/v1/api-keys/me": "apiKeys.me",
  "POST /api/v1/servers/{id}/refresh-discord": "servers.refreshDiscord",
  "GET /api/oauth2/.well-known/openid-configuration": "oauth.discovery",
  "GET /api/oauth2/.well-known/jwks.json": "oauth.jwks",
  "PUT /api/v1/servers/{id}/verify-variants/reorder": "serverConfig.reorderVerifyVariants",
  "DELETE /api/v1/servers/{id}/passwords": "serverConfig.deletePasswords",
  "GET /api/v1/marketplace/listings/mine": "marketplace.listMyListings",
  "GET /api/v1/marketplace/payouts/summary": "marketplace.payoutSummary",
  "POST /api/v1/account/discord/unlink": "account.unlinkDiscord",
  "POST /api/v1/account/discord/relink": "account.relinkDiscord",
  "POST /api/v1/account/verified-emails/verify": "account.verifyEmail",
  "POST /api/v1/upload": "upload.create",
  "POST /api/v1/widget/membership": "widget.checkMembership",
  "POST /api/v1/marketplace/listings/{id}/reviews": "marketplace.createReview",
  "POST /api/v1/account/transfer": "account.transfer",
  "POST /api/v1/servers/{id}/passwords": "serverConfig.createPasswords",
  "GET /api/v1/servers/{id}/domain": "domains.get",
  "GET /api/v1/servers/{id}/whitelist": "whitelist.list",
  "GET /api/v1/blacklist": "blacklist.list",
  "POST /api/v1/ads/campaigns/{id}/pause": "ads.pauseCampaign",
  "POST /api/v1/ads/campaigns/{id}/resume": "ads.resumeCampaign",
  "GET /api/oauth2/authorize": "oauth.authorize",
  "GET /api/oauth2/userinfo": "oauth.userinfo",
};

// Segments that only repeat the namespace and add nothing to a method name.
const NS_WORDS = {
  servers: ["servers"], members: ["members"], backups: ["backups"], templates: ["templates"],
  panels: ["panels"], alerts: ["alerts"], teams: ["team"], domains: ["domain"], firewall: ["firewall"],
  whitelist: ["whitelist"], oauthClients: ["oauth-clients"], oauth: ["api", "oauth2"], billing: ["billing"],
  marketplace: ["marketplace"], ads: ["ads"], bots: ["bots"], apiKeys: ["api-keys"], account: ["account"],
  widget: ["widget"], serverConfig: [], blacklist: ["blacklist"],
};

const pascal = (s) => s.split(/[^a-zA-Z0-9]+/).filter(Boolean).map((w) => w[0].toUpperCase() + w.slice(1)).join("");
const camel = (s) => { const p = pascal(s); return p[0].toLowerCase() + p.slice(1); };

const singular = (w) => w.replace(/ies$/, "y").replace(/(?<!s)s$/, "");
const plural = (w) => /s$/.test(w) && !/ss$/.test(w);

function autoName(ns, method, path) {
  let segs = path.replace(/^\/api\/v1\//, "").split("/").filter(Boolean);
  if (segs[0] === "servers" && segs[1] === "{id}" && segs.length > 2) segs = segs.slice(2);
  const lastIsParam = segs.at(-1)?.startsWith("{");
  let words = segs.filter((s) => !s.startsWith("{") && !(NS_WORDS[ns] ?? []).includes(s));
  // Only the last word may stay plural: listGuildRoles, getCampaignAudience.
  words = words.map((w, i) => (i < words.length - 1 ? singular(w) : w));
  const last = words.at(-1);
  if (method === "get") {
    if (lastIsParam) return camel(["get", ...words.slice(0, -1), last && singular(last)].filter(Boolean).join("-"));
    return camel([(last ? plural(last) : plural(ns)) ? "list" : "get", ...words].join("-"));
  }
  if (method === "post" && !lastIsParam && last) {
    // POST /x/{id}/pause, /billing/cancel: the action segment is the verb.
    if (!plural(last)) return camel(segs.at(-2)?.startsWith("{") ? last : words.join("-"));
    return camel(["create", ...words.slice(0, -1), singular(last)].join("-"));
  }
  const verb = { post: "create", put: "update", patch: "update", delete: "delete" }[method];
  if (lastIsParam && last) words[words.length - 1] = singular(last);
  return camel([verb, ...words].join("-"));
}

// ---- JSON schema -> TypeScript ----
// Component names that would clash with the SDK's error classes.
const RENAME = { Error: "ErrorResponse", PlanError: "PlanErrorBody" };
const refName = (ref) => { const n = ref.split("/").at(-1); return RENAME[n] ?? n; };
function tsType(s, indent = "") {
  if (!s || typeof s !== "object") return "unknown";
  if (s.$ref) return refName(s.$ref);
  if (s.const !== undefined) return JSON.stringify(s.const);
  if (s.enum) return s.enum.map((v) => JSON.stringify(v)).join(" | ");
  if ((s.oneOf || s.anyOf) && s.properties) {
    // Base object plus variants that only add properties/required (e.g. "exactly one of token | id | ids"):
    // emit one full object per variant. For oneOf, keys another variant requires become `?: never`.
    const { oneOf, anyOf, ...base } = s;
    const vs = oneOf ?? anyOf;
    const allReq = vs.flatMap((v) => v.required ?? []);
    return vs.map((v) => {
      const req = [...(base.required ?? []), ...(v.required ?? [])];
      return tsType({ ...base, properties: { ...base.properties, ...v.properties }, required: req, "x-never": oneOf ? allReq.filter((k) => !req.includes(k)) : [] }, indent);
    }).join(" | ");
  }
  if (s.oneOf || s.anyOf) return (s.oneOf ?? s.anyOf).map((x) => tsType(x, indent)).join(" | ");
  if (s.allOf) return s.allOf.map((x) => tsType(x, indent)).join(" & ");
  const types = Array.isArray(s.type) ? s.type : [s.type ?? (s.properties ? "object" : s.items ? "array" : undefined)];
  const out = types.map((t) => {
    switch (t) {
      case "string": return "string";
      case "integer": case "number": return "number";
      case "boolean": return "boolean";
      case "null": return "null";
      case "array": return `Array<${tsType(s.items, indent)}>`;
      case "object": return objType(s, indent);
      default: return "unknown";
    }
  });
  if (s.nullable) out.push("null");
  return [...new Set(out)].join(" | ");
}
function objType(s, indent) {
  const props = s.properties ?? {};
  const keys = Object.keys(props);
  if (!keys.length) return "JsonObject";
  const req = new Set(s.required ?? []);
  const inner = indent + "  ";
  const never = new Set(s["x-never"] ?? []);
  const lines = keys.map((k) => {
    const p = props[k];
    if (never.has(k)) return `${inner}${k}?: never;`;
    const doc = p.description ? `${inner}/** ${String(p.description).replace(/\*\//g, "*\\/").replace(/\n+/g, " ")} */\n` : "";
    return `${doc}${inner}${/^[A-Za-z_$][\w$]*$/.test(k) ? k : JSON.stringify(k)}${req.has(k) ? "" : "?"}: ${tsType(p, inner)};`;
  });
  if (s.additionalProperties) lines.push(`${inner}[key: string]: unknown;`);
  return `{\n${lines.join("\n")}\n${indent}}`;
}
const isRich = (s) => s && (s.$ref || (s.properties && Object.keys(s.properties).length) || s.items || s.oneOf || s.anyOf);

// ---- collect operations ----
const ops = [];
const seen = new Set();
for (const [path, item] of Object.entries(spec.paths)) {
  for (const m of METHODS) {
    const op = item[m];
    if (!op) continue;
    const key = `${m.toUpperCase()} ${path}`;
    const ns0 = TAG_NS[op.tags?.[0]] ?? "misc";
    let full = OVERRIDES[key] ?? `${ns0}.${autoName(ns0, m, path)}`;
    if (seen.has(full)) throw new Error(`duplicate method name ${full} for ${key}; add an override`);
    seen.add(full);
    const [ns, name] = full.split(".");
    const params = (op.parameters ?? []).filter((p) => p.in === "path" || p.in === "query");
    const content = op.requestBody?.content ?? {};
    const bodySchema = content["application/json"]?.schema ?? content["application/x-www-form-urlencoded"]?.schema ?? content["multipart/form-data"]?.schema;
    const resp = Object.entries(op.responses ?? {}).find(([c]) => /^2/.test(c))?.[1];
    const respSchema = resp && Object.values(resp.content ?? {})[0]?.schema;
    const scope = op["x-scopes"]?.[0] ?? (op.description ?? "").match(/Required scope:\s*`([^`]+)`/i)?.[1] ?? null;
    ops.push({
      key, ns, name, method: m.toUpperCase(), path, op, params, bodySchema,
      bodyRequired: !!op.requestBody?.required, bodyType: Object.keys(content)[0] ?? null,
      respSchema, scope, public: Array.isArray(op.security) && op.security.length === 0,
      paginate: params.some((p) => p.name === "cursor") ? "cursor" : params.some((p) => p.name === "page") ? "page" : null,
    });
  }
}

// ---- emit ----
const T = pascal;
let types = `// GENERATED by scripts/codegen.mjs from openapi.json. Do not edit by hand.\n/* eslint-disable */\n\n`;
types += `export type JsonObject = { [key: string]: any };\n\n`;
for (const [n, s] of Object.entries(spec.components?.schemas ?? {})) {
  types += `export type ${RENAME[n] ?? n} = ${tsType(s)};\n\n`;
}
const evNames = [];
for (const [ev, item] of Object.entries(spec.webhooks ?? {})) {
  const s = item.post?.requestBody?.content?.["application/json"]?.schema;
  if (!s) continue;
  const n = `${pascal(ev)}Event`;
  evNames.push([ev, n]);
  types += `/** Webhook \`${ev}\`: ${item.post.summary ?? ""} */\nexport type ${n} = ${tsType(s)};\n\n`;
}
types += `/** Every signed webhook event. Narrow on \`type\`. */\nexport type WebhookEvent = ${evNames.map(([, n]) => n).join(" | ") || "JsonObject"};\n\n`;
types += `export const WEBHOOK_EVENT_TYPES = ${JSON.stringify(evNames.map(([e]) => e))} as const;\n\n`;
for (const o of ops) {
  const base = T(o.ns) + T(o.name);
  o.types = { params: `${base}Params`, body: o.bodySchema ? `${base}Body` : null, resp: `${base}Response` };
  const props = o.params.map((p) => {
    const d = p.description ? `  /** ${p.description.replace(/\*\//g, "*\\/").replace(/\n+/g, " ")} */\n` : "";
    return `${d}  ${/^[A-Za-z_$][\w$]*$/.test(p.name) ? p.name : JSON.stringify(p.name)}${p.required || p.in === "path" ? "" : "?"}: ${tsType(p.schema, "  ")};`;
  });
  types += `/** Params for \`${o.ns}.${o.name}\` (${o.key}). */\nexport type ${o.types.params} = {\n${props.join("\n")}${props.length ? "\n" : ""}};\n\n`;
  if (o.bodySchema) types += `export type ${o.types.body} = ${tsType(o.bodySchema)};\n\n`;
  types += `export type ${o.types.resp} = ${isRich(o.respSchema) ? tsType(o.respSchema) : "JsonObject"};\n\n`;
}

let table = `// GENERATED by scripts/codegen.mjs from openapi.json. Do not edit by hand.\n\nexport interface OperationInfo {\n  method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";\n  path: string;\n  pathParams: readonly string[];\n  queryParams: readonly string[];\n  scope: string | null;\n  public: boolean;\n  bodyType: string | null;\n  paginate: "cursor" | "page" | null;\n}\n\nexport const operations = {\n`;
for (const o of ops) {
  table += `  ${JSON.stringify(`${o.ns}.${o.name}`)}: { method: "${o.method}", path: ${JSON.stringify(o.path)}, pathParams: ${JSON.stringify(o.params.filter((p) => p.in === "path").map((p) => p.name))}, queryParams: ${JSON.stringify(o.params.filter((p) => p.in === "query").map((p) => p.name))}, scope: ${JSON.stringify(o.scope)}, public: ${o.public}, bodyType: ${JSON.stringify(o.bodyType)}, paginate: ${JSON.stringify(o.paginate)} },\n`;
}
table += `} as const satisfies Record<string, OperationInfo>;\n\nexport type OperationId = keyof typeof operations;\n`;

const byNs = {};
for (const o of ops) (byNs[o.ns] ??= []).push(o);
let res = `// GENERATED by scripts/codegen.mjs from openapi.json. Do not edit by hand.\n/* eslint-disable */\nimport type * as T from "./types.js";\nimport type { Requester, RequestOptions } from "../core.js";\n\n`;
for (const [ns, list] of Object.entries(byNs)) {
  res += `export class ${T(ns)}Resource {\n  constructor(protected readonly client: Requester) {}\n`;
  for (const o of list) {
    const hasRequired = o.params.some((p) => p.in === "path" || p.required);
    const pArg = `params: T.${o.types.params}${hasRequired ? "" : " = {}"}`;
    const bArg = o.types.body ? `, body${o.bodyRequired ? "" : "?"}: T.${o.types.body}` : "";
    const doc = [o.op.summary, "", `\`${o.key}\``, o.scope ? `Scope: \`${o.scope}\`` : o.public ? "Public: no API key needed." : "Any valid API key."]
      .filter((x) => x !== undefined).map((l) => `   * ${l}`.trimEnd()).join("\n");
    res += `\n  /**\n${doc}\n   */\n  ${o.name}(${pArg}${bArg}, options?: RequestOptions): Promise<T.${o.types.resp}> {\n    return this.client.call(${JSON.stringify(`${o.ns}.${o.name}`)}, params, ${o.types.body ? "body" : "undefined"}, options) as Promise<T.${o.types.resp}>;\n  }\n`;
    if (o.paginate) {
      res += `\n  /** Iterate every item of \`${o.name}\`, fetching pages lazily (${o.paginate} pagination). */\n  ${o.name}All(${pArg.replace(" = {}", "")}${hasRequired ? "" : " = {}"}, options?: RequestOptions): AsyncIterable<any> {\n    return this.client.paginate(${JSON.stringify(`${o.ns}.${o.name}`)}, params, options);\n  }\n`;
    }
  }
  res += `}\n\n`;
}
res += `export const resourceClasses = {\n${Object.keys(byNs).map((ns) => `  ${ns}: ${T(ns)}Resource,`).join("\n")}\n} as const;\n`;

writeFileSync(new URL("../src/generated/types.ts", import.meta.url), types);
writeFileSync(new URL("../src/generated/operations.ts", import.meta.url), table);
writeFileSync(new URL("../src/generated/resources.ts", import.meta.url), res);
console.log(`codegen: ${ops.length} operations in ${Object.keys(byNs).length} namespaces`);
if (process.argv.includes("--list")) for (const o of ops) console.log(`${o.ns}.${o.name}`.padEnd(45), o.key);
