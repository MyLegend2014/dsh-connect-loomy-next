# dsh-connect-loomy-next

把本机登录的 **Loomy（讯飞办公助手）** 聊天模型接入 DeepSeek Harness 的模型选择器，提供**多账号池自动切换**、**积分余额与流水概览**、**模型倍率与模型筛选**。

架构与设置页体验仿照 [`dsh-connect-trae`](https://github.com/dingminhua/dsh-connect-trae)（宿主 Provider + 本地回环网关 shim + 独立 `settings.section` 设置页），上游协议针对当前 Loomy 桌面客户端与 `loomyad.xunfei.cn` 网关实现。

## 核心特点

- **运行期绝不弹钥匙串授权框**：插件宿主代码完全不调用 `security`、不读 Keychain、不解密 `safeStorage`。有专门的单元测试钉死这条约束。
- **多账号与自动切换**：支持在设置卡片里添加多个 session 账号（保存前会先向上游验证有效性），开启账号池后，首选账号过期或限流会自动换用下一个可用账号。
- **积分概览**：显示每个账号的可用总额、永久积分、每日赠送积分与近期积分流水（Loomy 每日赠送积分由系统刷新，**不存在手动签到领取接口**，因此本插件不提供虚假“签到”按钮）。
- **模型目录与倍率**：优先拉取上游 `/models`（自动回退 `/desktop/models`），并结合客户端本地模型缓存补全积分倍率；支持逐模型勾选显隐；自动过滤图片/视频生成模型。
- **SSE 收尾保护**：上游流异常结束（没给 `finish_reason`）时自动补齐终止块与 `[DONE]`，避免对话卡住。
- **「能力」页签**（仿照 `dsh-connect-trae`）：设置页提供「账号与积分 / 模型 / 能力 / 诊断」四个页签，能力页签包含即点即生效的开关：主界面积分读数、读数位置（模型选择器旁 / 底部统计栏）、积分刷新间隔、侧边栏面板入口、对话完成后回填积分。

## 安装与启用

### 方式一：从本地源码构建并以 link 方式安装（开发推荐）

```bash
pnpm install --registry=https://registry.npmjs.org
pnpm run check
# 在 DSH 的 desktop profile 里添加（路径换成你本地仓库路径）
cd ~/.dsh/profiles/desktop
pnpm add "link:/绝对路径/dsh-connect-loomy-next"
```

然后在 `~/.dsh/profiles/desktop/package.json` 的 `dsh.profile.bundles` 数组里加入 `"dsh-connect-loomy-next"`，重启 DSH（或重载 profile）。也可以在 DSH 的插件管理里直接从本地目录安装。

安装后：
- 侧边栏左侧「设置」里会出现 **Loomy Next** 设置页（或 设置 → 插件配置 下的 Loomy Next）。
- 模型选择器里出现 `Loomy` 供应商分组。

### 方式二：如何添加登录态（三种方式，按场景选择）

1. **直接粘贴 session（最简单，跨平台通用，无弹窗）**
   在 `设置 → Loomy Next` 卡片的「添加 Loomy 会话」框里粘贴 session 字符串、`Bearer xxx` 或包含 `session` 的 JSON，点击「验证并添加」。插件验证通过后保存到 `~/.dsh/storages/dsh-connect-loomy-next/accounts.json`（权限 `0600`）。

2. **从本机已登录的 Loomy 客户端一键导入（macOS 新版客户端推荐）**
   新版 macOS Loomy 把模型会话加密保存在 `~/.loomy/cache/official-models/session.enc`。
   本仓库附带一个**由你手动执行一次**的脚本，把登录态导入插件自己的账号库：

   ```bash
   node scripts/import-local-session.mjs --yes
   ```

   - 只有在你**手动运行这条命令时**，macOS 才会弹**一次**「访问钥匙串 Loomy Safe Storage」授权框（可选“始终允许”）。这是操作系统保护钥匙串的正常机制，**插件日常运行永远不会弹这个框**。
   - 也可以先跑 `node scripts/import-local-session.mjs --yes --check` 只验证不写入。
   - 若 Loomy 客户端重新登录换了号，重跑一次该脚本即可同步。
   - 导入完成后回到设置卡片点「刷新」，模型与积分即会出现。

3. **只读跟随桌面客户端明文登录态（老版本 macOS / Windows 客户端）**
   默认开启「跟随本机客户端明文登录态」。如果你的 Loomy 版本会写出明文 `auth-session.json`（或 `localStorage` 中的 `loomy-auth-session`），插件会自动读取，无需手动添加。

## 开发验证

```bash
pnpm run typecheck
pnpm run test
pnpm run build
```

## 安全边界

- 原始 session 只保存在插件自己的 `accounts.json`（`0600` 权限），不会发送给浏览器（HTTP 状态接口只返回脱敏串 `xxxx****xxxx`）。
- 所有配置/账号写操作 HTTP 接口都要求自定义请求头 `X-Loomy-Next-Request: 1` 并校验回环 Host/Origin（防跨站 CSRF）。
- 本地 shim 网关绑定 `127.0.0.1` 随机端口，并使用进程内随机 32 字节 Bearer 密钥鉴权，DSH 侧看不到 Loomy 真实 session。
- 复用你自己的 Loomy 登录态，不绕过计费，对话消耗的是你账号自身的积分。

## 致谢与许可

MIT License（见 `LICENSE`）。架构参考 `dsh-connect-trae` / `dsh-connect-workbuddy`（LaoDing / dingminhua，MIT），协议与工具实现参考 `dsh-loomy-connect`、`dsh-connect-desktop`（MIT），完整署名见 `THIRD_PARTY_NOTICES.md`。
