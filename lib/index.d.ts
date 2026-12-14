import "@earendil-works/pi-ai";
import { GenerateOptions, LlmAdapter, LlmModelInfo, LlmResolvedModelInfo, Message, StreamChunk } from "@deepseek-ai/dsh-llm";
import { PiAiAdapterOptions } from "@deepseek-ai/dsh-llm-pi-ai";
import { Context } from "@deepseek-ai/cordis";
//#region src/auth.d.ts
/** File the desktop app writes its runtime auth context into. */
declare const MINIMAX_AUTH_FILENAME = "local-runtime.auth.json";
/** Directory holding it, relative to the user's home. */
declare const MINIMAX_DATA_DIR = ".minimax";
/** Region-specific gateways the desktop app ships with. */
declare const MINIMAX_GATEWAYS: {
  readonly cn: "https://agent.minimax.cn";
  readonly io: "https://agent.minimax.io";
  readonly com: "https://agent.minimaxi.com";
};
/** A gateway this plugin knows how to talk to. */
type MinimaxRegion = keyof typeof MINIMAX_GATEWAYS;
/** Every region, for a fallback sweep when the configured one fails. */
declare const MINIMAX_REGIONS: readonly MinimaxRegion[];
/**
 * Base URL for pi-ai's anthropic client on a region gateway.
 *
 * This must stop *before* the API version segment: the Anthropic SDK appends
 * `/v1/messages` itself, so a base ending in `/v1` produced the doubled path
 * `/mavis/api/v1/llm/v1/v1/messages`, which the gateway answers with
 * `503 direct_route_not_configured`. The correct request URL is therefore
 * `<this>/v1/messages`.
 */
declare function chatBaseUrl(region: MinimaxRegion): string;
/** Base URL of the authoritative model catalog on a region gateway. */
declare function catalogUrl(region: MinimaxRegion): string;
/** Default data directory, honouring the app's own override variables. */
declare function dataDir(env?: NodeJS.ProcessEnv): string;
/** Absolute path of the auth file this plugin reads. */
declare function authPath(env?: NodeJS.ProcessEnv): string;
/** The JWT claims this plugin acts on. */
interface TokenClaims {
  /** Expiry, seconds since the epoch. */
  exp: number;
  /** Account id the issuer embedded, when present. */
  userId?: string;
  /** Display name the issuer embedded, when present. */
  name?: string;
}
/** A decoded, still-valid-at-read-time credential. */
interface Credential {
  token: string;
  claims: TokenClaims;
  /** Milliseconds since the epoch, from the file's own `updatedAtMs`. */
  updatedAtMs?: number;
}
/** Why a credential could not be used, in a form the UI can render. */
type AuthFailure = {
  state: 'signed-out';
  reason: 'app-missing' | 'not-signed-in' | 'unreadable' | 'malformed';
} | {
  state: 'expired';
  expiresAtMs: number;
};
type AuthState = {
  state: 'signed-in';
  credential: Credential;
} | AuthFailure;
/**
 * Decode a JWT payload without verifying its signature.
 *
 * Only the expiry is trusted, and only to decide how loudly to warn: a token we
 * cannot parse is reported as malformed rather than silently accepted, and a
 * token that verifies as expired is reported as expired rather than sent. The
 * issuer remains the sole authority on both questions.
 */
declare function decodeClaims(token: string): TokenClaims | undefined;
/** Milliseconds until the token expires; negative once it has. */
declare function expiresInMs(claims: TokenClaims, now?: number): number;
/** How a remaining lifetime should be presented to the user. */
type ExpiryLevel = 'healthy' | 'expiring' | 'expired';
/** Classify a token's remaining lifetime for display. */
declare function expiryLevel(claims: TokenClaims, now?: number): ExpiryLevel;
/** Whole days left, rounded up so 1 hour reads as "1 day", not "0 days". */
declare function daysRemaining(claims: TokenClaims, now?: number): number;
/**
 * Parse the app's auth document into a state.
 *
 * Shared by the async and sync readers so the two can never disagree about what
 * counts as signed in.
 *
 * @param text - Raw file contents.
 * @param now - Clock, injected so expiry is testable.
 * @returns The usable credential, or why there is none.
 */
declare function parseAuthDocument(text: string, now?: number): AuthState;
/**
 * Read the desktop app's credential.
 *
 * Every failure mode is a state rather than an exception: a user who has not
 * installed or signed in yet is a normal condition the card renders, not an
 * error the host logs on every start.
 *
 * @param env - Environment used to locate the data directory.
 * @param now - Clock, injected so expiry is testable.
 * @returns The usable credential, or why there is none.
 */
declare function readCredential(env?: NodeJS.ProcessEnv, now?: number): Promise<AuthState>;
/**
 * The bearer token for the current request, or `undefined`.
 *
 * pi-ai's anthropic-messages client sends the resolved `apiKey` as `x-api-key`,
 * but MiniMax's gateway answers `{"code":401,"message":"token is required"}`
 * unless an `Authorization: Bearer` header is also present. That header has to
 * ride on the model descriptor ({@link Model.headers}), which is built inside
 * the provider's synchronous `getModels()` — hence the synchronous read here.
 * pi-ai calls `getModels()` once per operation, so the token is re-read per
 * request and a re-login takes effect without a restart.
 *
 * @param env - Environment used to locate the data directory.
 * @param now - Clock, injected so expiry is testable.
 * @returns The token, or `undefined` when there is no usable one.
 */
declare function bearerToken(env?: NodeJS.ProcessEnv, now?: number): string | undefined;
//#endregion
//#region src/catalog.d.ts
/**
 * The capability limits upstream declares for one model.
 *
 * Upstream publishes these per model since the 2026-12-03 catalog refresh, and
 * they are the numbers the gateway enforces: a request that carries more
 * attachments, or a larger inline image, than the model declares is refused.
 * The plugin's own image budget (20MiB, 2048px) is a *transport* limit; these
 * are the model's, and the smaller of the two is what a request may use.
 */
interface ModelCapabilities {
  /** How many attachments one request may carry. */
  maxAttachmentsCount?: number;
  /** The largest inline image, in bytes. */
  maxImageBytesInline?: number;
  /** The largest inline video, in bytes. */
  maxVideoBytesInline?: number;
  /** The largest request body, in bytes. */
  maxRequestBodyBytes?: number;
  /** Whether the model accepts files uploaded through the files API. */
  supportFilesApi?: boolean;
  /** Where a file is uploaded, when the files API is supported. */
  filesApiUploadEndpoint?: string;
  /**
   * How many images one request may carry.
   *
   * Upstream added this beside the attachment limits (the app's own catalog
   * declares 20 for the models it ships). It is a *per-request image ceiling*
   * and is not the same number as {@link maxAttachmentsCount}: an attachment
   * may be a video or a file, so the two limits apply to different things and
   * both are enforced.
   */
  maxImagesPerRequest?: number;
  /**
   * Whether the model accepts a JSON-object response format.
   *
   * Declared per model since the 3.1.23 app; the plugin reports it rather than
   * acting on it, because the host — not this plugin — decides the response
   * format a request asks for.
   */
  supportJsonObjectOutput?: boolean;
}
/**
 * The thinking request forms upstream declares for one model.
 *
 * The catalog lists the forms the desktop app itself offers, e.g.
 * `{"none-thinking": {"thinking": {"type": "disabled"}},
 *   "thinking": {"thinking": {"type": "adaptive"}}}`.
 *
 * The *adaptive* form is the one that matters here: it is what upstream now
 * asks for, and it is the form that carries a reasoning effort. The presence of
 * the disabled form is deliberately not treated as permission — the gateway
 * refuses it for a model whose `thinking_config.mode` is `forced_on`, which
 * upstream states separately and which the plugin honours.
 */
interface ThinkingVariants {
  /** Upstream accepts `thinking: {type: "adaptive"}`. */
  adaptive: boolean;
  /** Upstream lists a form that turns reasoning off. */
  noneThinking: boolean;
}
/**
 * The thinking modes upstream declares in `thinking_config.mode`.
 *
 * The app's own reader accepts exactly these four and drops the field for
 * anything else (measured in the 3.1.23 app on 2026-12-04), so a mode this
 * plugin does not know is read as "upstream said nothing" rather than guessed
 * at.
 *
 * - `switchable` — reasoning may be turned on and off.
 * - `forced_on` — reasoning is mandatory; a disabled form is refused.
 * - `forced_off` — reasoning must stay off; an enabled form is refused.
 * - `hidden` — no thinking control is offered at all, and reasoning follows
 *   the model's own `reasoning` flag at upstream's default effort.
 */
