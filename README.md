# DSH MiniMax Connect (`dsh-minimax-connect`)

把本机已登录的 **MiniMax Code 桌面 App（国内版）** 的模型接入 **DeepSeek Harness（DSH）**，装好即用，无需配置 API Key。

![license](https://img.shields.io/badge/license-MIT-blue.svg)

> **Fork 说明**：本项目 fork 自 [JeffTsuiCUG/dsh-connect-minimaxcode](https://github.com/JeffTsuiCUG/dsh-connect-minimaxcode)（MIT，Copyright (c) 2026 Jiafeng Xu）。
> 分叉原因与自用改动：
> - 修复 0.11.0 的 React hooks 崩溃（积分/重置区块被当作普通函数调用，触发 React #310，签到面板不可用）。
> - 增加后台调度：每 15 分钟刷新凭据与签到状态，每日签到无需打开插件卡片即可自动完成。
> - 增加多账号池：多个账号并存、批量签到、失败自动换号（见下文「多账号池」）。
> - 更换包名与插件实例 id（`dsh-minimax-connect`），不再跟随上游更新。
> provider id（`minimaxcode`）、凭据文件 `~/.dsh/.minimaxcode-auth.json` 与签到状态文件保持不变，切换后无需重新登录。

[English](README.en.md) | 简体中文

## 灵感来源

社区先走通了这样一条路：**桌面 App 已经登录的模型，可以零配置地搬进 DSH** —— 不去碰账号密码，不引入新的鉴权体系，只是把本机已有的登录态接上一个 provider，并复用 DSH 自带的 provider 适配器。本插件把同一套做法用在了 MiniMax Code 上：

| | 同类插件 | 本插件 |
|---|---|---|
| 数据来源 | 各自桌面 App 的本地登录态 | MiniMax Code 桌面 App 的本地登录态 |
| 接入方式 | 注册 DSH provider，暴露已登录模型 | 同左 |
| 目录来源 | 上游实时模型列表 | 同左 |

同方向已有多个实现，本插件在**插件结构与 provider 注册的组织方式**上参考了 **[dingminhua/dsh-connect-workbuddy](https://github.com/dingminhua/dsh-connect-workbuddy)** 与同一作者的 [dsh-connect-trae](https://github.com/dingminhua/dsh-connect-trae)。

> 同类项目各自独立开发，与本项目无隶属关系。本插件的目录布局与 `cordis.patch.yml` 写法沿用了 DSH 插件结构的既有约定。

---

## ⚠️ 重要声明（请先阅读）

- **本项目仅供学习与研究使用**，不面向生产环境，也不提供任何商业支持。
- **本项目为非官方插件**，与 MiniMax、DeepSeek 均无关联，未获其认可或授权。
- 本插件仅**读取你自己本机上 MiniMax Code 已登录的凭证**，仅驱动**你自己的账号在你自己的电脑上**调用。
- **禁止**将本插件用于商业用途、超出个人合理使用范围的场景，或用于规避上游限额与服务条款（账号池只是让你自己的多个账号不必反复登录，不是绕过限额的手段）。
- 本插件依赖 MiniMax 客户端的**非公开接口**。MiniMax 更新客户端后，接口可能变更导致插件失效。
- 使用者需自行遵守 [MiniMax 的服务条款](https://agent.minimax.cn/doc/zh/terms-of-service.html)。因使用本插件产生的一切后果（账号受限、额度清空、服务中断等）由使用者自行承担。
- 本项目作者不对任何因使用或不当使用本插件造成的直接或间接损失负责。

---

## 特点

- **零配置**：自动读取 MiniMax Code 桌面 App 的登录态，不在 DSH 中存储任何明文 Token
- **动态模型目录**：从上游接口实时拉取，模型增减无需更新插件
- **跟随上游的模型顺序与推荐**：上游在目录里给出 `model_order` 与 `advisor_recommended`，插件按它排序并标出推荐项（当前是 `M4`）
- **推理档位按上游声明来**：上游声明 `effort_options` 的模型，宿主里可选的档位就**只有**它声明的那几档；上游用 `adaptive` 思考形式的，插件就按 `adaptive` 发，并带上 `output_config.effort`
- **积分余额可见**：在输入框工具行（模型选择器旁）的胶囊里显示 MiniMax Code 的剩余积分，以及本机累计消耗
- **实时消耗统计**：每次请求的 token 用量取自上游响应本身，可按官方价目表折算等效金额
- **限时活动可见**：上游发布的活动（如「闲时 0.5× 消耗」）显示在插件页上 —— 它直接决定此刻一次请求要花多少
- **复用官方适配器**：上游为标准 Anthropic Messages 协议，直接复用 DSH 自带 provider，工具调用、推理块、上下文压缩均由 DSH 托管
- **不用装桌面 App 也能用**：插件可以自己走 OAuth 设备码流登录，你在自己的浏览器里确认即可，插件从不接触密码
- **每日签到**：MiniMax Code 每天送积分，客户端**不会自动领**；插件可以显示七天一签的进度，并代领当天的额度
- **额度与积分可以自己调**：上游的「额度达限后使用积分」默认是关的，关着时周额度一满，有积分也用不了 —— 插件页能直接开关它，也能开关「图片&视频优先消耗付费积分」
- **重置卡与订阅到期看得见**：额度窗口用完时，重置卡是能立刻开新一轮的唯一手段 —— 插件逐张列出它的到期日，并提醒何时该用，到期日临近时提示；也可以在插件页两步确认后用掉一张（这是插件里唯一不可撤销的操作）
- **订阅到期看得见**：除了到期日期，还带一句「还有 N 天」
- **对桌面 App 完全只读**：插件只**读**桌面 App 的登录态，**不续期、不写回**；除了你自己发起的登录，写入只发生在你亲手点了按钮之后 —— 切换两个积分开关，或消费一张你选中的重置卡
- **跟随所选模型**：余额显示在**输入框工具行（模型选择器旁）**，且**只在选中 MiniMax 模型时出现** —— 切到其他反代插件的模型就整体隐藏，不会拿着 MiniMax 的余额误导你
- **插件页有自己的图标与中英文**：随包发布一张 48×48 的 SVG，插件页不再显示默认占位图；标题与简介按宿主语言给中英文两版，界面文案也跟着宿主语言走
- **能看图**：模型目录里声明了 `image` 输入模态的模型（`M4`、`M3`、`M3.1-Flash`）可以直接发图；图片由宿主的附件服务读成请求字节，插件只负责把持久化的附件引用接上去

## 前置条件

二选一：

1. **已安装并登录 MiniMax Code 桌面 App（国内版）** —— 插件直接复用它的登录态（最省事）
2. **什么都不装** —— 在插件页面点「登录 MiniMax Code」，插件发起 OAuth 设备码流，你在浏览器里用自己的 MiniMax 账号确认，插件拿到自己的登录态（需要能访问 `account.minimax.cn`）

另外需要 DSH 桌面版（内置内核 `>=0.1.6-alpha.2 <0.4.0`，见 `package.json` 的 `engines.dsh`；实测 `0.2.2-rc.1` 与 `0.3.0-rc.1`）或 Web profile。

> **发图需要宿主提供附件服务**：图片不是插件自己读的，而是由宿主的持久化附件服务读成请求字节，插件只负责把附件引用接上去。宿主没有附件服务时，插件照常加载、文本照常对话，只是发图会被拒绝（`pi-ai image input requires the durable attachment service`）。

## 兼容性：最低支持哪个 DSH 版本

**最低支持 DSH `0.1.6-alpha.2`**（`engines.dsh` 里写的就是这个区间）。这一版之前插件声明的是 `0.2.1-rc.2`，那是个保守的下限，不是技术上的；这次下探宿主各包的发布历史后，把下限一路降到了每个功能真正存在的那一版。

宿主把它自己的各个包按**与桌面端相同的版本号**发布（DSH `0.2.2-rc.1` 里带的就是 `0.2.2-rc.1` 的包），所以「某个 API 最早出现在哪一版」可以直接对着 npm 上的宿主包查。下面这张表就是这么查出来的 —— 每一行都是宿主包那个版本号里的源码里**实际出现过**这个 API：

| 宿主能力 | 最早版本 | 插件拿它做什么 |
| --- | --- | --- |
| `llm.registerAdapter` | `0.0.1-rc.1` | 注册 MiniMax Code 模型提供者 |
| `webServer.register`（`kind: 'exact'`） | `0.0.1-rc.1` | 状态、动作、生成、自检四条路由 |
| `attachments.saveImage` | `0.0.1-rc.1` | 把生成的图存成附件 |
| 客户端 `slots` / `sessions` 服务 | `0.0.1-rc.3` | 积分胶囊与输入框工具行 |
| `conversation.input.left` 插槽 | `0.0.1-rc.1` | 胶囊与「生成图片」入口的落位 |
| `dsh.client.inject` / `immediately` | `0.0.1-rc.1` | 客户端半边能被加载 |
| `session.beginSubmission` / `binding()` / `scope()` | `0.1.2-alpha.2` | 图片发出去**并在对话里显示** |
| `inputActions.addAttachments` / `conversation.createDrafts` | `0.1.3-alpha.2` | 图片放进输入框（草稿通道） |
| **`plugins.bundle.config` 插槽** | **`0.1.6-alpha.2`** | **插件页（生成面板、签到开关、完整账单）** |
| **`cordis.patch` 清单补丁** | **`0.1.6-alpha.2`** | **把提供者加进模型选择器而不改默认模型** |

**最后两行是真正的下限**：插件页与清单补丁都从 `0.1.6-alpha.2` 起才有，更早的宿主只有插件管理器自己的 `settings.plugin.item`（设置页里的一张卡片，keyed 插槽），不是插件页。

### 更早的宿主会怎样

插件在更早的宿主上并非完全不能用，只是逐项减少。这也是为什么下限定在 `0.1.6-alpha.2` 而不是更低：**插件页是插件的主界面**（H3 生成面板、签到开关、完整账单都在里面），缺了它而对外声称支持，是骗人。

| 宿主版本 | 还能用什么 | 缺什么 |
| --- | --- | --- |
| `>= 0.1.6-alpha.2` | 全部功能 | —— |
| `0.1.3-alpha.2` ～ `0.1.6-alpha.1` | 模型、积分胶囊、输入框里的生成入口、图片进对话 | 没有插件页（生成面板与签到开关在插件页上）；清单补丁不生效，需手动选模型 |
| `0.1.2-alpha.2` ～ `0.1.3-alpha.1` | 再减：图片仍可经会话直接发出 | 草稿通道不可用（`createDrafts` / `addAttachments` 还没有） |
| `< 0.1.2-alpha.2` | 文本模型与积分显示 | 图片发得出但**对话里不显示**（没有本地回执 `beginSubmission`） |

宿主不认识的清单字段会被忽略（不是严格校验），所以老宿主不会因为 `cordis.patch` 而拒绝安装插件 —— 它只是不生效。

> 这份表是**对着 npm 上宿主各包的发布历史逐版本查出来**的，不是估计的。
>
> **而且不只停在推断上**：本仓库的锁文件把宿主包解析到 `0.1.6-alpha.2`，因此每次发布的 CI 都会**对着这个最老的宿主**编译、构建并跑完全部用例 —— 下限是被每次发布验证着的，不是一次性的结论。查询方式见仓库里的说明：把每个宿主包的每个版本拉下来，看它发布出来的源码里有没有那个 API。
## 安装

**方式一：从 Git 仓库安装**（推荐，拿到最新代码）

```bash
dsh plugin --profile desktop add github:JeffTsuiCUG/dsh-minimax-connect
```

**方式二：从 Gitee 镜像安装**（GitHub 打不开时用）

```bash
dsh plugin --profile desktop add https://gitee.com/mmw/dsh-minimax-connect.git
```

> Gitee 这条地址必须带 `.git` 后缀。`gitee:owner/repo` 这种简写 pnpm 不认（`ERR_PNPM_UNSUPPORTED_PROTOCOL`），而 `https://gitee.com/mmw/dsh-minimax-connect`（不带 `.git`）会被 pnpm 当成 tarball 去下载、报 `ERR_PNPM_TARBALL_EXTRACT`。
>
> 镜像与 GitHub 上的 `main` 分支同源、同 commit，每次推送后两者保持一致。差别只有一处：DSH 的更新说明只从 GitHub 的 release feed 拉，Gitee 镜像没有 feed，插件页会显示「来源不可读」——版本对比仍然走 git commit，正常工作。

**方式三：npm 安装**（发布后可用）

```bash
dsh plugin --profile desktop add dsh-minimax-connect
```

> **想立刻用上积分余额与到期提示**，请锁版本安装 —— pnpm 11 默认 `minimumReleaseAge` 为 1440 分钟，新版本发布后 24 小时内不带版本号的安装会解析到**较早的版本**（当前会落到 0.2.x，而积分功能是 0.3.0 才有的）：
>
> ```bash
> dsh plugin --profile desktop add dsh-minimax-connect@0.4.2
> ```

Web profile 把 `--profile desktop` 换成 `--profile web`。

> **本地开发装自己改过的克隆**：不要把目录路径直接传给 `dsh plugin add`——pnpm 会以链接方式安装，把依赖的软链嵌进插件自己的 `node_modules`，宿主的插件沙箱 `stat` 这些链接会得到 `EPERM`，插件激活失败（`failed to import`）。先 `pnpm pack` 打成 tarball，再安装 tarball，依赖就会像 registry 安装一样解析在 profile 根 `node_modules`：

```bash
pnpm pack
dsh plugin --profile desktop add ./dsh-minimax-connect-0.5.6.tgz
```
> 桌面版的 profile 由 Electron 应用独占，若 `dsh` 命令不在 PATH 中，请使用 DSH 应用自带的载体 CLI（路径随安装位置而变，例如 `<DSH安装目录>\resources\runtime\cli\bin\dsh.cmd`）。

安装后插件会热加载，模型随后出现在模型选择器的 **MiniMax Code** 分组中。

> 积分胶囊与插件页面卡片属于浏览器侧插件，**首次安装、或升级到 0.3.0 及之后的版本后，需要重启一次 DSH** 才会出现（模型通路本身不需要重启）。

### 若安装被 `allowBuilds` 拦截

本仓库把构建产物 `lib/` 一并提交，因此正常情况下安装不会触发构建。若你看到：

```text
[ERR_PNPM_GIT_DEP_PREPARE_NOT_ALLOWED] Failed to prepare git-hosted package
```

说明你使用的是**某个早于 `0.2.1` 的提交**（那些版本尚未提交 `lib/`）。解决办法二选一：

- 改用上面写法指定版本：`github:JeffTsuiCUG/dsh-minimax-connect#v0.2.1`
- 或在该 profile 的 `pnpm-workspace.yaml` 中加入 pnpm 提示的 `allowBuilds` 条目后重试

## 使用流程

1. **确认桌面 App 已登录**
   打开 MiniMax Code 桌面 App，确认处于已登录状态。插件读取的是 App 写入的本地登录态。

2. **安装插件**（见上一步的命令），等待热加载完成。

3. **选择模型**
   打开 DSH 的模型选择器，在 **MiniMax Code** 分组下选择模型。可用模型来自上游实时目录，例如 `M3`、`M3.1-Flash`。

4. **正常对话**
   直接使用即可。工具调用由 DSH 本地工具执行，插件只负责提供模型通路。

5. **令牌过期时重新登录**
   MiniMax Code 有**两份互不通用**的登录态，本插件各用其一：

   | 凭证 | 位置 | 有效期 | 用途 |
   |---|---|---|---|
   | JWT | `~/.minimax/local-runtime.auth.json` | 约 15 天 | 调模型网关（`/mavis/api/v1/llm/v1/messages`） |
   | OAuth（`mmoat_`） | `~/.minimax/auth/prod/<region>/mcode-public/auth.json` | 约 1 小时 | 读账户与积分（`/matrix/api/v1/commerce/get_membership_info`） |

   两份凭证互不通用：拿 JWT 打账户接口一律 `401`，拿 OAuth 令牌打模型网关同样不通。**模型对话**用 JWT，**积分显示**用 OAuth。

   | 现象 | 含义 | 处理方式 |
   |---|---|---|
   | 正常使用 | 两份凭证都有效 | — |
   | 模型报鉴权错误 | JWT 已失效 | 在 MiniMax Code 中**重新登录**，然后重启 DSH |
   | 积分胶囊显示「登录态已过期」 | OAuth 令牌过期 | 插件**不会**替 App 续期；请打开一次 MiniMax Code 桌面 App，让它自己刷新令牌 |

   > OAuth 令牌过期**不会**影响模型对话：JWT 仍然有效，模型照常可用，只是积分胶囊暂时拿不到余额。
   >
   > 插件**不再**用 App 的 refresh token 续期。续期会**轮换** refresh token，所以续期成功就必须写回；而 3.1.23 起 App 会用同目录的 `auth-state.json` 校验 `auth.json` 的 `generation`，在 App 自己的锁之外写回会让两个文件对不上，App 直接报 `error` 要求重新登录。**读不会花用户任何东西，续期可能让用户掉登录** —— 所以过期时请打开一次 App。

### 关于响应速度

当前目录里的 `M4` 与 `M3.1-Flash` **强制要求先推理再输出**，思考无法关闭（`M3` 声明为可开关，默认开着）。因此：

- 首个字符出现前会有一段等待（实测 M3.1-Flash 约 3 秒）
- 推理过程会以 `thinking` 块实时返回，可以在界面中看到模型"在想什么"
- 这是模型本身的行为，**不是插件造成的延迟**

若更看重流式体感的即时反馈，建议同时保留 DSH 官方模型或其他 provider 作为备选。

## 工作原理

1. 读取 `~/.minimax/local-runtime.auth.json`（MiniMax Code 写入的明文登录信息），**仅在内存中**解析其 JWT
2. 调用 `GET /mavis/api/v1/models?region=<region>&buildEnv=prod` 获取实时模型目录（含上下文长度、多模态、工具调用等能力声明；参数与桌面 App 一致）
3. 注册 `minimaxcode` provider，指向 `POST /mavis/api/v1/llm/v1/messages`（标准 Anthropic Messages 协议）
4. 读取 `~/.minimax/auth/prod/<region>/mcode-public/auth.json` 的 OAuth 令牌（**只读，不续期**），并读同目录的 `auth-state.json` 判断它是否仍是 App 当前的那一份
5. 调用 `POST /matrix/api/v1/commerce/get_membership_info` 获取积分余额，通过插件自己的状态接口 `/plugins/dsh-minimax-connect/status` 交给界面胶囊

### 与网关对接时的四个兼容处理

这些是实测中必须处理的差异，也是本插件与"直接改个 URL 就能用"的主要差异所在：

| # | 现象 | 处理 |
|---|---|---|
| 1 | 网关只认 `Authorization: Bearer`，而 pi-ai 默认发 `x-api-key`，后者单独出现会返回 `401 token is required` | 在模型描述符上附带 `Authorization` 头（网关同时接受两个头） |
| 2 | Anthropic SDK 会自己在 `baseUrl` 后追加 `/v1/messages`；若 `baseUrl` 已以 `/v1` 结尾，请求路径会变成 `/v1/v1/messages`，网关返回 `503 direct_route_not_configured` | `baseUrl` 收到版本段之前，由 SDK 补齐 |
| 3 | 上游声明 `forced_on` 的模型不接受关闭推理，而"关闭推理"会让 pi-ai 发出 `thinking: {type: "disabled"}`，网关返回 `400 ... requires adaptive thinking` | 将"关闭"级别只对这类模型标记为不支持，使该字段被省略（网关接受）；`switchable` 的模型照常提供"关闭" |
| 4 | 上游现在为声明了 `effort_options` 的模型列出 `adaptive` 思考形式，并按 `output_config.effort` 收档位；而 pi-ai 默认发的是预算形式 `thinking: {type: "enabled", budget_tokens}`，那条路**带不了档位** | 对这类模型置 `compat.forceAdaptiveThinking`，让 pi-ai 发 `thinking: {type: "adaptive"}` 并把档位放进 `output_config.effort`（网关接受，见 `docs/ACCOUNT-ENDPOINTS.md`） |

插件**不**包含任何硬编码的 Token、账号或接口密钥。

## 自己登录，不装桌面 App

插件可以自己完成登录，用的是 MiniMax Code 桌面端同一套 **OAuth 2.0 设备码流**（RFC 8628）：

1. 插件向 `account.minimax.cn/oauth2/device/code` 申请一个设备码，拿到一个 8 位用户码和授权页地址
2. 你在浏览器里打开那个地址，用**自己的 MiniMax 账号**登录并确认授权
3. 插件轮询 `oauth2/token`，拿到 `mmoat_` 令牌与 refresh token

要点：

- **插件不接触密码、也不接触验证码** —— 唯一的人工环节发生在你自己的浏览器里、账号官方的页面上
- **用了 PKCE**：设备码即使泄露，没有本进程里的 verifier 也换不成令牌
- **一枚令牌够用**：`mmoat_` 令牌既能调模型网关（`agent.minimax.cn/mavis/api/v1/llm`），也能调账户接口（积分、签到），所以登录一次就够
- **不写客户端的文件**：插件把凭据存在自己的 `~/.dsh/.minimaxcode-auth.json`（权限 0600，原子写）。桌面 App 的两个文件带 `generation` 计数器且必须同步递增，写进去会被它当成「在别处登录过」而要求重登
- **refresh token 会轮转**，插件把新的一对写回自己的文件，所以登录能长期有效

## 每日签到

MiniMax Code 的免费积分是**每天签到送的**，不是登录就送。客户端有个「每日签到」卡片，但**不会自动领** —— 卡片弹出来，得你自己点。

上游的接口是：

```
GET  /minimax-cloud/api/v1/signin/status?timezone_id=Asia/Shanghai   # 七天一轮的进度
POST /minimax-cloud/api/v1/signin/claim?timezone_id=Asia/Shanghai   # 领取当天额度
```

几点实测结论：

- **时区必须是 IANA 名字**（`Asia/Shanghai`）。传偏移量或干脆不传，服务端会回 `invalid timezone_id`
- **一轮七天**：400 / 400 / 400 / 1000 / 400 / 400 / 1000 = **4000 积分**
- **签到的积分 30 天有效**（响应里的 `expire_at_ms` 正好是领取日 + 30 天的北京时间零点）
- **按天幂等**：当天重复领返回 `claim_result: 2`（今日已领），不会重复发放

插件页面里能看到当天是第几天、值多少积分、一轮还剩哪些天，并提供两个动作：

- **「签到」按钮** —— 你点一下，插件领当天的额度
- **「每天自动签到」开关**（默认关） —— 打开后，插件在检测到「服务端说今天可领」时自动领一次，每天至多一次

自动签到刻意做得很克制：只在上游明确说当天可领时才发请求、当天至多一次、不并发重试、不绕过任何验证，出错就把原因显示出来而不是静默重试。请自行确认这样做符合 MiniMax 的服务条款。

## 多账号池

一台机器上可以并存**多个 MiniMax Code 账号**，插件自己挑一个来发请求，签到可以一次做完。

- **池文件**：`~/.dsh/.minimax-code-pool.json`（权限 0600，原子写）。每个账号有自己的凭据、积分读数、签到进度与冷却时间，互不覆盖。
- **账号怎么认**：上游没有 userinfo 接口，插件用会员信息里的 `op_group_id` 作为账号级标识，显示名默认为「账号 N」，可以自己改。
- **「启用账号池」开关只决定插件是否自动挑账号**：关着时你仍能手动切换、测试、批量签到 —— 它不会锁住任何操作。池为空时批量动作一律拒绝，不会退化成对全部账号执行。
- **选号顺序**：可用优先（限流中/凭据被拒/连不上上游的排最后）→ 快过期的积分先花 → 积分高者优先 → 凭据更晚到期 → 按账号 id 收尾保证全序，避免抖动。
- **什么时候换号**：429 限流、402 无积分、401 凭据失效、5xx 网关错误会换下一个账号；HTTP 400 这类请求体错误不换（换谁都 400）。**已经发出字节后再失败不重试** —— 重放会让两段回答拼在一起。
- **出池与回池**：限流/额度耗尽/连不上上游 → 冷却 30 分钟后自动回候选；凭据被上游拒绝 → 暂停 5 分钟后自动回候选（回来还被拒就再记一次）。任何一次成功调用（续期、读签到、签到、读余额、读签到状态）都会立刻解除「凭据被拒」—— 所以既不需要点「测试」，也不需要靠「全部签到」把它救回来。
- **什么时候真的登出**：只有**连续 2 次、且跨度 ≥ 3 分钟**都被拒才判定凭据已失效并登出。网关重启、桌面 App 与插件抢同一个 refresh token 都会回 401/400，和「被吊销」长得一样，所以一次不算数。
- **批量签到**：先查每个账号当天的状态，已经领过的只标记、不发请求（幂等）；单个账号失败只标该行，不中断整批。
- **新增账号**：点「新增账号」走同一套设备码登录，你在浏览器里授权完它就成为池里的一个成员。**旧版单账号无需迁移动作**：首次启动会把 `~/.dsh/.minimaxcode-auth.json` 收进池里作为第一个账号，不用重新登录。
- 多个账号仍然只是**你自己持有的账号**：账号池不做注册、不代收验证码，也不用于绕过上游的限额或服务条款。

## 积分余额与用量

输入框工具行（模型选择器旁）的胶囊会显示 MiniMax Code 的**剩余积分**；点开还能看到赠送/购买拆分、两次读取之间的消耗，以及本机累计的 token 与等效金额。胶囊**只在选中 `minimaxcode` 模型时出现**。

### 余额从哪里来

MiniMax Code 桌面 App 自己每天在调一个「会员信息」接口，响应里就带着客户端设置页显示的那三个数字：

```
POST https://agent.minimax.cn/matrix/api/v1/commerce/get_membership_info
Authorization: Bearer <桌面 App 的 mmoat_ OAuth 令牌>
Content-Type: application/json

{}
```

```json
"op_credit_summary": {
  "total_remaining_amount": "11459.454",      // 总剩余积分
  "purchased_remaining_amount": "0",           // 其中购买的
  "free_remaining_amount": "11459.454"         // 其中赠送的
}
```

插件读的就是 `op_credit_summary.total_remaining_amount`。**注意别取错字段**：同一个响应里的 `total_remains_credit` 与 `opcredit_balance` 是旧账，在已迁移到积分池的账号上恒为 `0`，取它们会显示「0 积分」。

顺带一提，这里有三个**单位不同**的「钱」，别混：

| 数值 | 含义 | 本插件是否显示 |
|---|---|---|
| `op_credit_summary.total_remaining_amount` | Code 积分余额 | ✅ 就是它 |
| `token_plan_credit.remaining_credits` | 已购积分池 | ❌ |
| `query_balance.available_amount` | 开放平台钱包（元） | ❌ |

### 积分会过期吗？会

积分不是一池子，而是**按笔发放的批次**，每批有自己的到期日。客户端每天发一批，每批在**发放日 + 30 个自然日**到期（按账户所在时区，当日 00:00 失效），于是形成一条逐日错开的 30 天阶梯：

```
GET https://agent.minimax.cn/minimax-cloud/api/v1/credit/details?page_number=1&page_size=100
→ details[] { granted_amount, remaining_amount, consumed_amount, granted_at_ms, expire_at_ms, credit_type }
```

实测本机 23 笔：09-20 发的在 10-20 到期、09-21 发的在 10-21 到期……另有一笔 08-25 发的在 2027-08-25 到期（一年期批次，`credit_type` 1=购买 / 2=签到）。**到期日一律读 `expire_at_ms`**，不写死天数——至少存在 30 天与 365 天两种制式。

插件据此在**插件页面**（设置 → 插件 → DSH Connect MiniMax Code）与输入框工具行的胶囊里给出：

- **7 天内到期**的剩余积分，以及最近一笔的到期日
- **30 天内到期**的剩余积分
- 接下来几笔**到期批次**的清单（日期 + 金额）
- 余额条与本机消耗（token 数、等效金额）

只统计**仍有余额**的批次：已发放但用光的批次到期时并没有东西可损失，把它算进去会让每个账号都看起来"快过期了"。积分的消耗近似先进先出，所以**"7 天内到期"的金额常常是 0**（快到期的那些基本都已被用完），因此界面同时给出**最早到期时间**，那才是真正有意义的信号。

> 过期不会把批次里的 `remaining_amount` 清零（实测会留下 -0.31 这样的负值残留），而是把过期批次**排除在余额之外**；所以总额以余额接口为准。
>
> 台账的 `remaining_amount` 合计与余额接口的 `total_remaining_amount` 在**静止期逐位相等**；两次采样之间看到的差异，是账户在这段时间里被真实消耗掉的量。

### 消耗怎么算

两路数据各管一件事：

- **真实积分消耗**：余额是个活值，两次读取的差值就是这段时间真正花掉的积分（客户端也会并发消耗，所以差值含其它客户端的开销）。
- **本机消耗**：每次请求的响应都自带 `usage`（`input_tokens` / `output_tokens` / `cache_creation_input_tokens` / `cache_read_input_tokens`），插件原样累计。折算金额时**只用这四个分量自己算**，不能用任何 `total_token` 汇总值——上游的两级汇总口径不同（差 1.94 倍，差额正是缓存读取部分）。单价取自 [MiniMax 官方价目表](https://platform.minimax.cn/docs/pricing/overview)：

  | 模型 | 输入 | 输出 | 缓存读取 |
  |---|---|---|---|
  | `MiniMax-M3.1-Flash` | 1.00 元/百万 tokens | 4.00 | 0.10 |
  | `MiniMax-M3`（≤512k 输入） | 2.10 | 8.40 | 0.42 |
  | `MiniMax-M3`（>512k 输入） | 4.20 | 16.80 | 0.84 |
  | `MiniMax-M4` | 5.00 元/百万 tokens | 20.00 | 0.30 |

  折算出的金额是**等效金额**，不是扣费：积分与金额之间 MiniMax 没有公开换算关系（套餐只公布了 1×/3×/12× 的相对倍数），所以插件不会把它说成「花了多少积分」。

  > 官方价目表没有单列**缓存写入**（`cache_creation_input_tokens`）的单价，因此插件只统计它的 token 数、**不折算金额**，以免给出一个没有公开依据的数字。

### 限额窗口（套餐的两个滚动窗口）

套餐用量按两个滚动窗口计量（当前套餐为 5 小时与 7 天），插件会显示各窗口的已用百分比与重置倒计时。

读取走**开放平台官方文档给出的接口**（M Plan 用量说明页「如何查看 M Plan 用量 → 方式三：使用 API 接口查询」）：

```
GET https://www.minimaxi.com/v1/token_plan/remains
Authorization: Bearer <API Key>
```

该接口要的是**开放平台的 API 密钥**，不是 OAuth 令牌。密钥由账户自己持有，取法与桌面 App 相同 —— 用 OAuth 令牌请求 `GET /backend/account/token_plan_credit?business=Agent&device_platform=desktop`，响应里的 `api_key` 就是它。

```json
"model_remains": [{
  "model_name": "general",
  "start_time": 1793882204091, "end_time": 1793900204091,   // 差值 = 5 小时
  "current_interval_used_percent": "19%",
  "weekly_start_time": 1793783898054, "weekly_end_time": 1794388698054,  // 差值 = 7 天
  "current_weekly_used_percent": "29%"
}]
```

几点实测结论：

- **窗口时长不写死**：从响应自身的起止字段推导（实测恰为 5 小时与 7 天），套餐条款变了显示会跟着变 —— 胶囊与详情行上的窗口名（`5h`、`7d`）也是这么来的，不是写死的字面量
- **无限量的窗口不报百分比**：上游用 `current_*_status` 标出没有额度的窗口（桌面 App 读作 `isUnlimited: 3 === status`），这类窗口不参与显示，避免出现「0%」这种没人能据此行动的读数
- **没有订阅就没有窗口，且这不算错误**：上游对未订阅 M Plan 的账户明确回 `2062 no active token plan subscription`，插件会如实标为「无订阅」而不是「读取失败」—— 积分包本身不带滚动窗口
- **接口异常时其余显示不受影响**：限额读不到，胶囊与卡片仍显示余额、签到与本机用量
- 上游还发 `current_*_count` 计数字段（无计数制时为 `-1`），插件只读百分比与起止时刻
- **两个窗口消耗的东西不一样**：Go / Explore / Build 档下 **M4、图片、视频只消耗周额度**，不占用 5 小时额度，其他模型两个都消耗；Scale 档所有模型都只消耗周额度。插件会把这条规则显示在插件页的 Plan 框与胶囊明细里（规则出自[官方用量规则](https://platform.minimax.io/docs/m-plan/usage-rules)，不是插件自己编的）

### 消耗顺序：额度先用，积分兜底

**消耗顺序是上游定的，插件只是把它显示出来**：先用 5 小时/周额度，额度用尽后才动用积分（上游自己的文案是「消耗顺序：{{plan}} > 积分。达到订阅额度上限后，超出用量将按到期时间扣除积分」）。所以没有「优先用额度」这个开关 —— 那就是默认。

真正会挡住你的是另一个开关。上游有一个账号级设置 **「额度达限后使用积分」**，默认**关闭**；关着的时候，周额度一满，即使你还有积分，模型调用也会被直接拒绝：

```
HTTP 429
{"type":"error","error":{"type":"rate_limit_error",
 "message":"当前已达到 Token Plan 用量上限。为避免调用中断，请升级 Token Plan 套餐，或购买积分补充用量并开启积分自动消耗。 (2067)"}}
```

这就是「明明有积分和 5 小时额度却用不了」的原因 —— 5 小时额度还在，但周额度先撞线，而积分通道是关着的。插件现在能读写这个开关：

```
GET https://www.minimaxi.com/backend/account/token_plan_credit?business=Agent&device_platform=desktop
→ { "api_key": "sk-cp-…",
    "token_plan_credit_fallback_enabled": false,        // 额度达限后使用积分
    "enable_credit_first_for_high_cost": false }        // 图片&视频优先消耗付费积分

PUT https://www.minimaxi.com/backend/account/token_plan_credit/fallback
{ "enabled": true }

PUT https://www.minimaxi.com/backend/account/token_plan_credit/credit_first_for_high_cost
{ "enabled": true }
```

几点实测结论：

- **一份响应三件事**：`api_key`、两个开关都在同一个应答里，插件因此只读一次就够（限额窗口用的就是这里的 `api_key`）
- **关着就是硬墙**：同一台机器、同一个模型，`false` 时 `MiniMax-M3.1-Flash` 回 429（2067），改成 `true` 之后立刻 200 —— 这不是插件能不能调的问题，是账号让不让调
- **HTTP 200 里也会是拒绝**：`base_resp.status_code` 非 0（比如 body 类型写错时的 `2013`）时 HTTP 仍是 200，所以插件读 body 而不是只看状态码，拒绝时不会把开关画成「已打开」
- **第二个开关依赖第一个**：上游要求先开启「额度达限后使用积分」，才能开启「图片&视频优先消耗付费积分」；前置没开时插件直接说明原因，不发这个必然被拒的请求
- **免费积分有使用范围**：上游的提示是「免费积分（如签到奖励）不可用于{{models}}」，所以打开积分兜底不等于什么都能用

插件页的「消耗顺序」框里就是这两个开关，改动即时生效；读不到时显示为未知位置，而不是假装「关」。

### 重置卡

窗口用完时，**重置卡**是能立刻开新一轮的唯一手段，所以它的到期时间比大多数数字都重要。插件读上游的重置卡列表：

```
GET https://www.minimaxi.com/backend/account/reset_card/list?page=1&size=20&business=Agent&device_platform=desktop
```

实测 2026-12-06，本机账号有 5 张卡：签到卡 2 张、权益卡 2 张（上游标着「M4发布」「MCode 全员重置卡发放」）、`m4onlinetest1111` 1 张。

插件在 Plan 框里逐张列出到期日，并提醒「额度用完后可用它重置限额窗口」；5 小时窗口已经用满时，文案改成「5h 限额已用完，现在可以用它重置」（窗口名取自上游自己的窗口长度，套餐改成 3 小时窗口时文案跟着变）。到期时间已过的卡不会列出来（上游自己也是这么丢的）。

**「消耗顺序」框里可以真的用掉一张**，因为这是插件里唯一一个不可撤销的操作，所以做成两步：先点「使用这张卡重置额度」，按钮才变成「确认使用」；再点一次才真的发出去。

```
POST https://www.minimaxi.com/backend/account/reset_card/use?business=Agent&device_platform=desktop
{ "source_type": "mcode_inner_privilege", "out_biz_no": "b010fbdc-…:group:…:1" }
→ { "outcome": "SUCCESS" }         // 卡片已失效时是 "NOT_FOUND"
```

几点实测结论：

- **一张卡在上游由两半命名**：`source_type` 与 `out_biz_no` 必须成对给出，只给 `card_id` 不行 —— 列表里那两半都有，插件照原样传
- **参数是 snake_case**：`source_type` / `out_biz_no`，写成 camelCase 会被当成空值拒绝
- **列表必须带分页**：不带 `page`/`size` 时上游回 `2013 invalid params`，插件按 `total` 翻页读完
- **卡会过期**：`expire_time` 过了就没了，所以到期日要显示出来
- **用掉不可撤销**：`outcome` 不是 `SUCCESS`/`OK` 时插件明说没有用掉（比如 `NOT_FOUND` 表示这张卡上游已经不认了），不会把拒绝画成成功
- **重置之后不会自动重发对话**：上游的重置只改额度窗口，插件在成功后会重新读一次用量，仅此而已

卡的名字用上游自己的词：上游给了 `extra` 就用它（比如「M4发布」），没给就用它的 `source_type`（`mcode_signin`、`m4onlinetest1111`）—— 没有哪张卡会显示成空行。读不到卡时会明说「重置卡读取失败」，而不是假装你没有卡。

### 账户用量画像

账户的**用量历史**由开放平台的用量汇总接口给出，与「本机累计 token」是两回事 —— 后者只统计这台机器发起的请求：

```
GET https://www.minimaxi.com/backend/account/token_plan/usage_summary?token_type=5&heatmap_days=365&business=Agent&device_platform=desktop
Authorization: Bearer <OAuth 令牌>
```

卡片显示的是其中有行动价值的几项：

| 字段 | 含义 |
| --- | --- |
| `current_consecutive_days` | 连续使用天数 |
| `active_days` / `total_days` | 统计窗口内有使用的天数 / 窗口长度 |
| `total_token_consumed` | 窗口内累计消耗（上游自己的写法，如 `826.14M`） |
| `usage_ranking_percent` | 用量排名分位 |
| `most_active_day` | 最活跃的一天及其消耗 |

这一节读到的数据**不需要订阅 M Plan**：该接口属于账户域，用 OAuth 令牌即可读取，与限额窗口（属于订阅）不同。

### 图像与视频生成（H3）

插件页多了一个「生成」面板，可以直接用 MiniMax 的 **H3 生图**与 **H3 视频生成**：

- 图片：`MiniMax-H3-Image`（另有 `MiniMax-H3-Image-Highspeed`），可选画幅与 1K / 2K / 4K 清晰度
- 视频：`MiniMax-H3-Max`（默认）或 `MiniMax-H3`，时长、分辨率与画幅**按所选模型各自可用的范围列出**（H3 支持 4–15 秒与 2K，H3-Max 支持 5–15 秒、最高 768P；两者都支持 480P / 720P / 768P，但 720P 只有 16:9 与 9:16 两种画幅）

两者走的都是**开放平台官方文档给出的接口**：

```
POST https://api.minimax.cn/v1/images/generations          # 文生图，同步返回
POST https://api.minimax.cn/v2/video_generation           # 创建视频任务，异步
GET  https://api.minimax.cn/v2/query/video_generation/{id}  # 轮询任务
```

**不需要用户配置任何密钥。** 生成接口要的是开放平台的 API 密钥（`sk-cp-…`），而这个密钥是**账户自己的**：插件用 OAuth 令牌问 `token_plan_credit`（它本来就在读这个接口拿积分），响应里的 `api_key` 就是它。实测（2026-11-10）：

| 请求 | 鉴权 | 结果 |
|---|---|---|
| `/v1/images/generations` + `sk-cp-` 密钥 | 200，8.5 秒出图 | 1184×880 JPEG，395 KB，6401 tokens |
| `/v1/images/generations` + OAuth 令牌 | 401 `1004 login fail` | 生成接口只认 API 密钥 |
| `/v2/video_generation` + `sk-cp-` 密钥 | 200，任务 90 秒后 `succeeded` | 5 秒 768P 成片，162745 tokens |

生成的图片会**存进 DSH 的附件库**（`ctx.attachments`），所以它留在 DSH 自己的存储里，而不只是这个浏览器标签页。

#### 与桌面 App 的两处不同（实测所限，如实说明）

1. **模型选择器通过对话适配器桥接生图。** DSH 宿主的 `ctx.llm` 仍只有对话适配器注册点（`registerAdapter`），没有原生的图像输出模态。本插件通过在 `LlmAdapter` 层暴露非推理的 `MiniMax-H3-Image` / `MiniMax-H3-Image-Highspeed` 条目并拦截对应请求来支持直接在模型选择器中生图：自动从消息记录提取用户提示词（过滤插件/框架上下文）、拦截会话标题与压缩等辅助请求（避免误扣费）、下载图片落盘至 `~/.dsh/minimax-images/` 并以 Markdown 预览返回；选中 H3 生图模型时，输入框工具栏会显示画幅与清晰度（1K / 2K / 4K）切换胶囊，也支持在提示词内用 `--ar 16:9` / `--2k` / `--n 2` 单次覆盖。原插件页与输入框「生成」面板继续保留。
2. **视频在 DSH 侧目前没有承载。** `pi-ai`、`dsh-llm`、`dsh-attachment`、`dsh-llm-pi-ai` 四个包里关于 video 的声明各为零处 —— 没有视频内容块、没有附件媒体类型、没有渲染。视频因此只能生成后在面板里播放与下载，不能像图片那样进对话。

图片进对话是可行的：宿主公开了 `ctx.attachments.admitPromptContent()`，插件可以独立完成「生成 → 落库 → 拿到持久引用」；但附件入口是浏览器 `File` 上传，**没有附件库**可供挑选，因此要进对话仍需作为下一轮 prompt 的一部分提交。这一步已由 0.6.1 完成（见下）。

### 关于续期

OAuth 令牌有效期约 1 小时，**由桌面 App 自己续期**。插件**只读不写**：它读 `auth.json`，并读同目录的 `auth-state.json`（3.1.23 起 App 用它记录当前登录的 `generation`、`status`、`storeKind`）判断这份凭据是否仍属于 App 当前那次登录。插件**不会**发起登录、不会登出。写入只发生在你自己点了按钮之后：切换两个积分开关，或消费一张你选中的重置卡。

> 为什么不再替 App 续期：授权服务器会**轮换** refresh token，所以续期成功就必须把新的一对写回；而 App 现在只在 `auth.json` 与 `auth-state.json` 的 `generation` 一致时才信任这份凭据，在 App 自己的锁之外写回会让两者对不上，App 随即报 `error` 并要求重新登录。**代价**是：App 没开且令牌已过期时，插件不再自动续期，需要打开一次 App。

> 这一节的结论与 0.2.x 的「无法显示额度」相反。当时的调查按 `credits` / `quota` / `summary` 这类英文语义猜路径，真实接口用的是 `commerce` / `membership` 这套计费域词汇，因此全部落空；后来是从桌面 App 自己的运行日志（`%APPDATA%\MiniMax\logs\api-*.log`）里读出它每天真实调用的 URL，才定位到这条路径。

## 已知限制

- **仅支持国内版（`agent.minimax.cn`）**。国际版网关是否可用**未经验证**，请勿据此推断其他区域可用。
- **推理能否关闭由上游逐模型声明，插件只照做**。当前目录里 `M3` 声明为 `switchable`（可以关），`M4` 与 `M3.1-Flash` 声明为 `forced_on`（关不掉，首字延迟因此高于非推理模型）；上游若给出 `forced_off`（必须关）或 `hidden`（不提供思考控件）的模型，插件会按声明发布，不给与之矛盾的档位。
- **未登录时模型列表是内置兜底**。此时选择器中仍会显示 `M3`、`M3.1-Flash` 两个内置条目，但它们无法真正调用；登录后才会切换为上游实时目录。判断是否可用，请以实际调用结果为准。
- **积分只覆盖 MiniMax Code 的赠送/购买积分**，不包含开放平台钱包余额与已购积分池，插件也不会把金额折算成积分。
- **余额是账户级数值**，两次读取的差值包含 MiniMax Code 其它客户端的并发消耗；本机单独的消耗看胶囊里的 token 数与等效金额。
- **等效金额是按公开价目表折算的估值**，不是实际扣费；官方未公开 token 与积分的换算关系。
- **OAuth 令牌过期时积分胶囊会暂时失效**。复用桌面 App 登录态时，打开一次 MiniMax Code 让它自行续期即可（插件只读，不替 App 续期）；用插件自己登录的，插件会用自己的 refresh token 续期（服务端会轮转 refresh token，插件会把新的一对写回自己的文件）。这不影响模型对话。
- **签到需要账号能领**。签到是上游给账号的权益，插件只是替你按那个按钮；服务端判定「暂不可签到」时插件只会如实显示，不会重试或绕过。
- **自动签到默认关闭**，且只在服务端明确说「当天可领」时才发请求、每天至多一次。是否开启、以及这样做是否符合 MiniMax 的服务条款，请自行判断。
- **不提供设置界面卡片**。插件不在 DSH 设置页注册卡片；界面只在输入框工具行增加一枚胶囊（**仅选中本插件的模型时显示**），以及插件页面里的一张小卡片。
- **上游接口非公开**，MiniMax 客户端更新后可能失效。余额接口失效时胶囊会显示「积分不可用」，不会影响模型对话。
- **发图依赖宿主的附件服务**。模型目录声明了 `image` 模态（`M3`、`M3.1-Flash`），但把持久化附件读成请求字节是宿主的活儿：宿主没有附件服务时插件仍能加载并服务文本，只是带图的请求会被拒绝。
- **上下文窗口按网关的真实上限声明（1,000,000），不是目录里的 512,000**。上游 `limit.context` 是**默认档位与计费分界**（输入超过 512k 的部分按更高倍率计费），`context_window_options` 里最大的一档才是网关执行的硬上限。实测（2026-10-25）：946,206 tokens 正常受理，1,050,000 被拒（`invalid params, context window exceeds limit (2013)`）。此前按 512,000 声明，长会话一旦过线就**每一轮**都被判成「上下文溢出」，模型其实答得好好的，回复却被丢掉（`pi-ai detected context overflow`）。
- **设备码流需要能访问 `account.minimax.cn`**，且授权时要在浏览器里能登录 MiniMax 账号。某些内网或受限网络下打不开授权页。

## 版本号怎么读

本插件的版本号遵循语义化版本，**而且每一级对应的事情是固定的** —— 读版本号就能预知能发生什么：

| 版本号 | 意味着什么 |
| --- | --- |
| **patch**（x.y.**z**） | 修一处缺陷。**无新增配置项、无接口变化**。已有的界面与行为不变，只是某处原来不对。 |
| **minor**（x.**y**.0） | 新增一项**用户可见**的能力，或改变已有提示的形状。**无接口变化**，既有配置键的含义不变。 |
| **major**（**x**.0.0） | 破坏性变化：既有配置键的含义改变、界面重排到需要重新适应，或依赖的宿主接口换代。 |

更新记录里的每一版开头都写着这一版为什么是该级别，以及**这一版刻意没做什么** —— 边界比功能更值得知道，所以它写在了前面。
## 本 fork 的更新记录

本 fork 的版本号从 `0.1.0` 重新起算。下一节是 fork 之前的上游历史（止于 `0.11.0`），保留原样以便对照。每一版的开头同样写着为什么是该级别、以及刻意没做什么。

### 0.8.2（2026-12-20）

> 版本号是 **patch**：这一版修一处缺陷 —— 续期被服务端以 `invalid_grant` 明确拒绝的凭据，过去仍按 5 分钟一轮反复重试，卡片一直显示「凭据被拒，N 后自动重试」。没有新增配置项、没有接口变化。

#### 续期被永久拒绝的账号不再空转

- **读出服务端的拒绝原因**：`refreshPluginCredential` 在 `HTTP 400/401` 时读取令牌端点返回的 OAuth 错误码（`error` / `error_description`），只把错误码带进消息（如 `续期失败: HTTP 400 invalid_grant: ...`），令牌本身仍被脱敏。
- **`invalid_grant` 记成永久拒绝**：`blockAccount` 见到 `invalid_grant` 时给账号标上 `credentialDead: true` 并去掉 `blockedUntilMs`；此时无论等多久，`isAvailable` 都为假，账号不再参与轮换，`ensureAccountCredential` 不再拿它去换 token，`markAccountFailure` 也不会再把这个标记改回 5 分钟重试。
- **其余拒绝保持不变**：普通 `HTTP 400/401`（没有 `invalid_grant`）、5xx、断网仍按原来的 5 分钟定时解除。
- **手动「测试」与重新登录清掉标记**：`poolTest` 成功读取会员信息，或 `login-poll` 重新登录成功，都会删掉 `credentialDead`；`unblockAccount` 也会一并清除。

#### 刻意没做

- **不自动重登**：`invalid_grant` 意味着 refresh token 已失效，只能重新扫码/登录；插件不会尝试代替用户登录。
- **不改令牌端点与请求签名**：续期请求本身不变，只是多读了错误响应体里的错误码。

### 0.8.1（2026-12-19）

> 版本号是 **patch**：这一版修一处缺陷 —— 切换账号时积分会串到别的账号名下，对话框里积分突然变成 0。没有新增配置项、没有接口变化。

#### 积分跟着账号走，不跟着「当前账号」走

- **槽位记住自己属于谁**：读变量（积分、签到面板、错误）之前只按 `pool.currentId` 回写；切账号时 `currentId` 先变、异步读还没回来，读到的旧账号积分就写进了新账号的槽，两个账号的积分互换/被 0 覆盖。现在模块级变量带着 `activeSlotId`（这些值实际归属的账号），回写只落到自己的槽。
- **切账号立即切槽**：`activateAccount` 先 `useSlot(id)` 再改 `currentId`，读请求发出时 `activeSlotId` 已经是新账号，不会再读旧槽的积分。
- **异步读不再写错人**：`refreshCredits` 以发起时的账号为 owner，落地前核对 `currentPoolAccount()` 与 `activeSlotId` 都是它；被切走就丢弃，写回只写 owner 槽，镜像到模块变量前再核对一次。
- **签到/领取同理**：`refreshSignin`、`performClaim` 以发起时的账号为 owner，结果写 owner 槽，只有 owner 仍是当前槽才更新面板；`revokePluginCredential` 只清被吊销那一个槽，不再清掉当前显示。
- **删账号立即切槽**：`poolRemove` 删掉当前账号后先 `useSlot(下一个)` 再继续。

#### 刻意没做

- **没有改积分接口与刷新频率**：自动/手动刷新、401 续期重放照旧。
- **没有改账号池的持久化格式**：只改内存里的槽位归属，文件格式不变。

### 0.8.0（2026-12-18）

> 版本号是 **minor**：这一版重排插件页首行 —— 去掉右上角的 Plan 列，并把「每日签到」挪到积分右边与积分并列。没有新增配置项、没有接口变化。

#### 首行只剩积分与每日签到

- **去掉首行右上角的 Plan 列**：主卡右上那块（此前显示 "response carried no rate-limit windows"）已移除。
- **每日签到移到首行右侧**：签到块从积分卡下方挪到首行，与积分并列成两列；签到块样式改由调用方传入，不再自带分隔线。
- **Plan 信息没有丢**：额度与 Plan 明细仍在插件详情页的「诊断信息」折叠区里。

#### 刻意没做

- **没有改签到逻辑与接口**：签到签名、到账才记已签、401 续期重放全部照旧。
- **没有删 Plan 相关代码**：Plan 行与限额提示仍供详情页使用。

### 0.7.9（2026-12-17）

> 版本号是 **patch**：这一版修一处缺陷 —— 每日签到一直「假成功」、积分从未到账。没有新增配置项、没有接口变化。

#### 签到：签名发请求，到账后才记已签

- **按桌面端（3.1.26）的方式给签到请求签名**：服务端对未签名的签到/状态请求会返回一个「成功形状」的响应，但实际不给积分；插件因此把当天记成已签到，之后也不会再重试。现在请求带上了桌面端的查询参数（`unix`、`timezone_offset`、`desktop_version` 等）、`yy` / `x-signature` / `x-timestamp` 头和桌面 UA，签到后积分真实到账（6 个账号实测均已入账 400 积分）。
- **以服务端周期为准**：不再用本地 `lastClaimDay` 跳过签到 —— 旧版本写下的「已签到」恰恰是没到账的那次。是否可签由服务端 `signin/status` 返回的今日状态决定。
- **到账才记已签**：签到响应回来后，回读今日状态确认为「已签」才写 `lastClaimDay`；否则报「签到未到账，今日仍可领取」并保留可重试状态，下一次扫描继续尝试。
- **401 续期重放照旧**：签到请求走 `callWithRenewedCredential`，token 失效时仍会强制续期一次再重试。

#### 刻意没做

- **没有改签到周期与积分规则**：仍是每日一轮、400 积分，失效规则不变。
- **没有改其它账号接口的签名**：只对签到状态/领取两个接口加了签名。

### 0.7.4（2026-12-14）

> 版本号是 **patch**：这一版只放宽宿主版本上界 —— DSH 桌面版 2.0.27-next 的内核是 `0.3.0-rc.1`，落在 `<0.3.0-0` 之外，插件在预检阶段就被判为不兼容而禁用。没有新增配置项、没有接口变化，`lib/` 代码一字未动。

#### 兼容 `0.3.0-rc.1`

- **`engines.dsh` 与 `@deepseek-ai/dsh-*` peer 的上界由 `<0.3.0-0` 放宽到 `<0.4.0-0`**：预检在 manifest 带 `engines.dsh` 时只看这一条，`<0.3.0-0` 会连 `0.3.0-rc.1` 一起拒掉（prerelease 的 `0` 低于 `rc.1`）。
- **下界不变**，仍是 `0.1.6-alpha.2`；本版用到的宿主接口逐个核对过在 `0.3.0-rc.1` 里仍然存在，因此这是放宽声明、不是猜测。

#### 刻意没做

- **没有改构建产物**：`lib/`、`locale/`、客户端半边与上一版完全相同。
- **没有动其它被同一门禁挡住的插件**：`dsh-connect-trae-models`、`dsh-hooks`、`dsh-super-code`、`dsh-workbuddy` 各自需要单独核对。

### 0.7.3（2026-12-12）

> 版本号是 **patch**：这一版修一处缺陷 —— 自动续期时的并发竞态会把健康账号误判成失效、要求重新登录。没有新增配置项、没有接口变化。

#### 账号池：不再因续期竞态被迫重登

- **同一账号的续期只发一次**：refresh token 每次续期都会轮换（旧的一次性作废）。状态轮询会同时刷新积分和签到、模型请求也会续期，多个任务可能拿同一个旧 refresh token 同时请求：第一次成功轮换、第二次拿已作废的旧 token 被服务端拒，账号就被误判「凭据已失效」并撤销登录。现在按账号去重——同一时刻只允许一个续期请求，其余等待并复用结果，账号不再被自己「挤下线」。

#### 刻意没做

- **没有改续期时机与有效期**：仍是到期前 2 分钟续期、token 12 小时有效。
- **没有动 401 自愈与签到缓存**：0.7.0/0.7.2 的行为不变。

### 0.7.2（2026-12-12）

> 版本号是 **patch**：这一版修一处缺陷 —— 重新登录或签到成功后界面残留「可签到」。没有新增配置项、没有接口变化，已有的界面与行为不变，只是显示不再滞后于服务端。

#### 签到卡片：重登与签到后立即显示真实状态

- **不再残留「可签到」**：签到周期被缓存在本地，状态轮询有 5 分钟 TTL。重新登录替换当前账号、或签到成功后，签到前那张「可签到」面板会残留到 TTL 结束，看起来像"要点 2、3 次才签到成功"——其实签到早已到账，只是显示没刷新。现在这两种情况都会清掉缓存的签到周期和计时器，下次状态轮询立即拉服务端权威状态，卡片马上显示「已签到」。

#### 刻意没做

- **没有改签到/续期逻辑**：签到请求、401 自愈、积分刷新都不变，只清显示缓存。
- **没有改 TTL 时长**：状态轮询仍是 5 分钟，只是关键操作后主动让它失效一次。

### 0.7.1（2026-12-12）

> 版本号是 **patch**：这一版修一处缺陷 —— 余额读不到时账号池消失。没有新增配置项、没有接口变化，已有的界面与行为不变，只是把本不该藏起来的池子重新显示出来。

#### 账号池：余额读不到时不再消失

- **「积分不可用」时也能切号**：以前只要余额读不到，插件页就走精简分支，只画积分卡片和生成面板，把账号池一起省了 —— 恰恰是账号出问题、最需要切换的时候池子却不见了。现在余额读不到时账号池照样显示、照样能新增/删除/切换/测试/签到。

#### 刻意没做

- **没有改余额读取逻辑**：余额仍按原样读，读不到还是显示「积分不可用」；这一版只管让池子一起显示出来。
- **没有动生成面板**：生成面板本来就不依赖余额，行为不变。

### 0.7.0（2026-12-11）

> 版本号是 **minor**：这一版**改变**了凭据被上游拒绝（HTTP 401）之后的处理方式 —— 不再只等 5 分钟再拿同一枚 token 去撞，而是先用 refresh token 强制续一次、成功就自动重试；只有 refresh token 本身也失效才标记被拒。对外字段没有增删，`status.pool.accounts[].blockedReason` 的含义不变。

#### 账号池：服务端提前失效的会话现在能自己救回来

- **401 触发强制续期 + 自动重放**：插件以前只看本地过期时间判断要不要续期（提前 2 分钟），服务端提前踢掉会话时，本地仍显示有效，于是反复拿同一枚死 token 撞 401、被标记被拒，只能手动重新登录。现在任何账号 API（签到面板、余额、签到、当前账号的余额/签到）遇到 401，都会先用 refresh token 强制续一次，续成功就用新 token 自动重放那一次调用 —— 账号自己就回来了，不需要人手点「测试」或重新登录。
- **只有死 refresh token 才真的拒绝**：强制续期只有在该账号的 refresh token 也失效（续期返回 401/400 或没有 refresh token）时才返回 `signed-out` 并标记被拒、提示重新登录。续期的 token 会轮换，新 token 每次都写回凭据文件与账号池并持久化。
- **覆盖面**：`claimPoolAccount`、`refreshPoolAccountCredits`、`refreshCredits`（当前账号余额）、`refreshSignin`（签到面板）、`performClaim`（签到）五条路径统一走同一套「401 → 续一次 → 重放」，不再各自只做一次标记。

#### 刻意没做

- **没有做无限重试**：每次 API 调用最多强制续期并重放一次；再失败就按既有的拒绝计数走，不会形成对上游的死循环。
- **没有动自动签到的时间窗口和拒绝计数**：被拒账号等 5 分钟自动回池、连续拒绝才算终局等既有规则不变。
- **没有替用户重新登录**：refresh token 真死时，设备码登录仍需你自己在浏览器里确认。

### 0.6.0（2026-12-10）

> 版本号是 **minor**：这一版**新增**一个用户可见的按钮「刷新积分」和 `status.pool.accounts[]` 的 `creditError` 字段；既有键的含义、其余界面都不变。

#### 账号池：每个账号的积分都能刷新

- **不用切换就能看到最新积分**：后台每 2 分钟单独刷新一次非当前账号的余额，不再依赖签到或手动切到那个账号；当前账号仍走原有的 15 秒节奏。
- **配置页新增「刷新积分」按钮**：一次把全部账号的余额读一遍，每个账号一行结果；「全部签到」的结果现在也带上各自的最新积分值或读取失败原因，不再只说「签到成功」。
- **读失败会明说**：某个账号余额读不到时，卡片上显示 `积分读取失败：<原因>`，不会把旧数字继续当成最新值；只有凭据真被上游拒绝（HTTP 401）才让它出池等待重试，普通网络失败不影响选号。

#### 刻意没做

- **没有让每次 status 轮询都去读所有账号**：那会让请求数随账号数增长、把卡片响应拖慢；刷新走独立的后台节奏与手动按钮。
- **没有把读取失败当成账号不可用**：只是如实显示原因，账户仍可参与轮换 —— 余额显示不出来不等于凭据失效。
### 0.5.0（2026-12-09）

> 版本号是 **minor**：这一版只**新增**一个用户可见的设置项「默认推理等级」；`status` 只**新增** `reasoning` 字段，`pluginState` 只**新增** `defaultReasoningLevel`。既有键的含义、界面其余部分都不变。

#### 配置页：默认推理等级

- 插件页「显示」区块旁新增一个下拉，选项是 **跟随模型默认 / Low / Medium / High / XHigh / Max**。默认「跟随模型默认」，与以前的行为完全一致 —— 每个模型沿用上游 `default_effort`。
- 选定一个档位后，插件会在适配器返回的模型信息里把该模型 `reasoning.defaultEffort` 改成所选档位，宿主据此在请求未指定等级时自动下发。改动**即时生效**，无需保存、无需重启（适配器每次请求都重读这个设置）。
- **只对声明该档位的模型生效**：上游 `effort_options` 里没有该档位的模型一律保持自己的默认，不会被硬塞一个网关不接受的等级。当前目录里 `M4` 与 `M3.1-Flash` 声明了 low/medium/high/xhigh/max，`M3` 没有分档（推理只能开/关），所以选任何档位都不改变 M3。
- 选项里没有 `minimal`（pi-ai 有、上游没有）和 `default`（上游的 "default" 只是「不指定」，没有对应等级）。配置页上的说明与每张卡片下面的提示会写清当前档位实际落在哪些模型上。

#### 刻意没做

- **没有改宿主的 `profile.reasoning`**：那是 provider 级单值，跨模型共享，遇到不支持的模型会直接抛 `UNSUPPORTED_REASONING_EFFORT`。默认等级改在适配器返回的模型信息上，按模型单独判断。
- **没有在流式请求里偷偷替换 `options.reasoningEffort`**：宿主的 `prepareCall` 会校验调用方传入的等级必须等于它解析出的等级，改动只能发生在模型元数据层。

### 0.4.0（2026-12-09）

> 版本号是 **minor**：这一版**改变**了「账号被拒」之后的处理方式 —— 不再是永久停用，也不再需要手动点「测试」或「全部签到」才回得来；`status.pool.accounts[]` 只**新增** `blockedUntilMs` 一个字段，`blockedReason` 的含义收窄为「此刻正在等待重试」。既有键没有破坏性变化。

#### 账号池：被拒之后自己回来

- **被拒不再等于永久停用**：凭据被上游拒绝后，原先写的是 `ACCOUNT_BLOCKED_MS = Number.MAX_SAFE_INTEGER`，也就是**只有手动点一次「测试」才会解除**。现在是一个**有期限的标记**（`CREDENTIAL_RETRY_MS`，5 分钟），时间到就自动回池；回来还被拒就再记一次。真的失效的凭据每次回来都会失败，所以不会被无限重试，也不会再卡住任何人。
- **任何一个成功都立刻清掉标记**：续期成功、读到签到周期、签到成功、读到余额、读到签到状态 —— 这五条路径现在都会顺手清掉「凭据被拒」。这正是以前「点一下测试 / 全部签到就好了」的机制，只是现在由后台按 15 分钟一轮的节奏自己做，不需要人按。
- **一次 401 不再直接登出**：原先任意一次 `HTTP 401` 就 `revokePluginCredential()` —— 删凭据文件、切到下一个账号。而网关重启、桌面 App 与插件抢同一个 refresh token 都会回 401/400，看起来和「凭据被吊销」一模一样。现在要求**连续 2 次、且跨度 ≥ 3 分钟**才算终局（`REFUSAL_LIMIT` / `REFUSAL_SPAN_MS`）；在此之前只让这一次请求落到下一个凭据来源（桌面 App、legacy JWT），不删任何东西。正在等待重试的账号也不会被后台轮询累积成终局。
- **等待期结束后卡片不再装作要重新登录**：`status.pool.accounts[].blockedReason` 只在等待期内出现，并新增 `blockedUntilMs`；卡片显示「凭据被拒，HH:MM:SS 后自动重试」。到期没再被拒时这两个字段一起消失。

#### 积分面板：不再停在旧数字上

- **状态路由改成先算再发头**：原先 `res.writeHead(200)` 在 `await buildStatus()` **之前**，任何一处抛错都会让 catch 里的第二次 `writeHead` 抛 `ERR_HTTP_HEADERS_SENT`，响应没有正常结束，客户端拿到的是不完整应答。现在先算出文档再发头，catch 里也判断 `headersSent`。这条缺陷自该路由诞生起就存在，本机日志里已实际触发过两次。
- **一块读失败不再拖垮整张卡**：`buildStatus` 现在用 `readOr` 分别兜住余额、签到、登录态与诊断四块。失败的那一块退化成「未知」（登录态回 `reason: "status-unavailable"`）并记进 `lastUpstreamError`，其余照常渲染 —— 一张卡不该因为诊断那一栏读不到就整页空白。
- **两处缓存同时作废**：状态响应加 `Cache-Control: no-store`，客户端 `fetch` 加 `cache: 'no-store'`；`CREDIT_TTL_MS` 30 秒 → 15 秒。
- **切号后立刻重读**：`activateAccount` 现在把 `lastCreditAtMs` / `lastSigninAtMs` 归零。原先切过去之后仍沿用上一账号的时间戳，最多 30 秒内显示的还是旧账号的余额。

#### 刻意没做

- **没有做自动重新登录**：凭据真的失效（每次都拒）时仍然要你自己点登录 —— 设备码流程跑在浏览器里，插件不替你做这个决定。
- **没有把 5 分钟再缩短**：这个窗口是留给「桌面 App 与插件抢同一个 refresh token」的竞态的。更短只会让真死的凭据被更频繁地重试，而不会让它复活。
- **没有删掉「测试」和「全部签到」**：两个按钮都还在，只是不再是唯一的出路。
- **没有改 `poolClaimAll` 的语义**：它仍然是一次性把能领的都领一遍，只是现在不再需要它来「救活」账号。

## 更新记录（上游历史，fork 前）

### 0.11.0（2026-12-06）

> 版本号是 **minor**：这一版**新增**了用户可见的能力（两个积分开关、真的用掉一张重置卡），`status` 只**新增** `preferences` 一个键、`resetCards` 只**新增** `outBizNo` 字段，既有键的含义不变，也没有破坏性变化。

#### 上游这次改了什么

2026-12-06 对着本机 **MiniMax Code 3.1.24**（`app.asar`，28,063 个文件）读源码 + 重测上游接口（国内区）：

- **额度与积分不再只有一条路**：上游给账户加了一个**账号级开关** `token_plan_credit_fallback_enabled`（界面上叫「额度达限后使用积分」），默认**关闭**。关着的时候，周额度一满，**即使账户还有积分，模型调用也被直接拒绝**：`HTTP 429` + `当前已达到 Token Plan 用量上限……开启积分自动消耗。(2067)`。
- **第二个开关依赖第一个**：`enable_credit_first_for_high_cost`（「图片&视频生成优先消耗付费积分」）只有在 fallback 开启后才允许打开，否则界面上提示「请先开启积分消耗」。
- **两个开关和 `api_key` 在同一份应答里**：`GET /backend/account/token_plan_credit` 同时下发 `api_key`、`token_plan_credit_fallback_enabled`、`enable_credit_first_for_high_cost` —— 插件本来就在读这份文档取 `api_key`，只是没读那两个布尔。
- **重置卡能用了**：`POST /backend/account/reset_card/use`，body 是 `{source_type, out_biz_no}`（**snake_case**，且必须**成对**给出，只给 `card_id` 不行）；成功回 `{"outcome":"SUCCESS"}`，卡片已失效回 `NOT_FOUND`。
- **列表必须带分页**：`/reset_card/list` 不带 `page`/`size` 时回 `2013 invalid params`。
- **桌面 App 侧没有本地实现**：全 asar 搜 `自动消耗` 只有一处（错误分类器的注释），`auto_consume` / `credit_auto` / `quotaPriority` 等零命中 —— 这是服务端账号级设置，客户端只是调用那两个 `PUT`。
- **模型网关请求头里没有任何额度优先级参数**：优先级完全由服务端按账号决定，所以插件能做的只有读写这两个开关，不能改变顺序。

#### 新增

- **插件页的「消耗顺序」框**：两个开关直接对应上游那两个 `PUT`。改动即时生效 —— 它不涉及登录态，也没有需要重启的东西。读不到时显示为**未知**位置，而不是假装「关」。
- **「图片与视频优先消耗付费积分」在 fallback 关时是禁用的**，并写明原因（上游自己也是这么拒的）。这样那个必然被拒的请求根本发不出去。
- **重置卡可以真的用掉一张**：因为这是插件里**唯一不可撤销的操作**，做成两步 —— 先点「使用这张卡重置额度」，按钮才变成「确认使用」，再点一次才发出去。成功后重新读一次用量；失败（比如 `NOT_FOUND`）明说没有用掉，不会把拒绝画成成功。
- **`status.preferences`**：`{fallbackEnabled?, creditFirstForHighCost?, updatedAtMs?, error?}`。两个布尔**缺失即未知**（上游没说），不是 `false` —— 「不知道」和「关着」是两件不同的事。
- **`status.resetCards.cards[].outBizNo`**：消费一张卡要同时给出 `source_type` 与 `out_biz_no`，后者此前没被解析。没有这一半的卡仍然展示到期日，但不会画按钮。
- **`api_key` 与两个开关共用一次读取**：它们在同一份应答里，分两次读既慢又可能读到两个时刻的状态。缓存 5 分钟，开关写成功后立刻作废。

#### 修复

- **`generate` 路由在失败时给调用方一个空响应**：`src/index.ts` 的 GET 与 POST 两个分支原来都是**先写响应头、再 `await` 工作**；工作失败时 `catch` 里再写一次头，Node 抛 `ERR_HTTP_HEADERS_SENT`，异常逃出处理器、连接被销毁，客户端收到的是**空响应**而不是错误。现在先把结果算出来再写头。**这条自该路由诞生起就存在**（v0.6.4 到 0.10.0 五个版本的写法完全相同），此前测不到是因为路由用例用的是假 `res`，它容忍重复 `writeHead`；只有真实的 `ServerResponse` 才会抛。现在用真实的 `node:http` 服务器测住。
- **首次读取未落地时，必然被拒的请求仍会发出去**：`creditFirstForHighCost` 原来只在 `preferences` 已经读到、且明确是 `false` 时才拦；首次读还没落地时 `preferences` 是 `undefined`，于是放行了一个上游必然拒绝的请求。现在这种情况会**先补读一次**再判断 —— 「还没读到」不等于「关着」，但也不能当成「开着」。
- **写开关的拒绝被当成成功**：上游拒绝时 `base_resp.status_code` 非 0 而 HTTP 仍是 200。现在读 body，拒绝时抛出并让开关保持原样。
- **`refresh()` 里注入的时钟没有传给偏好读取**：`preferencesAtMs` 会变成真实时钟而不是注入的 `now`，让「多久之前读的」在测试里不可断言。测试抓到的。

#### 刻意没做

- **没有做「优先使用 5 小时额度」这个开关** —— 因为那**就是默认行为**（上游原文：「消耗顺序：{{plan}} > 积分」）。真正挡住人的是「额度达限后使用积分」关着，所以做的是那一个。
- **没有做批量用卡、自动挑卡**：用掉一张就少一张，插件只列出到期日、只在你点了两次之后用掉你选的那一张。
- **没有在重置后自动重发对话**：上游的重置只改额度窗口，插件重新读一次用量就停下。
- **没有把「免费积分有使用范围」做成拦截**：上游的提示是「免费积分（如签到奖励）不可用于{{models}}」，但插件不知道它具体指哪些模型，所以只把这句显示出来，不假装自己知道。
- **没有替上游判断该用哪个开关**：两个开关的默认值与组合由上游决定，插件只如实呈现与转发。

### 0.10.0（2026-12-04）

> 版本号是 **minor**：这一版**新增**了用户可见的额度规则提醒与模型字段，并**改变**了插件对桌面 App 登录态的处理方式（**不再替 App 续期**）。`status.models` 只**新增**字段，既有键含义不变。**唯一一处破坏性变化在模块导出面上**：`refreshOAuthCredential` 与 `writeOAuthCredential` 被删除 —— 它们存在的全部意义就是往桌面 App 的凭据文件里写，而那正是这一版不再做的事。

#### 上游这次改了什么

2026-12-04 对着本机 **MiniMax Code 3.1.23**（`app.asar`）读源码 + 重测上游接口（国内区）：

- **接口本身零变化**：模型目录 118 条路径、会员 39 条、`credit/details` 11 条、`token_plan_credit` 12 条、`usage_summary` 26 条，与 12-03 的基线逐字节相同。变的是**App 怎么读这些答案**。
- **`thinking_config.mode` 多两个值**：`forced_off`（必须关推理）与 `hidden`（不提供思考控件）。此前插件只认 `switchable` / `forced_on`，其余一律当「推理强制开」—— 对这两个新值是**方向相反**的错。
- **字段有两种拼写**：`contextWindowOptions` / `contextWindowOptionHints` / `advisorRecommended`，以及 `thinking.effortOptions` / `thinking.defaultEffort`；两种拼写都在且不一致时，App **整个字段丢弃**。
- **App 会过滤 `enabled: false` 的模型**，`model_order` 只对过滤后的模型生效。
- **App 的校验是「整块拒绝」**：档位列表有重复或非字符串 → 整块丢，并连带丢掉 `default_effort`；窗口提示必须指向模型真提供的窗口且值必须是 `higher_usage`；`variants` 里标了 `disabled: true` 的形式不可用。
- **`capabilities` 多两个键**：`max_images_per_request`（每请求图片上限，与附件数是两件事）与 `support_json_object_output`。
- **App 的凭据多了状态文件**：`auth-state.json`（`status` / `storeKind` / `generation` / `expiresAtMs`），App 只在 `auth.json` 的 `generation` 与它一致时才信任凭据，不一致直接报 `error`。
- **目录请求带参数**：App 用 `?region=<region>&buildEnv=prod` 请求模型目录。带与不带，12-04 当天答案逐字节相同。

#### 新增

- **插件页与胶囊明细显示「重置卡」**：额度窗口用完时，重置卡是能立刻开新一轮的唯一手段，所以它的**到期时间**比大多数数字都重要。插件现在读上游的 `/backend/account/reset_card/list`（实测 2026-12-05：本机有 3 张，其中一张上游自己标着「M4发布」），在 Plan 框里逐张列出到期日，并提醒「额度用完后可用它重置」；短窗口用满时，文案改成「<窗口> 限额已用完，现在可以用它重置」—— 窗口名取自上游自己的窗口长度。**插件不会替你用掉它** —— 用掉额度是人的决定，上游的 `POST /backend/account/reset_card/use` 插件不碰。卡的名字用上游自己的词（`extra`，没有就用 `source_type`），读不到时明说「读取失败」而不是假装你没有卡。
- **订阅到期时间带上了倒计时**：Plan 框里原来只有到期日期，现在同时写明「还有 N 天」—— 日期是查表，天数才是能据此行动的数。
- **插件里加了「周额度 ≠ 5 小时额度」的提醒**：Go / Explore / Build 档下 **M4、图片、视频只消耗周额度，不占用 5 小时额度**，其他模型两个都消耗；Scale 档所有模型都只消耗周额度。提醒按 `plan.tier` 分两套文案，显示在插件页的 Plan 框与胶囊明细里（规则出自[官方用量规则](https://platform.minimax.io/docs/m-plan/usage-rules)与 [M Plan 概览](http://platform.minimax.cn/docs/m-plan/intro)，不是插件自己编的）。
- **目录按 App 的方式请求**：`?region=<region>&buildEnv=prod`。上游哪天按环境给不同答案，插件拿到的就是同一个答案。
- **模型清单显示更多上游字段**：每请求图片上限（`max_images_per_request`）与上游自己的 `hint` 原文。
- **M4 进价目表**：等效金额折算补上 `MiniMax-M4`（输入 5 元 / 输出 20 元 / 缓存读取 0.3 元，每百万 tokens，国内官方价目）。**没有**为它虚构高档位 —— 官方只公布了 M3 的 >512k 翻倍规则。
- **两种拼写都读**，冲突时与 App 一样整块丢弃；`thinking.effortOptions` / `thinking.defaultEffort` 也读。
- **`enabled: false` 的模型不再出现在选择器里**。

#### 修复

- **`forced_off` / `hidden` 不再被当成「推理强制开」**：`forced_off` 的模型只提供「关」，若上游列了 `none-thinking` 形式就发 `thinking: {type: "disabled"}`，没列就按「不推理」发布；`hidden` 的模型**一个档位都不给**（含「关」）。App 自己的解析器对与模式矛盾的请求直接回 `invalid parameter`，所以插件必须让那个请求**发不出去**。
- **插件不再替桌面 App 续期**（这是这一版最重要的行为变化）：续期会轮换 refresh token，成功就必须写回；而 3.1.23 起 App 用 `auth-state.json` 校验 `generation`，在 App 的锁之外写回会让两个文件对不上，App 报 `error` 要求重登。**代价**：App 没开且令牌已过期时，插件不再自动续期，需要打开一次 App。插件现在**读** `auth-state.json`，并据此给出具体提示（`desktop-token-expired` / `store-not-file` / `inconsistent`），而不是一句笼统的「已过期」；插件页上会把这句话显示出来。
- **凭据文件里有多条记录时读错一条**：原先取 `Object.values(records)[0]`；现在优先取 `clientId` 为 `mcode-public`、且 `generation` 与 App 状态文件一致的那条。
- **上游校验与 App 对齐**：重复/非法的档位列表、指向不存在窗口的提示、标了 `disabled` 的思考形式，都不再被半读半用。

#### 刻意没做

- **没有实现「带锁续期 + 同步写 `auth-state.json` + 处理 `refresh/` 日志」的完整协议**。那需要与 App 的跨进程锁协作，且一旦失败仍可能让用户掉登录；只读是唯一不会破坏登录态的做法。
- **没有把 `options.reasoningSummary` 发到线上**：pi-ai 用每次请求的 `thinkingDisplay` 携带它，而插件的 provider profile 够不到那个选项。**读了、在 `status.models` 里报出来了，但既不发也不显示在界面上** —— 猜一个值发出去不如不发。
- **没有改动 M3 的推理开关**：它仍是 `switchable`，行为与 0.9.0 相同。

### 0.9.0（2026-12-03）

> 版本号是 **minor**：上游在本月更新了两次，插件因此**新增**了模型与推理档位等用户可见的能力，并**改变**了模型列表的排序与插件页上的一块内容。**无接口变化** —— `status` 的 `models` 与 `plan` 只**新增**字段，既有键的含义不变；新增的 `status.activity` 是一个独立的新键。

#### 上游这次改了什么

2026-12-03 实测（`agent.minimax.cn`，国内区）：

- **模型目录从两个变成三个**，新增 **`MiniMax-M4`**。上游在目录里把它标为 `advisor_recommended`，并把 `model_order` 写成 `MiniMax-M4, MiniMax-M3.1-Flash, MiniMax-M3` —— **推荐项排第一**。
- **每个模型多了一批字段**：`capabilities`（附件数、内联图片/视频大小、请求体大小）、`variants`（思考形式）、`effort_options` 与 `default_effort`（推理档位）、`context_window_options` 与 `context_window_option_hints`（可选窗口与提示）、`thinking_config.default_value`。
- **目录答案自带 TTL**：`ttlSeconds: 300`，另有 `version: 1.0`。
- **账户答案多了一批字段**：`model_display`（每个模型的访问状态）、`managed_model_group_display`（限时活动）、以及套餐的 `plan_type` / `will_renewal` / `can_upgrade` / `next_plan_name` / `upgrade_action` / `is_pro_builder` / `is_migrated_to_op` / `op_group_id` / `token_plan_combo_id` / `pending_credit` / `purchase_source` / `daily_login_gift_credit_remaining`。

#### 新增

- **`M4` 进目录了**：插件从上游实时拉目录，`M4` 因此自动出现，不必等插件发版。**兜底列表**也补上了它 —— 拉不到目录时，模型选择器仍然给得出 `M4`。
- **模型按上游的顺序排**：此前插件用的是上游**键的顺序**（`M3`、`M3.1-Flash`、`M4`），而上游自己给的是 `M4` 优先。现在按 `model_order` 排，上游推荐的模型排在最前。
- **推理档位可选了**：`M3.1-Flash` 与 `M4` 声明 `effort_options: [default, low, medium, high, xhigh, max]`，插件据此置 `compat.forceAdaptiveThinking`，让 pi-ai 发 **`thinking: {type: "adaptive"}`** 并把档位放进 **`output_config.effort`**（实测网关接受）。此前 pi-ai 发的是预算形式 `thinking: {type: "enabled", budget_tokens}`，**那条路带不了档位**。宿主里可选的档位也**只有上游声明的那几档** —— `minimal` 被隐藏，`xhigh`/`max` 按上游声明才出现。
- **插件页显示限时活动**：上游发布 `managed_model_group_display`（本次实测为「闲时 0.5× 消耗」，每日 23:00 至次日 09:00 额度减半）后，插件把它显示出来 —— **它直接决定此刻一次请求要花多少**。此前文档写着「目录里没有任何促销形状的字段，所以插件不画活动徽章」；那个结论**对目录仍然成立**，但活动是出现在**账户答案**里的，所以徽章从那里取，而不是从目录里取。
- **插件页显示模型清单**：每个模型列出上游新说的几件事 —— 推荐标记、思考档位、附件上限，以及**这个账户**能不能用（`model_display` 的 `access_state`，原样透传，不自造词表）。
- **目录按上游给的 TTL 保鲜**：上游在答案里写明 300 秒，插件就用它决定多久再拉一次（插件自己的 5 分钟只当下限）。
- **套餐详情更全了**：插件页上除了档位与到期日，还会显示上游说的续期、升级、迁移状态等。

#### 修复

- **`variants` 里列着「关掉思考」，不代表网关真的会接受**：实测 `M3.1-Flash` 与 `M4` 的 `variants` 都列了 `none-thinking`，但网关对这两个模型一律回 `400 ... requires adaptive thinking`。插件因此**继续以 `thinking_config.mode` 为准**（`switchable` 才允许关），没有改用 `variants` 判断 —— 改了就会让关思考的开关在两个模型上变成一颗定时炸弹。
- **Windows 上一个与本次改动无关的既有测试失败**：`tests/image-model.spec.ts` 断言 Markdown 里出现的是**未转义**的路径，而实现按设计转义了 `~`、空格与括号。Windows 的临时目录名是 8.3 短名（`ADMINI~1`），其中含 `~`，所以只在 Windows 上失败。断言改为按同一套规则转义，与实现对齐。

#### 刻意没做

- **没有为 `M3` 发明档位**：上游没给 `M3` 声明 `effort_options`，插件就**不给它编** —— 它的思考形式与档位都保持原样。
- **没有按 `variants` 放开「关掉思考」**：见上，`variants` 在这件事上不可信。
- **没有把 `access_state` 翻成插件自己的说法**：上游的词原样透传。上游随时可能再加一个状态，插件自造的词表只会错。
- **没有做价格显示**：目录里仍然没有任何价格字段（`docs/ACCOUNT-ENDPOINTS.md` 里的结论不变），插件不会说一次请求花了多少钱。
- **没有动 `M3` 的上下文窗口**：`M3` 与 `M3.1-Flash` 的默认窗口是 512k、硬上限 1M，`M4` 的默认窗口是 400k、硬上限同样是 1M。插件对外仍按**上限**声明 —— 声明默认窗口会让超过 512k 的对话每轮都被误报成上下文溢出。

### 0.8.0（2026-11-25）

> 版本号是 **minor**：新增「视频模型可选」这一项用户可见的能力，并改变生成失败时的提示形状。**无接口变化** —— `status` 的 `generation` 块只**新增**字段，既有键的含义不变。

#### 新增

- **视频可以选模型了**：`MiniMax-H3-Max` 与 `MiniMax-H3` 二选一，默认取前者。这不是为了好看 —— 实测（2026-11-25）在 `Go` 档位下 **`MiniMax-H3` 会被上游直接拒绝**：提交时 `HTTP 402`，任务最终 `failed`，`error.code` 为 `2068`「当前 Token Plan 套餐等级不支持该模型，请升级套餐后使用。」，而 `MiniMax-H3-Max` 同一时间四个任务全部 `succeeded`。此前面板把 `MiniMax-H3` 写死在请求里，**订阅了 Go 的人点「生成视频」必然失败**。
- **视频的选项按所选模型各自列**：H3 支持 4–15 秒（此前面板从 5 开始，少了 4）、分辨率含 2K；H3-Max 支持 5–15 秒、分辨率到 768P。两者都合法的是 480P / 720P / 768P。选了 H3-Max 就**不会再给你 4 秒或 2K** —— 这两个它会拒绝，而每一次被拒的尝试都是一次白按。
- **720P 只在有合法画幅时才出现**：实测 720P 只接受 `16:9` 与 `9:16`，其它画幅报 `invalid params, resolution 720P only supports ratio 16:9 or 9:16 (2013)`。选 720P 时画幅会自动收窄为这两项。
- **`adaptive` 画幅**：只在图生视频（给了首帧）时有意义，纯文本调会被拒 `t2va(纯文本)场景必须显式指定 ratio 且不能为 adaptive`，所以面板不列它。

#### 修复

- **任务失败时会说出上游的原因**：视频任务查询的响应里有 `task.error.{code,message}`，此前插件不读它，失败时只能显示笼统的「生成失败」。现在原因被透出并原样展示 —— 包括上面那条 2068 的套餐话术。注意那里的 `code` 是**字符串** `"2068"` 而不是数字，插件按数字归一后再分类。
- **套餐门槛归到了正确的失败类型**：`402` 同时被「额度用尽」与「套餐额度不够」使用，此前按 `error.type`（叫 `insufficient_balance_error`）判会一律说成余额不足。现在先看上游的措辞 —— 说到套餐/升级就归「套餐」，说到余额/超出才归「额度」，都不是才按 402 归「套餐」。

#### 刻意没做

- **没有按套餐隐藏 H3**。插件读不到「这个账号能用哪些模型」的清单，硬写 `Go` 就不能用 H3 会在用户升级后变成新的错误。两个模型都列出来，让上游自己回答 —— 它拒绝时会把原因说清楚（现在也真的显示得出来）。
- **没有把 `2K` 给 H3-Max**。错误文案列出的合法集合里没有它，也没有实测跑通过，宁可少给一个选项，也不给一个可能必然失败的。
- **没有吞掉 `adaptive` 的语义**。它只对图生视频成立，而面板目前只做纯文本生成，所以不列；等首帧入口做出来再放它进去。

### 0.7.2（2026-11-20）

> 版本号是 **patch**：修「模型目录一直停在回退列表、且说不出原因」。无新增配置项、无接口变化。

- **修复「目录只读一次」**：模型目录原本**只在插件启动时读一次**。若那一刻凭据还没就绪（桌面 App 还没落盘、或令牌正在续期），这一次读取就没有发生，内置列表会被**整个会话**一直服务着 —— 没有第二次尝试，也说不出原因。现在卡片每次读状态都会在后台补一次目录读取（有间隔，不会把轮询变成请求风暴），凭据一就位就会恢复。
- **目录的时效与重试分成两个间隔**：**读到的** live 列表按 5 分钟的 TTL 信任（上游很少变，重读要花钱）；**没读到的**按 30 秒允许重试 —— 失败后的重试原本被 TTL 一并挡住，等于永不重试。
- **失败原因不再被自己抹掉**：刷新失败时先装上回退列表、再写原因；顺序反了的话，装列表那一步会把整个快照换掉，连带把刚写下的原因一起换掉。

### 0.7.1（2026-11-15）

> 版本号是 **patch**：修两处 0.7.0 引入的问题。无新增配置项、无接口变化。

- **修复「积分余额不见了」**：0.7.0 给胶囊的显示开关接线时，把 `useStatus()` 放在了组件的条件返回**之后** —— React 按调用顺序跟踪 hooks，条件返回让 hook 的数量在两次渲染之间不一致，真实 React 下整个组件崩溃，表现就是余额消失。修复后 hook 在任何条件返回之前执行。**这个 bug 的教训已写成守卫**：一条用例钉住「hook 在条件返回之前」的结构，并在跨 provider 切换的三次渲染序列下验证余额回来。此前的测试框架是宽容的假 React，抓不住这类崩溃 —— 结构守卫是当前条件下最强的钉法，并在守卫注释里如实说明了这一点。
- **修复「诊断信息栏样式不一致」**：此前是一块等宽字体的文本堆，与页面的圆角分栏卡片风格不符。现在与其它分栏一致：同样的圆角框、占满整行、逐行「标签 — 值」的普通字体排版；只有上游错误原文保留折叠与等宽字体（那是引用的证据，不是排版的选择）。

### 0.7.0（2026-11-15）

> 版本号是 **minor**：新增「诊断信息」分栏与「在输入框显示余额」开关，并改变生成失败时的提示形状。**无接口变化**，既有配置键的含义不变。

#### 新增

- **插件页新增「诊断信息」分栏**：只读事实表 —— 插件版本、区域、上游地址、登录来源、模型目录来源、宿主提供了哪几块能力（八项）、以及**上游最近一次错误的原文**。这一栏存在的唯一理由是**能被整段复制进 issue**：里面没有任何会改设置的控件。宿主的版本号**不在其中**，因为宿主没有把它交给插件 —— 一个要靠猜的行比没有这一行更糟。
- **「在对话输入框显示积分余额」开关**：默认开。关掉即隐藏胶囊里的余额，积分与其它一切不受影响，随时可以再打开。

#### 改变

- **生成失败时的提示从一句话变成三件事**：① 该做什么（按失败性质分类）；② **本次可能已被上游计费**（视频任务提交后读不回来时）；③ **上游的原文**（折叠显示，原样引用不转述）。
- **失败按性质分类**：`credentials` / `parameters` / `subscription` / `quota` / `rate-limited` / `upstream` / `local` 七类，每类各有各的建议。分类**按失败的形状**（HTTP 状态与措辞）而不是按错误码 —— 错误码是别的系统取的号，它改名或撤销那天，按号分类的代码会安静地不再匹配，而按「失败是什么」分类不会。

#### 刻意没做

- **没有把会话标题请求改到轻量模型**。宿主每个新会话会发一次标题请求，走的是主模型。实测（2026-11-15）：**我们的上游目录里只有两个模型**（`MiniMax-M3` 与 `MiniMax-M3.1-Flash`，同为 512K 上下文 / 128K 输出 / 推理模型），**没有更轻的模型**，而且目录里**没有价格字段** —— 无从判断改过去能省多少。没有实测证据支撑的改动不做。
- **没有给额度窗口之外的失败加冷却**。只给「上游可能已经受理、可能已计费」的那一类加；「参数错、没登录、本地就拒了」这类一分钱没花的失败**不加冷却**，改完立刻可以重试。
- **诊断栏里没有宿主版本号**。宿主没有向插件提供它的版本；那一行只能靠猜。
- **没有做「按模型摘除工具」的降级**。让模型静默失去全部工具能力，比报错更难被发现。

#### 测试

- 新增 `tests/failure.spec.ts`（9）、`tests/generation-cost.spec.ts`（7）、`tests/failure-wording.spec.ts`（5）、`tests/diagnostics.spec.ts`（6）、`tests/control-layers.spec.ts`（6）。
- **变异验证**：本轮的每一处修复都单独还原过，确认对应用例会转红。错误分类器的 7 个变异、扣费区分的 4 个变异，全部被抓到。其中「视频任务读回执失败是否算已扣费」这一条**最初变异存活了** —— 用例走的是 HTTP 失败分支，而变异改的是「响应体不是 JSON」那条路。补上那条路的用例之后，变异被抓住。这正是「测试通过了但证明的不是它声称的东西」的样子。
- 协议取证搬进 `docs/`（随包发布）：H3 生成、账户接口、凭据、错误分类四篇，每条事实都带着测量日期。

### 0.6.9（2026-11-13）

- **最低支持的 DSH 版本从 `0.2.1-rc.2` 降到 `0.1.6-alpha.2`**。原来的下限是保守取值，不是技术上的。这一版把宿主各包的发布历史逐版本查了一遍，对每个插件用到的宿主能力，核出它最早出现在宿主包的哪个版本里。
- **宿主把它自己的包按与桌面端相同的版本号发布**（DSH `0.2.2-rc.1` 里带的就是 `0.2.2-rc.1` 的包），因此「某个 API 最早在哪一版」可以直接对着 npm 查 —— 本次兼容性表里的每一行，都是宿主包该版本号发布出来的源码里**实际出现过**这个 API。
- **真正的下限由两样东西决定**：插件页所在的 `plugins.bundle.config` 插槽，以及让提供者出现在模型选择器里的 `cordis.patch` 清单补丁 —— 两者都从 `0.1.6-alpha.2` 起才有。更早的宿主只有插件管理器自己的 `settings.plugin.item`（设置页里的一张卡片，keyed 插槽），不是插件页。
- **更早的宿主并非不能用，只是逐项减少**（README 有完整表格）：`0.1.3-alpha.2` 起模型、积分胶囊、输入框里的生成入口、图片进对话都可用，只是没有插件页；`0.1.2-alpha.2` 起图片能发出并在对话里显示，只是没有草稿通道。宿主不认识的清单字段会被忽略（清单不是严格校验），所以老宿主不会因为 `cordis.patch` 拒绝安装插件 —— 只是它不生效。
- 宿主包的 peer 依赖下限同步降到 `>=0.1.6-alpha.2`，使老宿主自带的版本能满足区间。**锁文件也解析到 `0.1.6-alpha.2`** —— 于是每次发布的 CI 都会对着这个最老的宿主编译、构建并跑完全部用例，下限是被每次发布验证着的。
- README 新增「兼容性：最低支持哪个 DSH 版本」一节（中英文），含证据表与降级说明。

### 0.6.8（2026-11-13）


- **套餐档位移进 Plan 框**：档位与到期日原本是卡片网格里独立的一行，横在两个框下面，被拉伸成一片空白。现在档位成为 Plan 框的标题行，**字号与高度和余额框的大数字完全一致**（20px），到期日仍是原来的小字、靠右基线对齐；Plan 框的名字由「Plan 额度」简化为「Plan」。
- **网格不再留洞**：档位行不再占一个网格单元，「每日签到」与「到期批次」因此并排落到第二行，两列都填满 —— 之前左列下方那条空白与右下角的空格子一并消失。Plan 框内的高度也一行不多：档位行顶替的正是原先用来对齐行高的那个隐藏占位。
- 档位本身仍是**上游给的值**（`token_plan_tier`），不是写死的标签：别的套餐会显示它自己的名字；只有上游没返回该字段时，才回落到「M Plan 订阅」。


- **修复「无法发送到对话」：会话方法没有绑定 `this`**。这一版之前，输入框里的「生成图片」**必然**失败，提示「无法发送到对话，请到插件页生成后下载」。原因在插件把 `session.prompt` 从会话对象上摘下来之后，以独立函数的方式调用：

  ```ts
  const send = binding?.session?.prompt
  return typeof send === 'function' ? { prompt: send } : undefined
  ```

  宿主自己的 `Session.prompt` 是**通过 `this.remote` 走到网关**的：

  ```ts
  result = await this.remote.session.prompt({ ... })
  ```

  方法一旦被摘下来，`this` 就不再指向会话，而是指向外面那个 `{ prompt: send }` 包装对象，于是 `this.remote` 是 `undefined`，调用抛出 `undefined is not an object (evaluating 'this.remote.session')`。现在方法被绑回会话对象（`beginSubmission` 同理），图片就能真正发出去了。

  顺带一提：同一个文件里的草稿通道**一直**写着 `create.bind(conversation)`，只是发送通道漏了 —— 而发送通道优先，草稿通道根本走不到，所以那个正确的绑定救不了场。

- **发图现在会出现在对话里**。此前插件自己编了一个 `requestId`（`minimax-h3-${Date.now()}`）交给 `prompt()`：模型能收到图片，但**对话里不显示这条消息** —— 宿主要求先用 `beginSubmission()` 注册一次本地回执、再用它给出的身份发送。现在照宿主输入框的做法走，图片作为这一轮消息的一部分出现。

- **不再把失败当成功**。`prompt()` 被拒绝时返回的是 `{ ok: false }` 而不是抛异常，插件此前会把它当成功、把提示条清空，于是屏幕上什么都不剩。现在会读出结果，拒绝时如实说「无法发送到对话」。

- **新增回归测试（3 个用例）**。此前 `tests/generate-dock.spec.ts` 的 mock 是个**不读 `this`** 的箭头函数，因此方法有没有绑定根本测不出来 —— 真实宿主要读 `this.remote`，差别正在于此。这次的新用例让 mock 像宿主一样读 `this.remote`，三条断言分别钉住：调用带着会话当接收者、发送的是 `beginSubmission` 给出的身份、宿主拒绝时如实提示。**把这三条用例里的修复撤掉，它们会立刻失败。**


### 0.6.7（2026-11-12）

- **并入 PR [#5](https://github.com/JeffTsuiCUG/dsh-minimax-connect/pull/5)（作者 [azsora](https://github.com/azsora)）**：
  - **官方额度接口的「剩余百分比」也能读**。上游在有套餐后把窗口字段从「已用百分比」（`"19%"`）改成了「**剩余**百分比」（`90`），插件在 0.6.5 已能读这两种形态；本 PR 补上了另一处缺口 —— 官方接口回 **200 但形状读不懂**时也要回落旧路径，而不只是抛异常时才回落。
  - **界面重排**：积分胶囊的详情与插件页卡片改为圆角分栏（余额、额度窗口、签到、到期批次各成一栏），生成面板沿用同样的外框。
  - **没有窗口时说明原因**：不再只显示「不可用」，而是逐项区分**未登录 / 登录态已过期 / 未订阅 / 读取失败**，失败时把上游原话显示出来 —— 对免费账户最有用。
  - **即将过期改为 3 天口径**：计数与文案一致（上游的批次按天到期、铺开三十多天，这个窗口是显示口径而非上游事实）。
- 本次合并与 0.6.5 的窗口修复一并生效：订阅账户的 5 小时窗口与周窗口现在都能正确显示。

### 0.6.6（2026-11-12）

- **README 新增「反馈与参与」**：留下邮箱（1628451685@qq.com）、issue 与 PR 三种联系方式，并说明**特别希望听到免费账户的反馈** —— 订阅账户能读到限额窗口与套餐档位，有些问题只有免费账户才会遇到、而我在本地未必能复现。附上了报问题时值得带上的几样信息，以及「自己修好直接提 PR」的邀请。

### 0.6.5（2026-11-12）

- **修复「限额窗口一直显示不出来」**：上游在有了套餐之后改了额度接口的**字段名和语义** —— 从「已用百分比」（字符串 `"19%"`）改成「**剩余**百分比」（数字 `90`）。插件仍按旧字段名读，于是窗口读不到，或者读成相反的意思。现在两种形态都认，且对外一律是「已用百分比」：读到剩余 92% 就是已用 8%。窗口长度仍从响应自身的起止时刻推导（实测 5 小时与 7 天），不写死。
- **新增套餐显示**：会员接口现在会报出档位与到期日（`token_plan_tier`、`token_plan_expires_at`），插件在胶囊详情与插件页多显示一行，例如「Go · 2026-12-11 到期」。这与余额读的是同一个响应，不额外发请求。
- **免费用户看到的完全不变**：没有套餐的账户，套餐字段根本不存在，插件也就不显示任何套餐信息；窗口依然读不到，卡片上那句「未订阅 M Plan（仅积分包），因此没有限额窗口」照旧。新增 `tests/free-account.spec.ts` 把免费账户的整条路径钉住（余额、套餐、窗口三样），另加 `tests/plan.spec.ts` 覆盖新字段形态、旧字段形态与免费账户三种情况。

### 0.6.4（2026-11-11）

- **修复「自检报告从未出现」**：上一版把自检能力加在了客户端（卡片上报宿主提供了什么），但**服务端那一半没有落地** —— 状态文档里没有承载报告的字段，也没有接收报告的路由，于是卡片上报到哪里都无人接收。现已补齐：报告由插件自己的路由接收，并出现在状态文档的 `capability` 里。
- 这次同时暴露了一个流程问题：补丁脚本里有几处锚点未命中，而脚本的输出被同一条命令里的另一个脚本盖住了，于是「部分应用」被当成了「全部应用」。**现在每一处补丁的成败都单独核对**，并且加了端到端验证：报告从卡片出发、经路由回到状态文档，全程贯通才算通过。
- 顺带补上路由数量的用例（宿主侧现在有四条路由：状态、动作、自检、生成）。

### 0.6.3（2026-11-11）

- **「无法发送到对话」现在会说明缺哪一步**：把图片送进对话需要宿主的好几块能力（会话标识、会话服务、会话绑定、发送或草稿通道、输入框的附件通道），它们分别以不同方式交到插件手上。原先只有一句笼统的失败提示，现在每种缺失都有各自的话：宿主没给会话标识 / 没有会话服务 / 当前会话不可达 / 会话不支持发送 / 不支持草稿 / 输入框不接受附件。
- **插件会自检并上报**：卡片在挂载时把宿主实际提供了什么报告给插件自己的路由，因此状态文档里能读到这份自检结果 —— 排查时不必只靠屏幕上的那句话。
- 顺带修掉一处真实缺陷：自检报告引用了后面才定义的会话标识，宿主在效果阶段先跑，导致脚本崩溃（测试当场抓到）。
- `tests/generate-dock.spec.ts` 增至 8 个用例：覆盖自检报告的内容、以及缺会话标识时的话术。

### 0.6.2（2026-11-11）

- **修复「无法发送到对话」**：上一版从插槽的 props 里找会话标识，但宿主是把会话交给**插槽的注入回调**的（该插槽是会话作用域的），于是标识始终为空，图片自然送不出去。现在按宿主的方式取会话标识。
- **多一条投递路径**：宿主若不提供直接发送的会话面，插件会退回到输入框自己的附件通道 —— 与手动拖一张图进输入框完全同路，图片出现在输入框里，由你按下发送。
- 图片到达本身就是反馈，成功后不再留提示条，输入框保持干净。
- `tests/generate-dock.spec.ts` 重写为**按宿主的真实投递方式**驱动插件（6 个用例）：会话标识来自注入回调、图片作为 `{type:"image", mediaType, data}` 随提示词发出、没有发送通道时退回输入框、以及两条路都没有时的提示。

### 0.6.1（2026-11-11）

- **生成的图片现在能直接进对话**：输入框工具行新增一个「生成图片」入口，写下提示词点生成，图片会作为**这一轮消息的一部分**发给模型 —— 走的是宿主自己那条路（`ctx.sessions.binding(id).session.prompt(content, mode, signal, requestId)`，与输入框按发送键完全相同），因此图片会被宿主校验、落成持久附件，并按普通消息参与对话。
- 宿主若不暴露会话句柄，该入口会明确提示「无法发送到对话」，而不是静默失败；插件页的生成面板仍可照常使用。
- 新增 `tests/generate-dock.spec.ts`（4 个用例）钉住：入口注册在工具行、声明了 `sessions` 服务、生成的图以 `{type:"image", mediaType, data}` 的形态（原始 base64，不带 data-url 前缀）随提示词一起发出、以及没有会话句柄时的提示。全量 252 个用例通过。

### 0.6.0（2026-11-11）

- **新增 H3 图像与视频生成**：插件页多了一个「生成」面板，可直接调用 MiniMax 的 `MiniMax-H3-Image`（文生图）与 `MiniMax-H3`（视频生成）。走的是开放平台官方文档给出的接口（`POST /v1/images/generations`、`POST /v2/video_generation` + 轮询 `/v2/query/video_generation/{id}`），**用户无需配置任何密钥** —— 生成接口要的是账户自己的开放平台密钥，插件用 OAuth 令牌问本来就在读的 `token_plan_credit` 就能拿到。
- **生成的图片存入 DSH 的附件库**（`ctx.attachments`），因此它留在 DSH 自己的存储里，而不只是浏览器标签页。
- 选项（画幅、清晰度、时长、分辨率）由服务端下发，取的是上游真正提供的那一组。
- **实测**（2026-11-10）：图片 8.5 秒出图，1184×880 JPEG / 395 KB / 6401 tokens；视频 5 秒 768P，任务 90 秒后 `succeeded`，162745 tokens。生成接口只认 API 密钥，OAuth 令牌会被拒（`1004 login fail`）—— 这条链路的每一步都有测试钉住（新增 `tests/generation.spec.ts`，12 个用例）。
- **如实说明与桌面 App 的差异**：H3 **不能像普通模型那样出现在模型选择器里**（宿主的 `ctx.llm` 只有对话适配器一个注册点，模型描述符也没有输出模态字段），**视频在 DSH 侧目前完全没有承载**（四个包里关于 video 的声明各为零处）。图片进对话是可行的，但附件入口只有浏览器上传、没有附件库，因此仍需作为下一轮 prompt 的一部分提交 —— 这一步的宿主接线留待下一版。

### 0.5.10（2026-11-10）

- **删除 `awesome-dsh-plugin-submission/` 目录**：收录已停止维护，目录里的草稿条目早已合入官方注册表、提交规则在上游 `contributing.md` 里也有完整说明，留着只会让人误以为还需要它。README 中对应的说明一并去掉（历史更新记录里提到该目录的地方保留文字、只去掉链接，不留死链）。

### 0.5.9（2026-11-10）

- **README**：移除指向已不存在仓库的引用（该仓库现已 404），灵感来源、同类插件与致谢三处一并清理，保留的做法与仍有效的同类项目说明不变；README 中保留的每一个仓库链接都已逐一确认存活。
- **README**：市场收录章节改为如实描述现状 —— 十二个收录 PR 均已关闭、为收录开的分叉已清理、那些目录不再维护，分发以 npm 与本仓库 Releases 为准；仍收录本插件的两个注册表（官方注册表与 dshbase）照旧列出。npm 包内含 README，因此本次改动需要发版才能在包页生效。

### 0.5.8（2026-11-10）

- **修复「M3 的推理关不掉」**：插件此前对**所有**推理模型都声明「不支持关闭推理」，理由是网关会以 `400 ... requires adaptive thinking` 拒绝 `thinking: {type: "disabled"}`。但该拒绝只对 `forced_on` 的模型成立 —— 上游模型目录逐模型声明 `thinking_config.mode`，`MiniMax-M3` 是 `switchable`（实测接受该形式，200），`MiniMax-M3.1-Flash` 才是 `forced_on`（实测 400）。现在按上游声明逐模型处理：**M3 的推理档位里出现了「关」**，选它就真的不发推理，既省 token 也更快；M3.1-Flash 的行为不变，选项仍不出现。
  上游的 `effort_options`（M3.1-Flash 有 default/low/medium/high/xhigh/max 六档）也一并解析存档，但**未接线**：pi-ai 的档位映射目前走 budget 形式，要用上这六档得切换整个请求形态，这一步不在本次改动里。
- **新增「账户用量画像」**：读取开放平台的 `GET /backend/account/token_plan/usage_summary`（该常量此前定义了却从未使用），卡片显示连续使用天数、统计窗口内的活跃天数、窗口内累计消耗、用量排名分位与最活跃的一天。它说的是**账户**的历史，与胶囊里「本机累计 token」是两回事。
- **说明「为什么没有限额窗口」**：账户未订阅 M Plan 时，上游回 `2062 no active token plan subscription`（0.5.7 已识别）。现在卡片直接写明「未订阅 M Plan（仅积分包），因此没有限额窗口」，而不是让人以为读取失败。
- **接口盘点**：把桌面 App 每天真实调用的 20 个账户域接口全部盘了一遍 —— 其中 **19 个用 OAuth 令牌即可读取，无需任何订阅**，只有「限额窗口」属于订阅本身。也就是说订阅 M Plan 换来的不是「更多接口」，而是**限额窗口**与**更高额度**这两样。
- 新增 `tests/usage-profile.spec.ts`（16 个用例）与 `tests/catalog.spec.ts` / `tests/adapter.spec.ts` 的推理模式用例。全量 236 个用例通过。

### 0.5.7（2026-11-10）

- **限额窗口改走官方文档接口**：原先读的是 `/backend/account/token_plan/remains_percent`，这条路径现在对任何账户都只回一个空的 `success`（连 `model_remains` 字段都没有），于是限额一栏对所有人都显示不出来，却看不出原因。改用开放平台官方文档（M Plan 用量说明页）给出的 `GET /v1/token_plan/remains`。新接口要求**开放平台 API 密钥**而非 OAuth 令牌，密钥取自 `token_plan_credit` 的响应并缓存复用。
- **「没有订阅」不再被报成「读取失败」**：上游对未订阅 M Plan 的账户明确回 `2062 no active token plan subscription` —— 积分包本身不带 5 小时 / 周滚动窗口。插件现在把这种情况标为「无订阅」，余额、签到与模型调用不受任何影响。
- 旧路径保留为**兜底**：账户若拿不到开放平台密钥，仍走旧路径，不会因此彻底没有限额显示。
- 顺带修正一处误伤可能：限额接口是拿开放平台密钥问的，它回 401 说明的是密钥不对，**不是本人凭据被吊销**；此前它参与「凭据是否被吊销」的判断，可能把人误登出。现在该判断只看账户域接口（会员信息与积分流水）的 401。
- 新增 `tests/quota-endpoint.spec.ts`（13 个用例）钉住：计划密钥的取法、官方接口用密钥而非 OAuth 令牌请求、`2062` 归为「无订阅」而非错误、无密钥时回落旧路径、密钥只取一次。全量 209 个用例通过。

### 0.5.6（2026-11-09）

- **修复「模型请求全部失败，但积分/签到正常」**：这是两条凭证路径读的不是同一个文件。模型网关此前只认插件自登录与桌面 App 留下的**旧版 JWT**（`local-runtime.auth.json`），而新版 App 早已改用 OAuth 存储（`auth/prod/<region>/mcode-public/auth.json`，`mmoat_` 令牌）。旧 JWT 过期后网关一律回 `401 auth failed`，而积分走的是 OAuth 文件，于是出现「积分能看、模型不通」。现在网关依次尝试：插件自登录 → **桌面 App 的 OAuth 授权** → 旧版 JWT，三者取第一个可用的。
- **修复「令牌被上游吊销后永不重登」**：吊销不会改动本地记录的过期时间，而此前的续期判断**只看过期时间**，于是死令牌被一直使用，所有请求 401，界面却仍显示已登录、也没有重新登录入口。现在账户接口返回 `401` 会触发一次强制续期；续期被拒（`400`/`401`/`invalid_grant`，或凭据本身没有 refresh token）则删除该凭据、清空缓存状态，卡片改为提示重新登录。**续期的网络错误与 `5xx` 不算吊销**，不会因为上游一时抽风就把人登出。
- **修复状态卡把「可用」报成「已过期」**：卡片的登录态此前只读旧 JWT，因此网关明明能通也显示 `expired`。现在它描述的是**网关实际会用的那枚凭据**，并新增 `credential-revoked` / `credential-expired` 两种更贴切的提示文案（指向卡片上的登录按钮，而不是「去桌面 App 登录后重启 DSH」）。
- 新增 `tests/revoked-credential.spec.ts`（6 个用例）钉住：401 后凭据被删除且卡片转为未登录、被拒时给出「重新登录」提示、`503` 不会误删凭据、无桌面 App 时插件自登录显示为已登录、OAuth 授权优先于旧 JWT、状态文档不泄露任何令牌。全量 193 个用例通过。

### 0.5.5（2026-11-07）

- **新增「限额窗口」显示**：读取开放平台的 `GET /backend/account/token_plan/remains_percent`（该接口来自桌面 App 每天真实调用的日志，同样未在官方文档中公开），展示套餐的**5 小时窗口**与**每周窗口**的已用百分比与重置倒计时。窗口时长从响应自身的起止字段推导，不写死 5 小时或 7 天——套餐条款变过不止一次，显示应跟随服务端所说。
- 该接口属于账户域，**只认 OAuth 令牌**（桌面 App 登录态或插件自登录均可）；JWT 打它返回 `1016 invalid api key`。读取挂在积分轮询上，独立容错：限额读不到不影响余额显示，反之亦然。
- 显示位置：胶囊详情与插件页卡片各两行；新增 `tests/rate-limit.spec.ts` 钉住解析、URL、容错与轮询接线。
- 窗口名跟随服务端：胶囊主标签与详情行上的窗口长度（`5h`、`7d`）从响应的起止字段推导，而不是写死 —— 解析层早已「不写死窗口长度」，显示层此前却写着「5h」，两处现在一致。
- 无限量窗口不报百分比：上游用 `current_*_status` 标出没有额度的窗口，这类窗口不参与显示，避免出现没人能据此行动的「0%」。
### 0.5.4（2026-10-29）

- **修复长会话被误判为「上下文溢出」**：上游 `limit.context`（512,000）是**默认档位与计费分界**，网关实际执行的上限是 `context_window_options` 里的 1,000,000。此前按 512,000 声明，会话一旦超过这条线，**每一轮**都会被判定为 `pi-ai detected context overflow` —— 而模型其实正常答了，回复却被丢弃。现在按网关的真实上限声明窗口。
- 兜底名录（离线时的内置猜测）同步改为 1,000,000。
- 新增 4 个用例钉住窗口解析：取 `context_window_options` 的最大值、上游没给就回落 `limit.context`、非法列表被忽略、兜底名录的窗口不是 512k。

### 0.5.3（2026-10-25）

- **修复图片输入**：此前发图必然失败 —— `本轮运行失败 pi-ai image input requires the durable attachment service`（`UNSUPPORTED_CONTENT`）。模型目录一直把 `image` 写进模型的输入模态，但插件构造 `PiAiAdapter` 时没有给 `resolveAttachments` 与 `resolveImageAccess` 两个钩子，pi-ai 因此无法把持久化的附件引用变成请求字节，在发往网关之前就拒绝了调用。现在插件按需读取宿主的 `attachments` 服务，并用 `fs.processPathFromHostPath` 把附件的宿主路径映射进当前执行世界；宿主没有提供附件服务时这两个钩子为 `undefined`，纯文本调用不受影响。
- 新增 `tests/image-input.spec.ts`，钉住两个钩子的解析、路径映射，以及「宿主没有附件服务仍能加载」；`peerDependencies` 增加 `@deepseek-ai/dsh-attachment`。
- 实测：真实网关 + `M3.1-Flash` 发一张 2×2 PNG，回答正确（`inputTokens: 316`）。

### 0.5.2（2026-10-21）

- **插件页图标**：新增随包发布的 `icon.svg`（48×48，800 字节内），并在 `package.json` 里声明 `"icon": "./icon.svg"`。宿主会把它读成 data URL 画在插件页卡片上，不再是默认占位图。
- **插件页标题与简介的中英文**：新增 `locale/en.json` 与 `locale/zh.json`（宿主按包根 `locale/` 目录里的语言文件读取，英文文件是基准）。此前插件页显示的是包名 `dsh-minimax-connect` 和 package.json 里那句中英混排的描述；现在标题是 `DSH Connect MiniMax Code`，简介按宿主语言给中/英两版。
- **界面文案跟随宿主语言**：此前两个插槽都拿不到翻译函数（composer 与 plugin-page 插槽的 standardProps 里没有 `t`），所以界面永远走内置中文兜底，英文界面下也是中文。现在改为 `locale.bind()` 之后经插槽的 `inject` 传进去，英文界面显示英文。
- `exports` 增加 `./locale/*`（宿主要通过它解析语言包），`files` 增加 `locale` 与 `icon.svg`。

### 0.5.1（2026-10-20）

- **余额读数跟随所选模型**：从输入框下方的 dock 移到**输入框工具行（模型选择器旁）**，并按宿主 `modelSelection` 投影门控 —— **只有选中 `minimaxcode` 模型时才显示**；切到其他反代插件（如 dsh-connect-workbuddy）的模型即整体隐藏，且不轮询（学习 `dsh-connect-trae` 的做法）。
- **`engines.dsh` 收窄为 `>=0.2.1-rc.2 <0.3.0-0`**：只声明实测过的档位，此前的 `>=0.1.7-rc.1` 覆盖过宽。

### 0.5.0（2026-10-20）

- **新增「自己登录」**：插件可以自己走 OAuth 设备码流登录 MiniMax Code，**不再依赖本机已安装并登录的桌面 App**。你在自己的浏览器里确认，插件不接触密码；凭据存在插件自己的文件里，不写客户端的目录。
- **新增「每日签到」**：读取上游的七天一签进度（400/400/400/1000/400/400/1000 = 4000 分/轮），显示当天状态与到期批次，并提供手动「签到」与**默认关闭**的「每天自动签到」。
- **实测更正**：`mmoat_` 令牌**既能调模型网关也能调账户接口**（此前文档写「OAuth 打网关会 401」，是错的）—— 所以一次登录即可覆盖模型、积分与签到。
- 插件自建的两条路由：状态路由之外新增一条 POST 动作路由（签到、登录、开关设置），**仅限 loopback**。

### 0.4.2（2026-10-19）

- **可发现性**：npm 描述改为中英双语，关键词补齐（`dsh`、`credits`、`usage` 等）；GitHub 仓库描述与 topics 同步更新。
- 仓库内新增 `awesome-dsh-plugin-submission/`：市场收录条目草稿与提交规范。
- 新增[英文版 README](README.en.md)。

### 0.4.1（2026-10-19）

- **修正台账翻页参数**：接口会**接受** `page` 然后**忽略**它，真正生效的是 `page_number`。批次超过 100 笔的账号原本会反复收集同一页。
- **更正到期规则表述**：「发放后 29 天」是拿 UTC 发放时刻对 UTC 到期时刻的混算假象，真实规则是**发放日 + 30 个自然日**（按账户时区当日 00:00 失效）。另存在 365 天制式批次，所以到期日一律读接口的 `expire_at_ms`。
- 更正两处表述：过期**不清零**批次的 `remaining_amount`（可能有负值残留），而是把过期批次**排除在余额之外**；台账合计与余额在静止期逐位相等，采样间隔里的差额是期间真实消耗。

### 0.4.0（2026-10-19）

- **新增「积分即将过期」**：积分是按笔发放、每批独立到期的（发放日 + 30 个自然日）。插件读取积分台账 `GET /minimax-cloud/api/v1/credit/details`，在**插件页面**与胶囊里显示 7 天内到期、30 天内到期、最近到期日与到期批次清单。
- **只统计仍有余额的批次**，避免把「已用光但快到期」的批次算成损失。
- **插件页面卡片**：在「设置 → 插件 → DSH Connect MiniMax Code」新增一张卡片（余额、赠送/购买拆分、到期分布、到期批次、本机消耗与等效金额），列表里则显示一行摘要。
- 胶囊与卡片共用一个状态存储与同一个轮询器，多个界面不会重复请求账户接口。

### 0.3.0（2026-10-19）

- **新增积分余额显示**：对话框输入框下方的胶囊显示 MiniMax Code 的剩余积分（赠送/购买拆分），点开可看两次读取之间的消耗、本机累计 token 与按官方价目表折算的等效金额。
- **新增用量计量**：每次请求的 `usage` 取自上游响应本身，累计到本机并折算金额。
- **新增账户接口定位**：找到桌面 App 每天真实调用的 `POST /matrix/api/v1/commerce/get_membership_info`，并**推翻了 0.2.x 「无法显示额度」的结论**——原因见「积分余额与用量」末尾。
- **令牌策略调整**：模型网关用 JWT、账户接口用桌面 App 的 OAuth 令牌；后者过期时插件会用 App 已存的 refresh token 续期，并按客户端原格式写回，不影响桌面 App 登录态。
- **首次带浏览器侧插件**：新增 `lib/client.js`（classic script），只注册一枚 composer dock 胶囊。**升级后需重启一次 DSH**。

### 0.2.3（2026-10-19）

- **同步上游模型变动**：MiniMax 下架了 `M2.7`、`M2.7-highspeed` 两个旧模型；此前以匿名形式灰度的测试模型（代号 "space bunny" / 太空兔）正式发布为 **`M3.1-Flash`**。当前上游实时目录为 `M3`、`M3.1-Flash`。
- 内置兜底列表与文档随之更新。**已登录用户无需更新插件**即可看到模型变动（列表来自上游实时目录），本次发布只是让未登录兜底、测试与文档与上游保持一致。

历史版本见 [GitHub Releases](https://github.com/JeffTsuiCUG/dsh-minimax-connect/releases) 与 [npm 版本列表](https://www.npmjs.com/package/dsh-minimax-connect?activeTab=versions)。

## 市场收录与展示

插件已包含可安装的 `dsh.bundle` manifest，并发布到 npm —— **安装方式以 npm 为准**：

```bash
dsh plugin --profile desktop add dsh-minimax-connect
```

社区插件市场（`dshmarket`）的目录由 [Awesome DSH Plugin](https://github.com/awesome-dsh-plugin/awesome-dsh-plugin) 注册表生成，本插件的条目已在该注册表中（[#8110](https://github.com/awesome-dsh-plugin/awesome-dsh-plugin/pull/8110) 收录、[#8380](https://github.com/awesome-dsh-plugin/awesome-dsh-plugin/pull/8380) 更新），因此也会出现在 DSH 的插件中心里。

**其它目录**：此前也向若干 awesome 清单提交过收录条目，但那些项目的更新活跃度很低，条目与为此开的分叉都已清理完毕，**不再维护**。插件的分发以 npm 与本仓库的 Releases 为准。

| 渠道 | 状态 |
|---|---|
| [awesome-dsh-plugin](https://github.com/awesome-dsh-plugin/awesome-dsh-plugin)（官方注册表，`dshmarket` 目录来源） | ✅ 已收录 |
| [dshbase](https://github.com/ylwl1997/dshbase) | ✅ 已收录（自动扫描） |
| 其它 awesome 清单 | 已停止维护，条目与分叉已清理 |

市场截图按当前约定由**插件自己仓库根目录的** `screenshots.json` 声明（注册表 `data/screenshots.json` 是旧约定下的回退，不再新增键）。本仓库目前**尚未提供截图**，所以还没有这个文件；补上截图后，在根目录放 `screenshots.json`（内容是图片相对路径的数组）即可被市场卡片取用。

> **0.5.1 起，读数移到输入框工具行（模型选择器旁）并按宿主 `modelSelection` 投影做门控**：余额属于「下一次请求真正会用的那个 provider」，所以它既该待在选模型的地方，也该在选中别的反代插件（如 workbuddy）时**整体隐藏、且不发轮询请求**——这是学习 `dsh-connect-trae` 的做法（其 `ComposerPointsGate` 对非自家 provider 一律 `return null`）。
>
> 工具行是共享插槽，理论上可能被其它插件挤掉（同族 `workbuddy` issue #62 就丢过一次读数，trae 的解法是双座位）。**本插件目前只注册工具行一个座位**；若真被挤掉，dock 常驻行是已验证的备选方案。

## 卸载

```bash
dsh plugin --profile desktop remove dsh-minimax-connect
```

## 开发

```bash
pnpm install
pnpm test        # 单元测试 + 宿主集成测试
pnpm typecheck   # 类型检查
pnpm build       # 构建
```

构建依赖 `@earendil-works/pi-ai`，需与宿主中 `dsh-llm-pi-ai` 解析出的版本一致（当前为 `0.85.x`），否则类型不兼容。

界面半边（`src/client.ts`）由 `tsconfig.client.json` 单独编译成 **classic script**（`lib/client.js`）：宿主以 `<script>` 方式加载客户端 bundle，若产出 ESM 会直接导致 Web 启动失败（`Cannot use import statement outside a module`），所以这里刻意不用打包器、也不自带 React——React 来自宿主的浏览器模块表。

**`lib/` 是纳入版本管理的构建产物**，不是生成物。这是刻意为之：git 源安装拿到的是仓库原样内容，若不含 `lib/`，pnpm 会判定该包"需要构建"并触发 `prepare`，随即被构建脚本白名单拦下。改动源码后请重新构建并提交：

```bash
pnpm build && git add lib
```

## 同类插件

这些插件与本插件的思路一致——**复用你本机桌面 App 已有的登录态，把模型接进 DSH**，无需另配 API Key。它们由不同作者独立开发，与本项目无隶属关系。

| 插件 | 数据来源 | 每日签到领免费额度 | 额度 / 用量显示 |
|---|---|---|---|
| **dsh-connect-trae** | Trae（国内版 + 国际版） | ✅ 国内版 | ✅ Work / 通用积分概览 |
| **dsh-qoder-connect** | Qoder（国内版 + 国际版，PAT） | ✅ 每日 100 Credits | ✅ 侧栏额度小卡 + 明细 |

> 各插件的签到规则、额度口径与限制以各自文档为准。下表为同一台机器上的实测读数，仅代表当时状态，非承诺。

### [dsh-connect-trae](https://github.com/dingminhua/dsh-connect-trae)

把本机已登录的 Trae 接入 DSH，国内版与国际版可同时使用。国内版支持每日签到领积分，并提供 Work / 通用积分的只读概览。注意 Trae 的签到按「每台设备每天一次」限制。

```bash
dsh plugin --profile desktop add dsh-connect-trae
```

### [dsh-qoder-connect](https://github.com/masknull/dsh-qoder-connect)

以个人访问令牌（PAT）接入 Qoder，双区域独立配置。每日自动签到领取 100 Credits 算力额度，签到时刻可自定义（默认 10:00，UTC+8），并带开机防漏补签；另有侧栏额度展示与逐包明细。

```bash
dsh plugin --profile desktop add dsh-qoder-connect
```

## 反馈与参与

遇到问题、用不顺手，欢迎用下面任何一种方式找我 —— **我都会看**：

- **发邮件**：<1628451685@qq.com>
- **提 issue**：<https://github.com/JeffTsuiCUG/dsh-minimax-connect/issues>
- **自己修好后直接提 PR**：<https://github.com/JeffTsuiCUG/dsh-minimax-connect/pulls>

**特别希望听到免费账户的反馈。**

订阅了 M Plan 的账户能读到的东西更多（限额窗口、套餐档位与到期日），于是有些问题**只有免费账户才会遇到**，我在这里未必能复现；反过来也一样，有些问题只有订阅账户才会遇到。免费账户的版本如果出现**连不上**、读不到数据、或界面与预期不符这类问题，正属于我看不见的那一半 —— 你报上来，对定位的帮助比订阅账户的复现大得多。

报问题时请带上这几样，能省掉一轮来回：

- DSH 的版本与插件的版本
- 完整的报错文字（不要只说「报错了」）
- 出问题时的操作步骤，以及插件页上显示的样子
- 如果是账户相关，附上插件页显示的状态

自己修好了更好 —— 直接提 PR 就行，格式不必讲究，注释与提交信息说清「改了什么、为什么」即可。

## 贡献者

- **[eghrhegpe](https://github.com/eghrhegpe)** —— 提出了插件页图标与中英文文案的建议（[#1](https://github.com/JeffTsuiCUG/dsh-minimax-connect/issues/1)）。这条建议促成了 0.5.2：插件页有了自己的 SVG 图标，标题与简介有了中英两版，界面文案也开始跟随宿主语言。
- **[qzz19970504](https://github.com/qzz19970504)** —— 定位并修复了「发图必然失败」的接线缺口（[#3](https://github.com/JeffTsuiCUG/dsh-minimax-connect/pull/3)）：模型目录声明了 `image` 模态，但适配器没有把宿主的持久化附件服务接上，导致带图请求被 pi-ai 在发出前拒掉。该修复成为 0.5.3。
- **[lulunick](https://github.com/lulunick)** —— 找到了「生成图片**必然**失败」的真正原因：插件把 `session.prompt` 从会话对象上摘下来后以独立函数调用，`this` 因此指向了包装对象而不是会话，宿主自己的 `Session.prompt` 正是通过 `this.remote` 走到网关的，于是抛 `undefined is not an object`。方法被绑回会话后图片才真正发得出去；顺带补上了宿主要求的 `beginSubmission()` 本地回执（此前插件自己编 `requestId`，模型收到了图片但对话里不显示），以及被拒绝时（返回 `{ ok: false }` 而非抛异常）的如实提示。他同时把测试里的 mock 改成像宿主一样读 `this.remote`，让这三点钉得住（[#7](https://github.com/JeffTsuiCUG/dsh-minimax-connect/pull/7)）。该修复成为 0.6.8。
- **[azsora](https://github.com/azsora)** —— 一个人带来了三处改动（[#4](https://github.com/JeffTsuiCUG/dsh-minimax-connect/pull/4)、[#5](https://github.com/JeffTsuiCUG/dsh-minimax-connect/pull/5)、[#6](https://github.com/JeffTsuiCUG/dsh-minimax-connect/pull/6)）：先从桌面 App 的实际调用里找出套餐的**限额窗口接口**，把 5 小时与每周两个窗口接进积分胶囊与插件页卡片，窗口时长从响应自身的起止字段推导而非写死（0.5.5）；随后发现官方额度接口改名并把语义反转（「已用百分比」→「剩余百分比」），补上「200 但形状读不懂时也要回落旧路径」的缺口，再把积分胶囊与插件页卡片重排为圆角分栏、让「为什么没有窗口」逐项有说法（0.6.7）；最后把套餐档位移进 Plan 框当标题行，字号与余额框的大数字一致，并让网格不再留洞（0.6.8）。
- **[raj601822-debug](https://github.com/raj601822-debug)** —— 让 H3 的生图模型真正出现在宿主的模型选择器里（[#8](https://github.com/JeffTsuiCUG/dsh-minimax-connect/pull/8)）：他用一个只走生图分支的 `LlmAdapter` 把 `MiniMax-H3-Image` 与 `MiniMax-H3-Image-Highspeed` 桥接成可选模型，让「聊到一半切模型出图」成为可能；提示词只取 `source.kind === 'user'` 的消息并剥掉宿主注入块，同时对 `purpose: 'session-title' | 'compaction'` 的调用直接返回而不去打上游，避免改名与压缩白扣生成次数。声明 1,000,000 的上下文窗口看起来离谱，其实是被 `compaction-basic` 逼的：它的触发阈值是 `min(W × 0.8, W − O − 65536)`，小窗口会算出负数、让宿主一开局就要压缩。此外加了输入框里的画幅与清晰度胶囊（`--ar 16:9`、`--1k|--2k|--4k`、`--n 2` 这类内联指令也认），设置存在 `~/.dsh/.minimaxcode-state.json`。该功能成为 0.8.0。
- 插件作者：**[JeffTsuiCUG](https://github.com/JeffTsuiCUG)**

## 致谢

- **[dingminhua/dsh-connect-workbuddy](https://github.com/dingminhua/dsh-connect-workbuddy)** — 同方向的另一实现，本插件的**插件结构与 provider 注册组织方式**参考了它。
- [dingminhua/dsh-connect-trae](https://github.com/dingminhua/dsh-connect-trae) — 同作者的 DSH 插件，可作为 DSH 插件结构的参照。

> 上方「同类插件」中的项目均为独立开发者的作品，与本项目无隶属或背书关系，各自遵循其自身的许可与免责声明。

## 许可证

[MIT](./LICENSE)
