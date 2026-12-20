/**
 * Multi-account storage for the MiniMax Code connection.
 *
 * The plugin keeps using one active credential slot file, exactly as it did
 * when it served a single account. This module only remembers the accounts the
 * person signed in with, so switching accounts is a slot swap and every other
 * code path stays untouched.
 */
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { randomBytes } from "node:crypto";
import { homedir } from "node:os";
import { dirname, join } from "node:path";

export const POOL_FILENAME = ".minimax-code-pool.json";

/** How long a rotated account stays out of rotation for a transient failure. */
export const ROTATION_COOLDOWN_MS = 18e5;

/**
 * How long a credential the server refused stays out of rotation.
 *
 * A refused credential is usually dead, but not always: the authorization
 * server rotates the refresh token, so a copy the desktop app has already
 * spent is answered exactly like a revoked one. Waiting before the account is
 * tried again lets the app win that race without the account being stuck until
 * someone presses a button, while a credential that really is gone fails the
 * same way every time it comes back.
 */
export const CREDENTIAL_RETRY_MS = 3e5;

export function dshHomeDir(env = process.env) {
	const explicit = env?.DSH_HOME;
	if (typeof explicit === "string" && explicit.length > 0) return explicit;
	return join(homedir(), ".dsh");
}

export function poolPath(env = process.env) {
	return join(dshHomeDir(env), POOL_FILENAME);
}

async function writePrivate(path, payload) {
	await mkdir(dirname(path), { recursive: true });
	const temporary = `${path}.tmp`;
	await writeFile(temporary, `${JSON.stringify(payload, null, 2)}\n`, { mode: 384 });
	await rename(temporary, path);
}

export function emptyPool() {
	return {
		schemaVersion: 1,
		enabled: false,
		currentId: void 0,
		accounts: []
	};
}

function normalizeCredential(record) {
	if (record === null || typeof record !== "object") return void 0;
	const accessToken = record.accessToken;
	if (typeof accessToken !== "string" || accessToken.length === 0) return void 0;
	const credential = {
		schemaVersion: 1,
		clientId: typeof record.clientId === "string" ? record.clientId : void 0,
		scopes: Array.isArray(record.scopes) ? record.scopes.filter((entry) => typeof entry === "string") : void 0,
		audience: typeof record.audience === "string" ? record.audience : void 0,
		accessToken
	};
	if (typeof record.refreshToken === "string" && record.refreshToken.length > 0) credential.refreshToken = record.refreshToken;
	if (typeof record.expiresAtMs === "number" && Number.isFinite(record.expiresAtMs)) credential.expiresAtMs = record.expiresAtMs;
	if (typeof record.obtainedAtMs === "number" && Number.isFinite(record.obtainedAtMs)) credential.obtainedAtMs = record.obtainedAtMs;
	return credential;
}

function normalizeAccount(record) {
	if (record === null || typeof record !== "object") return void 0;
	const id = record.id;
	if (typeof id !== "string" || id.length === 0) return void 0;
	const credential = normalizeCredential(record.credential);
	if (credential === void 0) return void 0;
	const account = {
		id,
		label: typeof record.label === "string" && record.label.length > 0 ? record.label : id,
		region: record.region === "io" || record.region === "com" ? record.region : "cn",
		credential,
		addedAtMs: typeof record.addedAtMs === "number" ? record.addedAtMs : Date.now()
	};
	if (typeof record.opGroupId === "string" && record.opGroupId.length > 0) account.opGroupId = record.opGroupId;
	if (typeof record.lastClaimDay === "string") account.lastClaimDay = record.lastClaimDay;
	if (typeof record.lastClaimAtMs === "number") account.lastClaimAtMs = record.lastClaimAtMs;
	if (typeof record.lastClaimPoints === "number") account.lastClaimPoints = record.lastClaimPoints;
	if (typeof record.cooldownUntilMs === "number") account.cooldownUntilMs = record.cooldownUntilMs;
	if (record.credentialDead === true) account.credentialDead = true;
	if (typeof record.blockedReason === "string" && record.blockedReason.length > 0) {
		account.blockedReason = record.blockedReason;
		// A record written before the block had an end is already past it, so the
		// account is tried once and re-blocked if the refusal still stands.
		account.blockedUntilMs = typeof record.blockedUntilMs === "number" ? record.blockedUntilMs : 0;
	}
	return account;
}

export function normalizePool(record) {
	const base = emptyPool();
	if (record === null || typeof record !== "object") return base;
	const accounts = Array.isArray(record.accounts) ? record.accounts.map(normalizeAccount).filter((entry) => entry !== void 0) : [];
	const seen = new Set();
	const unique = accounts.filter((account) => {
		if (seen.has(account.id)) return false;
		seen.add(account.id);
		return true;
	});
	const currentId = typeof record.currentId === "string" && unique.some((account) => account.id === record.currentId) ? record.currentId : unique[0]?.id;
	return {
		schemaVersion: 1,
		enabled: record.enabled === true,
		...currentId === void 0 ? {} : { currentId },
		accounts: unique
	};
}

export async function readPool(env = process.env) {
	let raw;
	try {
		raw = await readFile(poolPath(env), "utf8");
	} catch {
		return emptyPool();
	}
	try {
		return normalizePool(JSON.parse(raw));
	} catch {
		return emptyPool();
	}
}