type ThinkingMode = 'switchable' | 'forced_on' | 'forced_off' | 'hidden';
/** One model as the upstream describes it. */
interface CatalogModel {
  id: string;
  name: string;
  contextWindow: number;
  maxOutputTokens?: number;
  /** Whether the model accepts tool definitions and emits `tool_use`. */
  toolCall: boolean;
  /** Whether the model emits reasoning blocks. */
  reasoning: boolean;
  /** Input modalities, e.g. `text`, `image`, `video`. */
  inputModalities: string[];
  /** Whether the model accepts images at all. */
  attachment: boolean;
  /** The capability limits upstream declares for this model. */
  capabilities?: ModelCapabilities;
  /** The thinking request forms upstream declares for this model. */
  variants?: ThinkingVariants;
  /** Upstream's default reasoning effort, when it names one. */
  defaultEffort?: string;
  /** Whether upstream marks this model as the one it recommends. */
  recommended?: boolean;
  /** Upstream's hint for each context window it offers, e.g. `higher_usage`. */
  contextWindowHints?: Record<string, string>;
  /**
   * Whether reasoning can be turned off for this model.
   *
   * Upstream states it per model in `thinking_config.mode`: a `switchable`
   * model accepts `thinking: {type: "disabled"}`, a `forced_on` model refuses
   * it with `400 ... requires adaptive thinking` (both measured against the live
   * gateway on 2026-11-10). Absent means upstream did not say, which is read as
   * "reasoning is mandatory".
   *
   * This is the derived, two-valued view kept for the models that only ever
   * said one of those two things; {@link thinkingMode} is the full answer and
   * is what the adapter decides on.
   */
  reasoningOptional?: boolean;
  /**
   * Upstream's own `thinking_config.mode`, when it names one this plugin knows.
   *
   * Read since the 3.1.23 app added `forced_off` and `hidden` to the two modes
   * that were there before: treating both as "reasoning is mandatory" would be
   * wrong in opposite directions, so the mode itself is carried.
   */
  thinkingMode?: ThinkingMode;
  /**
   * Upstream's `thinking_config.default_value`, when it says one.
   *
   * The app accepts only the *strings* `'true'` and `'false'` here and reads a
   * `switchable` model's default reasoning state from it, so anything else is
   * left unread rather than coerced.
   */
  thinkingDefault?: boolean;
  /**
   * The reasoning effort levels upstream declares (`effort_options`).
   *
   * Upstream publishes these per model since the 2026-12-03 catalog refresh,
   * e.g. `["default", "low", "medium", "high", "xhigh", "max"]`. They are
   * acted on: the adapter turns them into pi-ai's level map, so the host
   * offers exactly the levels the gateway declares and no others. The names
   * are kept as upstream spells them, so a level the plugin does not know can
   * still be recognised and passed through.
   */
  effortLevels?: string[];
  /** Upstream's own free-text hint for the model, when it sends one. */
  hint?: string;
  /**
   * Upstream's `options.reasoningSummary`, when it sends one.
   *
   * Reported, not applied: it describes how reasoning is summarised in the
   * answer, and pi-ai carries that on a per-request option the plugin's
   * profile does not reach.
   */
  reasoningSummary?: string;
}
/** Provider id registered with DSH, distinct from the upstream one. */
declare const MINIMAXCODE_PROVIDER_ID = "minimaxcode";
/**
 * Used when the catalog cannot be fetched, so the picker still offers the
 * models the desktop app is known to ship.
 *
 * Deliberately small and conservative: a fallback entry overstates nothing we
 * could not confirm. Last verified against the live catalog on 2026-12-03,
 * when upstream added `MiniMax-M4` — marked `advisor_recommended` — and kept
 * `MiniMax-M3` and `MiniMax-M3.1-Flash` beside it.
 *
 * The window is 1,000,000 rather than the 512,000 the upstream `limit` block
 * reports: 512k is the billing tier boundary, and the gateway itself was
 * measured serving 946,206 tokens before refusing ~1,050,000 with
 * `invalid params, context window exceeds limit (2013)`.
 *
 * The reasoning modes are the upstream ones measured on 2026-12-03: `M3` is
 * `switchable` and accepts `thinking: {type: "disabled"}`, while `M3.1-Flash`
 * and `M4` are `forced_on` and refuse it with
 * `400 ... requires adaptive thinking`. Encoding them here keeps the fallback
 * honest about what the gateway accepts even when no catalog could be fetched.
 *
 * `M4` declares a 400,000-token default window and the same 1,000,000 ceiling
 * as the others, and its effort levels are the six upstream names.
 */
declare const FALLBACK_MODELS: readonly CatalogModel[];
/** Where the currently served list came from. */
type CatalogSource = 'live' | 'fallback';
/**
 * Parse the upstream catalog document.
 *
 * Unknown providers are ignored rather than rejected: the endpoint serves every
 * provider the desktop app is configured for, and only MiniMax models belong in
 * this plugin's picker.
 *
 * @param document - Decoded response body.
 * @returns Models in upstream's order, or an empty list when none qualify.
 */
declare function parseCatalog(document: unknown): CatalogModel[];
/**
 * Holds the catalog and answers the picker's questions about it.
 *
 * Refreshes are explicit: the plugin refreshes at startup and on demand, and
 * keeps serving the last good snapshot while a refresh is in flight, so a
 * network blip never empties the model list.
 */
declare class MinimaxCatalog {
  #private;
  /** The models to serve right now. */
  current(): CatalogModel[];
  /** Provenance of {@link current}. */
  get source(): CatalogSource;
  /** When {@link current} was fetched, when it came from upstream. */
  get fetchedAtMs(): number | undefined;
  /** Why the last refresh failed, if one did. */
  get error(): string | undefined;
  /**
   * How long upstream says the served list may be kept, in seconds.
   *
   * Absent when the list is the built-in fallback or when upstream stated no
   * TTL; the caller then falls back to its own interval.
   */
  get ttlSeconds(): number | undefined;
  /**
   * Replace the served list, adopting upstream's own ordering.
   *
   * @returns Whether anything changed, so callers can skip a needless reload.
   */
  set(models: readonly CatalogModel[], source: CatalogSource, fetchedAtMs?: number, ttlSeconds?: number): boolean;
  /** Drop back to the built-in list, e.g. when the account signs out. */
  invalidate(): void;
  /**
   * Fetch the live catalog for a credential.
   *
   * Serialised through a single in-flight promise: a second caller joins the
   * first run rather than starting a duplicate request.
   *
   * @returns Whether the served list changed.
   */
  refresh(region: MinimaxRegion, credential: Credential, fetchImpl?: typeof fetch): Promise<boolean>;
  /** Identity the served catalog belongs to, if any. */
  get identity(): string | undefined;
}
//#endregion
//#region src/credits.d.ts
/** The desktop app's own OAuth client id. */
declare const MINIMAX_OAUTH_CLIENT_ID = "mcode-public";
/** Membership endpoint: carries the credit summary. */
declare const MEMBERSHIP_PATH = "/matrix/api/v1/commerce/get_membership_info";
/**
 * Reset-card list endpoint (open platform).
 *
 * A reset card is what lets an account whose window is spent start a fresh
 * one: the desktop app offers it as "Reset Now" once the subscription's
 * allowance is exhausted. The endpoint lives on the open-platform host and
 * takes the same OAuth bearer the usage summary takes — the open platform's
 * own plan key does not work here.
 */
declare const RESET_CARD_LIST_PATH = "/backend/account/reset_card/list";
/**
 * Rate-limit window endpoint the plugin used first.
 *
 * Kept as a fallback for an account whose open platform hands out no plan
 * key, since the documented path needs one.
 */
declare const REMAINS_PERCENT_PATH = "/backend/account/token_plan/remains_percent";
/**
 * The OAuth credential the account endpoints accept.
 *
 * `loginEpoch` is the app's own marker for the sign-in this credential belongs
 * to; it is read only to describe the record, never written back.
 */
interface OAuthCredential {
  /** The `mmoat_` bearer token. */
  token: string;
  /** The refresh token, when the app stored one. */
  refreshToken?: string;
  /** Expiry in milliseconds since the epoch, when known. */
  expiresAtMs?: number;
  /** The client the token was issued to. */
  clientId: string;
  /** Scopes the token carries. */
  scopes: string[];
  /** Audience the token was issued for. */
  audience: string;
  /** The app's login generation; the app only trusts a credential that matches its own. */
  generation?: number;
}
/**
 * Why the account data may be unavailable.
 *
 * `store-not-file` and `inconsistent` are the two states the 3.1.23 app's own
 * state file makes visible: a credential the app keeps somewhere this plugin
 * cannot read, and a credential file that no longer belongs to the app's
 * current sign-in.
 */
type OAuthState = {
  state: 'signed-in';
  credential: OAuthCredential;
} | {
  state: 'expired';
  credential: OAuthCredential;
} | {
  state: 'signed-out';
  reason: 'app-missing' | 'not-signed-in' | 'unreadable' | 'malformed' | 'store-not-file' | 'inconsistent';
};
/**
 * What the app's `auth-state.json` says about the credential beside it.
 *
 * The app added the file in 3.1.23 and trusts a stored credential only when the
 * two agree, so this is the app's own verdict on whether the credential file is
 * the one in use.
 */
interface DesktopAuthState {
  /** The app's own status word, e.g. `authenticated`, `refreshing`, `anonymous`. */
  status?: string;
  /** Where the app keeps the credential; `file` is the only kind it ships today. */
  storeKind?: string;
  /** The login generation the app currently considers current. */
  generation?: number;
  /** When the credential the state describes expires, in milliseconds. */
  expiresAtMs?: number;
  /** The build environment the sign-in belongs to. */
  buildEnv?: string;
  /** The region the sign-in belongs to. */
  region?: string;
  /** The client the sign-in belongs to. */
  clientId?: string;
}
/** Which record of a credential document to read, when the caller knows. */
interface OAuthRecordPreference {
  /** The client the record must have been issued to. */
  clientId?: string;
  /** The login generation the record must carry. */
  generation?: number;
}
/**
 * Parse the app's credential document.
 *
 * The record key is generated per install, so the record is found by value
 * rather than by a hard-coded name — and, where the caller knows more, by the
 * client and generation it belongs to. A file can hold more than one record
 * (an older sign-in beside a newer one), and reading the first one by position
 * is how a working machine ends up reporting someone else's token.
 *
 * @param text - Raw file contents.
 * @param now - Clock, injected so expiry is testable.
 * @param preferred - Which record to prefer, when the caller knows.
 * @returns The credential, or why there is none.
 */
declare function parseOAuthDocument(text: string, now?: number, preferred?: OAuthRecordPreference): OAuthState;
/**
 * Read the desktop app's OAuth credential.
 *
 * Every failure is a state, not an exception: an app that is not installed, or
 * not signed in, is a normal condition the UI renders rather than an error the
 * host logs on every request.
 */
declare function readOAuthCredential(region: MinimaxRegion, env?: NodeJS.ProcessEnv, now?: number, preferred?: OAuthRecordPreference): Promise<OAuthState>;
/**
 * Read the app's own sign-in state, when it keeps one.
 *
 * The file arrived in app 3.1.23; an older install has none, and its absence is
 * not a problem — the credential file alone is then the whole answer.
 *
 * @returns The state, or `undefined` when there is no readable state file.
 */
declare function readDesktopAuthState(region: MinimaxRegion, env?: NodeJS.ProcessEnv): Promise<DesktopAuthState | undefined>;
/**
 * Read the credential the account endpoints may be called with.
 *
 * This is a read and nothing else: an expired token stays expired, because
 * renewing it would mean writing a rotated pair back into a store the app now
 * validates against its own state file. What the app's state file adds is the
 * reason — a credential the app is not currently using, a store this plugin
 * cannot read, or a sign-in the app is in the middle of replacing — so the card
 * can say which of those it is instead of showing a bare expiry.
 *
 * @param region - Region whose credential file to read.
 * @param env - Environment used to locate the data directory.
 * @param now - Clock, injected so expiry is testable.
 * @returns The credential, or why there is none.
 */
declare function ensureOAuthCredential(region: MinimaxRegion, env?: NodeJS.ProcessEnv, now?: number): Promise<OAuthState>;
/** The credit balance the desktop app shows. */
interface CreditSummary {
  /** Remaining credits, free plus purchased. */
  total: number;
  /** Remaining purchased credits. */
  purchased: number;
  /** Remaining free (granted) credits. */
  free: number;
}
/**
 * The plan the account subscribes to.
 *
 * An account without one still reads a balance — it simply has no rolling
 * windows, which is what the limit readout used to report as missing. With a
 * plan the upstream names the tier and the day it ends, and both are worth
 * showing: the tier says what the account has, the day says how long it has.
 */
