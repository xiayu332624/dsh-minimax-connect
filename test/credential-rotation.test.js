/**
 * One exchange per refresh token, no matter how many callers ask at once.
 *
 * The authorization server rotates the refresh token on every exchange, and it
 * refuses a token that was already spent. So two callers sending the same token
 * together is not two renewals: the first one rotates the credential and the
 * second one is answered with `400`/`401` for a token that is perfectly valid —
 * it simply is not the newest one any more.
 *
 * Upstream cannot tell "spent a moment ago" from "revoked", and neither can the
 * plugin's refusal counter, so the second caller was treated as proof that the
 * account had been signed out and revoked it. That is the account that goes bad
 * every so often, with nothing in any log to say why.
 *
 * The fix is to make every path that renews go through one gate keyed by the
 * refresh token itself: callers holding the same token share one exchange, and a
 * caller holding a newer token is never blocked behind an older one. A refusal
 * for a token that has since been replaced is a leftover of that race, not a
 * revocation, so it is replayed once with the newest token instead of counting
 * against the account.
 */
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { createRefreshGate, isStaleRefusal, refreshKey } from "../lib/credential-rotation.js";

/** Resolve on the next macrotask, so two calls are genuinely in flight at once. */
const defer = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("refreshKey", () => {
	it("keys on the refresh token that is about to be spent", () => {
		expect(refreshKey({ refreshToken: "mmort_a" })).toBe("mmort_a");
	});

	it("has no key when there is nothing to spend", () => {
		expect(refreshKey({})).toBeUndefined();
		expect(refreshKey({ refreshToken: "" })).toBeUndefined();
		expect(refreshKey(undefined)).toBeUndefined();
	});
});

describe("createRefreshGate", () => {
	it("runs one exchange for every caller holding the same token", async () => {
		const gate = createRefreshGate();
		let calls = 0;
		const task = async () => {
			calls += 1;
			await defer();
			return "rotated";
		};
		const [first, second] = await Promise.all([gate.run("mmort_a", task), gate.run("mmort_a", task)]);
		expect(calls).toBe(1);
		expect(first).toBe("rotated");
		expect(second).toBe("rotated");
	});

	it("lets a later call run again once the exchange has settled", async () => {
		const gate = createRefreshGate();
		let calls = 0;
		const task = async () => {
			calls += 1;
			return calls;
		};
		expect(await gate.run("mmort_a", task)).toBe(1);
		expect(await gate.run("mmort_a", task)).toBe(2);
	});

	it("keeps different tokens independent", async () => {
		const gate = createRefreshGate();
		let calls = 0;
		const task = async () => {
			calls += 1;
			await defer();
			return calls;
		};
		await Promise.all([gate.run("mmort_a", task), gate.run("mmort_b", task)]);
		expect(calls).toBe(2);
	});

	it("shares a failure with every caller, then frees the slot", async () => {
		const gate = createRefreshGate();
		let calls = 0;
		const failing = async () => {
			calls += 1;
			await defer();
			throw new Error("续期失败: HTTP 401");
		};
		const settled = await Promise.allSettled([gate.run("mmort_a", failing), gate.run("mmort_a", failing)]);
		expect(calls).toBe(1);
		expect(settled[0].status).toBe("rejected");
		expect(settled[1].status).toBe("rejected");
		// The token is still whatever it was, so a fresh attempt must be allowed:
		// once the newest token appears the account has to be able to renew.
		expect(await gate.run("mmort_a", async () => "retried")).toBe("retried");
	});

	it("does not deduplicate when there is no token to spend", async () => {
		const gate = createRefreshGate();
		let calls = 0;
		const task = async () => {
			calls += 1;
			await defer();
			return calls;
		};
		await Promise.all([gate.run(undefined, task), gate.run(undefined, task)]);
		expect(calls).toBe(2);
	});
});

describe("isStaleRefusal", () => {
	it("treats a refusal as leftover of the race when the token was replaced", () => {
		expect(isStaleRefusal("mmort_old", "mmort_new")).toBe(true);
	});

	it("treats a refusal as real when the token we sent is still the newest", () => {
		expect(isStaleRefusal("mmort_old", "mmort_old")).toBe(false);
	});

	it("does not invent a newer token", () => {
		expect(isStaleRefusal("mmort_old", undefined)).toBe(false);
		expect(isStaleRefusal("mmort_old", "")).toBe(false);
		expect(isStaleRefusal(undefined, "mmort_new")).toBe(false);
	});
});

describe("the renewal paths in lib/index.js", () => {
	let source;
	let client;

	beforeEach(async () => {
		source = await readFile(new URL("../lib/index.js", import.meta.url), "utf8");
		client = await readFile(new URL("../lib/client.js", import.meta.url), "utf8");
	});

	/** The source between a signature and the closer that ends its body. */
	function functionBody(text, signature) {
		const start = text.indexOf(signature);
		expect(start, `missing ${signature}`).toBeGreaterThanOrEqual(0);
		const end = text.indexOf("\n\t};", start);
		expect(end, `unterminated ${signature}`).toBeGreaterThan(start);
		return text.slice(start, end);
	}

	it("imports the shared gate", () => {
		expect(source).toContain('from "./credential-rotation.js"');
		expect(source).toContain("createRefreshGate");
	});

	it("builds the gate instead of an ad hoc map", () => {
		expect(source).toContain("const credentialRefreshes = createRefreshGate();");
		expect(source).not.toContain("const credentialRefreshes = new Map();");
	});

	it("sends the pooled renewal through the gate", () => {
		const body = functionBody(source, "const ensureAccountCredential = async (account, now = Date.now(), forceRefresh = false) => {");
		expect(body).toContain("credentialRefreshes.run(");
		expect(body).toContain("refreshKey(credential)");
	});

	it("sends both own-credential renewals through one helper", () => {
		const helper = functionBody(source, "const renewOwnCredential = async (credential, now = Date.now()) => {");
		expect(helper).toContain("credentialRefreshes.run(");
		expect(helper).toContain("isStaleRefusal(");
		expect(helper).toContain("readPluginCredential()");
		// Both own paths call the helper, and neither refreshes on its own.
		const gateway = functionBody(source, "const resolveGatewayCredential = async () => {");
		expect(gateway).toContain("renewOwnCredential(own)");
		expect(gateway).not.toContain("refreshPluginCredential(own");
		const account = functionBody(source, "const resolveAccountCredential = async (now = Date.now()) => {");
		expect(account).toContain("renewOwnCredential(own, now)");
		expect(account).not.toContain("refreshPluginCredential(own");
	});

	it("replays a stale refusal instead of counting it against the account", () => {
		const helper = functionBody(source, "const renewOwnCredential = async (credential, now = Date.now()) => {");
		expect(helper).toContain("isRefreshRefused(message)");
		expect(helper).toContain("throw error");
	});

	it("ignores a pooled refusal whose token was rotated while it waited", () => {
		// The gate is keyed by token, so a caller that queued behind a finished
		// exchange still holds the spent token and would be refused for it. The
		// account is healthy as long as the pool now carries a different token.
		const body = functionBody(source, "const ensureAccountCredential = async (account, now = Date.now(), forceRefresh = false) => {");
		expect(body).toContain("isStaleRefusal(");
		expect(body).toContain("account.credential");
		expect(body).toContain("unblockAccount(account)");
	});
});
