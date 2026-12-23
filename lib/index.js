import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { createProvider } from "@earendil-works/pi-ai";
import { anthropicMessagesApi } from "@earendil-works/pi-ai/api/anthropic-messages.lazy";
import { LlmAdapter, resolveImageAttachmentAccess, resolveRetryPolicy } from "@deepseek-ai/dsh-llm";
import { PiAiAdapter } from "@deepseek-ai/dsh-llm-pi-ai";
import { createHash, randomBytes } from "node:crypto";
import { CREDENTIAL_RETRY_MS, accountById, cooldownFor as accountCooldownFor, emptyPool, findAccount, isAvailable, orderAccounts, poolPath, readPool, shouldRotate, upsertAccount, writePool } from "./pool.js";
import { RotatingAdapter } from "./rotate.js";
import { appendCredentialEvent, logCredentialFailure } from "./credential-log.js";
import { maskPhoneLabel } from "./account-label.js";
import { createRefreshGate, isStaleRefusal, refreshKey } from "./credential-rotation.js";
//#region src/auth.ts
/**
* Reading the MiniMax Code desktop app's own sign-in.
*
* The desktop app persists its bearer token as plaintext JSON under its data
* directory. This module reads that file, decodes the JWT without verifying it
* (the signature exists to stop *tampering*, and nobody tampers with a token we
* only ever send back to the issuer), and reports expiry so the UI can warn
* before the models go dark.
*
* Nothing here performs a login, a refresh, or any write. The token's lifetime
* is owned by the desktop app: renewing it means signing in there again, which
* is a deliberate step the user takes in the app, never one this plugin makes
* on their behalf.
*
* @module dsh-minimax-connect/auth
*/
/** File the desktop app writes its runtime auth context into. */
const MINIMAX_AUTH_FILENAME = "local-runtime.auth.json";
/** Directory holding it, relative to the user's home. */
const MINIMAX_DATA_DIR = ".minimax";
/** Region-specific gateways the desktop app ships with. */
const MINIMAX_GATEWAYS = {
	cn: "https://agent.minimax.cn",
	io: "https://agent.minimax.io",
	com: "https://agent.minimaxi.com"
};
/** Every region, for a fallback sweep when the configured one fails. */
const MINIMAX_REGIONS = [
	"cn",
	"io",
	"com"
];
/**
* Base URL for pi-ai's anthropic client on a region gateway.
*
* This must stop *before* the API version segment: the Anthropic SDK appends
* `/v1/messages` itself, so a base ending in `/v1` produced the doubled path
* `/mavis/api/v1/llm/v1/v1/messages`, which the gateway answers with
* `503 direct_route_not_configured`. The correct request URL is therefore
* `<this>/v1/messages`.
*/
function chatBaseUrl(region) {
	return `${MINIMAX_GATEWAYS[region]}/mavis/api/v1/llm`;
}
/**
* The build environment the catalog is asked for.
*
* The desktop app sends `region` and `buildEnv` beside the request (its
* `official-model-config-sync`, measured in the 3.1.23 app on 2026-12-04), and
* the plugin now sends the same pair so an answer upstream ever serves per
* environment is the answer this plugin gets. With and without the parameters
* the answer was byte-identical on that day, so this changes nothing today.
*/
const CATALOG_BUILD_ENV = "prod";
/** Base URL of the authoritative model catalog on a region gateway. */
function catalogUrl(region) {
	const url = new URL(`${MINIMAX_GATEWAYS[region]}/mavis/api/v1/models`);
	url.searchParams.set("region", region);
	url.searchParams.set("buildEnv", CATALOG_BUILD_ENV);
	return url.toString();
}
/** Default data directory, honouring the app's own override variables. */
function dataDir(env = process.env) {
	return env.MINIMAX_DATA_DIR ?? env.MAVIS_DATA_DIR ?? join(homedir(), ".minimax");
}
/** Absolute path of the auth file this plugin reads. */
function authPath(env = process.env) {
	return join(dataDir(env), MINIMAX_AUTH_FILENAME);
}
/**
* Decode a JWT payload without verifying its signature.
*
* Only the expiry is trusted, and only to decide how loudly to warn: a token we
* cannot parse is reported as malformed rather than silently accepted, and a
* token that verifies as expired is reported as expired rather than sent. The
* issuer remains the sole authority on both questions.
*/
function decodeClaims(token) {
	const parts = token.split(".");
	if (parts.length !== 3) return void 0;
	try {
		const payload = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8"));
		if (typeof payload.exp !== "number") return void 0;
		const user = payload.user;
		const claims = { exp: payload.exp };
		if (typeof user?.id === "string") claims.userId = user.id;
		if (typeof user?.name === "string") claims.name = user.name;
		return claims;
	} catch {
		return;
	}
}
/** Milliseconds until the token expires; negative once it has. */
function expiresInMs(claims, now = Date.now()) {
	return claims.exp * 1e3 - now;
}
/** Warn inside the last day, and treat anything past it as already gone. */
const EXPIRING_THRESHOLD_MS = 864e5;
/** Classify a token's remaining lifetime for display. */
function expiryLevel(claims, now = Date.now()) {
	const remaining = expiresInMs(claims, now);
	if (remaining <= 0) return "expired";
	if (remaining <= EXPIRING_THRESHOLD_MS) return "expiring";
	return "healthy";
}
/** Whole days left, rounded up so 1 hour reads as "1 day", not "0 days". */
function daysRemaining(claims, now = Date.now()) {
	const remaining = expiresInMs(claims, now);
	return remaining <= 0 ? 0 : Math.ceil(remaining / 864e5);
}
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
function parseAuthDocument(text, now = Date.now()) {
	let parsed;
	try {
		parsed = JSON.parse(text);
	} catch {
		return {
			state: "signed-out",
			reason: "unreadable"
		};
	}
	const token = parsed.auth?.accessToken;
	if (typeof token !== "string" || token.length === 0) return {
		state: "signed-out",
		reason: "not-signed-in"
	};
	const claims = decodeClaims(token);
	if (claims === void 0) return {
		state: "signed-out",
		reason: "malformed"
	};
	if (expiresInMs(claims, now) <= 0) return {
		state: "expired",
		expiresAtMs: claims.exp * 1e3
	};
	return {
		state: "signed-in",
		credential: {
			token,
			claims,
			updatedAtMs: typeof parsed.updatedAtMs === "number" ? parsed.updatedAtMs : void 0
		}
	};
}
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
async function readCredential(env = process.env, now = Date.now()) {
	let text;
	try {
		text = await readFile(authPath(env), "utf8");
	} catch {
		return {
			state: "signed-out",
			reason: "app-missing"
		};
	}
	return parseAuthDocument(text, now);
}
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
function bearerToken(env = process.env, now = Date.now()) {
	let text;
	try {
		text = readFileSync(authPath(env), "utf8");
	} catch {
		return;
	}
	const state = parseAuthDocument(text, now);
	return state.state === "signed-in" ? state.credential.token : void 0;
}
/**
* Inert pi-ai auth plane.
*
* The minimaxcode route authenticates only through `resolveApiKey`, which reads
* the desktop app's token per request, so pi-ai's own credential lifecycle and
* ambient discovery must never manufacture a credential for it — otherwise a
* stale or absent store would shadow the real token.
*
* `PiAiAdapterOptions.auth` is required and takes the pi-ai pair
* `{ credentials, authContext }`, not a request-shaped object; every ambient
* question here answers "nothing stored, nothing set", and a login is refused
* outright rather than silently accepted.
*/
const INERT_AUTH = {
	credentials: {
		async read() {},
		async list() {
			return [];
		},
		async modify() {
			throw new Error("dsh-minimax-connect: the minimaxcode route has no pi-ai credential lifecycle");
		},
		async delete() {}
	},
	authContext: {
		async env() {},
		async fileExists() {
			return false;
		}
	}
};
/** Provider id registered with DSH, distinct from the upstream one. */
const MINIMAXCODE_PROVIDER_ID = "minimaxcode";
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
const FALLBACK_MODELS = [
	{
		id: "MiniMax-M4",
		name: "M4",
		contextWindow: 1e6,
		maxOutputTokens: 128e3,
		toolCall: true,
		reasoning: true,
		inputModalities: [
			"text",
			"image",
			"video"
		],
		attachment: true,
		reasoningOptional: false,
		thinkingMode: "forced_on",
		recommended: true,
		variants: {
			adaptive: true,
			noneThinking: false
		},
		effortLevels: [
			"default",
			"low",
			"medium",
			"high",
			"xhigh",
			"max"
		],
		defaultEffort: "default",
		capabilities: {
			maxAttachmentsCount: 4,
			maxImageBytesInline: 10485760,
			maxVideoBytesInline: 52428800,
			maxRequestBodyBytes: 67108864,
			supportFilesApi: true,
			filesApiUploadEndpoint: "/v1/files/upload"
		}
	},
	{
		id: "MiniMax-M3",
		name: "M3",
		contextWindow: 1e6,
		maxOutputTokens: 128e3,
		toolCall: true,
		reasoning: true,
		inputModalities: [
			"text",
			"image",
			"video"
		],
		attachment: true,
		reasoningOptional: true,
		thinkingMode: "switchable",
		thinkingDefault: true,
		variants: {
			adaptive: true,
			noneThinking: true
		},
		capabilities: {
			maxAttachmentsCount: 9,
			maxImageBytesInline: 10485760,
			maxVideoBytesInline: 52428800,
			maxRequestBodyBytes: 67108864,
			supportFilesApi: true,
			filesApiUploadEndpoint: "/v1/files/upload"
		}
	},
	{
		id: "MiniMax-M3.1-Flash",
		name: "M3.1-Flash",
		contextWindow: 1e6,
		maxOutputTokens: 128e3,
		toolCall: true,
		reasoning: true,
		inputModalities: [
			"text",
			"image",
			"video"
		],
		attachment: true,
		reasoningOptional: false,
		thinkingMode: "forced_on",
		variants: {
			adaptive: true,
			noneThinking: true
		},
		effortLevels: [
			"default",
			"low",
			"medium",
			"high",
			"xhigh",
			"max"
		],
		defaultEffort: "default",
		capabilities: {
			maxAttachmentsCount: 4,
			maxImageBytesInline: 10485760,
			maxVideoBytesInline: 52428800,
			maxRequestBodyBytes: 67108864,
			supportFilesApi: true,
			filesApiUploadEndpoint: "/v1/files/upload"
		}
	}
];
/** Whether two effort level lists name the same levels in the same order. */
function sameEffortLevels(a, b) {
	if (a === void 0 || b === void 0) return a === b;
	return a.length === b.length && a.every((value, index) => value === b[index]);
}
/** Whether two capability blocks declare the same limits. */
function sameCapabilities(a, b) {
	if (a === void 0 || b === void 0) return a === b;
	return a.maxAttachmentsCount === b.maxAttachmentsCount && a.maxImageBytesInline === b.maxImageBytesInline && a.maxVideoBytesInline === b.maxVideoBytesInline && a.maxRequestBodyBytes === b.maxRequestBodyBytes && a.supportFilesApi === b.supportFilesApi && a.filesApiUploadEndpoint === b.filesApiUploadEndpoint && a.maxImagesPerRequest === b.maxImagesPerRequest && a.supportJsonObjectOutput === b.supportJsonObjectOutput;
}
/** Whether two hint maps name the same windows with the same hints. */
function sameHints(a, b) {
	if (a === void 0 || b === void 0) return a === b;
	const keys = Object.keys(a);
	return keys.length === Object.keys(b).length && keys.every((key) => a[key] === b[key]);
}
/** Model with the same id, from a newer snapshot. */
function sameCatalog(a, b) {
	if (a.length !== b.length) return false;
	return a.every((model, index) => {
		const other = b[index];
		return model.id === other.id && model.contextWindow === other.contextWindow && model.toolCall === other.toolCall && model.reasoning === other.reasoning && model.attachment === other.attachment && model.reasoningOptional === other.reasoningOptional && model.thinkingMode === other.thinkingMode && model.thinkingDefault === other.thinkingDefault && sameEffortLevels(model.effortLevels, other.effortLevels) && model.variants?.adaptive === other.variants?.adaptive && model.variants?.noneThinking === other.variants?.noneThinking && model.defaultEffort === other.defaultEffort && model.recommended === other.recommended && model.hint === other.hint && model.reasoningSummary === other.reasoningSummary && sameHints(model.contextWindowHints, other.contextWindowHints) && sameCapabilities(model.capabilities, other.capabilities);
	});
}
/**
* Keep only the models this plugin may serve.
*
* A model upstream marks `enabled: false` is one the app itself withholds
* (`model-availability` filters on exactly that field, measured in the 3.1.23
* app on 2026-12-04), so serving it here would offer a model the account
* cannot reach.
*/
function usable(id, raw) {
	return id.length > 0 && typeof raw === "object" && raw !== null && raw.enabled !== false;
}
/**
* One field that upstream may spell two ways.
*
* The app's own reader accepts a snake_case field and its camelCase twin, and
* rejects the field outright when both are present and disagree — so a
* conflicting pair is read as "upstream said nothing" here too, rather than
* one of the two winning by accident.
*
* @param primary - The snake_case spelling.
* @param legacy - The camelCase spelling.
* @returns The value, or `undefined` when absent or contradictory.
*/
function aliasValue(primary, legacy) {
	if (primary !== void 0 && legacy !== void 0 && !isDeepStrictEqual(primary, legacy)) return void 0;
	return primary !== void 0 ? primary : legacy;
}
/** A non-empty string, trimmed, or `undefined`. */
function nonEmptyString(value) {
	return typeof value === "string" && value.trim().length > 0 ? value.trim() : void 0;
}
/**
* The windows upstream offers for a model, in tokens.
*
* Read the way the app reads them: positive integers only, no duplicates, and
* an empty list means "upstream offers none" rather than "upstream offers
* nothing usable". A list that breaks those rules is rejected whole, so a
* malformed entry cannot quietly become the model's ceiling.
*
* @param raw - The upstream model entry.
* @returns The offered windows, or `undefined` when upstream offers none.
*/
function readContextWindowOptions(raw) {
	const value = aliasValue(raw.context_window_options, raw.contextWindowOptions);
	if (!Array.isArray(value)) return void 0;
	const sizes = [];
	for (const item of value) {
		if (typeof item !== "number" || !Number.isSafeInteger(item) || item <= 0 || item > 2147483647) return void 0;
		sizes.push(item);
	}
	if (new Set(sizes).size !== sizes.length) return void 0;
	return sizes.length > 0 ? sizes : void 0;
}
/**
* The window the gateway actually enforces.
*
* Upstream reports two different numbers, and they mean different things:
* `limit.context` is the *default* window — the billing tier boundary, above
* which input costs more — while `context_window_options` lists every window
* the gateway will accept, the largest being the hard ceiling.
*
* Measured against the live gateway on 2026-10-25: a prompt of 946,206 tokens
* was served normally, and one of ~1,050,000 was refused with
* `invalid params, context window exceeds limit (2013)`. The ceiling is
* therefore the largest option, not `limit.context`.
*
* Declaring the default instead of the ceiling is not a cosmetic difference:
* the adapter compares the gateway's own token count against this number, so a
* conversation that runs past 512k is reported as a context overflow on every
* turn even though the gateway answers it perfectly well.
*
* @param limit - The upstream `limit` block, already read.
* @param options - The windows upstream offers, already read.
* @returns The window to declare, in tokens.
*/
function readContextWindow(limit, options) {
	if (options !== void 0) return Math.max(...options);
	return typeof limit.context === "number" ? limit.context : 2e5;
}
/**
* What upstream's `thinking_config` says, read the way the app reads it.
*
* The app accepts four modes and drops `mode` for anything else, and it accepts
* `default_value` only as the *string* `'true'` or `'false'` — a boolean there
* is rejected, not coerced. Both rules are mirrored so the plugin and the app
* can never disagree about what a model allows.
*
* @param raw - The upstream model entry.
* @returns The mode and default, each present only when upstream stated one.
*/
function readThinkingConfig(raw) {
	const block = raw.thinking_config;
	if (typeof block !== "object" || block === null || Array.isArray(block)) return {};
	const config = block;
	const mode = config.mode;
	const known = mode === "switchable" || mode === "forced_on" || mode === "forced_off" || mode === "hidden";
	const rawDefault = aliasValue(config.default_value, config.defaultValue);
	const defaultValue = rawDefault === "true" ? true : rawDefault === "false" ? false : void 0;
	return {
		...known ? { mode } : {},
		...defaultValue === void 0 ? {} : { defaultValue }
	};
}
/**
* The two-valued view of a thinking mode, kept for the models that only ever
* said one of two things.
*
* `switchable` is the only mode whose reasoning can be turned off; `forced_on`
* leaves it required. `forced_off` and `hidden` answer a different question
* than "is it optional", so they leave this `undefined` and are decided on
* through {@link ThinkingMode} instead.
*/
function reasoningOptionalFor(mode) {
	if (mode === "switchable") return true;
	if (mode === "forced_on") return false;
}
/**
* Upstream's own `thinking` block, when it sends one.
*
* The app reads the effort fields from here as well as from the model's top
* level (`thinking.effortOptions`, `thinking.defaultEffort`), so the block is
* handed to those readers rather than ignored.
*
* @param raw - The upstream model entry.
* @returns The block, or an empty record when upstream sends none.
*/
function readThinkingBlock(raw) {
	const block = raw.thinking;
	return typeof block === "object" && block !== null && !Array.isArray(block) ? block : {};
}
/**
* Read upstream's effort levels.
*
* The levels are recorded as upstream names them; the adapter turns them into
* pi-ai's level map, so a level the plugin does not know is still carried
* through rather than dropped. A list that repeats a level, or carries
* something that is not a name, is rejected whole — the app rejects it too, and
* a half-read list would offer the host levels the gateway does not serve.
*
* A rejected list is reported as rejected rather than as absent, because the
* app also refuses to read a default effort beside it: a default chosen from a
* list that never arrived is a default nobody declared.
*
* @param raw - The upstream model entry.
* @param thinking - Upstream's `thinking` block, already read.
* @returns The declared levels, and whether upstream's list was rejected.
*/
function readEffortLevels(raw, thinking) {
	const value = aliasValue(raw.effort_options, thinking.effortOptions);
	if (value === void 0) return { rejected: false };
	if (!Array.isArray(value)) return { rejected: true };
	const names = [];
	for (const item of value) {
		const name = nonEmptyString(item);
		if (name === void 0) return { rejected: true };
		names.push(name);
	}
	if (new Set(names).size !== names.length) return { rejected: true };
	return names.length > 0 ? {
		levels: names,
		rejected: false
	} : { rejected: false };
}
/**
* Read upstream's default effort.
*
* The app refuses a default the model does not declare among its levels, and
* refuses to read one at all when the level list itself was rejected — so a
* default that names a level the model does not serve is dropped rather than
* published as something the gateway would answer with a 400.
*
* @param raw - The upstream model entry.
* @param thinking - Upstream's `thinking` block, already read.
* @param levels - The levels upstream declares, already read.
* @returns The default effort, or undefined when upstream names none.
*/
function readDefaultEffort(raw, thinking, levels) {
	const effort = nonEmptyString(aliasValue(raw.default_effort, thinking.defaultEffort));
	if (effort === void 0) return void 0;
	return levels !== void 0 && !levels.includes(effort) ? void 0 : effort;
}
/**
* Read upstream's `capabilities` block.
*
* The limits are the gateway's own, measured against the live endpoint on
* 2026-12-03: `MiniMax-M3` accepts 9 attachments per request, `M3.1-Flash`
* and `M4` accept 4, an inline image may be 10MiB, an inline video 50MiB, and
* the whole request body 64MiB.
*
* @param raw - The upstream model entry.
* @returns The declared limits, or undefined when upstream declares none.
*/
function readCapabilities(raw) {
	const block = raw.capabilities;
	if (typeof block !== "object" || block === null) return void 0;
	const source = block;
	const capabilities = {};
	if (typeof source.max_attachments_count === "number") capabilities.maxAttachmentsCount = source.max_attachments_count;
	if (typeof source.max_image_bytes_inline === "number") capabilities.maxImageBytesInline = source.max_image_bytes_inline;
	if (typeof source.max_video_bytes_inline === "number") capabilities.maxVideoBytesInline = source.max_video_bytes_inline;
	if (typeof source.max_request_body_bytes === "number") capabilities.maxRequestBodyBytes = source.max_request_body_bytes;
	if (typeof source.support_files_api === "boolean") capabilities.supportFilesApi = source.support_files_api;
	if (typeof source.files_api_upload_endpoint === "string") capabilities.filesApiUploadEndpoint = source.files_api_upload_endpoint;
	if (typeof source.max_images_per_request === "number" && Number.isSafeInteger(source.max_images_per_request) && source.max_images_per_request > 0) capabilities.maxImagesPerRequest = source.max_images_per_request;
	if (typeof source.support_json_object_output === "boolean") capabilities.supportJsonObjectOutput = source.support_json_object_output;
	return Object.keys(capabilities).length > 0 ? capabilities : void 0;
}
/**
* Read upstream's `variants` block.
*
* The block lists the thinking forms the desktop app offers for the model,
* keyed by its own name: `none-thinking` carries
* `{"thinking": {"type": "disabled"}}` and `thinking` carries
* `{"thinking": {"type": "adaptive"}}`.
*
* Only the adaptive form is reported as usable. The disabled form is listed
* even for a model whose `thinking_config.mode` is `forced_on` — upstream
* offers the entry, but the gateway refuses it with
* `400 ... requires adaptive thinking` (measured on 2026-12-03), so the
* catalog's own list is not the authority on that and `thinking_config` is.
*
* @param raw - The upstream model entry.
* @returns The declared forms, or undefined when upstream declares none.
*/
function readThinkingVariants(raw) {
	const block = raw.variants;
	if (typeof block !== "object" || block === null) return void 0;
	const variants = {
		adaptive: false,
		noneThinking: false
	};
	for (const value of Object.values(block)) {
		if (typeof value !== "object" || value === null) continue;
		const entry = value;
		if (entry.disabled === true) continue;
		const thinking = entry.thinking;
		if (typeof thinking !== "object" || thinking === null) continue;
		const type = thinking.type;
		if (type === "adaptive") variants.adaptive = true;
		if (type === "disabled") variants.noneThinking = true;
	}
	return variants.adaptive || variants.noneThinking ? variants : void 0;
}
/**
* Read upstream's `context_window_option_hints`.
*
* Upstream annotates each window it offers — e.g. the 1,000,000-token window
* is hinted `higher_usage`, meaning a request that long costs more. The hints
* are keyed by the window size, so the plugin keeps them keyed the same way.
*
* The app accepts a hint block only when every key names a window the model
* actually offers and every value is `higher_usage`, and rejects the whole
* block otherwise. The same rule is applied here: a half-valid block would
* tell the person a window costs more (or less) than upstream says it does.
*
* @param raw - The upstream model entry.
* @param options - The windows upstream offers, already read.
* @returns The hints, or undefined when upstream declares none.
*/
function readContextWindowHints(raw, options) {
	const block = aliasValue(raw.context_window_option_hints, raw.contextWindowOptionHints);
	if (typeof block !== "object" || block === null || Array.isArray(block)) return void 0;
	const entries = Object.entries(block);
	if (options === void 0 || entries.length === 0) return void 0;
	const hints = {};
	for (const [size, hint] of entries) {
		const window = Number(size);
		if (!Number.isSafeInteger(window) || window <= 0 || String(window) !== size) return void 0;
		if (!options.includes(window) || hint !== "higher_usage") return void 0;
		hints[size] = hint;
	}
	return hints;
}
/** Upstream's own free-text hint for the model, when it sends one. */
function readHint(raw) {
	return nonEmptyString(raw.hint);
}
/**
* Upstream's `options.reasoningSummary`, when it sends one.
*
* Read and reported, never applied: it says how reasoning is summarised in the
* answer, and pi-ai carries that on a per-request option the plugin's profile
* does not reach.
*/
function readReasoningSummary(raw) {
	const options = raw.options;
	if (typeof options !== "object" || options === null || Array.isArray(options)) return void 0;
	return nonEmptyString(options.reasoningSummary);
}
/** Whether upstream marks this model as the one it recommends. */
function readRecommended(raw) {
	return aliasValue(raw.advisor_recommended, raw.advisorRecommended) === true;
}
/** Read the fields the upstream sends, tolerating their absence. */
function readModel(id, raw) {
	const limit = raw.limit ?? {};
	const modalities = raw.modalities ?? {};
	const input = Array.isArray(modalities.input) ? modalities.input.filter((m) => typeof m === "string") : ["text"];
	const options = readContextWindowOptions(raw);
	const contextWindow = readContextWindow(limit, options);
	const capabilities = readCapabilities(raw);
	const variants = readThinkingVariants(raw);
	const thinking = readThinkingBlock(raw);
	const thinkingConfig = readThinkingConfig(raw);
	const efforts = readEffortLevels(raw, thinking);
	const effortLevels = efforts.levels;
	const defaultEffort = efforts.rejected ? void 0 : readDefaultEffort(raw, thinking, effortLevels);
	const contextWindowHints = readContextWindowHints(raw, options);
	const hint = readHint(raw);
	const reasoningSummary = readReasoningSummary(raw);
	const recommended = readRecommended(raw);
	return {
		id,
		name: typeof raw.name === "string" ? raw.name : id,
		contextWindow,
		maxOutputTokens: typeof limit.output === "number" ? limit.output : void 0,
		toolCall: raw.tool_call === true,
		reasoning: raw.reasoning === true,
		inputModalities: input,
		attachment: raw.attachment === true || input.includes("image"),
		reasoningOptional: reasoningOptionalFor(thinkingConfig.mode),
		...thinkingConfig.mode === void 0 ? {} : { thinkingMode: thinkingConfig.mode },
		...thinkingConfig.defaultValue === void 0 ? {} : { thinkingDefault: thinkingConfig.defaultValue },
		...effortLevels === void 0 ? {} : { effortLevels },
		...capabilities === void 0 ? {} : { capabilities },
		...variants === void 0 ? {} : { variants },
		...defaultEffort === void 0 ? {} : { defaultEffort },
		...recommended ? { recommended: true } : {},
		...contextWindowHints === void 0 ? {} : { contextWindowHints },
		...hint === void 0 ? {} : { hint },
		...reasoningSummary === void 0 ? {} : { reasoningSummary }
	};
}
/**
* Order the models the way upstream asks for.
*
* Upstream publishes a `model_order` beside the models themselves — on
* 2026-12-03 it read `MiniMax-M4, MiniMax-M3.1-Flash, MiniMax-M3`, putting
* the model it recommends first. The order the models happen to be keyed in
* is not that order, and the picker shows them in the order it receives them,
* so upstream's own order is applied here.
*
* A model upstream orders but does not describe, or describes but does not
* order, keeps a sane place: ordered models first in upstream's order, then
* the rest in the order they were keyed.
*
* @param models - The models as upstream keyed them.
* @param order - Upstream's `model_order`, when it published one.
* @returns The models in upstream's order.
*/
function orderModels(models, order) {
	if (order === void 0 || order.length === 0) return models;
	const byId = new Map(models.map((model) => [model.id, model]));
	const ordered = [];
	for (const id of order) {
		const model = byId.get(id);
		if (model !== void 0) {
			ordered.push(model);
			byId.delete(id);
		}
	}
	return [...ordered, ...byId.values()];
}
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
function parseCatalog(document) {
	if (typeof document !== "object" || document === null) return [];
	const providers = document.providers;
	if (!Array.isArray(providers)) return [];
	const models = [];
	for (const entry of providers) {
		if (typeof entry !== "object" || entry === null) continue;
		const provider = entry;
		if (provider.providerId !== "minimax") continue;
		const config = provider.config ?? {};
		const declared = config.models;
		if (typeof declared !== "object" || declared === null) continue;
		const order = Array.isArray(config.model_order) ? config.model_order.filter((value) => typeof value === "string") : void 0;
		const found = [];
		for (const [id, raw] of Object.entries(declared)) {
			if (!usable(id, raw)) continue;
			found.push(readModel(id, raw));
		}
		models.push(...orderModels(found, order));
	}
	return models;
}
/**
* Read the catalog document's own TTL.
*
* Upstream serves the catalog behind a short TTL — 300 seconds as of
* 2026-12-03 — and says so in the answer. The plugin keeps the list for that
* long before asking again, rather than for a span of its own choosing.
*
* @param document - Decoded response body.
* @returns The TTL in seconds, or undefined when upstream states none.
*/
function parseCatalogTtlSeconds(document) {
	if (typeof document !== "object" || document === null) return void 0;
	const ttl = document.ttlSeconds;
	return typeof ttl === "number" && Number.isFinite(ttl) && ttl > 0 ? ttl : void 0;
}
/**
* Holds the catalog and answers the picker's questions about it.
*
* Refreshes are explicit: the plugin refreshes at startup and on demand, and
* keeps serving the last good snapshot while a refresh is in flight, so a
* network blip never empties the model list.
*/
var MinimaxCatalog = class {
	#snapshot = {
		models: [...FALLBACK_MODELS],
		source: "fallback"
	};
	#inflight;
	#lastIdentity;
	/** The models to serve right now. */
	current() {
		return this.#snapshot.models;
	}
	/** Provenance of {@link current}. */
	get source() {
		return this.#snapshot.source;
	}
	/** When {@link current} was fetched, when it came from upstream. */
	get fetchedAtMs() {
		return this.#snapshot.fetchedAtMs;
	}
	/** Why the last refresh failed, if one did. */
	get error() {
		return this.#snapshot.error;
	}
	/**
	* How long upstream says the served list may be kept, in seconds.
	*
	* Absent when the list is the built-in fallback or when upstream stated no
	* TTL; the caller then falls back to its own interval.
	*/
	get ttlSeconds() {
		return this.#snapshot.ttlSeconds;
	}
	/**
	* Replace the served list, adopting upstream's own ordering.
	*
	* @returns Whether anything changed, so callers can skip a needless reload.
	*/
	set(models, source, fetchedAtMs, ttlSeconds) {
		if (source === this.#snapshot.source && sameCatalog(this.#snapshot.models, models)) {
			if (source === "live") {
				this.#snapshot.fetchedAtMs = fetchedAtMs ?? this.#snapshot.fetchedAtMs;
				this.#snapshot.ttlSeconds = ttlSeconds ?? this.#snapshot.ttlSeconds;
			}
			return false;
		}
		this.#snapshot = {
			models: [...models],
			source,
			fetchedAtMs,
			error: void 0,
			...ttlSeconds === void 0 ? {} : { ttlSeconds }
		};
		return true;
	}
	/** Drop back to the built-in list, e.g. when the account signs out. */
	invalidate() {
		this.#snapshot = {
			models: [...FALLBACK_MODELS],
			source: "fallback"
		};
	}
	/**
	* Fetch the live catalog for a credential.
	*
	* Serialised through a single in-flight promise: a second caller joins the
	* first run rather than starting a duplicate request.
	*
	* @returns Whether the served list changed.
	*/
	async refresh(region, credential, fetchImpl = fetch) {
		const identity = credential.claims.userId ?? credential.claims.exp.toString();
		if (this.#inflight !== void 0) {
			await this.#inflight;
			return false;
		}
		this.#lastIdentity = identity;
		this.#inflight = (async () => {
			try {
				const response = await fetchImpl(catalogUrl(region), { headers: { authorization: `Bearer ${credential.token}` } });
				if (!response.ok) throw new Error(`HTTP ${response.status}`);
				const document = await response.json();
				const models = parseCatalog(document);
				if (models.length === 0) throw new Error("catalog contained no MiniMax models");
				this.set(models, "live", Date.now(), parseCatalogTtlSeconds(document));
			} catch (error) {
				if (this.#snapshot.source !== "live") this.set(FALLBACK_MODELS, "fallback");
				this.#snapshot.error = error instanceof Error ? error.message : String(error);
			}
		})();
		try {
			await this.#inflight;
		} finally {
			this.#inflight = void 0;
		}
		return true;
	}
	/** Identity the served catalog belongs to, if any. */
	get identity() {
		return this.#lastIdentity;
	}
};
//#endregion
//#region src/credits.ts
/**
* The MiniMax Code account's credit balance.
*
* Two credentials exist on this machine and they are not interchangeable:
*
* - `local-runtime.auth.json` holds a JWT the model gateway accepts. It cannot
*   read account data: every credit endpoint answers `401`.
* - `auth/prod/<region>/mcode-public/auth.json` holds the desktop app's OAuth
*   token (`mmoat_`). That is the credential the account endpoints accept.
*
* The balance itself comes from the membership endpoint the desktop app calls
* itself: `POST /matrix/api/v1/commerce/get_membership_info`, whose response
* carries `op_credit_summary` — the same three numbers the app's own settings
* page renders ("remaining credits", free vs purchased).
*
* Nothing here performs a login, a refresh, or any write. The desktop app owns
* the lifetime of its own grant: renewing it means the app refreshing it, which
* happens when the app runs. This module reads the stored credential and the
* app's own sign-in state beside it, and reports what it finds — it never
* starts a sign-in, never revokes, and never touches the app's accounts.
*
* Reading is not a lesser choice than refreshing, it is the only safe one. The
* authorization server rotates the refresh token, so a refresh that succeeds
* must be written back; and since the 3.1.23 app the credential is only
* believed when its `generation` matches the one in `auth-state.json`, so a
* pair written back from outside the app's own lock leaves the app reporting
* `error` and asking for a fresh sign-in. A plugin that cannot break the user's
* login is worth more than one that renews a token behind the app's back.
*
* @module dsh-minimax-connect/credits
*/
/** The desktop app's own OAuth client id. */
const MINIMAX_OAUTH_CLIENT_ID = "mcode-public";
/** The scope the app requests. */
const MINIMAX_OAUTH_SCOPES = ["agent.default"];
/** The audience the app's tokens are issued for. */
const MINIMAX_OAUTH_AUDIENCE = "agent-backend";
/** Authorization server per region. */
const MINIMAX_AUTH_HOSTS = {
	cn: "https://account.minimax.cn",
	io: "https://account.minimax.io",
	com: "https://account.minimaxi.com"
};
/** Gateway serving the account endpoints per region. */
const MINIMAX_ACCOUNT_HOSTS = {
	cn: "https://agent.minimax.cn",
	io: "https://agent.minimax.io",
	com: "https://agent.minimaxi.com"
};
/** Open-platform account API, which serves the per-model usage summary. */
const MINIMAX_OPEN_HOSTS = {
	cn: "https://www.minimaxi.com",
	io: "https://www.minimaxi.com",
	com: "https://www.minimaxi.com"
};
/** Membership endpoint: carries the credit summary. */
const MEMBERSHIP_PATH = "/matrix/api/v1/commerce/get_membership_info";
/** Credit ledger endpoint: per-grant amounts and expiry. */
const CREDIT_DETAILS_PATH = "/minimax-cloud/api/v1/credit/details";
/** Per-model token usage summary (open platform). */
const USAGE_SUMMARY_PATH = "/backend/account/token_plan/usage_summary";
/**
* Reset-card list endpoint (open platform).
*
* A reset card is what lets an account whose window is spent start a fresh
* one: the desktop app offers it as "Reset Now" once the subscription's
* allowance is exhausted. The endpoint lives on the open-platform host and
* takes the same OAuth bearer the usage summary takes — the open platform's
* own plan key does not work here.
*/
const RESET_CARD_LIST_PATH = "/backend/account/reset_card/list";
/** Open-platform credit endpoint that carries the account's plan key. */
const TOKEN_PLAN_CREDIT_PATH = "/backend/account/token_plan_credit";
/**
* Rate-limit window endpoint, as the open platform documents it.
*
* The M Plan FAQ names `GET /v1/token_plan/remains` as the way to read the
* quota over HTTP. It asks for an API secret key rather than the desktop
* app's OAuth bearer, and it is the path the upstream still maintains: the
* older path this plugin started with now answers 200 with an empty body
* even for accounts that do have windows.
*/
const TOKEN_PLAN_REMAINS_PATH = "/v1/token_plan/remains";
/**
* Rate-limit window endpoint the plugin used first.
*
* Kept as a fallback for an account whose open platform hands out no plan
* key, since the documented path needs one.
*/
const REMAINS_PERCENT_PATH = "/backend/account/token_plan/remains_percent";
/** Absolute path of the app's credential file for a region. */
function oauthAuthPath(region, env = process.env) {
	return join(dataDir(env), "auth", "prod", region, "mcode-public", "auth.json");
}
/** Absolute path of the app's own sign-in state file for a region. */
function oauthStatePath(region, env = process.env) {
	return join(dataDir(env), "auth", "prod", region, "mcode-public", "auth-state.json");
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
function parseOAuthDocument(text, now = Date.now(), preferred) {
	let parsed;
	try {
		parsed = JSON.parse(text);
	} catch {
		return {
			state: "signed-out",
			reason: "unreadable"
		};
	}
	const records = parsed.records;
	if (typeof records !== "object" || records === null) return {
		state: "signed-out",
		reason: "not-signed-in"
	};
	const entry = pickRecord(records, preferred);
	if (entry === void 0) return {
		state: "signed-out",
		reason: "not-signed-in"
	};
	const token = entry.accessToken;
	if (typeof token !== "string" || token.length === 0) return {
		state: "signed-out",
		reason: "not-signed-in"
	};
	const expiresAtMs = typeof entry.expiresAtMs === "number" ? entry.expiresAtMs : void 0;
	const credential = {
		token,
		refreshToken: typeof entry.refreshToken === "string" ? entry.refreshToken : void 0,
		expiresAtMs,
		clientId: typeof entry.clientId === "string" ? entry.clientId : MINIMAX_OAUTH_CLIENT_ID,
		scopes: Array.isArray(entry.scopes) ? entry.scopes.filter((s) => typeof s === "string") : [...MINIMAX_OAUTH_SCOPES],
		audience: typeof entry.audience === "string" ? entry.audience : MINIMAX_OAUTH_AUDIENCE,
		generation: typeof entry.generation === "number" ? entry.generation : void 0
	};
	return expiresAtMs !== void 0 && expiresAtMs <= now ? {
		state: "expired",
		credential
	} : {
		state: "signed-in",
		credential
	};
}
/**
* The record to read out of a credential document.
*
* A record that carries no access token cannot be used at all, so it is not a
* candidate. Among the rest, the one issued to this plugin's client wins, and
* the one whose generation matches the app's current sign-in wins over that;
* with nothing to choose between them, the first in the file's own order does.
*/
function pickRecord(records, preferred) {
	const clientId = preferred?.clientId ?? "mcode-public";
	let best;
	let bestScore = -1;
	for (const value of Object.values(records)) {
		if (typeof value !== "object" || value === null) continue;
		const entry = value;
		if (typeof entry.accessToken !== "string" || entry.accessToken.length === 0) continue;
		let score = 0;
		if (entry.clientId === clientId) score += 2;
		if (preferred?.generation !== void 0 && entry.generation === preferred.generation) score += 1;
		if (score > bestScore) {
			best = entry;
			bestScore = score;
		}
	}
	return best;
}
/**
* Read the desktop app's OAuth credential.
*
* Every failure is a state, not an exception: an app that is not installed, or
* not signed in, is a normal condition the UI renders rather than an error the
* host logs on every request.
*/
async function readOAuthCredential(region, env = process.env, now = Date.now(), preferred) {
	let text;
	try {
		text = await readFile(oauthAuthPath(region, env), "utf8");
	} catch {
		return {
			state: "signed-out",
			reason: "app-missing"
		};
	}
	return parseOAuthDocument(text, now, preferred);
}
/**
* Read the app's own sign-in state, when it keeps one.
*
* The file arrived in app 3.1.23; an older install has none, and its absence is
* not a problem — the credential file alone is then the whole answer.
*
* @returns The state, or `undefined` when there is no readable state file.
*/
async function readDesktopAuthState(region, env = process.env) {
	let text;
	try {
		text = await readFile(oauthStatePath(region, env), "utf8");
	} catch {
		return;
	}
	let parsed;
	try {
		parsed = JSON.parse(text);
	} catch {
		return;
	}
	if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return void 0;
	const record = parsed;
	return {
		...typeof record.status === "string" ? { status: record.status } : {},
		...typeof record.storeKind === "string" ? { storeKind: record.storeKind } : {},
		...typeof record.generation === "number" ? { generation: record.generation } : {},
		...typeof record.expiresAtMs === "number" ? { expiresAtMs: record.expiresAtMs } : {},
		...typeof record.buildEnv === "string" ? { buildEnv: record.buildEnv } : {},
		...typeof record.region === "string" ? { region: record.region } : {},
		...typeof record.clientId === "string" ? { clientId: record.clientId } : {}
	};
}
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
async function ensureOAuthCredential(region, env = process.env, now = Date.now()) {
	const desktop = await readDesktopAuthState(region, env);
	if (desktop?.storeKind !== void 0 && desktop.storeKind !== "file") return {
		state: "signed-out",
		reason: "store-not-file"
	};
	const state = await readOAuthCredential(region, env, now, {
		clientId: MINIMAX_OAUTH_CLIENT_ID,
		...desktop?.generation === void 0 ? {} : { generation: desktop.generation }
	});
	if (state.state === "signed-out" || desktop === void 0) return state;
	const status = desktop.status;
	if (status === "anonymous" || status === "logging_out" || status === "logout_pending") return {
		state: "signed-out",
		reason: "not-signed-in"
	};
	if (status === "authorizing" || status === "refreshing" || status === "expired") return {
		state: "expired",
		credential: state.credential
	};
	if (desktop.generation !== void 0 && state.credential.generation !== void 0 && desktop.generation !== state.credential.generation) return {
		state: "signed-out",
		reason: "inconsistent"
	};
	return state;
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
function parsePlanSummary(document) {
	if (typeof document !== "object" || document === null) return void 0;
	const record = document;
	const hasTokenPlan = record.has_token_plan;
	const tier = typeof record.token_plan_tier === "string" && record.token_plan_tier.length > 0 ? record.token_plan_tier : void 0;
	const expires = toNumber$1(record.token_plan_expires_at);
	const expiresAtMs = expires === void 0 || expires <= 0 ? void 0 : expires;
	if (hasTokenPlan !== true && tier === void 0 && expiresAtMs === void 0) return void 0;
	return {
		tier,
		expiresAtMs,
		active: hasTokenPlan === true || tier !== void 0,
		...readPlanExtras(record)
	};
}
/**
* The plan fields the upstream added, read as they are.
*
* Upstream publishes more about the plan than the tier and the end date: what
* kind of plan it is, whether it renews, what the next plan would be, whether
* the account may upgrade, and the identifiers the upstream's own pages use.
* None of it changes what the plugin does, so it is read as the upstream
* spells it and shown as it stands.
*
* @param record - The membership document.
* @returns The extra plan fields the document carries.
*/
function readPlanExtras(record) {
	const extras = {};
	const planType = toNumber$1(record.plan_type);
	if (planType !== void 0) extras.planType = planType;
	if (typeof record.will_renewal === "boolean") extras.willRenewal = record.will_renewal;
	if (typeof record.can_upgrade === "boolean") extras.canUpgrade = record.can_upgrade;
	if (typeof record.next_plan_name === "string" && record.next_plan_name.length > 0) extras.nextPlanName = record.next_plan_name;
	if (typeof record.upgrade_action === "string" && record.upgrade_action.length > 0) extras.upgradeAction = record.upgrade_action;
	if (typeof record.is_pro_builder === "boolean") extras.isProBuilder = record.is_pro_builder;
	if (typeof record.is_migrated_to_op === "boolean") extras.migratedToOp = record.is_migrated_to_op;
	if (typeof record.op_group_id === "string" && record.op_group_id.length > 0) extras.opGroupId = record.op_group_id;
	if (typeof record.token_plan_combo_id === "string" && record.token_plan_combo_id.length > 0) extras.comboId = record.token_plan_combo_id;
	const pending = toNumber$1(record.pending_credit);
	if (pending !== void 0) extras.pendingCredit = pending;
	const source = toNumber$1(record.purchase_source);
	if (source !== void 0) extras.purchaseSource = source;
	const gift = toNumber$1(record.daily_login_gift_credit_remaining);
	if (gift !== void 0) extras.dailyGiftCredit = gift;
	return extras;
}
/**
* Read the per-model access states out of a membership response.
*
* @param document - The membership document.
* @returns One entry per model the upstream names, or an empty list.
*/
function parseModelAccess(document) {
	if (typeof document !== "object" || document === null) return [];
	const display = document.model_display;
	if (typeof display !== "object" || display === null) return [];
	const access = [];
	for (const [key, value] of Object.entries(display)) {
		if (typeof value !== "object" || value === null) continue;
		const entry = value;
		const state = entry.access_state;
		if (typeof state !== "string" || state.length === 0) continue;
		const modelId = key.includes("/") ? key.slice(key.indexOf("/") + 1) : key;
		access.push({
			modelId,
			accessState: state,
			...typeof entry.mobile_upgrade_subtitle === "string" && entry.mobile_upgrade_subtitle.length > 0 ? { subtitle: entry.mobile_upgrade_subtitle } : {}
		});
	}
	return access;
}
/**
* Read the activity notice out of a membership response.
*
* @param document - The membership document.
* @returns The notice, or `undefined` when upstream publishes none.
*/
function parseActivityNotice(document) {
	if (typeof document !== "object" || document === null) return void 0;
	const display = document.managed_model_group_display;
	if (typeof display !== "object" || display === null) return void 0;
	const entry = display;
	const subtitle = entry.activity_subtitle;
	if (typeof subtitle !== "string" || subtitle.length === 0) return void 0;
	return {
		subtitle,
		...typeof entry.tooltip === "string" && entry.tooltip.length > 0 ? { tooltip: entry.tooltip } : {}
	};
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
function parseResetCards(document) {
	if (typeof document !== "object" || document === null) return [];
	const cards = document.cards;
	if (!Array.isArray(cards)) return [];
	const parsed = [];
	for (const entry of cards) {
		if (typeof entry !== "object" || entry === null) continue;
		const card = entry;
		const id = typeof card.card_id === "string" ? card.card_id.trim() : "";
		if (id === "") continue;
		const expiresAtMs = toNumber$1(card.expire_time);
		if (expiresAtMs === void 0 || expiresAtMs <= 0) continue;
		const createdAtMs = toNumber$1(card.create_time);
		const label = typeof card.extra === "string" && card.extra.trim() !== "" ? card.extra.trim() : void 0;
		const sourceType = typeof card.source_type === "string" && card.source_type.trim() !== "" ? card.source_type.trim() : void 0;
		const outBizNo = typeof card.out_biz_no === "string" && card.out_biz_no.trim() !== "" ? card.out_biz_no.trim() : void 0;
		parsed.push({
			id,
			expiresAtMs,
			...label === void 0 ? {} : { label },
			...sourceType === void 0 ? {} : { sourceType },
			...createdAtMs === void 0 ? {} : { createdAtMs },
			...outBizNo === void 0 ? {} : { outBizNo }
		});
	}
	return parsed.sort((a, b) => a.expiresAtMs - b.expiresAtMs);
}
/**
* Read one page of cards, and the total the upstream counts.
*
* @param document - The list answer.
* @returns The page's cards and the total, when upstream states one.
*/
function parseResetCardPage(document) {
	const total = typeof document === "object" && document !== null ? toNumber$1(document.total) : void 0;
	return {
		cards: parseResetCards(document),
		...total === void 0 ? {} : { total }
	};
}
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
async function fetchResetCards(credential, region, fetchImpl = fetch) {
	const cards = [];
	let total;
	for (let page = 1; page <= 5; page += 1) {
		const response = await fetchImpl(`${MINIMAX_OPEN_HOSTS[region]}${RESET_CARD_LIST_PATH}?page=${page}&size=20`, { headers: {
			accept: "application/json",
			authorization: `Bearer ${credential.token}`
		} });
		if (!response.ok) throw new Error(`reset card request failed: HTTP ${response.status}`);
		const read = parseResetCardPage(await response.json());
		total = read.total ?? total;
		cards.push(...read.cards);
		if (read.cards.length === 0) break;
		if (total === void 0 || cards.length >= total) break;
	}
	return {
		cards,
		...total === void 0 ? {} : { total }
	};
}
/**
* Read the credit summary out of a membership response.
*
* The app's settings page prefers the summary and falls back to the flat
* balance fields, so the same fallback chain is used here.
*/
function parseCreditSummary(document) {
	if (typeof document !== "object" || document === null) return void 0;
	const record = document;
	const summary = record.op_credit_summary;
	if (typeof summary === "object" && summary !== null) {
		const entry = summary;
		const total = toNumber$1(entry.total_remaining_amount);
		if (total !== void 0) {
			const purchased = toNumber$1(entry.purchased_remaining_amount) ?? 0;
			return {
				total,
				purchased,
				free: toNumber$1(entry.free_remaining_amount) ?? total - purchased
			};
		}
	}
	const flat = toNumber$1(record.opcredit_balance) ?? toNumber$1(record.total_remains_credit);
	return flat === void 0 ? void 0 : {
		total: flat,
		purchased: 0,
		free: flat
	};
}
/** Read a numeric field the upstream may send as a string. */
function toNumber$1(value) {
	if (typeof value === "number" && Number.isFinite(value)) return value;
	if (typeof value === "string" && value.trim() !== "") {
		const parsed = Number(value);
		return Number.isFinite(parsed) ? parsed : void 0;
	}
}
/**
* Fetch the membership document.
*
* One answer carries several things: the credit balance, the plan the
* account subscribes to, and when that plan ends. They are read together so
* that the account is asked once.
*/
async function fetchMembershipDocument(credential, region, fetchImpl = fetch) {
	const response = await fetchImpl(`${MINIMAX_ACCOUNT_HOSTS[region]}${MEMBERSHIP_PATH}`, {
		method: "POST",
		headers: {
			"content-type": "application/json",
			authorization: `Bearer ${credential.token}`
		},
		body: "{}"
	});
	if (!response.ok) throw new Error(`membership request failed: HTTP ${response.status}`);
	const document = await response.json();
	return typeof document === "object" && document !== null ? document : void 0;
}
/**
* Fetch the current credit balance.
*
* @returns The balance, or `undefined` when the account has no credit summary.
*/
async function fetchCreditSummary(credential, region, fetchImpl = fetch) {
	const document = await fetchMembershipDocument(credential, region, fetchImpl);
	return document === void 0 ? void 0 : parseCreditSummary(document);
}
/**
* Read the credit lots out of a ledger response.
*
* Lots that carry no expiry are ignored: a lot without an expiry date would
* otherwise be treated as one that never expires.
*/
function parseCreditLots(document) {
	if (typeof document !== "object" || document === null) return [];
	const details = document.details;
	if (!Array.isArray(details)) return [];
	const lots = [];
	for (const entry of details) {
		if (typeof entry !== "object" || entry === null) continue;
		const record = entry;
		const expireAtMs = toNumber$1(record.expire_at_ms);
		if (expireAtMs === void 0) continue;
		const granted = toNumber$1(record.granted_amount) ?? 0;
		const remaining = toNumber$1(record.remaining_amount) ?? 0;
		lots.push({
			granted,
			remaining,
			consumed: toNumber$1(record.consumed_amount) ?? Math.max(0, granted - remaining),
			grantedAtMs: toNumber$1(record.granted_at_ms) ?? 0,
			expireAtMs,
			creditType: toNumber$1(record.credit_type)
		});
	}
	return lots.sort((a, b) => a.expireAtMs - b.expireAtMs);
}
/**
* Fetch the credit ledger.
*
* The ledger is paginated, and the page parameter is `page_number` — `page`
* is accepted and then ignored, which would make every page return the same
* rows. The page size is capped upstream at 100.
*
* The default view already excludes expired grants, which is what this wants:
* a grant that expired has nothing left to lose.
*/
async function fetchCreditLots(credential, region, fetchImpl = fetch) {
	const pageSize = 100;
	const lots = [];
	let page = 1;
	let total = Number.POSITIVE_INFINITY;
	while (lots.length < total && page <= 50) {
		const response = await fetchImpl(`${MINIMAX_ACCOUNT_HOSTS[region]}${CREDIT_DETAILS_PATH}?page_number=${page}&page_size=${pageSize}`, { headers: { authorization: `Bearer ${credential.token}` } });
		if (!response.ok) throw new Error(`credit ledger request failed: HTTP ${response.status}`);
		const document = await response.json();
		const batch = parseCreditLots(document);
		const before = lots.length;
		lots.push(...batch);
		const count = toNumber$1(document.total_count);
		if (count !== void 0) total = count;
		if (batch.length < pageSize) break;
		if (lots.length === before) break;
		page += 1;
	}
	return lots;
}
/**
* How long the credit-pool document is trusted.
*
* Short on purpose: it carries the two spending preferences, which the person
* can change while the plugin runs. The plan key beside them does not move,
* so a read that happens for the key alone still costs nothing extra.
*/
const POOL_TTL_MS = 3e5;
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
function parseRateLimitWindows(document) {
	if (typeof document !== "object" || document === null) return void 0;
	const remains = document.model_remains;
	if (!Array.isArray(remains) || remains.length === 0) return void 0;
	const entry = remains.find((item) => typeof item === "object" && item !== null && item.model_name === "general") ?? remains[0];
	if (typeof entry !== "object" || entry === null) return void 0;
	const record = entry;
	const interval = readWindow(usedPercentFrom(record.current_interval_used_percent, record.current_interval_remaining_percent), record.start_time, record.end_time, record.current_interval_status);
	const weekly = readWindow(usedPercentFrom(record.current_weekly_used_percent, record.current_weekly_remaining_percent), record.weekly_start_time, record.weekly_end_time, record.current_weekly_status);
	if (interval === void 0 || weekly === void 0) return void 0;
	return {
		interval,
		weekly
	};
}
/**
* The status the upstream gives a window that is not limited at all.
*
* The desktop app reads it the same way: `isUnlimited: 3 === status`.
*/
const UNLIMITED_STATUS = 3;
/**
* The used share of a window, from either shape the upstream sends.
*
* The older path reports how much of the allowance went ("3%"); the documented
* quota endpoint reports how much is left (96). Both describe the same window,
* so a response that only carries the remaining share is turned into the used
* one rather than treated as unreadable — the documented endpoint sends no
* used field at all, which is what left the plan's windows off the card.
*/
function usedPercentFrom(used, remaining) {
	const direct = parsePercent(used);
	if (direct !== void 0) return direct;
	const rest = parsePercent(remaining);
	return rest === void 0 ? void 0 : 100 - rest;
}
/** Assemble one window from its percent and edge fields; all must be present. */
function readWindow(percent, startAtMs, resetAtMs, status) {
	if (status === UNLIMITED_STATUS) return void 0;
	const usedPercent = parsePercent(percent);
	const start = toNumber$1(startAtMs);
	const reset = toNumber$1(resetAtMs);
	if (usedPercent === void 0 || start === void 0 || reset === void 0) return void 0;
	return {
		usedPercent,
		startAtMs: start,
		resetAtMs: reset
	};
}
/**
* Read "19%" as 19, and a bare 19 as 19 as well.
*
* The desktop app parses both shapes, so both are accepted here: anything
* unreadable stays unreadable rather than becoming a zero.
*/
function parsePercent(value) {
	if (typeof value === "number") return Number.isFinite(value) ? value : void 0;
	if (typeof value !== "string") return void 0;
	const parsed = Number(value.replace(/%\s*$/, ""));
	return Number.isFinite(parsed) ? parsed : void 0;
}
/**
* Fetch the plan's two rate-limit windows from the older open-platform path.
*
* The endpoint lives on the open-platform host, like the usage summary, and
* answers the same OAuth credential the membership endpoint takes. The JWT the
* model gateway accepts does not work here: this is an account endpoint.
*
* @returns The windows, or `undefined` when the response carries none.
*/
async function fetchRateLimitWindows(credential, region, fetchImpl = fetch) {
	const response = await fetchImpl(`${MINIMAX_OPEN_HOSTS[region]}${REMAINS_PERCENT_PATH}?business=Agent&device_platform=desktop`, { headers: {
		accept: "application/json",
		authorization: `Bearer ${credential.token}`
	} });
	if (!response.ok) throw new Error(`rate-limit window request failed: HTTP ${response.status}`);
	return parseRateLimitWindows(await response.json());
}
/**
* Read the open platform's credit-pool document.
*
* The documented quota endpoint wants an API secret key, and the open
* platform is where the account's key comes from: the desktop app asks the
* same endpoint with its OAuth bearer and gets the key back in the answer,
* so the key is a property of the account rather than something the person
* has to configure. The same answer carries the two spending preferences.
*/
async function fetchCreditPool(credential, region, fetchImpl = fetch) {
	const response = await fetchImpl(`${MINIMAX_OPEN_HOSTS[region]}${TOKEN_PLAN_CREDIT_PATH}?business=Agent&device_platform=desktop`, { headers: {
		accept: "application/json",
		authorization: `Bearer ${credential.token}`
	} });
	if (!response.ok) throw new Error(`token plan credit request failed: HTTP ${response.status}`);
	const document = await response.json();
	const key = document.api_key;
	const preferences = parseCreditPreferences(document);
	return {
		...typeof key === "string" && key.length > 0 ? { apiKey: key } : {},
		...preferences === void 0 ? {} : { preferences }
	};
}
/**
* Read a string field, ignoring anything that is not a string.
*
* The upstream's token counts carry their own unit ("826.14M"), so they are
* kept as the wording it used rather than pulled apart into a number.
*/
function toText(value) {
	return typeof value === "string" ? value : void 0;
}
/**
* Read the usage profile out of a summary response.
*
* Every field is optional in practice: the upstream adds fields over time, and
* an account with no history at all answers with a body that carries none of
* them. A field that is missing — or that arrives in a shape this does not
* recognise — is therefore reported as absent rather than as an error, so one
* odd field never costs the whole profile. A body that is not an object at
* all carries no profile and yields none.
*/
function parseUsageProfile(document) {
	if (typeof document !== "object" || document === null || Array.isArray(document)) return void 0;
	const record = document;
	const day = record.most_active_day;
	const mostActiveDay = typeof day === "object" && day !== null ? day : void 0;
	const date = toText(mostActiveDay?.date);
	const tokenCount = toText(mostActiveDay?.token_count);
	const daily = Array.isArray(record.daily_token_usage) ? record.daily_token_usage.filter((entry) => typeof entry === "number" && Number.isFinite(entry)) : void 0;
	return {
		totalDays: toNumber$1(record.total_days),
		activeDays: toNumber$1(record.active_days),
		currentConsecutiveDays: toNumber$1(record.current_consecutive_days),
		totalTokenConsumed: toText(record.total_token_consumed),
		usageRankingPercent: toNumber$1(record.usage_ranking_percent),
		mostActiveDay: date === void 0 && tokenCount === void 0 ? void 0 : {
			date,
			tokenCount
		},
		lastUpdateTime: toText(record.last_update_time),
		dailyTokenUsage: daily
	};
}
/**
* Fetch the account's usage profile.
*
* The endpoint lives on the open-platform host and takes the same OAuth
* bearer the membership endpoint takes; the JWT the model gateway accepts
* does not work here. The query is the one the desktop app sends, and it is
* not trimmed down: `token_type` picks which token kind is counted and
* `heatmap_days` sets how far back the daily series reaches.
*
* @returns The profile, or `undefined` when the response carries no object.
*/
async function fetchUsageProfile(credential, region, fetchImpl = fetch) {
	const response = await fetchImpl(`${MINIMAX_OPEN_HOSTS[region]}${USAGE_SUMMARY_PATH}?token_type=5&heatmap_days=365&business=Agent&device_platform=desktop`, { headers: {
		accept: "application/json",
		authorization: `Bearer ${credential.token}`
	} });
	if (!response.ok) throw new Error(`usage summary request failed: HTTP ${response.status}`);
	return parseUsageProfile(await response.json());
}
/** The upstream's own code for "this account has no plan subscription". */
const NO_SUBSCRIPTION_CODE = 2062;
/** The upstream's own code for "the request carried no usable API key". */
const MISSING_API_KEY_CODE = 1004;
/** The upstream's status code inside a response body, when it carries one. */
function readBaseRespCode(document) {
	const base = document.base_resp;
	if (typeof base !== "object" || base === null) return void 0;
	const code = base.status_code;
	return typeof code === "number" ? code : void 0;
}
/**
* Read the windows from the documented quota endpoint.
*
* The upstream says plainly when there is nothing to report: `2062` means
* the account has no plan subscription, and the quota does not exist for it
* at all. That is a fact about the plan rather than a failure to read, so
* it is reported as such and not as an error — the windows of a plan the
* account does not hold are not missing data.
*/
async function fetchTokenPlanWindows(apiKey, region, fetchImpl = fetch) {
	const response = await fetchImpl(`${MINIMAX_OPEN_HOSTS[region]}${TOKEN_PLAN_REMAINS_PATH}`, { headers: {
		accept: "application/json",
		authorization: `Bearer ${apiKey}`,
		"content-type": "application/json"
	} });
	if (!response.ok) throw new Error(`rate-limit window request failed: HTTP ${response.status}`);
	const document = await response.json();
	const code = readBaseRespCode(document);
	if (code === NO_SUBSCRIPTION_CODE) return { absence: "no-subscription" };
	if (code === MISSING_API_KEY_CODE) return { error: "the open platform did not accept the plan key" };
	const windows = parseRateLimitWindows(document);
	if (windows === void 0) return { error: "response carried no rate-limit windows" };
	return { windows };
}
/**
* Summarize what is about to expire.
*
* Only lots that still hold credits count: a lot that was granted and used up
* expires with nothing to lose, and counting it would make every account look
* like it is about to lose credits.
*/
function summarizeExpiry(lots, now = Date.now()) {
	const alive = lots.filter((lot) => lot.remaining > 0 && lot.expireAtMs > now);
	const within = (days) => alive.filter((lot) => lot.expireAtMs - now <= days * 864e5);
	const week = within(3);
	const month = within(30);
	return {
		expiring: week.reduce((sum, lot) => sum + lot.remaining, 0),
		expiringLots: week.length,
		expiringSoon: month.reduce((sum, lot) => sum + lot.remaining, 0),
		nextExpiryAtMs: alive[0]?.expireAtMs,
		upcoming: alive.slice(0, 5).map((lot) => ({
			amount: lot.remaining,
			expireAtMs: lot.expireAtMs
		})),
		totalRemaining: lots.reduce((sum, lot) => sum + lot.remaining, 0)
	};
}
/**
* Keeps the current balance and the change between reads.
*
* The first read has nothing to compare against, so it reports no movement
* rather than pretending the whole balance was spent.
*/
var MinimaxCredits = class {
	#snapshot;
	#error;
	#lots = [];
	#expiry;
	#ledgerAtMs;
	#ledgerError;
	#rateLimit;
	#rateLimitError;
	#plan;
	#rateLimitAbsence;
	#rateLimitAtMs;
	#usageProfile;
	#usageProfileError;
	#apiKey;
	#modelAccess = [];
	#activity;
	#resetCards = [];
	#resetCardsError;
	#preferences;
	#preferencesError;
	#preferencesAtMs;
	/**
	* The last credit-pool document read, and when it was read.
	*
	* The plan key and the two spending preferences arrive in the same answer,
	* so they share one cache: asking twice for one document would be a second
	* request for facts already in hand.
	*/
	#pool;
	#poolAtMs = 0;
	/** The balance as last read. */
	get snapshot() {
		return this.#snapshot;
	}
	/** Why the last read failed, when one did. */
	get error() {
		return this.#error;
	}
	/** Write a freshly fetched summary into the snapshot, returning whether the total changed. */
	applyCreditSummary(summary, now = Date.now()) {
		if (summary === void 0) {
			this.#error = "membership response carried no credit summary";
			return false;
		}
		const previous = this.#snapshot;
		this.#snapshot = {
			summary,
			fetchedAtMs: now,
			consumed: previous === void 0 ? 0 : previous.summary.total - summary.total
		};
		this.#error = void 0;
		return previous === void 0 || previous.summary.total !== summary.total;
	}
	/** Record a failed read without discarding the last good snapshot. */
	failCreditRead(message) {
		this.#error = message;
	}
	/** The credit lots as last read. */
	get lots() {
		return this.#lots;
	}
	/** What the lots say about expiry, when the ledger could be read. */
	get expiry() {
		return this.#expiry;
	}
	/** When the ledger was last read. */
	get ledgerAtMs() {
		return this.#ledgerAtMs;
	}
	/** Why the ledger could not be read, when it could not. */
	get ledgerError() {
		return this.#ledgerError;
	}
	/** The plan's rate-limit windows as last read. */
	get rateLimit() {
		return this.#rateLimit;
	}
	/** Why the windows could not be read, when they could not. */
	get rateLimitError() {
		return this.#rateLimitError;
	}
	/** The plan the account subscribes to, as the last read found it. */
	get plan() {
		return this.#plan;
	}
	/**
	* What the account may use of each model, as the last read found it.
	*
	* Upstream publishes this beside the plan, keyed `<provider>/<model id>`.
	* The states are the upstream's own words.
	*/
	get modelAccess() {
		return this.#modelAccess;
	}
	/**
	* The limited-time activity the account can take part in, when there is one.
	*
	* Upstream publishes it beside the plan; it is worth showing because it
	* changes what a request costs.
	*/
	get activity() {
		return this.#activity;
	}
	/**
	* The reset cards the account holds, as the last read found them.
	*
	* Only cards that are still usable are kept: a card whose deadline has
	* passed cannot reset anything, and listing it would invite a reader to
	* count on a card that is already gone.
	*/
	get resetCards() {
		return this.#resetCards;
	}
	/** Why the reset cards could not be read, when they could not. */
	get resetCardsError() {
		return this.#resetCardsError;
	}
	/** How the account wants its allowance and its credits spent, as last read. */
	get preferences() {
		return this.#preferences;
	}
	/** Why the spending preferences could not be read, when they could not. */
	get preferencesError() {
		return this.#preferencesError;
	}
	/** When the spending preferences were last read. */
	get preferencesAtMs() {
		return this.#preferencesAtMs;
	}
	/** Why the plan has no windows, when the upstream said so plainly. */
	get rateLimitAbsence() {
		return this.#rateLimitAbsence;
	}
	/** When the windows were last read. */
	get rateLimitAtMs() {
		return this.#rateLimitAtMs;
	}
	/** The account's usage profile as last read. */
	get usageProfile() {
		return this.#usageProfile;
	}
	/** Why the usage profile could not be read, when it could not. */
	get usageProfileError() {
		return this.#usageProfileError;
	}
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
	async refresh(credential, region, fetchImpl = fetch, now = Date.now()) {
		let changed = false;
		try {
			const document = await fetchMembershipDocument(credential, region, fetchImpl);
			if (document !== void 0) {
				this.#plan = parsePlanSummary(document);
				this.#modelAccess = parseModelAccess(document);
				this.#activity = parseActivityNotice(document);
			}
			const summary = document === void 0 ? void 0 : parseCreditSummary(document);
			changed = this.applyCreditSummary(summary, now);
		} catch (error) {
			this.#error = error instanceof Error ? error.message : String(error);
		}
		// The preferences come first: they share one document with the plan key
		// the rate-limit windows need, so that read is reused below. The other
		// four are independent and run together, which turns a full refresh from
		// six round trips into two — the difference between a switch that feels
		// instant and one that feels stuck.
		await this.refreshPreferences(credential, region, fetchImpl, now);
		await Promise.all([
			this.refreshLedger(credential, region, fetchImpl, now),
			this.refreshRateLimit(credential, region, fetchImpl, now),
			this.refreshUsageProfile(credential, region, fetchImpl),
			this.refreshResetCards(credential, region, fetchImpl, now)
		]);
		return changed;
	}
	/**
	* Read the credit ledger and work out what is about to expire.
	*
	* A failure here is remembered but never thrown: the balance is what the
	* user needs most, and a ledger that is temporarily unavailable must not
	* take it down with it.
	*/
	async refreshLedger(credential, region, fetchImpl = fetch, now = Date.now()) {
		try {
			const lots = await fetchCreditLots(credential, region, fetchImpl);
			this.#lots = lots;
			this.#expiry = summarizeExpiry(lots, now);
			this.#ledgerAtMs = now;
			this.#ledgerError = void 0;
		} catch (error) {
			this.#ledgerError = error instanceof Error ? error.message : String(error);
		}
	}
	/**
	* Read the plan's rate-limit windows.
	*
	* Same rule as the ledger: a failure is remembered but never thrown, and a
	* window that cannot be read leaves the last one on display.
	*/
	async refreshRateLimit(credential, region, fetchImpl = fetch, now = Date.now()) {
		try {
			const read = await this.readWindows(credential, region, fetchImpl);
			if (read.error === void 0) this.#rateLimit = read.windows;
			this.#rateLimitAbsence = read.absence;
			this.#rateLimitError = read.error;
			this.#rateLimitAtMs = now;
		} catch (error) {
			this.#rateLimitError = error instanceof Error ? error.message : String(error);
		}
	}
	/**
	* Read the account's usage profile.
	*
	* Same rule as the ledger: a failure is remembered but never thrown, and a
	* profile that cannot be read leaves the last one on display.
	*/
	async refreshUsageProfile(credential, region, fetchImpl = fetch) {
		try {
			const profile = await fetchUsageProfile(credential, region, fetchImpl);
			this.#usageProfile = profile;
			this.#usageProfileError = void 0;
		} catch (error) {
			this.#usageProfileError = error instanceof Error ? error.message : String(error);
		}
	}
	/**
	* Read the reset cards the account holds.
	*
	* Same rule as the ledger: a failure is remembered but never thrown, and
	* cards that cannot be read leave the last ones on display. Cards whose
	* deadline has passed are dropped, the way the desktop app drops them.
	*/
	async refreshResetCards(credential, region, fetchImpl = fetch, now = Date.now()) {
		try {
			const page = await fetchResetCards(credential, region, fetchImpl);
			this.#resetCards = page.cards.filter((card) => card.expiresAtMs > now);
			this.#resetCardsError = void 0;
		} catch (error) {
			this.#resetCardsError = error instanceof Error ? error.message : String(error);
		}
	}
	/**
	* Read the spending preferences the account holds.
	*
	* Same rule as the ledger: a failure is remembered but never thrown. The
	* preferences share a document with the plan key, so a read that already
	* happened is reused rather than repeated.
	*/
	async refreshPreferences(credential, region, fetchImpl = fetch, now = Date.now()) {
		try {
			const pool = await this.readPool(credential, region, fetchImpl, now);
			this.#preferences = pool.preferences;
			this.#preferencesError = void 0;
			this.#preferencesAtMs = now;
		} catch (error) {
			this.#preferencesError = error instanceof Error ? error.message : String(error);
		}
	}
	/**
	* Read the credit-pool document, reusing a recent read.
	*
	* The plan key and the spending preferences are one answer, so they are one
	* read. The cache is short because the preferences are the one thing here
	* that the person can change while the plugin runs, and a stale answer would
	* show a switch in the position it no longer holds.
	*/
	async readPool(credential, region, fetchImpl = fetch, now = Date.now()) {
		if (this.#pool !== void 0 && now - this.#poolAtMs < POOL_TTL_MS) return this.#pool;
		const pool = await fetchCreditPool(credential, region, fetchImpl);
		this.#pool = pool;
		this.#poolAtMs = now;
		return pool;
	}
	/**
	* Forget the cached credit-pool document.
	*
	* Called when a preference was just written: the answer the write returned
	* is the new truth, and the cached document is now the old one.
	*/
	invalidatePool() {
		this.#pool = void 0;
		this.#poolAtMs = 0;
	}
	/**
	* Record a preference that was just written.
	*
	* The write's own answer is the authority, so it is stored rather than
	* re-read: a second read would be a request spent on a fact already in
	* hand, and it could race the write it is meant to confirm.
	*/
	applyPreference(which, enabled) {
		this.invalidatePool();
		const current = this.#preferences ?? {};
		this.#preferences = which === "fallback" ? {
			...current,
			fallbackEnabled: enabled
		} : {
			...current,
			creditFirstForHighCost: enabled
		};
		this.#preferencesError = void 0;
		this.#preferencesAtMs = Date.now();
	}
	/**
	* Read the windows from whichever endpoint can answer.
	
	*
	* The documented endpoint needs the open platform's plan key, which the
	* same platform hands out; the key is remembered because it does not
	* change from one read to the next. An account with no key at all still
	* gets the older path's answer.
	*/
	async readWindows(credential, region, fetchImpl = fetch) {
		const apiKey = this.#apiKey ?? (await this.readPool(credential, region, fetchImpl)).apiKey;
		this.#apiKey = apiKey;
		if (apiKey !== void 0) try {
			const read = await fetchTokenPlanWindows(apiKey, region, fetchImpl);
			if (read.error === void 0 || read.absence !== void 0) return read;
			const legacy = await fetchRateLimitWindows(credential, region, fetchImpl);
			if (legacy !== void 0) return { windows: legacy };
			return read;
		} catch (error) {
			const legacy = await fetchRateLimitWindows(credential, region, fetchImpl);
			if (legacy !== void 0) return { windows: legacy };
			throw error;
		}
		const legacy = await fetchRateLimitWindows(credential, region, fetchImpl);
		return legacy === void 0 ? { error: "response carried no rate-limit windows" } : { windows: legacy };
	}
};
/**
* Read the spending preferences out of a credit-pool answer.
*
* A response that carries neither flag is not an error: it says this
* account's upstream does not offer the choice, and the card says so rather
* than showing a switch that would do nothing.
*/
function parseCreditPreferences(document) {
	if (typeof document !== "object" || document === null) return void 0;
	const record = document;
	const preferences = {};
	if (typeof record.token_plan_credit_fallback_enabled === "boolean") preferences.fallbackEnabled = record.token_plan_credit_fallback_enabled;
	if (typeof record.enable_credit_first_for_high_cost === "boolean") preferences.creditFirstForHighCost = record.enable_credit_first_for_high_cost;
	const total = toNumber$1(record.total_credits);
	if (total !== void 0) preferences.totalCredits = total;
	const used = toNumber$1(record.used_credits);
	if (used !== void 0) preferences.usedCredits = used;
	const remaining = toNumber$1(record.remaining_credits);
	if (remaining !== void 0) preferences.remainingCredits = remaining;
	return Object.keys(preferences).length === 0 ? void 0 : preferences;
}
/** The preference endpoint that answers with a boolean, and its body key. */
const PREFERENCE_WRITES = {
	fallback: {
		path: "/backend/account/token_plan_credit/fallback",
		field: "token_plan_credit_fallback_enabled"
	},
	highCost: {
		path: "/backend/account/token_plan_credit/credit_first_for_high_cost",
		field: "enable_credit_first_for_high_cost"
	}
};
/**
* Change one spending preference.
*
* The upstream answers `200` even when it refused the change, with the reason
* inside `base_resp`, so the body is what decides whether the preference
* moved. The value echoed back is returned rather than assumed.
*
* @returns The preference's new value.
*/
async function writePreference(which, credential, region, enabled, fetchImpl) {
	const { path, field } = PREFERENCE_WRITES[which];
	const response = await fetchImpl(`${MINIMAX_OPEN_HOSTS[region]}${path}?business=Agent&device_platform=desktop`, {
		method: "PUT",
		headers: {
			accept: "application/json",
			"content-type": "application/json",
			authorization: `Bearer ${credential.token}`
		},
		body: JSON.stringify({ enabled })
	});
	if (!response.ok) throw new Error(`credit preference update failed: HTTP ${response.status}`);
	const document = await response.json();
	const code = readBaseRespCode(document);
	if (code !== void 0 && code !== 0) throw new Error(`credit preference update refused: ${code}`);
	const echoed = document[field];
	return typeof echoed === "boolean" ? echoed : enabled;
}
/** Let credits be spent once a plan window is exhausted. */
function setCreditFallback(credential, region, enabled, fetchImpl = fetch) {
	return writePreference("fallback", credential, region, enabled, fetchImpl);
}
/** Make the picture and video endpoints spend paid credits first. */
function setCreditFirstForHighCost(credential, region, enabled, fetchImpl = fetch) {
	return writePreference("highCost", credential, region, enabled, fetchImpl);
}
/**
* Spend one reset card.
*
* This is the one call in the plugin that destroys something the account
* holds, so it reports what happened rather than throwing: a card that was
* already used comes back as `NOT_FOUND`, which is an answer and not a
* failure of the request.
*
* A card is named upstream by the pair (`source_type`, `out_biz_no`), which
* is what the list answer carried beside the id it shows.
*/
async function useResetCard(credential, region, card, fetchImpl = fetch) {
	const response = await fetchImpl(`${MINIMAX_OPEN_HOSTS[region]}/backend/account/reset_card/use?business=Agent&device_platform=desktop`, {
		method: "POST",
		headers: {
			accept: "application/json",
			"content-type": "application/json",
			authorization: `Bearer ${credential.token}`
		},
		body: JSON.stringify({
			source_type: card.sourceType,
			out_biz_no: card.outBizNo
		})
	});
	if (!response.ok) throw new Error(`reset card use failed: HTTP ${response.status}`);
	const document = await response.json();
	const code = readBaseRespCode(document);
	if (code !== void 0 && code !== 0) return {
		spent: false,
		error: `reset card use refused: ${code}`
	};
	const outcome = typeof document.outcome === "string" ? document.outcome : void 0;
	const spent = outcome === void 0 || outcome === "SUCCESS" || outcome === "OK";
	return {
		spent,
		...outcome === void 0 ? {} : { outcome },
		...spent ? {} : { error: outcome }
	};
}
//#endregion
//#region src/credentials.ts
/**
* The plugin's own credential and state.
*
* The desktop app signs in with the OAuth 2.0 device authorization grant
* (RFC 8628): the app asks the authorization server for a device code, opens
* the account page in the browser, and polls the token endpoint until the
* person signed in. The plugin can run the same grant itself, which means the
* plugin works on a machine where the desktop app was never installed, and
* the only human step is the person signing in to their own account in their
* own browser.
*
* What this module stores is deliberately *not* written into the desktop
* app's files. The app keeps two files whose `generation` counters must stay
* in step, and it treats a mismatch as "signed in somewhere else" and demands
* a new sign-in; the plugin has no business writing there. So the plugin keeps
* its own copy under the Harness home, next to the files the sibling desktop
* connectors keep (`~/.dsh/.minimaxcode-auth.json`).
*
* @module dsh-minimax-connect/credentials
*/
/** The file the plugin's own credential lives in. */
const PLUGIN_CREDENTIAL_FILENAME = ".minimaxcode-auth.json";
/** The file the plugin's own settings and session live in. */
const PLUGIN_STATE_FILENAME = ".minimaxcode-state.json";
/**
* The Harness home.
*
* The host resolves it the same way: the `DSH_HOME` environment variable when
* it is set, otherwise `~/.dsh`. The plugin resolves it on its own rather
* than importing the host's helper, so it also works in a plain command line
* where the host's packages are not installed.
*/
function dshHome(env = process.env) {
	const override = env.DSH_HOME;
	return typeof override === "string" && override.length > 0 ? override : join(homedir(), ".dsh");
}
/** Where the plugin's credential lives. */
function pluginCredentialPath(env = process.env) {
	return join(dshHome(env), PLUGIN_CREDENTIAL_FILENAME);
}
/** Where the plugin's state lives. */
function pluginStatePath(env = process.env) {
	return join(dshHome(env), PLUGIN_STATE_FILENAME);
}
/** Write a document atomically, readable by its owner only. */
async function writePrivate(path, payload) {
	await mkdir(dirname(path), { recursive: true });
	const temporary = `${path}.tmp`;
	await writeFile(temporary, `${JSON.stringify(payload, null, 2)}\n`, { mode: 384 });
	await rename(temporary, path);
}
/** Read the plugin's own credential. */
async function readPluginCredential(env = process.env) {
	let text;
	try {
		text = await readFile(pluginCredentialPath(env), "utf8");
	} catch {
		return;
	}
	let document;
	try {
		document = JSON.parse(text);
	} catch {
		return;
	}
	if (typeof document !== "object" || document === null) return void 0;
	const record = document;
	const accessToken = record.accessToken;
	if (typeof accessToken !== "string" || accessToken.length === 0) return void 0;
	const expiresAtMs = typeof record.expiresAtMs === "number" ? record.expiresAtMs : void 0;
	return {
		schemaVersion: typeof record.schemaVersion === "number" ? record.schemaVersion : 1,
		clientId: typeof record.clientId === "string" ? record.clientId : MINIMAX_OAUTH_CLIENT_ID,
		scopes: Array.isArray(record.scopes) ? record.scopes.filter((s) => typeof s === "string") : [...MINIMAX_OAUTH_SCOPES],
		audience: typeof record.audience === "string" ? record.audience : MINIMAX_OAUTH_AUDIENCE,
		accessToken,
		refreshToken: typeof record.refreshToken === "string" ? record.refreshToken : void 0,
		expiresAtMs,
		obtainedAtMs: typeof record.obtainedAtMs === "number" ? record.obtainedAtMs : void 0
	};
}
/** Write the plugin's own credential. */
async function writePluginCredential(credential, env = process.env) {
	await writePrivate(pluginCredentialPath(env), credential);
}
/** Remove the plugin's own credential, which is what signing out means. */
async function deletePluginCredential(env = process.env) {
	const { rm } = await import("node:fs/promises");
	await rm(pluginCredentialPath(env), { force: true });
}
/** Read the plugin's own state. */
async function readPluginState(env = process.env) {
	let text;
	try {
		text = await readFile(pluginStatePath(env), "utf8");
	} catch {
		return {
			schemaVersion: 1,
			autoCheckin: false
		};
	}
	let document;
	try {
		document = JSON.parse(text);
	} catch {
		return {
			schemaVersion: 1,
			autoCheckin: false
		};
	}
	if (typeof document !== "object" || document === null) return {
		schemaVersion: 1,
		autoCheckin: false
	};
	const record = document;
	const session = record.deviceLogin;
	const deviceLogin = typeof session === "object" && session !== null ? (() => {
		const value = session;
		if (typeof value.deviceCode !== "string" || typeof value.codeVerifier !== "string") return void 0;
		return {
			deviceCode: value.deviceCode,
			codeVerifier: value.codeVerifier,
			userCode: typeof value.userCode === "string" ? value.userCode : "",
			verificationUri: typeof value.verificationUri === "string" ? value.verificationUri : "",
			verificationUriComplete: typeof value.verificationUriComplete === "string" ? value.verificationUriComplete : "",
			expiresAtMs: typeof value.expiresAtMs === "number" ? value.expiresAtMs : 0
		};
	})() : void 0;
	return {
		schemaVersion: typeof record.schemaVersion === "number" ? record.schemaVersion : 1,
		autoCheckin: record.autoCheckin === true,
		...typeof record.showPill === "boolean" ? { showPill: record.showPill } : {},
		...typeof record.imageAspectRatio === "string" && record.imageAspectRatio.length > 0 ? { imageAspectRatio: record.imageAspectRatio } : {},
		...typeof record.imageArea === "string" && record.imageArea.length > 0 ? { imageArea: record.imageArea } : {},
		...typeof record.defaultReasoningLevel === "string" && REASONING_LEVEL_CHOICES.includes(record.defaultReasoningLevel) ? { defaultReasoningLevel: record.defaultReasoningLevel } : {},
		lastClaimDay: typeof record.lastClaimDay === "string" ? record.lastClaimDay : void 0,
		lastClaimAtMs: typeof record.lastClaimAtMs === "number" ? record.lastClaimAtMs : void 0,
		lastClaimPoints: typeof record.lastClaimPoints === "number" ? record.lastClaimPoints : void 0,
		deviceLogin
	};
}
/** Write the plugin's own state. */
async function writePluginState(state, env = process.env) {
	await writePrivate(pluginStatePath(env), state);
}
/** Whether the credential is close enough to expiry to be worth refreshing. */
function credentialNeedsRefresh(credential, now = Date.now()) {
	if (credential.expiresAtMs === void 0) return false;
	return credential.expiresAtMs - now <= 12e4;
}
/** The credential in the shape the account endpoints expect. */
function toOAuthCredential(credential) {
	return {
		token: credential.accessToken,
		refreshToken: credential.refreshToken,
		expiresAtMs: credential.expiresAtMs,
		clientId: credential.clientId,
		scopes: credential.scopes,
		audience: credential.audience
	};
}
//#endregion
//#region src/failure.ts
/**
* Match a shape of the upstream's message.
*
* The patterns name *facts* rather than identifiers: "no active subscription"
* is a fact about the account, "2062" is a number another system chose.
*/
const SHAPES = [
	{
		kind: "subscription",
		pattern: /no active (token plan|subscription)|not subscribed|no subscription|套餐等级不支持|套餐不支持|升级套餐/i
	},
	{
		kind: "credentials",
		pattern: /login fail|log ?in fail|unauthorized|invalid api[ _-]?key|api secret key|invalid credential|authentication (failed|error)/i
	},
	{
		kind: "quota",
		pattern: /insufficient|quota (exceed|exhaust)|balance (is )?(not enough|insufficient)|not enough (credit|balance)|credit (exceed|exhaust)|超出|余额不足/i
	},
	{
		kind: "rate-limited",
		pattern: /rate ?limit|too many requests|请求过于频繁|频率限制/i
	},
	{
		kind: "parameters",
		pattern: /invalid (parameter|argument|request|value)|parameter .* (invalid|must be|not allowed)|unsupported (parameter|value|model)|must be (a |an )?(string|number|array|object|boolean)|参数(错误|无效)|不合法/i
	}
];
/**
* Classify a failure by what the upstream said and how it said it.
*
* @param message - The upstream's message, or a description of what went
*   wrong locally.
* @param status - The HTTP status the answer arrived with, when there was one.
* @returns The kind of failure. A failure this plugin does not recognise is
*   `upstream` rather than a guess: the remedy for an unknown failure is to
*   show the upstream's words, not to pretend to know better.
*/
function classifyFailure(message, status) {
	if (status === 401 || status === 403) return "credentials";
	if (status === 429) return "rate-limited";
	for (const shape of SHAPES) if (shape.pattern.test(message)) return shape.kind;
	if (status === 402) return "subscription";
	if (status === 400 || status === 422) return "parameters";
	return "upstream";
}
/**
* How long to hold off before trying the same thing again.
*
* A failure that spent nothing has nothing to cool down: the caller fixed
* something and may try again at once. A failure that happened after the
* upstream accepted the work may already have been charged for, so a retry
* right away is another charge — that one waits.
*
* @returns The wait in milliseconds, or zero when no wait is warranted.
*/
function cooldownFor(failure) {
	return failure.charged ? COOLDOWN_MS : 0;
}
/** The wait after a failure that may already have been charged for. */
const COOLDOWN_MS = 3e4;
//#endregion
//#region src/generation.ts
/** Open-platform API host per region. */
const MINIMAX_API_HOSTS = {
	cn: "https://api.minimax.cn",
	io: "https://api.minimaxi.com",
	com: "https://api.minimaxi.com"
};
/** Image generation endpoint: the documented OpenAI-style path. */
const IMAGE_GENERATIONS_PATH = "/v1/images/generations";
/** The endpoint that hands out the account's open-platform key. */
const PLAN_CREDIT_PATH = "/backend/account/token_plan_credit";
/** The host the plan key comes from, per region. */
const PLAN_CREDIT_HOSTS = {
	cn: "https://www.minimaxi.com",
	io: "https://www.minimaxi.com",
	com: "https://www.minimaxi.com"
};
/** Video generation task endpoint. */
const VIDEO_GENERATION_PATH = "/v2/video_generation";
/** Video task query endpoint; the task id is the path segment. */
const VIDEO_QUERY_PATH = "/v2/query/video_generation";
/** The image models the endpoint serves. */
const IMAGE_MODELS = ["MiniMax-H3-Image", "MiniMax-H3-Image-Highspeed"];
/**
* The video models the endpoint serves.
*
* Which of them a given account may use is the plan's decision, not the
* plugin's: measured on **2026-11-25**, a `Go` account was refused
* `MiniMax-H3` with `2068 当前 Token Plan 套餐等级不支持该模型` while
* `MiniMax-H3-Max` went through. So the list is offered whole and the
* default is the one that a merely-subscribed account can actually use —
* picking the other one by default would make the panel fail for every
* reader who never touched the control.
*/
const VIDEO_MODELS = ["MiniMax-H3-Max", "MiniMax-H3"];
/** The video model a task is started with when the caller does not choose. */
const VIDEO_MODEL = VIDEO_MODELS[0];
/** Aspect ratios the desktop app offers for images. */
const IMAGE_ASPECT_RATIOS = [
	"auto",
	"16:9",
	"3:2",
	"4:3",
	"5:4",
	"1:1",
	"4:5",
	"3:4",
	"2:3",
	"9:16",
	"3:1",
	"1:3"
];
/** Output areas the endpoint serves. */
const IMAGE_AREAS = [
	"1K",
	"2K",
	"4K"
];
/**
* Aspect ratios the endpoint serves for video.
*
* `adaptive` is in the list because the endpoint accepts it, but it is only
* meaningful for an image-to-video call: a text-only call is refused with
* `t2va(纯文本)场景必须显式指定 ratio 且不能为 adaptive`. The panel keeps it
* out of the text case rather than letting the reader pick a value that is
* guaranteed to be refused.
*/
const VIDEO_RATIOS = [
	"adaptive",
	"21:9",
	"16:9",
	"4:3",
	"1:1",
	"3:4",
	"9:16"
];
/** Output resolutions the endpoint serves for video. */
const VIDEO_RESOLUTIONS = [
	"480P",
	"720P",
	"768P",
	"2K"
];
/** Durations the endpoint serves for video, in seconds. */
const VIDEO_DURATIONS = [
	4,
	5,
	6,
	7,
	8,
	9,
	10,
	11,
	12,
	13,
	14,
	15
];
/**
* What each video model accepts, as measured against the live endpoint.
*
* The two models do not accept the same choices, and the endpoint names the
* difference itself when asked for something wrong. Measured **2026-11-25**,
* by sending a legal body with one deliberately wrong field so that the
* answer names the legal values without creating a task:
*
*  - `MiniMax-H3` answers `supported durations: 4s … 15s`;
*  - `MiniMax-H3-Max` answers `supported durations: 5s … 15s` — no 4 seconds;
*  - `MiniMax-H3` names `480P, 768P, 2K`; `MiniMax-H3-Max` names `480P, 768P`.
*
* `720P` is accepted by both even though that message does not name it, and
* was watched to finish: a `MiniMax-H3-Max` task at 720P came back
* `succeeded`. The message is a subset, not a contract, so the tables below
* follow what actually ran rather than the sentence in the error.
*
* `2K` is offered for `MiniMax-H3` (named by the endpoint) and withheld from
* `MiniMax-H3-Max` (not named by it, and the one probe that could have
* settled it is the one this account may not run — see `VIDEO_MODELS`).
* Offering something that might be refused costs an attempt; leaving a
* higher-tier choice out costs only the choice.
*/
const VIDEO_MODEL_OPTIONS = [{
	id: "MiniMax-H3-Max",
	durations: [
		5,
		6,
		7,
		8,
		9,
		10,
		11,
		12,
		13,
		14,
		15
	],
	resolutions: [
		"480P",
		"720P",
		"768P"
	],
	ratios: [...VIDEO_RATIOS]
}, {
	id: "MiniMax-H3",
	durations: [
		4,
		5,
		6,
		7,
		8,
		9,
		10,
		11,
		12,
		13,
		14,
		15
	],
	resolutions: [
		"480P",
		"720P",
		"768P",
		"2K"
	],
	ratios: [...VIDEO_RATIOS]
}];
/** A generation call that the upstream refused, with the reason it gave. */
var GenerationError = class extends Error {
	/** The upstream's own status code, when it gave one. */
	code;
	/**
	* What kind of failure this is, and what it cost.
	*
	* The verdict is what a caller acts on: it says whether the remedy is to
	* change something, to sign in again, or to wait, and whether the work may
	* already have been charged for.
	*/
	verdict;
	constructor(message, code, verdict) {
		super(message);
		this.name = "GenerationError";
		this.code = code;
		this.verdict = {
			kind: verdict?.kind ?? classifyFailure(message, code),
			charged: verdict?.charged ?? false,
			upstream: verdict?.upstream ?? (code === void 0 ? void 0 : {
				status: code,
				code,
				message
			})
		};
	}
};
/**
* Read the account's open-platform key.
*
* The credit endpoint answers the desktop app's OAuth bearer, and its
* answer carries the key. It is not a secret the person had to configure: it
* belongs to the account, the same way the balance does.
*/
async function fetchPlanApiKey(credential, region, fetchImpl = fetch) {
	const response = await fetchImpl(`${PLAN_CREDIT_HOSTS[region]}${PLAN_CREDIT_PATH}?business=Agent&device_platform=desktop`, { headers: {
		accept: "application/json",
		authorization: `Bearer ${credential.token}`
	} });
	if (!response.ok) throw new GenerationError(`token plan credit request failed: HTTP ${response.status}`, response.status);
	const key = (await response.json()).api_key;
	return typeof key === "string" && key.length > 0 ? key : void 0;
}
/** The upstream's error message, when the body carries one. */
function readErrorMessage(body) {
	if (typeof body !== "object" || body === null) return void 0;
	const record = body;
	const error = record.error;
	if (typeof error === "object" && error !== null) {
		const message = error.message;
		if (typeof message === "string") return message;
	}
	const base = record.base_resp;
	if (typeof base === "object" && base !== null) {
		const message = base.status_msg;
		if (typeof message === "string") return message;
	}
}
/**
* The upstream's own refusal, when it answers with one.
*
* The generation endpoints do not always use the HTTP status to say no: a
* task that does not exist comes back as `200` with
* `base_resp.status_code: 2013`. Reading only the HTTP status would turn
* that into an empty answer and leave the caller polling a task that will
* never arrive, so the body's own code is checked too.
*/
function readBodyRefusal(body) {
	const code = readErrorCode(body);
	if (code === void 0 || code === 0) return void 0;
	return {
		message: readErrorMessage(body) ?? `the upstream refused the request (${code})`,
		code
	};
}
/** The upstream's own code, when the body carries one. */
function readErrorCode(body) {
	if (typeof body !== "object" || body === null) return void 0;
	const record = body;
	const error = record.error;
	if (typeof error === "object" && error !== null) {
		const code = error.http_code;
		const parsed = typeof code === "string" ? Number(code) : code;
		if (typeof parsed === "number" && Number.isFinite(parsed)) return parsed;
	}
	const base = record.base_resp;
	if (typeof base === "object" && base !== null) {
		const code = base.status_code;
		if (typeof code === "number" && Number.isFinite(code)) return code;
	}
}
/**
* Call a generation endpoint and turn its refusal into a readable error.
*
* The upstream reports a bad parameter as HTTP 400 with a code in the
* message, and a bad credential as HTTP 401; both arrive as an error body
* whose `error.message` says what was wrong. The message is kept verbatim
* because it names the offending field.
*/
async function callGeneration(apiKey, url, body, fetchImpl) {
	const response = await fetchImpl(url, {
		method: "POST",
		headers: {
			accept: "application/json",
			authorization: `Bearer ${apiKey}`,
			"content-type": "application/json"
		},
		body: JSON.stringify(body)
	});
	const text = await response.text();
	let document;
	try {
		document = JSON.parse(text);
	} catch {
		if (!response.ok) throw new GenerationError(`generation request failed: HTTP ${response.status}`, response.status, {
			charged: false,
			upstream: {
				status: response.status,
				message: `generation request failed: HTTP ${response.status}`
			}
		});
		throw new GenerationError("generation response was not JSON", void 0, { charged: false });
	}
	if (!response.ok) {
		const message = readErrorMessage(document) ?? `generation request failed: HTTP ${response.status}`;
		const code = readErrorCode(document);
		throw new GenerationError(message, code ?? response.status, {
			kind: classifyFailure(message, response.status),
			charged: false,
			upstream: {
				status: response.status,
				code,
				message
			}
		});
	}
	const refusal = readBodyRefusal(document);
	if (refusal !== void 0) throw new GenerationError(refusal.message, refusal.code, {
		kind: classifyFailure(refusal.message, response.status),
		charged: false,
		upstream: {
			status: response.status,
			code: refusal.code,
			message: refusal.message
		}
	});
	return document ?? {};
}
/**
* Generate images from a prompt.
*
* The bytes are fetched while the URL is still fresh: the endpoint's link
* expires in 24 hours, and a plugin that only kept the link would leave the
* picture behind.
*/
async function generateImages(options) {
	const fetchImpl = options.fetchImpl ?? fetch;
	const body = {
		model: options.model ?? IMAGE_MODELS[0],
		prompt: options.prompt,
		response_format: "url"
	};
	if (options.count !== void 0) body.n = options.count;
	if (options.aspectRatio !== void 0) body.aspect_ratio = options.aspectRatio;
	if (options.area !== void 0) body.area = options.area;
	const document = await callGeneration(options.apiKey, `${MINIMAX_API_HOSTS[options.region]}${IMAGE_GENERATIONS_PATH}`, body, fetchImpl);
	const images = [];
	for (const entry of document.data ?? []) {
		if (typeof entry !== "object" || entry === null) continue;
		const record = entry;
		const image = {};
		if (typeof record.url === "string") image.url = record.url;
		if (typeof record.size === "string") image.size = record.size;
		if (typeof record.revised_prompt === "string") image.revisedPrompt = record.revised_prompt;
		if (typeof record.b64_json === "string") {
			image.bytes = Buffer.from(record.b64_json, "base64");
			image.mediaType = "image/jpeg";
		}
		images.push(image);
	}
	const usage = document.usage;
	return {
		images,
		generatedImages: typeof usage?.generated_images === "number" ? usage.generated_images : void 0,
		totalTokens: typeof usage?.total_tokens === "number" ? usage.total_tokens : void 0,
		requestId: typeof document.request_id === "string" ? document.request_id : void 0
	};
}
/**
* Download a generated image's bytes.
*
* The link the endpoint hands out is good for a day; the picture is fetched
* now so that nothing the plugin shows depends on that clock.
*/
async function downloadImage(url, fetchImpl = fetch) {
	const response = await fetchImpl(url);
	if (!response.ok) throw new GenerationError(`image download failed: HTTP ${response.status}`, response.status);
	return {
		bytes: new Uint8Array(await response.arrayBuffer()),
		mediaType: (response.headers.get("content-type") ?? "image/jpeg").split(";")[0] ?? "image/jpeg"
	};
}
/**
* Start a video generation task.
*
* The task is asynchronous: the endpoint answers with an identifier and the
* video appears later, so the caller polls {@link queryVideoTask}.
*/
async function startVideoTask(options) {
	const fetchImpl = options.fetchImpl ?? fetch;
	const content = [{
		type: "text",
		text: options.prompt
	}];
	if (options.firstFrameUrl !== void 0) content.push({
		type: "image_url",
		image_url: { url: options.firstFrameUrl },
		role: "first_frame"
	});
	if (options.lastFrameUrl !== void 0) content.push({
		type: "image_url",
		image_url: { url: options.lastFrameUrl },
		role: "last_frame"
	});
	const body = {
		model: options.model ?? VIDEO_MODEL,
		content
	};
	if (options.duration !== void 0) body.duration = options.duration;
	if (options.resolution !== void 0) body.resolution = options.resolution;
	if (options.ratio !== void 0) body.ratio = options.ratio;
	const taskId = (await callGeneration(options.apiKey, `${MINIMAX_API_HOSTS[options.region]}${VIDEO_GENERATION_PATH}`, body, fetchImpl)).task_id;
	if (typeof taskId !== "string" || taskId.length === 0) throw new GenerationError("the video task carried no task id");
	return taskId;
}
/**
* Read a video task's state.
*
* The finished video's address is in the task's content; the endpoint also
* reports a plain `status` string for the simpler shape.
*/
async function queryVideoTask(options) {
	const response = await (options.fetchImpl ?? fetch)(`${MINIMAX_API_HOSTS[options.region]}${VIDEO_QUERY_PATH}/${encodeURIComponent(options.taskId)}`, { headers: {
		accept: "application/json",
		authorization: `Bearer ${options.apiKey}`
	} });
	const text = await response.text();
	let document;
	try {
		document = JSON.parse(text) ?? {};
	} catch {
		throw new GenerationError(`video task query failed: HTTP ${response.status}`, response.status, {
			charged: true,
			upstream: {
				status: response.status,
				message: `video task query failed: HTTP ${response.status}`
			}
		});
	}
	if (!response.ok) {
		const message = readErrorMessage(document) ?? `video task query failed: HTTP ${response.status}`;
		const code = readErrorCode(document);
		throw new GenerationError(message, code ?? response.status, {
			kind: classifyFailure(message, response.status),
			charged: true,
			upstream: {
				status: response.status,
				code,
				message
			}
		});
	}
	const refusal = readBodyRefusal(document);
	if (refusal !== void 0) throw new GenerationError(refusal.message, refusal.code, {
		kind: classifyFailure(refusal.message, response.status),
		charged: true,
		upstream: {
			status: response.status,
			code: refusal.code,
			message: refusal.message
		}
	});
	const task = document.task ?? document;
	const content = task.content;
	const usage = task.usage;
	const taskError = task.error;
	const errorCode = taskError?.code;
	const parsedErrorCode = typeof errorCode === "string" ? Number(errorCode) : errorCode;
	const taskErrorMessage = taskError?.message;
	return {
		taskId: options.taskId,
		status: typeof task.status === "string" ? task.status : void 0,
		url: typeof content?.url === "string" ? content.url : void 0,
		resolution: typeof task.resolution === "string" ? task.resolution : void 0,
		duration: typeof task.duration === "number" ? task.duration : void 0,
		ratio: typeof task.ratio === "string" ? task.ratio : void 0,
		totalSeconds: typeof usage?.total_seconds === "number" ? usage.total_seconds : void 0,
		totalTokens: typeof usage?.total_tokens === "number" ? usage.total_tokens : void 0,
		...taskErrorMessage === void 0 && (parsedErrorCode === void 0 || !Number.isFinite(parsedErrorCode)) ? {} : { error: {
			...typeof parsedErrorCode === "number" && Number.isFinite(parsedErrorCode) ? { code: parsedErrorCode } : {},
			...typeof taskErrorMessage === "string" ? { message: taskErrorMessage } : {}
		} }
	};
}
//#endregion
//#region src/image-model.ts
/**
* Expose MiniMax H3 image generation models through DSH's standard LLM model
* picker by bridging `LlmAdapter` requests to `/v1/images/generations`.
*
* DSH's `ctx.llm` only accepts chat adapters, so image generation models are
* advertised as non-reasoning text models and intercepted before reaching the
* Anthropic Messages chat gateway.
*
* @module dsh-minimax-connect/image-model
*/
const IMAGE_MODEL_SPECS = [{
	id: "MiniMax-H3-Image",
	name: "H3-Image (生图)",
	description: "MiniMax H3 图像生成模型（支持在输入框工具栏或提示词 --ar / --2k 调整画幅与清晰度）"
}, {
	id: "MiniMax-H3-Image-Highspeed",
	name: "H3-Image-Highspeed (高速生图)",
	description: "MiniMax H3 高速图像生成模型（出图更快，支持画幅与清晰度设置）"
}];
const DEFAULT_IMAGE_ASPECT_RATIO = "auto";
const DEFAULT_IMAGE_AREA = "1K";
/** Local directory name under `dshHome()` for persisted generated images. */
const MINIMAX_IMAGES_DIRNAME = "minimax-images";
/** Maximum prompt length forwarded to the image generation endpoint. */
const MAX_IMAGE_PROMPT_CHARS = 2e3;
const FRAMEWORK_MARKERS = [
	"Current runtime context",
	"Current working directory:",
	"Time sampled while preparing",
	"Elapsed since the preceding",
	"Available skills:",
	"[Plugin context from",
	"[the previous turn was interrupted",
	"<system-reminder>",
	"<available_skills>",
	"<mcp_catalog>",
	"<hindsight_pages>",
	"<hindsight_page_refresh>",
	"<hindsight_knowledge",
	"A skill is a reusable set of task-specific instructions",
	"The following MCP servers are available",
	"You are an AI agent powered by"
];
const TITLE_PROMPT_PATTERNS = [
	/generate\s+a\s+(?:short|brief|concise)\s+title/i,
	/session\s+title/i,
	/conversation\s+title/i,
	/生成.*(?:简短)?标题/,
	/起一个.*标题/
];
const COMPACTION_PROMPT_PATTERNS = [
	/summarize\s+the\s+conversation/i,
	/compact\s+the\s+conversation/i,
	/总结.*对话/
];
/** Strip an optional `provider/` prefix from a model id. */
function bareModelId(model) {
	const slash = model.lastIndexOf("/");
	return (slash >= 0 ? model.slice(slash + 1) : model).trim();
}
/** Resolve a model id to one of the canonical H3 image model ids, if it matches. */
function resolveCanonicalImageModelId(model) {
	if (typeof model !== "string" || model.trim().length === 0) return void 0;
	const lower = bareModelId(model).toLowerCase();
	return IMAGE_MODEL_SPECS.find((spec) => spec.id.toLowerCase() === lower)?.id;
}
/** Whether `model` targets one of the MiniMax H3 image generation models. */
function isImageGenerationModel(model) {
	return resolveCanonicalImageModelId(model) !== void 0;
}
/** Model descriptors advertised in DSH's model picker. */
function listImageModels(provider) {
	return IMAGE_MODEL_SPECS.map((spec) => ({
		provider,
		id: spec.id,
		name: spec.name,
		description: spec.description,
		inputModalities: ["text"]
	}));
}
/** Resolved metadata for one exact image model route (non-reasoning). */
function resolveImageModelInfo(provider, model) {
	const canonical = resolveCanonicalImageModelId(model);
	const spec = IMAGE_MODEL_SPECS.find((entry) => entry.id === canonical) ?? IMAGE_MODEL_SPECS[0];
	return {
		provider,
		id: spec.id,
		name: spec.name,
		description: spec.description,
		inputModalities: ["text"],
		context: { contextWindow: 1e6 },
		defaultMaxTokens: 4096
	};
}
/** Flatten all text blocks of a message into a single string. */
function textOfBlocks(blocks) {
	if (!Array.isArray(blocks)) return "";
	const parts = [];
	for (const block of blocks) if (block && typeof block === "object" && block.type === "text" && typeof block.text === "string") parts.push(block.text);
	return parts.join("\n");
}
/** Remove framework-injected XML blocks that may ride inside a user message. */
function stripInjectedBlocks(text) {
	return text.replace(/<system-reminder>[\s\S]*?<\/system-reminder>/gi, "").replace(/<hindsight_page_refresh>[\s\S]*?<\/hindsight_page_refresh>/gi, "").replace(/<hindsight_pages>[\s\S]*?<\/hindsight_pages>/gi, "").replace(/<hindsight_knowledge[\s\S]*?<\/hindsight_knowledge>/gi, "").replace(/<available_skills>[\s\S]*?<\/available_skills>/gi, "").replace(/<mcp_catalog>[\s\S]*?<\/mcp_catalog>/gi, "").trim();
}
function looksLikeFramework(text) {
	const head = text.slice(0, 400);
	if (head.startsWith("<")) return true;
	if (/^[<[]/.test(head) && head.includes(">")) return true;
	return FRAMEWORK_MARKERS.some((marker) => head.includes(marker));
}
/**
* Detect host auxiliary requests (session title generation, compaction) so
* selecting an image model for a new session never spends image quota on a
* title call.
*/
function detectAuxiliaryPurpose(options) {
	if (options.purpose === "session-title" || options.purpose === "compaction") return options.purpose;
	const systemParts = [];
	if (typeof options.system === "string" && options.system.length > 0) systemParts.push(options.system);
	for (const msg of options.messages ?? []) if (msg.role === "system") systemParts.push(textOfBlocks(msg.content));
	const systemText = systemParts.join("\n");
	if (systemText.length > 0) {
		if (TITLE_PROMPT_PATTERNS.some((pattern) => pattern.test(systemText))) return "session-title";
		if (COMPACTION_PROMPT_PATTERNS.some((pattern) => pattern.test(systemText))) return "compaction";
	}
}
/**
* Extract the real user prompt from a DSH conversation transcript.
*
* Prefers messages explicitly tagged `source.kind === 'user'`, which excludes
* plugin-injected context (`source.kind === 'plugin'`) and tool results
* (`source.kind === 'tool'`). Falls back to content heuristics when a caller
* constructs messages without `source`.
*/
function extractImagePrompt(messages) {
	if (!Array.isArray(messages) || messages.length === 0) return "";
	for (let i = messages.length - 1; i >= 0; i -= 1) {
		const message = messages[i];
		if (message === void 0 || message.role !== "user") continue;
		if (message.source?.kind !== "user") continue;
		const cleaned = stripInjectedBlocks(textOfBlocks(message.content));
		if (cleaned.length > 0) return cleaned.slice(0, MAX_IMAGE_PROMPT_CHARS);
	}
	let fallback = "";
	for (let i = messages.length - 1; i >= 0; i -= 1) {
		const message = messages[i];
		if (message === void 0 || message.role !== "user") continue;
		if (message.source?.kind === "plugin" || message.source?.kind === "tool") continue;
		const cleaned = stripInjectedBlocks(textOfBlocks(message.content));
		if (cleaned.length === 0 || looksLikeFramework(cleaned)) continue;
		if (cleaned.length <= MAX_IMAGE_PROMPT_CHARS) return cleaned;
		if (fallback.length === 0) fallback = cleaned.slice(0, MAX_IMAGE_PROMPT_CHARS);
	}
	return fallback;
}
const VALID_ASPECT_RATIOS = new Map(IMAGE_ASPECT_RATIOS.map((value) => [value.toLowerCase(), value]));
const VALID_AREAS = new Map(IMAGE_AREAS.map((value) => [value.toLowerCase(), value]));
/** Validate an aspect ratio against MiniMax H3's supported list. */
function normalizeAspectRatio(value) {
	if (typeof value !== "string") return void 0;
	return VALID_ASPECT_RATIOS.get(value.trim().toLowerCase());
}
/** Validate an output area (`1K` / `2K` / `4K`) against MiniMax H3's list. */
function normalizeImageArea(value) {
	if (typeof value !== "string") return void 0;
	return VALID_AREAS.get(value.trim().toLowerCase());
}
/**
* Parse optional inline directives (`--ar 16:9`, `--2k`, `--area 4K`, `--n 2`)
* out of a user's prompt while keeping defaults from the composer pill.
*/
function parseImagePromptDirectives(rawPrompt, defaults) {
	let aspectRatio = normalizeAspectRatio(defaults?.aspectRatio) ?? "auto";
	let area = normalizeImageArea(defaults?.area) ?? "1K";
	let count = 1;
	let prompt = rawPrompt.replace(/(?:^|\s)--(?:ar|aspect|ratio)(?:=|\s+)([^\s]+)/gi, (full, rawValue) => {
		const normalized = normalizeAspectRatio(rawValue);
		if (normalized === void 0) return full;
		aspectRatio = normalized;
		return " ";
	}).replace(/(?:^|\s)--(?:area|size)(?:=|\s+)([^\s]+)/gi, (full, rawValue) => {
		const normalized = normalizeImageArea(rawValue);
		if (normalized === void 0) return full;
		area = normalized;
		return " ";
	}).replace(/(?:^|\s)--(1k|2k|4k)(?=\s|$)/gi, (_full, rawValue) => {
		const normalized = normalizeImageArea(rawValue);
		if (normalized !== void 0) area = normalized;
		return " ";
	}).replace(/(?:^|\s)--(?:n|count)(?:=|\s+)(\d+)(?=\s|$)/gi, (full, rawValue) => {
		const parsed = Number.parseInt(rawValue, 10);
		if (!Number.isInteger(parsed) || parsed < 1 || parsed > 4) return full;
		count = parsed;
		return " ";
	});
	prompt = prompt.replace(/[ \t]{2,}/g, " ").trim();
	return {
		prompt,
		aspectRatio,
		area,
		count
	};
}
/** Build a short text reply for auxiliary host requests without generating images. */
function buildAuxiliaryReply(purpose, options) {
	const compact = parseImagePromptDirectives(extractImagePrompt(options.messages)).prompt.replace(/\s+/g, " ").trim();
	if (purpose === "session-title") {
		if (compact.length === 0) return "MiniMax H3 生图";
		return `生图：${compact.length > 24 ? `${compact.slice(0, 24)}…` : compact}`;
	}
	return compact.length > 0 ? `图像生成会话：${compact.slice(0, 120)}` : "MiniMax H3 图像生成会话";
}
/** Map an image MIME type to a file extension. */
function extensionForMediaType(mediaType) {
	switch (mediaType.toLowerCase()) {
		case "image/png": return "png";
		case "image/webp": return "webp";
		case "image/gif": return "gif";
		default: return "jpg";
	}
}
/** Escape characters that break Markdown image links. */
function markdownSafeUrl(raw) {
	const queryIndex = raw.indexOf("?");
	const pathPart = queryIndex === -1 ? raw : raw.slice(0, queryIndex);
	const queryPart = queryIndex === -1 ? "" : raw.slice(queryIndex);
	return pathPart.replace(/~/g, "%7E").replace(/\(/g, "%28").replace(/\)/g, "%29").replace(/ /g, "%20") + queryPart.replace(/\(/g, "%28").replace(/\)/g, "%29").replace(/ /g, "%20");
}
/** Persist generated image bytes under `~/.dsh/minimax-images/`. */
async function saveImageToLocalDir(bytes, mediaType, index, options) {
	const dir = options?.dir ?? join(dshHome(options?.env), "minimax-images");
	await mkdir(dir, { recursive: true });
	const stamp = (options?.now ?? /* @__PURE__ */ new Date()).toISOString().replace(/[:.]/g, "-").slice(0, 19);
	const suffix = Math.random().toString(36).slice(2, 6);
	const ext = extensionForMediaType(mediaType);
	const filePath = join(dir, `minimax-h3-${stamp}-${suffix}-${index + 1}.${ext}`);
	await writeFile(filePath, bytes);
	return filePath;
}
/** Format generated images and metadata into Markdown rendered by DSH chat. */
function formatImageResponseMarkdown(params) {
	const sections = [];
	for (const [index, image] of params.images.entries()) {
		const label = params.images.length > 1 ? `MiniMax H3 生图 ${index + 1}` : "MiniMax H3 生图";
		const target = image.localPath !== void 0 ? markdownSafeUrl(image.localPath.replace(/\\/g, "/")) : image.url !== void 0 ? markdownSafeUrl(image.url) : void 0;
		if (target !== void 0) sections.push(`![${label}](${target})`);
	}
	const metaParts = [`模型：\`${params.model}\``];
	const sizes = params.images.map((img) => img.size).filter((s) => typeof s === "string" && s.length > 0);
	if (sizes.length > 0) metaParts.push(`尺寸：${sizes.join(", ")}`);
	metaParts.push(`画幅：${params.aspectRatio}`);
	metaParts.push(`清晰度：${params.area}`);
	if (params.totalTokens !== void 0 && params.totalTokens > 0) metaParts.push(`消耗：${params.totalTokens.toLocaleString("en-US")} tokens`);
	sections.push(`> ${metaParts.join(" · ")}`);
	const savedPaths = params.images.map((img) => img.localPath).filter((p) => typeof p === "string" && p.length > 0);
	if (savedPaths.length === 1) sections.push(`> 已保存：\`${savedPaths[0]}\``);
	else if (savedPaths.length > 1) sections.push(`> 已保存：\n${savedPaths.map((p) => `> - \`${p}\``).join("\n")}`);
	return sections.join("\n\n");
}
/**
* Helper to turn raw `generateImages` output into persisted local files plus
* optional DSH attachment copies.
*/
async function materializeGeneratedImages(result, deps) {
	const images = [];
	const saveLocal = deps.saveLocal ?? ((bytes, mediaType, index) => saveImageToLocalDir(bytes, mediaType, index));
	for (const [index, entry] of result.images.entries()) {
		if (entry.bytes === void 0 && entry.url === void 0) continue;
		let bytes = entry.bytes;
		let mediaType = entry.mediaType ?? "image/jpeg";
		if (bytes === void 0 && entry.url !== void 0) try {
			const downloaded = await deps.download(entry.url);
			bytes = downloaded.bytes;
			mediaType = downloaded.mediaType;
		} catch {
			images.push({
				url: entry.url,
				size: entry.size,
				revisedPrompt: entry.revisedPrompt
			});
			continue;
		}
		let localPath;
		if (bytes !== void 0) {
			try {
				localPath = await saveLocal(bytes, mediaType, index);
			} catch {
				localPath = void 0;
			}
			if (deps.saveAttachment !== void 0) try {
				await deps.saveAttachment(bytes, mediaType);
			} catch {}
		}
		images.push({
			localPath,
			url: localPath === void 0 ? entry.url : void 0,
			size: entry.size,
			revisedPrompt: entry.revisedPrompt
		});
	}
	return {
		images,
		totalTokens: result.totalTokens,
		requestId: result.requestId
	};
}
/** Emit one plain-text assistant response over DSH's `StreamChunk` protocol. */
async function* emitTextStream(text, totalTokens) {
	yield {
		type: "block-start",
		index: 0,
		blockType: "text"
	};
	yield {
		type: "text-delta",
		index: 0,
		text
	};
	yield {
		type: "block-end",
		index: 0,
		block: {
			type: "text",
			text
		}
	};
	if (totalTokens !== void 0 && totalTokens > 0) yield {
		type: "usage",
		usage: {
			inputTokens: 0,
			outputTokens: totalTokens,
			totalTokens
		}
	};
	yield {
		type: "finish",
		reason: { kind: "stop" }
	};
}
/** Stream one model-picker request targeted at a MiniMax H3 image model. */
function streamImageModelCall(options, bridge) {
	return { async *[Symbol.asyncIterator]() {
		if (options.signal?.aborted) {
			yield {
				type: "finish",
				reason: {
					kind: "aborted",
					failure: {
						message: "图片生成已取消",
						code: "ABORTED"
					}
				}
			};
			return;
		}
		const auxiliary = detectAuxiliaryPurpose(options);
		if (auxiliary !== void 0) {
			yield* emitTextStream(buildAuxiliaryReply(auxiliary, options));
			return;
		}
		const canonicalModel = resolveCanonicalImageModelId(options.model) ?? IMAGE_MODELS[0];
		const parsed = parseImagePromptDirectives(extractImagePrompt(options.messages), bridge.getDefaults());
		if (parsed.prompt.length === 0) {
			yield {
				type: "finish",
				reason: {
					kind: "error",
					failure: {
						message: "请提供要生成的画面描述（提示词为空）。",
						code: "INVALID_PROMPT"
					}
				}
			};
			return;
		}
		try {
			const result = await bridge.execute({
				model: canonicalModel,
				prompt: parsed.prompt,
				aspectRatio: parsed.aspectRatio,
				area: parsed.area,
				count: parsed.count,
				signal: options.signal
			});
			if (options.signal?.aborted) {
				yield {
					type: "finish",
					reason: {
						kind: "aborted",
						failure: {
							message: "图片生成已取消",
							code: "ABORTED"
						}
					}
				};
				return;
			}
			if (result.images.length === 0) {
				yield {
					type: "finish",
					reason: {
						kind: "error",
						failure: {
							message: "MiniMax H3 上游没有返回图片，请稍后重试。",
							code: "EMPTY_IMAGE_RESULT"
						}
					}
				};
				return;
			}
			yield* emitTextStream(formatImageResponseMarkdown({
				model: canonicalModel,
				aspectRatio: parsed.aspectRatio,
				area: parsed.area,
				images: result.images,
				totalTokens: result.totalTokens
			}), result.totalTokens);
		} catch (error) {
			if (options.signal?.aborted) {
				yield {
					type: "finish",
					reason: {
						kind: "aborted",
						failure: {
							message: "图片生成已取消",
							code: "ABORTED"
						}
					}
				};
				return;
			}
			const message = error instanceof Error ? error.message : String(error);
			const code = error instanceof GenerationError ? `MINIMAX_H3_${error.verdict.kind.toUpperCase().replace(/-/g, "_")}` : "MINIMAX_H3_ERROR";
			const status = error instanceof GenerationError ? error.verdict.upstream?.status : void 0;
			yield {
				type: "finish",
				reason: {
					kind: "error",
					failure: {
						message,
						code,
						...status === void 0 ? {} : { status }
					}
				}
			};
		}
	} };
}
//#endregion
//#region src/adapter.ts
/**
* Registering MiniMax Code's models as a DSH provider.
*
* The upstream endpoint is a standard Anthropic Messages API, so this plugin
* reuses the shared pi-ai adapter rather than implementing a transport: the
* work here is deciding *which* models to publish, pointing them at the right
* base URL, and keeping that in step with the live catalog.
*
* @module dsh-minimax-connect/adapter
*/
/** How long a silent stream may last before the transport gives up. */
const MINIMAX_STREAM_IDLE_TIMEOUT_MS = 6e5;
/**
* Adapter-owned defaults a resolved route must carry.
*
* `PiAiAdapterOptions.profiles` wants a *resolved* route, so the image bounds
* below are the schema's own defaults (20MiB base64 payload, 2048px pixel
* budget, 1MiB per inline version). The retry policy is resolved by the
* library's public helper rather than hand-written. Both were previously hidden
* behind a cast, which is also what hid the missing required `auth` option.
*/
const REQUEST_IMAGE_BUDGETS = {
	maxRequestImageBytes: 20971520,
	requestImageBudgetCount: 20,
	requestImagePixelBudget: 4194304,
	requestImageMaxBytes: 1048576
};
/** Unknown price, stated as zero rather than invented. */
const NO_COST = {
	input: 0,
	output: 0,
	cacheRead: 0,
	cacheWrite: 0
};
/**
* The reasoning levels pi-ai knows, in its own order.
*
* pi-ai's own list is `off, minimal, low, medium, high, xhigh, max`; upstream
* declares `default, low, medium, high, xhigh, max`. The two overlap on five
* names. `default` has no pi-ai counterpart — it is the effort upstream uses
* when the client names none — and `minimal` is a pi-ai level upstream does
* not offer.
*/
const PI_THINKING_LEVELS = [
	"minimal",
	"low",
	"medium",
	"high",
	"xhigh",
	"max"
];
/**
 * The reasoning levels a person may pick as the plugin-wide default.
 *
 * They are the names upstream and pi-ai share. Upstream's own `default`
 * level is the effort it uses when the client names none, so it is what
 * leaving this unset means; pi-ai's `minimal` is a level upstream does
 * not offer, so it is not one of the choices either.
 */
const REASONING_LEVEL_CHOICES = [
	"low",
	"medium",
	"high",
	"xhigh",
	"max"
];
/**
* Whether the request should use upstream's adaptive thinking form.
*
* Upstream now describes the thinking form each model accepts, and for the
* models that declare effort levels it is the adaptive one:
* `thinking: {type: "adaptive"}`, with the effort travelling beside it in
* `output_config.effort`.
*
* pi-ai's default for an Anthropic-compatible provider is the budget form
* (`thinking: {type: "enabled", budget_tokens}`). The gateway accepts that
* too — measured on 2026-12-03, where it produced thinking blocks exactly as
* the adaptive form did — but it carries no effort, so the levels upstream
* declares would have nowhere to travel. The adaptive form is therefore used
* for the models upstream declares effort levels for, and only for those: a
* model upstream says nothing about keeps the form it had.
*
* A `forced_off` model is excluded outright: every request it serves must
* leave reasoning off, and asking for the adaptive form is the one thing that
* could turn it on.
*
* @param model - Catalog entry to describe.
* @returns Whether the adaptive form is used for this model.
*/
function usesAdaptiveThinking(model) {
	if (model.thinkingMode === "forced_off") return false;
	return model.variants?.adaptive === true && model.effortLevels !== void 0 && model.effortLevels.length > 0;
}
/**
* Whether the descriptor may claim this model reasons.
*
* A `forced_off` model is one upstream refuses to reason with — the app's own
* resolver answers `invalid parameter` for an enabled request — so a descriptor
* that still claimed reasoning would let the host ask for a level the gateway
* refuses. When upstream lists the `none-thinking` form the request is allowed
* to say so explicitly, so reasoning stays declared and the level map offers
* nothing but `off`; without that form there is no form to send at all, and the
* model is published as one that does not reason.
*
* @param model - Catalog entry to describe.
* @returns The `reasoning` flag the descriptor carries.
*/
function declaredReasoning(model) {
	if (model.reasoning !== true) return false;
	if (model.thinkingMode !== "forced_off") return true;
	return model.variants?.noneThinking === true;
}
/** Every effort level pi-ai knows, hidden. */
function hiddenEffortLevels() {
	return Object.fromEntries(PI_THINKING_LEVELS.map((level) => [level, null]));
}
/**
* Build pi-ai's level map from the levels upstream declares.
*
* pi-ai reads the map in two ways. A level's *presence* decides whether the
* host may offer it, and its *value* is the string that travels on the wire.
* A level upstream does not declare is mapped to `null`, which hides it — so
* the host offers exactly the levels the gateway serves, and not one more.
*
* The `off` level is the exception and is not a wire value: pi-ai sends
* `thinking: {type: "disabled"}` for it, which the gateway refuses for a model
* whose reasoning is mandatory. It is therefore pinned to `null` for such a
* model — hiding the option and keeping the refusal out of the conversation —
* and left unmentioned for a model whose reasoning can be turned off.
*
* Two modes the 3.1.23 app added decide the map outright, because neither is a
* question about levels:
*
* - `forced_off` leaves `off` as the only level there is, so the request the
*   gateway accepts is the only request the host can ask for.
* - `hidden` offers no level at all, which is what upstream means by hiding the
*   control; reasoning then follows the model's own flag at upstream's default
*   effort.
*
* @param model - Catalog entry to describe.
* @returns The map, or undefined when the model offers no thinking control.
*/
function toThinkingLevelMap(model) {
	if (!declaredReasoning(model)) return void 0;
	const mode = model.thinkingMode;
	if (mode === "forced_off") return hiddenEffortLevels();
	if (mode === "hidden") return {
		off: null,
		...hiddenEffortLevels()
	};
	const levels = model.effortLevels;
	if (levels === void 0 || levels.length === 0) return model.reasoningOptional === true ? void 0 : { off: null };
	const map = {};
	if (model.reasoningOptional !== true) map.off = null;
	for (const level of PI_THINKING_LEVELS) map[level] = levels.includes(level) ? level : null;
	return map;
}
/**
* Translate one catalog entry into the descriptor pi-ai expects.
*
* Capabilities come from upstream rather than being assumed, so a model that
* loses tool support upstream stops advertising it here. `video` is dropped from
* the declared input modalities because pi-ai models images, not video.
*
* Three gateway quirks are encoded here, all measured against the live endpoint:
*
* - `authorization` is why this descriptor carries `headers` at all. pi-ai's
*   anthropic client sends the resolved apiKey as `x-api-key`, and MiniMax
*   rejects that alone with 401 "token is required"; it accepts both headers, so
*   the bearer value is added alongside rather than replacing it.
* - `thinkingLevelMap.off` is how a model says "reasoning cannot be turned
*   off". pi-ai answers an explicit `thinkingEnabled: false` with
*   `thinking: {type: "disabled"}` whenever `off` is not `null`, and omits the
*   field entirely when it is. Which of the two a model needs is upstream's
*   call, not this plugin's: `thinking_config.mode` is `switchable` for a model
*   that accepts the disabled form and `forced_on` for one that refuses it with
*   `400 ... requires adaptive thinking` (measured on 2026-12-03). So the
*   restriction is declared only where it is real — pinning `off` to `null` for
*   a switchable model would make its reasoning impossible to turn off, and
*   leaving it unset for a forced_on model would make the gateway answer 400.
* - `compat.forceAdaptiveThinking` is how the effort levels reach the wire.
*   Upstream declares them per model (`effort_options`) and asks for the
*   adaptive form (`variants`), which pi-ai sends as
*   `thinking: {type: "adaptive"}` with the chosen level in
*   `output_config.effort`. The gateway accepts that pair (measured on
*   2026-12-03), and the levels it declares are the only ones the host is
*   offered.
* - `reasoning` is narrowed for a `forced_off` model, because a model upstream
*   refuses to reason with must not advertise reasoning at all unless it also
*   declares the `none-thinking` form the request is then allowed to send. The
*   two modes the 3.1.23 app added (`forced_off`, `hidden`) are why the
*   descriptor is built from the mode rather than from "is reasoning optional".
*
* @param model - Catalog entry to describe.
* @param baseUrl - Region gateway base the anthropic client extends.
* @param authorization - Value for the `Authorization` header, when signed in.
* @returns The pi-ai model descriptor.
*/
function toPiModel(model, baseUrl, authorization) {
	const input = model.inputModalities.includes("image") ? ["text", "image"] : ["text"];
	const thinkingLevelMap = toThinkingLevelMap(model);
	return {
		id: model.id,
		name: model.name,
		api: "anthropic-messages",
		provider: MINIMAXCODE_PROVIDER_ID,
		baseUrl,
		reasoning: declaredReasoning(model),
		input: [...input],
		cost: { ...NO_COST },
		contextWindow: model.contextWindow,
		maxTokens: model.maxOutputTokens ?? 128e3,
		...authorization === void 0 ? {} : { headers: { authorization } },
		...usesAdaptiveThinking(model) ? { compat: { forceAdaptiveThinking: true } } : {},
		...thinkingLevelMap === void 0 ? {} : { thinkingLevelMap }
	};
}
/**
* An adapter that reports what each request used.
*
* The usage counters ride on the stream the gateway already sends, so
* measuring costs nothing extra: the chunk is copied out of the stream and
* handed to the callback, and the chunk itself still reaches the host
* unchanged. Both entry points are covered — the plain stream and the one a
* prepared call dispatches through — because the host may use either.
*/
var MeteredAdapter = class extends LlmAdapter {
	#inner;
	#onUsage;
	#imageGeneration;
	constructor(inner, onUsage, imageGeneration) {
		super();
		this.#inner = inner;
		this.#onUsage = onUsage;
		this.#imageGeneration = imageGeneration;
	}
	providerInfo(provider) {
		return this.#inner.providerInfo(provider);
	}
	providerRetryPolicy(provider) {
		return this.#inner.providerRetryPolicy(provider);
	}
	async listModels(provider) {
		const models = await this.#inner.listModels(provider);
		if (this.#imageGeneration === void 0) return models;
		const existing = new Set(models.map((entry) => entry.id.toLowerCase()));
		const extras = listImageModels(provider).filter((entry) => !existing.has(entry.id.toLowerCase()));
		return [...models, ...extras];
	}
	resolveModel(provider, model, signal) {
		if (this.#imageGeneration !== void 0 && isImageGenerationModel(model)) return Promise.resolve(resolveImageModelInfo(provider, model));
		return this.#inner.resolveModel(provider, model, signal);
	}
	async prepareCall(provider, model, signal) {
		if (this.#imageGeneration !== void 0 && isImageGenerationModel(model)) {
			const bridge = this.#imageGeneration;
			const canonical = resolveCanonicalImageModelId(model) ?? model;
			return {
				model: resolveImageModelInfo(provider, canonical),
				stream: (options) => this.#metered(streamImageModelCall(options, bridge), canonical)
			};
		}
		const prepared = await this.#inner.prepareCall(provider, model, signal);
		return {
			...prepared,
			stream: (options) => this.#metered(prepared.stream(options), model)
		};
	}
	stream(options) {
		if (this.#imageGeneration !== void 0 && isImageGenerationModel(options.model)) {
			const canonical = resolveCanonicalImageModelId(options.model) ?? options.model;
			return this.#metered(streamImageModelCall(options, this.#imageGeneration), canonical);
		}
		return this.#metered(this.#inner.stream(options), options.model);
	}
	/** Copy the usage out of a stream, leaving the stream itself untouched. */
	#metered(chunks, model) {
		const onUsage = this.#onUsage;
		if (onUsage === void 0) return chunks;
		return { async *[Symbol.asyncIterator]() {
			for await (const chunk of chunks) {
				if (chunk.type === "usage") {
					const usage = chunk.usage;
					onUsage(model, {
						inputTokens: usage.inputTokens,
						outputTokens: usage.outputTokens,
						cacheReadTokens: usage.cacheReadTokens ?? 0,
						cacheWriteTokens: usage.cacheWriteTokens ?? 0,
						reasoningTokens: usage.reasoningTokens ?? 0
					});
				}
				yield chunk;
			}
		} };
	}
};
/**
 * An adapter that answers the host's "which effort should this request use?"
 * with the level the person chose on the plugin's page.
 *
 * The host reads a default effort from exactly one place: the model info an
 * adapter reports. It refuses a default the model does not offer, so the
 * level is written only where the host and the upstream model agree on it.
 * A model that declares no levels of its own keeps the default it ships
 * with, which is what upstream means by not naming one.
 *
 * The choice is read per request rather than captured once, so changing it
 * on the page takes effect on the next call, without a restart.
 */
var DefaultReasoningAdapter = class extends LlmAdapter {
	#inner;
	#resolveLevel;
	#resolveEffortLevels;
	constructor(inner, resolveLevel, resolveEffortLevels) {
		super();
		this.#inner = inner;
		this.#resolveLevel = resolveLevel;
		this.#resolveEffortLevels = resolveEffortLevels;
	}
	providerInfo(provider) {
		return this.#inner.providerInfo(provider);
	}
	providerRetryPolicy(provider) {
		return this.#inner.providerRetryPolicy(provider);
	}
	listModels(provider) {
		return this.#inner.listModels(provider);
	}
	resolveModel(provider, model, signal) {
		return Promise.resolve(this.#inner.resolveModel(provider, model, signal)).then((info) => this.#apply(info, model));
	}
	async prepareCall(provider, model, signal) {
		const prepared = await this.#inner.prepareCall(provider, model, signal);
		return {
			...prepared,
			model: this.#apply(prepared.model, model)
		};
	}
	stream(options) {
		return this.#inner.stream(options);
	}
	/**
	 * Write the chosen level into a model's reasoning metadata.
	 *
	 * Two things have to agree before the level is written: the host must
	 * offer that level for the model, and the upstream model must declare it.
	 */
	#apply(info, model) {
		const level = this.#resolveLevel();
		if (level === void 0) return info;
		const reasoning = info?.reasoning;
		if (reasoning === void 0 || !Array.isArray(reasoning.efforts)) return info;
		const effort = reasoning.efforts.find((entry) => entry?.id === level || String(entry?.name ?? "").toLowerCase() === level);
		if (effort === void 0) return info;
		const levels = this.#resolveEffortLevels(model);
		if (levels === void 0 || !levels.includes(level)) return info;
		if (reasoning.defaultEffort === effort.id) return info;
		return {
			...info,
			reasoning: {
				...reasoning,
				defaultEffort: effort.id
			}
		};
	}
};

/**
* Build the DSH adapter that serves the catalog.
*
* The model list is rebuilt on demand rather than snapshotted, which is what
* lets a refresh upstream appear without restarting the host.
*
* @param options - Catalog, region and token resolution.
* @returns The adapter plus a way to drop its cached profiles.
*/
function createMinimaxCodeAdapter(options) {
	const { catalog } = options;
	const buildModels = () => {
		const token = options.bearerToken();
		const authorization = token === void 0 ? void 0 : `Bearer ${token}`;
		return catalog.current().map((model) => toPiModel(model, chatBaseUrl(options.region()), authorization));
	};
	const provider = {
		...createProvider({
			id: MINIMAXCODE_PROVIDER_ID,
			name: "MiniMax Code",
			auth: { apiKey: {
				name: "MiniMax Code access token",
				async resolve({ credential }) {
					const apiKey = credential?.key;
					return apiKey === void 0 || apiKey.length === 0 ? void 0 : {
						auth: { apiKey },
						source: "MiniMax Code"
					};
				}
			} },
			models: buildModels(),
			api: anthropicMessagesApi()
		}),
		getModels: () => buildModels()
	};
	/**
	* Build a fresh route map for the catalog and region of this moment.
	*
	* `getModels` already reads the live catalog on every call, so the model list
	* needs no invalidation; what a refresh does invalidate is the per-model state
	* carried by the route — configured maxTokens and recorded model errors, which
	* would otherwise outlive a catalog or region change.
	*/
	const buildProfiles = () => {
		const route = {
			provider: MINIMAXCODE_PROVIDER_ID,
			displayName: "MiniMax Code",
			streamIdleTimeoutMs: MINIMAX_STREAM_IDLE_TIMEOUT_MS,
			retryPolicy: resolveRetryPolicy(void 0, "dsh-minimax-connect retryPolicy"),
			configuredMaxTokens: /* @__PURE__ */ new Map(),
			modelErrors: /* @__PURE__ */ new Map(),
			...REQUEST_IMAGE_BUDGETS,
			piProvider: provider
		};
		return /* @__PURE__ */ new Map([[MINIMAXCODE_PROVIDER_ID, route]]);
	};
	let profiles = buildProfiles();
	const inner = new PiAiAdapter({
		profiles: () => profiles,
		resolveApiKey: options.resolveApiKey,
		auth: INERT_AUTH,
		...options.resolveAttachments === void 0 ? {} : { resolveAttachments: options.resolveAttachments },
		...options.resolveImageAccess === void 0 ? {} : { resolveImageAccess: options.resolveImageAccess }
	});
	const base = options.onUsage === void 0 && options.imageGeneration === void 0 ? inner : new MeteredAdapter(inner, options.onUsage, options.imageGeneration);
	const resolveDefaultReasoningLevel = options.resolveDefaultReasoningLevel;
	const adapter = resolveDefaultReasoningLevel === void 0 ? base : new DefaultReasoningAdapter(base, resolveDefaultReasoningLevel, (model) => catalog.current().find((entry) => entry.id === model)?.effortLevels);
	return {
		adapter,
		invalidate: () => {
			profiles = buildProfiles();
		}
	};
}
//#endregion
//#region src/image-input.ts
/**
* Build the two image-input hooks from the services the host provides.
*
* Both services are read per request through `ctx.get` rather than declared as
* startup injections: they may be provided after this plugin loads, and a host
* without them must still start and serve text. A host that provides no
* attachment store simply keeps refusing images, which is the old behaviour
* rather than a new failure.
*
* `resolveImageAccess` is what lets a model read the normalized image from a
* tool as well as see it inline. It degrades to `undefined` when the host
* exposes no host-path mapping, and the adapter then reports no local copy.
*
* @param ctx - the plugin fiber whose services are read.
* @returns The optional {@link AdapterOptions} hooks, ready to spread.
*/
function imageInputHooks(ctx) {
	return {
		resolveAttachments: () => ctx.get("attachments"),
		resolveImageAccess: (attachments, ref) => resolveImageAttachmentAccess(attachments, (hostPath) => ctx.get("fs")?.processPathFromHostPath(hostPath), ref)
	};
}
//#endregion
//#region src/status-route.ts
/** Route this plugin mounts, matching its settings card. */
const MINIMAX_STATUS_PATH = "/plugins/dsh-minimax-connect/status";
/** Route the card posts to when it wants something done rather than read. */
const MINIMAX_ACTION_PATH = "/plugins/dsh-minimax-connect/action";
/**
* Route the card posts to when it wants a picture or a video made.
*
* It is a route of its own rather than another action because generation is
* expensive and asynchronous: an action answers at once, while a video task
* takes a minute and a half and is polled.
*/
const MINIMAX_GENERATE_PATH = "/plugins/dsh-minimax-connect/generate";
/**
* Route the card reports what the host offers it on.
*
* Delivering a generated picture into a conversation needs several pieces of
* the host — the session, its face, the input box's attachment channel — and
* they are handed over in different ways. Reporting what is actually there
* turns "it did not work" into "this piece is missing", which is the only
* useful answer when something like that goes wrong.
*/
const MINIMAX_CAPABILITY_PATH = "/plugins/dsh-minimax-connect/capability";
const HINTS = {
	"app-missing": "未找到 MiniMax Code 的登录信息。请先安装并登录 MiniMax Code 桌面 App，然后重启 DSH。",
	"not-signed-in": "MiniMax Code 尚未登录。请在 MiniMax Code 桌面 App 中登录后重启 DSH。",
	unreadable: "登录信息文件无法读取。请确认 MiniMax Code 仍处于登录状态。",
	malformed: "登录令牌格式无法解析。请在 MiniMax Code 中重新登录后重启 DSH。",
	"credential-revoked": "登录凭据已被服务器撤销，模型请求无法通过。请点击下方登录按钮重新登录 MiniMax Code。",
	"credential-expired": "登录凭据已过期。请点击下方登录按钮重新登录 MiniMax Code。",
	"desktop-token-expired": "MiniMax Code 桌面 App 的登录态已过期。请打开一次 MiniMax Code 桌面 App 让它自行刷新令牌，然后重试。",
	"store-not-file": "MiniMax Code 把登录态存放在本插件读不到的凭据库里。请点击下方登录按钮，用设备码登录 MiniMax Code。",
	inconsistent: "MiniMax Code 的登录文件与它当前的登录不一致（App 可能正在刷新，或已经重新登录）。请打开一次桌面 App 后重试。",
	"status-unavailable": "读取登录状态时出错了，本次卡片没能拿到最新结果。稍等片刻刷新即可，账号本身通常没有问题。"
};
/**
* Build the card's status document.
*
* The three non-signed-in states carry different remedies, and the difference
* is the whole point of the card: a user who has never installed the app needs
* a different next step than one whose token simply aged out.
*/
function statusDocument(deps) {
	const { auth } = deps;
	const base = {
		state: auth.state,
		region: deps.region,
		catalogSource: deps.catalogSource,
		...deps.catalogError === void 0 ? {} : { catalogError: deps.catalogError },
		models: deps.models,
		refreshing: deps.refreshing,
		...deps.credits === void 0 ? {} : { credits: deps.credits },
		...deps.rateLimit === void 0 ? {} : { rateLimit: deps.rateLimit },
		...deps.usage === void 0 ? {} : { usage: deps.usage },
		...deps.signin === void 0 ? {} : { signin: deps.signin },
		...deps.login === void 0 ? {} : { login: deps.login },
		...deps.usageProfile === void 0 ? {} : { usageProfile: deps.usageProfile },
		...deps.plan === void 0 ? {} : { plan: deps.plan },
		...deps.activity === void 0 ? {} : { activity: deps.activity },
		...deps.resetCards === void 0 ? {} : { resetCards: deps.resetCards },
		...deps.resetCardsError === void 0 ? {} : { resetCardsError: deps.resetCardsError },
		...deps.diagnostics === void 0 ? {} : { diagnostics: deps.diagnostics },
		...deps.showPill === void 0 ? {} : { showPill: deps.showPill },
		...deps.imageDefaults === void 0 ? {} : { imageDefaults: deps.imageDefaults },
		...deps.capability === void 0 ? {} : { capability: deps.capability },
		...deps.generation === void 0 ? {} : { generation: deps.generation },
		...deps.preferences === void 0 ? {} : { preferences: deps.preferences },
		...deps.pool === void 0 ? {} : { pool: deps.pool },
		...deps.reasoning === void 0 ? {} : { reasoning: deps.reasoning }
	};
	if (auth.state === "expired") return {
		...base,
		expiry: "expired",
		daysRemaining: 0,
		hint: HINTS[auth.reason ?? ""] ?? "登录令牌已过期。请打开并登录 MiniMax Code 桌面 App 以获取新令牌，然后重启 DSH。"
	};
	if (auth.state === "signed-out") return {
		...base,
		hint: HINTS[auth.reason ?? "not-signed-in"] ?? HINTS["not-signed-in"]
	};
	return {
		...base,
		expiry: auth.expiry,
		daysRemaining: auth.daysRemaining
	};
}
/** Only loopback callers may read the document. */
function isLoopback(host) {
	if (host === void 0) return false;
	const name = host.replace(/:\d+$/, "");
	return name === "127.0.0.1" || name === "localhost" || name === "[::1]" || name === "::1";
}
//#endregion
//#region src/login.ts
/**
* Signing in without the desktop app.
*
* The desktop app's only sign-in is the OAuth 2.0 device authorization grant
* (RFC 8628). The plugin runs the same grant:
*
* 1. `POST /oauth2/device/code` asks for a device code. The answer carries a
*    short `user_code` and the page where the person authorizes it.
* 2. The person opens that page, signs in to their own MiniMax account, and
*    approves the request.
* 3. `POST /oauth2/token` is polled with the device code until the grant
*    arrives.
*
* The plugin never sees a password and never sees a verification code: the
* one human step happens in the person's own browser, on the account site.
* PKCE is used, so a device code that leaks cannot be redeemed without the
* verifier that never left this process.
*
* The token this produces is the same `mmoat_` token the desktop app holds.
* The account endpoints need it, and the model gateway accepts it too — so
* one sign-in is enough for models, credits and the daily grant.
*
* @module dsh-minimax-connect/login
*/
/** The endpoint that issues device codes. */
const DEVICE_CODE_PATH = "/oauth2/device/code";
/** The endpoint that exchanges a device code for a token. */
const TOKEN_PATH = "/oauth2/token";
/** The device authorization grant type. */
const DEVICE_CODE_GRANT = "urn:ietf:params:oauth:grant-type:device_code";
/**
* Make a PKCE verifier and its S256 challenge.
*
* The verifier is 43 characters of base64url entropy, which is what RFC 7636
* asks for, and it never leaves this process.
*/
function makePkce() {
	const verifier = randomBytes(32).toString("base64url");
	return {
		verifier,
		challenge: createHash("sha256").update(verifier).digest("base64url")
	};
}
/**
* Ask for a device code.
*
* @returns The session the person authorizes, or `undefined` when the server
*   would not issue one.
*/
async function startDeviceLogin(region, fetchImpl = fetch, now = Date.now()) {
	const { verifier, challenge } = makePkce();
	const response = await fetchImpl(`${MINIMAX_AUTH_HOSTS[region]}${DEVICE_CODE_PATH}`, {
		method: "POST",
		headers: {
			accept: "application/json",
			"content-type": "application/x-www-form-urlencoded"
		},
		body: new URLSearchParams({
			client_id: MINIMAX_OAUTH_CLIENT_ID,
			scope: MINIMAX_OAUTH_SCOPES.join(" "),
			audience: MINIMAX_OAUTH_AUDIENCE,
			code_challenge: challenge,
			code_challenge_method: "S256"
		})
	});
	if (!response.ok) throw new Error(`申请设备码失败: HTTP ${response.status}`);
	const document = await response.json();
	const deviceCode = document.device_code;
	const userCode = document.user_code;
	const verificationUri = document.verification_uri;
	if (typeof deviceCode !== "string" || deviceCode.length === 0) throw new Error("设备码响应里没有 device_code");
	const expiresInSec = typeof document.expires_in === "number" ? document.expires_in : 300;
	const intervalSec = typeof document.interval === "number" ? document.interval : 3;
	return {
		deviceCode,
		codeVerifier: verifier,
		userCode: typeof userCode === "string" ? userCode : "",
		verificationUri: typeof verificationUri === "string" ? verificationUri : "",
		verificationUriComplete: typeof document.verification_uri_complete === "string" ? document.verification_uri_complete : "",
		expiresAtMs: now + expiresInSec * 1e3,
		intervalSec
	};
}
/** Read the token document the authorization server answers with. */
function readToken(document) {
	if (typeof document !== "object" || document === null) return void 0;
	const record = document;
	const accessToken = record.access_token;
	if (typeof accessToken !== "string" || accessToken.length === 0) return void 0;
	return {
		token: accessToken,
		refreshToken: typeof record.refresh_token === "string" ? record.refresh_token : void 0,
		expiresInSec: typeof record.expires_in === "number" ? record.expires_in : void 0,
		scope: typeof record.scope === "string" ? record.scope : void 0
	};
}
/**
* Poll for the grant.
*
* The authorization server answers `400` while the person has not authorized
* yet, with `authorization_pending` in the body; that is a normal answer, not
* an error.
*/
async function pollDeviceLogin(session, region, fetchImpl = fetch, now = Date.now()) {
	if (session.expiresAtMs !== 0 && session.expiresAtMs <= now) return {
		state: "expired",
		message: "设备码已过期，请重新发起登录"
	};
	const response = await fetchImpl(`${MINIMAX_AUTH_HOSTS[region]}${TOKEN_PATH}`, {
		method: "POST",
		headers: {
			accept: "application/json",
			"content-type": "application/x-www-form-urlencoded"
		},
		body: new URLSearchParams({
			client_id: MINIMAX_OAUTH_CLIENT_ID,
			grant_type: DEVICE_CODE_GRANT,
			device_code: session.deviceCode,
			code_verifier: session.codeVerifier
		})
	});
	const text = await response.text();
	let document;
	try {
		document = JSON.parse(text);
	} catch {
		document = void 0;
	}
	if (response.ok) {
		const token = readToken(document);
		if (token === void 0) return {
			state: "expired",
			message: "登录响应里没有访问令牌"
		};
		return {
			state: "signed-in",
			credential: {
				schemaVersion: 1,
				clientId: MINIMAX_OAUTH_CLIENT_ID,
				scopes: [...MINIMAX_OAUTH_SCOPES],
				audience: MINIMAX_OAUTH_AUDIENCE,
				accessToken: token.token,
				refreshToken: token.refreshToken,
				expiresAtMs: token.expiresInSec === void 0 ? void 0 : now + token.expiresInSec * 1e3,
				obtainedAtMs: now
			}
		};
	}
	const error = typeof document === "object" && document !== null ? document.error : void 0;
	const description = typeof document === "object" && document !== null ? document.error_description : void 0;
	const message = typeof description === "string" ? description : void 0;
	if (error === "authorization_pending") return { state: "pending" };
	if (error === "slow_down") return { state: "slow-down" };
	if (error === "expired_token") return {
		state: "expired",
		message
	};
	if (error === "access_denied") return {
		state: "denied",
		message
	};
	return {
		state: "expired",
		message: message ?? `登录失败: HTTP ${response.status}`
	};
}
/**
* Exchange the stored refresh token for a fresh access token.
*
* The authorization server rotates the refresh token, so the new pair
* replaces the old one wherever it is kept.
*/
async function refreshPluginCredential(credential, region, fetchImpl = fetch, now = Date.now()) {
	if (credential.refreshToken === void 0) throw new Error("没有可用于续期的 refresh token，请重新登录");
	const response = await fetchImpl(`${MINIMAX_AUTH_HOSTS[region]}${TOKEN_PATH}`, {
		method: "POST",
		headers: {
			accept: "application/json",
			"content-type": "application/x-www-form-urlencoded"
		},
		body: new URLSearchParams({
			grant_type: "refresh_token",
			refresh_token: credential.refreshToken,
			client_id: credential.clientId,
			scope: credential.scopes.join(" "),
			audience: credential.audience
		})
	});
	if (!response.ok) {
		let detail = "";
		try {
			const text = await response.text();
			const parsed = JSON.parse(text);
			const code = typeof parsed?.error === "string" ? parsed.error : "";
			const description = typeof parsed?.error_description === "string" ? parsed.error_description : "";
			// invalid_grant names a refresh token the authorization server will
			// never accept again (revoked, spent, or expired): unlike a 5xx this
			// cannot heal by waiting, so the caller must treat it as final.
			if (code !== "") detail = code === "invalid_grant" ? ` invalid_grant${description === "" ? "" : `: ${description}`}` : ` ${code}`;
		} catch {}
		throw new Error(`续期失败: HTTP ${response.status}${detail}`);
	}
	const token = readToken(await response.json());
	if (token === void 0) throw new Error("续期响应里没有访问令牌");
	return {
		...credential,
		accessToken: token.token,
		refreshToken: token.refreshToken ?? credential.refreshToken,
		expiresAtMs: token.expiresInSec === void 0 ? void 0 : now + token.expiresInSec * 1e3,
		obtainedAtMs: now
	};
}
//#endregion
//#region src/signin.ts
/**
* The daily check-in that grants the free credits.
*
* MiniMax Code hands out a grant of points every day, and the desktop app
* shows it as a "每日签到" card: a seven-day cycle worth 4000 points, each
* grant valid for thirty days. The app does **not** claim on its own — the
* card opens, and a button does the work — so an account that is only used
* through the model gateway leaves those points unclaimed.
*
* The endpoints are the same ones the card calls:
*
* - `GET /minimax-cloud/api/v1/signin/status` — the cycle, with today's day
*   marked
* - `POST /minimax-cloud/api/v1/signin/claim` — claim today
*
* Both need the account's `mmoat_` bearer token, and both need a **time zone
***: the server answers `invalid timezone_id` when the request carries an
* offset or nothing at all, and it is that time zone that decides which day
* "today" is. The client sends an IANA name (`Asia/Shanghai`), so this does
* too.
*
* The claim is the one request here that changes something upstream. It is
* idempotent per day — claiming again answers "already claimed" and grants
* nothing — but the caller still guards it, because "cannot double-grant" is
* a property of the upstream that is verified rather than assumed.
*
* @module dsh-minimax-connect/signin
*/
/** The claim endpoint. */
const SIGNIN_CLAIM_PATH = "/minimax-cloud/api/v1/signin/claim";
/** The cycle endpoint, which reports the panel. */
const SIGNIN_PANEL_PATH = "/minimax-cloud/api/v1/signin/status";
/**
* MiniMax Code desktop request signing.
*
* The account endpoints answer unsigned requests with a success-shaped body
* that does not actually credit anything. The desktop app signs every account
* call with a short-lived digest; these constants are the public pieces of
* that scheme (the same values the 3.1.26 desktop build sends).
*/
const SIGNIN_SIGNATURE_SALT = "I*7Cf%WZ#S&%1RlZJ&C2";
const SIGNIN_YY_SUFFIX = "ooui";
const SIGNIN_DESKTOP_VERSION = "3.1.26";
const SIGNIN_USER_AGENT = "MiniMaxAgent Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) MiniMax/3.1.26 Chrome/148.0.7778.280 Safari/537.36";
/** Per-day status, as the desktop app enumerates it. */
const SIGNIN_DAY_STATUS = {
	/** The day has not come yet. */
	upcoming: 1,
	/** The day is today and can be claimed. */
	claimable: 2,
	/** The day is claimed. */
	claimed: 3,
	/** The day does not grant anything. */
	disabled: 4
};
/** How many days a cycle runs. */
const SIGNIN_CYCLE_DAYS = 7;
/** The outcome of a claim. */
const SIGNIN_CLAIM_RESULT = {
	/** The grant was credited. */
	credited: 1,
	/** Today was already claimed; nothing was granted. */
	alreadyClaimed: 2
};
/**
* The time zone the server should treat the request as coming from.
*
* The server wants an IANA name; an offset or a missing value is refused.
* The system's own name is the right answer, since "today" should be the
* user's today.
*/
function timezoneId() {
	try {
		const resolved = Intl.DateTimeFormat().resolvedOptions().timeZone;
		return typeof resolved === "string" && resolved.length > 0 ? resolved : "UTC";
	} catch {
		return "UTC";
	}
}
/** Read a number the upstream may send as a string. */
function toNumber(value) {
	if (typeof value === "number" && Number.isFinite(value)) return value;
	if (typeof value === "string" && value.trim() !== "") {
		const parsed = Number(value);
		return Number.isFinite(parsed) ? parsed : void 0;
	}
}
/**
* Unwrap the upstream's envelope.
*
* The account APIs answer `200` with a `base_resp` that carries the real
* status, so the HTTP code alone says nothing.
*/
function unwrap(document) {
	if (typeof document !== "object" || document === null) return {
		ok: false,
		message: "签到接口返回了无法解析的响应"
	};
	const record = document;
	const base = record.base_resp;
	if (typeof base === "object" && base !== null) {
		const status = toNumber(base.status_code);
		if (status !== void 0 && status !== 0) {
			const message = base.status_msg;
			return {
				ok: false,
				message: typeof message === "string" ? message : `签到接口返回状态码 ${status}`
			};
		}
	}
	return {
		ok: true,
		data: record.data
	};
}
/**
* Read the cycle out of a panel response.
*
* The server marks exactly one day as today and at most one day as claimable;
* a panel that says otherwise is not something to act on, so it is refused
* rather than half-believed.
*/
function parseSigninPanel(document) {
	const unwrapped = unwrap(document);
	if (!unwrapped.ok) return void 0;
	const data = unwrapped.data;
	if (typeof data !== "object" || data === null) return void 0;
	const record = data;
	const scene = toNumber(record.scene);
	const rawDays = record.days;
	if (scene === void 0 || !Array.isArray(rawDays)) return void 0;
	const days = [];
	let claimable = 0;
	let today = 0;
	for (const entry of rawDays) {
		if (typeof entry !== "object" || entry === null) continue;
		const day = entry;
		const dayNo = toNumber(day.day_no);
		const points = toNumber(day.points);
		const status = toNumber(day.status);
		if (dayNo === void 0 || points === void 0 || status === void 0) continue;
		if (status < 1 || status > 4) continue;
		const isToday = day.is_today === true;
		if (status === SIGNIN_DAY_STATUS.claimable) claimable += 1;
		if (isToday) today += 1;
		days.push({
			dayNo,
			points,
			bonusPoints: toNumber(day.bonus_points) ?? 0,
			status,
			isToday
		});
	}
	if (days.length === 0) return void 0;
	if (claimable > 1 || today > 1) return void 0;
	return {
		scene,
		days
	};
}
/** Read the result of a claim. */
function parseSigninClaim(document) {
	const unwrapped = unwrap(document);
	if (!unwrapped.ok) return void 0;
	const data = unwrapped.data;
	if (typeof data !== "object" || data === null) return void 0;
	const record = data;
	const claimId = record.claim_id;
	const result = toNumber(record.claim_result);
	const dayNo = toNumber(record.day_no);
	const points = toNumber(record.points);
	const expireAtMs = toNumber(record.expire_at_ms);
	if (typeof claimId !== "string" || claimId.length === 0) return void 0;
	if (result !== SIGNIN_CLAIM_RESULT.credited && result !== SIGNIN_CLAIM_RESULT.alreadyClaimed) return void 0;
	if (dayNo === void 0 || dayNo < 1 || dayNo > 7) return void 0;
	if (points === void 0 || points < 0) return void 0;
	if (expireAtMs === void 0) return void 0;
	return {
		claimId,
		result,
		dayNo,
		points,
		bonusPoints: toNumber(record.bonus_points) ?? 0,
		expireAtMs,
		panel: parseSigninPanel({ data: record.panel })
	};
}
/** One md5 digest as lowercase hex, the way the desktop client signs. */
function signinDigest(value) {
	return createHash("md5").update(value).digest("hex");
}
/**
* Build the query string a signin call sends, and the matching time.
*
* The server signs over the exact query string it receives, so the same
* string that is sent is what gets signed: parameters are built once in a
* stable order and both the URL and the digest read from it.
*/
function signinQuery(now, timezone, region) {
	const time = Math.floor(now / 1000) * 1000;
	const params = {
		device_platform: "web",
		biz_id: "3",
		app_id: "3001",
		version_code: "22201",
		unix: String(time),
		timezone_offset: String(-60 * new Date(time).getTimezoneOffset()),
		is_desktop: "1",
		desktop_version: SIGNIN_DESKTOP_VERSION,
		sys_language: "zh",
		lang: "zh",
		device_id: "0",
		os_name: "Windows",
		browser_name: "Chrome",
		user_id: "0",
		client: "desktop",
		timezone_id: timezone,
		region
	};
	return { time, query: new URLSearchParams(params).toString() };
}
/**
* Build the headers for a signed account call.
*
* GET calls sign an empty body; POST calls sign the JSON body they send. The
* yy digest covers the encoded path with its query, the body (or `{}` for a
* GET), the md5 of the timestamp in milliseconds and a fixed suffix.
*/
function signinHeaders(credential, region, path, query, bodyText, time) {
	const second = Math.floor(time / 1000);
	const signedPath = `${path}?${query}`;
	const yyBody = bodyText === void 0 || bodyText === "" ? "{}" : bodyText;
	const yy = signinDigest(`${encodeURIComponent(signedPath)}_${yyBody}${signinDigest(String(time))}${SIGNIN_YY_SUFFIX}`);
	const origin = MINIMAX_ACCOUNT_HOSTS[region];
	return {
		"content-type": "application/json",
		"User-Agent": SIGNIN_USER_AGENT,
		"Origin": origin,
		"Referer": `${origin}/`,
		"Accept": "application/json, text/plain, */*",
		yy,
		"x-timestamp": String(second),
		"x-signature": signinDigest(`${second}${SIGNIN_SIGNATURE_SALT}${bodyText ?? ""}`),
		Authorization: `Bearer ${credential.token}`
	};
}
/**
* Read the cycle.
*
* @returns The panel, or `undefined` when the account cannot read it.
*/
async function fetchSigninPanel(credential, region, fetchImpl = fetch, timezone = timezoneId()) {
	const now = Date.now();
	const { time, query } = signinQuery(now, timezone, region);
	const path = SIGNIN_PANEL_PATH;
	const response = await fetchImpl(`${MINIMAX_ACCOUNT_HOSTS[region]}${path}?${query}`, { headers: signinHeaders(credential, region, path, query, void 0, time) });
	if (!response.ok) throw new Error(`签到状态请求失败: HTTP ${response.status}`);
	return parseSigninPanel(await response.json());
}
/**
* Claim today's grant.
*
* This is the only request in the plugin that changes something upstream. It
* grants the day's points, which expire thirty days later. The request must
* carry the desktop app's signature: an unsigned call is answered with a
* success-shaped body that credits nothing.
*
* @returns What the server answered, or `undefined` when it refused.
*/
async function claimSignin(credential, region, fetchImpl = fetch, timezone = timezoneId()) {
	const now = Date.now();
	const { time, query } = signinQuery(now, timezone, region);
	const path = SIGNIN_CLAIM_PATH;
	const bodyText = JSON.stringify({});
	const response = await fetchImpl(`${MINIMAX_ACCOUNT_HOSTS[region]}${path}?${query}`, {
		method: "POST",
		headers: signinHeaders(credential, region, path, query, bodyText, time),
		body: bodyText
	});
	if (!response.ok) throw new Error(`签到请求失败: HTTP ${response.status}`);
	return parseSigninClaim(await response.json());
}
/** The day's key in the account's own time zone, `YYYY-MM-DD`. */
function localDay(now = Date.now(), timezone = timezoneId()) {
	try {
		return new Intl.DateTimeFormat("en-CA", {
			timeZone: timezone,
			year: "numeric",
			month: "2-digit",
			day: "2-digit"
		}).format(new Date(now));
	} catch {
		return new Date(now).toISOString().slice(0, 10);
	}
}
//#endregion
//#region src/usage.ts
/** An empty usage record. */
const EMPTY_USAGE = {
	inputTokens: 0,
	outputTokens: 0,
	cacheReadTokens: 0,
	cacheWriteTokens: 0,
	reasoningTokens: 0
};
/**
* The published domestic prices of the models this plugin serves.
*
* `MiniMax-M4` was added on 2026-12-04 from MiniMax's own domestic price list
* (输入 5 元 / 输出 20 元 / 缓存读取 0.3 元，每百万 tokens). No second, larger
* tier is published for it, so none is invented here — a doubled price for a
* request the upstream bills at the base rate would be a wrong number, not a
* careful one.
*/
const MODEL_PRICES = {
	"MiniMax-M3.1-Flash": {
		input: 1,
		output: 4,
		cacheRead: .1
	},
	"MiniMax-M3": {
		input: 2.1,
		output: 8.4,
		cacheRead: .42
	},
	"MiniMax-M4": {
		input: 5,
		output: 20,
		cacheRead: .3
	}
};
/**
* The price for one model at one input size.
*
* M3 is billed in two tiers: requests above 512k input tokens cost double.
* The tier is decided by the billed input, which is the uncached input plus
* the cache read. M4 publishes one rate only, so its price does not move with
* the input size.
*/
function priceFor(model, billedInputTokens) {
	const price = MODEL_PRICES[model];
	if (price === void 0) return void 0;
	if (model === "MiniMax-M3" && billedInputTokens > 512e3) return {
		input: price.input * 2,
		output: price.output * 2,
		cacheRead: price.cacheRead * 2
	};
	return price;
}
/**
* The equivalent amount of one request, in 元.
*
* Returns `undefined` for a model without a published price, rather than
* pretending the request was free.
*/
function estimateCny(model, usage) {
	const price = priceFor(model, usage.inputTokens + usage.cacheReadTokens);
	if (price === void 0) return void 0;
	const perMillion = (tokens, rate) => tokens / 1e6 * rate;
	return perMillion(usage.inputTokens, price.input) + perMillion(usage.outputTokens, price.output) + perMillion(usage.cacheReadTokens, price.cacheRead);
}
/**
* Accumulates what the sessions routed through this plugin have used.
*
* The meter is the plugin's own view: it counts the requests this host made,
* with the counters the gateway returned. It is not the account's total, and
* it is not the credit balance — the balance comes from the account API.
*/
var UsageMeter = class {
	#records = [];
	#byModel = /* @__PURE__ */ new Map();
	/** Every recorded request, oldest first. */
	get records() {
		return this.#records;
	}
	/** The most recent request. */
	get last() {
		return this.#records[this.#records.length - 1];
	}
	/** Record one request's usage. */
	record(model, usage) {
		const entry = {
			model,
			usage: { ...usage },
			cny: estimateCny(model, usage)
		};
		this.#records.push(entry);
		const totals = this.#byModel.get(model) ?? { ...EMPTY_USAGE };
		this.#byModel.set(model, {
			inputTokens: totals.inputTokens + usage.inputTokens,
			outputTokens: totals.outputTokens + usage.outputTokens,
			cacheReadTokens: totals.cacheReadTokens + usage.cacheReadTokens,
			cacheWriteTokens: totals.cacheWriteTokens + usage.cacheWriteTokens,
			reasoningTokens: totals.reasoningTokens + usage.reasoningTokens
		});
		return entry;
	}
	/** Totals across every recorded request. */
	totals() {
		let total = { ...EMPTY_USAGE };
		for (const usage of this.#byModel.values()) total = {
			inputTokens: total.inputTokens + usage.inputTokens,
			outputTokens: total.outputTokens + usage.outputTokens,
			cacheReadTokens: total.cacheReadTokens + usage.cacheReadTokens,
			cacheWriteTokens: total.cacheWriteTokens + usage.cacheWriteTokens,
			reasoningTokens: total.reasoningTokens + usage.reasoningTokens
		};
		return total;
	}
	/** Totals per model. */
	byModel() {
		return this.#byModel;
	}
	/** The equivalent amount of everything recorded, in 元. */
	estimatedCny() {
		let total = 0;
		for (const record of this.#records) if (record.cny !== void 0) total += record.cny;
		return total;
	}
	/** Forget everything recorded. */
	reset() {
		this.#records = [];
		this.#byModel.clear();
	}
};
//#endregion
//#region src/index.ts
/**
* MiniMax Code models for DeepSeek Harness.
*
* Registers one provider, `minimaxcode`, that serves the models the signed-in
* MiniMax Code desktop app has access to. Streaming, tool calls, and
* permissions stay Harness-owned; this plugin only supplies the route and the
* catalog.
*
* @module dsh-minimax-connect
*/
/** Loader entry name; also the id the bundle patch inserts. */
/**
* Whether a message says the server refused the credential itself.
*
* The account and catalog endpoints answer a revoked or unknown bearer with
* `401`, and the only place that surfaces is the message the request layer
* built. Matching the status code rather than the wording keeps this working
* whatever language the message is written in.
*/
const isUnauthorized = (message) => message !== void 0 && /\bHTTP 401\b/.test(message);
/**
* Whether a failed refresh means the credential can never be used again.
*
* The authorization server answers a revoked or already-spent refresh token
* with `400`/`401`, and a credential that carries no refresh token can never
* be renewed at all. Both are final. A `5xx` or a dropped connection is not:
* throwing the credential away over a bad minute upstream would sign the
* person out for nothing.
*/
const isRefreshRefused = (message) => message.includes("没有可用于续期的 refresh token") || /\bHTTP (400|401)\b/.test(message);
/**
* Whether a refused renewal named a refresh token the server has retired.
*
* `invalid_grant` from the token endpoint is a verdict rather than a wait: the
* refresh token can never be exchanged again, so retrying it on a timer only
* keeps a dead account in rotation. Every other refusal stays a timed block.
*/
const isDeadRefreshGrant = (message) => message !== void 0 && message.includes("invalid_grant");
const name = "dsh-minimax-connect";
/** Services this plugin needs before it can serve anything. */
const inject = ["llm"];
/** Which gateway a given account should be served from. */
function pickRegion(preferred) {
	if (preferred !== void 0 && MINIMAX_REGIONS.includes(preferred)) return preferred;
	return "cn";
}
/**
* How often the card may pull a fresh catalog.
*
* Upstream publishes a TTL beside the catalog answer — 300 seconds as of
* 2026-12-03 — and the plugin keeps the list for as long as upstream says it
* may. This value is the floor used when upstream states none, so a catalog
* that carries no TTL is still not read on every poll.
*/
const CATALOG_TTL_MS = 3e5;
/** How often a catalog that is not live may be read again. */
const CATALOG_RETRY_MS = 3e4;
/**
* How often the account's credit balance may be re-read.
*
* The balance is a live counter upstream, but it is an account-wide value:
* reading it too often buys nothing except load on the account API.
*/
const CREDIT_TTL_MS = 15e3;
/**
* How often the check-in cycle may be re-read.
*
* The cycle changes once a day, so reading it as often as the balance is
* read would buy nothing but load on the account API.
*/
const SIGNIN_TTL_MS = 3e5;
/**
* How often the accounts that are not serving requests are swept.
*
* Their grant is once a day like anyone else's, so an hourly walk is already
* more often than the upstream changes; it exists so an account that is never
* picked still gets its credits.
*/
const POOL_SWEEP_MS = 36e5;
/**
 * How often the balances of accounts that are not serving requests are
 * re-read. Balance is a live counter, so this runs much more often than the
 * once-a-day check-in sweep.
 */
const POOL_CREDIT_SWEEP_MS = 12e4;
/**
* Compose the plugin.
*
* The credential is re-read on every request rather than cached at start: the
* desktop app refreshes its token independently, and a long-lived host would
* otherwise pin an expired one for the rest of the process.
*
* @param ctx - Service container.
*/
function apply(ctx) {
	const catalog = new MinimaxCatalog();
	const meter = new UsageMeter();
	/** Every account the plugin was signed in to, and which one serves requests. */
	let pool = emptyPool();
	/**
	* The live reads of each pooled account, keyed by account id.
	*
	* Switching accounts only changes which entry the card reads: nothing is
	* thrown away, so switching back shows the numbers from the last read instead
	* of a blank card until the next one arrives.
	*/
	const accountStates = /* @__PURE__ */ new Map();
	/**
	* The slot the module-level read variables currently belong to.
	*
	* A switch changes `pool.currentId` before its awaits finish, so the
	* current account is not enough to say where a write belongs: only the
	* slot whose values the variables actually hold may be written back to.
	*/
	let activeSlotId = "";
	/**
	* The reads of one account, created on first use.
	*
	* @param id - The pooled account id, or `undefined` while no account is known.
	*/
	const slotOf = (id) => {
		const key = id ?? "";
		let state = accountStates.get(key);
		if (state === void 0) {
			state = {
				credits: new MinimaxCredits(),
				creditState: "unavailable",
				lastCreditAtMs: 0,
				lastSigninAtMs: 0,
				signinPanel: void 0,
				signinClaim: void 0,
				signinError: void 0,
				rateLimitAtMs: 0
			};
			accountStates.set(key, state);
		}
		return state;
	};
	/** Keep the reads in scope in the slot of the account they belong to. */
	const saveSlot = () => {
		const state = slotOf(activeSlotId);
		state.credits = credits;
		state.creditState = creditState;
		state.lastCreditAtMs = lastCreditAtMs;
		state.lastSigninAtMs = lastSigninAtMs;
		state.signinPanel = signinPanel;
		state.signinClaim = signinClaim;
		state.signinError = signinError;
	};
	/**
	* Point the plugin at one account, bringing its last reads back into scope.
	*
	* @param id - The account to serve requests, or `undefined` for none.
	*/
	const useSlot = (id) => {
		activeSlotId = id ?? "";
		const state = slotOf(activeSlotId);
		credits = state.credits;
		creditState = state.creditState;
		lastCreditAtMs = state.lastCreditAtMs;
		lastSigninAtMs = state.lastSigninAtMs;
		signinPanel = state.signinPanel;
		signinClaim = state.signinClaim;
		signinError = state.signinError;
	};
	/**
	* Persist the pool file, then fold the normalised copy back into the live
	* objects.
	*
	* `writePool` normalises into fresh objects, so replacing `pool` outright
	* would strand every caller that holds an account across an await: their
	* writes would land on a detached object and the next save would drop them.
	*/
	const persistPool = async () => {
		const next = await writePool(pool);
		const live = new Map(pool.accounts.map((account) => [account.id, account]));
		pool.schemaVersion = next.schemaVersion;
		pool.enabled = next.enabled;
		if (next.currentId === void 0) delete pool.currentId;
		else pool.currentId = next.currentId;
		pool.accounts = next.accounts.map((account) => {
			const existing = live.get(account.id);
			if (existing === void 0) return account;
			for (const key of Object.keys(existing)) if (!(key in account)) delete existing[key];
			Object.assign(existing, account);
			return existing;
		});
	};
	/** The account serving model requests, when the pool knows one. */
	const currentPoolAccount = () => accountById(pool, pool.currentId);
	/**
	* Take one account out of rotation for a while after the server refused it.
	*
	* The block carries the moment it ends, so it is never permanent: the
	* authorization server rotates refresh tokens, and a copy another process
	* already spent is answered exactly like a revoked one. Waiting is what lets
	* that race settle; a credential that really is dead simply comes back and is
	* refused again at no cost.
	*
	* @param account - The account the server refused.
	* @param message - What upstream said, when the caller still has it.
	*/
	const blockAccount = (account, message) => {
		const dead = isDeadRefreshGrant(message) || account.credentialDead === true;
		account.blockedReason = "credential-rejected";
		// A refresh token the server retired with invalid_grant is dead for good:
		// no timer can bring it back, so the mark carries no end and only a fresh
		// sign-in (or a read that proves a new credential works) lifts it.
		if (dead) {
			account.credentialDead = true;
			delete account.blockedUntilMs;
		} else account.blockedUntilMs = Date.now() + CREDENTIAL_RETRY_MS;
		delete account.cooldownUntilMs;
		// The mark above expires and is then cleared by the next call that works,
		// so on its own it is a rotation hint rather than a record of what
		// happened. Every refusal passes through here, so this is the one place
		// that can leave a durable trace of an account going dark — and the
		// caller's message is the only part of that trace which says why. It is
		// scrubbed on the way out, so passing it through costs no token leak.
		logCredentialFailure({
			event: "credential-refused",
			accountId: account.id,
			label: account.label,
			region: account.region,
			reason: account.blockedReason,
			...message === void 0 ? {} : { message },
			blockedUntilMs: account.blockedUntilMs
		});
	};
	/**
	* Put one account back in rotation after a call to it worked.
	*
	* A refusal is only ever inferred from a failed read, and the read that
	* follows is the proof it was wrong: the account signs in, lists credits or
	* claims the day again. Clearing the mark here is what makes the card recover
	* on its own, instead of showing "credential refused" until someone presses
	* the test button.
	*
	* @param account - The account a call just succeeded against.
	* @returns Whether a mark was actually lifted, so the caller only saves then.
	*/
	const unblockAccount = (account) => {
		if (account.blockedReason === void 0 && account.cooldownUntilMs === void 0 && account.credentialDead === void 0) return false;
		delete account.blockedReason;
		delete account.blockedUntilMs;
		delete account.cooldownUntilMs;
		delete account.credentialDead;
		return true;
	};
	/**
	* How many refusals, spread over how long, mean the credential is dead.
	*
	* One 401 is not evidence: the gateway answers with one while it is
	* restarting, and a refresh token another process already spent looks exactly
	* like a revoked one. Signing the account out costs a device-code sign-in, so
	* that waits until the refusal has kept coming back for minutes — long enough
	* for every one of those to have healed, short enough that a credential that
	* really is gone stops being retried within the same session.
	*/
	const REFUSAL_LIMIT = 2;
	/** How long an incident has to have lasted before it counts as final. */
	const REFUSAL_SPAN_MS = 18e4;
	/**
	* A gap longer than this starts a new incident rather than extending one.
	*
	* It sits below the wait a blocked account serves, so the refusal that comes
	* after such a wait opens a new incident instead of inheriting the one that
	* caused the block: an account is only signed out for refusals that kept
	* coming while it was being tried.
	*/
	const REFUSAL_GAP_MS = 24e4;
	/** The refusals each read has seen, keyed by the read and the account. */
	const refusals = /* @__PURE__ */ new Map();
	/**
	* Record one refusal and report the incident it belongs to.
	*
	* @param scope - The read and the account it was reading.
	* @param now - The moment the refusal was seen.
	* @returns How many refusals the incident holds and when it started.
	*/
	const countRefusal = (scope, now = Date.now()) => {
		const previous = refusals.get(scope);
		const entry = previous === void 0 || now - previous.atMs > REFUSAL_GAP_MS ? {
			count: 0,
			sinceMs: now,
			atMs: now
		} : previous;
		entry.count += 1;
		entry.atMs = now;
		refusals.set(scope, entry);
		return entry;
	};
	/**
	* Forget the refusals of a read that just worked.
	*
	* @param scope - The read and the account it was reading.
	*/
	const forgetRefusal = (scope) => {
		refusals.delete(scope);
	};
	/**
	* Handle a refusal one read saw, without ending the credential on the spot.
	*
	* The first refusals change nothing, and the caller is expected to carry on
	* with the credential it has: by the next read a gateway restart has finished
	* and a token race has settled. Only a refusal that keeps coming back for
	* REFUSAL_SPAN_MS is treated as the credential really being dead.
	*
	* @param scope - The read and the account that was refused.
	* @param account - The account, when the refusal belongs to one.
	* @returns Whether the refusal is final, in which case the caller revokes.
	*/
	const refuseCredential = (scope, account) => {
		const now = Date.now();
		// An account that is already waiting out a refusal is not evidence of
		// anything: the wait is the answer, and the count starts over when the
		// account comes back. Without this the reads that keep running would
		// sign the account out before its retry ever got a chance.
		if (account !== void 0 && !isAvailable(account, now)) return false;
		const entry = countRefusal(scope, now);
		return entry.count >= REFUSAL_LIMIT && now - entry.sinceMs >= REFUSAL_SPAN_MS;
	};
	/**
	* Renew one pooled account's credential and give it back to the caller.
	*
	* The refresh token rotates, so the new pair is written back into the pool
	* before it is used: an old pair replayed later is refused upstream.
	*
	* @param account - The pooled account.
	* @param now - The moment the credential is judged at.
	*/
	// One renewal in flight per refresh token: the token rotates on every
	// exchange, so two callers sending the same old token together would let the
	// second one be refused and mark a healthy account as signed out.
	const credentialRefreshes = createRefreshGate();
	const ensureAccountCredential = async (account, now = Date.now(), forceRefresh = false) => {
		const credential = account.credential;
		// A credential the server declared dead is not sent anywhere: every retry
		// would be answered invalid_grant again, and the account stays out of
		// rotation until the person signs in again.
		if (account.credentialDead === true) return {
			state: "signed-out",
			reason: "not-signed-in"
		};
		if (!forceRefresh && !credentialNeedsRefresh(credential, now)) return {
			state: "signed-in",
			credential: toOAuthCredential(credential)
		};
		// A renewal already running for this token is awaited, not repeated: its
		// result is shared so every caller gets the token it produced. The key is
		// the token rather than the account, so a caller that arrives after the
		// rotation holds a different one and is never joined to an exchange it has
		// already missed — it would otherwise read the spent token's answer.
		const key = refreshKey(credential) ?? `account:${account.id}`;
		const accept = async (next) => {
			account.credential = next;
			// The refresh token was just accepted, so whatever refusal put this
			// account aside was either the race it was waiting out or stale.
			unblockAccount(account);
			forgetRefusal(`account:${account.id}`);
			await persistPool();
			if (account.id === pool.currentId) {
				await writePluginCredential(next);
				modelToken = next.accessToken;
			}
			return {
				state: "signed-in",
				credential: toOAuthCredential(next)
			};
		};
		return await credentialRefreshes.run(key, async () => {
			try {
				return await accept(await refreshPluginCredential(credential, account.region, fetch, now));
			} catch (error) {
				const message = error instanceof Error ? error.message : String(error);
				// A refusal that names a token the pool no longer holds is the
				// leftover of a rotation that finished while this caller waited: the
				// account is healthy and only this exchange used a spent token. Replay
				// it once with what the pool carries now instead of signing the
				// account out over someone else's success.
				if (isRefreshRefused(message) && isStaleRefusal(refreshKey(credential), refreshKey(account.credential))) {
					try {
						return await accept(await refreshPluginCredential(account.credential, account.region, fetch, now));
					} catch (replayError) {
						return await refuseOrRecord(replayError);
					}
				}
				return await refuseOrRecord(error);
			}

			async function refuseOrRecord(error) {
				const message = error instanceof Error ? error.message : String(error);
				if (isRefreshRefused(message)) {
					blockAccount(account, message);
					await persistPool();
					return {
						state: "signed-out",
						reason: "not-signed-in"
					};
				}
				// Not a refusal: the authorization server was unreachable, answered
				// 5xx, or timed out. The old token is kept and nothing is blocked, so
				// this branch leaves no mark anywhere — which is precisely how an
				// account goes bad silently until the day it stops working.
				logCredentialFailure({
					event: "renewal-outcome-unknown",
					accountId: account.id,
					label: account.label,
					region: account.region,
					reason: "renewal-failed",
					message
				});
				return {
					state: "expired",
					credential: toOAuthCredential(credential)
				};
			}
		});
	};
	/**
	* Replay a pool read once with a freshly renewed credential after a server 401.
	*
	* ensureAccountCredential only renews when the local expiry is close, so a
	* token whose session ended early upstream still looks valid here and gets
	* retried forever. Renewing once and replaying the read lets the account heal
	* itself; only a refresh token that is itself dead is left to the caller to
	* mark as refused.
	*
	* @param account - The pooled account behind the read, when there is one.
	* @param credential - The credential the read first used.
	* @param call - The read, returning a result whose unauthorized flag says the
	*   server refused it.
	* @returns The first result, or the replay after a successful renewal.
	*/
	const readWithRenewedCredential = async (account, credential, call) => {
		let result = await call(credential);
		if (result?.unauthorized === true && account !== void 0) {
			const state = await ensureAccountCredential(account, Date.now(), true);
			if (state.state === "signed-in") result = await call(state.credential);
		}
		return result;
	};
	/**
	* Replay a throwing account-API call once with a renewed token after a 401.
	*
	* @param account - The pooled account behind the call, when there is one.
	* @param credential - The credential the call first used.
	* @param call - The call, which may throw a message containing HTTP 401.
	* @returns The call value, or rethrows when renewal did not yield a token.
	*/
	const callWithRenewedCredential = async (account, credential, call) => {
		try {
			return await call(credential);
		} catch (error) {
			const message = error instanceof Error ? error.message : String(error);
			if (!isUnauthorized(message) || account === void 0) throw error;
			const state = await ensureAccountCredential(account, Date.now(), true);
			if (state.state !== "signed-in") throw error;
			return await call(state.credential);
		}
	};
	/**
	* Make one pooled account serve the plugin.
	*
	* The plugin's own slot file is the single credential every other code path
	* reads, so switching is a write into that slot plus a fresh model route.
	*
	* @param id - The account to activate.
	*/
	const activateAccount = async (id) => {
		const account = accountById(pool, id);
		if (account === void 0) return false;
		saveSlot();
		useSlot(id);
		pool.currentId = id;
		region = pickRegion(account.region);
		await persistPool();
		await writePluginCredential(account.credential);
		revokedByServer = false;
		loginSource = "plugin";
		modelToken = account.credential.accessToken;
		catalog.invalidate();
		invalidate();
		lastCatalogAtMs = 0;
		planApiKey = void 0;
		// The account just changed, so the reads the card shows belong to the
		// account that is no longer serving: they are re-read on the next poll
		// instead of being handed to the panel under the new name.
		lastCreditAtMs = 0;
		lastSigninAtMs = 0;
		return true;
	};
	/**
	* Record the failure on the account that produced it.
	*
	* @param account - The account the failed request ran on.
	* @param kind - The kind of failure.
	*/
	const markAccountFailure = async (account, kind) => {
		const cooldown = accountCooldownFor(kind);
		if (cooldown === void 0) return;
		if (cooldown.reason === "credential-rejected") {
			account.blockedReason = cooldown.reason;
			// A permanently dead credential keeps its end-less mark: a timed
			// rotation hint must not turn "sign in again" back into "retry soon".
			if (account.credentialDead === true) delete account.blockedUntilMs;
			else account.blockedUntilMs = cooldown.untilMs;
		} else account.cooldownUntilMs = cooldown.untilMs;
		await persistPool();
	};
	/**
	* Try another account after a failure that produced nothing.
	*
	* Only called between accounts when the pool is on and the request has not
	* streamed anything yet: a request that already produced output is never
	* replayed, because two accounts would splice two answers together.
	*
	* @param error - What the failed request threw.
	* @returns Whether a different account was activated.
	*/
	const rotateOnFailure = async (error) => {
		if (!pool.enabled) return false;
		const account = currentPoolAccount();
		if (account === void 0) return false;
		const message = error instanceof Error ? error.message : String(error);
		const status = typeof error?.status === "number" ? error.status : void 0;
		const kind = classifyFailure(message, status);
		if (!shouldRotate(kind, status)) return false;
		const previous = account.id;
		await markAccountFailure(account, kind);
		const next = orderAccounts(pool.accounts, {
			now: Date.now(),
			// The next account is chosen by the order the card shows, so the
			// reads each account already reported are the ones it ranks by.
			creditOf: (id) => {
				const snapshot = accountStates.get(id)?.credits.snapshot;
				if (snapshot === void 0) return void 0;
				return {
					total: snapshot.summary.total,
					expiringSoonMs: snapshot.summary.expiringSoonMs
				};
			}
		}).find((entry) => entry.id !== previous);
		if (next === void 0) {
			account.blockedReason = account.blockedReason === "credential-rejected" ? account.blockedReason : void 0;
			if (account.blockedReason === void 0) delete account.blockedUntilMs;
			delete account.cooldownUntilMs;
			await persistPool();
			return false;
		}
		const activated = await activateAccount(next.id);
		if (!activated) return false;
		return true;
	};
	/**
	* Read one pooled account's cycle and claim the day when it is due.
	*
	* Every account carries its own last claim: the upstream grants once per
	* account per day, so the switch has to remember who already claimed.
	*
	* @param account - The pooled account.
	* @returns What the attempt did, for the batch answer.
	*/
	/**
	 * Read one account's balance straight from membership and write it into
	 * that account's own slot. Unlike MinimaxCredits.refresh this never leaves
	 * a stale snapshot behind on failure: the error is recorded on the slot so
	 * the card can show it, and the last good total is kept.
	 */
	const readAccountCredits = async (slotState, credential, region, now) => {
		try {
			const document = await fetchMembershipDocument(credential, region, fetch);
			const summary = document === void 0 ? void 0 : parseCreditSummary(document);
			slotState.credits.applyCreditSummary(summary, now);
			if (summary === void 0) return { ok: false, error: "membership response carried no credit summary" };
			return { ok: true, total: summary.total, updatedAtMs: now };
		} catch (error) {
			const message = error instanceof Error ? error.message : String(error);
			slotState.credits.failCreditRead(message);
			return { ok: false, error: message, unauthorized: isUnauthorized(message) };
		}
	};
	const claimPoolAccount = async (account) => {
		// Re-anchor on the live record: a save in an earlier iteration swaps the
		// pool's account objects, and writes to a stale one are dropped.
		account = accountById(pool, account.id) ?? account;
		const now = Date.now();
		const state = await ensureAccountCredential(account, now);
		if (state.state !== "signed-in") return {
			id: account.id,
			label: account.label,
			ok: false,
			error: state.state === "expired" ? "凭据已过期" : "凭据已失效"
		};
		let panel;
		try {
			panel = await callWithRenewedCredential(account, state.credential, (credential) => fetchSigninPanel(credential, account.region, fetch));
		} catch (error) {
			const message = error instanceof Error ? error.message : String(error);
			// A pool claim already knows which account it is acting on, so the mark
			// it leaves is bounded and comes off by itself: blocking here is the
			// cheap answer, and the next sweep finds out whether it should stay.
			if (isUnauthorized(message)) {
				blockAccount(account, message);
				await persistPool();
			}
			return {
				id: account.id,
				label: account.label,
				ok: false,
				error: message
			};
		}
		const slotState = slotOf(account.id);
		if (panel !== void 0) slotState.signinPanel = panel;
		// The cycle was read with this account's credential, so it works: the
		// mark a previous failure left is dropped here rather than in a button.
		if (unblockAccount(account)) await persistPool();
		const creditRead = await readWithRenewedCredential(account, state.credential, (credential) => readAccountCredits(slotState, credential, account.region, Date.now()));
		if (creditRead.unauthorized === true) {
			blockAccount(account, creditRead.error);
			await persistPool();
		}
		const today = panel?.days.find((day) => day.isToday);
		if (today === void 0 || today.status !== SIGNIN_DAY_STATUS.claimable) return {
			id: account.id,
			label: account.label,
			ok: creditRead.ok,
			...creditRead.ok ? { total: creditRead.total } : { error: creditRead.error },
			claimed: false,
			claimable: false,
			status: today?.status
		};
		// The server says today is claimable, which is authoritative: a local
		// lastClaimDay written by an earlier claim that never landed must not
		// stop the retry. The server answers already-claimed for a day it has
		// really granted, and that path is handled by the claim itself.
		try {
			const claim = await callWithRenewedCredential(account, state.credential, (credential) => claimSignin(credential, account.region, fetch));
			if (claim === void 0) return {
				id: account.id,
				label: account.label,
				ok: false,
				error: "签到接口没有返回可识别的结果"
			};
			// Confirm the claim actually landed. The upstream can answer a
			// success-shaped body without crediting anything (an unsigned call
			// used to do exactly that), so the day is only remembered as claimed
			// when the authoritative cycle — or the claim's own echoed panel —
			// says it is claimed. Otherwise leave lastClaimDay alone so a later
			// sweep retries.
			let after = claim.panel;
			let afterToday = after?.days.find((day) => day.isToday);
			if (afterToday === void 0 || afterToday.status !== SIGNIN_DAY_STATUS.claimed) {
				// The echoed panel may be the one read before the post; ask the
				// server for the authoritative cycle before judging.
				try {
					after = await callWithRenewedCredential(account, state.credential, (credential) => fetchSigninPanel(credential, account.region, fetch));
					afterToday = after?.days.find((day) => day.isToday);
				} catch {}
			}
			if (afterToday === void 0 || afterToday.status !== SIGNIN_DAY_STATUS.claimed) {
				slotState.lastSigninAtMs = 0;
				slotState.signinPanel = void 0;
				return {
					id: account.id,
					label: account.label,
					ok: false,
					error: "签到未到账，今日仍可领取",
					claimed: false,
					claimable: true,
					status: afterToday?.status
				};
			}
			account.lastClaimDay = localDay(now);
			account.lastClaimAtMs = Date.now();
			account.lastClaimPoints = claim.points;
			// The claim went through, so the credential is good: a refusal that is
			// still on record is stale and must not outlive the proof.
			unblockAccount(account);
			forgetRefusal(`account:${account.id}`);
			await persistPool();
			// The panel that authorised this claim was fetched before the post,
			// and the claim response may echo that same panel. Do not let either
			// linger for the rest of the TTL window: clear the cached cycle so the
			// next status poll re-reads the authoritative one.
			slotState.lastSigninAtMs = 0;
			slotState.signinPanel = void 0;
			if (account.id === activeSlotId) {
				signinClaim = claim;
				signinError = void 0;
				lastSigninAtMs = 0;
				signinPanel = void 0;
				lastCreditAtMs = 0;
				await refreshCredits();
			}
			return {
				id: account.id,
				label: account.label,
				ok: creditRead.ok,
				...creditRead.ok ? { total: creditRead.total } : { error: creditRead.error },
				claimed: true,
				points: claim.points,
				result: claim.result
			};
		} catch (error) {
			const message = error instanceof Error ? error.message : String(error);
			// A pool claim already knows which account it is acting on, so the mark
			// it leaves is bounded and comes off by itself: blocking here is the
			// cheap answer, and the next sweep finds out whether it should stay.
			if (isUnauthorized(message)) {
				blockAccount(account, message);
				await persistPool();
			}
			return {
				id: account.id,
				label: account.label,
				ok: false,
				error: message
			};
		}
	};
	/**
	 * Refresh one pool account's balance without signing in.
	 * Runs against that account's own slot so the serving account's live
	 * reader is left alone; reports the error instead of swallowing it.
	 */
	const refreshPoolAccountCredits = async (id) => {
		const account = accountById(pool, id);
		if (account === void 0) return { id, ok: false, error: "账号不存在" };
		const now = Date.now();
		const state = await ensureAccountCredential(account, now);
		if (state.state !== "signed-in") return {
			id: account.id,
			label: account.label,
			ok: false,
			error: state.state === "signed-out" ? "凭据已失效" : "凭据已过期"
		};
		const slotState = slotOf(account.id);
		const result = await readWithRenewedCredential(account, state.credential, (credential) => readAccountCredits(slotState, credential, account.region, Date.now()));
		if (result.unauthorized === true) {
			blockAccount(account, result.error);
			await persistPool();
			return { id: account.id, label: account.label, ok: false, error: "凭据被拒" };
		}
		if (unblockAccount(account)) await persistPool();
		return {
			id: account.id,
			label: account.label,
			ok: result.ok,
			...result.ok ? { total: result.total, updatedAtMs: result.updatedAtMs } : { error: result.error }
		};
	};
	/** The pool as the card reads it: who is there, who spends, who is out. */
	const buildPoolStatus = () => {
		const now = Date.now();
		const accounts = pool.accounts.map((account) => {
			const state = accountStates.get(account.id);
			const snapshot = state?.credits.snapshot;
			const creditError = state?.credits.error;
			const panel = state?.signinPanel;
			const today = panel?.days.find((day) => day.isToday);
			const available = isAvailable(account, now);
			// A mark whose wait is over is not a refusal any more: the account is
			// back in rotation and the next call settles whether it works, so the
			// card must not keep saying "sign in again" for it.
			const blocked = account.blockedReason !== void 0 && !available;
			return {
				id: account.id,
				label: account.label,
				// The label is often the number the account signs in with, and that
				// number is the account. It travels masked for rendering only: the raw
				// value stays in `label` so renaming cannot save the asterisks back.
				displayLabel: maskPhoneLabel(account.label) || account.id,
				region: account.region,
				current: account.id === pool.currentId,
				available,
				// The reason travels with the wait it belongs to: once the wait is
				// over the field disappears with it, so the card cannot keep asking
				// for a sign-in the account no longer needs.
				...blocked ? { blockedReason: account.blockedReason } : {},
				...!blocked || account.blockedUntilMs === void 0 ? {} : { blockedUntilMs: account.blockedUntilMs },
				...blocked || account.cooldownUntilMs === void 0 || account.cooldownUntilMs <= now ? {} : { coolingUntilMs: account.cooldownUntilMs },
				...account.credential.expiresAtMs === void 0 ? {} : { expiresAtMs: account.credential.expiresAtMs },
				...snapshot === void 0 ? {} : {
					total: snapshot.summary.total,
					updatedAtMs: snapshot.fetchedAtMs
				},
				...creditError === void 0 ? {} : { creditError },
				...today === void 0 ? {} : { today: {
					status: today.status,
					points: today.points,
					claimable: today.status === SIGNIN_DAY_STATUS.claimable,
					claimed: today.status === SIGNIN_DAY_STATUS.claimed
				} },
				...account.lastClaimDay === void 0 ? {} : { lastClaimDay: account.lastClaimDay },
				...account.lastClaimPoints === void 0 ? {} : { lastClaimPoints: account.lastClaimPoints },
				...account.opGroupId === void 0 ? {} : { opGroupId: account.opGroupId }
			};
		});
		return {
			enabled: pool.enabled,
			...pool.currentId === void 0 ? {} : { currentId: pool.currentId },
			accounts
		};
	};
	/** The balance and check-in reads of the account serving requests now. */
	let credits = new MinimaxCredits();
	let creditState = "unavailable";
	let lastCreditAtMs = 0;
	let lastSigninAtMs = 0;
	/** The balance read that is running right now, if there is one. */
	let creditRefresh;
	/** The account that running read belongs to. */
	let creditRefreshAccount = "";
	/** When the pool was last swept for the accounts that are not serving. */
	let lastSweepAtMs = 0;
	/** When the balances of the non-serving accounts were last swept. */
	let lastCreditSweepAtMs = 0;
	/** The cycle as the account last reported it. */
	let signinPanel;
	/** What the last claim answered. */
	let signinClaim;
	/** Why the cycle or the claim could not be read. */
	let signinError;
	let region = "cn";
	let lastCatalogAtMs = 0;
	/** When a catalog read was last attempted, live or not. */
	let lastCatalogAttemptAtMs = 0;
	let refreshing = false;
	/** The token the model descriptors carry, refreshed with the credential. */
	let modelToken;
	/**
	* The plan's own API key, remembered for the session.
	*
	* The generation endpoints want the open platform's key rather than the
	* desktop app's OAuth bearer, and the key belongs to the account: the
	* credit endpoint hands it out to the OAuth credential the plugin already
	* holds. It is fetched once per account and dropped when the account changes.
	*/
	let planApiKey;
	/** The plugin's own settings, read from its own file. */
	let pluginState = {
		schemaVersion: 1,
		autoCheckin: false
	};
	/** Where the sign-in came from. */
	let loginSource;
	/**
	* What the desktop app's own credential last read as.
	*
	* Kept because it is the only thing that can say *why* there is no usable
	* credential: an expired grant, a store this plugin cannot read, or a
	* credential file the app has moved on from. Without it the card would fall
	* back to the legacy JWT's verdict, which is "not signed in" on every current
	* install.
	*/
	let desktopOauth;
	/** Whether a device login is waiting to be authorized. */
	let loginPending = false;
	/** What the pending sign-in is for: a new pool account, or the current one. */
	let loginTarget = "replace";
	/** Whether the server refused the plugin's own credential. */
	let revokedByServer = false;
	/** What the card last reported about what the host offered it. */
	let capability;
	/**
	* The most recent upstream failure, in its own words.
	*
	* It is kept verbatim and unedited: a report that carries it does not
	* depend on the reader describing it correctly.
	*/
	let lastUpstreamError;
	/**
	* Give up on the plugin's own credential after the server refused it.
	*
	* A revoked token keeps its expiry date, so every later call would send the
	* same dead token and fail the same way. The only way back is a new sign-in,
	* so the credential is deleted, the cached views of the account it belonged
	* to are dropped, and the card is left asking for one.
	* @param message - What upstream said, when the caller still has it.
	*/
	const revokePluginCredential = async (message) => {
		const account = currentPoolAccount();
		if (account !== void 0) {
			blockAccount(account, message);
			// This is the point of no return: the credential is about to be deleted
			// from disk, so the refusal block cannot be the only trace of it. The
			// write is awaited because the pool file is rewritten immediately after
			// and a fire-and-forget append would race the process going quiet.
			await appendCredentialEvent({
				event: "credential-revoked",
				accountId: account.id,
				label: account.label,
				region: account.region,
				reason: "credential-rejected",
				message: message ?? "账号被登出，本地凭据已删除",
				blockedUntilMs: account.blockedUntilMs
			});
			await persistPool();
		}
		await deletePluginCredential();
		if (pluginState.deviceLogin !== void 0) {
			pluginState = {
				...pluginState,
				deviceLogin: void 0
			};
			await writePluginState(pluginState);
		}
		revokedByServer = true;
		modelToken = void 0;
		loginSource = void 0;
		loginPending = false;
		catalog.invalidate();
		lastCatalogAtMs = 0;
		const revokedId = account?.id ?? activeSlotId;
		const revokedSlot = slotOf(revokedId);
		revokedSlot.creditState = "signed-out";
		revokedSlot.signinPanel = void 0;
		revokedSlot.signinClaim = void 0;
		revokedSlot.signinError = void 0;
		revokedSlot.lastCreditAtMs = Date.now();
		revokedSlot.lastSigninAtMs = Date.now();
		if (activeSlotId === revokedId) {
			creditState = "signed-out";
			signinPanel = void 0;
			signinClaim = void 0;
			signinError = void 0;
			lastCreditAtMs = revokedSlot.lastCreditAtMs;
			lastSigninAtMs = revokedSlot.lastSigninAtMs;
		}
		const next = pool.enabled ? orderAccounts(pool.accounts, {
			now: Date.now()
		})[0] : void 0;
		if (next === void 0 || next.id === account?.id) return;
		await activateAccount(next.id);
	};
	/**
	* The credential the model gateway is called with.
	*
	* The plugin's own sign-in comes first: it is the credential the person
	* chose, and on a machine where the desktop app was never installed it is
	* the only one there is.
	*
	* The desktop app's OAuth grant is next, and it is not a mere fallback: it
	* is the credential a current install actually holds. Its `mmoat_` bearer is
	* what the gateway accepts, while the legacy JWT older installs left behind
	* is refused with `401 auth failed` — so the OAuth file has to be consulted
	* before that JWT, or a working machine looks broken.
	*/
	// The two `own` paths below used to renew on their own, unlocked, so two
	// requests that arrived together spent the same refresh token and the second
	// one was answered 401 for a token that had been valid a moment earlier.
	// Upstream cannot tell that from a revocation, and neither could the refusal
	// counter, so a healthy credential was thrown away. Every renewal now goes
	// through the same per-token gate as the pool, and a refusal is only believed
	// when the token it names is still the newest one.
	const renewOwnCredential = async (credential, now = Date.now()) => {
		const sent = refreshKey(credential);
		const renewOnce = async (base) => {
			try {
				const next = await refreshPluginCredential(base, region, fetch, now);
				await writePluginCredential(next);
				forgetRefusal("own:refresh");
				return next;
			} catch (error) {
				const message = error instanceof Error ? error.message : String(error);
				if (!isRefreshRefused(message)) throw error;
				// A refusal for a token that was replaced meanwhile is the leftover
				// of that race, not a revocation: replay once with the newest token.
				const stored = await readPluginCredential();
				if (!isStaleRefusal(refreshKey(base), refreshKey(stored))) throw error;
				const next = await refreshPluginCredential(stored, region, fetch, now);
				await writePluginCredential(next);
				forgetRefusal("own:refresh");
				return next;
			}
		};
		return await credentialRefreshes.run(sent, async () => {
			// The credential may already have been rotated between the caller's read
			// and this exchange, in which case the file holds the pair worth using.
			const stored = await readPluginCredential();
			const base = stored !== void 0 && isStaleRefusal(sent, refreshKey(stored)) ? stored : credential;
			// Someone else may have renewed it while this call waited for the gate.
			if (!credentialNeedsRefresh(base, now)) return base;
			return await renewOnce(base);
		});
	};
	const resolveGatewayCredential = async () => {
		const pooled = currentPoolAccount();
		if (pooled !== void 0) {
			const state = await ensureAccountCredential(pooled);
			if (state.state === "signed-in") {
				loginSource = "plugin";
				modelToken = state.credential.token;
				revokedByServer = false;
				return {
					token: state.credential.token,
					claims: { exp: Math.floor((state.credential.expiresAtMs ?? Date.now()) / 1e3) }
				};
			}
		}
		const own = await readPluginCredential();
		// The slot file is a copy of a pooled account's credential. When the pool
		// has marked that credential dead, replaying the copy here would send a
		// token the server already refused: skip it and report signed-out.
		if (own !== void 0 && findAccount(pool, own)?.credentialDead !== true) {
			if (credentialNeedsRefresh(own)) try {
				const next = await renewOwnCredential(own);
				loginSource = "plugin";
				modelToken = next.accessToken;
				revokedByServer = false;
				return {
					token: next.accessToken,
					claims: { exp: Math.floor((next.expiresAtMs ?? Date.now()) / 1e3) }
				};
			} catch (error) {
				const message = error instanceof Error ? error.message : String(error);
				// A refusal that has not lasted is not the end of this credential:
				// the request falls through to the next source rather than being
				// refused here, so a gateway restart costs a retry and not a session.
				if (isRefreshRefused(message) && refuseCredential("own:refresh")) {
					await revokePluginCredential(message);
					return;
				}
			}
			else {
				loginSource = "plugin";
				modelToken = own.accessToken;
				return {
					token: own.accessToken,
					claims: { exp: Math.floor((own.expiresAtMs ?? Date.now()) / 1e3) }
				};
			}
		}
		const oauth = await ensureOAuthCredential(region, process.env);
		desktopOauth = oauth;
		if (oauth.state === "signed-in") {
			loginSource = "desktop-app";
			modelToken = oauth.credential.token;
			return {
				token: oauth.credential.token,
				claims: { exp: Math.floor((oauth.credential.expiresAtMs ?? Date.now()) / 1e3) }
			};
		}
		const state = await readCredential();
		if (state.state !== "signed-in") {
			loginSource = void 0;
			modelToken = void 0;
			return;
		}
		loginSource = "desktop-app";
		modelToken = state.credential.token;
		return state.credential;
	};
	/**
	* The credential the account endpoints are called with.
	*
	* The account API needs the `mmoat_` token, not the gateway's JWT, so this
	* is a second credential: the plugin's own sign-in when there is one, and
	* otherwise the token the desktop app stored.
	*/
	const resolveAccountCredential = async (now = Date.now()) => {
		const pooled = currentPoolAccount();
		if (pooled !== void 0) return ensureAccountCredential(pooled, now);
		const own = await readPluginCredential();
		if (own !== void 0) {
			if (credentialNeedsRefresh(own, now)) try {
				const next = await renewOwnCredential(own, now);
				return {
					state: "signed-in",
					credential: toOAuthCredential(next)
				};
			} catch (error) {
				const message = error instanceof Error ? error.message : String(error);
				if (isRefreshRefused(message)) {
					if (refuseCredential("own:refresh")) {
						await revokePluginCredential(message);
						return {
							state: "signed-out",
							reason: "not-signed-in"
						};
					}
					return {
						state: "expired",
						credential: toOAuthCredential(own)
					};
				}
				return {
					state: "expired",
					credential: toOAuthCredential(own)
				};
			}
			return {
				state: "signed-in",
				credential: toOAuthCredential(own)
			};
		}
		return ensureOAuthCredential(region, process.env, now);
	};
	const readNow = async () => {
		const state = await resolveGatewayCredential();
		if (state === void 0) {
			catalog.invalidate();
			return;
		}
		return state;
	};
	/** Refresh the catalog at most once per TTL, never blocking a request. */
	const refreshCatalog = async (current) => {
		const now = Date.now();
		if (refreshing) return;
		const ttlMs = catalog.ttlSeconds === void 0 ? CATALOG_TTL_MS : Math.max(CATALOG_TTL_MS, catalog.ttlSeconds * 1e3);
		if (catalog.source === "live" && now - lastCatalogAtMs < ttlMs) return;
		if (now - lastCatalogAttemptAtMs < CATALOG_RETRY_MS) return;
		refreshing = true;
		lastCatalogAttemptAtMs = now;
		try {
			await catalog.refresh(region, current);
			if (catalog.source === "live") lastCatalogAtMs = Date.now();
		} finally {
			refreshing = false;
		}
	};
	/**
	* Bring the catalog up to date in the background.
	*
	* The catalog is otherwise read once, at start. A fetch that failed then —
	* a network blip, a credential that was not ready yet — left the built-in
	* list in place for the whole session, with no second attempt and no
	* reason to show. The card polls the status often, so this is where the
	* retry belongs: it never waits for the answer, and the interval in
	* {@link refreshCatalog} keeps it from turning a poll into a request storm.
	*/
	const scheduleCatalogRefresh = () => {
		(async () => {
			const current = await readNow();
			if (current === void 0) return;
			region = pickRegion(void 0);
			await refreshCatalog(current);
		})().catch(() => {});
	};
	/**
	* Read the account's credit balance, at most once per TTL.
	*
	* The account API needs the desktop app's own OAuth token, not the model
	* gateway's JWT, so this reads a second credential file. A stale token is
	* left stale on purpose: renewing it would mean writing a rotated pair back
	* into a store the app now checks against its own state file, so the remedy is
	* opening the app, which refreshes it there.
	*/
	const refreshCredits = async () => {
		const account = currentPoolAccount();
		const accountId = account === void 0 ? "" : account.id;
		// Writes belong to the slot the read was started for, not to whichever
		// account the card switched to while the read was in flight.
		const ownerSlot = slotOf(accountId);
		// A read that is already running is awaited rather than skipped: a caller
		// that arrives mid-flight gets the fresh answer instead of the empty one
		// the short cache would otherwise hand back.
		if (creditRefresh !== void 0 && creditRefreshAccount === accountId) {
			await creditRefresh;
			return;
		}
		const now = Date.now();
		if (now - lastCreditAtMs < CREDIT_TTL_MS) return;
		lastCreditAtMs = now;
		const pending = (async () => {
			const state = await resolveAccountCredential(now);
			// The account may have changed while the credential was being read;
			// the switch starts a read of its own, so this one steps aside.
			if ((currentPoolAccount()?.id ?? "") !== accountId || activeSlotId !== accountId) return;
			if (state.state === "signed-out") {
				creditState = "signed-out";
				return;
			}
			if (state.state === "expired") {
				creditState = "expired";
				return;
			}
			// The account can change while the read is in flight; the read belongs
			// to the instance that was current when it started, and the result is
			// dropped if another account has taken over in the meantime.
			const reader = credits;
			await reader.refresh(state.credential, region, fetch, now);
			if ((currentPoolAccount()?.id ?? "") !== accountId) return;
			creditState = reader.snapshot === void 0 ? "unavailable" : "ok";
			let refused = [reader.error, reader.ledgerError].find((message) => isUnauthorized(message)) !== void 0;
			if (refused) {
				// A token that still looks valid locally can be refused when the session
				// ended early upstream. Force one renewal and replay the read so the
				// account heals itself instead of waiting for another manual sign-in.
				const served = currentPoolAccount();
				if (served !== void 0 && served.id === accountId) {
					const renewed = await ensureAccountCredential(served, Date.now(), true);
					if (renewed.state === "signed-in") {
						await reader.refresh(renewed.credential, region, fetch, Date.now());
						if ((currentPoolAccount()?.id ?? "") !== accountId || activeSlotId !== accountId) return;
						creditState = reader.snapshot === void 0 ? "unavailable" : "ok";
						refused = [reader.error, reader.ledgerError].find((message) => isUnauthorized(message)) !== void 0;
					}
				}
			}
			if (!refused) {
				forgetRefusal(`credits:${accountId}`);
				// The balance was just read with this account's credential, so the
				// account works: a mark left by an earlier refusal is lifted here.
				const served = currentPoolAccount();
				if (served !== void 0 && served.id === accountId && unblockAccount(served)) await persistPool();
			} else if (refuseCredential(`credits:${accountId}`, currentPoolAccount())) {
				// The read that kept being refused is the only evidence left at this
				// point, so it is the message that gets recorded with the revocation.
				await revokePluginCredential([reader.error, reader.ledgerError].find((message) => isUnauthorized(message)));
				return;
			}
			if (reader.snapshot !== void 0 && activeSlotId === accountId) revokedByServer = false;
			ownerSlot.credits = reader;
			ownerSlot.creditState = reader.snapshot === void 0 ? "unavailable" : "ok";
			ownerSlot.lastCreditAtMs = Date.now();
			if (activeSlotId === accountId) {
				credits = ownerSlot.credits;
				creditState = ownerSlot.creditState;
				lastCreditAtMs = ownerSlot.lastCreditAtMs;
			}
			const current = currentPoolAccount();
			const opGroupId = reader.plan?.opGroupId;
			if (current !== void 0 && opGroupId !== void 0 && current.opGroupId !== opGroupId) {
				current.opGroupId = opGroupId;
				await persistPool();
			}
		})();
		creditRefresh = pending;
		creditRefreshAccount = accountId;
		try {
			await pending;
		} finally {
			if (creditRefresh === pending) {
				creditRefresh = void 0;
				creditRefreshAccount = "";
			}
		}
	};
	/**
	* Read the check-in cycle, and claim the day's grant when asked to.
	*
	* The claim is the one request here that changes something upstream. It is
	* made at most once a day, only when the person turned it on, and only when
	* the server itself says the day can be claimed — so a day that is already
	* claimed never produces a request, and a claim that already happened
	* upstream is answered with "already claimed" and grants nothing.
	*/
	const refreshSignin = async () => {
		const now = Date.now();
		if (now - lastSigninAtMs < SIGNIN_TTL_MS && signinPanel !== void 0) return;
		lastSigninAtMs = now;
		// The account is read before the request goes out, and the answer is
		// dropped if another account has taken over in the meantime: the cycle
		// belongs to the account that was asked for it.
		const accountId = currentPoolAccount()?.id ?? "";
		const state = await resolveAccountCredential();
		if (activeSlotId !== accountId) return;
		if (state.state !== "signed-in") {
			signinPanel = void 0;
			return;
		}
		let panel;
		try {
			panel = await callWithRenewedCredential(currentPoolAccount(), state.credential, (credential) => fetchSigninPanel(credential, region, fetch));
			if ((currentPoolAccount()?.id ?? "") !== accountId || activeSlotId !== accountId) return;
			signinPanel = panel;
			signinError = void 0;
		} catch (error) {
			const message = error instanceof Error ? error.message : String(error);
			if (isUnauthorized(message)) {
				if (refuseCredential(`signin:${accountId}`, currentPoolAccount())) {
					await revokePluginCredential(message);
					return;
				}
			}
			if (activeSlotId === accountId) signinError = message;
			return;
		}
		forgetRefusal(`signin:${accountId}`);
		// The cycle was read, so the account's credential works: lift a mark an
		// earlier refusal left, the way the test button would.
		const served = currentPoolAccount();
		if (served !== void 0 && served.id === accountId && unblockAccount(served)) await persistPool();
		saveSlot();
		if (!pluginState.autoCheckin || panel === void 0) return;
		const today = panel.days.find((day) => day.isToday);
		if (today === void 0 || today.status !== SIGNIN_DAY_STATUS.claimable) return;
		// The server says today can be claimed, so a local lastClaimDay from
		// an earlier claim that never landed must not stop the retry.
		// The claim belongs to the account the cycle was read for.
		if ((currentPoolAccount()?.id ?? "") !== accountId) return;
		await performClaim(state.credential);
	};
	/**
	* Keep every pooled account's check-in cycle moving, not just the serving one.
	*
	* The daily grant is per account, and an idle account would otherwise never be
	* read: the card only polls the account that serves requests. The sweep runs
	* on its own slow clock, lets the server's cycle decide whether a day can be
	* claimed, and lets one unreadable account fail without stopping the rest.
	*/
	const sweepPool = async () => {
		if (!pool.enabled || !pluginState.autoCheckin || pool.accounts.length === 0) return;
		if (Date.now() - lastSweepAtMs < POOL_SWEEP_MS) return;
		lastSweepAtMs = Date.now();
		for (const id of pool.accounts.map((account) => account.id)) {
			const account = accountById(pool, id);
			// A local lastClaimDay is not trusted to skip: an earlier claim may
			// have been answered with a success-shaped body that never landed.
			// Whether today is still claimable is decided by the server's cycle
			// inside claimPoolAccount, which only posts a claim when it is.
			if (account === void 0 || !isAvailable(account)) continue;
			try {
				await claimPoolAccount(account);
			} catch {}
		}
	};
	/**
	 * Sweep the balances of the accounts that are not serving requests.
	 * Kept separate from the check-in sweep: an account that already claimed
	 * today still has a live balance the card must not keep showing stale.
	 */
	const sweepPoolCredits = async () => {
		if (!pool.enabled || pool.accounts.length === 0) return;
		if (Date.now() - lastCreditSweepAtMs < POOL_CREDIT_SWEEP_MS) return;
		lastCreditSweepAtMs = Date.now();
		for (const id of pool.accounts.map((account) => account.id)) {
			if (id === pool.currentId) continue;
			try {
				await refreshPoolAccountCredits(id);
			} catch {}
		}
	};
	/** Claim today's grant and remember that it happened. */
	const performClaim = async (credential) => {
		const owner = currentPoolAccount();
		const ownerId = owner?.id ?? activeSlotId;
		const slot = slotOf(ownerId);
		const mirror = () => {
			if (activeSlotId !== ownerId) return;
			signinClaim = slot.signinClaim;
			signinError = slot.signinError;
			signinPanel = slot.signinPanel;
			lastCreditAtMs = slot.lastCreditAtMs;
		};
		try {
			const claim = await callWithRenewedCredential(owner, credential, (fresh) => claimSignin(fresh, region, fetch));
			if (claim === void 0) {
				slot.signinError = "签到接口没有返回可识别的结果";
				mirror();
				return;
			}
			// The upstream can answer a success-shaped body that credits nothing
			// (an unsigned call used to do exactly that). Read the cycle back and
			// only remember the claim when the server says today is claimed;
			// otherwise keep it retryable and report it.
			let after = claim.panel;
			let afterToday = after?.days.find((day) => day.isToday);
			if (afterToday === void 0 || afterToday.status !== SIGNIN_DAY_STATUS.claimed) {
				try {
					after = await callWithRenewedCredential(owner, credential, (fresh) => fetchSigninPanel(fresh, region, fetch));
					afterToday = after?.days.find((day) => day.isToday);
				} catch {}
			}
			if (afterToday === void 0 || afterToday.status !== SIGNIN_DAY_STATUS.claimed) {
				slot.signinError = "签到未到账，今日仍可领取";
				if (after !== void 0) slot.signinPanel = after;
				mirror();
				return;
			}
			slot.signinClaim = claim;
			slot.signinError = void 0;
			slot.signinPanel = after;
			mirror();
			if (owner !== void 0) {
				owner.lastClaimDay = localDay();
				owner.lastClaimAtMs = Date.now();
				owner.lastClaimPoints = claim.points;
				await persistPool();
			} else {
				pluginState = {
					...pluginState,
					lastClaimDay: localDay(),
					lastClaimAtMs: Date.now(),
					lastClaimPoints: claim.points
				};
				await writePluginState(pluginState);
			}
			slot.lastCreditAtMs = 0;
			mirror();
			if (activeSlotId === ownerId) refreshCredits();
			return claim;
		} catch (error) {
			const message = error instanceof Error ? error.message : String(error);
			if (isUnauthorized(message)) {
				const served = currentPoolAccount();
				if (refuseCredential(`claim:${served?.id ?? ""}`, served)) {
					await revokePluginCredential(message);
					return;
				}
			}
			slot.signinError = message;
			mirror();
			return;
		}
	};
	/** The credit balance as the card and the browser half read it. */
	const buildCreditStatus = () => {
		const snapshot = credits.snapshot;
		const expiry = credits.expiry;
		if (snapshot === void 0) return {
			state: creditState,
			...credits.error === void 0 ? {} : { error: credits.error }
		};
		return {
			state: "ok",
			total: snapshot.summary.total,
			purchased: snapshot.summary.purchased,
			free: snapshot.summary.free,
			consumed: snapshot.consumed,
			updatedAtMs: snapshot.fetchedAtMs,
			...expiry === void 0 ? {} : {
				expiring: expiry.expiring,
				expiringLots: expiry.expiringLots,
				expiringSoon: expiry.expiringSoon,
				nextExpiryAtMs: expiry.nextExpiryAtMs,
				upcoming: expiry.upcoming
			},
			...credits.ledgerAtMs === void 0 ? {} : { ledgerAtMs: credits.ledgerAtMs },
			...credits.ledgerError === void 0 ? {} : { ledgerError: credits.ledgerError }
		};
	};
	/**
	* The account's usage profile as the card reads it.
	*
	* The upstream's own summary of the account's history: how many days it has
	* been used in a row, how much it has consumed, and where it ranks. It is
	* about the account rather than about this host, which is what the pill's
	* own token count reports.
	*/
	const buildUsageProfileStatus = () => {
		const profile = credits.usageProfile;
		if (profile === void 0) return credits.usageProfileError === void 0 ? void 0 : {
			state: "unavailable",
			error: credits.usageProfileError
		};
		return {
			state: "ok",
			totalDays: profile.totalDays,
			activeDays: profile.activeDays,
			consecutiveDays: profile.currentConsecutiveDays,
			totalTokenConsumed: profile.totalTokenConsumed,
			rankingPercent: profile.usageRankingPercent,
			mostActiveDay: profile.mostActiveDay,
			updatedAt: profile.lastUpdateTime
		};
	};
	/**
	* This plugin's own version, read from the package it was installed as.
	*
	* It is read at runtime rather than written into the bundle, so the number
	* in a report is the number of the package that is actually installed — a
	* number baked in at build time would drift from it on the first release
	* that forgot to rebuild.
	*
	* A package root that cannot be read leaves the field out rather than
	* guessing: a wrong version in a report is worse than no version.
	*/
	function readPluginVersion() {
		try {
			const manifest = JSON.parse(readFileSync(fileURLToPath(new URL("../package.json", import.meta.url)), "utf8"));
			return typeof manifest.version === "string" ? manifest.version : void 0;
		} catch {
			return;
		}
	}
	/** This plugin's own version, read once when it loads. */
	const PLUGIN_VERSION = readPluginVersion();
	/**
	* The facts a report needs, gathered in one place.
	*
	* Every line is a fact about this installation and nothing here changes
	* anything: the section exists so that a person can copy it into a report
	* without having to work out what to include.
	*
	* The host's own version is not in here, because the host does not offer
	* it to a plugin — a line that had to be guessed would be worse than no
	* line at all.
	*/
	const buildDiagnostics = async () => {
		const account = currentPoolAccount();
		const poolFacts = {
			path: poolPath(),
			accounts: pool.accounts.length,
			enabled: pool.enabled,
			...account === void 0 ? {} : { currentId: account.id }
		};
		const auth = await buildAuthStatus();
		return {
			pluginVersion: PLUGIN_VERSION,
			region,
			hosts: [.../* @__PURE__ */ new Set([
				MINIMAX_GATEWAYS[region],
				MINIMAX_ACCOUNT_HOSTS[region],
				MINIMAX_API_HOSTS[region]
			])],
			authSource: auth.state === "signed-in" ? buildLoginStatus().source : auth.state,
			catalogSource: catalog.source,
			lastUpstreamError,
			pool: poolFacts,
			...capability === void 0 ? {} : { capability: capability.findings }
		};
	};
	/**
	* The plan the account holds, as the card reads it.
	*
	* It comes from the same membership answer as the balance, so it is free.
	*/
	const buildPlanStatus = () => {
		const held = credits.plan;
		if (held === void 0) return void 0;
		return {
			active: held.active,
			tier: held.tier,
			expiresAtMs: held.expiresAtMs,
			...held.planType === void 0 ? {} : { planType: held.planType },
			...held.willRenewal === void 0 ? {} : { willRenewal: held.willRenewal },
			...held.canUpgrade === void 0 ? {} : { canUpgrade: held.canUpgrade },
			...held.nextPlanName === void 0 ? {} : { nextPlanName: held.nextPlanName },
			...held.upgradeAction === void 0 ? {} : { upgradeAction: held.upgradeAction },
			...held.isProBuilder === void 0 ? {} : { isProBuilder: held.isProBuilder },
			...held.migratedToOp === void 0 ? {} : { migratedToOp: held.migratedToOp },
			...held.comboId === void 0 ? {} : { comboId: held.comboId },
			...held.pendingCredit === void 0 ? {} : { pendingCredit: held.pendingCredit },
			...held.dailyGiftCredit === void 0 ? {} : { dailyGiftCredit: held.dailyGiftCredit }
		};
	};
	/**
	* The limited-time activity the account can take part in, as the card reads it.
	*
	* It comes from the same membership answer as the balance and the plan, so
	* it is free, and it is worth showing because it changes what a request
	* costs while it runs.
	*/
	const buildActivityStatus = () => {
		const notice = credits.activity;
		if (notice === void 0) return void 0;
		return {
			subtitle: notice.subtitle,
			...notice.tooltip === void 0 ? {} : { tooltip: notice.tooltip }
		};
	};
	/**
	* How the account wants its allowance and its credits spent.
	*
	* Both flags are the upstream's own, and they are read from the same answer
	* the plan key comes from, so they cost nothing extra. They are shown rather
	* than decided: the upstream is what meters a request, and the plugin's job
	* is to say what the position is and to offer to change it.
	*/
	const buildPreferenceStatus = () => {
		const held = credits.preferences;
		return {
			...held?.fallbackEnabled === void 0 ? {} : { fallbackEnabled: held.fallbackEnabled },
			...held?.creditFirstForHighCost === void 0 ? {} : { creditFirstForHighCost: held.creditFirstForHighCost },
			...credits.preferencesAtMs === void 0 ? {} : { updatedAtMs: credits.preferencesAtMs },
			...credits.preferencesError === void 0 ? {} : { error: credits.preferencesError }
		};
	};
	/**
	* The reset cards the account holds, as the card reads them.
	*
	* They come from their own endpoint, because the membership answer does not
	* carry them. A card is worth showing while it still works: it is what lets
	* an account whose window is spent start a new one, and its deadline is what
	* makes it worth using before it expires.
	*/
	const buildResetCardsStatus = () => {
		const cards = credits.resetCards;
		if (cards.length === 0) return void 0;
		return {
			count: cards.length,
			cards: cards.map((card) => ({
				id: card.id,
				...card.label === void 0 ? {} : { label: card.label },
				...card.sourceType === void 0 ? {} : { sourceType: card.sourceType },
				expiresAtMs: card.expiresAtMs,
				...card.outBizNo === void 0 ? {} : { outBizNo: card.outBizNo }
			}))
		};
	};
	/**
	* The model list, as the card reads it.
	*
	* The upstream catalog says more about each model than its name and its
	* window: which one it recommends, which reasoning levels it serves, and how
	* many attachments it takes. The account's own answer says which of them
	* this account may use.
	*/
	const buildModelStatus = () => {
		const access = new Map(credits.modelAccess.map((entry) => [entry.modelId, entry]));
		return catalog.current().map((model) => {
			const state = access.get(model.id);
			return {
				id: model.id,
				name: model.name,
				contextWindow: model.contextWindow,
				...model.recommended === true ? { recommended: true } : {},
				...model.effortLevels === void 0 ? {} : { effortLevels: [...model.effortLevels] },
				...model.capabilities?.maxAttachmentsCount === void 0 ? {} : { maxAttachments: model.capabilities.maxAttachmentsCount },
				...model.capabilities?.maxImagesPerRequest === void 0 ? {} : { maxImages: model.capabilities.maxImagesPerRequest },
				...model.thinkingMode === void 0 ? {} : { thinkingMode: model.thinkingMode },
				...model.thinkingDefault === void 0 ? {} : { thinkingDefault: model.thinkingDefault },
				...model.hint === void 0 ? {} : { hint: model.hint },
				...model.reasoningSummary === void 0 ? {} : { reasoningSummary: model.reasoningSummary },
				...state === void 0 ? {} : { accessState: state.accessState }
			};
		});
	};
	/**
	 * The default reasoning level, as the card reads it.
	 *
	 * The level is a plugin-wide choice, but it only reaches the models that
	 * declare it upstream: a model without that level in its own effort list
	 * keeps the default it ships with. The card therefore reports both the
	 * choice and the models it actually takes hold in.
	 */
	const buildReasoningStatus = () => {
		const level = pluginState.defaultReasoningLevel;
		const models = catalog.current().map((model) => ({
			id: model.id,
			...model.effortLevels === void 0 ? {} : { effortLevels: [...model.effortLevels] },
			...level === void 0 || model.effortLevels === void 0 ? {} : { appliedLevel: model.effortLevels.includes(level) ? level : "" }
		}));
		return {
			defaultLevel: level ?? "",
			levels: [...REASONING_LEVEL_CHOICES],
			models
		};
	};
	/** The plan's rolling usage windows as the card reads them. */
	const buildRateLimitStatus = () => {
		if (creditState === "signed-out" || creditState === "expired") return { state: creditState };
		const windows = credits.rateLimit;
		if (windows === void 0) return {
			state: "unavailable",
			...credits.rateLimitAbsence === void 0 ? {} : { reason: credits.rateLimitAbsence },
			...credits.rateLimitError === void 0 ? {} : { error: credits.rateLimitError }
		};
		return {
			state: "ok",
			interval: windows.interval,
			weekly: windows.weekly,
			...credits.rateLimitAtMs === void 0 ? {} : { updatedAtMs: credits.rateLimitAtMs }
		};
	};
	/** What this host's own requests have used. */
	const buildUsageStatus = () => {
		const totals = meter.totals();
		const last = meter.last;
		return {
			inputTokens: totals.inputTokens,
			outputTokens: totals.outputTokens,
			cacheReadTokens: totals.cacheReadTokens,
			cacheWriteTokens: totals.cacheWriteTokens,
			reasoningTokens: totals.reasoningTokens,
			estimatedCny: meter.estimatedCny(),
			...last?.cny === void 0 ? {} : { lastCny: last.cny },
			...last === void 0 ? {} : { lastModel: last.model },
			requests: meter.records.length
		};
	};
	/** The check-in cycle, as the card reads it. */
	const buildSigninStatus = () => {
		if (signinPanel === void 0 && signinError === void 0) return void 0;
		const account = currentPoolAccount();
		const panel = signinPanel;
		const today = panel?.days.find((day) => day.isToday);
		return {
			state: panel === void 0 ? "unavailable" : "ok",
			...today === void 0 ? {} : { today: {
				dayNo: today.dayNo,
				points: today.points,
				status: today.status,
				claimable: today.status === SIGNIN_DAY_STATUS.claimable,
				claimed: today.status === SIGNIN_DAY_STATUS.claimed
			} },
			...panel === void 0 ? {} : {
				days: panel.days.map((day) => ({
					dayNo: day.dayNo,
					points: day.points,
					status: day.status,
					isToday: day.isToday
				})),
				cyclePoints: panel.days.reduce((sum, day) => sum + day.points, 0)
			},
			autoCheckin: pluginState.autoCheckin,
			...account === void 0 || account.lastClaimDay === void 0 ? {} : { lastClaimDay: account.lastClaimDay },
			...account === void 0 || account.lastClaimAtMs === void 0 ? {} : { lastClaimAtMs: account.lastClaimAtMs },
			...account === void 0 || account.lastClaimPoints === void 0 ? {} : { lastClaimPoints: account.lastClaimPoints },
			...account === void 0 && pluginState.lastClaimDay !== void 0 ? { lastClaimDay: pluginState.lastClaimDay } : {},
			...account === void 0 && pluginState.lastClaimAtMs !== void 0 ? { lastClaimAtMs: pluginState.lastClaimAtMs } : {},
			...account === void 0 && pluginState.lastClaimPoints !== void 0 ? { lastClaimPoints: pluginState.lastClaimPoints } : {},
			...signinClaim === void 0 ? {} : {
				lastClaimResult: signinClaim.result,
				lastClaimPoints: signinClaim.points
			},
			...signinError === void 0 ? {} : { error: signinError }
		};
	};
	/** How the plugin is signed in, as the card reads it. */
	const buildLoginStatus = () => {
		const session = pluginState.deviceLogin;
		const pending = loginPending && session !== void 0;
		return {
			state: pending ? "pending" : loginSource === void 0 ? "signed-out" : "signed-in",
			...loginSource === void 0 ? {} : { source: loginSource },
			...pending && session !== void 0 ? {
				userCode: session.userCode,
				verificationUri: session.verificationUri,
				verificationUriComplete: session.verificationUriComplete,
				expiresAtMs: session.expiresAtMs
			} : {}
		};
	};
	const { adapter: providerAdapter, invalidate } = createMinimaxCodeAdapter({
		catalog,
		region: () => region,
		resolveApiKey: async () => (await readNow())?.token,
		bearerToken: () => modelToken,
		resolveDefaultReasoningLevel: () => pluginState.defaultReasoningLevel,
		...imageInputHooks(ctx),
		onUsage: (model, usage) => {
			meter.record(model, usage);
			refreshCredits();
		},
		imageGeneration: {
			getDefaults: () => ({
				aspectRatio: normalizeAspectRatio(pluginState.imageAspectRatio) ?? "auto",
				area: normalizeImageArea(pluginState.imageArea) ?? "1K"
			}),
			execute: async (request) => {
				try {
					return await materializeGeneratedImages(await generateImages({
						apiKey: await resolvePlanApiKey(),
						region,
						prompt: request.prompt,
						model: request.model,
						aspectRatio: request.aspectRatio,
						area: request.area,
						count: request.count
					}), {
						download: (url) => downloadImage(url),
						saveAttachment: (bytes, mediaType) => saveGeneratedImage(bytes, mediaType)
					});
				} catch (error) {
					if (error instanceof GenerationError) {
						lastUpstreamError = error.verdict.upstream?.message ?? error.message;
						if (error.verdict.kind === "credentials") planApiKey = void 0;
					}
					throw error;
				}
			}
		}
	});
	const adapter = new RotatingAdapter(providerAdapter, rotateOnFailure);
	ctx.llm.registerAdapter(["minimaxcode"], adapter);
	/**
	* The sign-in state the card reports.
	*
	* It describes the credential the gateway will actually be called with, not
	* a particular file on disk: the card exists to answer "will a request
	* work", and a token the server refused is not a sign-in however unexpired
	* it looks. Reading the legacy JWT alone is what made a machine whose model
	* gateway was working report a signed-out, expired card.
	*/
	const buildAuthStatus = async () => {
		if (revokedByServer) return {
			state: "signed-out",
			reason: "credential-revoked"
		};
		const current = await readNow();
		if (current !== void 0) {
			const remaining = expiresInMs(current.claims);
			if (remaining <= 0) return {
				state: "expired",
				reason: "credential-expired"
			};
			return {
				state: "signed-in",
				daysRemaining: Math.ceil(remaining / 864e5),
				expiry: expiryLevel(current.claims)
			};
		}
		if (desktopOauth?.state === "expired") return {
			state: "expired",
			reason: "desktop-token-expired"
		};
		if (desktopOauth?.state === "signed-out" && (desktopOauth.reason === "store-not-file" || desktopOauth.reason === "inconsistent")) return {
			state: "signed-out",
			reason: desktopOauth.reason
		};
		const state = await readCredential();
		if (state.state === "expired") return { state: "expired" };
		if (state.state === "signed-out") return {
			state: "signed-out",
			reason: state.reason
		};
		return { state: "signed-in" };
	};
	/**
	* Read a part of the status that may fail on its own.
	*
	* The card is a summary of a dozen independent reads, and it used to be
	* all-or-nothing: one part that threw took the whole document down, so a
	* single flaky read blanked a panel that had nothing wrong with it. A part
	* that fails is now reported as missing and the rest still renders.
	*
	* @param read - The part to read.
	* @param fallback - What to report when it throws.
	* @returns The value, or the fallback.
	*/
	const readOr = async (read, fallback) => {
		try {
			return await read();
		} catch (error) {
			lastUpstreamError = error instanceof Error ? error.message : String(error);
			return fallback;
		}
	};
	/** Build the document the card renders, without ever exposing the token. */
	const buildStatus = async () => {
		await Promise.all([readOr(refreshCredits, void 0), readOr(refreshSignin, void 0)]);
		// Polls go through here; give the non-serving balances a chance to catch
		// up, gated so the status route never waits on every account.
		void sweepPoolCredits();
		scheduleCatalogRefresh();
		return statusDocument({
			auth: await readOr(buildAuthStatus, {
				state: "signed-out",
				reason: "status-unavailable"
			}),
			pool: buildPoolStatus(),
			region,
			catalogSource: catalog.source,
			catalogError: catalog.error,
			models: buildModelStatus(),
			reasoning: buildReasoningStatus(),
			refreshing,
			credits: buildCreditStatus(),
			rateLimit: buildRateLimitStatus(),
			usage: buildUsageStatus(),
			signin: buildSigninStatus(),
			login: buildLoginStatus(),
			usageProfile: buildUsageProfileStatus(),
			plan: buildPlanStatus(),
			activity: buildActivityStatus(),
			resetCards: buildResetCardsStatus(),
			resetCardsError: credits.resetCardsError,
			preferences: buildPreferenceStatus(),
			capability,
			diagnostics: await readOr(buildDiagnostics, { statusError: "diagnostics unavailable" }),
			showPill: pluginState.showPill ?? true,
			imageDefaults: {
				aspectRatio: normalizeAspectRatio(pluginState.imageAspectRatio) ?? "auto",
				area: normalizeImageArea(pluginState.imageArea) ?? "1K"
			},
			generation: {
				imageModels: [...IMAGE_MODELS],
				imageAspectRatios: [...IMAGE_ASPECT_RATIOS],
				imageAreas: [...IMAGE_AREAS],
				videoModels: [...VIDEO_MODELS],
				videoDurations: [...VIDEO_DURATIONS],
				videoResolutions: [...VIDEO_RESOLUTIONS],
				videoRatios: [...VIDEO_RATIOS],
				videoModelOptions: Object.fromEntries(VIDEO_MODEL_OPTIONS.map((option) => [option.id, {
					durations: [...option.durations],
					resolutions: [...option.resolutions],
					ratios: [...option.ratios]
				}]))
			}
		});
	};
	/**
	* Load the account pool, and make sure one account is serving.
	*
	* A pool file that predates this feature is empty while the plugin already
	* holds a credential; that credential is adopted as the first account so the
	* person does not have to sign in again to get the pool started.
	*/
	(async () => {
		pluginState = await readPluginState();
		pool = await readPool();
		const stored = await readPluginCredential();
		if (stored !== void 0) {
			const known = pool.currentId !== void 0;
			const result = upsertAccount(pool, stored, { region: pickRegion(void 0) });
			pool = result.pool;
			if (!known && result.created) {
				pool.currentId = result.account.id;
				region = pickRegion(result.account.region);
			}
			await persistPool();
		}
		useSlot(pool.currentId);
		const current = await readNow();
		if (current !== void 0) {
			region = pickRegion(currentPoolAccount()?.region ?? void 0);
			await refreshCatalog(current);
			invalidate();
		}
	})();
	/**
	* The actions the card can ask for.
	*
	* Every one of them is a request the person made by clicking something, so
	* they are all safe to repeat: a claim that was already made upstream
	* answers "already claimed", and a sign-in that is already waiting answers
	* with the same device code.
	*/
	const runAction = async (action, body) => {
		switch (action) {
			case "claim": {
				const state = await resolveAccountCredential();
				if (state.state !== "signed-in") return {
					ok: false,
					state: state.state,
					error: "尚未登录"
				};
				const claim = await performClaim(state.credential);
				return claim === void 0 ? {
					ok: false,
					error: signinError ?? "签到失败"
				} : {
					ok: true,
					claim,
					panel: signinPanel
				};
			}
			case "login-start": {
				const session = await startDeviceLogin(region);
				if (session === void 0) return {
					ok: false,
					error: "没有拿到设备码"
				};
				pluginState = {
					...pluginState,
					deviceLogin: session
				};
				await writePluginState(pluginState);
				loginPending = true;
				return {
					ok: true,
					userCode: session.userCode,
					verificationUri: session.verificationUri,
					verificationUriComplete: session.verificationUriComplete,
					expiresAtMs: session.expiresAtMs
				};
			}
			case "login-poll": {
				const session = pluginState.deviceLogin;
				if (session === void 0) return {
					ok: false,
					state: "signed-out",
					error: "没有待完成的登录"
				};
				const result = await pollDeviceLogin(session, region);
				if (result.state === "signed-in") {
					pluginState = {
						...pluginState,
						deviceLogin: void 0
					};
					await writePluginState(pluginState);
					loginPending = false;
					revokedByServer = false;
					loginSource = "plugin";
					catalog.invalidate();
					lastCatalogAtMs = 0;
					lastCreditAtMs = 0;
					const adding = loginTarget === "add";
					loginTarget = "replace";
					const known = findAccount(pool, result.credential);
					const outcome = upsertAccount(pool, result.credential, {
						region: pickRegion(void 0),
						...known === void 0 ? {} : { id: known.id, label: known.label }
					});
					pool = outcome.pool;
					delete outcome.account.blockedReason;
					delete outcome.account.blockedUntilMs;
					delete outcome.account.cooldownUntilMs;
					delete outcome.account.credentialDead;
					accountStates.delete(outcome.account.id);
					// A re-login must not leave the previous cycle on the card: the
					// status poll's TTL would otherwise keep showing the old state.
					lastSigninAtMs = 0;
					signinPanel = void 0;
					signinClaim = void 0;
					signinError = void 0;
					// A second account is the reason the pool exists, so switch it on.
					if (pool.accounts.length > 1) pool.enabled = true;
					if (!adding || pool.currentId === void 0) await activateAccount(outcome.account.id);
					else await persistPool();
					readNow();
					return {
						ok: true,
						state: "signed-in",
						...adding ? { added: true } : {},
						accountId: outcome.account.id
					};
				}
				if (result.state === "expired" || result.state === "denied") {
					pluginState = {
						...pluginState,
						deviceLogin: void 0
					};
					await writePluginState(pluginState);
					loginPending = false;
					return {
						ok: false,
						state: result.state,
						error: result.message
					};
				}
				return {
					ok: true,
					state: result.state
				};
			}
			case "pillVisible": {
				const showPill = body.showPill;
				if (typeof showPill !== "boolean") return {
					ok: false,
					error: "showPill 必须是布尔值"
				};
				pluginState = {
					...pluginState,
					showPill
				};
				await writePluginState(pluginState);
				return {
					ok: true,
					showPill
				};
			}
			case "imageOptions": {
				const nextAspect = body.aspectRatio === void 0 ? normalizeAspectRatio(pluginState.imageAspectRatio) ?? "auto" : normalizeAspectRatio(body.aspectRatio);
				if (nextAspect === void 0) return {
					ok: false,
					error: "不支持的画幅比例"
				};
				const nextArea = body.area === void 0 ? normalizeImageArea(pluginState.imageArea) ?? "1K" : normalizeImageArea(body.area);
				if (nextArea === void 0) return {
					ok: false,
					error: "不支持的清晰度"
				};
				pluginState = {
					...pluginState,
					imageAspectRatio: nextAspect,
					imageArea: nextArea
				};
				await writePluginState(pluginState);
				return {
					ok: true,
					aspectRatio: nextAspect,
					area: nextArea
				};
			}
			case "reasoningLevel": {
				const requested = body.level;
				if (requested !== void 0 && requested !== null && typeof requested !== "string") return {
					ok: false,
					error: "level 必须是字符串"
				};
				const level = typeof requested === "string" && requested.length > 0 && requested !== "auto" ? requested : void 0;
				if (level !== void 0 && !REASONING_LEVEL_CHOICES.includes(level)) return {
					ok: false,
					error: "不支持的推理等级：" + level
				};
				pluginState = {
					...pluginState,
					...level === void 0 ? { defaultReasoningLevel: void 0 } : { defaultReasoningLevel: level }
				};
				await writePluginState(pluginState);
				return {
					ok: true,
					defaultLevel: level ?? ""
				};
			}
			case "settings": {
				const autoCheckin = body.autoCheckin;
				if (typeof autoCheckin !== "boolean") return {
					ok: false,
					error: "autoCheckin 必须是布尔值"
				};
				pluginState = {
					...pluginState,
					autoCheckin
				};
				await writePluginState(pluginState);
				if (autoCheckin) refreshSignin();
				return {
					ok: true,
					autoCheckin
				};
			}
			case "creditFallback": {
				const enabled = body.enabled;
				if (typeof enabled !== "boolean") return {
					ok: false,
					error: "enabled 必须是布尔值"
				};
				const state = await resolveAccountCredential();
				if (state.state !== "signed-in") return {
					ok: false,
					state: state.state,
					error: "尚未登录"
				};
				const fallbackEnabled = await setCreditFallback(state.credential, region, enabled, fetch);
				credits.applyPreference("fallback", fallbackEnabled);
				return {
					ok: true,
					fallbackEnabled
				};
			}
			case "creditFirstForHighCost": {
				const enabled = body.enabled;
				if (typeof enabled !== "boolean") return {
					ok: false,
					error: "enabled 必须是布尔值"
				};
				const state = await resolveAccountCredential();
				if (state.state !== "signed-in") return {
					ok: false,
					state: state.state,
					error: "尚未登录"
				};
				if (enabled) {
					if (credits.preferences === void 0) await credits.refreshPreferences(state.credential, region, fetch);
					if (credits.preferences?.fallbackEnabled === false) return {
						ok: false,
						error: "请先开启「额度用尽后使用积分」"
					};
				}
				const creditFirstForHighCost = await setCreditFirstForHighCost(state.credential, region, enabled, fetch);
				credits.applyPreference("highCost", creditFirstForHighCost);
				return {
					ok: true,
					creditFirstForHighCost
				};
			}
			case "resetCardUse": {
				if (body.confirm !== true) return {
					ok: false,
					error: "需要确认后才会使用重置卡"
				};
				const sourceType = typeof body.sourceType === "string" ? body.sourceType : "";
				const outBizNo = typeof body.outBizNo === "string" ? body.outBizNo : "";
				if (sourceType.length === 0 || outBizNo.length === 0) return {
					ok: false,
					error: "缺少重置卡的标识"
				};
				const state = await resolveAccountCredential();
				if (state.state !== "signed-in") return {
					ok: false,
					state: state.state,
					error: "尚未登录"
				};
				const outcome = await useResetCard(state.credential, region, {
					sourceType,
					outBizNo
				}, fetch);
				if (!outcome.spent) return {
					ok: false,
					...outcome.error === void 0 ? {} : { error: outcome.error },
					...outcome.outcome === void 0 ? {} : { outcome: outcome.outcome }
				};
				lastCreditAtMs = 0;
				refreshCredits();
				return {
					ok: true,
					...outcome.outcome === void 0 ? {} : { outcome: outcome.outcome }
				};
			}
			case "poolEnabled": {
				const enabled = body.enabled;
				if (typeof enabled !== "boolean") return {
					ok: false,
					error: "enabled 必须是布尔值"
				};
				pool.enabled = enabled;
				await persistPool();
				return {
					ok: true,
					enabled
				};
			}
			case "poolActivate": {
				const id = typeof body.id === "string" ? body.id : "";
				const account = accountById(pool, id);
				if (account === void 0) return {
					ok: false,
					error: "没有这个账号"
				};
				const activated = await activateAccount(id);
				if (!activated) return {
					ok: false,
					error: "切换失败"
				};
				lastCreditAtMs = 0;
				lastSigninAtMs = 0;
				// The read is awaited on purpose: the answer comes back with the
				// switch, so the balance is on screen when the card reloads instead
				// of arriving a poll later.
				await Promise.all([refreshCredits(), refreshSignin()]);
				return {
					ok: true,
					currentId: id
				};
			}
			case "poolRename": {
				const id = typeof body.id === "string" ? body.id : "";
				const account = accountById(pool, id);
				if (account === void 0) return {
					ok: false,
					error: "没有这个账号"
				};
				const label = typeof body.label === "string" ? body.label.trim() : "";
				if (label.length === 0) return {
					ok: false,
					error: "名称不能为空"
				};
				account.label = label.slice(0, 40);
				await persistPool();
				return {
					ok: true,
					label: account.label
				};
			}
			case "poolRemove": {
				const id = typeof body.id === "string" ? body.id : "";
				const account = accountById(pool, id);
				if (account === void 0) return {
					ok: false,
					error: "没有这个账号"
				};
				const wasCurrent = pool.currentId === id;
				pool.accounts = pool.accounts.filter((entry) => entry.id !== id);
				accountStates.delete(id);
				if (pool.currentId === id) {
					pool.currentId = pool.accounts[0]?.id;
					useSlot(pool.currentId);
				}
				await persistPool();
				if (wasCurrent) {
					const next = currentPoolAccount();
					if (next === void 0) {
						await deletePluginCredential();
						modelToken = void 0;
						loginSource = void 0;
						creditState = "signed-out";
						signinPanel = void 0;
						signinClaim = void 0;
						signinError = void 0;
						planApiKey = void 0;
						catalog.invalidate();
						invalidate();
					} else {
						region = pickRegion(next.region);
						await writePluginCredential(next.credential);
						loginSource = "plugin";
						modelToken = next.credential.accessToken;
						planApiKey = void 0;
						catalog.invalidate();
						invalidate();
					}
				}
				return {
					ok: true,
					...pool.currentId === void 0 ? {} : { currentId: pool.currentId }
				};
			}
			case "poolClaimAll": {
				if (pool.accounts.length === 0) return {
					ok: false,
					error: "账号池是空的"
				};
				const results = [];
				for (const id of pool.accounts.map((account) => account.id)) {
					const account = accountById(pool, id);
					if (account === void 0) continue;
					results.push(await claimPoolAccount(account));
				}
				return {
					ok: true,
					results
				};
			}
			case "poolRefreshAll": {
				if (pool.accounts.length === 0) return {
					ok: false,
					error: "账号池是空的"
				};
				const results = [];
				for (const id of pool.accounts.map((account) => account.id)) {
					results.push(await refreshPoolAccountCredits(id));
				}
				return {
					ok: results.every((result) => result.ok),
					results
				};
			}
			case "poolTest": {
				const id = typeof body.id === "string" ? body.id : "";
				const now = Date.now();
				const account = accountById(pool, id);
				if (account === void 0) return {
					ok: false,
					error: "没有这个账号"
				};
				const state = await ensureAccountCredential(account);
				if (state.state !== "signed-in") return {
					ok: false,
					error: state.state === "expired" ? "凭据已过期" : "凭据已失效"
				};
				try {
					const document = await fetchMembershipDocument(state.credential, account.region, fetch);
					if (document === void 0) return {
						ok: false,
						error: "账号接口没有返回可识别的结果"
					};
					const summary = parseCreditSummary(document);
					const plan = parsePlanSummary(document);
					if (plan?.opGroupId !== void 0) account.opGroupId = plan.opGroupId;
					delete account.blockedReason;
					delete account.blockedUntilMs;
					delete account.cooldownUntilMs;
					delete account.credentialDead;
					await persistPool();
					if (summary === void 0) return {
						ok: false,
						error: "membership response carried no credit summary"
					};
					const slotState = slotOf(account.id);
					slotState.credits.applyCreditSummary(summary, now);
					if (account.id === pool.currentId) {
						lastCreditAtMs = 0;
						await refreshCredits();
					}
					return {
						ok: true,
						total: summary.total,
						credited: slotState.credits.snapshot !== void 0
					};
				} catch (error) {
					const message = error instanceof Error ? error.message : String(error);
					if (isUnauthorized(message)) blockAccount(account, message);
					await persistPool();
					return {
						ok: false,
						error: message
					};
				}
			}
			case "poolAdd":
				loginTarget = "add";
				pool.enabled = true;
				await persistPool();
				return runAction("login-start", {});
			default: return {
				ok: false,
				error: `未知操作: ${action}`
			};
		}
	};
	const resolvePlanApiKey = async () => {
		if (planApiKey !== void 0) return planApiKey;
		const account = await resolveAccountCredential();
		if (account.state !== "signed-in") throw new GenerationError("尚未登录 MiniMax Code", void 0, {
			kind: "credentials",
			charged: false
		});
		const key = await fetchPlanApiKey(account.credential, region);
		if (key === void 0) throw new GenerationError("账户没有开放平台密钥，无法调用生成接口", void 0, {
			kind: "credentials",
			charged: false
		});
		planApiKey = key;
		return key;
	};
	/**
	* Commit a generated picture to the host's attachment store.
	*
	* The store is read per request: the host may provide it after this plugin
	* loads, and a host without one must still show the picture. The media type
	* is narrowed to the four the store accepts, because it checks the declared
	* type against the decoded bytes.
	*
	* @returns The durable reference, when the picture was stored.
	*/
	const saveGeneratedImage = async (bytes, mediaType) => {
		const store = ctx.get("attachments");
		if (store === void 0) return void 0;
		const type = mediaType === "image/png" || mediaType === "image/webp" || mediaType === "image/gif" ? mediaType : "image/jpeg";
		try {
			const ref = await store.saveImage({
				data: bytes,
				mediaType: type,
				name: "minimax-h3-image"
			});
			return {
				attachmentId: ref.attachmentId,
				width: ref.width,
				height: ref.height,
				bytes: ref.bytes
			};
		} catch {
			return;
		}
	};
	/**
	* Make a picture or start a video.
	*
	* A picture comes back at once, as bytes: the upstream's link is good for
	* a day, and a link that expires would leave the picture behind. A video
	* is a task that takes a minute and a half, so this answers with the task's
	* identifier and the card polls for the result.
	*/
	const runGeneration = async (body) => {
		const kind = body.kind;
		const prompt = typeof body.prompt === "string" ? body.prompt.trim() : "";
		if (prompt.length === 0) return {
			ok: false,
			error: "请填写提示词",
			kind: "local",
			charged: false,
			cooldownMs: 0
		};
		const apiKey = await resolvePlanApiKey();
		if (kind === "video") return {
			ok: true,
			kind: "video",
			taskId: await startVideoTask({
				apiKey,
				region,
				prompt,
				model: typeof body.model === "string" ? body.model : void 0,
				duration: typeof body.duration === "number" ? body.duration : void 0,
				resolution: typeof body.resolution === "string" ? body.resolution : void 0,
				ratio: typeof body.ratio === "string" ? body.ratio : void 0,
				firstFrameUrl: typeof body.firstFrameUrl === "string" ? body.firstFrameUrl : void 0,
				lastFrameUrl: typeof body.lastFrameUrl === "string" ? body.lastFrameUrl : void 0
			})
		};
		const result = await generateImages({
			apiKey,
			region,
			prompt,
			model: typeof body.model === "string" ? body.model : void 0,
			aspectRatio: typeof body.aspectRatio === "string" ? body.aspectRatio : void 0,
			area: typeof body.area === "string" ? body.area : void 0,
			count: typeof body.count === "number" ? body.count : void 0
		});
		const first = result.images[0];
		if (first === void 0) return {
			ok: false,
			error: "上游没有返回图片"
		};
		if (first.bytes === void 0 && first.url === void 0) return {
			ok: false,
			error: "上游没有返回图片"
		};
		const image = first.bytes !== void 0 ? {
			bytes: first.bytes,
			mediaType: first.mediaType ?? "image/jpeg"
		} : await downloadImage(first.url);
		const saved = await saveGeneratedImage(image.bytes, image.mediaType);
		return {
			ok: true,
			kind: "image",
			size: first.size,
			revisedPrompt: first.revisedPrompt,
			totalTokens: result.totalTokens,
			requestId: result.requestId,
			mediaType: image.mediaType,
			dataUrl: `data:${image.mediaType};base64,${Buffer.from(image.bytes).toString("base64")}`,
			...saved === void 0 ? {} : { attachment: saved }
		};
	};
	/** Read a video task's state. */
	const readVideoTask = async (taskId) => {
		const task = await queryVideoTask({
			apiKey: await resolvePlanApiKey(),
			region,
			taskId
		});
		return {
			ok: true,
			kind: "video",
			taskId: task.taskId,
			status: task.status,
			url: task.url,
			...task.error === void 0 ? {} : {
				error: task.error,
				upstream: {
					status: 200,
					...task.error
				}
			}
		};
	};
	// Background scheduler: the card only builds status while it is open, so the
	// daily check-in and the token renewal would otherwise wait for a human.
	// Keep the credential fresh and claim when due, every 15 minutes.
	ctx.effect(() => {
		const tick = async () => {
			try {
				await refreshCredits();
				await refreshSignin();
				await sweepPool();
				await sweepPoolCredits();
			} catch {}
		};
		const timer = setInterval(tick, 9e5);
		tick();
		return () => clearInterval(timer);
	});
	ctx.inject(["webServer"], (webCtx) => {
		webCtx.effect(() => webCtx.webServer.register({
			kind: "exact",
			path: MINIMAX_STATUS_PATH,
			handler: async (req, res) => {
				if (!isLoopback(req.headers.host)) {
					res.writeHead(403, { "Content-Type": "application/json" });
					res.end(JSON.stringify({ error: "loopback only" }));
					return;
				}
				try {
					// The document is built before the first byte goes out: sending the
					// headers first made a slow part look like a broken response, because
					// the error reply then found the headers already sent and the card was
					// left reading a body that never arrived.
					const document = await buildStatus();
					res.writeHead(200, {
						"Content-Type": "application/json",
						"Cache-Control": "no-store"
					});
					res.end(JSON.stringify(document));
				} catch (error) {
					if (!res.headersSent) res.writeHead(500, {
						"Content-Type": "application/json",
						"Cache-Control": "no-store"
					});
					res.end(JSON.stringify({ error: error instanceof Error ? error.message : String(error) }));
				}
			}
		}));
		webCtx.effect(() => webCtx.webServer.register({
			kind: "exact",
			path: MINIMAX_ACTION_PATH,
			handler: async (req, res) => {
				if (!isLoopback(req.headers.host)) {
					res.writeHead(403, { "Content-Type": "application/json" });
					res.end(JSON.stringify({ error: "loopback only" }));
					return;
				}
				if (req.method !== "POST") {
					res.writeHead(405, { "Content-Type": "application/json" });
					res.end(JSON.stringify({ error: "POST only" }));
					return;
				}
				let action = "";
				let body = {};
				try {
					action = new URL(req.url ?? "/", "http://127.0.0.1").searchParams.get("action") ?? "";
					const text = await readRequestBody(req);
					if (text.length > 0) {
						const parsed = JSON.parse(text);
						if (typeof parsed === "object" && parsed !== null) body = parsed;
					}
				} catch {}
				try {
					const result = await runAction(action, body);
					res.writeHead(200, { "Content-Type": "application/json" });
					res.end(JSON.stringify(result));
				} catch (error) {
					res.writeHead(500, { "Content-Type": "application/json" });
					res.end(JSON.stringify({ error: error instanceof Error ? error.message : String(error) }));
				}
			}
		}));
		webCtx.effect(() => webCtx.webServer.register({
			kind: "exact",
			path: MINIMAX_CAPABILITY_PATH,
			handler: async (req, res) => {
				if (!isLoopback(req.headers.host)) {
					res.writeHead(403, { "Content-Type": "application/json" });
					res.end(JSON.stringify({ error: "loopback only" }));
					return;
				}
				try {
					const raw = new URL(req.url ?? "/", "http://127.0.0.1").searchParams.get("report") ?? "";
					let findings = {};
					try {
						const parsed = JSON.parse(raw);
						if (typeof parsed === "object" && parsed !== null) for (const [key, value] of Object.entries(parsed)) findings[key] = String(value);
					} catch {
						findings = { report: "unreadable" };
					}
					capability = {
						at: Date.now(),
						findings
					};
					res.writeHead(204);
					res.end();
				} catch (error) {
					res.writeHead(500, { "Content-Type": "application/json" });
					res.end(JSON.stringify({ error: error instanceof Error ? error.message : String(error) }));
				}
			}
		}));
		webCtx.effect(() => webCtx.webServer.register({
			kind: "exact",
			path: MINIMAX_GENERATE_PATH,
			handler: async (req, res) => {
				if (!isLoopback(req.headers.host)) {
					res.writeHead(403, { "Content-Type": "application/json" });
					res.end(JSON.stringify({ error: "loopback only" }));
					return;
				}
				const url = new URL(req.url ?? "/", "http://127.0.0.1");
				try {
					if (req.method === "GET") {
						const taskId = url.searchParams.get("taskId") ?? "";
						if (taskId.length === 0) {
							res.writeHead(400, { "Content-Type": "application/json" });
							res.end(JSON.stringify({
								ok: false,
								error: "缺少 taskId"
							}));
							return;
						}
						const payload = await readVideoTask(taskId);
						res.writeHead(200, { "Content-Type": "application/json" });
						res.end(JSON.stringify(payload));
						return;
					}
					if (req.method !== "POST") {
						res.writeHead(405, { "Content-Type": "application/json" });
						res.end(JSON.stringify({ error: "POST only" }));
						return;
					}
					let body = {};
					try {
						const text = await readRequestBody(req);
						if (text.length > 0) {
							const parsed = JSON.parse(text);
							if (typeof parsed === "object" && parsed !== null) body = parsed;
						}
					} catch {}
					const payload = await runGeneration(body);
					res.writeHead(200, { "Content-Type": "application/json" });
					res.end(JSON.stringify(payload));
				} catch (error) {
					const status = error instanceof GenerationError ? 400 : 500;
					if (error instanceof GenerationError) lastUpstreamError = error.verdict.upstream?.message ?? error.message;
					res.writeHead(status, { "Content-Type": "application/json" });
					const verdict = error instanceof GenerationError ? error.verdict : void 0;
					res.end(JSON.stringify({
						ok: false,
						error: error instanceof Error ? error.message : String(error),
						...error instanceof GenerationError && error.code !== void 0 ? { code: error.code } : {},
						...verdict === void 0 ? {} : {
							kind: verdict.kind,
							charged: verdict.charged,
							cooldownMs: cooldownFor(verdict)
						},
						...verdict?.upstream === void 0 ? {} : { upstream: verdict.upstream }
					}));
				}
			}
		}));
	});

	// dsh-go 原生面板：把网页版插件页里的余额 / 签到 / 模型摘要搬进 App，
	// 入口挂在输入框的「+」抽屉（composer.tools）里。
	ctx.inject(["dshGo"], (goCtx) => {
		const formatStatus = (doc) => {
			const auth = doc?.state ?? doc?.auth?.state;
			const authText = auth === "signed-in"
				? `已登录${typeof doc?.daysRemaining === "number" ? ` · 剩 ${doc.daysRemaining} 天` : ""}`
				: auth === "expired" ? "登录已过期" : auth === "signed-out" ? "未登录" : "—";
			const credits = doc?.credits;
			const creditText = credits?.state === "ok"
				? `${Number(credits.total ?? 0).toFixed(2)} 积分`
				: credits?.state === "signed-out" ? "未登录" : credits?.state === "expired" ? "登录已过期" : "暂无数据";
			const creditDetail = credits?.state === "ok"
				? `签到 ${Number(credits.free ?? 0).toFixed(2)} · 购买 ${Number(credits.purchased ?? 0).toFixed(2)}`
				: "";
			const signin = doc?.signin;
			const signinText = signin?.today
				? `第 ${signin.today.dayNo} 天 · ${signin.today.claimed ? "今日已签到" : signin.today.claimable ? "今日可签到" : "今日未签到"}（${signin.today.points} 积分）`
				: signin?.state === "ok" ? "暂无今日签到" : "暂无数据";
			const signinDays = Array.isArray(signin?.days) && signin.days.length > 0
				? signin.days.map((day) => {
					const mark = day.status === 3 ? "✓" : day.status === 2 ? "可签" : day.status === 4 ? "—" : "·";
					return `${day.dayNo}${mark}${day.isToday ? "(今)" : ""}`;
				}).join(" ") + (typeof signin?.cyclePoints === "number" ? ` · 一轮 ${signin.cyclePoints} 积分` : "")
				: "暂无数据";
			const pool = doc?.pool;
			const poolAccounts = Array.isArray(pool?.accounts) ? pool.accounts : [];
			const poolText = poolAccounts.length > 0
				? `${pool?.enabled ? "已启用" : "未启用"} · ${poolAccounts.length} 个账号${pool?.currentId ? " · 当前 " + (poolAccounts.find((a) => a.current)?.label || pool.currentId) : ""}`
				: "暂无账号";
			const accounts = poolAccounts.map((account) => {
				const today = account.today;
				const todayText = today ? (today.claimed ? "今日已签到" : today.claimable ? "今日可签到" : "今日未签到") : "";
				return {
					title: `${account.label || account.displayLabel || account.id}${account.current ? " · 当前" : ""}`,
					subtitle: `${Number(account.total ?? 0).toFixed(2)} 积分${todayText ? ` · ${todayText}` : ""}${account.available === false ? " · 不可用" : ""}`,
					icon: "wallet"
				};
			});
			const models = Array.isArray(doc?.models) ? doc.models : [];
			const names = models.slice(0, 4).map((m) => m?.name || m?.id).filter(Boolean);
			const updatedMs = Number(credits?.updatedAtMs) || 0;
			const updated = updatedMs > 0 ? new Date(updatedMs).toLocaleString("zh-CN", { hour12: false }) : "—";
			return {
				auth: authText,
				credits: creditText,
				creditDetail,
				signin: signinText,
				signinDays,
				pool: poolText,
				accounts,
				models: `${models.length} 个${names.length > 0 ? ` · ${names.join(" / ")}` : ""}`,
				updated,
				note: doc?.hint || ""
			};
		};
		let latest = {
			auth: "加载中…",
			credits: "—",
			creditDetail: "",
			signin: "—",
			signinDays: "—",
			pool: "—",
			accounts: [],
			models: "—",
			updated: "—",
			note: ""
		};
		const load = async () => {
			try {
				latest = formatStatus(await buildStatus());
			} catch (error) {
				latest = {
					...latest,
					note: `读取失败：${error instanceof Error ? error.message : String(error)}`
				};
			}
			return latest;
		};
		void load();
		goCtx.dshGo.panel("minimax", {
			view: () => ({
				v: 1,
				type: "stack",
				title: "MiniMax",
				children: [
					{
						type: "keyValue",
						items: [
							{ label: "状态", value: { $: "data.auth" } },
							{ label: "积分", value: { $: "data.credits" } },
							{ label: "明细", value: { $: "data.creditDetail" } },
							{ label: "签到", value: { $: "data.signin" } },
							{ label: "进度", value: { $: "data.signinDays" } },
							{ label: "账号池", value: { $: "data.pool" } },
							{ label: "模型", value: { $: "data.models" } },
							{ label: "更新", value: { $: "data.updated" } }
						]
					},
					{ type: "list", items: { $: "data.accounts" } },
					{ type: "actions", items: [{ label: "刷新", action: "refresh" }] },
					{ type: "text", text: { $: "data.note" }, tone: "muted" }
				]
			}),
			data: (scope, emit) => {
				let stopped = false;
				emit(latest);
				void load().then((value) => {
					if (!stopped) emit(value);
				});
				const timer = setInterval(() => {
					void load().then((value) => {
						if (!stopped) emit(value);
					});
				}, 60000);
				timer.unref?.();
				return () => {
					stopped = true;
					clearInterval(timer);
				};
			},
			actions: {
				refresh: () => ({
					pending: { label: "刷新中", timeoutMs: 30000 },
					result: async () => {
						const value = await load();
						return { patch: value, toast: "已刷新" };
					}
				})
			}
		});
	});
}
/** Read a request body, up to a size that no card needs to exceed. */
async function readRequestBody(req) {
	let text = "";
	for await (const chunk of req) {
		text += typeof chunk === "string" ? chunk : chunk.toString("utf8");
		if (text.length > 65536) break;
	}
	return text;
}
//#endregion
export { DEFAULT_IMAGE_AREA, DEFAULT_IMAGE_ASPECT_RATIO, DEVICE_CODE_GRANT, DEVICE_CODE_PATH, EMPTY_USAGE, FALLBACK_MODELS, IMAGE_MODEL_SPECS, MEMBERSHIP_PATH, MINIMAXCODE_PROVIDER_ID, MINIMAX_ACTION_PATH, MINIMAX_AUTH_FILENAME, MINIMAX_DATA_DIR, MINIMAX_GATEWAYS, MINIMAX_IMAGES_DIRNAME, MINIMAX_OAUTH_CLIENT_ID, MINIMAX_REGIONS, MINIMAX_STATUS_PATH, MINIMAX_STREAM_IDLE_TIMEOUT_MS, MODEL_PRICES, MinimaxCatalog, MinimaxCredits, PLUGIN_CREDENTIAL_FILENAME, PLUGIN_STATE_FILENAME, REMAINS_PERCENT_PATH, RESET_CARD_LIST_PATH, SIGNIN_CLAIM_PATH, SIGNIN_CLAIM_RESULT, SIGNIN_CYCLE_DAYS, SIGNIN_DAY_STATUS, SIGNIN_PANEL_PATH, UsageMeter, apply, authPath, bearerToken, buildAuxiliaryReply, catalogUrl, chatBaseUrl, claimSignin, createMinimaxCodeAdapter, dataDir, daysRemaining, decodeClaims, deletePluginCredential, detectAuxiliaryPurpose, dshHome, ensureOAuthCredential, estimateCny, expiresInMs, expiryLevel, extractImagePrompt, fetchCreditSummary, fetchMembershipDocument, fetchRateLimitWindows, fetchResetCards, fetchSigninPanel, formatImageResponseMarkdown, inject, isImageGenerationModel, listImageModels, localDay, makePkce, materializeGeneratedImages, name, normalizeAspectRatio, normalizeImageArea, parseAuthDocument, parseCatalog, parseCreditSummary, parseImagePromptDirectives, parseOAuthDocument, parsePlanSummary, parseRateLimitWindows, parseResetCards, parseSigninClaim, parseSigninPanel, pluginCredentialPath, pluginStatePath, pollDeviceLogin, priceFor, readCredential, readDesktopAuthState, readOAuthCredential, readPluginCredential, readPluginState, refreshPluginCredential, resolveCanonicalImageModelId, resolveImageModelInfo, saveImageToLocalDir, startDeviceLogin, statusDocument, streamImageModelCall, stripInjectedBlocks, timezoneId, writePluginCredential, writePluginState };