interface PlanSummary {
  /** The tier's name, as the upstream spells it ("Go"). */
  tier?: string;
  /** When the plan ends, in milliseconds since the epoch. */
  expiresAtMs?: number;
  /** Whether the upstream reports an active plan at all. */
  active: boolean;
  /** The upstream's numeric kind of plan. */
  planType?: number;
  /** Whether the plan renews by itself. */
  willRenewal?: boolean;
  /** Whether the account may move to another plan. */
  canUpgrade?: boolean;
  /** The plan the account would move to, when upstream names one. */
  nextPlanName?: string;
  /** What an upgrade would be, in the upstream's own words ("Month"). */
  upgradeAction?: string;
  /** Whether the account is a pro builder. */
  isProBuilder?: boolean;
  /** Whether the account has moved onto the credit pool. */
  migratedToOp?: boolean;
  /** The upstream's identifier for the account's credit group. */
  opGroupId?: string;
  /** The upstream's identifier for the plan combination held. */
  comboId?: string;
  /** Credits granted but not yet usable. */
  pendingCredit?: number;
  /** Where the plan was bought. */
  purchaseSource?: number;
  /** The daily login gift the account has left to claim. */
  dailyGiftCredit?: number;
}
/**
 * Read the plan out of a membership response.
 *
 * The upstream only fills these in for an account that subscribes: without a
 * plan `has_token_plan` is false and the tier is absent. `subscription_type`
 * says so too — "mplan" once a plan is held, "none" before.
 *
 * @returns The plan, or `undefined` when the response carries no plan fields.
 */
declare function parsePlanSummary(document: unknown): PlanSummary | undefined;
/**
 * What the account may use of one model.
 *
 * Upstream publishes a `model_display` map beside the plan, keyed
 * `<provider>/<model id>`, e.g.
 * `{"minimax/MiniMax-M4": {"access_state": "available"}}`.
 *
 * The state is the upstream's own word and is carried through unchanged: the
 * plugin does not invent a vocabulary for it, because a state the plugin
 * guessed at would be wrong the moment upstream adds another one.
 */
interface ModelAccess {
  /** The model id, without the provider prefix. */
  modelId: string;
  /** Upstream's own access state, e.g. `available`. */
  accessState: string;
  /** The upstream's own subtitle, when it sends one. */
  subtitle?: string;
}
/**
 * A limited-time activity the account can take part in.
 *
 * Upstream publishes this beside the plan as `managed_model_group_display`,
 * e.g. `{"activity_subtitle": "闲时 0.5× 消耗",
 * "tooltip": "限时活动：每日 23:00 至次日 09:00，语言模型额度消耗减半。"}`.
 *
 * It is worth showing because it changes what a request costs: the same
 * conversation costs half during the hours the notice names.
 */
interface ActivityNotice {
  /** The upstream's own headline. */
  subtitle: string;
  /** The upstream's own explanation. */
  tooltip?: string;
}
/**
 * One page of cards, and the total the upstream counts.
 *
 * The total is upstream's own count of the cards the account holds; it is
 * larger than the page whenever the account has more cards than one page
 * carries.
 */
interface ResetCardPage {
  /** The cards on this page. */
  cards: ResetCard[];
  /** How many cards the account holds in total, when upstream says. */
  total?: number;
}
/**
 * One reset card, as the upstream lists it.
 *
 * A card is a permission to start a new window, so the fact that matters most
 * about it is when it stops being usable: `expire_time` is the deadline, and
 * the upstream drops the card once that has passed. `extra` is the upstream's
 * own label for the card when it sends one ("M4发布"), which is worth keeping
 * because it says why the card was issued.
 */
interface ResetCard {
  /** The card's own identifier. */
  id: string;
  /** The upstream's own label for the card, when it sends one. */
  label?: string;
  /** Where the card came from, e.g. `mcode_signin`. */
  sourceType?: string;
  /** When the card was issued, in milliseconds since the epoch. */
  createdAtMs?: number;
  /** When the card stops being usable, in milliseconds since the epoch. */
  expiresAtMs: number;
  /**
   * The opaque reference the spend call needs beside the source type.
   *
   * A card is named upstream by the pair (`source_type`, `out_biz_no`), so a
   * card that lists without one can be shown but not spent. It is optional
   * here for exactly that reason: the list stays readable when upstream sends
   * a card it will not let anyone use.
   */
  outBizNo?: string;
}
/**
 * Read the reset cards out of a list answer.
 *
 * The answer is `{"cards": [...], "total": 3}`. A card without an id, or
 * without a usable deadline, is skipped rather than allowed to spoil the rest:
 * one malformed entry must not hide the cards that are fine, and a card
 * without a deadline cannot be told apart from one that is still usable.
 *
 * @param document - The list answer.
 * @returns The cards, soonest expiry first.
 */
declare function parseResetCards(document: unknown): ResetCard[];
/**
 * Read the reset cards the account may use.
 *
 * The endpoint lives on the open-platform host and takes the same OAuth bearer
 * the membership endpoint takes; the query is the one the desktop app sends —
 * a page and a size. The list is paged, so the read continues until every card
 * the upstream counts has been seen.
 *
 * @param credential - The account's OAuth credential.
 * @param region - The region whose open platform answers.
 * @param fetchImpl - The fetch implementation to use.
 * @returns The cards the account holds, and the total when upstream states it.
 */
declare function fetchResetCards(credential: OAuthCredential, region: MinimaxRegion, fetchImpl?: typeof fetch): Promise<ResetCardPage>;
/**
 * Read the credit summary out of a membership response.
 *
 * The app's settings page prefers the summary and falls back to the flat
 * balance fields, so the same fallback chain is used here.
 */
declare function parseCreditSummary(document: unknown): CreditSummary | undefined;
/**
 * Fetch the membership document.
 *
 * One answer carries several things: the credit balance, the plan the
 * account subscribes to, and when that plan ends. They are read together so
 * that the account is asked once.
 */
declare function fetchMembershipDocument(credential: OAuthCredential, region: MinimaxRegion, fetchImpl?: typeof fetch): Promise<Record<string, unknown> | undefined>;
/**
 * Fetch the current credit balance.
 *
 * @returns The balance, or `undefined` when the account has no credit summary.
 */
declare function fetchCreditSummary(credential: OAuthCredential, region: MinimaxRegion, fetchImpl?: typeof fetch): Promise<CreditSummary | undefined>;
/** The balance plus what changed since the previous read. */
interface CreditSnapshot {
  summary: CreditSummary;
  /** Milliseconds since the epoch, when the balance was read. */
  fetchedAtMs: number;
  /**
   * Credits consumed since the previous read.
   *
   * The upstream balance is a live counter, so the difference between two
   * reads is the credits actually spent in between. It can be negative when
   * credits are granted (the app grants credits daily), and it counts every
   * client of the account, not just this one.
   */
  consumed: number;
}
/**
 * One grant of credits.
 *
 * Credits are granted in lots, and each lot carries its own expiry: the
 * desktop app grants credits daily, and a lot falls due thirty calendar days
 * after the day it was granted, at midnight in the account's own timezone.
 * Credits in a lot are lost when that moment arrives.
 */
interface CreditLot {
  /** How much this lot was granted. */
  granted: number;
  /** How much of it is left. */
  remaining: number;
  /** How much of it has been used. */
  consumed: number;
  /** When the lot was granted, in milliseconds since the epoch. */
  grantedAtMs: number;
  /** When the lot expires, in milliseconds since the epoch. */
  expireAtMs: number;
  /** The upstream's kind of lot, when it says. */
  creditType?: number;
}
/** One metered window: a span of time and how much of its allowance went. */
interface UsageWindow {
  /** The share of the window's allowance already used, in percent. */
  usedPercent: number;
  /** When the window opened, in milliseconds since the epoch. */
  startAtMs: number;
  /** When the window closes and the allowance resets, in milliseconds since the epoch. */
  resetAtMs: number;
}
/** The two rolling windows the plan meters usage in. */
interface RateLimitWindows {
  /** The short window (five hours on the plans seen so far). */
  interval: UsageWindow;
  /** The weekly window (seven days on the plans seen so far). */
  weekly: UsageWindow;
}
/**
 * Read the two rate-limit windows out of a remains response.
 *
 * The upstream answers with one entry per metered group; the general one is
 * the only one the plan meters today, and the first entry is used when it is
 * absent. The window length is derived from the entry's own endpoints rather
 * than assumed to be five hours or seven days — the plan's terms have
 * changed before, and the display should follow whatever the server says.
 *
 * A window the server marks as unlimited (`current_*_status` of 3) carries no
 * allowance to be a percentage of, so it produces no window at all: reporting
 * "0%" of an unlimited quota would be a number nobody can act on.
 *
 * **Which share the upstream reports changed.** It used to answer with the
 * share already used, as a string ("19%"); with a plan subscribed it answers
 * with the share still *remaining*, as a plain number (90). Both are
 * accepted, and the two are opposites, so what leaves this function is
 * always the share used — otherwise the same window would read 90% used on
 * a plan that has barely spent anything.
 */
declare function parseRateLimitWindows(document: unknown): RateLimitWindows | undefined;
/**
 * Fetch the plan's two rate-limit windows from the older open-platform path.
 *
 * The endpoint lives on the open-platform host, like the usage summary, and
 * answers the same OAuth credential the membership endpoint takes. The JWT the
 * model gateway accepts does not work here: this is an account endpoint.
 *
 * @returns The windows, or `undefined` when the response carries none.
 */
declare function fetchRateLimitWindows(credential: OAuthCredential, region: MinimaxRegion, fetchImpl?: typeof fetch): Promise<RateLimitWindows | undefined>;
/**
 * What one read of the credit-pool document yields.
 *
 * The document answers two questions at once: which key the open platform
 * issues to this account, and how the account wants its allowance and its
 * credits spent. Reading it once gives both, which is why they are not two
 * requests.
 */
interface CreditPoolRead {
  /** The open platform's plan key, when the account has one. */
  apiKey?: string;
  /** The spending preferences beside it, when the upstream offers them. */
  preferences?: CreditPreferences;
}
/**
 * The account's usage profile, as the upstream summarizes it.
 *
 * The desktop app asks for this once a day and shows it as a yearly heatmap
 * with a few headline numbers. It is the only place the upstream says how the
 * account actually uses its tokens, and none of it is visible elsewhere: the
 * balance says how much is left, not how much was spent or how the account
 * compares with other users.
 */
