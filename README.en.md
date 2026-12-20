# DSH MiniMax Connect (`dsh-minimax-connect`)

Bring the models of the **MiniMax Code desktop app (China region)**, already signed in on this machine, into **DeepSeek Harness (DSH)**. Install it and it works — there is no API key to configure.

![license](https://img.shields.io/badge/license-MIT-blue.svg)

> **Fork notice**: this project is a fork of [JeffTsuiCUG/dsh-connect-minimaxcode](https://github.com/JeffTsuiCUG/dsh-connect-minimaxcode) (MIT, Copyright (c) 2026 Jiafeng Xu).
> Reasons for the fork and what changed:
> - Fixed the React hooks violation in 0.11.0 (the spend/reset blocks ran as plain functions, raising React #310 and breaking the check-in panel).
> - Added a background scheduler: credential renewal and check-in state refresh every 15 minutes, so the daily check-in no longer needs the plugin card open.
> - Added an account pool: several accounts side by side, batch check-in, and automatic rotation on failure (see "Account pool" below).
> - Renamed the package and plugin instance id (`dsh-minimax-connect`); it does not follow upstream updates.
> The provider id (`minimaxcode`), the credential file (`~/.dsh/.minimaxcode-auth.json`) and the check-in state file are unchanged, so switching needs no re-login.

[简体中文](README.md) | English

## Inspiration

The community established the route this plugin follows: **a model already signed in on a desktop app can be moved into DSH with zero configuration** — no handling of accounts or passwords, no new authentication scheme; it just attaches a provider to the login state the machine already has and reuses DSH's built-in provider adapter. This plugin applies the same approach to MiniMax Code:

| | Sibling plugins | This plugin |
|---|---|---|
| Data source | Local login state of their own desktop app | Local login state of the MiniMax Code desktop app |
| Integration | Registers a DSH provider and exposes the already-signed-in models | Same |
| Catalog source | Live model list from upstream | Same |

Several implementations exist in the same direction; for **how the plugin is structured and how the provider is registered**, this plugin follows **[dingminhua/dsh-connect-workbuddy](https://github.com/dingminhua/dsh-connect-workbuddy)** and the same author's [dsh-connect-trae](https://github.com/dingminhua/dsh-connect-trae).

> These projects are developed independently and are not affiliated with this one. This plugin's directory layout and `cordis.patch.yml` follow the existing conventions of the DSH plugin structure.

---

## ⚠️ Important notice (read this first)

- **This project is for learning and research only.** It is not aimed at production use and comes with no commercial support.
- **This is an unofficial plugin.** It is not affiliated with MiniMax or DeepSeek, and is not endorsed or authorized by either of them.
- The plugin only **reads the credentials of the MiniMax Code account already signed in on your own machine**, and only drives **your own account on your own computer**.
- **Do not** use this plugin for commercial purposes, beyond reasonable personal use, or to evade upstream limits and terms of service (the account pool keeps your own accounts from signing in repeatedly; it is not a way to bypass limits).
- The plugin depends on **undocumented (non-public) MiniMax client APIs**. When MiniMax updates its client, those APIs may change and the plugin may stop working.
- You are responsible for complying with the [MiniMax Terms of Service](https://agent.minimax.cn/doc/zh/terms-of-service.html). You bear all consequences of using this plugin (account restrictions, quota resets, service interruption, and so on).
- The authors of this project are not liable for any direct or indirect loss caused by the use or misuse of this plugin.

---

## Highlights

- **Zero configuration**: the login state of the MiniMax Code desktop app is read automatically, and no plaintext token is ever stored in DSH
- **Dynamic model catalog**: pulled live from the upstream API, so upstream adding or removing models needs no plugin update
- **Follows upstream's own order and recommendation**: upstream publishes `model_order` and `advisor_recommended`; the plugin sorts by the former and marks the latter (currently `M4`)
- **Reasoning effort as upstream declares it**: for a model that declares `effort_options`, the host offers **only** the levels upstream declares, and the request is sent in upstream's `adaptive` thinking form with `output_config.effort`
- **Credit balance at a glance**: the pill in the composer tool row (beside the model picker) shows the remaining MiniMax Code credits and the consumption accumulated on this machine
- **Live usage accounting**: the token usage of every request is taken from the upstream response itself, and can be converted to an equivalent cost using the official price list
- **Limited-time activity is visible**: the activity upstream publishes (such as "half price during the quiet hours") is shown on the plugin page — it decides what a request costs right now
- **Reuses the official adapter**: upstream speaks the standard Anthropic Messages protocol, so DSH's built-in provider is reused as is; tool calls, reasoning blocks and context compaction are all handled by DSH
- **Works without the desktop app**: the plugin can sign in on its own with the OAuth device code flow; you confirm in your own browser and the plugin never sees a password
- **Daily check-in**: MiniMax Code grants credits every day and the desktop app does **not** claim them for you; the plugin shows the seven-day cycle and can claim the day's grant
- **Spending order is yours to set**: upstream's "use credits once the allowance is reached" is off by default, and while it is off a spent weekly allowance refuses calls even with credits in hand — the plugin page switches it, along with "paid credits first for image and video"
- **Reset cards and the subscription expiry are visible**: when a window is spent, a reset card is the only way to start a fresh one — the plugin lists each card's deadline and says when to use it, and can spend one after a two-press confirmation (the only irreversible thing the plugin does)
- **The subscription expiry is visible**: the date, with an "N days left" countdown beside it
- **Read-only towards the desktop app**: the plugin only **reads** the app's login state — it **never renews it and never writes it back**; beyond a sign-in you start yourself, it writes only after you press a button yourself — switching either credit flag, or spending a reset card you picked
- **Follows the selected model**: the balance sits in the **composer tool row beside the model picker**, and is drawn **only while a MiniMax model is selected** — picking another connector's model hides it entirely instead of misleading you with MiniMax's balance
- **An icon and two languages of its own**: a 48×48 SVG ships with the package, so the plugin page no longer shows the default placeholder; the title and the introduction come in Chinese and English, and the interface follows the host's language
- **Image input**: models whose catalog entry declares the `image` input modality (`M4`, `M3`, `M3.1-Flash`) take pictures directly; the host's attachment service reads the image into request bytes, and the plugin only has to connect the durable reference to it

## Prerequisites

Either:

1. **The MiniMax Code desktop app (China region) installed and signed in** — the plugin reuses its sign-in (the easy way)
2. **Nothing installed** — press "Sign in to MiniMax Code" on the plugin page; the plugin starts an OAuth device code flow and you confirm with your own MiniMax account in a browser (this needs `account.minimax.cn` to be reachable)

Plus DSH desktop (built-in core `>=0.1.6-alpha.2 <0.4.0`, see `engines.dsh` in `package.json`; tested on `0.2.2-rc.1` and `0.3.0-rc.1`) or the Web profile.

> **Sending a picture needs the host's attachment service**: the plugin does not read images itself — the host's durable attachment service turns a stored reference into request bytes, and the plugin only connects the two. On a host without that service the plugin still loads and text still works; only image requests are refused (`pi-ai image input requires the durable attachment service`).

## Compatibility: the oldest DSH this works on

**The oldest supported DSH is `0.1.6-alpha.2`** — that is the range in `engines.dsh`. The plugin used to declare `0.2.1-rc.2`, which was a conservative floor rather than a technical one; this time the host packages' published history was searched, and the floor moved down to the version where each feature actually exists.

The host publishes its own packages under **the same version numbers as the desktop** (DSH `0.2.2-rc.1` ships `0.2.2-rc.1` packages), so "which release first had this API" can be answered straight from npm. Every row below was read out of that version's published source:

| Host capability | First version | What the plugin uses it for |
| --- | --- | --- |
| `llm.registerAdapter` | `0.0.1-rc.1` | registering the MiniMax Code provider |
| `webServer.register` (`kind: 'exact'`) | `0.0.1-rc.1` | the status, action, generation and capability routes |
| `attachments.saveImage` | `0.0.1-rc.1` | storing a generated picture as an attachment |
| client `slots` / `sessions` services | `0.0.1-rc.3` | the credit pill and the composer tool row |
| `conversation.input.left` slot | `0.0.1-rc.1` | where the pill and the generate entry sit |
| `dsh.client.inject` / `immediately` | `0.0.1-rc.1` | loading the client half |
| `session.beginSubmission` / `binding()` / `scope()` | `0.1.2-alpha.2` | the picture going out **and showing up in the conversation** |
| `inputActions.addAttachments` / `conversation.createDrafts` | `0.1.3-alpha.2` | the picture going into the input box (the draft channel) |
| **`plugins.bundle.config` slot** | **`0.1.6-alpha.2`** | **the plugin page (generation panel, check-in switch, the full bill)** |
| **`cordis.patch` manifest patch** | **`0.1.6-alpha.2`** | **offering the provider in the model picker without changing the default** |

**The last two rows are the real floor.** The plugin page and the manifest patch both begin at `0.1.6-alpha.2`; older hosts only have the plugin manager's own `settings.plugin.item` — a card inside the settings section, on a keyed slot — which is not a plugin page.

### What an older host still gets

The plugin is not useless on an older host; it gives up one thing at a time. That is also why the floor sits at `0.1.6-alpha.2` rather than lower: **the plugin page is the plugin's main surface** (the H3 generation panel, the check-in switch and the detailed balance all live there), and claiming support while it is missing would be a lie.

| Host version | What still works | What is missing |
| --- | --- | --- |
| `>= 0.1.6-alpha.2` | everything | —— |
| `0.1.3-alpha.2` – `0.1.6-alpha.1` | the models, the credit pill, the generate entry in the composer, a picture reaching the conversation | no plugin page (the generation panel and the check-in switch live there); the manifest patch has no effect, so the model must be picked by hand |
| `0.1.2-alpha.2` – `0.1.3-alpha.1` | less again: the picture can still be sent straight through the session | no draft channel (`createDrafts` / `addAttachments` did not exist yet) |
| `< 0.1.2-alpha.2` | the text models and the credit display | a picture reaches the model but **does not show in the conversation** (no local echo, `beginSubmission`) |

A host that does not know a manifest field ignores it (the manifest is not validated strictly), so an old host does not refuse the plugin over `cordis.patch` — it merely has no effect.

> This table was **read out of the published history of every host package on npm**, version by version — not estimated.
>
> **And it does not stop at an inference**: this repository's lockfile resolves the host packages to `0.1.6-alpha.2`, so every release compiles, builds and runs the whole suite **against that oldest host** — the floor is verified on every release, not concluded once. The method is written down in the repository: pull each host package at each version and look for the API in the source it shipped.
## Installation

**Option 1: install from the Git repository** (recommended, gets the latest code)

```bash
dsh plugin --profile desktop add github:JeffTsuiCUG/dsh-minimax-connect
```

**Option 2: install from the Gitee mirror** (use this when GitHub is unreachable)

```bash
dsh plugin --profile desktop add https://gitee.com/mmw/dsh-minimax-connect.git
```

> The `.git` suffix is required. The `gitee:owner/repo` shorthand is not a protocol pnpm knows (`ERR_PNPM_UNSUPPORTED_PROTOCOL`), and `https://gitee.com/mmw/dsh-minimax-connect` without the suffix is taken for a tarball and fails with `ERR_PNPM_TARBALL_EXTRACT`.
>
> The mirror holds the same commit as the GitHub `main` branch, and the two stay in step after every push. The one difference: DSH reads update notes from the GitHub release feed only, so the plugin page reports the source as unreadable for a Gitee install — version comparison still runs off git commits and works normally.

**Option 3: install from npm** (available once published)

```bash
dsh plugin --profile desktop add dsh-minimax-connect
```

For the Web profile, replace `--profile desktop` with `--profile web`.

> **Installing a locally modified clone**: do not pass a directory path to `dsh plugin add` — pnpm installs it as a link and nests dependency symlinks inside the plugin's own `node_modules`; the host's plugin sandbox gets `EPERM` stat-ing those links and the plugin fails to activate (`failed to import`). Pack a tarball first, then install the tarball so dependencies resolve in the profile root `node_modules` like a registry install:

```bash
pnpm pack
dsh plugin --profile desktop add ./dsh-minimax-connect-0.5.6.tgz
```
> The desktop profile is owned exclusively by the Electron app. If the `dsh` command is not on your PATH, use the carrier CLI bundled with the DSH app (the path depends on the install location, for example `<DSH install dir>\resources\runtime\cli\bin\dsh.cmd`).

After installing, the plugin hot-reloads, and the models then show up under the **MiniMax Code** group in the model picker.

> The credit pill and the plugin page card are browser-side plugins, so **the first install, or an upgrade to 0.3.0 or later, requires one DSH restart** before they appear (the model route itself does not need a restart).

### If the install is blocked by `allowBuilds`

This repository commits the build output `lib/`, so a normal install does not trigger a build. If you see:

```text
[ERR_PNPM_GIT_DEP_PREPARE_NOT_ALLOWED] Failed to prepare git-hosted package
```

it means you are on **a commit older than `0.2.1`** (those versions did not commit `lib/` yet). Two ways out:

- Pin a version with the syntax above: `github:JeffTsuiCUG/dsh-minimax-connect#v0.2.1`
- Or add the `allowBuilds` entry pnpm suggests to that profile's `pnpm-workspace.yaml` and retry

## Usage

1. **Confirm the desktop app is signed in**
   Open the MiniMax Code desktop app and check that you are signed in. The plugin reads the local login state that the app writes.

2. **Install the plugin** (with the command above) and wait for the hot reload to finish.

3. **Pick a model**
   Open the DSH model picker and choose a model under the **MiniMax Code** group. The available models come from the live upstream catalog, for example `M3`, `M3.1-Flash`.

4. **Chat as usual**
   Just use it. Tool calls are executed by DSH's local tools; the plugin only provides the model channel.

5. **Sign in again when the token expires**
   MiniMax Code has **two login states that are not interchangeable**, and this plugin uses one of each:

   | Credential | Location | Lifetime | Used for |
   |---|---|---|---|
   | JWT | `~/.minimax/local-runtime.auth.json` | about 15 days | Model gateway (`/mavis/api/v1/llm/v1/messages`) |
   | OAuth (`mmoat_`) | `~/.minimax/auth/prod/<region>/mcode-public/auth.json` | about 1 hour | Account and credit reads (`/matrix/api/v1/commerce/get_membership_info`) |

   The two credentials are not interchangeable: the JWT gets `401` on every account API call, and the OAuth token does not work against the model gateway. **Model traffic** uses the JWT, **the credit display** uses OAuth.

   | Symptom | Meaning | What to do |
   |---|---|---|
   | Everything works | Both credentials are valid | — |
   | The model reports an auth error | The JWT has expired | **Sign in again** in MiniMax Code, then restart DSH |
   | The credit pill says "login state expired" | The OAuth token expired | The plugin does **not** refresh it for the app; open the MiniMax Code desktop app once and let it refresh the token itself |

   > An expired OAuth token does **not** affect model traffic: the JWT is still valid and the model works as usual — only the credit pill cannot fetch a balance for a while.
   >
   > The plugin no longer renews the app's token with the app's own refresh token. A renewal **rotates** the refresh token, so a successful renewal has to be written back; and since 3.1.23 the app trusts `auth.json` only when its `generation` matches the `auth-state.json` beside it, so writing back outside the app's own lock would leave the two files disagreeing and the app would report `error` and ask you to sign in again. **Reading costs the user nothing; renewing can cost them their login** — so when the token has expired, open the app once.

### About response latency

In today's catalog, `M4` and `M3.1-Flash` **require reasoning before any output and cannot turn it off** (`M3` declares its reasoning as switchable, on by default). Therefore:

- There is a wait before the first character appears (measured: about 3 seconds for M3.1-Flash)
- The reasoning is streamed back live as `thinking` blocks, so you can see the model "thinking" in the interface
- This is the model's own behaviour, **not latency caused by the plugin**

If you care more about the immediacy of streaming feedback, keep one of DSH's official models or another provider as a fallback.

## How it works

1. Read `~/.minimax/local-runtime.auth.json` (the plaintext login information the MiniMax Code app writes) and **parse its JWT in memory only**
2. Call `GET /mavis/api/v1/models` to fetch the live model catalog (including context length, multimodal support, tool calling and other capability declarations)
3. Register the `minimaxcode` provider, pointing at `POST /mavis/api/v1/llm/v1/messages` (the standard Anthropic Messages protocol)
4. Read the OAuth token from `~/.minimax/auth/prod/<region>/mcode-public/auth.json` (**read-only, no renewal**), and read the `auth-state.json` beside it to judge whether that credential is still the app's current one
5. Call `POST /matrix/api/v1/commerce/get_membership_info` for the credit balance, and hand it to the UI pill through the plugin's own status endpoint `/plugins/dsh-minimax-connect/status`

### Four compatibility fixes for the gateway

These are the differences that had to be handled in practice, and they are the main reason this plugin is not "just a different URL and it works":

| # | Symptom | Fix |
|---|---|---|
| 1 | The gateway only accepts `Authorization: Bearer`, while pi-ai sends `x-api-key` by default; the latter on its own returns `401 token is required` | Attach an `Authorization` header to the model descriptor (the gateway accepts both headers) |
| 2 | The Anthropic SDK appends `/v1/messages` to `baseUrl` itself; if `baseUrl` already ends with `/v1`, the request path becomes `/v1/v1/messages` and the gateway returns `503 direct_route_not_configured` | Cut `baseUrl` before the version segment and let the SDK complete it |
| 3 | A model upstream declares `forced_on` refuses to have reasoning disabled, and "disable reasoning" makes pi-ai send `thinking: {type: "disabled"}`, which the gateway rejects with `400 ... requires adaptive thinking` | Mark the "off" level as unsupported only for those models, so the field is omitted (which the gateway accepts); a `switchable` model keeps its "off" level |
| 4 | Upstream now lists the `adaptive` thinking form for the models that declare `effort_options`, and takes the level in `output_config.effort`; pi-ai's default sends the budget form `thinking: {type: "enabled", budget_tokens}`, which carries **no** effort | Set `compat.forceAdaptiveThinking` for those models, so pi-ai sends `thinking: {type: "adaptive"}` with the level in `output_config.effort` (the gateway accepts it — see `docs/ACCOUNT-ENDPOINTS.md`) |

The plugin contains **no** hardcoded token, account or API key.

## Signing in without the desktop app

The plugin can sign in on its own, using the same **OAuth 2.0 device authorization grant** (RFC 8628) the desktop app uses:

1. The plugin asks `account.minimax.cn/oauth2/device/code` for a device code and gets an eight-character user code and the page to authorize it.
2. You open that page, sign in to **your own** MiniMax account, and approve the request.
3. The plugin polls `oauth2/token` and receives the `mmoat_` token and a refresh token.

What this means in practice:

- **The plugin never sees a password or a verification code** — the only human step happens in your own browser, on the account site's own page.
- **PKCE is used**, so a leaked device code cannot be redeemed without the verifier that never leaves the process.
- **One token is enough**: the `mmoat_` token works against the model gateway (`agent.minimax.cn/mavis/api/v1/llm`) *and* the account endpoints (credits, check-in), so one sign-in covers all of it.
- **The desktop app's files are left alone.** The plugin keeps its own credential in `~/.dsh/.minimaxcode-auth.json` (mode 0600, atomic write). The app's two files carry `generation` counters that must stay in step, and writing there would look like a sign-in somewhere else and force a new one.
- **The refresh token rotates**, so the plugin writes the new pair back to its own file and the sign-in keeps working.

## The daily check-in

The free credits are granted by a **daily check-in**, not by signing in. The desktop app has a "每日签到" card, but it does **not** claim on its own — the card opens and you press the button.

The upstream endpoints are:

```
GET  /minimax-cloud/api/v1/signin/status?timezone_id=Asia/Shanghai   # the seven-day cycle
POST /minimax-cloud/api/v1/signin/claim?timezone_id=Asia/Shanghai   # claim today's grant
```

Measured behaviour:

- **The time zone must be an IANA name** (`Asia/Shanghai`). An offset, or none at all, is answered with `invalid timezone_id`.
- **A cycle runs seven days**: 400 / 400 / 400 / 1000 / 400 / 400 / 1000 = **4000 credits**.
- **Claimed credits are valid for thirty days** (the response's `expire_at_ms` is exactly thirty days later, at midnight in the account's time zone).
- **The claim is idempotent per day**: claiming again answers `claim_result: 2` (already claimed) and grants nothing.

The plugin page shows which day of the cycle it is, what that day is worth, and which days are left, and offers two actions:

- **A "Claim" button** — you press it and the plugin claims the day's grant.
- **A "Claim daily on its own" switch** (off by default) — with it on, the plugin claims once a day, and only when the server itself says the day can be claimed.

The automatic claim is deliberately restrained: it only asks when the upstream says the day is claimable, at most once a day, never concurrently, never around any verification, and it shows the reason when something goes wrong rather than retrying quietly. Please check that this is within MiniMax's terms of service yourself.

## Account pool

Several **MiniMax Code accounts** can live side by side on one machine; the plugin picks one to send each request and can do every daily check-in in one go.

- **Pool file**: `~/.dsh/.minimax-code-pool.json` (mode 0600, atomic writes). Each account keeps its own credential, credit readings, check-in progress and cooldown, and none of them overwrite each other.
- **How an account is identified**: upstream has no userinfo endpoint, so the plugin uses `op_group_id` from the membership document as the account-level id. The display name defaults to "Account N" and can be renamed.
- **The "account pool" switch only decides whether the plugin picks for you**: while it is off you can still switch, test and batch check-in manually — it locks nothing. With an empty pool every batch action is refused rather than silently running across all accounts.
- **Pick order**: usable first (rate-limited / rejected credential / unreachable upstream go last) -> credits expiring soonest first -> higher balance first -> credential expiring later first -> account id as the final tiebreak, so the order never jitters.
- **When it rotates**: 429 rate limiting, 402 no credits, 401 rejected credential and 5xx gateway errors rotate to the next account; parameter errors such as HTTP 400 do not (every account would answer 400). **A failure after bytes were emitted is never retried** — replaying would splice two partial answers together.
- **Leaving and rejoining the pool**: rate limiting, spent quota or an unreachable upstream puts an account on a 30-minute cooldown; a credential rejected by upstream is set aside for five minutes and then tried again (a second refusal simply re-marks it). Any successful call — a refresh, a check-in cycle read, a claim, a balance read, a sign-in read — lifts "credential refused" on the spot, so neither "Test" nor "Check in all" is needed to revive an account any more.
- **When it actually signs you out**: only when the credential is refused **twice, at least three minutes apart**. A gateway restart, or the desktop app and this plugin spending the same rotating refresh token, answer exactly like a revoked credential — one refusal is not evidence.
- **Batch check-in**: the day's state is read for each account first, so an already-claimed day is only marked and sends no request (idempotent); one failing account marks its own row and the rest of the batch runs on.
- **Adding an account**: "Add account" runs the same device code flow; once you authorize in the browser it joins the pool. **An existing single-account setup needs no migration**: on first start `~/.dsh/.minimaxcode-auth.json` becomes the first pool member, so there is nothing to sign in again.
- Several accounts still means **accounts you hold yourself**: the pool does not register accounts, does not receive verification codes for you, and is not a way around upstream limits or terms of service.

## Credit balance and usage

The pill in the composer tool row (beside the model picker) shows the **remaining MiniMax Code credits**; expanding it also shows the granted/purchased split, the consumption between the two reads, and the tokens and equivalent cost accumulated on this machine. The pill appears **only while a `minimaxcode` model is selected**.

### Where the balance comes from

The MiniMax Code desktop app calls a "membership info" API every day itself, and the response carries the three numbers shown on the app's settings page:

```
POST https://agent.minimax.cn/matrix/api/v1/commerce/get_membership_info
Authorization: Bearer <the desktop app's mmoat_ OAuth token>
Content-Type: application/json

{}
```

```json
"op_credit_summary": {
  "total_remaining_amount": "11459.454",      // total remaining credits
  "purchased_remaining_amount": "0",           // of which purchased
  "free_remaining_amount": "11459.454"         // of which granted
}
```

What the plugin reads is `op_credit_summary.total_remaining_amount`. **Mind the field**: `total_remains_credit` and `opcredit_balance` in the same response are legacy balances; on accounts that have already migrated to the credit pool they are always `0`, so reading them shows "0 credits".

Incidentally, there are three **different units of "money"** here — do not mix them up:

| Value | Meaning | Shown by this plugin |
|---|---|---|
| `op_credit_summary.total_remaining_amount` | Code credit balance | ✅ This is the one |
| `token_plan_credit.remaining_credits` | Purchased credit pool | ❌ |
| `query_balance.available_amount` | Open Platform wallet (CNY) | ❌ |

### Do credits expire? Yes

Credits are not a single pool but **lots granted one at a time**, each with its own expiry date. The client grants one lot per day, and each lot expires on **the grant date + 30 calendar days** (it lapses at 00:00 on that day, in the account's time zone), which forms a 30-day ladder staggered by one day:

```
GET https://agent.minimax.cn/minimax-cloud/api/v1/credit/details?page_number=1&page_size=100
→ details[] { granted_amount, remaining_amount, consumed_amount, granted_at_ms, expire_at_ms, credit_type }
```

Measured on this machine, 23 lots: the one granted on 09-20 expires on 10-20, the one granted on 09-21 expires on 10-21, and so on; one granted on 08-25 expires on 2027-08-25 (a one-year lot; `credit_type` 1 = purchased / 2 = check-in). **Always read the expiry date from `expire_at_ms`** instead of hardcoding a number of days — there are at least a 30-day and a 365-day scheme.

Based on that, the plugin shows, in the **plugin page** (Settings → Plugins → DSH Connect MiniMax Code) and in the pill in the composer tool row:

- The remaining credits **expiring within 7 days**, and the expiry date of the most recent lot
- The remaining credits **expiring within 30 days**
- A list of the **upcoming expiring lots** (date + amount)
- The balance bar and the consumption on this machine (token count, equivalent cost)

Only lots that **still have a balance** are counted: a lot that was granted but already spent has nothing left to lose when it expires, and counting it would make every account look "about to expire". Consumption is roughly first-in, first-out, so **the "expiring within 7 days" amount is often 0** (the lots that are about to expire are basically used up already), which is why the interface also shows the **earliest expiry time** — that is the signal that actually means something.

> Expiry does not zero out a lot's `remaining_amount` (in practice a negative residue such as -0.31 is left behind); it excludes the expired lots **from the balance** instead, so the total comes from the balance API.
>
> The sum of `remaining_amount` in the ledger is digit-for-digit equal to `total_remaining_amount` from the balance API **while nothing is being spent**; the difference seen between two samples is what the account really spent during that window.

### How usage is computed

Two sets of data each cover one thing:

- **Real credit consumption**: the balance is a live value, so the difference between two reads is the credits actually spent in that window (the client spends concurrently as well, so the difference includes spend from the other clients).
- **Consumption on this machine**: every response carries its own `usage` (`input_tokens` / `output_tokens` / `cache_creation_input_tokens` / `cache_read_input_tokens`), which the plugin accumulates as is. When converting to money, **compute from these four components alone** — never use any `total_token` aggregate, because upstream's two aggregation levels use different bases (they differ by 1.94×, and the difference is exactly the cache-read part). The prices come from the [official MiniMax price list](https://platform.minimax.cn/docs/pricing/overview):

  | Model | Input | Output | Cache read |
  |---|---|---|---|
  | `MiniMax-M3.1-Flash` | ¥1.00 / 1M tokens | 4.00 | 0.10 |
  | `MiniMax-M3` (≤512k input) | 2.10 | 8.40 | 0.42 |
  | `MiniMax-M3` (>512k input) | 4.20 | 16.80 | 0.84 |
  | `MiniMax-M4` | ¥5.00 / 1M tokens | 20.00 | 0.30 |

  The converted amount is an **equivalent cost, not a charge**: MiniMax publishes no exchange rate between credits and money (the plans only publish relative multipliers of 1×/3×/12×), so the plugin does not present it as "how many credits were spent".

  > The official price list has no separate price for **cache writes** (`cache_creation_input_tokens`), so the plugin counts its tokens but **does not convert them to money**, to avoid quoting a number that has no public basis.

### Spending order: the allowance first, credits after

**The order is upstream's, and the plugin only reports it**: the 5-hour and
weekly allowances are spent first, and credits are drawn only once an
allowance is used up (upstream's own wording: "消耗顺序：{{plan}} > 积分。达到订阅额度上限后，超出用量将按到期时间扣除积分"). So there is no "prefer the allowance" switch to offer — that is the default.

What does get in the way is a different switch. Upstream keeps an
account-level setting, **"use credits once the allowance is reached"**, and it
is **off** by default. While it is off, a spent weekly allowance refuses every
model call even when the account still holds credits:

```
HTTP 429
{"type":"error","error":{"type":"rate_limit_error",
 "message":"当前已达到 Token Plan 用量上限。为避免调用中断，请升级 Token Plan 套餐，或购买积分补充用量并开启积分自动消耗。 (2067)"}}
```

That is what "I still have credits and 5-hour allowance but cannot call the
model" turns out to be: the 5-hour window was fine, the weekly one had run
out, and the credit path was closed. The plugin reads and writes the switch:

```
GET https://www.minimaxi.com/backend/account/token_plan_credit?business=Agent&device_platform=desktop
→ { "api_key": "sk-cp-…",
    "token_plan_credit_fallback_enabled": false,        // use credits once the allowance is reached
    "enable_credit_first_for_high_cost": false }        // paid credits first for image and video

PUT https://www.minimaxi.com/backend/account/token_plan_credit/fallback
{ "enabled": true }

PUT https://www.minimaxi.com/backend/account/token_plan_credit/credit_first_for_high_cost
{ "enabled": true }
```

What the measurements showed:

- **One answer, three facts**: `api_key` and both switches arrive in the same
  document, so the plugin reads it once — the key the quota windows use comes
  from there too
- **Off is a wall**: on the same machine and the same model,
  `MiniMax-M3.1-Flash` answered `429 (2067)` with the flag off and `200` the
  moment it was turned on. This is not a matter of what the plugin sends; it
  is what the account allows
- **A refusal can arrive as HTTP 200**: `base_resp.status_code` is non-zero
  (for example `2013` for a wrongly typed body) while the status stays `200`,
  so the plugin reads the body. A refused write is never drawn as a switch
  that moved
- **The second switch needs the first**: upstream requires the credit
  fallback to be on before the image-and-video preference can be turned on.
  When the prerequisite is off the plugin says so rather than sending a
  request that can only come back refused
- **Free credits have a scope**: upstream's own note is
  "免费积分（如签到奖励）不可用于{{models}}" — turning the fallback on does
  not make everything spendable

Both switches are in the "Spending order" box on the plugin page and take
effect at once. A read that fails leaves them at unknown rather than showing
"off".

### The reset cards

When a window is spent, a **reset card** is the only way to start a fresh one,
so its deadline matters more than most numbers on the card. The plugin reads
upstream's card list:

```
GET https://www.minimaxi.com/backend/account/reset_card/list?page=1&size=20&business=Agent&device_platform=desktop
```

Measured on 2026-12-06, this account holds five: two sign-in cards, two
privilege cards (labelled "M4发布" and "MCode 全员重置卡发放" by upstream), and
one `m4onlinetest1111` card.

The plugin lists each card's expiry in the Plan box and says that one can
restart the window once the allowance is spent; when the short window is
already used up the wording says so outright (the window's own length is the
server's — "5h" today, "3h" on a plan that meters three hours). Cards whose
deadline has passed are not listed (upstream drops them too).

**The "Spending order" box can actually spend one**, because it is the only
irreversible thing the plugin does — so it takes two presses: the first arms
the card, the second confirms it.

```
POST https://www.minimaxi.com/backend/account/reset_card/use?business=Agent&device_platform=desktop
{ "source_type": "mcode_inner_privilege", "out_biz_no": "b010fbdc-…:group:…:1" }
→ { "outcome": "SUCCESS" }         // "NOT_FOUND" once the card is gone
```

What the measurements showed:

- **Upstream names a card by two halves**: `source_type` and `out_biz_no` have
  to travel together; the `card_id` alone is not enough. The list carries both
  and the plugin passes them through as they came
- **The fields are snake_case**: `source_type` / `out_biz_no`. A camel-case
  body is read as empty and refused
- **The list needs paging**: without `page`/`size` upstream answers
  `2013 invalid params`. The plugin pages until it has read `total`
- **A card expires**: past `expire_time` it is gone, which is why the deadline
  is on the page
- **A spend cannot be undone**: when `outcome` is neither `SUCCESS` nor `OK`
  the plugin says the card was not spent (`NOT_FOUND` means upstream no longer
  knows it) rather than drawing a refusal as a success
- **A reset does not resend the conversation**: upstream only restarts the
  allowance window; the plugin re-reads the usage afterwards and stops there

A card is named in upstream's own words: by the `extra` label when upstream
sends one (the M4 launch card is labelled "M4发布"), otherwise by the
`source_type` it came from (`mcode_signin`, `m4onlinetest1111`) — so no card
is ever shown as an empty row. A read that fails says so ("the reset cards
could not be read") rather than pretending the account holds none.

### Account usage profile

The account's **usage history** comes from the open platform's usage summary, and it is a different thing from the token count the pill reports: the latter counts only the requests this host made.

```
GET https://www.minimaxi.com/backend/account/token_plan/usage_summary?token_type=5&heatmap_days=365&business=Agent&device_platform=desktop
Authorization: Bearer <OAuth 令牌>
```

The card shows the parts worth acting on:

| Field | Meaning |
| --- | --- |
| `current_consecutive_days` | Days used in a row |
| `active_days` / `total_days` | Days with usage in the window / the window's length |
| `total_token_consumed` | Tokens consumed in the window, in the upstream's own wording (`826.14M`) |
| `usage_ranking_percent` | Where the account ranks by usage |
| `most_active_day` | The busiest day and what it consumed |

This data **needs no M Plan subscription**: the endpoint is an account one, read with the OAuth bearer, unlike the limit windows, which belong to the subscription.

### Image and video generation (H3)

The plugin page gained a **Generate** panel, which drives MiniMax's **H3 image
model** and **H3 video generation** directly:

- Images: `MiniMax-H3-Image` (and `MiniMax-H3-Image-Highspeed`), with an
  aspect ratio and a 1K / 2K / 4K area
- Video: `MiniMax-H3-Max` (the default) or `MiniMax-H3`, where the length,
  the resolution and the aspect ratio are listed **for the model that was
  chosen** (H3 takes 4–15 seconds and 2K, H3-Max takes 5–15 seconds and at
  most 768P; both take 480P / 720P / 768P, but 720P allows only the 16:9 and
  9:16 aspect ratios)

Both go through the endpoints the open platform's own documentation gives:

```
POST https://api.minimax.cn/v1/images/generations          # text to image, synchronous
POST https://api.minimax.cn/v2/video_generation           # create a video task, asynchronous
GET  https://api.minimax.cn/v2/query/video_generation/{id}  # poll the task
```

**No key has to be configured.** The generation endpoints want the open
platform's API key (`sk-cp-…`), and that key belongs to the *account*: the
plugin asks `token_plan_credit` with the OAuth bearer — the endpoint it
already reads for the credit balance — and the `api_key` in the answer is
it. Measured on 2026-11-10:

| Request | Credential | Result |
|---|---|---|
| `/v1/images/generations` + `sk-cp-` key | 200, 8.5 s | 1184×880 JPEG, 395 KB, 6401 tokens |
| `/v1/images/generations` + OAuth bearer | 401 `1004 login fail` | the endpoint takes only the API key |
| `/v2/video_generation` + `sk-cp-` key | 200, task `succeeded` after 90 s | 5 s 768P clip, 162745 tokens |

The generated picture is **committed to DSH's own attachment store**
(`ctx.attachments`), so it lives in DSH's storage rather than only in this
browser tab.

#### Two differences from the desktop app, stated plainly

1. **Model-picker image generation is bridged through the chat adapter.** The host's
   `ctx.llm` still exposes only `registerAdapter` for chat adapters and has no
   native image output modality. This plugin bridges `MiniMax-H3-Image` and
   `MiniMax-H3-Image-Highspeed` into the model picker as non-reasoning models
   and intercepts their turns before the chat gateway: it extracts only the
   real user prompt (filtering out plugin/framework context), intercepts
   auxiliary `session-title` / `compaction` calls so they never spend image
   quota, saves the generated bytes under `~/.dsh/minimax-images/` and returns
   a Markdown preview. Selecting an H3 image model also shows an aspect-ratio
   and resolution (1K / 2K / 4K) pill in the composer toolbar, and individual
   prompts can override them inline (`--ar 16:9`, `--2k`, `--n 2`). The plugin
   page and composer **Generate** panel remain available as before.
2. **Video has no carrier in DSH at all.** Across `pi-ai`, `dsh-llm`,
   `dsh-attachment` and `dsh-llm-pi-ai` there is not one video-related
   declaration: no video content block, no attachment media type, no
   rendering. A video can therefore be generated, watched and downloaded in
   the panel, but it cannot join a conversation the way a picture can.

A picture *can* reach a conversation: the host publishes
`ctx.attachments.admitPromptContent()`, so a plugin can complete "generate →
store → durable reference" on its own. But the attachment entry point is a
browser `File` upload and there is **no attachment library** to pick from,
so it still has to travel as part of the next prompt. That last hop is
done in 0.6.1 (see below).

### About token refresh

The OAuth token is valid for about an hour and **the desktop app renews it itself**. The plugin is **read-only** here: it reads `auth.json`, and reads the `auth-state.json` beside it (since 3.1.23 the app records the current login's `generation`, `status` and `storeKind` there) to judge whether that credential still belongs to the app's current login. The plugin never starts a login and never signs out. It writes only after you press a button yourself: switching either credit flag, or spending a reset card you picked.

> Why it no longer renews the token for the app: the authorization server **rotates** the refresh token, so a successful renewal has to be written back; and the app now trusts the credential only when `auth.json` and `auth-state.json` agree on `generation`, so writing back outside the app's own lock leaves the two files disagreeing and the app reports `error` and asks you to sign in again. **The cost**: when the app is closed and the token has expired, the plugin no longer renews it on its own — open the app once.

> The conclusion of this section is the opposite of what 0.2.x reported ("the quota cannot be displayed"). The investigation at the time guessed endpoint paths from English semantics like `credits` / `quota` / `summary`, but the real API uses the `commerce` / `membership` vocabulary of the billing domain, so every guess missed; the path was later pinned down by reading the URL the desktop app really calls every day out of its own runtime logs (`%APPDATA%\MiniMax\logs\api-*.log`).

## Known limitations

- **Only the China region (`agent.minimax.cn`) is supported**. Whether the international gateway works is **unverified** — please do not infer that other regions are supported from this.
- **Whether reasoning can be turned off is declared per model upstream, and the plugin only follows it**. Today's catalog declares `M3` as `switchable` (it can be turned off) and `M4` and `M3.1-Flash` as `forced_on` (it cannot, so the time to first token is higher than for non-reasoning models); if upstream declares a model `forced_off` (it must stay off) or `hidden` (no thinking control is offered), the plugin publishes it that way and offers no level that would contradict the declaration.
- **The model list is a built-in fallback when you are not signed in**. The picker still shows the two built-in entries `M3` and `M3.1-Flash` in that state, but they cannot really be called; once you sign in, the list switches to the live upstream catalog. Judge availability by the result of an actual call.
- **Credits only cover the granted/purchased MiniMax Code credits**; they do not include the Open Platform wallet balance or the purchased credit pool, and the plugin never converts money into credits.
- **The balance is an account-level number**, so the difference between two reads includes concurrent spend from the other MiniMax Code clients; the consumption of this machine alone is the token count and the equivalent cost in the pill.
- **The equivalent cost is an estimate converted at the public price list**, not an actual charge; MiniMax publishes no exchange rate between tokens and credits.
- **When the OAuth token expires the credit pill is temporarily unavailable**. With the desktop app's sign-in, open MiniMax Code once and let it refresh itself (the plugin only reads; it does not refresh for the app); with the plugin's own sign-in, the plugin renews it with its own refresh token (the server rotates the refresh token, and the plugin writes the new pair back to its own file). This does not affect model traffic.
- **The check-in needs an account that is entitled to it.** The check-in is an upstream entitlement; the plugin only presses the button for you. When the server says "not claimable now", the plugin says so — it does not retry or work around it.
- **The automatic claim is off by default**, and it only asks when the server explicitly says the day can be claimed, at most once a day. Whether to turn it on, and whether that is within MiniMax's terms of service, is your call.
- **No settings card is provided**. The plugin does not register a card on the DSH settings page; the interface it adds is a single pill in the composer tool row (**drawn only while this plugin's model is selected**) and a small card on the plugin page.
- **The upstream APIs are non-public** and may stop working when MiniMax updates its client. If the balance API breaks, the pill shows "credits unavailable", which does not affect model traffic.
- **Image input depends on the host's attachment service.** The catalog declares the `image` modality (`M3`, `M3.1-Flash`), but turning a durable attachment into request bytes is the host's job: without that service the plugin still loads and serves text, and only image requests are refused.
- **The context window is declared as the gateway's real ceiling (1,000,000), not the 512,000 in the catalog.** Upstream's `limit.context` is the *default* window and the billing tier boundary (input above 512k costs more); the largest entry of `context_window_options` is the ceiling the gateway enforces. Measured on 2026-10-25: 946,206 tokens were served normally, 1,050,000 were refused (`invalid params, context window exceeds limit (2013)`). Declaring 512,000 meant every turn of a long conversation was reported as `pi-ai detected context overflow` — while the model had answered perfectly well and the reply was thrown away.
- **The device code flow needs `account.minimax.cn` to be reachable**, and the browser that authorizes it has to be able to sign in to a MiniMax account. On some restricted networks the authorization page cannot be opened.

## How to read the version number

The plugin follows semantic versioning, and **each level means the same thing** — so the version number says what to expect:

| Version | What it means |
| --- | --- |
| **patch** (x.y.**z**) | a defect is fixed. **No new configuration key, no interface change.** The existing surface and behaviour stay; one thing that was wrong is now right. |
| **minor** (x.**y**.0) | a **user-visible** capability is added, or the shape of an existing message changes. **No interface change**; the meaning of the existing configuration keys is unchanged. |
| **major** (**x**.0.0) | a breaking change: the meaning of an existing configuration key changes, the surface is rearranged enough to need re-learning, or the host interface it depends on has moved on. |

Every entry in the changelog opens with why it is that level, and with **what this release deliberately did not do** — the boundaries are worth knowing more than the features, so they come first.
## Changelog for this fork

This fork restarts its version numbers at `0.1.0`. The section below it is the upstream history up to `0.11.0`, kept as it was for reference. Each entry opens the same way: why it is that level, and what the release deliberately did not do.

### 0.8.2 (2026-12-20)

> The version is **patch**: this release fixes one defect — a credential the authorization server explicitly rejects with `invalid_grant` used to be retried every five minutes, and the card kept saying "Credential refused — retrying at ...". No new configuration key, no interface change.

#### Accounts whose renewal is permanently refused stop spinning

- **Read the server's reason**: on `HTTP 400/401`, `refreshPluginCredential` reads the OAuth error code (`error` / `error_description`) from the token endpoint's response and carries only the code into the message (e.g. `续期失败: HTTP 400 invalid_grant: ...`); tokens themselves stay redacted.
- **`invalid_grant` is recorded as permanent**: when `blockAccount` sees `invalid_grant` it sets `credentialDead: true` and drops `blockedUntilMs`; the account is then never available again, `isAvailable` keeps it out of rotation, `ensureAccountCredential` no longer exchanges it for a token, and `markAccountFailure` will not turn the mark back into a five-minute retry.
- **Other refusals are unchanged**: a plain `HTTP 400/401` without `invalid_grant`, a 5xx, or a dropped connection still clears after the original five-minute wait.
- **A successful test or sign-in clears the mark**: a successful `poolTest` membership read or a successful `login-poll` sign-in deletes `credentialDead`; `unblockAccount` clears it too.

#### Deliberately not done

- **No automatic sign-in**: `invalid_grant` means the refresh token is dead and only a fresh sign-in can fix it; the plugin will not try to sign in on the user's behalf.
- **No change to the token endpoint or request signing**: the refresh request is unchanged; only the error code in the response body is parsed.

### 0.8.1 (2026-12-19)

> The version is **patch**: this release fixes one defect — switching accounts carried credits into another account's slot, and the dialog credit read 0. No new configuration key, no interface change.

#### Credits follow their owner, not "the current account"

- **Each slot remembers who it belongs to**: the module-level read variables used to be written back to whichever account `pool.currentId` pointed at. A switch changes `currentId` before its awaits finish, so an in-flight read of the old account wrote its balance into the new account's slot, swapping or zeroing balances. The variables now carry `activeSlotId` (the account they actually belong to) and writes land only in that slot.
- **A switch moves the slot at once**: `activateAccount` calls `useSlot(id)` before changing `currentId`, so the next read starts from the new account's slot instead of the old one.
- **In-flight reads never write to the wrong owner**: `refreshCredits` records the account it started for, checks both `currentPoolAccount()` and `activeSlotId` before applying, drops the result on a mismatch, writes only to the owner's slot, and re-checks before mirroring into the module variables.
- **Check-in and claim likewise**: `refreshSignin` and `performClaim` write results to the slot of the account they started for and only touch the panel while that account is still active; `revokePluginCredential` clears only the revoked slot.
- **Removing the current account moves the slot first**: `poolRemove` calls `useSlot(next)` before continuing.

#### Deliberately not done

- **No change to credit endpoints or refresh cadence**: automatic/manual refresh and the 401 renewal replay stay as they were.
- **No change to the pool file format**: only in-memory slot ownership changed.

### 0.8.0 (2026-12-18)

> The version is **minor**: this release rearranges the first row of the plugin page — the Plan column on the right is gone, and the daily check-in block moves up next to the credits. No new configuration key, no interface change.

#### The first row is now credits plus check-in

- **Removed the Plan column** at the top right of the main card (the one that used to read "response carried no rate-limit windows").
- **Moved the daily check-in up to the first row**: the check-in block no longer sits below the credits card, it sits beside it as the second column; its style now comes from the caller instead of carrying its own divider.
- **Plan information is not lost**: the quota and Plan details are still in the plugin details page under the collapsible "diagnostics" section.

#### Deliberately not done

- **No change to the check-in logic or endpoints**: request signing, "record only once it lands" and the 401 renewal replay all stay as they were.
- **No Plan code removed**: the Plan row and the quota notices are still used by the details page.

### 0.7.9 (2026-12-17)

> The version is **patch**: this release fixes one defect — the daily check-in kept "succeeding" without ever crediting points. No new configuration key, no interface change.

#### Check-in: signed requests, and only record a claim once it lands

- **Signed the way the desktop app (3.1.26) signs**: the server answers an unsigned check-in/status request with a success-shaped body that credits nothing; the plugin then recorded the day as claimed and never retried. Requests now carry the desktop query fields (`unix`, `timezone_offset`, `desktop_version`, ...), the `yy` / `x-signature` / `x-timestamp` headers and the desktop UA, and claimed points actually land (all six pool accounts credited 400 points in the live check).
- **Server cycle is authoritative**: the local `lastClaimDay` no longer skips a claim — a value written by the old version is exactly the claim that never landed. Whether today is claimable is decided by the server's `signin/status` cycle.
- **Record a claim only after it lands**: after the claim response the plugin re-reads today's status and writes `lastClaimDay` only when it says claimed; otherwise it reports "签到未到账，今日仍可领取" and leaves the day retryable for the next sweep.
- **401 renewal replay unchanged**: the claim goes through `callWithRenewedCredential`, so a stale token is still force-renewed once and retried.

#### Deliberately not done

- **No change to the check-in cycle or points rules**: still one cycle per day, 400 points, same expiry rules.
- **No signing added to other account endpoints**: only the sign-in status and claim calls are signed.

### 0.7.3 (2026-12-12)

> The version is **patch**: this release fixes one defect — a renewal race could mark a healthy account as refused and force a re-login. No new configuration key, no interface change.

#### The pool: no more forced re-login from renewal races

- **One renewal per account at a time**: the refresh token rotates on every exchange (the old one is single-use). The status poll refreshes credits and sign-in together, and model requests renew too, so several tasks could send the same old refresh token at once: the first succeeded and rotated it, the second was refused with the now-dead token, and the account was wrongly marked invalid and signed out. Renewals are now de-duplicated per account — only one request runs at a time and the rest await and share its result, so an account can no longer sign itself out.

#### Deliberately not done

- **No change to renewal timing or lifetime**: still renew two minutes before expiry, tokens still valid for twelve hours.
- **No change to 401 self-healing or the sign-in cache**: 0.7.0/0.7.2 behaviour is untouched.

### 0.7.2 (2026-12-12)

> The version is **patch**: this release fixes one defect — a stale "claimable" state after re-login or a successful claim. No new configuration key, no interface change; the existing surface and behaviour stay, only the display no longer lags behind the server.

#### Sign-in card: shows the real state right after re-login or a claim

- **No more lingering "claimable"**: the sign-in cycle is cached locally and the status poll has a five-minute TTL. After re-login (replacing the current account) or a successful claim, the pre-claim "claimable" panel lingered until the TTL expired, looking as if check-in needed two or three clicks — the points had already arrived, only the display was stale. Both operations now clear the cached cycle and timer, so the next status poll immediately reads the authoritative server state and the card shows "claimed" at once.

#### Deliberately not done

- **No change to claim/renewal logic**: claim requests, 401 self-healing and credit refresh are unchanged; only the display cache is cleared.
- **The TTL is unchanged**: the status poll is still five minutes; key operations just invalidate it once.

### 0.7.1 (2026-12-12)

> The version is **patch**: this release fixes one defect — the account pool disappeared when credits were unavailable. No new configuration key, no interface change; the existing surface and behaviour stay, only the pool that should not have been hidden is shown again.

#### The pool: no longer hidden when credits cannot be read

- **Switch accounts even when credits are unavailable**: the plugin page used to fall back to a minimal branch whenever the balance could not be read, drawing only the credit card and the generation panel and leaving the pool out — exactly when an account is in trouble and switching matters most. Now the pool stays visible and fully usable (add/delete/switch/test/check-in) even when the balance cannot be read.

#### Deliberately not done

- **The credit read is unchanged**: the balance is still read as before and still shows "unavailable" when it fails; this release only keeps the pool visible alongside it.
- **The generation panel is untouched**: it never depended on the balance, so its behaviour is unchanged.

### 0.7.0 (2026-12-11)

> The version is **minor**: this release **changes** what happens after the upstream refuses a credential (HTTP 401). Instead of waiting five minutes only to hit the same token again, the plugin now forces one refresh with the refresh token and transparently retries on success; an account is marked refused only when the refresh token itself is dead. No field was added or removed, and `status.pool.accounts[].blockedReason` keeps its meaning.

#### The pool: sessions killed early upstream now heal themselves

- **401 forces a refresh and a replay**: the plugin used to decide whether to renew only from the local expiry (two minutes early). When the server ended a session ahead of that, the token still looked valid locally, so the same dead token was sent again and again, the account was marked refused, and only a manual re-login brought it back. Now any account API (sign-in panel, credits, claim, and the current account's credits/sign-in) responds to a 401 by forcing one refresh and replaying the call with the new token — the account comes back on its own, with no Test button and no re-login.
- **Only a dead refresh token really refuses**: the forced refresh returns `signed-out` and marks the account refused only when its refresh token is also dead (renewal returns 401/400 or there is no refresh token). Refresh tokens rotate, so the new token is written back to the credential file and the pool and persisted every time.
- **Coverage**: `claimPoolAccount`, `refreshPoolAccountCredits`, `refreshCredits`, `refreshSignin` and `performClaim` all share one "401 -> refresh once -> replay" path instead of each merely marking the failure.

#### Deliberately not done

- **No unbounded retry**: each API call forces at most one refresh and one replay; a second failure falls through to the existing refusal counter, so there is no loop against the upstream.
- **The check-in window and refusal counter are unchanged**: a refused account still returns to the pool after five minutes, and a terminal refusal still needs consecutive rejections.
- **No automatic re-login**: when the refresh token is truly dead, the device-code sign-in still needs your confirmation in a browser.

### 0.6.0 (2026-12-10)

> The version is **minor**: this release only **adds** a user-visible refresh button and a `creditError` field on `status.pool.accounts[]`. No existing key changes meaning, and the rest of the interface is unchanged.

#### The pool: every account's credits can be refreshed

- **Latest credits without switching accounts**: the background now refreshes every non-current account's balance every two minutes, no longer depending on a check-in or on switching to that account; the current account keeps its existing fifteen-second cadence.
- **A new `Refresh credits` button on the plugin page**: reads every account's balance in one pass and reports one line per account. `Check in all` now also reports each account's latest balance or the reason the read failed, instead of only saying the claim succeeded.
- **Failures say why**: when an account's balance cannot be read, the card shows `Credit read failed: <reason>` rather than presenting a stale number as current. Only a credential the upstream actually refuses (HTTP 401) takes the account out of the pool to wait and retry; an ordinary network failure leaves it eligible.

#### Deliberately not done

- **No all-account read on every status poll**: that would scale requests with account count and slow the card down. Refreshing uses its own background cadence and the manual button.
- **A failed read is not treated as an unusable account**: the reason is shown, but the account stays in rotation — an unreadable balance does not mean a dead credential.
### 0.5.0 (2026-12-09)

> The version is **minor**: this release only **adds** one user-visible setting, the default reasoning level. `status` only **gains** `reasoning`, and `pluginState` only **gains** `defaultReasoningLevel`. No existing key changes meaning, and the rest of the interface is unchanged.

#### Settings: default reasoning level

- The plugin page gains a `Default reasoning level` dropdown beside the `Display` block. Its options are `Follow the model default / Low / Medium / High / XHigh / Max`. The default is **Follow the model default**, which is exactly the old behaviour: every model keeps the upstream `default_effort` it ships with.
- Once a level is chosen, the adapter sets that model's `reasoning.defaultEffort` in the model info it returns; the host then sends it whenever a request names no level. The change takes effect **at once** — nothing to save and no restart (the adapter re-reads the setting on every request).
- **Only models that declare the level use it.** A model whose upstream `effort_options` does not list the level keeps its own default and is never forced to an effort the gateway would reject. In today's catalog `M4` and `M3.1-Flash` declare low/medium/high/xhigh/max, while `M3` offers no effort levels at all (its reasoning is only on/off), so no choice changes M3.
- The choices deliberately exclude `minimal` (pi-ai has it, upstream does not) and `default` (upstream's "default" just means "unspecified", not a level). The page note and the per-model hint say which models the chosen level actually applies to.

#### Deliberately not done

- **The host's `profile.reasoning` was not touched**: it is a single provider-wide value shared by every model, and a model that does not support the level would throw `UNSUPPORTED_REASONING_EFFORT`. The default is written into the adapter's model info instead, decided per model.
- **No `options.reasoningEffort` is swapped in the stream**: `prepareCall` checks that the caller's level equals the one the host resolved, so the change can only happen in the model metadata layer.

### 0.4.0 (2026-12-09)

> The version is **minor**: this release **changes** what happens after a credential is refused — it is no longer a permanent block, and no longer needs a manual "Test" or "Check in all" to come back. `status.pool.accounts[]` only **gains** `blockedUntilMs`, and `blockedReason` is narrowed to "waiting to retry right now". No existing key changes meaning.

#### The pool recovers on its own

- **Refused no longer means retired**: a credential the upstream refused used to be marked with `ACCOUNT_BLOCKED_MS = Number.MAX_SAFE_INTEGER` — only a manual "Test" cleared it. It is now a **timed mark** (`CREDENTIAL_RETRY_MS`, five minutes): when the wait is over the account rejoins the rotation by itself, and is marked again if it is still refused. A credential that really is gone fails the same way every time, so nothing retries forever and nothing stays stuck.
- **Any successful call clears the mark**: a refresh that worked, a read check-in cycle, a claim, a balance read, a sign-in read — all five now lift "credential refused". This is the mechanism the "Test" and "Check in all" buttons used to provide, except the background tick now does it on its own every fifteen minutes.
- **One 401 no longer signs you out**: any single `HTTP 401` used to call `revokePluginCredential()` — delete the credential file and switch accounts. But a gateway restart, or the desktop app and this plugin spending the same rotating refresh token, answer exactly like a revoked credential. A sign-out now requires **two refusals at least three minutes apart** (`REFUSAL_LIMIT` / `REFUSAL_SPAN_MS`); before that the request simply falls through to the next credential source (the desktop app, then the legacy JWT) and nothing is deleted. An account already waiting out a refusal is not counted again by the polls that keep running.
- **The card stops asking for a sign-in once the wait is over**: `status.pool.accounts[].blockedReason` only appears while the wait is running, next to the new `blockedUntilMs`, and reads "Credential refused — retrying at HH:MM:SS". Both fields disappear once the account is tried again and works.

#### The credit panel stops sitting on stale numbers

- **The status route builds the document before sending headers**: `res.writeHead(200)` used to run **before** `await buildStatus()`, so any throw made the second `writeHead` in the catch throw `ERR_HTTP_HEADERS_SENT`, leaving the response unterminated and the client with a truncated body. The document is now built first, and the catch checks `headersSent`. The defect has been there since the route was written; it fired twice in this machine's log.
- **One failing part no longer blanks the card**: `buildStatus` now wraps the balance, sign-in, auth and diagnostics reads in `readOr`. A part that fails degrades to "unknown" (auth reports `reason: "status-unavailable"`) and is recorded in `lastUpstreamError`, while everything else still renders — a card should not go blank because the diagnostics column could not be read.
- **Both caches are dropped at once**: the status response carries `Cache-Control: no-store`, the client fetches with `cache: 'no-store'`, and `CREDIT_TTL_MS` went from 30s to 15s.
- **Switching accounts re-reads immediately**: `activateAccount` now zeroes `lastCreditAtMs` / `lastSigninAtMs`. It used to carry the previous account's timestamps across, so for up to thirty seconds the panel showed the old account's balance.

#### Deliberately not done

- **No automatic re-sign-in**: when a credential really is dead (refused every time), you still press sign in. The device-code flow runs in the browser, and the plugin does not make that decision for you.
- **The five-minute wait is not shortened**: that window exists for the race between the desktop app and this plugin over one rotating refresh token. Making it shorter only retries a dead credential more often; it does not bring it back.
- **"Test" and "Check in all" are still there**: they are just no longer the only way out.
- **`poolClaimAll` keeps its meaning**: it still claims everything claimable in one go; it is simply no longer needed to revive an account.

## Changelog (upstream history, before the fork)

### 0.11.0 (2026-12-06)

> The version is **minor**: this release **adds** user-visible capability (two credit flags, and actually spending a reset card). `status` only **gains** the `preferences` key and `resetCards.cards[]` only **gains** `outBizNo`; the meaning of every existing key is unchanged, and nothing breaks.

#### What upstream changed

Measured on 2026-12-06 against **MiniMax Code 3.1.24** on this machine (`app.asar`, 28,063 files) and by re-probing the upstream endpoints (China region):

- **The allowance and the credits are no longer a single path**: upstream added an **account-level flag**, `token_plan_credit_fallback_enabled` (the interface calls it "use credits once the allowance is reached"), **off by default**. While it is off, a spent weekly allowance **refuses every model call even when the account still holds credits**: `HTTP 429` with `当前已达到 Token Plan 用量上限……开启积分自动消耗。(2067)`.
- **The second flag depends on the first**: `enable_credit_first_for_high_cost` ("paid credits first for image and video") can only be turned on once the fallback is on; upstream's own notice is "请先开启积分消耗".
- **Both flags and the `api_key` arrive in one document**: `GET /backend/account/token_plan_credit` returns `api_key`, `token_plan_credit_fallback_enabled` and `enable_credit_first_for_high_cost` together. The plugin already read that document for the key; it simply never read the two booleans.
- **A reset card can be spent**: `POST /backend/account/reset_card/use` with a `{source_type, out_biz_no}` body (**snake_case**, and the two have to travel **together** — the `card_id` alone is not enough). A success answers `{"outcome":"SUCCESS"}`; a card upstream no longer knows answers `NOT_FOUND`.
- **The list needs paging**: without `page`/`size`, `/reset_card/list` answers `2013 invalid params`.
- **There is no local implementation in the desktop app**: searching the whole asar for `自动消耗` finds one hit (a comment in the error classifier), and `auto_consume` / `credit_auto` / `quotaPriority` find none. This is a server-side account setting; the client only calls those two `PUT`s.
- **The model gateway carries no allowance-priority header**: the priority is decided server-side per account, so the most the plugin can do is read and write the two flags — it cannot reorder the spending.

#### Added

- **A "Spending order" box on the plugin page**: two switches that map to upstream's two `PUT`s. A change takes effect at once — it touches no login state and nothing needs restarting. A read that fails leaves them at **unknown** rather than showing "off".
- **"Paid credits first for image and video" is disabled while the fallback is off**, with the reason written out (upstream refuses it in the same situation). The request that could only be refused never leaves the plugin.
- **A reset card can actually be spent**: because this is the plugin's **only irreversible action**, it takes two presses — the first arms the card, the button becomes "confirm", and only the second press sends anything. A success re-reads the usage once; a failure (say `NOT_FOUND`) says the card was not spent instead of drawing a refusal as a success.
- **`status.preferences`**: `{fallbackEnabled?, creditFirstForHighCost?, updatedAtMs?, error?}`. A missing boolean means **unknown** (upstream did not say), not `false` — "not known" and "off" are different things.
- **`status.resetCards.cards[].outBizNo`**: spending a card needs both `source_type` and `out_biz_no`, and the latter was not parsed before. A card missing that half still shows its deadline but gets no button.
- **The `api_key` and both flags share one read**: they arrive in the same document, and reading twice would be slower and could straddle two different states. Cached for five minutes and invalidated the moment a write succeeds.

#### Fixed

- **The `generate` route answered an empty reply when the work failed**: both the GET and the POST branch of `src/index.ts` **wrote the response head first and awaited the work afterwards**; when the work threw, the `catch` wrote a second head, Node raised `ERR_HTTP_HEADERS_SENT`, the exception escaped the handler, the connection was destroyed, and the caller got an **empty reply** instead of the error. The result is now computed before the head is written. **This has been there since the route was born** — v0.6.4 through 0.10.0 all wrote it the same way — and it went unnoticed because the route tests used a fake `res` that tolerates a second `writeHead`; only a real `ServerResponse` raises. It is now covered by a real `node:http` server.
- **A request that could only be refused was still sent while the first read had not landed**: `creditFirstForHighCost` only blocked when `preferences` had already been read and was explicitly `false`; on a first read `preferences` is `undefined`, so a doomed request went out. That case now **reads once more** before deciding — "not read yet" is not "off", but it is not "on" either.
- **A refused write was taken as a change**: upstream refuses with a non-zero `base_resp.status_code` while the HTTP status stays `200`. The body is read now, the refusal throws, and the switch keeps its previous position.
- **The injected clock was not passed to the preference read in `refresh()`**: `preferencesAtMs` became the wall clock instead of the injected `now`, which made "how long ago it was read" untestable. A test caught it.

#### Deliberately not done

- **No "prefer the 5-hour allowance" switch** — that **is** the default (upstream's own wording: "消耗顺序：{{plan}} > 积分"). What actually blocks people is the credit fallback being off, so that is the flag that was built.
- **No bulk spending and no automatic card picking**: spending one card loses it, so the plugin lists the deadlines and spends only the card you picked, and only after two presses.
- **No automatic resend after a reset**: upstream only restarts the allowance window; the plugin re-reads the usage and stops.
- **No interception of "free credits have a scope"**: upstream's notice is "免费积分（如签到奖励）不可用于{{models}}", but the plugin does not know which models that means, so it shows the sentence instead of pretending to know.
- **No opinion about which flag you should choose**: the defaults and the combination are upstream's call; the plugin reports and forwards them as they are.

### 0.10.0 (2026-12-04)

> This is a **minor** release: it **adds** a user-visible quota-rule notice and
> new model fields, and **changes** how the plugin treats the desktop app's
> login state (**it no longer renews it for the app**). `status.models` only
> **gains** fields, and no existing key changes meaning. **The one breaking
> change is on the module's export surface**: `refreshOAuthCredential` and
> `writeOAuthCredential` are gone — their entire purpose was to write into the
> desktop app's credential file, which is exactly what this release stopped
> doing.

#### What upstream changed

Read from this machine's **MiniMax Code 3.1.23** (`app.asar`) and re-measured
against the upstream APIs (China region) on 2026-12-04:

- **The APIs themselves did not change at all**: 118 model-catalog paths, 39
  membership paths, 11 `credit/details` paths, 12 `token_plan_credit` paths and
  26 `usage_summary` paths, byte-for-byte identical to the 12-03 baseline. What
  changed is **how the app reads those answers**.
- **`thinking_config.mode` gained two values**: `forced_off` (reasoning must
  stay off) and `hidden` (no thinking control is offered). The plugin used to
  recognise only `switchable` / `forced_on` and treated everything else as
  "reasoning forced on" — for these two values that is **wrong in the opposite
  direction**.
- **Some fields have two spellings**: `contextWindowOptions` /
  `contextWindowOptionHints` / `advisorRecommended`, and
  `thinking.effortOptions` / `thinking.defaultEffort`; when both spellings are
  present and disagree, the app **drops the whole field**.
- **The app filters out models with `enabled: false`**, and `model_order` only
  applies to what survives the filter.
- **The app's validation rejects whole blocks**: a level list with duplicates or
  non-strings is dropped entirely, and `default_effort` goes with it; a window
  hint must point at a window the model really offers and its value must be
  `higher_usage`; a thinking form marked `disabled: true` in `variants` is not
  usable.
- **`capabilities` gained two keys**: `max_images_per_request` (a per-request
  image ceiling, which is not the same thing as the attachment count) and
  `support_json_object_output`.
- **The app's credential gained a state file**: `auth-state.json` (`status` /
  `storeKind` / `generation` / `expiresAtMs`). The app trusts `auth.json` only
  when its `generation` matches, and reports `error` when it does not.
- **The catalog request carries parameters**: the app asks for the model
  catalog with `?region=<region>&buildEnv=prod`. With and without them, the
  answer on 12-04 was byte-for-byte identical.

#### Added

- **The plugin page and the pill detail now show the reset cards**: when a
  window is spent, a reset card is the only way to start a fresh one, so its
  **deadline** matters more than most numbers on the card. The plugin reads
  upstream's `/backend/account/reset_card/list` (measured on 2026-12-05: this
  account holds three, one of them labelled "M4发布" by upstream itself),
  lists each card's expiry in the Plan box, and says that one can restart the
  window once the allowance is spent; when the short window is already used up
  the wording says so outright, naming the window the way the server measures
  it. **The plugin never spends one for you** — using an allowance is the
  person's decision, and upstream's `POST /backend/account/reset_card/use` is
  left alone. A card is named in upstream's own words (`extra`, or its
  `source_type` when there is no label), and a read that fails says so rather
  than pretending the account holds none.
- **The subscription expiry carries a countdown**: the Plan box used to name
  the date only, and now says how many days are left as well — a date is
  something to look up, a day count is something to act on.
- **A notice that "the weekly allowance is not the 5-hour allowance"**: on Go /
  Explore / Build, **M4, image and video draw on the weekly allowance only and
  leave the 5-hour window untouched**, while every other model draws on both;
  on Scale every model is weekly-only. The notice has one wording per
  `plan.tier` and appears in the plugin page's Plan box and in the pill's
  detail panel (the rule comes from the
  [official usage rules](https://platform.minimax.io/docs/m-plan/usage-rules)
  and the [M Plan overview](http://platform.minimax.cn/docs/m-plan/intro), not
  from the plugin).
- **The catalog is requested the way the app requests it**:
  `?region=<region>&buildEnv=prod`. The day upstream answers differently per
  environment, the plugin gets the same answer the app does.
- **The model list shows more upstream fields**: the per-request image ceiling
  (`max_images_per_request`) and upstream's own `hint` text.
- **M4 is in the price list**: the equivalent-cost conversion now covers
  `MiniMax-M4` (input ¥5 / output ¥20 / cache read ¥0.3, per million tokens,
  official China-region prices). **No** high tier was invented for it — only
  M3's ">512k doubles" rule is published.
- **Both spellings are read**, and a conflict drops the whole field exactly as
  the app does; `thinking.effortOptions` / `thinking.defaultEffort` are read
  too.
- **Models with `enabled: false` no longer appear in the picker**.

#### Fixed

- **`forced_off` / `hidden` are no longer treated as "reasoning forced on"**: a
  `forced_off` model offers only "off" — if upstream lists a `none-thinking`
  form the request carries `thinking: {type: "disabled"}`, and if it does not
  the model is published as one that does not reason; a `hidden` model is given
  **no level at all** (not even "off"). The app's own parser answers `invalid
  parameter` to a request that contradicts the mode, so the plugin has to make
  that request **impossible to send**.
- **The plugin no longer renews the desktop app's token** (the most important
  behaviour change in this release): a renewal rotates the refresh token, so a
  successful one has to be written back; and since 3.1.23 the app validates
  `generation` against `auth-state.json`, so writing back outside the app's
  lock leaves the two files disagreeing and the app reports `error` and asks
  you to sign in again. **The cost**: when the app is closed and the token has
  expired, the plugin no longer renews it on its own — open the app once. The
  plugin now **reads** `auth-state.json` and gives a specific reason
  (`desktop-token-expired` / `store-not-file` / `inconsistent`) instead of one
  vague "expired" — and the plugin page shows that sentence.
- **The wrong record was read when the credential file held several**: it used
  to take `Object.values(records)[0]`; it now prefers the record whose
  `clientId` is `mcode-public` and whose `generation` matches the app's state
  file.
- **Validation now matches the app's**: a duplicated or invalid level list, a
  hint pointing at a window that does not exist, and a thinking form marked
  `disabled` are no longer half-read and half-used.

#### Deliberately not done

- **The full "locked renewal + write `auth-state.json` in step + handle the
  `refresh/` log" protocol was not implemented**. It would have to cooperate
  with the app's cross-process lock, and a failure could still cost the user
  their login; read-only is the only approach that cannot break the login
  state.
- **`options.reasoningSummary` is not sent upstream**: pi-ai carries it in each
  request's `thinkingDisplay`, and the plugin's provider profile cannot reach
  that option. **Read and reported in `status.models`, but neither sent nor
  shown in the interface** — sending a guessed value is worse than not sending
  one.
- **M3's reasoning switch was not changed**: it is still `switchable` and
  behaves as in 0.9.0.

### 0.9.0 (2026-12-03)

> This is a **minor** release: upstream updated twice this month, so the plugin
> **adds** user-visible capabilities (a new model, reasoning effort levels) and
> **changes** the order of the model list and one block of the plugin page.
> **No interface changes** — `models` and `plan` in `status` only **gain**
> fields, and the meaning of every existing key is unchanged; `status.activity`
> is a new key of its own.

#### What upstream changed

Measured on 2026-12-03 (`agent.minimax.cn`, China region):

- The model catalog went from two models to **three**, adding
  **`MiniMax-M4`**. Upstream marks it `advisor_recommended` and writes
  `model_order` as `MiniMax-M4, MiniMax-M3.1-Flash, MiniMax-M3` — **the
  recommended model first**.
- Each model now carries more: `capabilities` (attachment count, inline
  image/video size, request body size), `variants` (thinking forms),
  `effort_options` and `default_effort` (reasoning effort),
  `context_window_options` and `context_window_option_hints`, and
  `thinking_config.default_value`.
- The catalog answer now carries a TTL of its own: `ttlSeconds: 300`, plus
  `version: 1.0`.
- The account answer carries more too: `model_display` (the access state of
  each model), `managed_model_group_display` (the limited-time activity), and
  the plan's `plan_type`, `will_renewal`, `can_upgrade`, `next_plan_name`,
  `upgrade_action`, `is_pro_builder`, `is_migrated_to_op`, `op_group_id`,
  `token_plan_combo_id`, `pending_credit`, `purchase_source` and
  `daily_login_gift_credit_remaining`.

#### Added

- **`M4` is in the catalog.** The plugin pulls the catalog live, so `M4`
  appears without waiting for a plugin release. The **built-in fallback
  list** gained it too, so the model picker still offers `M4` when the
  catalog cannot be fetched.
- **The models are in upstream's order.** The plugin used the order the
  models were *keyed* in (`M3`, `M3.1-Flash`, `M4`); upstream's own order is
  `M4` first. The list now follows `model_order`, so the model upstream
  recommends comes first.
- **Reasoning effort is selectable.** `M3.1-Flash` and `M4` declare
  `effort_options: [default, low, medium, high, xhigh, max]`, so the plugin
  sets `compat.forceAdaptiveThinking` and pi-ai sends
  **`thinking: {type: "adaptive"}`** with the chosen level in
  **`output_config.effort`** (the gateway accepts it — measured). pi-ai's
  default was the budget form `thinking: {type: "enabled", budget_tokens}`,
  which carries **no** effort. The host now offers **only** the levels
  upstream declares: `minimal` is hidden, and `xhigh`/`max` appear because
  upstream declares them.
- **The plugin page shows the limited-time activity.** Upstream now publishes
  `managed_model_group_display` (measured as "half price during the quiet
  hours", 23:00 to 09:00), and the plugin shows it — it decides what a
  request costs right now. The documentation used to say "the catalog carries
  no promotion-shaped field, so the plugin draws no activity badge"; that is
  still true **of the catalog**, but the activity arrives in the **account**
  answer, so the badge is taken from there.
- **The plugin page lists the models**, with what upstream now says about
  each: the recommended marker, the reasoning levels, the attachment limit,
  and whether **this account** may use it (`model_display`'s
  `access_state`, passed through verbatim rather than through a vocabulary of
  the plugin's own).
- **The catalog is kept fresh for upstream's own TTL.** Upstream states 300
  seconds in the answer, and the plugin now uses that to decide when to fetch
  again (its own 5 minutes is only a floor).
- **The plan is described in full**: renewal, upgrade, migration state and
  the rest, as upstream states them.

#### Fixed

- **Listing the "turn thinking off" variant does not mean the gateway accepts
  it.** Measured, `M3.1-Flash` and `M4` both list `none-thinking` in
  `variants`, yet the gateway refuses them both with `400 ... requires
  adaptive thinking`. The plugin therefore keeps following
  `thinking_config.mode` (`switchable` may be turned off) and does **not**
  switch to judging by `variants` — doing so would turn the "off" switch on
  those two models into a time bomb.
- **A pre-existing test failure on Windows, unrelated to this change**:
  `tests/image-model.spec.ts` asserted that the Markdown contains the
  *unescaped* path, while the implementation escapes `~`, spaces and
  parentheses by design. A Windows temporary directory is an 8.3 short name
  (`ADMINI~1`) and contains a `~`, so the test failed only here. The
  assertion now escapes the same way the implementation does.

#### Deliberately not done

- **No invented effort levels for `M3`.** Upstream declares no
  `effort_options` for it, so the plugin invents none: its thinking form and
  its levels are left exactly as they were.
- **No "turn thinking off" from `variants`** — see above; `variants` is not
  trustworthy on that point.
- **No translating `access_state` into the plugin's own wording.** Upstream's
  word is passed through unchanged: upstream may add another state at any
  time, and a vocabulary of the plugin's own would simply be wrong.
- **No price display.** The catalog still carries no price field (the
  conclusion in `docs/ACCOUNT-ENDPOINTS.md` stands), so the plugin does not
  say what a request cost.
- **The context window of `M3` is untouched.** `M3` and `M3.1-Flash` have a
  512k default window and a 1M ceiling; `M4` has a 400k default window and
  the same 1M ceiling. The plugin still declares the **ceiling** — declaring
  the default would report every conversation past 512k as a context
  overflow on every turn.

### 0.8.0 (2026-11-25)

> This is a **minor** release: it adds one user-visible capability (choosing
> the video model) and changes the shape of a generation failure's message.
> **No interface changes** — the `generation` block of `status` only **gains**
> fields, and the meaning of every existing key is unchanged.

#### Added

- **The video model is now a choice**: `MiniMax-H3-Max` or `MiniMax-H3`, with
  the former as the default. This is not decoration — measured 2026-11-25, a
  `Go` plan is **refused `MiniMax-H3` outright**: submission answers
  `HTTP 402`, the task ends `failed`, and `error.code` is `2068`, "your Token
  Plan tier does not include this model; upgrade to use it", while four
  `MiniMax-H3-Max` tasks all succeeded at the same moment. The panel used to
  hard-code `MiniMax-H3` into the request, so **anyone on Go pressed "Generate
  video" and it failed, every time**.
- **The video options are listed for the model that was chosen**: H3 takes
  4–15 seconds (the panel used to start at 5 and was missing 4) and offers 2K;
  H3-Max takes 5–15 seconds and stops at 768P. Both take 480P / 720P / 768P.
  Choose H3-Max and **4 seconds and 2K are no longer offered** — it refuses
  them, and an attempt that is certain to be refused is a button pressed for
  nothing.
- **720P appears only with an aspect ratio it accepts**: 720P takes `16:9` and
  `9:16` and nothing else, answering `invalid params, resolution 720P only
  supports ratio 16:9 or 9:16 (2013)` for the rest. Choosing 720P narrows the
  aspect ratios to those two.
- **The `adaptive` aspect ratio** only means something when a first frame is
  given; a text-only call is refused with `t2va … must give an explicit ratio
  and may not use adaptive`, so the panel does not list it.

#### Fixed

- **A failed task now says why, in the upstream's own words**: the task query
  carries `task.error.{code,message}`, which the plugin did not read, so a
  failure could only show a generic "generation failed". The reason is now
  passed through and shown as it arrived — including the 2068 text above. Note
  that the `code` there is the **string** `"2068"`, not a number; it is
  normalised before being classified.
- **The plan gate is classified as a plan gate**: `402` carries both "out of
  balance" and "your plan does not cover this", and classifying by
  `error.type` (which is `insufficient_balance_error` in both cases) said "out
  of balance" every time. The upstream's wording now wins — plan/upgrade words
  mean "plan", balance/exceeded words mean "quota", and only an unrecognised
  402 falls back to "plan".

#### Deliberately not done

- **H3 is not hidden from accounts that cannot use it.** The plugin has no way
  to read "which models this account may use"; hard-coding "Go cannot use H3"
  would turn into a new wrong answer the day someone upgrades. Both models are
  offered and the upstream answers — and its answer is now actually visible.
- **`2K` is not offered on H3-Max.** It is absent from the set the endpoint
  itself lists, and never watched to succeed. Better to show one option fewer
  than one that cannot work.
- **`adaptive` is not accepted quietly.** It holds only for image-to-video, and
  the panel is text-only for now; it comes back when a first-frame entry does.

### 0.7.2 (2026-11-20)

> The version is **patch**: "the model catalog stayed on the built-in list and could not say why" is fixed. No new configuration key, no interface change.

- **Fixed "the catalog was read once"**: the model catalog used to be read **only when the plugin started**. If the credential was not ready at that moment — the desktop app had not written its file yet, or the token was being renewed — the read never happened and the built-in list was served **for the whole session**, with no second attempt and no reason to show. Every status read now brings the catalog up to date in the background (with an interval, so a poll never becomes a request storm), and it recovers as soon as the credential is there.
- **The trust interval and the retry interval are now separate**: a **live** list is trusted for five minutes (the upstream rarely changes it and re-reading costs a request); a list that is **not** live may be re-read every thirty seconds — the retry used to be blocked by the trust interval as well, which amounted to never retrying.
- **The reason for a failure is no longer wiped by the very call that needed it**: the fallback is installed first and the reason written after; the other order let the call that replaced the snapshot take the reason with it.

### 0.7.1 (2026-11-15)

> The version is **patch**: two problems introduced in 0.7.0 are fixed. No new configuration key, no interface change.

- **Fixed "the credit balance disappeared"**: wiring the display switch in 0.7.0 put `useStatus()` after the component's conditional return — React tracks hooks by call order, and a hook whose count differs between renders collapses the whole component in a real React. The collapse is what made the balance vanish. The hook now runs before any conditional return. **The lesson is pinned**: one case asserts the hook-before-return structure, and the balance is verified across the three-render sequence (shown, hidden by provider, back) that used to break. The harness here is a forgiving fake React and cannot reproduce the crash itself — the structural guard is the strongest pin available, and its comment says so honestly.
- **Fixed "the diagnostics section looks wrong"**: it was a monospaced text dump, out of step with the rounded sub-cards around it. It now matches them: the same rounded box, spanning both columns, ordinary rows of label and value in the regular typeface; only the upstream's own words stay collapsed and monospaced — that is quoted evidence, not a style choice.

### 0.7.0 (2026-11-15)

> The version is **minor**: a new "Diagnostics" section and a switch for showing the balance in the composer, and a different shape for the message a failed generation shows. **No interface change**; the meaning of the existing configuration keys is unchanged.

#### Added

- **A "Diagnostics" section on the plugin page**: a read-only list of facts — the plugin version, the region, the upstream hosts, how the plugin is signed in, where the model catalog came from, which pieces of the host it found (eight of them), and **the upstream's own words about its most recent failure**. The one reason it exists is that **it can be copied into an issue as it stands**: there is no control in it that changes anything. The host's own version is **not** in it, because the host does not hand its version to a plugin — a line that had to be guessed would be worse than no line.
- **A "show the credit balance in the composer" switch**: on by default. Turning it off hides the balance in the pill and changes nothing else; it can be turned back on at any time.

#### Changed

- **A failed generation now says three things instead of one**: ① what to do (by the kind of failure); ② **that this request may already have been charged for** (when a video task was submitted and could not be read back); ③ **the upstream's own words**, collapsed, quoted rather than paraphrased.
- **Failures are classified** into `credentials` / `parameters` / `subscription` / `quota` / `rate-limited` / `upstream` / `local`, each with its own remedy. The classification reads the failure's *shape* (the HTTP status and the wording) rather than its code — a code is a number some other system chose, and the day it is renamed or withdrawn, a classifier keyed on it would quietly stop matching, while one keyed on what the failure *is* keeps working.

#### Deliberately not done

- **The session-title requests are not diverted to a lighter model.** The host sends one per new session, and it goes to the main model. Measured (2026-11-15): **our upstream catalog holds two models** (`MiniMax-M3` and `MiniMax-M3.1-Flash`, both with a 512K context, a 128K output and reasoning), there is **no lighter one**, and the catalog carries **no price field** — so there is no way to tell what diverting them would save. A change with no measured evidence behind it is not made.
- **No cooldown for the failures that spent nothing.** Only the ones where the upstream may have accepted the work, and may have charged for it, are held back; a bad parameter, a missing sign-in and a request refused locally cost nothing and may be retried at once.
- **No host version in the diagnostics.** The host does not offer its version to a plugin; that line could only be guessed.
- **No "drop the tools for this model" fallback.** Letting a model quietly lose every tool is harder to notice than an error.

#### Testing

- New: `tests/failure.spec.ts` (9), `tests/generation-cost.spec.ts` (7), `tests/failure-wording.spec.ts` (5), `tests/diagnostics.spec.ts` (6), `tests/control-layers.spec.ts` (6).
- **Mutation checks**: every fix in this release was reverted on its own to confirm the matching case turns red. All seven mutations of the classifier and all four of the cost distinction were caught. One mutation of the cost distinction **survived at first** — the case exercised the HTTP-failure branch while the mutation changed the "the answer was not JSON" one. Adding a case for that road caught it. It is exactly what "the test passed but was not proving what it claimed" looks like.
- The protocol findings moved into `docs/` (published with the package): H3 generation, the account endpoints, the credentials and the error taxonomy, each fact carrying the date it was measured.

### 0.6.9 (2026-11-13)

- **The oldest supported DSH moved from `0.2.1-rc.2` down to `0.1.6-alpha.2`.** The old floor was a conservative value, not a technical one. This release searched the host packages' published history version by version and, for every host capability the plugin uses, found the release it first appeared in.
- **The host publishes its own packages under the same version numbers as the desktop** (DSH `0.2.2-rc.1` ships `0.2.2-rc.1` packages), so "which release first had this API" can be answered straight from npm — every row of the compatibility table was read out of the source that host package version actually shipped.
- **Two things set the real floor**: the `plugins.bundle.config` slot the plugin page lives in, and the `cordis.patch` manifest patch that offers the provider in the model picker. Both begin at `0.1.6-alpha.2`. Older hosts only have the plugin manager's own `settings.plugin.item` — a card inside the settings section, on a keyed slot — which is not a plugin page.
- **Older hosts are not useless, they give up one thing at a time** (the README has the full table): from `0.1.3-alpha.2` the models, the credit pill, the generate entry in the composer and a picture reaching the conversation all work, only the plugin page is missing; from `0.1.2-alpha.2` a picture reaches the conversation too, only the draft channel is missing. A host that does not know a manifest field ignores it (the manifest is not validated strictly), so an old host does not refuse the plugin over `cordis.patch` — it merely has no effect.
- The peer dependency floors for the host packages moved to `>=0.1.6-alpha.2` as well, so an older host's own versions satisfy the range. **The lockfile resolves to `0.1.6-alpha.2`** — so every release compiles, builds and runs the whole suite against that oldest host, and the floor is verified on every release.
- The README gained a "Compatibility: the oldest DSH this works on" section (in both languages), with the evidence table and the degradation ladder.

### 0.6.8 (2026-11-13)


- **The plan tier moved into the Plan box**: the tier and the day it ends used to be a row of their own below the two boxes, stretched into a band of empty space. The tier is now the Plan box's headline line, wearing **the balance's own big-number size and height** (20px), and the day it ends stays the small text it was, on the right and on the tier's baseline; the box itself is named "Plan" rather than "Plan allowance".
- **The grid has no hole any more**: the tier row no longer occupies a grid cell, so the check-in and the expiring grants now sit side by side in the second row and both columns are filled — the empty band under the left column and the hole at the bottom right are gone together. The Plan box did not grow by a row either: the tier line takes the place of the invisible number that used to hold the row height open.
- The tier is still **the value the upstream sends** (`token_plan_tier`), not a fixed label: another plan shows its own name, and only an answer without that field falls back to "M Plan subscription".


- **Fixed "Could not send it to the conversation": the session method was never bound.** Before this release the composer's **Generate an image** entry failed *every* time, reporting "Could not send it to the conversation; generate on the plugin page and download it instead." The plugin took `session.prompt` off the session object and then called it as a standalone function:

  ```ts
  const send = binding?.session?.prompt
  return typeof send === 'function' ? { prompt: send } : undefined
  ```

  The host's own `Session.prompt` reaches the gateway **through `this.remote`**:

  ```ts
  result = await this.remote.session.prompt({ ... })
  ```

  Once the method is taken off the object, `this` no longer points at the session but at the `{ prompt: send }` wrapper, so `this.remote` is `undefined` and the call throws `undefined is not an object (evaluating 'this.remote.session')`. The method is now bound back to its session (`beginSubmission` for the same reason), and the picture actually goes out.

  Worth noting: the draft channel in the same file has always written `create.bind(conversation)` — only the send path missed it. And because the send path is tried first, the draft path never runs, so that correct binding could not rescue it.

- **A sent picture now shows up in the conversation.** The plugin used to invent its own `requestId` (`minimax-h3-${Date.now()}`) and hand it to `prompt()`: the model received the picture, but the **conversation showed no such message** — the host wants a local submission echo registered with `beginSubmission()` first, and the prompt to carry the identity that registration mints. The dock now does what the host's own composer does, and the picture arrives as part of that turn.

- **A refusal is no longer read as a success.** A refused prompt resolves with `{ ok: false }` rather than throwing, and the plugin used to treat that as success and clear the note, leaving nothing on screen. The outcome is now read, and a refusal says so.

- **Three new regression cases.** The mock in `tests/generate-dock.spec.ts` used to be an **arrow function that never reads `this`**, so whether the method was bound could not be observed — while the real host reads `this.remote`, and that is exactly the difference. The new cases make the mock read `this.remote` the way the host does, and pin three things: the call keeps the session as its receiver, the prompt carries the identity `beginSubmission` minted, and a refusal is reported. **Revert the fix and they fail at once.**


### 0.6.7 (2026-11-12)

- **Merged PR [#5](https://github.com/JeffTsuiCUG/dsh-minimax-connect/pull/5) by [azsora](https://github.com/azsora)**:
  - **The remaining percent the documented quota endpoint sends is read too**. Once a plan is held, the upstream renamed the window field from the share *used* (`"19%"`) to the share *remaining* (`90`); 0.6.5 already reads both shapes. This PR closes the other gap — when the documented endpoint answers **200 but carries a shape that cannot be read**, the older path is tried too, not only when the request throws.
  - **The surfaces are reworked**: the pill detail and the plugin page card are now rounded sub-cards (balance, limit windows, check-in and expiring grants each in their own), and the generation panel wears the same shell.
  - **Why there are no windows is now named**: instead of one "unavailable", each state is told apart — **not signed in / the sign-in expired / no subscription / the read failed** — and a failed read shows the upstream's own words. That is the part a free account needs most.
  - **"Expiring soon" now covers three days**, and the count and the wording agree (the upstream's lots expire day by day over thirty-odd days; the window is a display choice, not an upstream fact).
- Together with the window fix in 0.6.5, a subscribed account now sees both its five-hour window and its weekly window read correctly.

### 0.6.6 (2026-11-12)

- **The README gained a "Feedback and contributions" section**: an email address (1628451685@qq.com), issues and pull requests, and a note that reports from **free accounts** are the ones most wanted — a subscribed account can read the limit windows and the plan tier, so some problems only show up on a free account and I may not be able to reproduce them here. It also lists what is worth including in a report, and invites a PR for anyone who fixes it themselves.

### 0.6.5 (2026-11-12)

- **Fixed "the limit windows never showed up"**: once a plan is held, the upstream changed the quota endpoint's **field names and its meaning** — from the share *used* (the string `"19%"`) to the share *remaining* (the number `90`). The plugin still read the old names, so the windows either could not be read at all or read as the opposite. Both shapes are accepted now, and what leaves the plugin is always the share *used*: 92% remaining is 8% used. The window length is still derived from the answer's own edges (measured: five hours and seven days) rather than assumed.
- **Added the plan to the card**: the membership answer now names the tier and the day it ends (`token_plan_tier`, `token_plan_expires_at`), and the plugin shows one more line in the pill detail and on the plugin page — "Go · until 2026-12-11". It comes from the same answer as the balance, so it costs no extra request.
- **An account without a plan sees exactly what it saw before**: the plan fields are simply absent there, so the plugin shows nothing about a plan; the windows are still absent, and the card still says "No M Plan subscription (credits only), so there are no usage windows". The new `tests/free-account.spec.ts` pins that whole path for a free account (balance, plan, windows), and `tests/plan.spec.ts` covers the new field shape, the old one and the free account.

### 0.6.4 (2026-11-11)

- **Fixed "the self-check report never appeared"**: the previous version put the self-check in the client half (the card reports what the host offered), but **the server half was never landed** — the status document had no field to carry the report and no route to receive it, so the card reported into nowhere. It is complete now: the report is received by the plugin's own route and appears in the status document as `capability`.
- The episode also exposed a process problem: a few anchors in the patch script missed, and its output was covered by another script in the same command, so a partial application was read as a complete one. **Every patch is now checked individually**, and an end-to-end check was added: the report counts as working only once it has travelled from the card through the route and back into the status document.
- The route-count cases were brought up to date (the host now mounts four routes: status, action, capability, generation).

### 0.6.3 (2026-11-11)

- **"Could not send it to the conversation" now names the missing piece**: delivering a picture needs several pieces of the host — the session identifier, the sessions service, the session binding, a way to send or to hold a draft, and the input box's attachment channel — and they arrive in different ways. There used to be one blanket failure message; each absence now has its own: the host named no session / offers no sessions service / this session is not reachable / it cannot send / it cannot hold drafts / the input box takes no attachments.
- **The plugin checks itself and reports**: the card tells the plugin's own route what the host actually offered when it mounts, so the status document carries that report — working on a failure no longer depends only on the sentence on the screen.
- Also fixed a real defect the tests caught at once: the report referred to the session identifier before it was defined, and the host fires effects early, so the script broke.
- `tests/generate-dock.spec.ts` grows to 8 cases, covering the report's content and the wording when no session is named.

### 0.6.2 (2026-11-11)

- **Fixed "could not send it to the conversation"**: the previous version looked for the session among the slot's props, but the host hands the session to the slot's **injection callback** (the slot is session-scoped), so the identifier was always missing and the picture had nowhere to go. The session is now taken the way the host gives it.
- **One more way to deliver**: when the host offers no session face to send with, the plugin falls back to the input box's own attachment channel — the very road a picture dragged in by hand takes, so it appears in the input box and you press send.
- The picture's arrival is the feedback, so nothing is left on screen and the composer stays clean.
- `tests/generate-dock.spec.ts` rewritten to drive the plugin **the way the host does** (6 cases): the session identifier arrives through the injection, the picture travels as `{type:"image", mediaType, data}` with the prompt, the fallback into the input box when there is no way to send, and the message shown when neither is there.

### 0.6.1 (2026-11-11)

- **A generated picture can now go straight into the conversation**: the composer tool row gained a **Generate an image** entry. Write a prompt, press generate, and the picture is sent as part of this turn — through the host's own road (`ctx.sessions.binding(id).session.prompt(content, mode, signal, requestId)`, the very call the send button makes), so the host validates it, commits it as a durable attachment and treats it as an ordinary message.
- A host that exposes no session face gets a plain "could not send it to the conversation" instead of a silent failure, and the plugin page's panel keeps working regardless.
- Added `tests/generate-dock.spec.ts` (4 cases) pinning: the entry is registered in the tool row, it declares the `sessions` service, the picture travels as `{type:"image", mediaType, data}` (raw base64, no data-url prefix) together with the prompt, and the message shown when there is no session to send to. All 252 cases pass.

### 0.6.0 (2026-11-11)

- **Added H3 image and video generation**: the plugin page gained a **Generate** panel that drives MiniMax's `MiniMax-H3-Image` (text to image) and `MiniMax-H3` (video) directly. It goes through the endpoints the open platform's documentation gives (`POST /v1/images/generations`, `POST /v2/video_generation` plus polling `/v2/query/video_generation/{id}`), and **no key has to be configured**: the generation endpoints want the account's own open-platform key, and the plugin gets it by asking `token_plan_credit` with the OAuth bearer — the endpoint it already reads for the balance.
- **Generated pictures are committed to DSH's own attachment store** (`ctx.attachments`), so they live in DSH's storage rather than only in a browser tab.
- The choices (aspect ratio, area, length, resolution) are published by the server, and they are the ones the upstream really serves.
- **Measured** (2026-11-10): a picture in 8.5 s, 1184×880 JPEG / 395 KB / 6401 tokens; a 5 s 768P video whose task reached `succeeded` after 90 s, 162745 tokens. The generation endpoints take only the API key and refuse the OAuth bearer (`1004 login fail`) — every step of that chain is pinned by tests (new `tests/generation.spec.ts`, 12 cases).
- **The differences from the desktop app, stated plainly**: H3 **cannot appear in the model picker like an ordinary model** (the host's `ctx.llm` has a single chat-adapter registration point, and the model descriptor has no output-modality field), and **video has no carrier in DSH at all** (not one video-related declaration across the four packages). A picture can reach a conversation, but the attachment entry point is a browser upload with no library to pick from, so it still has to travel as part of the next prompt — that last hop is planned for the next release.

### 0.5.10 (2026-11-10)

- **Removed the `awesome-dsh-plugin-submission/` directory**: the listings are no longer maintained, the draft entry in it was merged into the official registry long ago, and the rules it described are spelled out in the upstream `contributing.md`. Keeping it only suggests it is still needed. The README's mention of it is gone as well — where the changelog mentions the directory, the text stays but the link does not, so no dead link is left behind.

### 0.5.9 (2026-11-10)

- **README**: every reference to a repository that no longer exists (it now answers 404) is gone — the inspiration section, the sibling-plugin table and its section, and the acknowledgements. The practice it established and the sibling projects that followed it are still described, and every repository link left in the README was checked to be alive.
- **README**: the marketplace section now states the situation as it stands — all twelve listing pull requests are closed, the forks opened for them are cleaned up, those directories are not being worked on, and distribution runs through npm and this repository's releases. The two registries that still carry an entry (the official registry and dshbase) are still listed. The npm package ships the README, so this change needs a release to reach the package page.

### 0.5.8 (2026-11-10)

- **Fixed "M3's reasoning could not be turned off"**: the plugin used to declare "reasoning cannot be disabled" for *every* reasoning model, on the grounds that the gateway refuses `thinking: {type: "disabled"}` with `400 ... requires adaptive thinking`. That refusal only holds for a `forced_on` model: the upstream catalog states `thinking_config.mode` per model, and `MiniMax-M3` is `switchable` (measured: the disabled form is accepted, 200) while `MiniMax-M3.1-Flash` is `forced_on` (measured: 400). Each model is now handled as upstream describes it: **M3's reasoning levels now include "off"**, and picking it really does stop the reasoning — fewer tokens, lower latency. M3.1-Flash is unchanged and the option still does not appear.
  Upstream's `effort_options` (six levels for M3.1-Flash: default/low/medium/high/xhigh/max) are parsed and recorded but **not wired**: pi-ai's level mapping still dispatches the budget form, and reaching those six levels would switch the whole request shape, which this change does not do.
- **New "account usage profile"**: reads the open platform's `GET /backend/account/token_plan/usage_summary` (a constant this plugin had defined and never used). The card shows the consecutive days of use, the active days in the window, the tokens consumed in it, the usage ranking and the busiest day. It describes the *account*'s history, which is a different thing from the token count the pill reports for this host.
- **Says why there are no limit windows**: an account without an M Plan subscription gets `2062 no active token plan subscription` from upstream (already recognised in 0.5.7). The card now states that outright instead of leaving the reader to assume a failed read.
- **Endpoint survey**: every one of the twenty account-domain endpoints the desktop app calls each day was mapped — **nineteen of them are readable with the OAuth bearer and need no subscription at all**. What a subscription buys is not more endpoints but two things: the limit windows and a larger allowance.
- Added `tests/usage-profile.spec.ts` (16 cases) plus reasoning-mode cases in `tests/catalog.spec.ts` / `tests/adapter.spec.ts`. All 236 cases pass.

### 0.5.7 (2026-11-10)

- **The quota readout now uses the open platform's documented endpoint**: the plugin read `/backend/account/token_plan/remains_percent`, and that path now answers every account with an empty `success` — it no longer even carries a `model_remains` field — so the readout showed nothing for anyone and said nothing about why. It now reads `GET /v1/token_plan/remains`, the endpoint the open platform's own M Plan documentation names. That endpoint asks for the **open platform's API key** rather than the OAuth bearer; the key comes from the `token_plan_credit` response and is remembered between reads.
- **"No subscription" is no longer reported as a failed read**: upstream answers an account without an M Plan subscription with `2062 no active token plan subscription` — credit packages carry no rolling windows of their own. The plugin now reports that as what it is. The balance, the check-in and the model calls are untouched by it.
- The older path is kept as a **fallback**: an account whose open platform hands out no key still gets whatever the old path can give.
- Fixed a misfire that came with it: the quota endpoint is asked with the open platform's plan key, so a 401 there means the *key* is wrong, not that the person's credential was revoked. It used to feed the "was this credential revoked" check, which could sign someone out over a bad key. That check now reads only the account-domain endpoints (membership and credit ledger).
- Added `tests/quota-endpoint.spec.ts` (13 cases) pinning: how the plan key is obtained, the documented endpoint being asked with the key rather than the OAuth bearer, `2062` counted as "no subscription" rather than an error, the fallback to the older path when there is no key, and the key being fetched once. All 209 cases pass.

### 0.5.6 (2026-11-09)

- **Fixed "every model request fails while credits and check-in still work"**: the two features read two different credential files. The model gateway only knew the plugin's own sign-in and the **legacy JWT** an older desktop app left behind (`local-runtime.auth.json`), while current installs store an OAuth grant instead (`auth/prod/<region>/mcode-public/auth.json`, an `mmoat_` token). Once the legacy JWT expired, the gateway answered every request with `401 auth failed` — and because credits read the OAuth file, the card showed a healthy balance beside a dead model. The gateway now tries, in order: the plugin's own sign-in → **the desktop app's OAuth grant** → the legacy JWT, taking the first that works.
- **Fixed a revoked token never prompting a new sign-in**: revocation does not change the locally recorded expiry, and the refresh check **looked only at that expiry**, so a dead token was used forever, every request answered `401`, and the card kept claiming a sign-in with no way back. An account endpoint answering `401` now forces one refresh; when the refresh itself is refused (`400`/`401`/`invalid_grant`, or a credential that carries no refresh token) the credential is deleted, the cached views of the account are dropped, and the card asks for a new sign-in. **A network error or a `5xx` is not a revocation** — a bad minute upstream must not sign anyone out.
- **Fixed the status card reporting a working machine as expired**: the card's sign-in state read only the legacy JWT, so it said `expired` even when the gateway worked. It now describes **the credential the gateway will actually use**, and adds `credential-revoked` / `credential-expired` hints that point at the card's own sign-in button instead of "sign in to the desktop app and restart DSH".
- Added `tests/revoked-credential.spec.ts` (6 cases) pinning: the credential is dropped and the card goes signed-out after a `401`, a refusal yields a "sign in again" remedy, a `503` leaves the credential alone, a plugin-only sign-in reports as signed-in, the OAuth grant wins over the legacy JWT, and the status document never leaks a token. All 193 cases pass.

### 0.5.5 (2026-11-06)

- **New "rate-limit windows" readout**: reads the open platform's `GET /backend/account/token_plan/remains_percent` (found in the desktop app's own traffic, likewise undocumented) and shows the plan's **5-hour window** and **weekly window** with used percentages and a reset countdown. Window lengths are derived from the response's own edges, never hard-coded.
- The endpoint belongs to the account domain and **accepts only the OAuth token** (desktop app or plugin sign-in); a JWT answers `1016 invalid api key`. The read rides the credits poller with independent failure handling.
- Shown in the pill detail and the plugin page card; `tests/rate-limit.spec.ts` pins parsing, URL, failure handling and the polling wiring.
### 0.5.4 (2026-10-29)

- **Fixed long conversations being reported as context overflow**: upstream's `limit.context` (512,000) is the *default* window and the billing tier boundary, while the ceiling the gateway enforces is the 1,000,000 in `context_window_options`. Declaring 512,000 meant that once a conversation crossed that line, *every* turn was reported as `pi-ai detected context overflow` — even though the model answered normally and the reply was discarded. The window is now declared as the ceiling the gateway actually enforces.
- The built-in fallback roster (used when the catalog cannot be fetched) now declares 1,000,000 as well.
- Four new cases pin the window parsing: the largest of `context_window_options` wins, upstream's `limit.context` is the fallback, a malformed option list is ignored, and the fallback roster does not claim 512k.

### 0.5.3 (2026-10-25)

- **Fixed image input**: an upload used to fail every time — `pi-ai image input requires the durable attachment service` (`UNSUPPORTED_CONTENT`). The catalog always declared `image` among a model's input modalities, but the plugin built its `PiAiAdapter` without `resolveAttachments` or `resolveImageAccess`, so pi-ai had no way to turn a durable attachment reference into request bytes and refused the call before it reached the gateway. The plugin now reads the host's `attachments` service on demand and maps an attachment's host path into the current execution world with `fs.processPathFromHostPath`; a host that offers no attachment service gets `undefined` for both hooks, and text-only calls are unchanged.
- New `tests/image-input.spec.ts` pins how both hooks resolve, the path mapping, and the "no attachment service still loads" case; `peerDependencies` gains `@deepseek-ai/dsh-attachment`.
- Measured against the live gateway: a 2×2 PNG sent to `M3.1-Flash` came back answered correctly (`inputTokens: 316`).

### 0.5.2 (2026-10-21)

- **An icon for the plugin page**: a new `icon.svg` (48×48, under 800 bytes) ships with the package, declared as `"icon": "./icon.svg"` in `package.json`. The host reads it as a data URL and draws it on the plugin page instead of the default placeholder.
- **Chinese and English title and introduction**: new `locale/en.json` and `locale/zh.json` (the host reads the language files in the package root's `locale/` directory, with the English file as the anchor). The plugin page used to show the package name `dsh-minimax-connect` and the mixed-language description from package.json; the title is now `DSH Connect MiniMax Code` and the introduction comes in both languages.
- **The interface follows the host's language**: neither the composer nor the plugin-page slot carries a translator in its standard props, so the copy always came from the built-in Chinese fallback — Chinese labels even in an English host. The bound locale is now injected into both slots, so an English host shows English.
- `exports` gains `./locale/*` (the host resolves the language files through it) and `files` gains `locale` and `icon.svg`.

### 0.5.1 (2026-10-20)

- **The balance follows the selected model**: moved from the dock below the input box to the **composer tool row beside the model picker**, gated by the host's `modelSelection` projection — the readout is drawn **only while a `minimaxcode` model is selected**, and selecting another connector's model (workbuddy, for instance) hides it entirely, polling included (following `dsh-connect-trae`).
- **`engines.dsh` narrowed to `>=0.2.1-rc.2 <0.3.0-0`**: only the tier actually tested is claimed; the previous `>=0.1.7-rc.1` reached too far.

### 0.5.0 (2026-10-20)

- **Added "sign in on your own"**: the plugin can sign in to MiniMax Code with the OAuth device code flow, so it no longer depends on the desktop app being installed and signed in. You confirm in your own browser, the plugin never sees a password, and the credential lives in the plugin's own file rather than the client's directory.
- **Added "daily check-in"**: reads the upstream seven-day cycle (400/400/400/1000/400/400/1000 = 4000 credits per round), shows the day's state and the expiring grants, and offers a manual "Claim" and a "Claim daily on its own" switch that is **off by default**.
- **Corrected by measurement**: the `mmoat_` token works against **both** the model gateway and the account endpoints (the previous documentation said the OAuth token was refused by the gateway — that was wrong), so one sign-in covers models, credits and the check-in.
- The plugin now mounts two routes: the status route the card reads, and a POST route for the actions (claim, sign-in, the setting), which is **loopback-only**.

### 0.4.2 (2026-10-19)

- **Discoverability**: the npm description is now bilingual, the keywords were completed (`dsh`, `credits`, `usage`, …), and the repository description and topics were updated to match.
- Added `awesome-dsh-plugin-submission/` to the repository: the market entry draft and the rules it has to follow.
- Added an English README ([README.en.md](README.en.md)).

### 0.4.1 (2026-10-19)

- **Fixed the ledger paging parameter**: the endpoint **accepts** `page` and then **ignores** it; the parameter it actually reads is `page_number`. An account with more than a hundred lots used to collect the same page over and over.
- **Corrected the expiry rule**: "29 days after the grant" was an artifact of reading a UTC grant time against a UTC expiry time. The real rule is **thirty calendar days after the day it was granted** (at midnight in the account's own timezone). Some lots run a full year, so the expiry is always read from the response's `expire_at_ms`.
- Two statements were corrected as well: expiry does **not** zero a lot's `remaining_amount` (it can leave a small negative residue) — it excludes the expired lot from the balance instead; and the ledger total equals the balance digit for digit while the account is idle, so a difference between two samples is real consumption in between.

### 0.4.0 (2026-10-19)

- **Added "credits about to expire"**: credits are granted one lot at a time and each lot expires on its own (thirty calendar days after the day it was granted). The plugin reads the credit ledger `GET /minimax-cloud/api/v1/credit/details` and shows, in the **plugin page** and in the pill, the credits expiring within 7 days and within 30 days, the nearest expiry date, and a list of expiring lots.
- **Only lots that still have a balance are counted**, so that lots which are "used up but about to expire" are not counted as a loss.
- **Plugin page card**: a new card under "Settings → Plugins → DSH Connect MiniMax Code" (balance, granted/purchased split, expiry distribution, expiring lots, consumption on this machine and equivalent cost); the list itself shows a one-line summary.
- **The pill and the card share one state store and one poller**, so multiple interfaces do not request the account API repeatedly.

### 0.3.0 (2026-10-19)

- **Added the credit balance display**: the pill under the composer input box shows the remaining MiniMax Code credits (granted/purchased split); expanding it shows the consumption between two reads, the tokens accumulated on this machine, and the equivalent cost converted at the official price list.
- **Added usage metering**: the `usage` of every request is taken from the upstream response itself, accumulated locally and converted into money.
- **Located the account API**: found the `POST /matrix/api/v1/commerce/get_membership_info` the desktop app really calls every day, and **overturned the 0.2.x conclusion that the quota could not be displayed** — the reason is at the end of "Credit balance and usage".
- **Adjusted the token strategy**: the model gateway uses the JWT, the account API uses the desktop app's OAuth token; when the latter expires, the plugin refreshes it with the refresh token the app already stored and writes it back in the client's original format, which leaves the desktop app's login state intact.
- **First release with a browser-side plugin**: adds `lib/client.js` (a classic script) that registers a single composer dock pill. **A DSH restart is required after the upgrade**.

### 0.2.3 (2026-10-19)

- **Synced with upstream model changes**: MiniMax retired the two older models `M2.7` and `M2.7-highspeed`; the test model that had been rolling out anonymously (codename "space bunny" / 太空兔) was released as **`M3.1-Flash`**. The current live upstream catalog is `M3` and `M3.1-Flash`.
- The built-in fallback list and the documentation were updated accordingly. **Signed-in users see the model change without updating the plugin** (the list comes from the live upstream catalog); this release only brings the signed-out fallback, the tests and the docs in line with upstream.

For earlier versions, see [GitHub Releases](https://github.com/JeffTsuiCUG/dsh-minimax-connect/releases) and the [npm version list](https://www.npmjs.com/package/dsh-minimax-connect?activeTab=versions).

## Marketplace listing and presentation

The plugin ships an installable `dsh.bundle` manifest and is published to npm — **npm is the installation path**:

```bash
dsh plugin --profile desktop add dsh-minimax-connect
```

The directory of the community plugin marketplace (`dshmarket`) is generated from the [Awesome DSH Plugin](https://github.com/awesome-dsh-plugin/awesome-dsh-plugin) registry, and this plugin's entry is in it ([#8110](https://github.com/awesome-dsh-plugin/awesome-dsh-plugin/pull/8110) listed, [#8380](https://github.com/awesome-dsh-plugin/awesome-dsh-plugin/pull/8380) refreshed), so it also shows up in the DSH plugin centre.

**Other directories**: entries were submitted to several awesome lists as well, but those projects see little maintenance; the entries and the forks opened for them have been cleaned up and are **no longer maintained**. Distribution runs through npm and this repository's Releases.

| Channel | State |
|---|---|
| [awesome-dsh-plugin](https://github.com/awesome-dsh-plugin/awesome-dsh-plugin) (the registry behind `dshmarket`) | Listed |
| [dshbase](https://github.com/ylwl1997/dshbase) | Listed (automatic scan) |
| Other awesome lists | No longer maintained; entries and forks cleaned up |

Marketplace screenshots are declared, per the current convention, by the **`screenshots.json` in the plugin's own repository root** (the registry's `data/screenshots.json` is a fallback from the old convention, and no new keys are added there). This repository **does not ship screenshots yet**, so the file does not exist; once there are some, put `screenshots.json` in the repository root (an array of relative image paths) and the marketplace card will pick them up.

> **Since 0.5.1 the readout lives in the composer tool row (beside the model picker) and is gated by the host's `modelSelection` projection**: the balance belongs to the provider the next request will actually use, so it sits where that selection is made — and it hides entirely, polling included, when another connector's model (dsh-connect-workbuddy, for example) is selected. This follows `dsh-connect-trae`, whose `ComposerPointsGate` returns null for every provider but its own.
>
> The tool row is a shared slot and can in principle be crowded out (a sibling plugin lost a reading this way in `workbuddy` issue #62; trae's answer is a second seat). **This plugin registers the tool-row seat only**; the ambient dock is a proven fallback should crowding ever occur.

## Uninstall

```bash
dsh plugin --profile desktop remove dsh-minimax-connect
```

## Development

```bash
pnpm install
pnpm test        # unit tests + host integration tests
pnpm typecheck   # type check
pnpm build       # build
```

The build depends on `@earendil-works/pi-ai`, which must resolve to the same version as the host's `dsh-llm-pi-ai` (currently `0.85.x`), otherwise the types are incompatible.

The UI half (`src/client.ts`) is compiled separately by `tsconfig.client.json` into a **classic script** (`lib/client.js`): the host loads the client bundle with a `<script>` tag, and an ESM output would break Web startup outright (`Cannot use import statement outside a module`), so there is deliberately no bundler here and no bundled React — React comes from the host's browser module table.

**`lib/` is build output that is tracked in version control**, not a generated artifact. This is deliberate: a git-source install gets the repository content as it is, and without `lib/` pnpm decides the package "needs to be built" and triggers `prepare`, which is then blocked by the build-script allowlist. After changing the source, rebuild and commit:

```bash
pnpm build && git add lib
```

## Similar plugins

These plugins follow the same idea — **reuse the login state your local desktop app already has and bring the model into DSH** — with no separate API key to configure. They were written independently by different authors and are not affiliated with this project.

| Plugin | Data source | Daily check-in for free quota | Quota / usage display |
|---|---|---|---|
| **dsh-connect-trae** | Trae (China + international) | ✅ China region | ✅ Work / general credit overview |
| **dsh-qoder-connect** | Qoder (China + international, PAT) | ✅ 100 Credits per day | ✅ Sidebar quota card + breakdown |

> Each plugin's check-in rules, quota basis and limitations are defined by its own documentation. The readings above come from the same machine and only represent the state at that time; they are not a promise.

### [dsh-connect-trae](https://github.com/dingminhua/dsh-connect-trae)

Connects a locally signed-in Trae to DSH; the China and international versions can be used at the same time. The China version supports a daily check-in to claim credits, and provides a read-only overview of Work / general credits. Note that Trae's check-in is limited to "once per device per day".

```bash
dsh plugin --profile desktop add dsh-connect-trae
```

### [dsh-qoder-connect](https://github.com/masknull/dsh-qoder-connect)

Connects Qoder through a personal access token (PAT), with independent configuration for the two regions. It signs in automatically every day to claim 100 Credits of compute quota, the check-in time can be customized (10:00 by default, UTC+8), and it makes up for a missed check-in on startup; it also shows the quota in the sidebar with a per-package breakdown.

```bash
dsh plugin --profile desktop add dsh-qoder-connect
```

## Feedback and contributions

If something does not work, or is awkward to use, please reach me in whichever way suits you — **I read all of them**:

- **Email**: <1628451685@qq.com>
- **Open an issue**: <https://github.com/JeffTsuiCUG/dsh-minimax-connect/issues>
- **Fix it and send a PR**: <https://github.com/JeffTsuiCUG/dsh-minimax-connect/pulls>

**Reports from free accounts are the ones I most want.**

A subscribed account can read more of the upstream (the limit windows, the plan tier and its expiry), so some problems only ever show up on a **free** account and I may not be able to reproduce them here — and the same is true in the other direction. If the free version fails to **connect**, reads nothing, or behaves differently than you expect, that is exactly the half I cannot see on my own, and hearing about it helps far more than a reproduction from a subscribed account.

When you report something, these save a round trip:

- the DSH version and the plugin version
- the full error text (not just "it failed")
- what you did to get there, and what the plugin page showed
- if it is about your account, the status the plugin page reported

Fixing it yourself is even better — just open the PR. The format does not matter much; a commit message and a comment that say what changed and why is enough.

## Contributors

- **[eghrhegpe](https://github.com/eghrhegpe)** — raised the request for a plugin-page icon and Chinese/English copy ([#1](https://github.com/JeffTsuiCUG/dsh-minimax-connect/issues/1)). It became 0.5.2: the plugin page has its own SVG artwork, the title and the introduction come in both languages, and the interface follows the host's language.
- **[qzz19970504](https://github.com/qzz19970504)** — found and fixed the wiring gap that made every image upload fail ([#3](https://github.com/JeffTsuiCUG/dsh-minimax-connect/pull/3)): the catalog declared the `image` modality, but the adapter never connected the host's durable attachment service, so pi-ai refused image requests before they were sent. The fix became 0.5.3.
- **[lulunick](https://github.com/lulunick)** — found the real reason the "Generate an image" entry failed **every** time: the plugin took `session.prompt` off the session object and called it as a standalone function, so `this` pointed at the wrapper instead of at the session — and the host's own `Session.prompt` reaches the gateway through `this.remote`, which made the call throw `undefined is not an object`. With the methods bound back to their session the picture actually goes out; he also added the local submission echo the host asks for (`beginSubmission()` — the plugin used to invent its own `requestId`, so the model received the picture and the conversation showed nothing) and reports a refusal honestly (the host resolves with `{ ok: false }` rather than throwing). The test's mock now reads `this.remote` the way the host does, which is what makes all three observable ([#7](https://github.com/JeffTsuiCUG/dsh-minimax-connect/pull/7)). It became 0.6.8.
- **[azsora](https://github.com/azsora)** — three changes from one person ([#4](https://github.com/JeffTsuiCUG/dsh-minimax-connect/pull/4), [#5](https://github.com/JeffTsuiCUG/dsh-minimax-connect/pull/5), [#6](https://github.com/JeffTsuiCUG/dsh-minimax-connect/pull/6)): first he found the plan's rate-limit endpoint in the desktop app's own traffic and wired the 5-hour and weekly usage windows into the credit pill and the plugin page, deriving the window length from the response's own edges rather than hard-coding it (0.5.5); then he found that the official quota endpoint had renamed its window field and inverted its meaning (the share used became the share remaining), closed the gap where a 200 with an unreadable shape never reached the older path, and reworked the pill detail and the page card into rounded sub-cards that say why there are no windows (0.6.7); finally he moved the plan tier into the Plan box as its headline line, at the balance box's own big-number size, and left no hole in the grid (0.6.8).
- **[raj601822-debug](https://github.com/raj601822-debug)** — made the H3 picture models actually show up in the host's model picker ([#8](https://github.com/JeffTsuiCUG/dsh-minimax-connect/pull/8)): an `LlmAdapter` that only serves the picture path bridges `MiniMax-H3-Image` and `MiniMax-H3-Image-Highspeed` into the selector, which is what makes "switch models mid-conversation and draw something" possible. The prompt is taken only from messages whose `source.kind === 'user'`, with the host's injected blocks stripped, and calls that arrive with `purpose: 'session-title' | 'compaction'` answer locally instead of reaching the upstream, so titling and compaction do not spend a generation. The declared 1,000,000-token window looks absurd but is forced by `compaction-basic`, whose trigger is `min(W × 0.8, W − O − 65536)` — a small window makes that negative and the host would ask to compact from the very first turn. He also added the aspect-ratio and resolution pill in the composer (inline `--ar 16:9`, `--1k|--2k|--4k` and `--n 2` are recognised too), with the choice stored in `~/.dsh/.minimaxcode-state.json`. It became 0.8.0.
- Plugin author: **[JeffTsuiCUG](https://github.com/JeffTsuiCUG)**

## Acknowledgements

- **[dingminhua/dsh-connect-workbuddy](https://github.com/dingminhua/dsh-connect-workbuddy)** — another implementation in the same direction; this plugin's **plugin structure and provider registration** follow it.
- [dingminhua/dsh-connect-trae](https://github.com/dingminhua/dsh-connect-trae) — the same author's DSH plugin, useful as a reference for the DSH plugin structure.

> The projects listed under "Similar plugins" are the work of independent developers. They are not affiliated with or endorsed by this project, and each one follows its own license and disclaimer.

## License

[MIT](./LICENSE)
