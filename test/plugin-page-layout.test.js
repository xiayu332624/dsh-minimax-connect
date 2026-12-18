/**
 * The page shows the balance and the check-in cycle side by side.
 *
 * The plan column used to stand in the second column of the first row, and the
 * week-long check-in strip sat under both columns. The strip reads better
 * beside the balance — it is one account's two readings — and the plan column
 * only ever said "no rate-limit windows" for an account without a plan, so it
 * is gone from the page. The plan itself still lives in the pill's detail.
 */
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const src = await readFile(fileURLToPath(new URL("../lib/client.js", import.meta.url)), "utf8");

function slice(from, to) {
	const start = src.indexOf(from);
	expect(start, `missing start: ${from}`).toBeGreaterThan(0);
	const end = src.indexOf(to, start);
	expect(end, `missing end: ${to}`).toBeGreaterThan(start);
	return src.slice(start, end);
}

const page = slice("function PluginPage(props) {", "const wrapStyle = {");
const signinBlock = slice("function signinBlock(t, signin, refresh", "function PoolBlock");

describe("the page's first row", () => {
	it("no longer renders a plan column", () => {
		expect(page).not.toContain("data-minimax-rate-limit");
		expect(page).not.toContain("t('planTitle')");
		expect(page).not.toContain("rateLimitFallback");
	});

	it("puts the check-in cycle in the second column, beside the balance", () => {
		const balance = page.indexOf("expiryRows(t, credits_).slice(0, 1)");
		const signin = page.indexOf("signinBlock(t, signin, refresh");
		expect(balance).toBeGreaterThan(0);
		expect(signin).toBeGreaterThan(balance);
		// The strip is a child of the same flex row as the balance: the call
		// closes the flex row and the balance card behind it, so it sits beside
		// the balance rather than under it.
		expect(page).toContain("signinBlock(t, signin, refresh, { flex: '1 1 240px' })))");
	});

	it("renders the check-in strip once", () => {
		expect(page.split("signinBlock(t, signin, refresh").length - 1).toBe(1);
	});
});

describe("the check-in block", () => {
	it("takes the style the page hands it", () => {
		expect(signinBlock).toContain("style: { ...signinColumnStyle, ...style }");
		expect(signinBlock).toContain("'data-minimax-signin': true");
	});

	it("keeps its own column look without the hairline it used to sit under", () => {
		expect(src).toContain("const signinColumnStyle = { display: 'flex', flexDirection: 'column', gap: '3px' }");
		expect(src).not.toContain("signinInnerStyle");
	});
});