interface UsageProfile {
  /** Days the summary window covers. */
  totalDays?: number;
  /** Days in the window that saw any usage. */
  activeDays?: number;
  /** Consecutive days of use up to today. */
  currentConsecutiveDays?: number;
  /** Tokens consumed in the window, in the upstream's own wording ("826.14M"). */
  totalTokenConsumed?: string;
  /** Where the account sits among other users, in percent (10.3 = above 89.7% of users). */
  usageRankingPercent?: number;
  /** The busiest day in the window. */
  mostActiveDay?: {
    date?: string;
    tokenCount?: string;
  };
  /** When the upstream last refreshed the summary. */
  lastUpdateTime?: string;
  /** Daily token usage, oldest first. */
  dailyTokenUsage?: number[];
}
/** What a quota read found. */
interface RateLimitRead {
  /** The windows, when the plan meters any. */
  windows?: RateLimitWindows;
  /** Why there are none, when the upstream said so plainly. */
  absence?: 'no-subscription';
  /** Why the read failed, when it did. */
  error?: string;
}
/** What the lots say about credits that are about to be lost. */
interface ExpirySummary {
  /** Credits in lots that expire within {@link EXPIRING_WINDOW_DAYS} days. */
  expiring: number;
  /** How many lots that is. */
  expiringLots: number;
  /** Credits in lots that expire within {@link EXPIRING_HORIZON_DAYS} days. */
  expiringSoon: number;
  /** When the next lot with credits left expires. */
  nextExpiryAtMs?: number;
  /** The next lots with credits left, soonest first. */
  upcoming: {
    amount: number;
    expireAtMs: number;
  }[];
  /** Credits left across every lot. */
  totalRemaining: number;
}
/**
 * Keeps the current balance and the change between reads.
 *
 * The first read has nothing to compare against, so it reports no movement
 * rather than pretending the whole balance was spent.
 */
declare class MinimaxCredits {
  #private;
  /** The balance as last read. */
  get snapshot(): CreditSnapshot | undefined;
  /** Why the last read failed, when one did. */
  get error(): string | undefined;
  /** The credit lots as last read. */
  get lots(): readonly CreditLot[];
  /** What the lots say about expiry, when the ledger could be read. */
  get expiry(): ExpirySummary | undefined;
  /** When the ledger was last read. */
  get ledgerAtMs(): number | undefined;
  /** Why the ledger could not be read, when it could not. */
  get ledgerError(): string | undefined;
  /** The plan's rate-limit windows as last read. */
  get rateLimit(): RateLimitWindows | undefined;
  /** Why the windows could not be read, when they could not. */
  get rateLimitError(): string | undefined;
  /** The plan the account subscribes to, as the last read found it. */
  get plan(): PlanSummary | undefined;
  /**
   * What the account may use of each model, as the last read found it.
   *
   * Upstream publishes this beside the plan, keyed `<provider>/<model id>`.
   * The states are the upstream's own words.
   */
  get modelAccess(): readonly ModelAccess[];
  /**
   * The limited-time activity the account can take part in, when there is one.
   *
   * Upstream publishes it beside the plan; it is worth showing because it
   * changes what a request costs.
   */
  get activity(): ActivityNotice | undefined;
  /**
   * The reset cards the account holds, as the last read found them.
   *
   * Only cards that are still usable are kept: a card whose deadline has
   * passed cannot reset anything, and listing it would invite a reader to
   * count on a card that is already gone.
   */
  get resetCards(): readonly ResetCard[];
  /** Why the reset cards could not be read, when they could not. */
  get resetCardsError(): string | undefined;
  /** How the account wants its allowance and its credits spent, as last read. */
  get preferences(): CreditPreferences | undefined;
  /** Why the spending preferences could not be read, when they could not. */
  get preferencesError(): string | undefined;
  /** When the spending preferences were last read. */
  get preferencesAtMs(): number | undefined;
  /** Why the plan has no windows, when the upstream said so plainly. */
  get rateLimitAbsence(): 'no-subscription' | undefined;
  /** When the windows were last read. */
  get rateLimitAtMs(): number | undefined;
  /** The account's usage profile as last read. */
  get usageProfile(): UsageProfile | undefined;
  /** Why the usage profile could not be read, when it could not. */
  get usageProfileError(): string | undefined;
  /**
   * Read the balance and record how much was consumed since the last read.
   *
   * The credit ledger is read alongside it, but a ledger that cannot be read
   * never hides the balance: the two come from different endpoints and only
   * the balance is essential. The rate-limit windows and the usage profile
   * ride along under the same rule — they come from yet other endpoints, and
   * none of the four takes the others down with it.
   *
   * @returns Whether the balance changed.
   */
  refresh(credential: OAuthCredential, region: MinimaxRegion, fetchImpl?: typeof fetch, now?: number): Promise<boolean>;
  /**
   * Read the credit ledger and work out what is about to expire.
   *
   * A failure here is remembered but never thrown: the balance is what the
   * user needs most, and a ledger that is temporarily unavailable must not
   * take it down with it.
   */
  refreshLedger(credential: OAuthCredential, region: MinimaxRegion, fetchImpl?: typeof fetch, now?: number): Promise<void>;
  /**
   * Read the plan's rate-limit windows.
   *
   * Same rule as the ledger: a failure is remembered but never thrown, and a
   * window that cannot be read leaves the last one on display.
   */
  refreshRateLimit(credential: OAuthCredential, region: MinimaxRegion, fetchImpl?: typeof fetch, now?: number): Promise<void>;
  /**
   * Read the account's usage profile.
   *
   * Same rule as the ledger: a failure is remembered but never thrown, and a
   * profile that cannot be read leaves the last one on display.
   */
  refreshUsageProfile(credential: OAuthCredential, region: MinimaxRegion, fetchImpl?: typeof fetch): Promise<void>;
  /**
   * Read the reset cards the account holds.
   *
   * Same rule as the ledger: a failure is remembered but never thrown, and
   * cards that cannot be read leave the last ones on display. Cards whose
   * deadline has passed are dropped, the way the desktop app drops them.
   */
  refreshResetCards(credential: OAuthCredential, region: MinimaxRegion, fetchImpl?: typeof fetch, now?: number): Promise<void>;
  /**
   * Read the spending preferences the account holds.
   *
   * Same rule as the ledger: a failure is remembered but never thrown. The
   * preferences share a document with the plan key, so a read that already
   * happened is reused rather than repeated.
   */
  refreshPreferences(credential: OAuthCredential, region: MinimaxRegion, fetchImpl?: typeof fetch, now?: number): Promise<void>;
  /**
   * Read the credit-pool document, reusing a recent read.
   *
   * The plan key and the spending preferences are one answer, so they are one
   * read. The cache is short because the preferences are the one thing here
   * that the person can change while the plugin runs, and a stale answer would
   * show a switch in the position it no longer holds.
   */
  readPool(credential: OAuthCredential, region: MinimaxRegion, fetchImpl?: typeof fetch, now?: number): Promise<CreditPoolRead>;
  /**
   * Forget the cached credit-pool document.
   *
   * Called when a preference was just written: the answer the write returned
   * is the new truth, and the cached document is now the old one.
   */
  invalidatePool(): void;
  /**
   * Record a preference that was just written.
   *
   * The write's own answer is the authority, so it is stored rather than
   * re-read: a second read would be a request spent on a fact already in
   * hand, and it could race the write it is meant to confirm.
   */
  applyPreference(which: 'fallback' | 'highCost', enabled: boolean): void;
  /**
   * Read the windows from whichever endpoint can answer.
   *
   * The documented endpoint needs the open platform's plan key, which the
   * same platform hands out; the key is remembered because it does not
   * change from one read to the next. An account with no key at all still
   * gets the older path's answer.
   */
  readWindows(credential: OAuthCredential, region: MinimaxRegion, fetchImpl?: typeof fetch): Promise<RateLimitRead>;
}
/**
 * How the account wants its allowance and its credits spent.
 *
 * Upstream meters a request against the plan's own windows first and only
 * then against the credits the account holds, and the second half of that
 * order is a setting: with the fallback off, a request made once a window is
 * spent is refused outright — `2067`, "Token Plan usage reached its limit" —
 * however many credits sit on the account. The other flag is narrower: it
 * makes the picture and video endpoints spend paid credits first, before the
 * plan's allowance, which is what someone with a large credit balance and a
 * small allowance wants.
 *
 * Both live in the same document the plan key comes from, so reading them
 * costs no extra request; only changing them does.
 */
interface CreditPreferences {
  /** Whether credits may be spent once a plan window is exhausted. */
  fallbackEnabled?: boolean;
  /** Whether the picture and video endpoints spend paid credits first. */
  creditFirstForHighCost?: boolean;
  /** The credit pool's total, as the open platform counts it. */
  totalCredits?: number;
  /** The credit pool's spent share. */
  usedCredits?: number;
  /** The credit pool's remaining share. */
  remainingCredits?: number;
}
//#endregion
//#region src/usage.d.ts
/**
 * What a conversation actually cost.
 *
 * Every response from the gateway carries its own usage counters, so the
 * consumption of a session can be measured exactly rather than estimated from
 * the transcript. The upstream sends four numbers, and the distinction
 * between them matters: `input_tokens` counts only the tokens that missed the
 * prompt cache, so a naive sum understates a long conversation badly.
 *
 * The conversion to money uses MiniMax's published domestic price list
 * (元/百万 tokens). It is an equivalent amount, not a charge: the credits the
 * desktop app shows are a separate resource, and MiniMax publishes no
 * numeric exchange rate between the two.
 *
 * @module dsh-minimax-connect/usage
 */
/** Token counts of one request, as the gateway reported them. */
interface ModelUsage {
  /** Tokens sent that missed the prompt cache. */
  inputTokens: number;
  /** Tokens produced. */
  outputTokens: number;
  /** Tokens served from the prompt cache. */
  cacheReadTokens: number;
  /** Tokens written into the prompt cache. */
  cacheWriteTokens: number;
  /** Tokens spent reasoning, when the model reports them separately. */
  reasoningTokens: number;
}
/** An empty usage record. */
declare const EMPTY_USAGE: ModelUsage;
/** Prices in 元 per million tokens, from MiniMax's domestic price list. */
interface ModelPrice {
  input: number;
  output: number;
  cacheRead: number;
}
/**
 * The published domestic prices of the models this plugin serves.
 *
 * `MiniMax-M4` was added on 2026-12-04 from MiniMax's own domestic price list
 * (输入 5 元 / 输出 20 元 / 缓存读取 0.3 元，每百万 tokens). No second, larger
 * tier is published for it, so none is invented here — a doubled price for a
 * request the upstream bills at the base rate would be a wrong number, not a
 * careful one.
 */
declare const MODEL_PRICES: Readonly<Record<string, ModelPrice>>;
/**
 * The price for one model at one input size.
 *
 * M3 is billed in two tiers: requests above 512k input tokens cost double.
 * The tier is decided by the billed input, which is the uncached input plus
 * the cache read. M4 publishes one rate only, so its price does not move with
 * the input size.
 */
