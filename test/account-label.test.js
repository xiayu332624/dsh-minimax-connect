/**
 * A pool label that is a phone number must not be readable while it is on screen.
 *
 * The person running the pool identified each account by the number they signed
 * in with, and typed that number into the label so they could tell the accounts
 * apart. The number is the account: it is what the sign-in SMS goes to. So the
 * stored value stays exactly what was typed (renaming must round-trip), and only
 * the rendering is masked.
 *
 * The upstream carries no phone number at all — every user-info endpoint answers
 * 404 — so the label is the only place this can come from, and a label that is
 * not a phone number must come through untouched.
 */
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { maskPhoneLabel, MASKED_PHONE_LENGTH } from "../lib/account-label.js";

describe("maskPhoneLabel", () => {
	it("keeps the first three and last four digits of a mainland number", () => {
		expect(maskPhoneLabel("17602177130")).toBe("176****7130");
		expect(maskPhoneLabel("13800138000")).toBe("138****8000");
	});

	it("masks exactly four digits, so the mask cannot leak the middle", () => {
		expect(MASKED_PHONE_LENGTH).toBe(4);
		expect(maskPhoneLabel("17602177130")).not.toContain("0217");
	});

	it("leaves a label that is not a phone number alone", () => {
		expect(maskPhoneLabel("me2")).toBe("me2");
		expect(maskPhoneLabel("lm")).toBe("lm");
		expect(maskPhoneLabel("账号 4")).toBe("账号 4");
		expect(maskPhoneLabel("")).toBe("");
	});

	it("leaves lookalikes alone rather than masking the wrong thing", () => {
		// Wrong length, wrong prefix, or not digits at all.
		expect(maskPhoneLabel("1760217713")).toBe("1760217713");
		expect(maskPhoneLabel("176021771300")).toBe("176021771300");
		expect(maskPhoneLabel("27602177130")).toBe("27602177130");
		expect(maskPhoneLabel("1760217713a")).toBe("1760217713a");
		expect(maskPhoneLabel("176 0217 7130")).toBe("176 0217 7130");
	});

	it("leaves a number with a country code alone, rather than guessing its shape", () => {
		// A 13- or 14-character label is not the stored form the sign-in writes;
		// masking it would be guessing at a string the person typed by hand.
		expect(maskPhoneLabel("+8617602177130")).toBe("+8617602177130");
		expect(maskPhoneLabel("8617602177130")).toBe("8617602177130");
	});

	it("survives a non-string, so a malformed pool cannot break the card", () => {
		expect(maskPhoneLabel(undefined)).toBe(undefined);
		expect(maskPhoneLabel(null)).toBe(null);
		expect(maskPhoneLabel(42)).toBe(42);
	});
});

describe("how the card uses it", () => {
	let home;

	/** The body of one top-level function, from its signature to its closing line. */
	function functionBody(source, signature) {
		const start = source.indexOf(signature);
		expect(start).toBeGreaterThanOrEqual(0);
		// Top-level declarations inside the plugin close with a two-tab `};`.
		const end = source.indexOf("\n\t};", start);
		expect(end).toBeGreaterThan(start);
		return source.slice(start, end);
	}

	beforeEach(async () => {
		home = await mkdtemp(join(tmpdir(), "minimax-account-label-"));
	});

	afterEach(async () => {
		await rm(home, { recursive: true, force: true });
	});

	it("masks only for display: the pool status carries both values", async () => {
		const source = await readFile(new URL("../lib/index.js", import.meta.url), "utf8");
		// buildPoolStatus is the one place the card's account rows come from.
		const body = functionBody(source, "const buildPoolStatus = () => {");
		expect(body).toMatch(/displayLabel: maskPhoneLabel\(/);
		// The raw label must still travel, or renaming would save the mask back.
		expect(body).toMatch(/label: account\.label/);
	});

	it("does not mask the value the rename box is prefilled with", async () => {
		const client = await readFile(new URL("../lib/client.js", import.meta.url), "utf8");
		// Prefilling the mask would make the first save overwrite the number.
		expect(client).toMatch(/setDraft\(account\.label \?\? ''\)/);
		expect(client).not.toMatch(/setDraft\([^)]*displayLabel/);
	});

	it("shows the masked form where the account is named", async () => {
		const client = await readFile(new URL("../lib/client.js", import.meta.url), "utf8");
		expect(client).toMatch(/account\.displayLabel \?\? account\.label/);
	});
});
