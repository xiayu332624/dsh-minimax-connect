/**
 * Patch C — a credential that dies must leave a trace on disk.
 *
 * Today the plugin answers a refused credential with a silent `blockAccount`
 * and a 15-minute tick wrapped in `catch {}`: the account disappears from
 * rotation and nothing records which account it was, what the authorization
 * server said, or when. Every "又一个号失效了" costs a manual investigation
 * because the evidence was never written.
 *
 * These tests pin the contract of the log module, then guard the call sites in
 * `lib/index.js` (a build artifact with no `src/`, so the failure branches live
 * inside a closure and cannot be reached from a unit test).
 */
import { mkdtemp, readFile, rm, writeFile, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
	CREDENTIAL_LOG_FILENAME,
	CREDENTIAL_LOG_MAX_BYTES,
	appendCredentialEvent,
	credentialLogPath,
	redactSecrets
} from "../lib/credential-log.js";

/**
 * The body of one top-level function in the build artifact.
 *
 * `lib/` is generated and has no sourcemap back to a `src/`, so these guards
 * read the emitted text directly. Slicing to the first following `const` would
 * stop at the function's own first declaration (a nested `const account = …`),
 * which is why the end marker is the closing line of a two-tab body.
 */
function functionBody(source, signature) {
	const start = source.indexOf(signature);
	expect(start).toBeGreaterThan(0);
	const end = source.indexOf("\n\t};", start);
	expect(end).toBeGreaterThan(start);
	return source.slice(start, end);
}

let home;

beforeEach(async () => {
	home = await mkdtemp(join(tmpdir(), "minimax-credential-log-"));
});

afterEach(async () => {
	await rm(home, { recursive: true, force: true });
});

const env = () => ({ DSH_HOME: home });

describe("credentialLogPath", () => {
	it("writes beside the other DSH logs, under DSH_HOME/logs", () => {
		expect(CREDENTIAL_LOG_FILENAME).toBe("minimax-credential.log");
		expect(credentialLogPath(env())).toBe(join(home, "logs", "minimax-credential.log"));
	});
});

describe("appendCredentialEvent", () => {
	it("records the account, the reason and the upstream wording verbatim", async () => {
		await appendCredentialEvent({
			event: "credential-refused",
			accountId: "acc_bea1402e",
			label: "17602177130",
			region: "cn",
			reason: "credential-rejected",
			message: "续期失败: HTTP 401",
			blockedUntilMs: 1797211805394
		}, env());

		const lines = (await readFile(credentialLogPath(env()), "utf8")).trim().split("\n");
		expect(lines).toHaveLength(1);
		const entry = JSON.parse(lines[0]);
		expect(entry).toMatchObject({
			event: "credential-refused",
			accountId: "acc_bea1402e",
			label: "17602177130",
			region: "cn",
			reason: "credential-rejected",
			message: "续期失败: HTTP 401",
			blockedUntilMs: 1797211805394
		});
		expect(typeof entry.atMs).toBe("number");
		expect(Number.isFinite(entry.atMs)).toBe(true);
	});

	it("appends instead of replacing, so a sequence of failures survives", async () => {
		await appendCredentialEvent({ event: "credential-refused", accountId: "a" }, env());
		await appendCredentialEvent({ event: "credential-refused", accountId: "b" }, env());
		const lines = (await readFile(credentialLogPath(env()), "utf8")).trim().split("\n");
		expect(lines.map((line) => JSON.parse(line).accountId)).toEqual(["a", "b"]);
	});

	it("creates the log directory when it does not exist yet", async () => {
		await expect(stat(join(home, "logs"))).rejects.toThrow();
		await appendCredentialEvent({ event: "credential-refused", accountId: "a" }, env());
		await expect(stat(join(home, "logs"))).resolves.toBeDefined();
	});

	it("rotates to .log.1 once the trail is too long, and keeps appending", async () => {
		await appendCredentialEvent({ event: "credential-refused", accountId: "old" }, env());
		const path = credentialLogPath(env());
		// Grow past the cap without going through the writer, so the next append
		// is the one that has to notice.
		const padding = "x".repeat(CREDENTIAL_LOG_MAX_BYTES + 10);
		await writeFile(path, `${JSON.stringify({ event: "filler", padding })}\n`, "utf8");
		await appendCredentialEvent({ event: "credential-refused", accountId: "new" }, env());

		const rotated = await readFile(`${path}.1`, "utf8");
		expect(rotated).toContain('"filler"');
		const current = await readFile(path, "utf8");
		expect(current.trim().split("\n")).toHaveLength(1);
		expect(JSON.parse(current.trim()).accountId).toBe("new");
		// The replacement file starts short again, which is the point of rotating.
		expect((await stat(path)).size).toBeLessThan(CREDENTIAL_LOG_MAX_BYTES);
	});

	it("never writes a token, even when the upstream quotes one back", async () => {
		const access = "eyJhbGciOiJSUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.c2lnbmF0dXJlLWhlcmU";
		const refresh = "refresh-0123456789abcdef0123456789abcdef";
		await appendCredentialEvent({
			event: "credential-refused",
			accountId: "acc_ae8a2f1b",
			message: `{"error":"invalid_grant","refresh_token":"${refresh}","access_token":"${access}"}`,
			credential: { accessToken: access, refreshToken: refresh }
		}, env());

		const raw = await readFile(credentialLogPath(env()), "utf8");
		expect(raw).not.toContain(access);
		expect(raw).not.toContain(refresh);
		// The diagnosis still has to survive redaction.
		expect(raw).toContain("invalid_grant");
	});

	it("a credential printed on its own is redacted too", () => {
		const token = "eyJhbGciOiJSUzI1NiJ9.eyJzdWIiOiJ4In0.c2ln";
		expect(redactSecrets(token)).not.toContain(token);
		expect(redactSecrets("HTTP 401 head=Bearer abcdefghijklmnopqrstuvwxyz0")).toContain("HTTP 401");
		expect(redactSecrets("没有可用于续期的 refresh token")).toBe("没有可用于续期的 refresh token");
	});

	it("never throws when the log cannot be written, so logging cannot fail a refresh", async () => {
		// A file where the log directory should be: mkdir and append both fail.
		await writeFile(join(home, "logs"), "not a directory", "utf8");
		await expect(appendCredentialEvent({ event: "credential-refused", accountId: "a" }, env())).resolves.toBeUndefined();
	});
});