declare function priceFor(model: string, billedInputTokens: number): ModelPrice | undefined;
/**
 * The equivalent amount of one request, in 元.
 *
 * Returns `undefined` for a model without a published price, rather than
 * pretending the request was free.
 */
declare function estimateCny(model: string, usage: ModelUsage): number | undefined;
/** One recorded request. */
interface UsageRecord {
  model: string;
  usage: ModelUsage;
  /** Equivalent amount in 元, when the model has a published price. */
  cny?: number;
}
/**
 * Accumulates what the sessions routed through this plugin have used.
 *
 * The meter is the plugin's own view: it counts the requests this host made,
 * with the counters the gateway returned. It is not the account's total, and
 * it is not the credit balance — the balance comes from the account API.
 */
declare class UsageMeter {
  #private;
  /** Every recorded request, oldest first. */
  get records(): readonly UsageRecord[];
  /** The most recent request. */
  get last(): UsageRecord | undefined;
  /** Record one request's usage. */
  record(model: string, usage: ModelUsage): UsageRecord;
  /** Totals across every recorded request. */
  totals(): ModelUsage;
  /** Totals per model. */
  byModel(): ReadonlyMap<string, ModelUsage>;
  /** The equivalent amount of everything recorded, in 元. */
  estimatedCny(): number;
  /** Forget everything recorded. */
  reset(): void;
}
//#endregion
//#region src/credentials.d.ts
/** The file the plugin's own credential lives in. */
declare const PLUGIN_CREDENTIAL_FILENAME = ".minimaxcode-auth.json";
/** The file the plugin's own settings and session live in. */
declare const PLUGIN_STATE_FILENAME = ".minimaxcode-state.json";
/** The credential the plugin obtained for itself. */
interface PluginCredential {
  /** The document's shape. */
  schemaVersion: number;
  /** The OAuth client the token was issued to. */
  clientId: string;
  /** The scopes the token carries. */
  scopes: string[];
  /** The audience the token was issued for. */
  audience: string;
  /** The `mmoat_` bearer token. */
  accessToken: string;
  /** The refresh token, when the server issued one. */
  refreshToken?: string;
  /** Expiry in milliseconds since the epoch. */
  expiresAtMs?: number;
  /** When the token was obtained, in milliseconds since the epoch. */
  obtainedAtMs?: number;
}
/** A device login waiting for the person to authorize it. */
interface DeviceLoginSession {
  /** The device code the token endpoint is polled with. */
  deviceCode: string;
  /** The PKCE verifier that goes with the device code. */
  codeVerifier: string;
  /** The code the person types on the account page. */
  userCode: string;
  /** Where to authorize. */
  verificationUri: string;
  /** Where to authorize, with the code filled in. */
  verificationUriComplete: string;
  /** When the device code stops working, in milliseconds since the epoch. */
  expiresAtMs: number;
}
/** The plugin's own settings. */
interface PluginState {
  /** The document's shape. */
  schemaVersion: number;
  /** Whether the plugin claims the daily grant on its own. */
  autoCheckin: boolean;
  /**
   * Whether the balance shows in the composer.
   *
   * A display choice rather than a setting about the account: it changes
   * nothing upstream and nothing about what the plugin does, only whether
   * the balance is drawn beside the composer. It therefore takes effect at
   * once, with no draft to save — see the note on the settings below.
   */
  showPill?: boolean;
  /** Preferred default aspect ratio for direct image-model calls. */
  imageAspectRatio?: string;
  /** Preferred default output area (`1K`/`2K`/`4K`) for direct image-model calls. */
  imageArea?: string;
  /**
   * Reasoning level used when a request names none.
   *
   * It is a plugin-wide choice, but only models whose upstream effort list
   * declares the level adopt it; every other model keeps its own default.
   * Absent means "follow the model default".
   */
  defaultReasoningLevel?: string;
  /** The day the last claim happened, in the account's time zone. */
  lastClaimDay?: string;
  /** When the last claim happened, in milliseconds since the epoch. */
  lastClaimAtMs?: number;
  /** The points the last claim granted. */
  lastClaimPoints?: number;
  /** A device login waiting to be authorized. */
  deviceLogin?: DeviceLoginSession;
}
/**
 * The Harness home.
 *
 * The host resolves it the same way: the `DSH_HOME` environment variable when
 * it is set, otherwise `~/.dsh`. The plugin resolves it on its own rather
 * than importing the host's helper, so it also works in a plain command line
 * where the host's packages are not installed.
 */
declare function dshHome(env?: NodeJS.ProcessEnv): string;
/** Where the plugin's credential lives. */
declare function pluginCredentialPath(env?: NodeJS.ProcessEnv): string;
/** Where the plugin's state lives. */
declare function pluginStatePath(env?: NodeJS.ProcessEnv): string;
/** Read the plugin's own credential. */
declare function readPluginCredential(env?: NodeJS.ProcessEnv): Promise<PluginCredential | undefined>;
/** Write the plugin's own credential. */
declare function writePluginCredential(credential: PluginCredential, env?: NodeJS.ProcessEnv): Promise<void>;
/** Remove the plugin's own credential, which is what signing out means. */
declare function deletePluginCredential(env?: NodeJS.ProcessEnv): Promise<void>;
/** Read the plugin's own state. */
declare function readPluginState(env?: NodeJS.ProcessEnv): Promise<PluginState>;
/** Write the plugin's own state. */
declare function writePluginState(state: PluginState, env?: NodeJS.ProcessEnv): Promise<void>;
//#endregion
//#region src/login.d.ts
/** The endpoint that issues device codes. */
declare const DEVICE_CODE_PATH = "/oauth2/device/code";
/** The device authorization grant type. */
declare const DEVICE_CODE_GRANT = "urn:ietf:params:oauth:grant-type:device_code";
/** How a device login is going. */
type DeviceLoginState =
/** The person has not authorized it yet. */
{
  state: 'pending';
} |
/** The authorization server asked the client to slow down. */
{
  state: 'slow-down';
} |
/** The device code expired before the person authorized it. */
{
  state: 'expired';
  message?: string;
} |
/** The person declined. */
{
  state: 'denied';
  message?: string;
} |
/** The grant arrived. */
{
  state: 'signed-in';
  credential: PluginCredential;
};
/**
 * Make a PKCE verifier and its S256 challenge.
 *
 * The verifier is 43 characters of base64url entropy, which is what RFC 7636
 * asks for, and it never leaves this process.
 */
declare function makePkce(): {
  verifier: string;
  challenge: string;
};
/**
 * Ask for a device code.
 *
 * @returns The session the person authorizes, or `undefined` when the server
 *   would not issue one.
 */
declare function startDeviceLogin(region: MinimaxRegion, fetchImpl?: typeof fetch, now?: number): Promise<DeviceLoginSession | undefined>;
/**
 * Poll for the grant.
 *
 * The authorization server answers `400` while the person has not authorized
 * yet, with `authorization_pending` in the body; that is a normal answer, not
 * an error.
 */
declare function pollDeviceLogin(session: DeviceLoginSession, region: MinimaxRegion, fetchImpl?: typeof fetch, now?: number): Promise<DeviceLoginState>;
/**
 * Exchange the stored refresh token for a fresh access token.
 *
 * The authorization server rotates the refresh token, so the new pair
 * replaces the old one wherever it is kept.
 */
declare function refreshPluginCredential(credential: PluginCredential, region: MinimaxRegion, fetchImpl?: typeof fetch, now?: number): Promise<PluginCredential>;
//#endregion
//#region src/signin.d.ts
/** The claim endpoint. */
declare const SIGNIN_CLAIM_PATH = "/minimax-cloud/api/v1/signin/claim";
/** The cycle endpoint, which reports the panel. */
declare const SIGNIN_PANEL_PATH = "/minimax-cloud/api/v1/signin/status";
/** Per-day status, as the desktop app enumerates it. */
declare const SIGNIN_DAY_STATUS: {
  /** The day has not come yet. */
  readonly upcoming: 1;
  /** The day is today and can be claimed. */
  readonly claimable: 2;
  /** The day is claimed. */
  readonly claimed: 3;
  /** The day does not grant anything. */
  readonly disabled: 4;
};
/** The status of one day in the cycle. */
type SigninDayStatus = (typeof SIGNIN_DAY_STATUS)[keyof typeof SIGNIN_DAY_STATUS];
/** How many days a cycle runs. */
declare const SIGNIN_CYCLE_DAYS = 7;
/** The outcome of a claim. */
declare const SIGNIN_CLAIM_RESULT: {
  /** The grant was credited. */
  readonly credited: 1;
  /** Today was already claimed; nothing was granted. */
  readonly alreadyClaimed: 2;
};
/** The outcome of a claim. */
type SigninClaimResult = (typeof SIGNIN_CLAIM_RESULT)[keyof typeof SIGNIN_CLAIM_RESULT];
/** One day of the cycle. */
interface SigninDay {
  /** Which day of the cycle this is, 1 to 7. */
  dayNo: number;
  /** Points the day grants. */
  points: number;
  /** Extra points on top, when the day carries a bonus. */
  bonusPoints: number;
  /** The day's status. */
  status: SigninDayStatus;
  /** Whether this is today. */
  isToday: boolean;
}
/** The cycle as the server reports it. */
interface SigninPanel {
  /** Which cycle the account is in. */
  scene: number;
  /** The days of the cycle. */
  days: SigninDay[];
}
/** The result of claiming today's grant. */
interface SigninClaim {
  /** The server's identifier for the claim. */
  claimId: string;
  /** Whether the grant was credited or the day was already claimed. */
  result: SigninClaimResult;
  /** Which day of the cycle was claimed. */
  dayNo: number;
  /** Points granted. */
  points: number;
  /** Extra points granted. */
  bonusPoints: number;
  /** When the granted points expire, in milliseconds since the epoch. */
  expireAtMs: number;
  /** The cycle after the claim. */
  panel?: SigninPanel;
}
/**
 * The time zone the server should treat the request as coming from.
 *
 * The server wants an IANA name; an offset or a missing value is refused.
 * The system's own name is the right answer, since "today" should be the
 * user's today.
 */
declare function timezoneId(): string;
/**
 * Read the cycle out of a panel response.
 *
 * The server marks exactly one day as today and at most one day as claimable;
 * a panel that says otherwise is not something to act on, so it is refused
 * rather than half-believed.
 */
declare function parseSigninPanel(document: unknown): SigninPanel | undefined;
/** Read the result of a claim. */
declare function parseSigninClaim(document: unknown): SigninClaim | undefined;
/**
 * Read the cycle.
 *
 * @returns The panel, or `undefined` when the account cannot read it.
 */
