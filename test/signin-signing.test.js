/**
 * Daily check-in must be signed the way the desktop app signs it, and a claim
 * only counts once the server's cycle says the day is claimed.
 *
 * An unsigned claim is answered with a success-shaped body that credits
 * nothing; the plugin then remembered the day as claimed and never retried.
 * These tests pin the digest/query/header construction and the parse of a
 * response, against the values the 3.1.26 desktop build sends.
 */
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const src = await readFile(fileURLToPath(new URL("../lib/index.js", import.meta.url)), "utf8");

function slice(from, to) {
	const s = src.indexOf(from);
	expect(s, `missing start: ${from}`).toBeGreaterThan(0);
	const e = src.indexOf(to, s);
	expect(e, `missing end: ${to}`).toBeGreaterThan(s);
	return src.slice(s, e);
}

const regionCode = slice("const SIGNIN_CLAIM_PATH = ", "/** The day's key");
const hosts = { cn: "https://agent.minimax.cn", io: "https://agent.minimax.io", com: "https://agent.minimaxi.com" };
const fn = new Function(
	"_createHash",
	"MINIMAX_ACCOUNT_HOSTS",
	"URLSearchParams",
	"encodeURIComponent",
	"Date",
	["const createHash = _createHash;", regionCode, "return { signinDigest, signinQuery, signinHeaders, fetchSigninPanel, claimSignin, parseSigninPanel, parseSigninClaim, SIGNIN_DAY_STATUS };"].join("\n")
);

function api(nowMs) {
	if (nowMs === undefined) return fn(createHash, hosts, URLSearchParams, encodeURIComponent, Date);
	// Pin Date.now; keep Date callable as a constructor for new Date(time).
	class Pinned extends Date {
		constructor(...args) {
			super(...(args.length > 0 ? args : [nowMs]));
		}
		static now() {
			return nowMs;
		}
	}
	return fn(createHash, hosts, URLSearchParams, encodeURIComponent, Pinned);
}

describe("signin query", () => {
	it("pins unix to whole seconds and carries the desktop fields", () => {
		const { time, query } = api().signinQuery(1700000000123, "Asia/Shanghai", "cn");
		const params = new URLSearchParams(query);
		expect(time).toBe(1700000000000);
		expect(params.get("unix")).toBe("1700000000000");
		expect(params.get("timezone_id")).toBe("Asia/Shanghai");
		expect(params.get("region")).toBe("cn");
		expect(params.get("desktop_version")).toBe("3.1.26");
		expect(params.get("is_desktop")).toBe("1");
		expect(params.get("client")).toBe("desktop");
		expect(params.get("timezone_offset")).toMatch(/^-?\d+$/);
	});
});

describe("signin headers", () => {
	const credential = { token: "tok" };
	const path = "/minimax-cloud/api/v1/signin/claim";
	const query = "a=1&b=2";

	it("signs yy over the encoded path+query, the body, md5(time) and the suffix", () => {
		const time = 1700000000000;
		const body = JSON.stringify({});
		const { yy, "x-timestamp": ts, "x-signature": sig } = api().signinHeaders(credential, "cn", path, query, body, time);
		const md5 = (v) => createHash("md5").update(v).digest("hex");
		const expectedYy = md5(`${encodeURIComponent(`${path}?${query}`)}_${body}${md5(String(time))}ooui`);
		expect(yy).toBe(expectedYy);
		expect(ts).toBe("1700000000");
		expect(sig).toBe(md5(`${1700000000}I*7Cf%WZ#S&%1RlZJ&C2${body}`));
	});

	it("signs an empty body for GET with yy over {}", () => {
		const { yy, "x-signature": sig } = api().signinHeaders(credential, "cn", "/p", "x=1", undefined, 1700000000000);
		const md5 = (v) => createHash("md5").update(v).digest("hex");
		expect(yy).toBe(md5(`${encodeURIComponent("/p?x=1")}_{}${md5("1700000000000")}ooui`));
		expect(sig).toBe(md5("1700000000I*7Cf%WZ#S&%1RlZJ&C2"));
	});

	it("carries the desktop identity headers", () => {
		const h = api().signinHeaders(credential, "cn", "/p", "x=1", undefined, 1700000000000);
		expect(h.Authorization).toBe("Bearer tok");
		expect(h["content-type"]).toBe("application/json");
		expect(h.Origin).toBe("https://agent.minimax.cn");
		expect(h.Referer).toBe("https://agent.minimax.cn/");
		expect(h["User-Agent"]).toContain("MiniMax/3.1.26");
	});
});

