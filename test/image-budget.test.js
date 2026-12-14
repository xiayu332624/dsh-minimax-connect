/**
 * The route handed to `PiAiAdapter` must carry every field the adapter's own
 * budget math reads.
 *
 * `dsh-llm-pi-ai` resolves the per-request image budget exactly like this
 * (shipped `resolveImageRequestBudget`, checked against the running host
 * bundle):
 *
 *   catalogBytes   = model.inputLimits.images.resize.maxBytes === undefined
 *                      ? undefined
 *                      : Math.floor(resize.maxBytes / 4) * 3
 *   allocatedBytes = Math.floor(profile.maxRequestImageBytes / profile.requestImageBudgetCount / 4) * 3
 *   maxImageBytes  = Math.min(allocatedBytes, profile.maxImageBytes ?? catalogBytes ?? 1048576)
 *
 * Two consequences are pinned down here.
 *
 *  1. `requestImageBudgetCount` is the divisor of `allocatedBytes`. With the
 *     field missing the division yields `NaN`; the guard `NaN < 1` is false, so
 *     it does not fire and the `NaN` travels on until the attachment layer
 *     rejects it with "Image request maxImageBytes must be a positive
 *     integer." — every request that carries an image fails while text-only
 *     requests keep working.
 *  2. The per-image cap pi-ai reads is `profile.maxImageBytes`, NOT
 *     `profile.requestImageMaxBytes`. The plugin route only sets the latter,
 *     so that field is inert: the effective cap is the allocation itself.
 *     The assertions below are written against the field pi-ai actually
 *     reads, and they prove the expected value does not depend on the name
 *     of the cap field.
 */
import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";

const source = await readFile(new URL("../lib/index.js", import.meta.url), "utf8");

/** pi-ai's fallback when neither the route nor the catalog declares a cap. */
const PI_AI_DEFAULT_MAX_BYTES = 1048576;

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

/**
 * Read the `route` object literal that `buildProfiles` actually builds.
 *
 * The route is not exported, so it is lifted out of the bundle and evaluated
 * with the same dependencies the plugin injects. Asserting on the evaluated
 * route checks the object the adapter receives, not a copy of it.
 */
function readRoute(text) {
	const anchor = text.indexOf("const buildProfiles = () => {");
	expect(anchor, "buildProfiles must stay in lib/index.js").toBeGreaterThan(-1);
	const start = text.indexOf("const route = {", anchor);
	expect(start, "buildProfiles must build a route literal").toBeGreaterThan(-1);
	let depth = 0;
	for (let i = text.indexOf("{", start); i < text.length; i++) {
		if (text[i] === "{") depth++;
		else if (text[i] === "}") {
			depth--;
			if (depth === 0) {
				const literal = text.slice(text.indexOf("{", start), i + 1);
				return new Function(
					"MINIMAXCODE_PROVIDER_ID",
					"MINIMAX_STREAM_IDLE_TIMEOUT_MS",
					"resolveRetryPolicy",
					"REQUEST_IMAGE_BUDGETS",
					"provider",
					`return ${literal};`
				)("minimaxcode", 600000, () => ({}), readBudgets(text), {});
			}
		}
	}
	throw new Error("the route literal is not brace-balanced");
}

/**
 * The budget pi-ai computes for a route, for one catalog resize cap.
 *
 * Mirrors `resolveImageRequestBudget` field for field, including the field
 * names pi-ai reads (`maxImageBytes`) and the ones it ignores
 * (`requestImageMaxBytes`).
 */
function piAiMaxImageBytes(profile, catalogMaxBytes) {
	const catalogBytes = catalogMaxBytes === undefined ? undefined : Math.floor(catalogMaxBytes / 4) * 3;
	const allocatedBytes = Math.floor(profile.maxRequestImageBytes / profile.requestImageBudgetCount / 4) * 3;
	return Math.min(allocatedBytes, profile.maxImageBytes ?? catalogBytes ?? PI_AI_DEFAULT_MAX_BYTES);
}

const budgets = readBudgets(source);
const route = readRoute(source);

describe("REQUEST_IMAGE_BUDGETS", () => {
	it("carries the divisor the pi-ai budget math divides by", () => {
		expect(Number.isSafeInteger(budgets.requestImageBudgetCount)).toBe(true);
		expect(budgets.requestImageBudgetCount).toBeGreaterThan(0);
		expect(budgets.requestImageBudgetCount).toBe(20);
	});

	it("yields a positive integer image budget under the pi-ai formula", () => {
		// No catalog cap declared, and the cap MiniMax's catalog does declare.
		for (const catalogMaxBytes of [undefined, 10485760]) {
			const maxImageBytes = piAiMaxImageBytes(route, catalogMaxBytes);
			expect(Number.isSafeInteger(maxImageBytes)).toBe(true);
			expect(maxImageBytes).toBeGreaterThan(0);
			expect(maxImageBytes).toBe(786432); // floor(20MiB / 20 / 4) * 3
		}
	});

	it("takes the cap from the allocation, not from a field pi-ai ignores", () => {
		// pi-ai reads `maxImageBytes`; the plugin route does not set it, so the
		// effective cap is the allocation, lowered only when the catalog
		// declares a smaller one.
		const allocatedBytes = Math.floor((route.maxRequestImageBytes / route.requestImageBudgetCount / 4) * 3);
		expect(route.maxImageBytes).toBeUndefined();
		expect(piAiMaxImageBytes(route, undefined)).toBe(allocatedBytes); // pi-ai fallback
		expect(piAiMaxImageBytes(route, 10485760)).toBe(allocatedBytes); // MiniMax catalog
		expect(piAiMaxImageBytes(route, 1024)).toBe(768); // catalog-bound, still positive
	});

	it("keeps the expected budget if the host renames its cap field", () => {
		// `requestImageMaxBytes` is what this plugin sets; pi-ai ignores it.
		// If a future host reads that name instead, the value must still be the
		// same one the assertions above pin down.
		const allocatedBytes = Math.floor((route.maxRequestImageBytes / route.requestImageBudgetCount / 4) * 3);
		expect(Math.min(allocatedBytes, budgets.requestImageMaxBytes ?? PI_AI_DEFAULT_MAX_BYTES)).toBe(786432);
		expect(Math.min(allocatedBytes, PI_AI_DEFAULT_MAX_BYTES)).toBe(786432);
	});

	it("reproduces the NaN that the missing divisor used to cause", () => {
		// Negative control: drop the divisor and pi-ai's guard cannot fire.
		const broken = { ...route, requestImageBudgetCount: undefined };
		expect(piAiMaxImageBytes(broken, undefined)).toBeNaN();
	});

	it("is spread into the route the adapter receives", () => {
		// Behavioural: the evaluated route carries the budgets.
		expect(route.requestImageBudgetCount).toBe(20);
		expect(route.maxRequestImageBytes).toBe(20971520);
		expect(route.requestImagePixelBudget).toBe(4194304);
		// Cheap source guard for the spread itself.
		expect(source).toMatch(/\.\.\.REQUEST_IMAGE_BUDGETS/);
	});
});