declare function fetchSigninPanel(credential: OAuthCredential, region: MinimaxRegion, fetchImpl?: typeof fetch, timezone?: string): Promise<SigninPanel | undefined>;
/**
 * Claim today's grant.
 *
 * This is the only request in the plugin that changes something upstream. It
 * grants the day's points, which expire thirty days later.
 *
 * @returns What the server answered, or `undefined` when it refused.
 */
declare function claimSignin(credential: OAuthCredential, region: MinimaxRegion, fetchImpl?: typeof fetch, timezone?: string): Promise<SigninClaim | undefined>;
/** The day's key in the account's own time zone, `YYYY-MM-DD`. */
declare function localDay(now?: number, timezone?: string): string;
//#endregion
//#region src/status-route.d.ts
/** Route this plugin mounts, matching its settings card. */
declare const MINIMAX_STATUS_PATH = "/plugins/dsh-minimax-connect/status";
/** Route the card posts to when it wants something done rather than read. */
declare const MINIMAX_ACTION_PATH = "/plugins/dsh-minimax-connect/action";
/** The daily check-in, as the card reads it. */
interface SigninStatus {
  /** Whether the cycle could be read. */
  state: 'ok' | 'unavailable';
  /** Today's day in the cycle. */
  today?: {
    /** Which day of the cycle it is, 1 to 7. */
    dayNo: number;
    /** Points the day grants. */
    points: number;
    /** The day's status, as the upstream numbers it. */
    status: number;
    /** Whether the day can be claimed. */
    claimable: boolean;
    /** Whether the day is already claimed. */
    claimed: boolean;
  };
  /** The days of the cycle. */
  days?: {
    dayNo: number;
    points: number;
    status: number;
    isToday: boolean;
  }[];
  /** Points the whole cycle is worth. */
  cyclePoints?: number;
  /** Whether the plugin claims the day's grant on its own. */
  autoCheckin: boolean;
  /** The day the last claim happened. */
  lastClaimDay?: string;
  /** When the last claim happened, in milliseconds since the epoch. */
  lastClaimAtMs?: number;
  /** Points the last claim granted. */
  lastClaimPoints?: number;
  /** Whether the last claim was credited, or the day was already claimed. */
  lastClaimResult?: number;
  /** Why the cycle or the claim could not be read. */
  error?: string;
}
/** How the plugin is signed in, as the card reads it. */
interface LoginStatus {
  /** Whether the plugin has a usable credential. */
  state: 'signed-in' | 'signed-out' | 'pending';
  /** Where the credential came from. */
  source?: 'plugin' | 'desktop-app';
  /** The code to type on the account page, while a sign-in is waiting. */
  userCode?: string;
  /** Where to authorize. */
  verificationUri?: string;
  /** Where to authorize, with the code filled in. */
  verificationUriComplete?: string;
  /** When the device code stops working, in milliseconds since the epoch. */
  expiresAtMs?: number;
}
/** The account's credit balance, as the desktop app shows it. */
interface CreditStatus {
  /** Whether the balance could be read. */
  state: 'ok' | 'unavailable' | 'expired' | 'signed-out';
  /** Remaining credits, free plus purchased. */
  total?: number;
  /** Remaining purchased credits. */
  purchased?: number;
  /** Remaining free (granted) credits. */
  free?: number;
  /** Credits consumed between the two last reads. */
  consumed?: number;
  /** When the balance was read, in milliseconds since the epoch. */
  updatedAtMs?: number;
  /** Why the balance could not be read. */
  error?: string;
  /** Credits that expire within the next week. */
  expiring?: number;
  /** How many grants that is. */
  expiringLots?: number;
  /** Credits that expire within the next month. */
  expiringSoon?: number;
  /** When the next grant with credits left expires. */
  nextExpiryAtMs?: number;
  /** The next grants with credits left, soonest first. */
  upcoming?: {
    amount: number;
    expireAtMs: number;
  }[];
  /** When the ledger was read, in milliseconds since the epoch. */
  ledgerAtMs?: number;
  /** Why the ledger could not be read. */
  ledgerError?: string;
}
/** What the plugin's own requests have used. */
interface UsageStatus {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  reasoningTokens: number;
  /** Equivalent amount of everything this host spent, in 元. */
  estimatedCny: number;
  /** The equivalent amount of the last request, in 元. */
  lastCny?: number;
  /** The model of the last request. */
  lastModel?: string;
  /** How many requests were measured. */
  requests: number;
}
/**
 * The facts a report needs, gathered in one place.
 *
 * The point of this section is that it can be copied as a whole into a
 * report: every line is a fact about this installation, and nothing here
 * changes any setting — there is no control on it, by design.
 */
interface DiagnosticsStatus {
  /** This plugin's own version. */
  pluginVersion?: string;
  /** The region this plugin talks to. */
  region?: string;
  /** The upstream hosts this plugin uses. */
  hosts?: string[];
  /** How the plugin is signed in. */
  authSource?: string;
  /** Where the model catalog came from. */
  catalogSource?: string;
  /** The most recent upstream failure, in its own words. */
  lastUpstreamError?: string;
  /** Where the account pool lives and what it holds. */
  pool?: {
    /** The pool file this plugin reads and writes. */
    path: string;
    /** How many accounts the pool holds. */
    accounts: number;
    /** Whether the pool decides which account serves a request. */
    enabled: boolean;
    /** The account serving requests, when one is chosen. */
    currentId?: string;
  };
  /** What the host offered the card, one entry per piece. */
  capability?: Record<string, string>;
}
/**
 * One account in the pool, as the card reads it.
 *
 * The reads belong to the account, not to the plugin: a balance of 900 on one
 * account says nothing about the next, so every row carries its own.
 */
interface PoolAccountStatus {
  /** Stable id assigned when the account was added. */
  id: string;
  /** The name the person gave it ("账号 1" until renamed). */
  label: string;
  /**
   * The label to render, with a phone number masked (`176****7130`).
   *
   * The label is usually the number the account signs in with, and that number
   * is the account. Show this field; send back `label` when renaming, so the
   * mask is never written into the pool.
   */
  displayLabel: string;
  /** The region its credential belongs to. */
  region: string;
  /** Whether this account serves model requests now. */
  current: boolean;
  /** Whether the pool would pick it for a request now. */
  available: boolean;
  /**
   * Why it is out of the pool right now, when it is ("credential-rejected").
   *
   * A refusal is a timed mark, not a verdict: it comes off by itself once
   * `blockedUntilMs` passes, or as soon as a read with this account succeeds.
   */
  blockedReason?: string;
  /** When that refusal stops counting, in milliseconds since the epoch. */
  blockedUntilMs?: number;
  /** When a temporary cooldown ends, in milliseconds since the epoch. */
  coolingUntilMs?: number;
  /** When its credential expires, in milliseconds since the epoch. */
  expiresAtMs?: number;
  /** The balance last read for this account. */
  total?: number;
  /** When that balance was read, in milliseconds since the epoch. */
  updatedAtMs?: number;
  /** Why the last balance read failed, when one did. */
  creditError?: string;
  /** Today's check-in, when the cycle was read for this account. */
  today?: {
    /** The upstream's day status: 1 upcoming, 2 claimable, 3 claimed, 4 disabled. */
    status: number;
    /** What the day is worth. */
    points: number;
    /** Whether the day can be claimed now. */
    claimable: boolean;
    /** Whether the day is already claimed. */
    claimed: boolean;
  };
  /** The day this plugin last claimed for this account. */
  lastClaimDay?: string;
  /** What that claim granted. */
  lastClaimPoints?: number;
  /** The account's upstream group id, when the account API reported one. */
  opGroupId?: string;
}
/** The account pool, as the card reads it. */
interface PoolStatus {
  /** Whether the pool decides which account serves a request. */
  enabled: boolean;
  /** The account serving requests, when one is chosen. */
  currentId?: string;
  /** The accounts held, in the order they were added. */
  accounts: PoolAccountStatus[];
}
/** The plan the account subscribes to, as the card reads it. */
interface PlanStatus {
  /** Whether the account holds a plan. */
  active: boolean;
  /** The tier's name, as the upstream spells it ("Go"). */
  tier?: string;
  /** When the plan ends, in milliseconds since the epoch. */
  expiresAtMs?: number;
  /** The upstream's numeric kind of plan. */
  planType?: number;
  /** Whether the plan renews by itself. */
  willRenewal?: boolean;
  /** Whether the account may move to another plan. */
  canUpgrade?: boolean;
  /** The plan the account would move to, when upstream names one. */
  nextPlanName?: string;
  /** What an upgrade would be, in the upstream's own words. */
  upgradeAction?: string;
  /** Whether the account is a pro builder. */
  isProBuilder?: boolean;
  /** Whether the account has moved onto the credit pool. */
  migratedToOp?: boolean;
  /** The upstream's identifier for the plan combination held. */
  comboId?: string;
  /** Credits granted but not yet usable. */
  pendingCredit?: number;
  /** The daily login gift the account has left to claim. */
  dailyGiftCredit?: number;
}
/**
 * One model as the card reads it.
 *
 * The first three fields are what the picker has always shown. The rest are
 * what the upstream catalog now says about each model: which one it
 * recommends, which reasoning levels it serves, and how many attachments it
 * takes.
 */
interface ModelStatus {
  id: string;
  name: string;
  contextWindow: number;
  /** Whether upstream marks this model as the one it recommends. */
  recommended?: boolean;
  /** The reasoning effort levels upstream declares for this model. */
  effortLevels?: string[];
  /** How many attachments one request may carry. */
  maxAttachments?: number;
  /** How many images one request may carry, when upstream declares a ceiling. */
  maxImages?: number;
  /** Upstream's own thinking mode, when it names one this plugin knows. */
  thinkingMode?: 'switchable' | 'forced_on' | 'forced_off' | 'hidden';
  /** Whether reasoning is on by default, when upstream says so. */
  thinkingDefault?: boolean;
  /** Upstream's own free-text hint for the model. */
  hint?: string;
  /** Upstream's own reasoning-summary setting, reported rather than applied. */
  reasoningSummary?: string;
  /** The upstream's own access state for this model, when it says. */
  accessState?: string;
}
/**
 * A limited-time activity the account can take part in.
 *
 * Upstream publishes it beside the plan; it is worth showing because it
 * changes what a request costs.
 */
interface ActivityStatus {
  /** The upstream's own headline. */
  subtitle: string;
  /** The upstream's own explanation. */
  tooltip?: string;
}
/**
 * How the account wants its allowance and its credits spent.
 *
 * Both flags are the upstream's own settings, read from the same document the
 * plan key comes from. They are reported rather than decided here: the plugin
 * shows the position the account holds and offers to change it, and the
 * upstream is what actually meters a request.
 */
