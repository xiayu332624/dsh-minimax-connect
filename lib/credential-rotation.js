/**
 * One exchange per refresh token, shared by every caller that holds it.
 *
 * The authorization server rotates the refresh token on every exchange and
 * refuses a token that was already spent. Two callers renewing at the same time
 * therefore do not get two fresh credentials: the first one rotates the pair and
 * the second one is answered `400`/`401` — for a token that was valid a moment
 * ago and simply is not the newest one now.
 *
 * Upstream answers a spent token and a revoked one the same way, so the plugin's
 * refusal counter could not tell them apart and revoked a healthy account. The
 * fix is to never spend a token twice: callers holding the same token share the
 * one exchange, keyed by the token itself. Keying on the token rather than the
 * account is deliberate — an account whose credential was just rotated must not
 * wait behind a renewal of the token it no longer has.
 */

/**
 * The token an exchange is about to spend, used as the gate's key.
 *
 * A credential with no refresh token cannot be renewed at all, so it has no key
 * and its callers are not deduplicated; the exchange fails on its own instead.
 *
 * @param credential - The credential about to be renewed.
 */
export function refreshKey(credential) {
	const token = credential?.refreshToken;
	if (typeof token !== "string" || token.length === 0) return void 0;
	return token;
}

/**
 * Build the gate that serialises exchanges per token.
 *
 * `run` returns the result of the one exchange in flight for that key, sharing
 * it with every later caller that asked while it was running, and clears the
 * slot when it settles — a rejected exchange included, because a token that
 * failed for a network reason must be retryable.
 */
export function createRefreshGate() {
	const inFlight = new Map();
	return {
		/**
		 * Run `task` once per key at a time.
		 *
		 * @param key - The token being spent; `undefined` opts out of the gate.
		 * @param task - The exchange, called with no arguments.
		 */
		async run(key, task) {
			if (key === void 0) return await task();
			const running = inFlight.get(key);
			if (running !== void 0) return await running;
			const exchange = (async () => await task())();
			inFlight.set(key, exchange);
			try {
				return await exchange;
			} finally {
				inFlight.delete(key);
			}
		}
	};
}

/**
 * Whether a refusal is the leftover of a race rather than a revocation.
 *
 * A refusal says "this token cannot be spent". If the credential has since been
 * replaced — another caller already rotated it — then the token we sent is
 * simply stale, the account is fine, and renewing once more with the newest
 * token is the correct answer. Only a refusal for the token that is still the
 * newest one is evidence that the account is gone.
 *
 * @param sentToken - The refresh token the refused exchange spent.
 * @param newestToken - The refresh token the credential carries now.
 */
export function isStaleRefusal(sentToken, newestToken) {
	if (typeof sentToken !== "string" || sentToken.length === 0) return false;
	if (typeof newestToken !== "string" || newestToken.length === 0) return false;
	return sentToken !== newestToken;
}
