"use strict";
/**
 * The browser half: the credit balance, in the composer and on the page.
 *
 * The host loads a client bundle as a classic script and calls
 * `window.__ModuleLoader__.load`, handing the factory a `require` that
 * resolves against the browser's own module table. React therefore comes from
 * the host — this file installs no React of its own, and ships no bundler
 * output: it is a script, so it can be dropped into the page as-is.
 *
 * Two surfaces read the same data: a pill in the composer's dock, and a card
 * on the plugin's own page. Both read it through one store with one ticker,
 * so the account API is asked once per interval no matter how many surfaces
 * are on screen.
 */
;
(function bootstrapMinimaxCodeClient() {
    const BUNDLE_NAME = 'dsh-minimax-connect';
    const NAMESPACE = 'dsh-minimax-connect';
    const STATUS_PATH = '/plugins/dsh-minimax-connect/status';
    const ACTION_PATH = '/plugins/dsh-minimax-connect/action';
    const GENERATE_PATH = '/plugins/dsh-minimax-connect/generate';
    const CAPABILITY_PATH = '/plugins/dsh-minimax-connect/capability';
    const POLL_INTERVAL_MS = 20000;
    /**
     * The provider id the host side registers with `llm.registerAdapter`.
     *
     * Duplicated here on purpose: this half is a classic script that cannot
     * import the host's module, and the id is the one the projection reports.
     */
    const MINIMAX_PROVIDER_ID = 'minimaxcode';
    const zh = {
        title: 'MiniMax Code',
        balance: '积分 {total}',
        free: '签到积分',
        purchased: '购买积分',
        consumed: '上次读取后消耗',
        tokens: '本机累计 {count} tokens',
        cost: '等效金额 ≈ ¥{amount}',
        updated: '更新于 {time}',
        unavailable: '积分不可用',
        loading: '加载中…',
        expired: '登录态已过期',
        signedOut: '未登录 MiniMax Code',
        expiring: '即将过期',
        expiringIn: '{amount} 积分 · {date} 到期',
        expiringNone: '3 天内没有积分到期',
        expiringSoon: '30 天内到期 {amount} 积分',
        expiring3d: '3天内过期',
        expiringAmount: '{amount} 积分',
        nextExpiry: '最近到期日',
        creditsBox: '积分',
        planTitle: 'Plan',
        usageTotal: '累计',
        loginTitle: '登录',
        loginPlugin: '已在插件内登录',
        loginDesktop: '使用 MiniMax Code 桌面 App 的登录态',
        loginSignedOut: '未登录',
        loginPending: '等待你在浏览器里确认',
        loginCode: '设备码',
        loginOpen: '打开授权页面',
        loginPolled: '我已授权，检查一下',
        loginStart: '登录 MiniMax Code',
        signinTitle: '每日签到',
        signinToday: '第 {day} 天 · {points} 积分',
        signinClaimed: '今日已签到',
        signinClaimable: '今日可签到',
        signinUnavailable: '签到信息不可用',
        signinCycle: '一轮共 {points} 积分',
        signinLast: '上次签到 {day}，{points} 积分',
        signinAuto: '每天自动签到',
        signinClaim: '签到',
        claimableToday: '今日可签到',
        usageWindow: '{duration}限额',
        resetIn: '{duration}后',
        planNoSubscription: '未订阅 M Plan（仅积分包），因此没有限额窗口',
        quotaNoticeModels: 'M4、图片、视频只消耗周额度，不占用 5 小时额度；其他模型两个额度都消耗。',
        quotaNoticeAll: 'Scale 档：所有模型都只消耗周额度，不占用 5 小时额度。',
        displayTitle: '显示',
        showPill: '在对话输入框显示积分余额',
        reasoningTitle: '默认推理等级',
        reasoningLevelLabel: '未指定推理等级时使用的档位',
        reasoningAuto: '跟随模型默认',
        reasoningHint: '只有声明了该档位的模型会采用它，其余模型沿用自身默认（M3 不提供分档推理）。',
        diagnosticsTitle: '诊断信息',
        diagnosticsHint: '这一栏是只读的，可整段复制进 issue，它不会改变任何设置。',
        diagnosticsPluginVersion: '插件版本',
        diagnosticsRegion: '区域',
        diagnosticsHosts: '上游地址',
        diagnosticsAuthSource: '登录来源',
        diagnosticsCatalogSource: '模型目录来源',
        diagnosticsCapability: '宿主能力',
        diagnosticsLastError: '最近一次上游错误',
        failureCredentials: '登录凭据被拒绝。请在插件页重新登录 MiniMax Code。',
        failureParameters: '请求的参数被上游拒绝。请调整提示词或选项后重试。',
        failureSubscription: '账户没有可用的订阅套餐，因此调用被拒绝。请确认 M Plan 订阅是否生效。',
        failureQuota: '账户的额度已用尽。请等待额度恢复，或查看套餐的限额窗口。',
        failureRateLimited: '上游正在限流。请稍后重试。',
        failureLocal: '请求没有发出，因此没有产生任何消耗。',
        failureUpstream: '上游拒绝了这次请求。请把下面的原文一并反馈，以便定位。',
        failureCharged: '本次请求可能已被上游计费，请勿立即重试。',
        failureUpstreamDetail: '上游原文',
        planGeneric: 'M Plan 订阅',
        planExpires: '{date} 到期',
        planExpiresIn: '{date} 到期（还有 {days} 天）',
        resetCardsTitle: '重置卡',
        resetCardsCount: '持有 {count} 张',
        resetCardGeneric: '重置卡',
        resetCardExpires: '{date} 到期',
        resetCardReminder: '额度用完后可用它重置限额窗口',
        resetCardReminderNow: '{window} 限额已用完，现在可以用它重置',
        spendTitle: '消耗顺序',
        spendOrder: '先用订阅额度（5 小时与周额度），用尽之后才动用积分 —— 这个顺序由上游固定，插件改不了。',
        spendFallback: '额度用尽后使用积分',
        spendFallbackHint: '关掉时，额度一旦用尽，请求会被上游直接拒绝（错误码 2067），哪怕账户里仍有积分。',
        spendHighCost: '图片与视频优先消耗付费积分',
        spendHighCostHint: '只影响生成接口。需要先开启上面那一项。',
        spendNeedFallback: '请先开启「额度用尽后使用积分」',
        spendUpdated: '已更新',
        spendFailed: '设置没有更新成功：{error}',
        spendUnknown: '上游没有给出这两个开关的状态 —— 不知道不等于关着，所以这里不画勾。',
        resetTitle: '重置额度',
        resetHint: '重置卡是账户里的一次性额度重置。用掉就没了，而且会过期 —— 所以要挑一张最该用的。',
        resetEmpty: '账户里没有可用的重置卡',
        resetAvailable: '可用 {count} 张',
        resetCardLine: '{name} · {date} 到期',
        resetUse: '用这张卡重置额度',
        resetConfirm: '确认用掉这张卡？',
        resetWorking: '正在重置…',
        resetDone: '已用掉一张重置卡，额度窗口已重置',
        resetFailed: '重置没有成功：{error}',
        generateTitle: '生成',
        generateImage: '图片',
        generateVideo: '视频',
        generatePrompt: '描述你想要的画面',
        generateAspect: '画幅',
        generateArea: '清晰度',
        generateDuration: '时长',
        generateResolution: '分辨率',
        generateRatio: '画幅',
        generateRun: '生成',
        generateRunning: '生成中…',
        generateVideoRunning: '视频生成中，约需 1–2 分钟…',
        generateImageDone: '图片已生成',
        generateVideoDone: '视频已生成',
        generateDownload: '下载',
        generateSaved: '已存入 DSH 附件库',
        generateFailed: '生成失败',
        generateHint: '生成走 MiniMax 的开放平台，用的是你账号自己的额度。图片会并存进 DSH 的附件库。',
        generateToChat: '生成图片',
        generateToChatHint: '生成的图片会作为这一轮消息的一部分发给模型。',
        generateSent: '图片已发送到对话',
        generateDrafted: '图片已放入输入框',
        generateSendFailed: '无法发送到对话，请到插件页生成后下载。',
        generateNoSession: '宿主没有给出会话标识，无法定位对话。',
        generateNoSessions: '宿主没有提供会话服务，无法定位对话。',
        generateNoBinding: '当前会话不可达（宿主没有给出它的绑定）。',
        generateNoPrompt: '当前会话不支持发送消息。',
        generateNoDraft: '当前会话不支持草稿附件。',
        generateNoInput: '输入框不接受附件。',
        imageOptionsTitle: 'H3 生图参数',
        imageOptionsLabel: '画幅 {aspect} · {area}',
        imageOptionsHint: '选定后即刻生效；也可在提示词里写 --ar 16:9 --2k --n 2 单次覆盖。',
        poolTitle: '账号池',
        poolHint: '多个账号轮流服务：当前账号被限流、没积分或被拒时自动换号。每日签到按账号各领一次。',
        poolEnable: '启用账号池（自动决定用哪个账号）',
        poolEmpty: '还没有账号。点「新增账号」用设备码登录一个。',
        poolAdd: '新增账号',
        poolClaimAll: '全部签到',
        poolRefreshAll: '刷新积分',
        poolRefreshDone: '积分已刷新',
        poolCreditError: '积分读取失败：{error}',
        poolWorking: '处理中…',
        poolCurrent: '当前',
        poolCredits: '{total} 积分',
        poolBlocked: '凭据被拒，需重新登录',
        poolBlockedRetry: '凭据被拒，{time} 后自动重试',
        poolCooling: '限流中，{time} 后回池',
        poolTodayUnknown: '今日状态未知',
        poolTodayClaimed: '今日已签到',
        poolTodayClaimable: '今日可签到',
        poolNamePlaceholder: '账号名称',
        poolSave: '保存',
        poolUse: '使用',
        poolActivated: '已切换到 {label}',
        poolTest: '测试',
        poolTestDone: '{label} 可用',
        poolRename: '改名',
        poolRenamed: '已改名',
        poolConfirm: '确认删除',
        poolRemove: '删除',
        poolRemoved: '已删除',
        poolFailed: '操作没有成功：{error}',
        poolResultFailed: '{label}：{error}',
        poolResultClaimed: '{label} 领取 {points} 积分',
        poolResultSkipped: '{label} 无需领取',
        poolResultSummary: '共领取 {claimed} 个，跳过 {skipped} 个，失败 {failed} 个',
        imageOptionsSaveFailed: '保存生图参数失败',
    };
    const en = {
        title: 'MiniMax Code',
        balance: '{total} credits',
        free: 'Check-in credits',
        purchased: 'Purchased credits',
        consumed: 'Spent since last read',
        tokens: '{count} tokens used here',
        cost: 'Equivalent ≈ ¥{amount}',
        updated: 'Updated {time}',
        unavailable: 'Credits unavailable',
        loading: 'Loading…',
        expired: 'Sign-in expired',
        signedOut: 'MiniMax Code not signed in',
        expiring: 'Expiring soon',
        expiringIn: '{amount} credits · expires {date}',
        expiringNone: 'No credits expire within 3 days',
        expiringSoon: '{amount} credits expire within 30 days',
        expiring3d: 'Expires in 3 days',
        expiringAmount: '{amount} credits',
        nextExpiry: 'Next expiry',
        creditsBox: 'Credits',
        planTitle: 'Plan',
        usageTotal: 'Total',
        loginTitle: 'Sign-in',
        loginPlugin: 'Signed in through the plugin',
        loginDesktop: 'Using the MiniMax Code desktop app sign-in',
        loginSignedOut: 'Not signed in',
        loginPending: 'Waiting for you to confirm in the browser',
        loginCode: 'Device code',
        loginOpen: 'Open the authorization page',
        loginPolled: 'I authorized it — check',
        loginStart: 'Sign in to MiniMax Code',
        signinTitle: 'Daily check-in',
        signinToday: 'Day {day} · {points} credits',
        signinClaimed: 'Claimed today',
        signinClaimable: 'Claimable today',
        signinUnavailable: 'Check-in information unavailable',
        signinCycle: '{points} credits per cycle',
        signinLast: 'Last claim on {day}, {points} credits',
        signinAuto: 'Claim daily on its own',
        signinClaim: 'Claim',
        claimableToday: 'Claimable today',
        usageWindow: '{duration} limit',
        resetIn: 'resets in {duration}',
        planNoSubscription: 'No M Plan subscription (credits only), so there are no usage windows',
        quotaNoticeModels: 'M4, image and video draw on the weekly allowance only — the 5-hour window does not apply to them. Every other model draws on both.',
        quotaNoticeAll: 'Scale: every model draws on the weekly allowance only — the 5-hour window does not apply.',
        displayTitle: 'Display',
        showPill: 'Show the credit balance in the composer',
        reasoningTitle: 'Default reasoning level',
        reasoningLevelLabel: 'The level used when none is chosen',
        reasoningAuto: 'Follow the model default',
        reasoningHint: 'Only models that declare the level use it; every other model keeps its own default (M3 offers no effort levels).',
        diagnosticsTitle: 'Diagnostics',
        diagnosticsHint: 'This section is read-only. Copy it into an issue as it stands; it changes nothing.',
        diagnosticsPluginVersion: 'Plugin version',
        diagnosticsRegion: 'Region',
        diagnosticsHosts: 'Upstream hosts',
        diagnosticsAuthSource: 'Signed in via',
        diagnosticsCatalogSource: 'Catalog source',
        diagnosticsCapability: 'Host capabilities',
        diagnosticsLastError: 'Last upstream error',
        failureCredentials: 'The credential was refused. Sign in to MiniMax Code again on the plugin page.',
        failureParameters: 'The upstream rejected the request parameters. Adjust the prompt or the options and try again.',
        failureSubscription: 'The account holds no plan, so the call was refused. Check whether the M Plan subscription is active.',
        failureQuota: "The allowance is spent. Wait for it to recover, or check the plan's limit windows.",
        failureRateLimited: 'The upstream is throttling. Try again a little later.',
        failureLocal: 'The request never left the plugin, so nothing was spent.',
        failureUpstream: 'The upstream refused the request. Please report the original words below so it can be traced.',
        failureCharged: 'This request may already have been charged for upstream; do not retry it at once.',
        failureUpstreamDetail: 'Upstream words',
        planGeneric: 'M Plan subscription',
        planExpires: 'until {date}',
        planExpiresIn: 'until {date} ({days} days left)',
        resetCardsTitle: 'Reset cards',
        resetCardsCount: '{count} held',
        resetCardGeneric: 'Reset card',
        resetCardExpires: 'until {date}',
        resetCardReminder: 'Use one to restart the limit window once the allowance is spent',
        resetCardReminderNow: 'The {window} limit is spent — use one to restart it now',
        spendTitle: 'Spending order',
        spendOrder: 'The subscription allowance (five-hour and weekly) is spent first; credits only come into play once it is gone. The upstream fixes that order — the plugin cannot change it.',
        spendFallback: 'Use credits once the allowance is spent',
        spendFallbackHint: 'While this is off, a request that lands after the allowance is gone is refused upstream with error 2067, even when the account still holds credits.',
        spendHighCost: 'Spend paid credits first for pictures and video',
        spendHighCostHint: 'Affects the generation endpoints only. The switch above has to be on first.',
        spendNeedFallback: 'Turn on "Use credits once the allowance is spent" first',
        spendUpdated: 'Updated',
        spendFailed: 'The setting was not updated: {error}',
        spendUnknown: 'Upstream did not say where these switches stand — not knowing is not the same as off, so nothing is ticked.',
        resetTitle: 'Reset the allowance',
        resetHint: 'A reset card is a one-off restart of the allowance. It is gone once spent and it expires, so it is worth picking the one that is about to run out.',
        resetEmpty: 'The account holds no usable reset cards',
        resetAvailable: '{count} available',
        resetCardLine: '{name} · until {date}',
        resetUse: 'Spend this card to reset the allowance',
        resetConfirm: 'Spend this card?',
        resetWorking: 'Resetting…',
        resetDone: 'One reset card was spent and the window was reset',
        resetFailed: 'The reset did not go through: {error}',
        generateTitle: 'Generate',
        generateImage: 'Image',
        generateVideo: 'Video',
        generatePrompt: 'Describe what you want',
        generateAspect: 'Aspect',
        generateArea: 'Area',
        generateDuration: 'Length',
        generateResolution: 'Resolution',
        generateRatio: 'Aspect',
        generateRun: 'Generate',
        generateRunning: 'Generating…',
        generateVideoRunning: 'Generating the video, about 1–2 minutes…',
        generateImageDone: 'Image ready',
        generateVideoDone: 'Video ready',
        generateDownload: 'Download',
        generateSaved: 'Saved to DSH attachments',
        generateFailed: 'Generation failed',
        generateHint: 'Generation runs on MiniMax\'s open platform with your own account\'s allowance. Images are also stored in DSH\'s attachment store.',
        generateToChat: 'Generate an image',
        generateToChatHint: 'The generated picture is sent as part of this turn.',
        generateSent: 'The picture is on its way to the conversation',
        generateDrafted: 'The picture is in the input box',
        generateSendFailed: 'Could not send it to the conversation; generate on the plugin page and download it instead.',
        generateNoSession: 'The host named no session, so the conversation cannot be located.',
        generateNoSessions: 'The host offers no sessions service, so the conversation cannot be located.',
        generateNoBinding: 'This session is not reachable (the host gave no binding for it).',
        generateNoPrompt: 'This session cannot send messages.',
        generateNoDraft: 'This session cannot hold draft attachments.',
        generateNoInput: 'The input box does not take attachments.',
        imageOptionsTitle: 'H3 Image Options',
        imageOptionsLabel: 'Aspect {aspect} · {area}',
        imageOptionsHint: 'Applies immediately; override per prompt with --ar 16:9 --2k --n 2.',
        poolTitle: 'Account pool',
        poolHint: 'Several accounts take turns: the plugin switches on its own when the current one is rate-limited, out of credits or refused. The daily grant is per account.',
        poolEnable: 'Use the account pool (let the plugin pick the account)',
        poolEmpty: 'No accounts yet. Add one and sign in with a device code.',
        poolAdd: 'Add an account',
        poolClaimAll: 'Claim all',
        poolRefreshAll: 'Refresh credits',
        poolRefreshDone: 'Credits refreshed',
        poolCreditError: 'Credit read failed: {error}',
        poolWorking: 'Working…',
        poolCurrent: 'In use',
        poolCredits: '{total} credits',
        poolBlocked: 'Credential refused — sign in again',
        poolBlockedRetry: 'Credential refused — retrying at {time}',
        poolCooling: 'Rate limited until {time}',
        poolTodayUnknown: 'Today unknown',
        poolTodayClaimed: 'Claimed today',
        poolTodayClaimable: 'Claimable today',
        poolNamePlaceholder: 'Account name',
        poolSave: 'Save',
        poolUse: 'Use',
        poolActivated: 'Switched to {label}',
        poolTest: 'Test',
        poolTestDone: '{label} works',
        poolRename: 'Rename',
        poolRenamed: 'Renamed',
        poolConfirm: 'Confirm',
        poolRemove: 'Remove',
        poolRemoved: 'Removed',
        poolFailed: 'That did not go through: {error}',
        poolResultFailed: '{label}: {error}',
        poolResultClaimed: '{label} claimed {points} credits',
        poolResultSkipped: '{label} has nothing to claim',
        poolResultSummary: '{claimed} claimed, {skipped} skipped, {failed} failed',
        imageOptionsSaveFailed: 'Failed to save image options',
    };
    const loader = globalThis.__ModuleLoader__;
    if (loader === undefined)
        return;
    loader.load({
        id: BUNDLE_NAME,
        factory(require) {
            const React = require('react');
            const h = React.createElement;
            /**
             * The host's client context, once the plugin is applied.
             *
             * The components are closures over the module, not over the context, so
             * this is how they reach the host's services.
             */
            let clientContext;
            /** Format a credit amount without pretending to more precision. */
            function credits(value, digits) {
                if (value === undefined || !Number.isFinite(value))
                    return '—';
                return value.toLocaleString(undefined, { maximumFractionDigits: digits, minimumFractionDigits: 0 });
            }
            /** Format a token count compactly. */
            function tokens(value) {
                if (!Number.isFinite(value))
                    return '—';
                if (value < 1000)
                    return String(value);
                if (value < 1000000)
                    return `${(value / 1000).toFixed(1)}k`;
                return `${(value / 1000000).toFixed(2)}M`;
            }
            /** Format a small amount of money. */
            function money(value) {
                if (value === undefined || !Number.isFinite(value))
                    return '—';
                if (value === 0)
                    return '0';
                if (value < 0.01)
                    return value.toFixed(4);
                return value.toFixed(2);
            }
            /** Format a date as a short day. */
            function day(value) {
                if (value === undefined)
                    return '—';
                const date = new Date(value);
                return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
            }
            /**
             * The shared status store.
             *
             * One ticker serves every surface, so a second surface costs no extra
             * request. The store starts when the first surface subscribes and stops
             * when the last one leaves.
             */
            const listeners = new Set();
            let snapshot;
            let timer;
            async function load() {
                try {
                    const response = await fetch(STATUS_PATH, { headers: { accept: 'application/json' }, cache: 'no-store' });
                    if (!response.ok)
                        return;
                    const document = await response.json();
                    snapshot = document;
                    for (const listener of listeners)
                        listener(snapshot);
                }
                catch {
                    // Keep the last value: a failed poll is not worth a blank pill.
                }
            }
            function subscribe(listener) {
                listeners.add(listener);
                if (listeners.size === 1) {
                    void load();
                    timer = setInterval(() => { void load(); }, POLL_INTERVAL_MS);
                }
                return () => {
                    listeners.delete(listener);
                    if (listeners.size === 0 && timer !== undefined) {
                        clearInterval(timer);
                        timer = undefined;
                    }
                };
            }
            /** Read the shared status into a component's state. */
            function useStatus() {
                const [status, setStatus] = React.useState(undefined);
                React.useEffect(() => subscribe(setStatus), []);
                return [status, () => { void load(); }];
            }
            /** A row of label and value. */
            function row(label, value) {
                return h('div', { style: rowStyle }, h('span', null, label), h('span', null, value));
            }
            /**
             * The expiry rows, shared by the pill's detail and the page card.
             *
             * The label names the window the count actually covers, and the value
             * carries only the amount: when the lot falls due is the next row's
             * business, not a suffix on this one.
             */
            function expiryRows(t, credits_) {
                if (credits_ === undefined)
                    return [];
                const expiring = credits_.expiring ?? 0;
                const next = credits_.nextExpiryAtMs;
                return [
                    h('div', { style: rowStyle }, h('span', null, t('expiring3d')), h('span', { style: expiring > 0 ? warnStyle : undefined }, expiring > 0 ? t('expiringAmount', { amount: credits(expiring, 2) }) : t('expiringNone'))),
                    next !== undefined ? row(t('nextExpiry'), day(next)) : null,
                ];
            }
            /**
             * A countdown to a window reset, coarse on purpose: minutes below an
             * hour, hours and minutes below a day, days and hours beyond. It is
             * computed at render time, so it is as fresh as the last status read.
             */
            function countdown(resetAtMs) {
                const minutes = Math.max(0, Math.ceil((resetAtMs - Date.now()) / 60000));
                if (minutes < 60)
                    return `${minutes}m`;
                if (minutes < 1440)
                    return `${Math.floor(minutes / 60)}h${minutes % 60}m`;
                return `${Math.floor(minutes / 1440)}d${Math.floor((minutes % 1440) / 60)}h`;
            }
            /**
             * The length of a window, as the server defines it.
             *
             * The window's own edges give the length, so the label follows the plan
             * instead of the plan's terms today: five hours today reads "5h", and a
             * plan that moved to a three-hour window reads "3h" without a code
             * change. Only the word around it is translated.
             */
            function windowLabel(window) {
                const minutes = Math.max(1, Math.round((window.resetAtMs - window.startAtMs) / 60000));
                if (minutes >= 1440)
                    return `${Math.round(minutes / 1440)}d`;
                if (minutes >= 60) {
                    const hours = minutes / 60;
                    return Number.isInteger(hours) ? `${hours}h` : `${Math.floor(hours)}h${minutes % 60}m`;
                }
                return `${minutes}m`;
            }
            /**
             * The plan's two rolling usage windows, shared by the pill's detail and
             * the page card.
             *
             * The percent sits on the right with the reset countdown in
             * parentheses, and the window length is derived from the window itself
             * rather than written into the label: the plan's terms have changed
             * before, and the display should follow whatever the server says.
             */
            function rateLimitRows(t, rateLimit) {
                if (rateLimit === undefined || rateLimit.state !== 'ok')
                    return [];
                if (rateLimit.interval === undefined || rateLimit.weekly === undefined)
                    return [];
                return [
                    row(t('usageWindow', { duration: windowLabel(rateLimit.interval) }), `${rateLimit.interval.usedPercent}%(${t('resetIn', { duration: countdown(rateLimit.interval.resetAtMs) })})`),
                    row(t('usageWindow', { duration: windowLabel(rateLimit.weekly) }), `${rateLimit.weekly.usedPercent}%(${t('resetIn', { duration: countdown(rateLimit.weekly.resetAtMs) })})`),
                ];
            }
            /**
             * Why there are no usage windows, when there are none because the plan
             * has none to give.
             *
             * The rolling windows belong to the subscription; an account holding
             * only a credit package has none, and saying so is more useful than
             * leaving the reader to wonder whether a read failed.
             */
            function planNotice(t, rateLimit) {
                if (rateLimit?.reason !== 'no-subscription')
                    return null;
                return h('div', { style: mutedStyle, 'data-minimax-plan-notice': true }, t('planNoSubscription'));
            }
            /**
             * Which window a request actually draws on.
             *
             * The two windows on the card are not interchangeable: on the Go,
             * Explore and Build plans M4, image and video models spend the weekly
             * allowance only and leave the 5-hour window untouched, while every other
             * model spends both — so a 5-hour window that still reads low says nothing
             * about an M4 conversation. On Scale every model is weekly-only. The rule
             * is the plan's, not the plugin's, so it is stated per tier rather than
             * once for everyone; an account without a plan has no windows to explain.
             */
            function quotaNotice(t, plan) {
                if (plan === undefined || plan.active !== true)
                    return null;
                const scale = typeof plan.tier === 'string' && plan.tier.trim().toLowerCase() === 'scale';
                return h('div', { style: mutedStyle, 'data-minimax-quota-notice': true }, t(scale ? 'quotaNoticeAll' : 'quotaNoticeModels'));
            }
            /**
             * The sentence that says what to do about a failed generation call.
             *
             * The kind is the server's verdict on what the failure *is*, and each
             * kind has one remedy; the upstream's own words are kept beside it
             * rather than in place of it, because the words are the evidence and
             * the remedy is the help.
             */
            function generationRemedy(t, kind) {
                switch (kind) {
                    case 'credentials': return t('failureCredentials');
                    case 'parameters': return t('failureParameters');
                    case 'subscription': return t('failureSubscription');
                    case 'quota': return t('failureQuota');
                    case 'rate-limited': return t('failureRateLimited');
                    case 'local': return t('failureLocal');
                    default: return t('failureUpstream');
                }
            }
            /**
             * Turn a failed call into what the person is shown.
             *
             * Three things travel together: the remedy, whether the upstream had
             * already accepted the work, and the upstream's own words. The last
             * one is shown collapsed rather than inline — it can be long, and it is
             * read when a report is being written, not when the failure happens.
             */
            function generationNote(t, failure) {
                const upstream = failure.upstream?.message ?? failure.error;
                return {
                    text: generationRemedy(t, failure.kind),
                    upstream,
                    charged: failure.charged === true,
                };
            }
            /**
             * The diagnostics section: a read-only list of facts about this
             * installation.
             *
             * Its purpose is to be copied. Every line is a fact, nothing here
             * changes a setting, and the whole thing can be pasted into a report
             * as it stands — which is the whole point, because the facts a report
             * needs are exactly the ones nobody can be expected to remember.
             */
            function diagnosticsBlock(t, diagnostics) {
                if (diagnostics === undefined)
                    return null;
                const lines = [];
                const add = (label, value) => {
                    if (value !== undefined && value.length > 0)
                        lines.push(`${label}: ${value}`);
                };
                add(t('diagnosticsPluginVersion'), diagnostics.pluginVersion);
                add(t('diagnosticsRegion'), diagnostics.region);
                add(t('diagnosticsHosts'), diagnostics.hosts?.join('  '));
                add(t('diagnosticsAuthSource'), diagnostics.authSource);
                add(t('diagnosticsCatalogSource'), diagnostics.catalogSource);
                add(t('diagnosticsCapability'), diagnostics.capability === undefined
                    ? undefined
                    : Object.entries(diagnostics.capability).map(([key, value]) => `${key}=${value}`).join('  '));
                add(t('diagnosticsLastError'), diagnostics.lastUpstreamError);
                if (lines.length === 0)
                    return null;
                // The same rounded sub-card the rest of the page uses, spanning both
                // columns, with the same rows: the facts are ordinary rows, and the
                // one long value (the upstream's own words) is the only thing that is
                // collapsed, because it is read when a report is written.
                return h('div', { style: { display: 'flex', flexDirection: 'column', gap: '4px' } }, ...lines.map((line, index) => h('div', { key: `diag-${index}`, style: rowStyle, 'data-minimax-diagnostics-row': true }, h('span', null, line.slice(0, line.indexOf(': '))), h('span', { style: { textAlign: 'right', opacity: 0.85 } }, line.slice(line.indexOf(': ') + 2)))), diagnostics.lastUpstreamError === undefined
                    ? null
                    : h('details', { style: mutedStyle, 'data-minimax-generation-upstream': true }, h('summary', null, t('failureUpstreamDetail')), h('pre', { style: upstreamTextStyle }, diagnostics.lastUpstreamError)), h('div', { style: mutedStyle }, t('diagnosticsHint')));
            }
            /**
             * A note the card shows.
             *
             * Most notes are one sentence — the delivery refusals name what is
             * missing — while a failed call carries its evidence with it. Both are
             * drawn by the same helper, so the two kinds sit in one place.
             */
            function noteBlock(t, note) {
                if (typeof note === 'string')
                    return h('span', { style: mutedStyle }, note);
                return generationNoteBlock(t, note);
            }
            /**
             * The note as it is drawn: the remedy, then the upstream's words.
             *
             * The charged case says so in its own line: a person who was told
             * only "try again" would spend again, and the upstream may already
             * have taken the first one.
             */
            function generationNoteBlock(t, note) {
                return h('div', { style: mutedStyle, 'data-minimax-generation-note': true }, h('div', null, note.text), note.charged === true
                    ? h('div', { style: warnStyle, 'data-minimax-generation-charged': true }, t('failureCharged'))
                    : null, note.upstream === undefined
                    ? null
                    : h('details', { style: mutedStyle, 'data-minimax-generation-upstream': true }, h('summary', null, t('failureUpstreamDetail')), h('pre', { style: upstreamTextStyle }, note.upstream)));
            }
            /**
             * What the page card's plan box says when it has no windows to show.
             *
             * An empty box would read as "nothing loaded yet" and invite a refresh
             * that cannot help. Every state has a reason worth naming: no sign-in,
             * a stale one, a plan without windows, or a read that failed — the
             * upstream's own message is shown as it arrived, because it is the
             * most specific answer available.
             */
            function rateLimitFallback(t, rateLimit) {
                if (rateLimit === undefined) {
                    return h('div', { style: mutedStyle }, t('unavailable'));
                }
                if (rateLimit.reason === 'no-subscription') {
                    return h('div', { style: mutedStyle, 'data-minimax-plan-notice': true }, t('planNoSubscription'));
                }
                if (rateLimit.state === 'signed-out') {
                    return h('div', { style: mutedStyle }, t('signedOut'));
                }
                if (rateLimit.state === 'expired') {
                    return h('div', { style: mutedStyle }, t('expired'));
                }
                if (rateLimit.error !== undefined && rateLimit.error.length > 0) {
                    return h('div', { style: mutedStyle }, rateLimit.error);
                }
                return h('div', { style: mutedStyle }, t('unavailable'));
            }
            /**
             * The plan the account holds, when it holds one.
             *
             * An account without a plan has nothing to say here, and the card shows
             * it nothing: the rolling windows it does not have are already
             * explained by the notice beside them. What this adds is for the
             * accounts that do hold one — the tier's name and the day it ends.
             *
             * It heads the plan box rather than standing on its own below it: the
             * tier is the plan's headline fact, so it wears the balance's own big
             * number size. The day it ends is a detail beside the tier, and keeps
             * the row size.
             */
            function planLine(t, plan) {
                if (plan === undefined || !plan.active)
                    return null;
                const tier = plan.tier ?? t('planGeneric');
                const expiry = plan.expiresAtMs === undefined
                    ? null
                    : planExpiryLine(t, plan.expiresAtMs);
                return h('div', { style: planHeadStyle, 'data-minimax-plan': true }, h('span', null, tier), h('span', { style: planExpiryStyle }, expiry ?? ''));
            }
            /**
             * When the subscription ends, and how long that is from now.
             *
             * The date is what the upstream states; the days are what a reader acts
             * on — "six days left" is a decision, a bare date is a lookup. The count
             * is whole days, so a subscription that ends tonight says the date alone
             * rather than "0 days left".
             */
            function planExpiryLine(t, expiresAtMs) {
                const days = Math.ceil((expiresAtMs - Date.now()) / 86400000);
                if (days <= 0)
                    return t('planExpires', { date: day(expiresAtMs) });
                return t('planExpiresIn', { date: day(expiresAtMs), days });
            }
            /**
             * The spending order, as the account has set it.
             *
             * Two switches, both the upstream's own. The order itself — allowance
             * first, credits after — is not a choice: the upstream fixes it and says
             * so in its own words. What the account may choose is whether credits
             * are reachable at all once the allowance is gone, and whether the
             * generation endpoints reach for paid credits first.
             */
            function SpendBlock(props) {
                const { t, preferences, onChanged } = props;
                const [note, setNote] = React.useState(undefined);
                const [busy, setBusy] = React.useState(false);
                const fallback = preferences?.fallbackEnabled;
                const highCost = preferences?.creditFirstForHighCost;
                // The upstream refuses the high-cost flag while the fallback one is
                // off, so the switch says so instead of sending a request that can
                // only come back refused.
                const highCostBlocked = fallback === false;
                const change = async (action, enabled, failure) => {
                    setBusy(true);
                    setNote(undefined);
                    const answer = await act(action, { enabled });
                    setBusy(false);
                    if (answer !== undefined && answer.ok === false) {
                        setNote(t(failure, { error: typeof answer.error === 'string' ? answer.error : '' }));
                        return;
                    }
                    setNote(t('spendUpdated'));
                    onChanged();
                };
                const switchRow = (attribute, label, hint, checked, disabled, onToggle) => h('div', { style: { display: 'flex', flexDirection: 'column', gap: '2px' } }, h('label', { style: { display: 'inline-flex', alignItems: 'center', gap: '6px', fontSize: '12px' } }, h('input', {
                    type: 'checkbox',
                    [attribute]: true,
                    checked: checked === true,
                    disabled: disabled || busy,
                    onChange: (event) => onToggle(event.target.checked),
                }), h('span', null, label)), h('div', { style: mutedStyle }, hint));
                return h('div', { style: { ...boxStyle, ...span2Style }, 'data-minimax-spend': true }, h('div', { style: boxTitleStyle }, t('spendTitle')), h('div', { style: mutedStyle, 'data-minimax-spend-order': true }, t('spendOrder')), preferences === undefined
                    ? h('div', { style: mutedStyle, 'data-minimax-spend-unknown': true }, t('spendUnknown'))
                    : null, switchRow('data-minimax-credit-fallback', t('spendFallback'), t('spendFallbackHint'), fallback, false, next => { void change('creditFallback', next, 'spendFailed'); }), switchRow('data-minimax-credit-high-cost', t('spendHighCost'), highCostBlocked ? t('spendNeedFallback') : t('spendHighCostHint'), highCost, highCostBlocked, next => { void change('creditFirstForHighCost', next, 'spendFailed'); }), note === undefined ? null : h('div', { style: mutedStyle, 'data-minimax-spend-note': true }, note));
            }
            /**
             * The reset cards, and the one button that spends one.
             *
             * A reset card restarts a spent allowance window, and it is spent for
             * good: the button is therefore a two-step — pick the card, then confirm
             * that card — rather than one click that could be a mis-click.
             */
            function ResetBlock(props) {
                const { t, resetCards, onChanged } = props;
                const [pending, setPending] = React.useState(undefined);
                const [note, setNote] = React.useState(undefined);
                const [busy, setBusy] = React.useState(false);
                const cards = resetCards?.cards ?? [];
                const spendable = cards.filter(card => card.outBizNo !== undefined && card.sourceType !== undefined);
                const spend = async (card) => {
                    setBusy(true);
                    setNote(undefined);
                    const answer = await act('resetCardUse', {
                        sourceType: card.sourceType,
                        outBizNo: card.outBizNo,
                        confirm: true,
                    });
                    setBusy(false);
                    setPending(undefined);
                    if (answer !== undefined && answer.ok === false) {
                        setNote(t('resetFailed', { error: typeof answer.error === 'string' ? answer.error : '' }));
                        return;
                    }
                    setNote(t('resetDone'));
                    onChanged();
                };
                return h('div', { style: { ...boxStyle, ...span2Style }, 'data-minimax-reset-cards': true }, h('div', { style: boxTitleStyle }, t('resetTitle')), h('div', { style: mutedStyle, 'data-minimax-reset-hint': true }, t('resetHint')), spendable.length === 0
                    ? h('div', { style: mutedStyle, 'data-minimax-reset-empty': true }, t('resetEmpty'))
                    : h('div', { style: mutedStyle, 'data-minimax-reset-available': true }, t('resetAvailable', { count: spendable.length })), ...spendable.map(card => h('div', { key: card.id, style: rowStyle, 'data-minimax-reset-card': card.id }, h('span', null, t('resetCardLine', {
                    name: card.label ?? card.sourceType ?? t('resetCardGeneric'),
                    date: day(card.expiresAtMs),
                })), pending === card.id
                    ? h('span', { style: { display: 'inline-flex', gap: '4px' } }, h('button', {
                        type: 'button',
                        style: buttonStyle,
                        'data-minimax-reset-use': card.id,
                        disabled: busy,
                        onClick: () => { void spend(card); },
                    }, busy ? t('resetWorking') : t('resetConfirm')), h('button', {
                        type: 'button',
                        style: buttonStyle,
                        disabled: busy,
                        onClick: () => setPending(undefined),
                    }, '✕'))
                    : h('button', {
                        type: 'button',
                        style: buttonStyle,
                        'data-minimax-reset-use': card.id,
                        disabled: busy,
                        onClick: () => { setPending(card.id); setNote(undefined); },
                    }, t('resetUse')))), note === undefined ? null : h('div', { style: mutedStyle, 'data-minimax-reset-note': true }, note));
            }
            /**
             * The reset cards the account holds, and what to do with them.
             *
             * A reset card starts a new limit window once the old one is spent, so
             * two things are worth saying: when each card stops working — a card
             * that expires unused is a card the account never really had — and
             * whether the moment to use one has come. The upstream's own rule is
             * that a card applies once the allowance is spent, so the wording says
             * so rather than suggesting a card can be spent at any time.
             *
             * The window's own length is the server's, not the plugin's: the plan
             * meters a three-hour window on some accounts, and a reminder that said
             * "5-hour" there would be a wrong sentence.
             */
            function resetCardRows(t, resetCards, rateLimit, error) {
                if (resetCards === undefined || resetCards.count === 0) {
                    // A card list that is simply absent and a card list that could not
                    // be read are different facts, and only the second one is a
                    // problem worth saying out loud.
                    return error === undefined
                        ? []
                        : [h('div', { style: mutedStyle, 'data-minimax-reset-cards-error': true }, t('resetCardsError', { error }))];
                }
                const spent = rateLimit?.state === 'ok'
                    && rateLimit.interval !== undefined
                    && rateLimit.interval.usedPercent >= 100;
                const windowName = spent && rateLimit?.interval !== undefined
                    ? windowLabel(rateLimit.interval)
                    : undefined;
                return [
                    row(t('resetCardsTitle'), t('resetCardsCount', { count: resetCards.count })),
                    ...resetCards.cards.map(card => h('div', { style: rowStyle, 'data-minimax-reset-card': card.id }, 
                    // The upstream's own words first: the label it gives the card
                    // ("M4发布") says why it was issued, and where it has no label the
                    // source it came from is still the upstream's word. Only a card
                    // with neither gets a name of the plugin's own, because an empty
                    // row would be a card nobody can ask about.
                    h('span', null, card.label ?? card.sourceType ?? t('resetCardGeneric')), h('span', null, t('resetCardExpires', { date: day(card.expiresAtMs) })))),
                    h('div', { style: mutedStyle, 'data-minimax-reset-cards': true }, t(spent ? 'resetCardReminderNow' : 'resetCardReminder', windowName === undefined ? undefined : { window: windowName })),
                ];
            }
            /** The pill itself; the gate decides whether it is drawn at all. */
            function CreditPill(props) {
                const [status] = useStatus();
                const [open, setOpen] = React.useState(false);
                // Two ways to open, and they must not fight each other: hovering the
                // pill shows the detail, and a click pins it so it stays after the
                // cursor leaves. A pinned detail closes on the next click — even under
                // the cursor, which is why the click also suppresses the hover that is
                // still in progress until the cursor actually leaves.
                const pinned = React.useRef(false);
                const skipHover = React.useRef(false);
                const t = props.t ?? ((key, params) => {
                    const template = zh[key] ?? key;
                    return template.replace(/\{(\w+)\}/g, (_match, name) => String(params?.[name] ?? ''));
                });
                const credits_ = status?.credits;
                const usage = status?.usage;
                const rateLimit = status?.rateLimit;
                const available = credits_?.state === 'ok' && credits_.total !== undefined;
                const windows = rateLimit?.state === 'ok' && rateLimit.interval !== undefined && rateLimit.weekly !== undefined
                    ? { interval: rateLimit.interval, weekly: rateLimit.weekly }
                    : undefined;
                // A window that is used up means the plan cannot serve the next
                // request right now, so the balance is the number worth seeing.
                // Otherwise the pill leads with the short window — the one that gates
                // the next request — named by the length the server gives it. No
                // windows, the balance again: the pill never shows nothing just
                // because one read failed.
                const exhausted = windows !== undefined
                    && (windows.interval.usedPercent >= 100 || windows.weekly.usedPercent >= 100);
                const balance = available
                    ? t('balance', { total: credits(credits_.total, 2) })
                    : status === undefined
                        ? t('loading')
                        : t(credits_?.state === 'expired' ? 'expired' : credits_?.state === 'signed-out' ? 'signedOut' : 'unavailable');
                const label = windows === undefined || exhausted
                    ? balance
                    : `${windowLabel(windows.interval)}  ${windows.interval.usedPercent}%(${t('resetIn', { duration: countdown(windows.interval.resetAtMs) })})`;
                const detail = available
                    ? h('div', { style: detailStyle, 'data-minimax-credits-detail': true }, h('div', { style: detailFlowStyle }, h('div', { style: boxStyle }, row(t('free'), credits(credits_.free, 3)), row(t('purchased'), credits(credits_.purchased, 3)), credits_.consumed !== undefined && credits_.consumed > 0
                        ? row(t('consumed'), credits(credits_.consumed, 3))
                        : null), h('div', { style: boxStyle, 'data-minimax-credits-expiry': true }, ...expiryRows(t, credits_)), h('div', { style: boxStyle, 'data-minimax-rate-limit': true }, ...rateLimitRows(t, status?.rateLimit)), usage !== undefined
                        ? h('div', { style: boxStyle }, row(t('usageTotal'), `${tokens(usage.inputTokens + usage.outputTokens + usage.cacheReadTokens)} tokens(≈¥${money(usage.estimatedCny)})`))
                        : null, planNotice(t, status?.rateLimit), quotaNotice(t, status?.plan), ...resetCardRows(t, status?.resetCards, status?.rateLimit, status?.resetCardsError), credits_.updatedAtMs !== undefined
                        ? h('div', { style: mutedStyle }, t('updated', { time: new Date(credits_.updatedAtMs).toLocaleTimeString() }))
                        : null))
                    : null;
                return h('div', { style: wrapStyle, 'data-minimax-credits': true }, h('button', {
                    type: 'button',
                    style: buttonStyle,
                    title: t('title'),
                    onMouseEnter: () => {
                        if (pinned.current || skipHover.current)
                            return;
                        setOpen(true);
                    },
                    onMouseLeave: () => {
                        skipHover.current = false;
                        if (!pinned.current)
                            setOpen(false);
                    },
                    onClick: () => {
                        if (pinned.current) {
                            pinned.current = false;
                            skipHover.current = open;
                            setOpen(false);
                        }
                        else {
                            pinned.current = true;
                            setOpen(true);
                        }
                    },
                }, label), open ? detail : null);
            }
            /**
             * The pill, only while this plugin's own provider is selected.
             *
             * The balance belongs to the provider the next request will actually
             * use, so another connector's model means this balance is the wrong
             * number to show: the gate hides the readout and — because the pill is
             * the only subscriber — the polling stops with it. The projection comes
             * from the host's own `modelSelection`, which is what the model picker
             * writes, so the readout cannot disagree with the model in effect.
             *
             * A host without the projection, or a session where the picker has not
             * chosen yet, keeps the pill: "I do not know" must not hide a balance
             * that is true either way.
             */
            function CreditPillGate(props) {
                // Every hook runs on every render, before any conditional return:
                // React tracks them by order, and a hook that only runs on some
                // renders makes the component collapse the moment the order changes.
                // That was a real bug: the balance vanished whenever another
                // connector's model was selected and then re-selected.
                const [status] = useStatus();
                const projection = props.useProjection?.('modelSelection');
                const provider = (projection?.next ?? projection?.lastUsed)?.provider;
                if (provider !== undefined && provider !== MINIMAX_PROVIDER_ID)
                    return null;
                // The balance may be hidden: a display choice, applied at once.
                if (status?.showPill === false)
                    return null;
                return h(CreditPill, props);
            }
            const DEFAULT_ASPECT_RATIOS = ['auto', '16:9', '3:2', '4:3', '5:4', '1:1', '4:5', '3:4', '2:3', '9:16', '3:1', '1:3'];
            const DEFAULT_IMAGE_AREAS = ['1K', '2K', '4K'];
            /** Whether the selected model id targets a MiniMax H3 image model. */
            function isImageModelId(model) {
                if (typeof model !== 'string' || model.trim().length === 0)
                    return false;
                const slash = model.lastIndexOf('/');
                const bare = (slash >= 0 ? model.slice(slash + 1) : model).trim().toLowerCase();
                return bare === 'minimax-h3-image' || bare === 'minimax-h3-image-highspeed';
            }
            /** Composer popover for aspect ratio & resolution when an H3 image model is active. */
            function ImageOptionsPill(props) {
                const [open, setOpen] = React.useState(false);
                const [localAspect, setLocalAspect] = React.useState(undefined);
                const [localArea, setLocalArea] = React.useState(undefined);
                const [saving, setSaving] = React.useState(false);
                const [error, setError] = React.useState(undefined);
                const t = props.t ?? ((key, params) => {
                    const template = zh[key] ?? key;
                    return template.replace(/\{(\w+)\}/g, (_match, name) => String(params?.[name] ?? ''));
                });
                const aspectOptions = props.status?.generation?.imageAspectRatios ?? DEFAULT_ASPECT_RATIOS;
                const areaOptions = props.status?.generation?.imageAreas ?? DEFAULT_IMAGE_AREAS;
                const aspect = localAspect ?? props.status?.imageDefaults?.aspectRatio ?? 'auto';
                const area = localArea ?? props.status?.imageDefaults?.area ?? '1K';
                const save = async (nextAspect, nextArea) => {
                    setLocalAspect(nextAspect);
                    setLocalArea(nextArea);
                    setSaving(true);
                    setError(undefined);
                    try {
                        const response = await fetch(`${ACTION_PATH}?action=imageOptions`, {
                            method: 'POST',
                            headers: { 'content-type': 'application/json', accept: 'application/json' },
                            body: JSON.stringify({ aspectRatio: nextAspect, area: nextArea }),
                        });
                        const result = await response.json();
                        if (!response.ok || result.ok !== true) {
                            setError(result.error ?? t('imageOptionsSaveFailed'));
                        }
                        else {
                            props.refresh?.();
                        }
                    }
                    catch {
                        setError(t('imageOptionsSaveFailed'));
                    }
                    finally {
                        setSaving(false);
                    }
                };
                const selectField = (label, value, options, onChange, attr) => h('div', { style: rowStyle }, h('span', null, label), h('select', {
                    style: selectStyle,
                    value,
                    disabled: saving,
                    [attr]: true,
                    onChange: (event) => { onChange(event.target.value); },
                }, ...options.map(option => h('option', { key: option, value: option }, option))));
                const popover = h('div', { style: detailStyle, 'data-minimax-image-options-detail': true }, h('div', { style: detailFlowStyle }, h('div', { style: cardTitleStyle }, t('imageOptionsTitle')), h('div', { style: boxStyle }, selectField(t('generateAspect'), aspect, aspectOptions, next => { void save(next, area); }, 'data-minimax-aspect-select'), selectField(t('generateArea'), area, areaOptions, next => { void save(aspect, next); }, 'data-minimax-area-select')), h('div', { style: mutedStyle }, t('imageOptionsHint')), error !== undefined ? h('div', { style: warnStyle }, error) : null));
                return h('div', { style: wrapStyle, 'data-minimax-image-options': true }, h('button', {
                    type: 'button',
                    style: buttonStyle,
                    title: t('imageOptionsTitle'),
                    onClick: () => { setOpen(!open); },
                }, t('imageOptionsLabel', { aspect, area })), open ? popover : null);
            }
            /** Gate that shows image options only when a MiniMax H3 image model is selected. */
            function ImageOptionsGate(props) {
                const [status, refresh] = useStatus();
                const projection = props.useProjection?.('modelSelection');
                const active = projection?.next ?? projection?.lastUsed;
                if (active?.provider !== MINIMAX_PROVIDER_ID || !isImageModelId(active?.model)) {
                    return null;
                }
                return h(ImageOptionsPill, { ...props, status, refresh });
            }
            /**
             * Generate a picture and send it to the conversation.
             *
             * The composer already knows how to send a message with an image in it,
             * and the picture the upstream produces is an ordinary image file, so
             * the dock does the same thing the composer does: it asks the session
             * to accept a turn whose content is the picture plus the prompt.
             *
             * Nothing here is required of the host beyond what the composer itself
             * uses. A host that does not expose the session face simply gets the
             * message that says so, and the plugin page still offers the picture.
             */
            function GenerateDock(props) {
                const t = props.t ?? ((key, params) => {
                    const template = zh[key] ?? key;
                    return template.replace(/\\{(\\w+)\\}/g, (_match, name) => String(params?.[name] ?? ''));
                });
                const [open, setOpen] = React.useState(false);
                /**
                 * The session the picture belongs to.
                 *
                 * The host hands the session id to the slot through its injection,
                 * because the slot is session-scoped; it is also carried on the
                 * standard props, so either may deliver it. It is read here, before
                 * anything else in the dock uses it, because an effect can fire
                 * before the rest of the body has run.
                 */
                const sessionId = () => props.sessionId;
                /**
                 * What the host offers this dock, described once.
                 *
                 * Delivering a picture needs several pieces of the host and they
                 * arrive in different ways, so a failure otherwise reads as one
                 * undifferentiated message. The report is sent to the plugin's own
                 * route, so it can be read from the status document — by whoever is
                 * looking at the problem, not only by the person who hit it.
                 */
                const reportCapability = () => {
                    const id = sessionId();
                    const services = clientContext?.sessions;
                    const binding = id === undefined ? undefined : services?.binding?.(id);
                    const scoped = id === undefined ? undefined : services?.scope?.(id);
                    const conversation = scoped?.get?.('conversation');
                    const findings = {
                        sessionId: id === undefined ? 'missing' : 'present',
                        sessionsService: services === undefined ? 'missing' : 'present',
                        binding: binding === undefined ? 'missing' : 'present',
                        sessionPrompt: typeof binding?.session?.prompt === 'function' ? 'present' : 'missing',
                        scope: scoped === undefined ? 'missing' : 'present',
                        conversationService: conversation === undefined ? 'missing' : 'present',
                        createDrafts: typeof conversation?.createDrafts === 'function' ? 'present' : 'missing',
                        inputActions: typeof props.inputActions?.addAttachments === 'function' ? 'present' : 'missing',
                    };
                    void fetch(`${CAPABILITY_PATH}?report=${encodeURIComponent(JSON.stringify(findings))}`).catch(() => {
                        // The report is a courtesy; failing to send it changes nothing.
                    });
                };
                React.useEffect(() => {
                    reportCapability();
                }, []);
                const [prompt, setPrompt] = React.useState('');
                const [busy, setBusy] = React.useState(false);
                const [note, setNote] = React.useState(undefined);
                /**
                 * The session's own send path.
                 *
                 * `binding(id).session.prompt(content, mode, signal, requestId)` is
                 * what the composer calls when the person presses send, so a picture
                 * sent this way is a normal turn.
                 *
                 * The method is taken off the session object, so it has to be bound to
                 * that object before it is called. `prompt` reaches the gateway
                 * through `this.remote`, and an unbound call runs with `this` pointing
                 * at the wrapper below instead of at the session — which throws
                 * `undefined is not an object (evaluating 'this.remote.session')` and
                 * leaves the dock reporting that it cannot send the picture.
                 */
                const sessionFace = () => {
                    const id = sessionId();
                    if (id === undefined)
                        return undefined;
                    const binding = clientContext?.sessions?.binding?.(id);
                    const session = binding?.session;
                    const send = session?.prompt;
                    if (typeof send !== 'function')
                        return undefined;
                    // `beginSubmission` is taken off the session for the same reason: it
                    // is a method of the session and must keep its receiver.
                    const begin = session?.beginSubmission;
                    return {
                        prompt: send.bind(session),
                        ...(typeof begin === 'function'
                            ? { beginSubmission: begin.bind(session) }
                            : {}),
                    };
                };
                /**
                 * The conversation's own draft channel.
                 *
                 * The composer builds a draft from a browser File and hands its id to
                 * the input box, which is how a picture attached by hand appears
                 * there. Using the same two steps leaves the picture in the input box
                 * for the person to send, rather than sending on their behalf.
                 */
                const draftFace = () => {
                    const id = sessionId();
                    if (id === undefined)
                        return undefined;
                    const scoped = clientContext?.sessions?.scope?.(id);
                    const conversation = scoped?.get?.('conversation');
                    const create = conversation?.createDrafts;
                    return typeof create === 'function'
                        ? { createDrafts: create.bind(conversation) }
                        : undefined;
                };
                /** The bytes behind a data URL. */
                const base64Bytes = (dataUrl) => {
                    const comma = dataUrl.indexOf(',');
                    const base64 = comma < 0 ? dataUrl : dataUrl.slice(comma + 1);
                    const binary = atob(base64);
                    const bytes = new Uint8Array(new ArrayBuffer(binary.length));
                    for (let index = 0; index < binary.length; index += 1) {
                        bytes[index] = binary.charCodeAt(index);
                    }
                    return bytes;
                };
                /** Turn a data URL into the parts the session's admission accepts. */
                const imagePart = (dataUrl, mediaType) => {
                    const comma = dataUrl.indexOf(',');
                    if (comma < 0)
                        return undefined;
                    return { type: 'image', mediaType, data: dataUrl.slice(comma + 1) };
                };
                async function send() {
                    const text = prompt.trim();
                    if (text === '')
                        return;
                    setBusy(true);
                    setNote(undefined);
                    try {
                        const response = await fetch(GENERATE_PATH, {
                            method: 'POST',
                            headers: { 'content-type': 'application/json' },
                            body: JSON.stringify({ kind: 'image', prompt: text, area: '1K' }),
                        });
                        const body = await response.json();
                        if (body.ok !== true || body.dataUrl === undefined) {
                            setNote(generationNote(t, body));
                            return;
                        }
                        const part = imagePart(body.dataUrl, body.mediaType ?? 'image/jpeg');
                        if (part === undefined) {
                            setNote(t('generateFailed'));
                            return;
                        }
                        // Sending the picture as a turn is what the dock promises; the
                        // draft channel is the fallback for a host that only offers that.
                        const face = sessionFace();
                        if (face === undefined) {
                            const id = sessionId();
                            setNote(id === undefined
                                ? t('generateNoSession')
                                : clientContext?.sessions === undefined
                                    ? t('generateNoSessions')
                                    : t('generateNoBinding'));
                        }
                        if (face !== undefined) {
                            // The host registers a local submission echo before it prompts,
                            // and the identity that registration mints is the one the prompt
                            // must carry — that is how the sent picture shows up as this
                            // turn's message. A made-up identity reaches the model but leaves
                            // no echo, so the conversation would not show what was sent.
                            const submission = face.beginSubmission?.({
                                mode: 'queue',
                                text,
                                attachments: [],
                            });
                            const result = await face.prompt([part, { type: 'text', text }], 'queue', undefined, submission?.requestId);
                            // A refused prompt resolves with `{ ok: false }` rather than
                            // throwing, so the outcome has to be read: either way the picture
                            // did not arrive.
                            if (result === undefined || result.ok !== true) {
                                setNote(t('generateSendFailed'));
                                return;
                            }
                            setPrompt('');
                            setOpen(false);
                            // The picture's own arrival is the feedback: it is in the
                            // conversation now, so the composer needs no banner.
                            setNote(undefined);
                            return;
                        }
                        const drafts = draftFace();
                        const addAttachments = props.inputActions?.addAttachments;
                        if (drafts === undefined) {
                            setNote(sessionId() === undefined
                                ? t('generateNoSession')
                                : clientContext?.sessions === undefined
                                    ? t('generateNoSessions')
                                    : t('generateNoDraft'));
                            return;
                        }
                        if (typeof addAttachments !== 'function') {
                            setNote(t('generateNoInput'));
                            return;
                        }
                        {
                            const file = new File([base64Bytes(body.dataUrl)], 'minimax-h3-image.jpg', { type: body.mediaType ?? 'image/jpeg' });
                            const created = drafts.createDrafts(sessionId(), [file], true);
                            addAttachments(created.map(draft => draft.id));
                            setPrompt('');
                            setOpen(false);
                            setNote(undefined);
                            return;
                        }
                        setNote(t('generateSendFailed'));
                    }
                    catch {
                        setNote(t('generateSendFailed'));
                    }
                    finally {
                        setBusy(false);
                    }
                }
                if (!open) {
                    return h('button', {
                        type: 'button',
                        style: buttonStyle,
                        title: t('generateToChatHint'),
                        onClick: () => { setOpen(true); setNote(undefined); },
                    }, t('generateToChat'));
                }
                return h('div', { style: dockStyle, 'data-minimax-generate-dock': true }, h('input', {
                    value: prompt,
                    placeholder: t('generatePrompt'),
                    style: dockInputStyle,
                    disabled: busy,
                    onChange: (event) => setPrompt(event.target.value),
                }), h('button', {
                    type: 'button',
                    style: buttonStyle,
                    disabled: busy || prompt.trim() === '',
                    onClick: () => { void send(); },
                }, busy ? t('generateRunning') : t('generateRun')), h('button', {
                    type: 'button',
                    style: buttonStyle,
                    disabled: busy,
                    onClick: () => { setOpen(false); setPrompt(''); setNote(undefined); },
                }, '✕'), note === undefined ? null : noteBlock(t, note));
            }
            /**
             * Ask the host to do something, and let the card read the result.
             *
             * The answer is returned as well as read: an action that was refused
             * says why in its own body, and a control that shows the reason is more
             * use than one that only re-reads the state and looks unchanged.
             */
            async function act(action, body) {
                let answer;
                try {
                    const response = await fetch(`${ACTION_PATH}?action=${encodeURIComponent(action)}`, {
                        method: 'POST',
                        headers: { 'content-type': 'application/json' },
                        body: JSON.stringify(body ?? {}),
                    });
                    const text = await response.text();
                    if (text.length > 0) {
                        const parsed = JSON.parse(text);
                        if (typeof parsed === 'object' && parsed !== null)
                            answer = parsed;
                    }
                }
                catch {
                    // The card shows the state the host reports; a failed request is
                    // reported there too.
                }
                // Read the state the host produced, so the card shows what happened.
                void load();
                return answer;
            }
            /**
             * The sign-in block.
             *
             * The plugin can sign in on its own: the person authorizes in their own
             * browser, and the plugin never sees a password. When the desktop app
             * is already signed in, that credential is used and this block says so.
             */
            function loginBlock(t, login, refresh) {
                if (login === undefined)
                    return null;
                if (login.state === 'signed-in') {
                    return h('div', { style: boxStyle, 'data-minimax-login': true }, row(t('loginTitle'), login.source === 'plugin' ? t('loginPlugin') : t('loginDesktop')));
                }
                if (login.state === 'pending') {
                    return h('div', { style: boxStyle, 'data-minimax-login': true }, row(t('loginTitle'), t('loginPending')), login.userCode !== undefined && login.userCode.length > 0
                        ? row(t('loginCode'), login.userCode)
                        : null, login.verificationUriComplete !== undefined && login.verificationUriComplete.length > 0
                        ? h('a', {
                            href: login.verificationUriComplete,
                            target: '_blank',
                            rel: 'noreferrer',
                            style: linkStyle,
                        }, t('loginOpen'))
                        : null, h('button', { type: 'button', style: actionButtonStyle, onClick: () => { void act('login-poll'); } }, t('loginPolled')));
                }
                return h('div', { style: boxStyle, 'data-minimax-login': true }, row(t('loginTitle'), t('loginSignedOut')), h('button', { type: 'button', style: actionButtonStyle, onClick: () => { void act('login-start'); } }, t('loginStart')));
            }
            /**
             * The check-in block.
             *
             * The cycle is seven days; the card shows which day it is and what the
             * day is worth, and lets the person claim it — or leave it to the
             * plugin, once a day, and only when the server says the day can be
             * claimed.
             */
            function signinBlock(t, signin, refresh) {
                if (signin === undefined)
                    return null;
                // The day's status sits at the title's right end: it is a property of
                // the whole block, not of the day-count row below it.
                return h('div', { style: signinInnerStyle, 'data-minimax-signin': true }, h('div', { style: rowStyle }, h('span', { style: boxTitleStyle }, t('signinTitle')), h('span', { style: mutedStyle }, signin.today === undefined
                    ? t('signinUnavailable')
                    : signin.today.claimed
                        ? t('signinClaimed')
                        : signin.today.claimable ? t('signinClaimable') : t('signinUnavailable'))), signin.today === undefined
                    ? h('div', { style: mutedStyle }, t('signinUnavailable'))
                    : h('div', { style: rowStyle }, h('span', null, t('signinToday', { day: signin.today.dayNo, points: signin.today.points }))), (signin.days ?? []).length === 0
                    ? null
                    : h('div', { style: dayRowStyle }, ...(signin.days ?? []).map(day_ => h('span', {
                        key: `day-${day_.dayNo}`,
                        title: `${day_.dayNo}: ${day_.points}`,
                        style: {
                            ...dayDotStyle,
                            ...day_.isToday ? dayTodayStyle : {},
                            ...day_.status === 3 ? dayClaimedStyle : {},
                        },
                    }, String(day_.dayNo)))), signin.cyclePoints !== undefined
                    ? h('div', { style: mutedStyle }, t('signinCycle', { points: signin.cyclePoints }))
                    : null, signin.lastClaimDay !== undefined
                    ? h('div', { style: mutedStyle }, t('signinLast', { day: signin.lastClaimDay, points: signin.lastClaimPoints ?? 0 }))
                    : null, h('div', { style: rowStyle }, h('label', { style: checkboxStyle }, h('input', {
                    type: 'checkbox',
                    checked: signin.autoCheckin === true,
                    onChange: (event) => {
                        void act('settings', { autoCheckin: event.target?.checked === true });
                    },
                }), h('span', null, t('signinAuto'))), signin.today?.claimable === true
                    ? h('button', { type: 'button', style: actionButtonStyle, onClick: () => { void act('claim'); } }, t('signinClaim'))
                    : null), signin.error !== undefined ? h('div', { style: mutedStyle }, signin.error) : null);
            }
            /**
             * The account pool.
             *
             * Several MiniMax Code accounts can be held at once. One of them
             * serves model requests; the rest wait, and one of them takes over
             * when the serving one is rate-limited, out of credits or refused.
             * The list is also where a whole pool is claimed in one go, because
             * the daily grant is per account and not per plugin.
             */
            function PoolBlock(props) {
                const { t, pool, onChanged } = props;
                const [note, setNote] = React.useState(undefined);
                const [busy, setBusy] = React.useState(false);
                const [renaming, setRenaming] = React.useState(undefined);
                const [draft, setDraft] = React.useState('');
                const [pending, setPending] = React.useState(undefined);
                if (pool === undefined)
                    return null;
                const accounts = pool.accounts ?? [];
                const failure = answer => (t('poolFailed', { error: typeof answer?.error === 'string' ? answer.error : '' }));
                const run = async (action, body, after) => {
                    setBusy(true);
                    setNote(undefined);
                    const answer = await act(action, body);
                    setBusy(false);
                    if (answer !== undefined && answer.ok === false) {
                        setNote(failure(answer));
                        onChanged();
                        return answer;
                    }
                    if (after !== undefined)
                        setNote(after(answer));
                    onChanged();
                    return answer;
                };
                const claimAll = async () => {
                    const answer = await run('poolClaimAll');
                    if (answer === undefined || answer.ok === false)
                        return;
                    const results = answer.results ?? [];
                    // One line per account that did something, then the count:
                    // a batch of five is read as five facts, not as a tally.
                    const lines = results.map(result => {
                        const label = result.label ?? result.id ?? '';
                        if (result.ok === false)
                            return t('poolResultFailed', { label, error: result.error ?? '' });
                        if (result.claimed === true)
                            return t('poolResultClaimed', { label, points: result.points ?? 0 });
                        return t('poolResultSkipped', { label });
                    });
                    const claimed = results.filter(result => result.claimed === true).length;
                    const failed = results.filter(result => result.ok === false).length;
                    const skipped = results.length - claimed - failed;
                    setNote([...lines, t('poolResultSummary', { claimed, skipped, failed })].join(' · '));
                };
                const refreshAll = async () => {
                    const answer = await run('poolRefreshAll');
                    if (answer === undefined)
                        return;
                    const results = answer.results ?? [];
                    const lines = results.map(result => {
                        const label = result.label ?? result.id ?? '';
                        return result.ok === false
                            ? t('poolResultFailed', { label, error: result.error ?? '' })
                            : `${label} ${t('poolCredits', { total: credits(result.total ?? 0, 2) })}`;
                    });
                    setNote([...lines, t('poolRefreshDone')].join(' · '));
                };
                const statusLine = account => {
                    const pieces = [];
                    if (account.blockedReason !== undefined)
                        pieces.push(account.blockedUntilMs === undefined
                            ? t('poolBlocked')
                            : t('poolBlockedRetry', { time: new Date(account.blockedUntilMs).toLocaleTimeString() }));
                    else if (account.coolingUntilMs !== undefined && account.coolingUntilMs > Date.now())
                        pieces.push(t('poolCooling', { time: new Date(account.coolingUntilMs).toLocaleTimeString() }));
                    if (account.today !== undefined)
                        pieces.push(account.today.claimed === true
                            ? t('poolTodayClaimed')
                            : account.today.claimable === true ? t('poolTodayClaimable') : t('poolTodayUnknown'));
                    if (typeof account.creditError === 'string' && account.creditError !== '')
                        pieces.push(t('poolCreditError', { error: account.creditError }));
                    return pieces.join(' · ') || t('poolTodayUnknown');
                };
                const accountRow = account => h('div', {
                    key: account.id,
                    style: { display: 'flex', flexDirection: 'column', gap: '3px', padding: '6px 0', borderTop: '1px solid var(--dsh-composer-dock-inset, currentColor)' },
                    'data-minimax-pool-account': account.id,
                }, h('div', { style: { ...rowStyle, alignItems: 'center' } }, h('span', { style: { display: 'inline-flex', alignItems: 'center', gap: '6px' } }, h('span', null, account.displayLabel ?? account.label), account.current === true
                    ? h('span', { style: badgeStyle, 'data-minimax-pool-current': true }, t('poolCurrent'))
                    : null), h('span', { style: mutedStyle }, account.total === undefined
                    ? statusLine(account)
                    : `${t('poolCredits', { total: credits(account.total, 2) })} · ${statusLine(account)}`)), renaming === account.id
                    ? h('div', { style: poolActionsStyle }, h('input', {
                        value: draft,
                        placeholder: t('poolNamePlaceholder'),
                        style: dockInputStyle,
                        onChange: (event) => setDraft(event.target.value),
                    }), h('button', {
                        type: 'button',
                        style: buttonStyle,
                        disabled: busy || draft.trim() === '',
                        onClick: () => {
                            void run('poolRename', { id: account.id, label: draft.trim() }, () => t('poolRenamed')).then(() => { setRenaming(undefined); setDraft(''); });
                        },
                    }, t('poolSave')), h('button', {
                        type: 'button',
                        style: buttonStyle,
                        onClick: () => { setRenaming(undefined); setDraft(''); },
                    }, '✕'))
                    : h('div', { style: poolActionsStyle }, account.current === true
                        ? null
                        : h('button', {
                            type: 'button',
                            style: buttonStyle,
                            disabled: busy,
                            onClick: () => { void run('poolActivate', { id: account.id }, () => t('poolActivated', { label: account.displayLabel ?? account.label })); },
                        }, t('poolUse')), h('button', {
                        type: 'button',
                        style: buttonStyle,
                        disabled: busy,
                        onClick: () => { void run('poolTest', { id: account.id }, () => t('poolTestDone', { label: account.displayLabel ?? account.label })); },
                    }, t('poolTest')), h('button', {
                        type: 'button',
                        style: buttonStyle,
                        disabled: busy,
                        onClick: () => { setRenaming(account.id); setDraft(account.label ?? ''); setNote(undefined); },
                    }, t('poolRename')), pending === account.id
                        ? h('span', { style: { display: 'inline-flex', gap: '4px' } }, h('button', {
                            type: 'button',
                            style: buttonStyle,
                            disabled: busy,
                            onClick: () => {
                                void run('poolRemove', { id: account.id }, () => t('poolRemoved')).then(() => setPending(undefined));
                            },
                        }, t('poolConfirm')), h('button', {
                            type: 'button',
                            style: buttonStyle,
                            onClick: () => setPending(undefined),
                        }, '✕'))
                        : h('button', {
                            type: 'button',
                            style: buttonStyle,
                            disabled: busy,
                            onClick: () => { setPending(account.id); setNote(undefined); },
                        }, t('poolRemove'))));
                return h('div', { style: { ...boxStyle, ...span2Style }, 'data-minimax-pool': true }, h('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px', flexWrap: 'wrap' } }, h('div', { style: boxTitleStyle }, t('poolTitle')), h('label', { style: checkboxStyle }, h('input', {
                    type: 'checkbox',
                    checked: pool.enabled === true,
                    disabled: busy || accounts.length === 0,
                    onChange: (event) => { void run('poolEnabled', { enabled: event.target?.checked === true }); },
                }), h('span', null, t('poolEnable')))), h('div', { style: mutedStyle, 'data-minimax-pool-hint': true }, t('poolHint')), accounts.length === 0
                    ? h('div', { style: mutedStyle, 'data-minimax-pool-empty': true }, t('poolEmpty'))
                    : h('div', null, ...accounts.map(accountRow)), h('div', { style: { ...rowStyle, marginTop: '6px' } }, h('button', {
                    type: 'button',
                    style: actionButtonStyle,
                    disabled: busy,
                    onClick: () => { void run('poolAdd'); },
                }, t('poolAdd')), h('button', {
                    type: 'button',
                    style: actionButtonStyle,
                    disabled: busy || accounts.length === 0,
                    onClick: () => { void refreshAll(); },
                }, busy ? t('poolWorking') : t('poolRefreshAll')), h('button', {
                    type: 'button',
                    style: actionButtonStyle,
                    disabled: busy || accounts.length === 0,
                    onClick: () => { void claimAll(); },
                }, busy ? t('poolWorking') : t('poolClaimAll'))), note === undefined ? null : h('div', { style: mutedStyle, 'data-minimax-pool-note': true }, note));
            }
            /**
             * The card on the plugin's own page.
             *
             * The summary view is the one line the plugin list shows; the page view
             * is the full card, where the expiry detail belongs.
             */
            /**
             * The generation panel.
             *
             * A picture comes back in one answer; a video is a task that takes a
             * minute and a half, so it is polled until the upstream says it is
             * done. The choices come from the server rather than from this half, so
             * they are the ones the upstream actually serves.
             */
            function GenerationPanel(props) {
                const [status] = useStatus();
                const t = props.t ?? ((key, params) => {
                    const template = zh[key] ?? key;
                    return template.replace(/\\{(\\w+)\\}/g, (_match, name) => String(params?.[name] ?? ''));
                });
                const options = status?.generation;
                const [mode, setMode] = React.useState('image');
                const [prompt, setPrompt] = React.useState('');
                const [model, setModel] = React.useState('');
                const [aspect, setAspect] = React.useState('auto');
                const [area, setArea] = React.useState('4K');
                const [videoModelChosen, setVideoModel] = React.useState('');
                const [duration, setDuration] = React.useState(5);
                const [resolution, setResolution] = React.useState('2K');
                const [ratio, setRatio] = React.useState('16:9');
                const [busy, setBusy] = React.useState(false);
                const [note, setNote] = React.useState(undefined);
                const [picture, setPicture] = React.useState(undefined);
                const [video, setVideo] = React.useState(undefined);
                const imageModels = options?.imageModels ?? ['MiniMax-H3-Image'];
                // The video models do not accept the same lengths, resolutions or
                // ratios, and which model an account may use at all is the plan's
                // decision. So the lists below follow the chosen model rather than a
                // single global set: offering a combination that is certain to be
                // refused only spends the reader's time.
                const videoModels = options?.videoModels ?? ['MiniMax-H3-Max', 'MiniMax-H3'];
                const videoModel = videoModelChosen === '' ? videoModels[0] : videoModelChosen;
                const videoLimits = options?.videoModelOptions?.[videoModel];
                const videoDurations = videoLimits?.durations ?? options?.videoDurations ?? [5, 10];
                const videoResolutions = videoLimits?.resolutions ?? options?.videoResolutions ?? ['768P', '2K'];
                // A choice that belonged to the previous model (or to the previous
                // resolution) stops being valid when either changes: `2K` is offered
                // for `MiniMax-H3` and not for `MiniMax-H3-Max`. Rather than posting a
                // combination the endpoint will refuse, the posted value falls back to
                // the first one still offered, and the control shows what it sends.
                const chosenDuration = videoDurations.includes(duration) ? duration : videoDurations[0];
                const chosenResolution = videoResolutions.includes(resolution) ? resolution : videoResolutions[0];
                // `720P` accepts only the two wide ratios, so the list follows the
                // resolution that will actually be posted: the stored choice may have
                // been narrowed away a moment ago, and reading it here would offer
                // ratios that `720P` answers with "only supports ratio 16:9 or 9:16".
                const videoRatios = chosenResolution === '720P'
                    ? ['16:9', '9:16']
                    : (videoLimits?.ratios ?? options?.videoRatios ?? ['16:9', '9:16']).filter(option => option !== 'adaptive');
                const chosenRatio = videoRatios.includes(ratio) ? ratio : videoRatios[0];
                /** Ask for a picture; the answer carries the bytes inline. */
                async function makeImage() {
                    setBusy(true);
                    setNote(undefined);
                    setVideo(undefined);
                    try {
                        const response = await fetch(GENERATE_PATH, {
                            method: 'POST',
                            headers: { 'content-type': 'application/json' },
                            body: JSON.stringify({
                                kind: 'image',
                                prompt,
                                model: model === '' ? undefined : model,
                                aspectRatio: aspect,
                                area,
                            }),
                        });
                        const body = await response.json();
                        if (body.ok !== true || body.dataUrl === undefined) {
                            setNote(generationNote(t, body));
                            return;
                        }
                        setPicture({ dataUrl: body.dataUrl, size: body.size, saved: body.attachment !== undefined });
                    }
                    catch {
                        setNote(t('generateFailed'));
                    }
                    finally {
                        setBusy(false);
                    }
                }
                /** Start a video task, then wait for it the way the upstream does. */
                async function makeVideo() {
                    setBusy(true);
                    setNote(undefined);
                    setPicture(undefined);
                    try {
                        const response = await fetch(GENERATE_PATH, {
                            method: 'POST',
                            headers: { 'content-type': 'application/json' },
                            body: JSON.stringify({
                                kind: 'video',
                                prompt,
                                model: videoModel,
                                duration: chosenDuration,
                                resolution: chosenResolution,
                                ratio: chosenRatio,
                            }),
                        });
                        const body = await response.json();
                        if (body.ok !== true || body.taskId === undefined) {
                            setNote(generationNote(t, body));
                            return;
                        }
                        // The task takes a minute and a half; the upstream is asked every
                        // ten seconds, the way its own documentation recommends.
                        for (let attempt = 0; attempt < 60; attempt += 1) {
                            await new Promise(resolve => setTimeout(resolve, 10000));
                            const polled = await fetch(`${GENERATE_PATH}?taskId=${encodeURIComponent(body.taskId)}`);
                            const task = await polled.json();
                            if (task.url !== undefined) {
                                setVideo({ url: task.url, status: task.status });
                                setNote(undefined);
                                return;
                            }
                            if (task.status !== undefined && /fail|cancel/i.test(task.status)) {
                                setNote(generationNote(t, task));
                                return;
                            }
                        }
                        setNote(t('generateFailed'));
                    }
                    catch {
                        setNote(t('generateFailed'));
                    }
                    finally {
                        setBusy(false);
                    }
                }
                const select = (value, onChange, values) => h('select', {
                    value,
                    style: selectStyle,
                    onChange: (event) => onChange(event.target.value),
                }, ...values.map(option => h('option', { key: option, value: option }, option)));
                return h('div', { style: genCardStyle, 'data-minimax-generation': true }, h('div', { style: cardTitleStyle }, t('generateTitle')), h('div', { style: rowStyle }, h('button', {
                    type: 'button',
                    style: mode === 'image' ? tabActiveStyle : actionButtonStyle,
                    onClick: () => { setMode('image'); setPicture(undefined); setVideo(undefined); },
                }, t('generateImage')), h('button', {
                    type: 'button',
                    style: mode === 'video' ? tabActiveStyle : actionButtonStyle,
                    onClick: () => { setMode('video'); setPicture(undefined); setVideo(undefined); },
                }, t('generateVideo'))), h('textarea', {
                    value: prompt,
                    placeholder: t('generatePrompt'),
                    style: promptStyle,
                    rows: 3,
                    onChange: (event) => setPrompt(event.target.value),
                }), mode === 'image'
                    ? h('div', { style: rowStyle }, select(model === '' ? imageModels[0] : model, setModel, imageModels), select(aspect, setAspect, options?.imageAspectRatios ?? ['auto', '16:9', '1:1']), select(area, setArea, options?.imageAreas ?? ['1K', '2K', '4K']))
                    : h('div', { style: rowStyle }, select(videoModel, setVideoModel, videoModels), select(String(chosenDuration), next => setDuration(Number(next)), videoDurations.map(String)), select(chosenResolution, setResolution, videoResolutions), select(chosenRatio, setRatio, videoRatios)), h('div', { style: rowStyle }, h('button', {
                    type: 'button',
                    style: actionButtonStyle,
                    disabled: busy || prompt.trim() === '',
                    onClick: () => { void (mode === 'image' ? makeImage() : makeVideo()); },
                }, busy ? (mode === 'video' ? t('generateVideoRunning') : t('generateRunning')) : t('generateRun'))), note === undefined ? null : noteBlock(t, note), picture === undefined
                    ? null
                    : h('div', { style: generationResultStyle, 'data-minimax-generation-image': true }, h('img', { src: picture.dataUrl, alt: prompt, style: generatedImageStyle }), h('div', { style: rowStyle }, h('span', null, picture.size === undefined ? t('generateImageDone') : `${t('generateImageDone')} · ${picture.size}`), picture.saved === true ? h('span', null, t('generateSaved')) : null, h('a', { href: picture.dataUrl, download: 'minimax-h3-image.jpg', style: linkStyle }, t('generateDownload')))), video === undefined
                    ? null
                    : h('div', { style: generationResultStyle, 'data-minimax-generation-video': true }, h('video', { src: video.url, controls: true, style: generatedVideoStyle }), h('div', { style: rowStyle }, h('span', null, t('generateVideoDone')), h('a', { href: video.url, download: 'minimax-h3-video.mp4', style: linkStyle }, t('generateDownload')))), h('div', { style: mutedStyle }, t('generateHint')));
            }
            function PluginPage(props) {
                const [status, refresh] = useStatus();
                const t = props.t ?? ((key, params) => {
                    const template = zh[key] ?? key;
                    return template.replace(/\{(\w+)\}/g, (_match, name) => String(params?.[name] ?? ''));
                });
                const credits_ = status?.credits;
                const signin = status?.signin;
                const login = status?.login;
                const available = credits_?.state === 'ok' && credits_.total !== undefined;
                if (props.view === 'summary') {
                    if (!available)
                        return h('span', null, status === undefined ? t('loading') : t('unavailable'));
                    return h('span', { 'data-minimax-credits-summary': true }, t('balance', { total: credits(credits_.total, 2) }), credits_.expiring !== undefined && credits_.expiring > 0
                        ? ` · ${t('expiringIn', { amount: credits(credits_.expiring, 2), date: day(credits_.nextExpiryAtMs) })}`
                        : '', signin?.today?.claimable === true ? ` · ${t('claimableToday')}` : '');
                }
                if (!available) {
                    return h('div', { style: pageStyle, 'data-minimax-page': true }, h('div', { style: cardStyle, 'data-minimax-credits-card': true }, h('div', { style: cardTitleStyle }, t('title')), h('div', { style: rowStyle }, h('span', null, status === undefined ? t('loading') : t('unavailable')), h('span', null, credits_?.state === 'expired' ? t('expired') : '')), 
                    // The reason, in the status route's own words: an expired desktop
                    // grant is fixed by opening the app once, and a store this plugin
                    // cannot read needs a sign-in from the card. Saying only
                    // "unavailable" would send the reader the wrong way.
                    status?.hint === undefined
                        ? null
                        : h('div', { style: mutedStyle, 'data-minimax-hint': true }, status.hint), loginBlock(t, login, refresh)), 
                    // The pool stays visible even when the balance cannot be read:
                    // switching accounts is the main way out of a bad balance.
                    h(PoolBlock, { t, pool: status?.pool, onChanged: refresh }),
                    // The generation panel does not need the balance: it spends the
                    // account's generation allowance, not its credits, so it stays
                    // usable even when the balance cannot be read.
                    h(GenerationPanel, props));
                }
                // The page is a two-column grid of soft sub-cards, and it keeps only
                // what is worth reading: the balance and the plan's windows on the
                // first row, then the check-in cycle, then the controls. The model
                // catalog, the grants list, the usage histories and the upstream's
                // notices are all in the pill's own detail instead, where they do
                // not crowd the page.
                const windows = rateLimitRows(t, status?.rateLimit);
                // The tier and the day it ends, for an account that holds one. It
                // heads the plan column rather than standing on its own below it.
                const planHead = planLine(t, status?.plan);
                const updated = credits_.updatedAtMs !== undefined
                    ? t('updated', { time: new Date(credits_.updatedAtMs).toLocaleTimeString() })
                    : undefined;
                const loginLine = login?.state === 'signed-in'
                    ? (login.source === 'plugin' ? t('loginPlugin') : t('loginDesktop'))
                    : undefined;
                return h('div', { style: pageStyle, 'data-minimax-page': true }, h('div', { style: cardStyle, 'data-minimax-credits-card': true }, h('div', { style: cardHeadStyle }, h('span', { style: cardTitleStyle }, t('title')), h('span', { style: mutedStyle }, [loginLine, updated].filter(line => line !== undefined).join(' · '))), h('div', { style: gridStyle }, 
                // The balance and the plan are one card, not two: both are
                // readings of the same account, and an account without a plan
                // has too little to say to deserve a box of its own standing
                // empty beside the balance.
                h('div', { style: { ...boxStyle, ...span2Style }, 'data-minimax-credits-box': true }, h('div', { style: { display: 'flex', alignItems: 'flex-start', gap: '16px', flexWrap: 'wrap' } }, h('div', { style: { flex: '1 1 220px', display: 'flex', flexDirection: 'column', gap: '3px' } }, h('div', { style: boxTitleStyle }, t('creditsBox')), h('div', { style: bigNumberStyle }, credits(credits_.total, 2)), row(t('free'), credits(credits_.free, 3)), row(t('purchased'), credits(credits_.purchased, 3)), ...expiryRows(t, credits_).slice(0, 1)), h('div', { style: { flex: '1 1 240px', display: 'flex', flexDirection: 'column', gap: '3px' }, 'data-minimax-rate-limit': true }, h('div', { style: boxTitleStyle }, t('planTitle')), 
                // The tier is the plan's headline and wears the balance's own
                // big number size, so the two numbers sit on one line.
                ...(planHead !== null
                    ? [planHead]
                    : []), ...(windows.length > 0
                    ? windows
                    : [rateLimitFallback(t, status?.rateLimit)]), 
                // Which window a request draws on is the plan's rule, and it
                // differs per model — the reason a 5-hour window can read low
                // while an M4 conversation is still spending.
                quotaNotice(t, status?.plan))), 
                // The check-in cycle is the third reading of the same account, so it
                // sits under the two columns rather than beside them: it is a
                // week-long strip, and it reads best across the whole card.
                signinBlock(t, signin, refresh)), 
                login !== undefined && login.state !== 'signed-in'
                    ? h('div', { style: span2Style }, loginBlock(t, login, refresh))
                    : null, 
                // The read-only facts, folded away: a report is made from them,
                // and they are of no use to the person using the plugin.
                status?.diagnostics === undefined
                    ? null
                    : h('details', { style: { ...boxStyle, ...span2Style }, 'data-minimax-diagnostics': true }, h('summary', { style: { cursor: 'pointer', fontWeight: 600, fontSize: '12px', opacity: 0.85 } }, t('diagnosticsTitle')), diagnosticsBlock(t, status.diagnostics)), 
                // How the allowance and the credits are spent, and the one
                // control that spends a reset card: both are choices the person
                // makes, and both change something upstream.
                h(PoolBlock, { t, pool: status?.pool, onChanged: refresh }), h(SpendBlock, { t, preferences: status?.preferences, onChanged: refresh }), h(ResetBlock, { t, resetCards: status?.resetCards, onChanged: refresh }), 
                // A display choice: it takes effect at once, with no draft to
                // save. The other things on this page are facts to read; this
                // is the one control, and it changes only what is drawn.
                h('div', { style: { ...boxStyle, ...span2Style }, 'data-minimax-pill-toggle': true }, h('div', { style: boxTitleStyle }, t('displayTitle')), h('label', { style: { display: 'inline-flex', alignItems: 'center', gap: '6px', fontSize: '12px' } }, h('input', {
                    type: 'checkbox',
                    checked: status?.showPill !== false,
                    onChange: (event) => {
                        void act('pillVisible', { showPill: event.target.checked });
                    },
                }), h('span', null, t('showPill')))))), 
                // The one control that decides how hard the models think: the
                // adapter reads it on every request, so it takes effect at once,
                // with nothing to save.
                h('div', { style: { ...boxStyle, ...span2Style }, 'data-minimax-reasoning-level': true }, h('div', { style: boxTitleStyle }, t('reasoningTitle')), h('div', { style: { display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' } }, h('span', { style: { fontSize: '12px' } }, t('reasoningLevelLabel')), h('select', {
                    value: status?.reasoning?.defaultLevel ?? '',
                    style: { fontSize: '12px', padding: '2px 6px' },
                    onChange: (event) => {
                        void act('reasoningLevel', { level: event.target.value });
                    },
                }, ...['', ...(status?.reasoning?.levels ?? [])].map(option => h('option', { key: option, value: option }, option === '' ? t('reasoningAuto') : option.charAt(0).toUpperCase() + option.slice(1))))), h('div', { style: mutedStyle }, t('reasoningHint'))),
                // The generation panel does not need the balance: it spends the
                // account's generation allowance, not its credits, so it stays
                // usable even when the balance cannot be read.
                h(GenerationPanel, props));
            }
            const wrapStyle = {
                position: 'relative',
                display: 'inline-flex',
                alignItems: 'center',
            };
            const buttonStyle = {
                appearance: 'none',
                background: 'transparent',
                border: '1px solid var(--dsh-composer-dock-inset, currentColor)',
                borderRadius: '999px',
                color: 'inherit',
                cursor: 'pointer',
                font: 'inherit',
                fontSize: '12px',
                lineHeight: 1.4,
                opacity: 0.8,
                padding: '1px 8px',
            };
            const dockStyle = {
                display: 'flex',
                alignItems: 'center',
                gap: '4px',
            };
            const dockInputStyle = {
                width: '160px',
                padding: '2px 6px',
                borderRadius: '999px',
                border: '1px solid var(--dsh-composer-dock-inset, currentColor)',
                background: 'transparent',
                color: 'inherit',
                font: 'inherit',
                fontSize: '12px',
            };
            const detailStyle = {
                position: 'absolute',
                bottom: 'calc(100% + 6px)',
                left: 0,
                zIndex: 10,
                minWidth: '260px',
                borderRadius: '14px',
                background: 'var(--dsh-panel-background, Canvas)',
                color: 'var(--dsh-panel-foreground, CanvasText)',
                border: '1px solid var(--dsh-panel-border, currentColor)',
                boxShadow: '0 6px 20px rgba(0,0,0,0.18)',
                padding: '10px',
                fontSize: '12px',
                lineHeight: 1.6,
                textAlign: 'left',
            };
            const rowStyle = {
                display: 'flex',
                justifyContent: 'space-between',
                gap: '16px',
            };
            // A cluster of small buttons that belong together: they stay packed
            // at the right of their row instead of being spread across it.
            const poolActionsStyle = {
                display: 'flex',
                justifyContent: 'flex-end',
                alignItems: 'center',
                gap: '4px',
                flexWrap: 'wrap',
            };
            // The rounded sub-card every section of the detail and the page card
            // lives in. The fill is a translucent gray so one value works on both
            // themes; the host's own muted token wins when it offers one.
            const boxStyle = {
                background: 'var(--dsh-muted, rgba(127, 127, 127, 0.1))',
                borderRadius: '10px',
                padding: '7px 10px',
                display: 'flex',
                flexDirection: 'column',
                gap: '4px',
            };
            const boxTitleStyle = { fontWeight: 600, fontSize: '12px', opacity: 0.85 };
            // The check-in section inside the balance box: it is a second
            // reading of the same account, so it sits under a hairline instead
            // of in a box of its own.
            const signinInnerStyle = {
                display: 'flex',
                flexDirection: 'column',
                gap: '3px',
                marginTop: '2px',
                paddingTop: '4px',
                borderTop: '1px solid var(--dsh-composer-dock-inset, currentColor)',
            };
            const detailFlowStyle = { display: 'flex', flexDirection: 'column', gap: '6px' };
            const warnStyle = { color: 'var(--dsh-warning, #b45309)' };
            // A small marker beside a model name: the upstream recommends it.
            const badgeStyle = {
                marginLeft: '6px',
                padding: '0 6px',
                borderRadius: '999px',
                fontSize: '11px',
                fontWeight: 600,
                color: 'var(--dsh-success, #15803d)',
                border: '1px solid currentColor',
                opacity: 0.9,
            };
            const cardStyle = {
                display: 'flex',
                flexDirection: 'column',
                gap: '8px',
                fontSize: '13px',
                lineHeight: 1.6,
                background: 'var(--dsh-panel-background, Canvas)',
                border: '1px solid var(--dsh-panel-border, currentColor)',
                borderRadius: '14px',
                padding: '12px',
            };
            const cardHeadStyle = {
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'baseline',
                gap: '8px',
                flexWrap: 'wrap',
            };
            // The page card's grid. Every block on it is a full-width row: the
            // balance and the plan share one card, and the rest sit under it.
            const gridStyle = {
                display: 'grid',
                gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
                gap: '8px',
            };
            const span2Style = { gridColumn: '1 / -1' };
            // The page stacks the balance card and the generation panel.
            const pageStyle = {
                display: 'flex',
                flexDirection: 'column',
                gap: '10px',
            };
            // The generation panel wears the same rounded shell as the balance
            // card, so the page reads as a stack of two cards rather than a card
            // above a bare section.
            const genCardStyle = {
                display: 'flex',
                flexDirection: 'column',
                gap: '8px',
                fontSize: '13px',
                lineHeight: 1.6,
                background: 'var(--dsh-panel-background, Canvas)',
                border: '1px solid var(--dsh-panel-border, currentColor)',
                borderRadius: '14px',
                padding: '12px',
            };
            const cardTitleStyle = { fontWeight: 600 };
            const bigNumberStyle = { fontSize: '20px', fontWeight: 600, marginBottom: '2px' };
            // The plan's headline line: the tier wears the balance's own big number
            // size, so the two columns' headline lines are the same height, and the
            // day it ends stays at the row size beside it.
            const planHeadStyle = {
                ...bigNumberStyle,
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'baseline',
                gap: '16px',
            };
            const planExpiryStyle = { fontSize: '13px', fontWeight: 400, lineHeight: '1.6' };
            const mutedStyle = { opacity: 0.7, fontSize: '12px' };
            /**
             * The upstream's own words, as they arrive.
             *
             * Kept monospaced and wrapped, because it is quoted evidence: a report
             * should carry it exactly as the upstream wrote it.
             */
            const upstreamTextStyle = {
                margin: '4px 0 0',
                whiteSpace: 'pre-wrap',
                wordBreak: 'break-word',
                fontFamily: 'var(--dsh-mono, ui-monospace, monospace)',
                fontSize: '11px',
                opacity: 0.9,
            };
            const actionButtonStyle = {
                appearance: 'none',
                background: 'transparent',
                border: '1px solid var(--dsh-panel-border, currentColor)',
                borderRadius: '6px',
                color: 'inherit',
                cursor: 'pointer',
                font: 'inherit',
                fontSize: '12px',
                padding: '2px 10px',
                width: 'fit-content',
            };
            const linkStyle = { color: 'inherit', fontSize: '12px' };
            const checkboxStyle = { display: 'inline-flex', alignItems: 'center', gap: '6px', fontSize: '12px' };
            const dayRowStyle = { display: 'flex', gap: '6px', flexWrap: 'wrap' };
            const dayDotStyle = {
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                width: '22px',
                height: '22px',
                borderRadius: '999px',
                border: '1px solid var(--dsh-panel-border, currentColor)',
                fontSize: '11px',
                opacity: 0.6,
            };
            const dayTodayStyle = { opacity: 1, fontWeight: 600 };
            const dayClaimedStyle = { background: 'var(--dsh-panel-border, currentColor)', opacity: 0.9 };
            const tabActiveStyle = {
                appearance: 'none',
                padding: '2px 8px',
                borderRadius: '6px',
                border: '1px solid var(--dsh-panel-border, currentColor)',
                background: 'var(--dsh-panel-bg, transparent)',
                color: 'inherit',
                font: 'inherit',
                cursor: 'pointer',
                fontWeight: 600,
            };
            const promptStyle = {
                width: '100%',
                boxSizing: 'border-box',
                padding: '6px',
                borderRadius: '6px',
                border: '1px solid var(--dsh-panel-border, currentColor)',
                background: 'transparent',
                color: 'inherit',
                font: 'inherit',
                resize: 'vertical',
            };
            const selectStyle = {
                padding: '2px 4px',
                borderRadius: '6px',
                border: '1px solid var(--dsh-panel-border, currentColor)',
                background: 'transparent',
                color: 'inherit',
                font: 'inherit',
            };
            const generationResultStyle = {
                marginTop: '8px',
                display: 'flex',
                flexDirection: 'column',
                gap: '6px',
            };
            const generatedImageStyle = {
                maxWidth: '100%',
                borderRadius: '8px',
                border: '1px solid var(--dsh-panel-border, currentColor)',
            };
            const generatedVideoStyle = {
                maxWidth: '100%',
                borderRadius: '8px',
            };
            return {
                // The sessions service is what lets a generated picture be delivered
                // into the conversation the composer belongs to.
                inject: ['slots', 'locale', 'sessions'],
                apply(ctx) {
                    const context = ctx;
                    // The components need the host's sessions service to deliver a
                    // generated picture into the conversation, so it is kept where the
                    // components can reach it.
                    clientContext = context;
                    // Visible text goes through the host's locale service.
                    context.effect(() => context.locale.register(NAMESPACE, { zh, en }), `${BUNDLE_NAME}: locale`);
                    // The composer and plugin-page slots carry no translator in their
                    // standard props, so the bound one is injected into both. Without
                    // this the components fall back to their own Chinese copy and an
                    // English host shows Chinese labels.
                    const t = context.locale.bind(NAMESPACE);
                    // The tool row to the left of the composer — beside the model
                    // picker — rather than the ambient strip below it: the balance
                    // belongs to the provider that is selected, so it sits where that
                    // selection is made, and the gate hides it when another connector's
                    // model is in effect.
                    context.slots.inject('conversation.input.left', () => context.slots.register({
                        name: 'conversation.input.left',
                        id: 'minimax-credits',
                        order: 4,
                        locale: NAMESPACE,
                        inject: () => ({ t }),
                    }, CreditPillGate));
                    // The image dock sits beside the balance: it is the same provider's
                    // capability, and it needs the session the composer belongs to.
                    context.slots.inject('conversation.input.left', () => context.slots.register({
                        name: 'conversation.input.left',
                        id: 'minimax-generate',
                        order: 5,
                        locale: NAMESPACE,
                        // The slot is session-scoped, and its injection receives the
                        // session it is scoped to — which is how the dock learns which
                        // conversation a picture belongs to.
                        inject: (sessionId) => ({ t, sessionId }),
                    }, GenerateDock));
                    // Aspect-ratio and resolution pill: visible only when an H3 image
                    // model is selected in the host's model picker.
                    context.slots.inject('conversation.input.left', () => context.slots.register({
                        name: 'conversation.input.left',
                        id: 'minimax-image-options',
                        order: 6,
                        locale: NAMESPACE,
                        inject: () => ({ t }),
                    }, ImageOptionsGate));
                    // The plugin's own page, keyed by the package name, where the
                    // balance and the expiry schedule are spelled out.
                    context.slots.inject('plugins.bundle.config', () => context.slots.register({
                        name: 'plugins.bundle.config',
                        key: BUNDLE_NAME,
                        locale: NAMESPACE,
                        inject: () => ({ t }),
                    }, PluginPage));
                },
            };
        },
    });
})();