interface PreferenceStatus {
  /** Whether credits may be spent once a plan window is exhausted. */
  fallbackEnabled?: boolean;
  /** Whether the picture and video endpoints spend paid credits first. */
  creditFirstForHighCost?: boolean;
  /** When these were last read, in milliseconds since the epoch. */
  updatedAtMs?: number;
  /** Why they could not be read, when they could not. */
  error?: string;
}
/**
 * A reset card the account holds.
 *
 * A reset card is what lets an account whose window is spent start a fresh
 * one, so the deadline is the fact worth showing: a card that is about to
 * expire is worth using, and a card that already expired is not worth
 * counting at all.
 */
interface ResetCardStatus {
  /** How many cards the account holds. */
  count: number;
  /** The cards themselves, soonest expiry first. */
  cards: {
    /** The card's own identifier. */
    id: string;
    /** The upstream's own label for the card, when it sends one. */
    label?: string;
    /** Where the card came from, e.g. `mcode_signin`. */
    sourceType?: string;
    /** When the card stops being usable, in milliseconds since the epoch. */
    expiresAtMs: number;
    /**
     * The handle the spend call needs beside the source type.
     *
     * A card is named upstream by the pair (`source_type`, `out_biz_no`). A
     * card listed without one can still be shown, but it cannot be spent, so
     * the card leaves the offer off rather than failing when pressed.
     */
    outBizNo?: string;
  }[];
}
/** The plan's two rolling usage windows, as the card reads them. */
interface RateLimitStatus {
  /** Whether the windows could be read. */
  state: 'ok' | 'unavailable' | 'expired' | 'signed-out';
  /** The short window (five hours on the plans seen so far). */
  interval?: {
    usedPercent: number;
    startAtMs: number;
    resetAtMs: number;
  };
  /** The weekly window. */
  weekly?: {
    usedPercent: number;
    startAtMs: number;
    resetAtMs: number;
  };
  /** When the windows were read, in milliseconds since the epoch. */
  updatedAtMs?: number;
  /** Why the plan has no windows, when the upstream said so plainly. */
  reason?: 'no-subscription';
  /** Why the windows could not be read. */
  error?: string;
}
/**
 * The account's usage profile, as the upstream summarizes it.
 *
 * This is the account's own history — how long it has been used, how much it
 * has consumed, how it ranks — and it is a different thing from the usage
 * this host has made, which the card reports separately.
 */
interface UsageProfileStatus {
  /** Whether the profile could be read. */
  state: 'ok' | 'unavailable';
  /** Days the summary window covers. */
  totalDays?: number;
  /** Days in the window that saw any usage. */
  activeDays?: number;
  /** Consecutive days of use up to today. */
  consecutiveDays?: number;
  /** Tokens consumed in the window, in the upstream's own wording. */
  totalTokenConsumed?: string;
  /** Where the account sits among other users, in percent. */
  rankingPercent?: number;
  /** The busiest day in the window. */
  mostActiveDay?: {
    date?: string;
    tokenCount?: string;
  };
  /** When the upstream last refreshed the summary. */
  updatedAt?: string;
  /** Why the profile could not be read. */
  error?: string;
}
/** The choices the generation endpoints offer, as the card needs them. */
interface GenerationOptions {
  /** The image models that can be asked for. */
  imageModels: string[];
  /** The aspect ratios an image can be made in. */
  imageAspectRatios: string[];
  /** The output areas an image can be made at. */
  imageAreas: string[];
  /** The video models that can be asked for. */
  videoModels: string[];
  /** The lengths a video can be, in seconds. */
  videoDurations: number[];
  /** The output resolutions a video can be made at. */
  videoResolutions: string[];
  /** The aspect ratios a video can be made in. */
  videoRatios: string[];
  /**
   * What each video model accepts, keyed by model id.
   *
   * The models do not accept the same choices, and the plan decides which
   * models an account may use at all; the card needs the per-model table so
   * a selection it offers is one the endpoint will take.
   */
  videoModelOptions?: Record<string, {
    durations: number[];
    resolutions: string[];
    ratios: string[];
  }>;
}
/** The reasoning-default setting and the models it actually takes hold in. */
interface ReasoningStatus {
  /** The chosen level, or '' when following each model's own default. */
  defaultLevel: string;
  /** Levels the plugin can choose from. */
  levels: string[];
  /** Per-model view of where the choice applies. */
  models: {
    id: string;
    effortLevels?: string[];
    /** '' when the model does not declare the chosen level. */
    appliedLevel?: string;
  }[];
}
/** What the card renders. */
interface StatusDocument {
  state: 'signed-in' | 'signed-out' | 'expired';
  /** Human-readable next step, present when not signed in. */
  hint?: string;
  /** Whole days until expiry; absent when unknown. */
  daysRemaining?: number;
  /** Traffic-light state for the expiry warning. */
  expiry?: 'healthy' | 'expiring' | 'expired';
  region?: string;
  /** Provenance of the model list. */
  catalogSource?: 'live' | 'fallback';
  catalogError?: string;
  models?: ModelStatus[];
  /** Whether a catalog refresh is in flight. */
  refreshing?: boolean;
  /** The account's credit balance, when it could be read. */
  credits?: CreditStatus;
  /** The plan's rolling usage windows, when they could be read. */
  rateLimit?: RateLimitStatus;
  /** What this host's requests have used. */
  usage?: UsageStatus;
  /** The daily check-in, when it could be read. */
  signin?: SigninStatus;
  /** How the plugin is signed in. */
  login?: LoginStatus;
  /** The account's usage profile, when it could be read. */
  usageProfile?: UsageProfileStatus;
  /** The plan the account subscribes to, when there is one. */
  plan?: PlanStatus;
  /** The limited-time activity the account can take part in, when there is one. */
  activity?: ActivityStatus;
  /** How the account wants its allowance and its credits spent, when known. */
  preferences?: PreferenceStatus;
  /** The reset cards the account holds, when it holds any. */
  resetCards?: ResetCardStatus;
  /** Why the reset cards could not be read, when they could not. */
  resetCardsError?: string;
  /** The facts a report needs, gathered in one place. */
  diagnostics?: DiagnosticsStatus;
  /** The accounts the pool holds, and which one serves requests. */
  pool?: PoolStatus;
  /** Whether the balance is drawn beside the composer. */
  showPill?: boolean;
  /** Active default options for direct H3 image-model calls in the model picker. */
  imageDefaults?: {
    aspectRatio: string;
    area: string;
  };
  /** The default reasoning level and where it applies. */
  reasoning?: ReasoningStatus;
  /** The choices the generation endpoints offer. */
  generation?: GenerationOptions;
  /** What the host offered the card the last time it looked. */
  capability?: {
    /** When the card reported it. */
    at: number;
    /** One entry per piece the card looked for. */
    findings: Record<string, string>;
  };
}
/** Inputs the document is derived from. */
interface StatusDeps {
  auth: {
    state: 'signed-in' | 'signed-out' | 'expired';
    daysRemaining?: number;
    expiry?: 'healthy' | 'expiring' | 'expired';
    reason?: string;
  };
  region: string;
  catalogSource: 'live' | 'fallback';
  catalogError?: string;
  models: ModelStatus[];
  refreshing: boolean;
  /** The account's credit balance, when the account API could be reached. */
  credits?: CreditStatus;
  /** The plan's rolling usage windows, when the open platform could be reached. */
  rateLimit?: RateLimitStatus;
  /** What this host's requests have used. */
  usage?: UsageStatus;
  /** The daily check-in, when the account API could be reached. */
  signin?: SigninStatus;
  /** How the plugin is signed in. */
  login?: LoginStatus;
  /** The account's usage profile, when the account API could be reached. */
  usageProfile?: UsageProfileStatus;
  /** The plan the account subscribes to, when there is one. */
  plan?: PlanStatus;
  /** The limited-time activity the account can take part in, when there is one. */
  activity?: ActivityStatus;
  /** How the account wants its allowance and its credits spent, when known. */
  preferences?: PreferenceStatus;
  /** The reset cards the account holds, when it holds any. */
  resetCards?: ResetCardStatus;
  /** Why the reset cards could not be read, when they could not. */
  resetCardsError?: string;
  /** The facts a report needs, gathered in one place. */
  diagnostics?: DiagnosticsStatus;
  /** The accounts the pool holds, and which one serves requests. */
  pool?: PoolStatus;
  /** Whether the balance is drawn beside the composer. */
  showPill?: boolean;
  /** Active default options for direct H3 image-model calls in the model picker. */
  imageDefaults?: {
    aspectRatio: string;
    area: string;
  };
  /** The default reasoning level and where it applies. */
  reasoning?: ReasoningStatus;
  /** The choices the generation endpoints offer. */
  generation?: GenerationOptions;
  /** What the host offered the card the last time it looked. */
  capability?: {
    /** When the card reported it. */
    at: number;
    /** One entry per piece the card looked for. */
    findings: Record<string, string>;
  };
}
/**
 * Build the card's status document.
 *
 * The three non-signed-in states carry different remedies, and the difference
 * is the whole point of the card: a user who has never installed the app needs
 * a different next step than one whose token simply aged out.
 */
declare function statusDocument(deps: StatusDeps): StatusDocument;
//#endregion
//#region src/generation.d.ts
/** The image models the endpoint serves. */
declare const IMAGE_MODELS: readonly ["MiniMax-H3-Image", "MiniMax-H3-Image-Highspeed"];
/** One generated image, as the endpoint reports it. */
interface GeneratedImage {
  /** Where the image is, valid for 24 hours. */
  url?: string;
  /** The image's bytes, when the endpoint was asked for them inline. */
  bytes?: Uint8Array;
  /** The media type of the bytes. */
  mediaType?: string;
  /** The size the endpoint actually produced, "宽x高". */
  size?: string;
  /** The prompt actually used, after the server's own enhancement. */
  revisedPrompt?: string;
}
/** What one image request produced. */
interface ImageGenerationResult {
  /** The images, in the order the endpoint returned them. */
  images: GeneratedImage[];
  /** How many were generated, as the endpoint counted them. */
  generatedImages?: number;
  /** Total tokens the generation used, when the endpoint reported them. */
  totalTokens?: number;
  /** The endpoint's own request id, useful when something went wrong. */
  requestId?: string;
}
//#endregion
//#region src/image-model.d.ts
/** Canonical metadata for each MiniMax H3 image generation model. */
interface ImageModelSpec {
  readonly id: (typeof IMAGE_MODELS)[number];
  readonly name: string;
  readonly description: string;
}
declare const IMAGE_MODEL_SPECS: readonly ImageModelSpec[];
declare const DEFAULT_IMAGE_ASPECT_RATIO = "auto";
declare const DEFAULT_IMAGE_AREA = "1K";
/** Local directory name under `dshHome()` for persisted generated images. */
declare const MINIMAX_IMAGES_DIRNAME = "minimax-images";
/** Resolve a model id to one of the canonical H3 image model ids, if it matches. */
declare function resolveCanonicalImageModelId(model: string | undefined): ImageModelSpec['id'] | undefined;
/** Whether `model` targets one of the MiniMax H3 image generation models. */
declare function isImageGenerationModel(model: string | undefined): boolean;
/** Model descriptors advertised in DSH's model picker. */
declare function listImageModels(provider: string): LlmModelInfo[];
/** Resolved metadata for one exact image model route (non-reasoning). */
declare function resolveImageModelInfo(provider: string, model: string): LlmResolvedModelInfo;
/** Remove framework-injected XML blocks that may ride inside a user message. */
declare function stripInjectedBlocks(text: string): string;
/**
 * Detect host auxiliary requests (session title generation, compaction) so
 * selecting an image model for a new session never spends image quota on a
 * title call.
 */