export async function writePool(pool, env = process.env) {
	const normalized = normalizePool(pool);
	await writePrivate(poolPath(env), normalized);
	return normalized;
}

export function createAccountId() {
	return `acc_${randomBytes(4).toString("hex")}`;
}

export function accountById(pool, id) {
	if (id === void 0) return void 0;
	return pool.accounts.find((account) => account.id === id);
}

export function currentAccount(pool) {
	return accountById(pool, pool.currentId);
}

function sameCredential(left, right) {
	if (left.refreshToken !== void 0 && right.refreshToken !== void 0 && left.refreshToken === right.refreshToken) return true;
	return left.accessToken === right.accessToken;
}

export function findAccount(pool, credential) {
	return pool.accounts.find((account) => sameCredential(account.credential, credential));
}

/**
 * Add a credential to the pool, or refresh the one already known for it.
 *
 * `@returns` The account that now holds the credential, plus whether it is new.
 */
export function upsertAccount(pool, credential, options = {}) {
	const existing = findAccount(pool, credential) ?? accountById(pool, options.id);
	if (existing !== void 0) {
		existing.credential = credential;
		if (options.label !== void 0) existing.label = options.label;
		if (options.region !== void 0) existing.region = options.region;
		if (options.opGroupId !== void 0) existing.opGroupId = options.opGroupId;
		return { pool, account: existing, created: false };
	}
	const account = {
		id: options.id ?? createAccountId(),
		label: options.label ?? `账号 ${pool.accounts.length + 1}`,
		region: options.region ?? "cn",
		credential,
		addedAtMs: Date.now()
	};
	if (options.opGroupId !== void 0) account.opGroupId = options.opGroupId;
	pool.accounts.push(account);
	if (pool.currentId === void 0) pool.currentId = account.id;
	return { pool, account, created: true };
}

export function removeAccount(pool, id) {
	const index = pool.accounts.findIndex((account) => account.id === id);
	if (index < 0) return pool;
	pool.accounts.splice(index, 1);
	if (pool.currentId === id) pool.currentId = pool.accounts[0]?.id;
	return pool;
}

export function isAvailable(account, now = Date.now()) {
	if (!isBlockLifted(account, now)) return false;
	if (account.cooldownUntilMs === void 0) return true;
	return account.cooldownUntilMs <= now;
}

/**
 * Whether a refused credential may be tried again.
 *
 * A block always carries the moment it ends, so a refusal never has to be
 * cleared by hand: the account simply rejoins the rotation once the wait is
 * over, and is blocked again if the upstream still refuses it.
 */
function isBlockLifted(account, now) {
	// A credential the authorization server has declared dead (invalid_grant)
	// never heals on its own: waiting cannot bring a revoked refresh token back.
	if (account.credentialDead === true) return false;
	if (account.blockedReason === void 0) return true;
	return account.blockedUntilMs !== void 0 && account.blockedUntilMs <= now;
}

/**
 * Order accounts the way the pool prefers to spend them.
 *
 * Available accounts first, then the credits that expire soonest, then the
 * biggest balance, then the credential that lasts longest. The id is the final
 * tiebreaker so two calls with the same inputs pick the same account.
 */
export function orderAccounts(accounts, options = {}) {
	const now = options.now ?? Date.now();
	const creditOf = options.creditOf;
	const rank = (account) => {
		const credits = creditOf?.(account.id);
		const expiringSoonMs = credits?.expiringSoonMs ?? Number.MAX_SAFE_INTEGER;
		const total = credits?.total ?? -1;
		const expiresAtMs = account.credential.expiresAtMs ?? Number.MAX_SAFE_INTEGER;
		return { expiringSoonMs, total, expiresAtMs };
	};
	return [...accounts].filter((account) => options.includeUnavailable === true || isAvailable(account, now)).sort((left, right) => {
		const a = rank(left);
		const b = rank(right);
		const availability = Number(isAvailable(left, now)) === Number(isAvailable(right, now)) ? 0 : isAvailable(left, now) ? -1 : 1;
		if (availability !== 0) return availability;
		if (a.expiringSoonMs !== b.expiringSoonMs) return a.expiringSoonMs - b.expiringSoonMs;
		if (a.total !== b.total) return b.total - a.total;
		if (a.expiresAtMs !== b.expiresAtMs) return b.expiresAtMs - a.expiresAtMs;
		return left.id < right.id ? -1 : left.id > right.id ? 1 : 0;
	});
}

/**
 * Whether a failed request should be answered by another account.
 *
 * A rejected request body fails the same way everywhere, so it never rotates.
 * Everything else (rate limit, exhausted credits, refused credential, gateway
 * failure) is a property of the account and is worth one retry elsewhere.
 */
export function shouldRotate(kind, status) {
	if (kind === "parameters") return false;
	if (kind === "upstream") return status === void 0 || status >= 500 || status === 408;
	return kind === "rate-limited" || kind === "subscription" || kind === "quota" || kind === "credentials";
}

export function cooldownFor(kind, now = Date.now()) {
	if (!shouldRotate(kind)) return void 0;
	if (kind === "credentials") return { untilMs: now + CREDENTIAL_RETRY_MS, reason: "credential-rejected" };
	return { untilMs: now + ROTATION_COOLDOWN_MS, reason: kind };
}