describe("signed fetch", () => {
	const credential = { token: "tok" };
	const panelBody = {
		base_resp: { status_code: 0, status_msg: "success" },
		data: { scene: 1, days: [{ day_no: 1, points: 400, status: 2, is_today: true, bonus_points: 0 }] }
	};
	const claimBody = {
		base_resp: { status_code: 0 },
		data: {
			claim_id: "c1",
			claim_result: 1,
			day_no: 1,
			points: 400,
			expire_at_ms: 1702592000000,
			panel: { scene: 1, days: [{ day_no: 1, points: 400, status: 3, is_today: true, bonus_points: 0 }] }
		}
	};

	it("GET panel sends the signed query and no yy param", async () => {
		const seen = [];
		const fetchImpl = async (url, init) => {
			seen.push({ url, init });
			return { ok: true, status: 200, json: async () => panelBody };
		};
		const panel = await api(1700000000123).fetchSigninPanel(credential, "cn", fetchImpl, "Asia/Shanghai");
		expect(seen).toHaveLength(1);
		const u = new URL(seen[0].url);
		expect(u.pathname).toBe("/minimax-cloud/api/v1/signin/status");
		expect(u.searchParams.get("yy")).toBeNull();
		expect(u.searchParams.get("unix")).toBe("1700000000000");
		expect(seen[0].init.headers.yy).toMatch(/^[0-9a-f]{32}$/);
		expect(seen[0].init.headers["x-signature"]).toMatch(/^[0-9a-f]{32}$/);
		expect(panel.days[0].isToday).toBe(true);
	});

	it("POST claim signs the exact query it sends", async () => {
		const seen = [];
		const fetchImpl = async (url, init) => {
			seen.push({ url, init });
			return { ok: true, status: 200, json: async () => claimBody };
		};
		const claim = await api(1700000000123).claimSignin(credential, "cn", fetchImpl, "Asia/Shanghai");
		expect(claim.result).toBe(1);
		expect(claim.points).toBe(400);
		expect(claim.panel.days[0].status).toBe(3);
		expect(seen).toHaveLength(1);
		expect(seen[0].init.method).toBe("POST");
		const md5 = (v) => createHash("md5").update(v).digest("hex");
		const u = new URL(seen[0].url);
		const pathQuery = seen[0].init.url ?? u.pathname + u.search;
		const expectedYy = md5(`${encodeURIComponent(u.pathname + u.search)}_{}${md5("1700000000000")}ooui`);
		expect(seen[0].init.headers.yy).toBe(expectedYy);
		expect(seen[0].init.headers["x-signature"]).toBe(md5(`1700000000I*7Cf%WZ#S&%1RlZJ&C2{}`));
	});
});

describe("claim landing", () => {
	it("server cycle says claimable is authoritative over a stale local lastClaimDay", () => {
		// claimPoolAccount must not return early on a local match any more.
		const body = slice("const claimPoolAccount = async", "const refreshPoolAccountCredits");
		expect(body).not.toContain("lastClaimDay === localDay");
		expect(body).toContain("callWithRenewedCredential(account, state.credential, (credential) => claimSignin");
		expect(body).toContain("签到未到账，今日仍可领取");
		expect(body).toContain("afterToday.status !== SIGNIN_DAY_STATUS.claimed");
	});

	it("the sweep no longer trusts local lastClaimDay to skip", () => {
		const body = slice("const sweepPool = async", "/** Claim today's grant and remember that it happened. */");
		expect(body).not.toContain("account.lastClaimDay");
		expect(body).toContain("!isAvailable(account)");
	});
});
