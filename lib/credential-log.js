/**
 * A durable trace of every credential the plugin gives up on.
 *
 * The pool answers a refused credential by taking the account out of rotation
 * and saving the file, and the periodic sweep runs inside `catch {}` so a
 * failure mid-tick leaves nothing behind. The result is that "又一个号失效了"
 * arrives with no evidence: not which account, not what the authorization
 * server said, not when. The block on disk expires after minutes and is then
 * cleared by the next successful call, so it is a rotation hint, not a record.
 *
 * This module is that record. It is deliberately dependency-free (no DSH
 * imports, no network) so it can be exercised directly, and it never throws:
 * logging must not be able to fail a credential renewal, which is the one place
 * that must keep working while things are going wrong.
 *
 * @module dsh-minimax-connect/credential-log
 */
import { mkdir, open, rename, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";

/** File the trail is appended to, beside the host's other logs. */
export const CREDENTIAL_LOG_FILENAME = "minimax-credential.log";

/** Rotate once the trail grows past this, so it cannot grow without bound. */
export const CREDENTIAL_LOG_MAX_BYTES = 1e6;

export function dshHomeDir(env = process.env) {
	const explicit = env?.DSH_HOME;
	if (typeof explicit === "string" && explicit.length > 0) return explicit;
	return join(homedir(), ".dsh");
}

/** Where the trail lives: `<DSH_HOME>/logs/minimax-credential.log`. */
export function credentialLogPath(env = process.env) {
	return join(dshHomeDir(env), "logs", CREDENTIAL_LOG_FILENAME);
}

/** Anything this long is treated as a secret rather than as prose. */
const SECRET_RUN = /[A-Za-z0-9_\-.~+/=]{24,}/g;

/**
 * Strip credentials out of a string while keeping what it was about.
 *
 * The upstream quotes tokens back in its own error bodies, and this file is
 * meant to be pasted into an issue. Named token fields are removed first, then
 * any long opaque run; the surrounding wording — which is the whole value of
 * the record — is left alone.
 */
export function redactSecrets(text) {
	if (typeof text !== "string" || text.length === 0) return text;
	return text
		.replace(/("(?:access|refresh|id)_?token"\s*:\s*")[^"]*(")/gi, "$1<redacted>$2")
		.replace(/\b(access|refresh|id)_?token=([^&\s]+)/gi, "$1_token=<redacted>")
		.replace(/\bBearer\s+[A-Za-z0-9_\-.~+/=]+/g, "Bearer <redacted>")
		.replace(/\bmmo(at|rt)_[A-Za-z0-9_\-.~+/=]+/g, "<redacted>")
		.replace(/\beyJ[A-Za-z0-9_\-.~+/=]+/g, "<redacted>")
		.replace(SECRET_RUN, "<redacted>");
}

/** Secrets handed to the writer explicitly, so they can be scrubbed even when short. */
function secretValues(entry) {
	const credential = entry?.credential;
	if (credential === null || typeof credential !== "object") return [];
	return [credential.accessToken, credential.refreshToken, credential.token].filter(
		(value) => typeof value === "string" && value.length > 0
	);
}

function scrub(value, secrets) {
	if (typeof value !== "string") return value;
	let text = redactSecrets(value);
	for (const secret of secrets) text = text.split(secret).join("<redacted>");
	return text;
}

/**
 * Append one event to the trail.
 *
 * The entry is written as one JSON line so a later reader can filter by account
 * or by event without parsing a format. Failures are swallowed on purpose: this
 * is diagnostic output and must never be the reason a renewal fails.
 *
 * @param entry - `event`, `accountId`, and whichever of `label`, `region`,
 *   `reason`, `message`, `blockedUntilMs` the caller has.
 * @param env - The environment to resolve the log directory from.
 */
export async function appendCredentialEvent(entry, env = process.env) {
	try {
		const secrets = secretValues(entry);
		const record = {
			atMs: typeof entry?.atMs === "number" ? entry.atMs : Date.now(),
			...typeof entry?.event === "string" ? { event: entry.event } : {},
			...typeof entry?.accountId === "string" ? { accountId: entry.accountId } : {},
			...typeof entry?.label === "string" ? { label: entry.label } : {},
			...typeof entry?.region === "string" ? { region: entry.region } : {},
			...typeof entry?.reason === "string" ? { reason: scrub(entry.reason, secrets) } : {},
			...typeof entry?.message === "string" ? { message: scrub(entry.message, secrets) } : {},
			...typeof entry?.blockedUntilMs === "number" ? { blockedUntilMs: entry.blockedUntilMs } : {}
		};
		const path = credentialLogPath(env);
		await mkdir(join(dshHomeDir(env), "logs"), { recursive: true });
		await rotateIfNeeded(path);
		// `open` with a mode only applies it on creation, which is exactly when
		// the permission matters: an existing file keeps whatever it was made with.
		const handle = await open(path, "a", 384);
		try {
			await handle.write(`${JSON.stringify(record)}\n`);
		} finally {
			await handle.close();
		}
	} catch {
		// Diagnostics must never break the caller.
	}
}

/** Keep one previous generation, so a long-lived install stays readable. */
async function rotateIfNeeded(path) {
	try {
		const info = await stat(path);
		if (info.size < CREDENTIAL_LOG_MAX_BYTES) return;
		await rename(path, `${path}.1`);
	} catch {
		// Missing file, or a rename that lost a race: either way keep appending.
	}
}

/**
 * Append without awaiting, for callers that are synchronous by contract.
 *
 * `blockAccount` is one of those: it runs inside the refusal funnel, which is
 * synchronous by contract. Every event this records is a credential the plugin
 * gave up on, hence the name.
 */
export function logCredentialFailure(entry, env = process.env) {
	void appendCredentialEvent(entry, env);
}
