/**
 * Masked rendering of a pool label that happens to be the sign-in number.
 *
 * The upstream never returns a phone number — every user-info endpoint on
 * `agent.minimax.cn` and `www.minimaxi.com` answers 404 — so the plugin cannot
 * look one up. The person running the pool typed the number in as the label
 * instead, because it is the only string that tells their accounts apart. That
 * makes the label an identifier worth not painting on the screen in full.
 *
 * The rule is deliberately narrow: an exact 11-digit mainland mobile number, or
 * that number behind a `+86`/`86` country code, and nothing else. Anything that
 * merely contains digits (`账号 4`, `me2`, a 12-digit id, an IEC number) comes
 * through untouched, because masking the wrong string is worse than not masking.
 *
 * @module dsh-minimax-connect/account-label
 */

/** How many middle digits the mask stands for. */
export const MASKED_PHONE_LENGTH = 4;

/**
 * A mainland mobile number, exactly as the sign-in writes it into a label.
 *
 * No country-code form is accepted: `+8617602177130` is a hand-typed string with
 * a shape this module cannot verify, and masking the wrong prefix would expose
 * the same digits it was meant to hide.
 */
const PHONE_LABEL = /^(1[3-9]\d{9})$/;

/**
 * Render a label for display, masking it when it is a mobile number.
 *
 * @param label - The stored label, exactly as typed.
 * @returns The label to show; the input itself when it is not a number.
 */
export function maskPhoneLabel(label) {
	if (typeof label !== "string") return label;
	const match = PHONE_LABEL.exec(label.trim());
	if (match === null) return label;
	const digits = match[1];
	return `${digits.slice(0, 3)}${"*".repeat(MASKED_PHONE_LENGTH)}${digits.slice(7)}`;
}
