# Changelog

## 0.1.0 — 2026-12-26

首个版本：

- 仿照 `dsh-connect-trae` 的双半包（Host + Client）架构实现 Loomy 供应商接入。
- 适配当前 DSH `0.3.0-rc.5` 的 `settings.configure({ auto: true })` 与 `settings.section` 设置页。
- 本地回环网关 shim：进程随机密钥鉴权、账号池故障切换、SSE `finish_reason` / `[DONE]` 收尾保护。
- 积分三桶（可用总额 / 永久积分 / 每日赠送）与近期流水、模型倍率显示与逐模型显隐。
- 安全硬约束：宿主运行期绝不访问 macOS Keychain；附带可选的**手动**导入脚本 `scripts/import-local-session.mjs`，由用户明确执行一次完成客户端登录态导入。

## 0.1.1 — 2026-12-26

- 补齐「能力」页签：新增 `showPointsInMainUi`、`creditPosition`、`refreshIntervalMinutes`、`sidebarPanel`、`cacheUsageBackfill` 五项偏好，写入即生效。
- 客户端新增输入框右侧与底部统计栏两个积分读数槽位（按 `creditPosition` 二选一显示），以及可开关的右侧栏面板入口。

## 0.1.2 — 2026-12-26

- 界面样式与参考项目 `dsh-connect-trae` 对齐：直接复用其 `TRAE_CARD_CSS` / `COMPOSER_POINTS_CSS`、`series-layout.ts`、`popover.ts`、`BusyOverlay.tsx`、`plugin-icon.tsx`。
- 设置页改为参考项目的 `dsm-trae-section` / `dsm-trae-usage` / `dsm-trae-panels` / `dsm-trae-panel` 结构与全部 `dsm-trae-*` 类名；支持 `settings` 与整页 `page` 两种 surface。
- 输入框右侧与底部统计栏积分读数改为参考项目的 `.dsm-trae-composer-points` 触发器 + 浮层面板交互（刷新 / 设置按钮、账号表、当前账号高亮、最近刷新时间、错误提示）。
- 账号顺序支持 `prefer` 首选切换（关闭账号池时点击面板中的账号行可切换首选绑定）。

## 0.1.3 — 2026-12-26

- 新增每账号并发闸门（方案 1）：`src/concurrency.ts` 的 `AccountConcurrencyGate`，shim 在发起上游对话前获取该账号槽位，流式结束/失败/中止时释放；超出并发的请求按 FIFO 排队，排队中可随客户端取消移除。
- 新增配置项 `maxConcurrentPerAccount`（默认 3，范围 1–64），用于避开 Loomy 单账号约 5 并发触发的 429 繁忙限流。
- 新增并发闸门单元测试与 shim 集成测试（3 个并发请求在 limit=1 时实测上游最大并发=1）。

## 0.1.4 — 2026-12-26

- 按建议将 `maxConcurrentPerAccount` 默认值从 4 调低为 3，为 Loomy 单账号约 5 并发上限留出更大余量。