describe("call sites in lib/index.js", () => {
	let source;

	beforeEach(async () => {
		source = await readFile(new URL("../lib/index.js", import.meta.url), "utf8");
	});

	it("imports the log module", () => {
		expect(source).toMatch(/from "\.\/credential-log\.js"/);
	});

	it("logs a refusal before an account is taken out of rotation", () => {
		// blockAccount is the single funnel every refusal goes through; it must
		// log, otherwise the mark on disk is the only trace and it expires.
		const body = source.slice(source.indexOf("const blockAccount = (account"));
		const end = body.indexOf("const unblockAccount");
		expect(end).toBeGreaterThan(0);
		expect(body.slice(0, end)).toMatch(/logCredentialFailure\(|appendCredentialEvent\(/);
	});

	it("records the upstream wording with a refusal, not just a constant reason", () => {
		// `reason` is always the literal "credential-rejected", so on its own the
		// refusal line cannot say what the server objected to. The message the
		// caller already holds is the only part of the record that can.
		const body = functionBody(source, "const blockAccount = (account, message)");
		expect(body).toMatch(/\.\.\.message === void 0 \? \{\} : \{ message \}/);
		// And every refusal funnel passes one through, so the field is not dead.
		expect(source).not.toMatch(/(?<!un)blockAccount\(account\);/);
	});

	it("logs a revocation, which is the point of no return for an account", () => {
		// Awaited, not fire-and-forget: the pool file is rewritten on the next
		// line and a late append would race the process going quiet.
		const body = functionBody(source, "const revokePluginCredential = async (message)");
		expect(body).toMatch(/await appendCredentialEvent\(/);
		// The real upstream wording wins over the canned fallback when present.
		expect(body).toMatch(/message: message \?\? /);
	});

	it("logs a renewal whose outcome is unknown, which today leaves no mark at all", () => {
		// ensureAccountCredential's catch distinguishes a refusal from a renewal
		// that failed for another reason (5xx, timeout, offline). The second kind
		// keeps the old token and blocks nothing, so it is the branch that
		// silently poisons an account: it must be logged.
		const start = source.indexOf("const ensureAccountCredential = async");
		const body = source.slice(start, source.indexOf("credentialRefreshes.set", start));
		expect(body).toMatch(/state: "expired"/);
		expect(body).toMatch(/logCredentialFailure\(|appendCredentialEvent\(/);
	});
});