declare function detectAuxiliaryPurpose(options: GenerateOptions): 'session-title' | 'compaction' | undefined;
/**
 * Extract the real user prompt from a DSH conversation transcript.
 *
 * Prefers messages explicitly tagged `source.kind === 'user'`, which excludes
 * plugin-injected context (`source.kind === 'plugin'`) and tool results
 * (`source.kind === 'tool'`). Falls back to content heuristics when a caller
 * constructs messages without `source`.
 */
declare function extractImagePrompt(messages: readonly Message[] | undefined): string;
/** Parsed prompt plus effective image generation parameters. */
interface ParsedImageRequest {
  prompt: string;
  aspectRatio: string;
  area: string;
  count: number;
}
/** Validate an aspect ratio against MiniMax H3's supported list. */
declare function normalizeAspectRatio(value: unknown): string | undefined;
/** Validate an output area (`1K` / `2K` / `4K`) against MiniMax H3's list. */
declare function normalizeImageArea(value: unknown): string | undefined;
/**
 * Parse optional inline directives (`--ar 16:9`, `--2k`, `--area 4K`, `--n 2`)
 * out of a user's prompt while keeping defaults from the composer pill.
 */
declare function parseImagePromptDirectives(rawPrompt: string, defaults?: {
  aspectRatio?: string;
  area?: string;
}): ParsedImageRequest;
/** Build a short text reply for auxiliary host requests without generating images. */
declare function buildAuxiliaryReply(purpose: 'session-title' | 'compaction', options: GenerateOptions): string;
/** Persist generated image bytes under `~/.dsh/minimax-images/`. */
declare function saveImageToLocalDir(bytes: Uint8Array, mediaType: string, index: number, options?: {
  dir?: string;
  now?: Date;
  env?: NodeJS.ProcessEnv;
}): Promise<string>;
/** One materialized generated image ready for Markdown output. */
interface MaterializedImage {
  /** Local file path on disk, when saving succeeded. */
  localPath?: string;
  /** Fallback remote URL, when local save failed. */
  url?: string;
  size?: string;
  revisedPrompt?: string;
}
/** Format generated images and metadata into Markdown rendered by DSH chat. */
declare function formatImageResponseMarkdown(params: {
  model: string;
  aspectRatio: string;
  area: string;
  images: readonly MaterializedImage[];
  totalTokens?: number;
}): string;
/** One completed image generation handled by the plugin host layer. */
interface ImageModelRunResult {
  images: MaterializedImage[];
  totalTokens?: number;
  requestId?: string;
}
/** Host callback invoked when an image model is called from the model picker. */
type ImageModelExecutor = (request: {
  model: ImageModelSpec['id'];
  prompt: string;
  aspectRatio: string;
  area: string;
  count: number;
  signal?: AbortSignal;
}) => Promise<ImageModelRunResult>;
/** Options for streaming an image generation call through `LlmAdapter`. */
interface ImageStreamBridgeOptions {
  /** Read current default aspect ratio and output area. */
  getDefaults: () => {
    aspectRatio: string;
    area: string;
  };
  /** Execute the actual MiniMax H3 image generation and persistence. */
  execute: ImageModelExecutor;
}
/**
 * Helper to turn raw `generateImages` output into persisted local files plus
 * optional DSH attachment copies.
 */
declare function materializeGeneratedImages(result: ImageGenerationResult, deps: {
  download: (url: string) => Promise<{
    bytes: Uint8Array;
    mediaType: string;
  }>;
  saveAttachment?: (bytes: Uint8Array, mediaType: string) => Promise<unknown>;
  saveLocal?: (bytes: Uint8Array, mediaType: string, index: number) => Promise<string>;
}): Promise<ImageModelRunResult>;
/** Stream one model-picker request targeted at a MiniMax H3 image model. */
declare function streamImageModelCall(options: GenerateOptions, bridge: ImageStreamBridgeOptions): AsyncIterable<StreamChunk>;
//#endregion
//#region src/adapter.d.ts
/** How long a silent stream may last before the transport gives up. */
declare const MINIMAX_STREAM_IDLE_TIMEOUT_MS: number;
/** Options for building the provider. */
interface AdapterOptions {
  catalog: MinimaxCatalog;
  /** Region whose gateway the models are served from. */
  region: () => MinimaxRegion;
  /** Live token, read fresh per call so a re-login takes effect at once. */
  resolveApiKey: () => Promise<string | undefined>;
  /**
   * Live token for the `Authorization` header, read synchronously because the
   * model descriptors that carry it are built inside `getModels()`.
   */
  bearerToken: () => string | undefined;
  /**
   * Called with the usage the gateway reported for a finished request.
   *
   * The counters come from the upstream response, not from an estimate of the
   * transcript, so what is reported is what was actually billed.
   */
  onUsage?: (model: string, usage: ModelUsage) => void;
  /**
   * Resolve the host's durable attachment service at request time.
   *
   * Required for image input: without it the pi-ai adapter rejects any message
   * carrying an image with `UNSUPPORTED_CONTENT`, because it cannot turn a
   * durable reference into request bytes. Optional here only so a host that
   * provides no such service can still load this plugin and serve text.
   */
  resolveAttachments?: PiAiAdapterOptions['resolveAttachments'];
  /** Bridge one attachment into the current tool execution world. */
  resolveImageAccess?: PiAiAdapterOptions['resolveImageAccess'];
  /**
   * Optional direct image-generation bridge. When supplied, H3 image models
   * are advertised in DSH's model picker and intercepted before reaching the
   * text chat gateway.
   */
  imageGeneration?: ImageStreamBridgeOptions;
}
/** What {@link createMinimaxCodeAdapter} hands back. */
interface AdapterBundle {
  /**
   * The adapter the host registers.
   *
   * It is the pi-ai adapter itself, or a wrapper around it that copies the
   * usage counters out of the stream.
   */
  adapter: LlmAdapter;
  /** Drop cached profiles so the next pick rebuilds them. */
  invalidate: () => void;
}
/**
 * Build the DSH adapter that serves the catalog.
 *
 * The model list is rebuilt on demand rather than snapshotted, which is what
 * lets a refresh upstream appear without restarting the host.
 *
 * @param options - Catalog, region and token resolution.
 * @returns The adapter plus a way to drop its cached profiles.
 */
declare function createMinimaxCodeAdapter(options: AdapterOptions): AdapterBundle;
//#endregion
//#region src/index.d.ts
declare const name = "dsh-minimax-connect";
/** Services this plugin needs before it can serve anything. */
declare const inject: string[];
/**
 * Compose the plugin.
 *
 * The credential is re-read on every request rather than cached at start: the
 * desktop app refreshes its token independently, and a long-lived host would
 * otherwise pin an expired one for the rest of the process.
 *
 * @param ctx - Service container.
 */
declare function apply(ctx: Context): void;
//#endregion
export { type AuthState, type CatalogModel, type ReasoningStatus, type CatalogSource, type Credential, type CreditSummary, DEFAULT_IMAGE_AREA, DEFAULT_IMAGE_ASPECT_RATIO, DEVICE_CODE_GRANT, DEVICE_CODE_PATH, type DesktopAuthState, type DeviceLoginState, EMPTY_USAGE, FALLBACK_MODELS, IMAGE_MODEL_SPECS, MEMBERSHIP_PATH, MINIMAXCODE_PROVIDER_ID, MINIMAX_ACTION_PATH, MINIMAX_AUTH_FILENAME, MINIMAX_DATA_DIR, MINIMAX_GATEWAYS, MINIMAX_IMAGES_DIRNAME, MINIMAX_OAUTH_CLIENT_ID, MINIMAX_REGIONS, MINIMAX_STATUS_PATH, MINIMAX_STREAM_IDLE_TIMEOUT_MS, MODEL_PRICES, MinimaxCatalog, MinimaxCredits, type MinimaxRegion, type ModelUsage, type OAuthCredential, type OAuthState, PLUGIN_CREDENTIAL_FILENAME, PLUGIN_STATE_FILENAME, type PlanSummary, type PluginCredential, type PluginState, REMAINS_PERCENT_PATH, RESET_CARD_LIST_PATH, type RateLimitWindows, type ResetCard, SIGNIN_CLAIM_PATH, SIGNIN_CLAIM_RESULT, SIGNIN_CYCLE_DAYS, SIGNIN_DAY_STATUS, SIGNIN_PANEL_PATH, type SigninClaim, type SigninDay, type SigninPanel, type StatusDocument, type TokenClaims, UsageMeter, apply, authPath, bearerToken, buildAuxiliaryReply, catalogUrl, chatBaseUrl, claimSignin, createMinimaxCodeAdapter, dataDir, daysRemaining, decodeClaims, deletePluginCredential, detectAuxiliaryPurpose, dshHome, ensureOAuthCredential, estimateCny, expiresInMs, expiryLevel, extractImagePrompt, fetchCreditSummary, fetchMembershipDocument, fetchRateLimitWindows, fetchResetCards, fetchSigninPanel, formatImageResponseMarkdown, inject, isImageGenerationModel, listImageModels, localDay, makePkce, materializeGeneratedImages, name, normalizeAspectRatio, normalizeImageArea, parseAuthDocument, parseCatalog, parseCreditSummary, parseImagePromptDirectives, parseOAuthDocument, parsePlanSummary, parseRateLimitWindows, parseResetCards, parseSigninClaim, parseSigninPanel, pluginCredentialPath, pluginStatePath, pollDeviceLogin, priceFor, readCredential, readDesktopAuthState, readOAuthCredential, readPluginCredential, readPluginState, refreshPluginCredential, resolveCanonicalImageModelId, resolveImageModelInfo, saveImageToLocalDir, startDeviceLogin, statusDocument, streamImageModelCall, stripInjectedBlocks, timezoneId, writePluginCredential, writePluginState };