/**
 * The route handed to `PiAiAdapter` must carry every field the adapter's own
 * budget math reads.
 *
 * `dsh-llm-pi-ai` divides the per-request image budget by
 * `profile.requestImageBudgetCount`:
 *
 *   allocatedBytes = Math.floor(maxRequestImageBytes / requestImageBudgetCount / 4) * 3
 *   maxImageBytes  = Math.min(allocatedBytes, profile.maxImageBytes ?? ...)
 *
 * That divisor lives in `dsh-llm-pi-ai`, not in this repository, so a search
 * limited to this repository finds no consumer and the field looks dead. With
 * the field missing the division yields `NaN`, the guard `NaN < 1` is false, and
 * the `NaN` travels on until the attachment layer rejects it with
 * "Image request maxImageBytes must be a positive integer." — so every request
 * that carries an image fails, while text-only requests keep working.
 *
 * These tests keep the field, and keep the spread that puts it on the route.
 */
import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";

const source = await readFile(new URL("../lib/index.js", import.meta.url), "utf8");

/** Read the shipped `REQUEST_IMAGE_BUDGETS` object literal out of the bundle. */
function readBudgets(text) {
	const marker = "const REQUEST_IMAGE_BUDGETS = {";
	const start = text.indexOf(marker);
	expect(start, "REQUEST_IMAGE_BUDGETS must stay in lib/index.js").toBeGreaterThan(-1);
	let depth = 0;
	for (let i = text.indexOf("{", start); i < text.length; i++) {
		if (text[i] === "{") depth++;
		else if (text[i] === "}") {
			depth--;
			if (depth === 0) return new Function(`return ${text.slice(text.indexOf("{", start), i + 1)};`)();
		}
	}
	throw new Error("REQUEST_IMAGE_BUDGETS is not brace-balanced");
}

const budgets = readBudgets(source);

describe("REQUEST_IMAGE_BUDGETS", () => {
	it("carries the divisor the pi-ai budget math divides by", () => {
		expect(Number.isSafeInteger(budgets.requestImageBudgetCount)).toBe(true);
		expect(budgets.requestImageBudgetCount).toBeGreaterThan(0);
		expect(budgets.requestImageBudgetCount).toBe(20);
	});

	it("yields a positive integer image budget under the pi-ai formula", () => {
		const allocatedBytes = Math.floor((budgets.maxRequestImageBytes / budgets.requestImageBudgetCount / 4) * 3);
	const maxImageBytes = Math.min(allocatedBytes, budgets.requestImageMaxBytes);
	expect(Number.isSafeInteger(maxImageBytes)).toBe(true);
	expect(maxImageBytes).toBeGreaterThan(0);
	expect(maxImageBytes).toBe(786432);
});

	it("is spread into the route the adapter receives", () => {
		expect(source).toMatch(/\.\.\.REQUEST_IMAGE_BUDGETS/);
});
});
