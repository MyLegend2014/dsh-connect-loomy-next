# Changelog

## 0.1.0 — 2026-12-26

首个版本：

- 仿照 `dsh-connect-trae` 的双半包（Host + Client）架构实现 Loomy 供应商接入。
- 适配当前 DSH `0.3.0-rc.5` 的 `settings.configure({ auto: true })` 与 `settings.section` 设置页。
- 本地回环网关 shim：进程随机密钥鉴权、账号池故障切换、SSE `finish_reason` / `[DONE]` 收尾保护。
- 积分三桶（可用总额 / 永久积分 / 每日赠送）与近期流水、模型倍率显示与逐模型显隐。
- 安全硬约束：宿主运行期绝不访问 macOS Keychain；附带可选的**手动**导入脚本 `scripts/import-local-session.mjs`，由用户明确执行一次完成客户端登录态导入。
