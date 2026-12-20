import { beforeEach, describe, expect, it } from "vitest";
import { readFile } from "node:fs/promises";
import { isAvailable, normalizePool, cooldownFor } from "../lib/pool.js";

async function loadIsDead() {
	const source = await readFile(new URL("../lib/index.js", import.meta.url), "utf8");
	const start = source.indexOf("const isDeadRefreshGrant =");
	expect(start, "missing isDeadRefreshGrant").toBeGreaterThanOrEqual(0);
	const end = source.indexOf("\n", start);
	const line = source.slice(start, end).replace(/;\s*$/, "");
	return new Function(`${line}; return isDeadRefreshGrant;`)();
}

function bodyBetween(text, signature) {
	const start = text.indexOf(signature);
	expect(start, `missing ${signature}`).toBeGreaterThanOrEqual(0);
	const end = text.indexOf("\n\t};", start);
	expect(end, `unterminated ${signature}`).toBeGreaterThan(start);
	return text.slice(start, end);
}

describe("invalid_grant retires an account permanently", () => {
	it("recognises invalid_grant as final", async () => {
		const isDeadRefreshGrant = await loadIsDead();
		expect(isDeadRefreshGrant("续期失败: HTTP 400 invalid_grant: this refresh token can no longer be used")).toBe(true);
		expect(isDeadRefreshGrant("续期失败: HTTP 400")).toBe(false);
		expect(isDeadRefreshGrant("续期失败: HTTP 503")).toBe(false);
		expect(isDeadRefreshGrant(undefined)).toBe(false);
	});

	it("keeps a dead account out of rotation after its block time would have passed", () => {
		const pool = normalizePool({
			enabled: true,
			accounts: [{
				id: "acc_dead",
				label: "me2",
				credential: { accessToken: "at", refreshToken: "rt" },
				blockedReason: "credential-rejected",
				credentialDead: true
			}, {
				id: "acc_ok",
				label: "ok",
				credential: { accessToken: "at2", refreshToken: "rt2" }
			}]
		});
		const dead = pool.accounts.find((account) => account.id === "acc_dead");
		const ok = pool.accounts.find((account) => account.id === "acc_ok");
		expect(dead.credentialDead).toBe(true);
		expect(dead.blockedUntilMs).toBe(0);
		expect(isAvailable(dead, Date.now() + 365 * 24 * 3600 * 1000)).toBe(false);
		expect(isAvailable(ok)).toBe(true);
	});

	it("leaves ordinary timed blocks alone", () => {
		const now = 1_000_000;
		const cooldown = cooldownFor("credentials", now);
		expect(cooldown).toEqual({ untilMs: now + 300000, reason: "credential-rejected" });
	});
});

describe("lib/index.js wires the permanent mark", () => {
	let source;

	beforeEach(async () => {
		source = await readFile(new URL("../lib/index.js", import.meta.url), "utf8");
	});

	it("reads invalid_grant out of the token endpoint error body", () => {
		// The top-level helper ends with "\n}" rather than "\n\t};".
		const start = source.indexOf("async function refreshPluginCredential(credential, region, fetchImpl = fetch, now = Date.now()) {");
		expect(start).toBeGreaterThanOrEqual(0);
		const end = source.indexOf("\n}\n", start);
		const body = source.slice(start, end);
		expect(body).toContain("response.text()");
		expect(body).toContain("invalid_grant");
		expect(body).toContain("续期失败: HTTP ${response.status}${detail}");
		// The detail only carries the OAuth error code, never the token itself.
		expect(body).toContain("code === \"invalid_grant\"");
	});

	it("blockAccount records credentialDead and drops the retry deadline for invalid_grant", () => {
		const body = bodyBetween(source, "const blockAccount = (account, message) => {");
		expect(body).toContain("isDeadRefreshGrant(message)");
		expect(body).toContain("account.credentialDead = true;");
		expect(body).toContain("delete account.blockedUntilMs;");
	});

	it("ensureAccountCredential short-circuits a dead credential without a network call", () => {
		const body = bodyBetween(source, "const ensureAccountCredential = async (account, now = Date.now(), forceRefresh = false) => {");
		expect(body).toContain("if (account.credentialDead === true) return {");
		expect(body).toContain('state: "signed-out"');
		const deadCheck = body.indexOf("account.credentialDead === true");
		const refresh = body.indexOf("refreshPluginCredential(");
		expect(deadCheck).toBeGreaterThanOrEqual(0);
		expect(refresh).toBeGreaterThan(deadCheck);
	});

	it("a timed rotation hint never re-dates a dead account", () => {
		const body = bodyBetween(source, "const markAccountFailure = async (account, kind) => {");
		expect(body).toContain("if (account.credentialDead === true) delete account.blockedUntilMs;");
	});

	it("a dead pooled copy is not replayed through the own-credential path", () => {
		const body = bodyBetween(source, "const resolveGatewayCredential = async () => {");
		expect(body).toContain("findAccount(pool, own)?.credentialDead !== true");
	});

	it("a fresh sign-in clears the dead mark", () => {
		const loginPoll = source.slice(source.indexOf('case "login-poll": {'));
		expect(loginPoll).toContain("delete outcome.account.credentialDead;");
		const poolTest = source.slice(source.indexOf('case "poolTest": {'));
		expect(poolTest.slice(0, 2000)).toContain("delete account.credentialDead;");
	});

	it("unblockAccount lifts the dead mark along with the block", () => {
		const body = bodyBetween(source, "const unblockAccount = (account) => {");
		expect(body).toContain("delete account.credentialDead;");
	});
});
