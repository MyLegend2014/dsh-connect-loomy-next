import { useCallback, useEffect, useRef, useState } from 'react'
import type { ReactElement } from 'react'
import {
  LOOMY_ACCOUNTS_PATH,
  LOOMY_CONFIG_PATH,
  LOOMY_OPEN_CLIENT_PATH,
  LOOMY_PROBE_PATH,
  LOOMY_REFRESH_PATH,
  LOOMY_STATUS_PATH,
} from '../shared.ts'
import type { LoomyAccountView, LoomyCreditsView, LoomyStatusView, LoomyWebModel } from '../shared.ts'
import type { LoomySettingsKey } from './locales.ts'
import { resolveRequestUrl } from './request-url.ts'
import { CARD_CSS } from './styles.ts'

export interface LoomyNextCardProps {
  t?: (key: LoomySettingsKey, params?: Record<string, unknown>) => string
  close?: () => void
}

type TabKey = 'accounts' | 'models' | 'diagnostics'

function formatNum(value: number): string {
  return new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 }).format(value)
}

function formatTime(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return '—'
  return new Intl.DateTimeFormat(undefined, { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }).format(new Date(ms))
}

function formatContext(ctx: number | undefined): string {
  if (ctx === undefined) return '—'
  if (ctx >= 1_000_000) return `${(ctx / 1_000_000).toFixed(1).replace(/\.0$/, '')}M`
  if (ctx >= 1000) return `${Math.round(ctx / 1000)}K`
  return String(ctx)
}

function formatRate(rate: number | undefined): string {
  if (rate === undefined) return '—'
  return `x${Number.isInteger(rate) ? rate.toFixed(1) : rate}`
}

function Switch({ on, label, onChange }: { on: boolean; label: string; onChange: (next: boolean) => void }): ReactElement {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={label}
      className={`dln-switch${on ? ' dln-switch-on' : ''}`}
      onClick={() => onChange(!on)}
    />
  )
}

function PointsTiles({ credits, t }: { credits: LoomyCreditsView; t: LoomyNextCardProps['t'] & ((k: LoomySettingsKey, p?: Record<string, unknown>) => string) }): ReactElement {
  return (
    <div className="dln-tiles">
      <div className="dln-tile">
        <div className="dln-tile-label">{t('balanceTotal')}</div>
        <div className="dln-tile-value">{formatNum(credits.availableBalance)}</div>
      </div>
      <div className="dln-tile">
        <div className="dln-tile-label">{t('balancePerm')}</div>
        <div className="dln-tile-value">{formatNum(credits.balance)}</div>
      </div>
      <div className="dln-tile">
        <div className="dln-tile-label">{t('balanceDaily')}</div>
        <div className="dln-tile-value">{formatNum(credits.dailyBalance)}</div>
      </div>
    </div>
  )
}

function BrandMark({ size }: { size: number }): ReactElement {
  return (
    <svg width={size} height={size} viewBox="0 0 40 40" fill="none" aria-hidden="true">
      <rect width="40" height="40" rx="10" fill="#3D5AFE" />
      <path d="M11 12h6v14h12v5H11V12z" fill="#fff" />
      <circle cx="27" cy="15" r="4" fill="#9EB2FF" />
    </svg>
  )
}

export function LoomyNextCard(props: LoomyNextCardProps): ReactElement {
  const t = props.t ?? ((key: LoomySettingsKey, params?: Record<string, unknown>) => {
    let text: string = zhFallback[key] ?? key
    if (params !== undefined) {
      for (const [k, v] of Object.entries(params)) text = text.replace(`{${k}}`, String(v))
    }
    return text
  })

  const [tab, setTab] = useState<TabKey>('accounts')
  const [status, setStatus] = useState<LoomyStatusView | undefined>(undefined)
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState<{ kind: 'ok' | 'err'; text: string } | undefined>(undefined)
  const [sessionText, setSessionText] = useState('')
  const [nameText, setNameText] = useState('')
  const [adding, setAdding] = useState(false)
  const [copied, setCopied] = useState(false)
  const [probing, setProbing] = useState(false)
  const mounted = useRef(true)

  useEffect(() => {
    mounted.current = true
    return () => { mounted.current = false }
  }, [])

  const post = useCallback(async (path: string, body: unknown): Promise<Record<string, unknown>> => {
    const response = await fetch(resolveRequestUrl(path), {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-loomy-next-request': '1' },
      credentials: 'same-origin',
      body: JSON.stringify(body),
    })
    const data = (await response.json().catch(() => ({}))) as Record<string, unknown>
    if (!response.ok) throw new Error(typeof data.error === 'string' ? data.error : `HTTP ${response.status}`)
    return data
  }, [])

  const loadStatus = useCallback(async (force = false): Promise<void> => {
    const response = await fetch(resolveRequestUrl(force ? `${LOOMY_STATUS_PATH}?refresh=1` : LOOMY_STATUS_PATH), {
      headers: { accept: 'application/json' },
      credentials: 'same-origin',
    })
    const data = (await response.json().catch(() => undefined)) as LoomyStatusView | undefined
    if (!response.ok || data === undefined) throw new Error(`HTTP ${response.status}`)
    if (mounted.current) setStatus(data)
  }, [])

  useEffect(() => {
    loadStatus(false).catch((error: unknown) => {
      if (mounted.current) setNotice({ kind: 'err', text: t('loadFailed', { msg: error instanceof Error ? error.message : String(error) }) })
    })
    const timer = window.setInterval(() => { void loadStatus(false).catch(() => {}) }, 60_000)
    return () => window.clearInterval(timer)
  }, [loadStatus, t])

  const manualRefresh = async (): Promise<void> => {
    setBusy(true)
    setNotice(undefined)
    try {
      const data = await post(LOOMY_REFRESH_PATH, {})
      if (data.status !== undefined) setStatus(data.status as LoomyStatusView)
    } catch (error) {
      if (mounted.current) setNotice({ kind: 'err', text: error instanceof Error ? error.message : String(error) })
    } finally {
      if (mounted.current) setBusy(false)
    }
  }

  const setConfig = async (field: string, value: unknown): Promise<void> => {
    try {
      const data = await post(LOOMY_CONFIG_PATH, { field, value })
      if (data.status !== undefined) setStatus(data.status as LoomyStatusView)
    } catch (error) {
      setNotice({ kind: 'err', text: error instanceof Error ? error.message : String(error) })
    }
  }

  const addAccount = async (): Promise<void> => {
    if (sessionText.trim() === '') return
    setAdding(true)
    setNotice(undefined)
    try {
      const data = await post(LOOMY_ACCOUNTS_PATH, { action: 'add', session: sessionText, name: nameText })
      if (data.status !== undefined) setStatus(data.status as LoomyStatusView)
      setSessionText('')
      setNameText('')
      setNotice({ kind: 'ok', text: '账号已验证并添加' })
    } catch (error) {
      setNotice({ kind: 'err', text: error instanceof Error ? error.message : String(error) })
    } finally {
      if (mounted.current) setAdding(false)
    }
  }

  const accountAction = async (action: string, id: string, extra: Record<string, unknown> = {}): Promise<void> => {
    try {
      const data = await post(LOOMY_ACCOUNTS_PATH, { action, id, ...extra })
      if (data.status !== undefined) setStatus(data.status as LoomyStatusView)
    } catch (error) {
      setNotice({ kind: 'err', text: error instanceof Error ? error.message : String(error) })
    }
  }

  const toggleModel = (model: LoomyWebModel, nextEnabled: boolean): void => {
    if (status === undefined) return
    const disabled = status.models.filter(m => !m.enabled).map(m => m.id)
    const nextDisabled = nextEnabled ? disabled.filter(id => id !== model.id) : [...new Set([...disabled, model.id])]
    void setConfig('disabledModels', nextDisabled)
  }

  const runProbe = async (): Promise<void> => {
    setProbing(true)
    setNotice(undefined)
    try {
      const data = await post(LOOMY_PROBE_PATH, {})
      if (data.status !== undefined) setStatus(data.status as LoomyStatusView)
      else if (data.result !== undefined) {
        await loadStatus(true)
      }
    } catch (error) {
      setNotice({ kind: 'err', text: error instanceof Error ? error.message : String(error) })
    } finally {
      if (mounted.current) setProbing(false)
    }
  }

  const renderAccount = (account: LoomyAccountView): ReactElement => (
    <div key={account.id} style={{ borderBottom: '1px solid var(--ln-line)', padding: '4px 0 12px' }}>
      <div className="dln-row" style={{ borderBottom: 0, paddingBottom: 4 }}>
        <div className="dln-row-left">
          <div style={{ fontWeight: 600 }}>
            <span className={`dln-dot${account.disabled ? ' dln-dot-off' : account.error !== undefined ? ' dln-dot-err' : ''}`} />
            {account.label}
          </div>
          <div className="dln-faint">
            <span className="dln-badge">{account.source === 'store' ? t('sourceStore') : t('sourceDesktop')}</span>
            {' '}
            {account.disabled
              ? t('disabledAccount')
              : account.active
                ? <span className="dln-badge dln-badge-ok">{t('activeAccount')}</span>
                : null}
            {account.maskedSession !== undefined ? <span className="dln-mono" style={{ marginLeft: 8 }}>{account.maskedSession}</span> : null}
          </div>
        </div>
        {account.source === 'store' ? (
          <div className="dln-row-right">
            <button type="button" className="dln-btn dln-btn-sm" onClick={() => void accountAction('toggle', account.id, { disabled: !account.disabled })}>
              {account.disabled ? t('enable') : t('disable')}
            </button>
            <button type="button" className="dln-btn dln-btn-sm dln-btn-danger" onClick={() => void accountAction('remove', account.id)}>
              {t('remove')}
            </button>
          </div>
        ) : null}
      </div>
      {account.credits !== undefined ? (
        <div style={{ padding: '0 15px' }}>
          <PointsTiles credits={account.credits} t={t} />
          <div className="dln-faint" style={{ marginTop: 6 }}>
            {t('recentRecords')} · {formatTime(account.credits.fetchedAt)}
          </div>
          <div style={{ marginTop: 4, maxHeight: 150, overflowY: 'auto' }}>
            {account.credits.records.length === 0
              ? <div className="dln-faint">{t('noRecords')}</div>
              : account.credits.records.slice(0, 8).map((r, i) => (
                <div key={`${r.createdAt}-${i}`} style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11.5, padding: '3px 0', borderBottom: '1px dashed var(--ln-line)' }}>
                  <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', maxWidth: '65%' }}>
                    {r.model !== undefined ? `[${r.model}] ` : ''}{r.description}
                  </span>
                  <span className="dln-mono" style={{ color: r.direction === 'credit' ? 'var(--ln-ok)' : 'var(--ln-text)' }}>
                    {r.direction === 'credit' ? '+' : '-'}{formatNum(r.points)}
                  </span>
                </div>
              ))}
          </div>
        </div>
      ) : account.error !== undefined && !account.disabled ? (
        <div className="dln-alert dln-alert-err" style={{ margin: '4px 15px 0' }}>{t('pointsError', { msg: account.error })}</div>
      ) : null}
    </div>
  )

  const importCommand = t('importCommand')

  return (
    <div className="dln-root">
      <style>{CARD_CSS}</style>

      <div className="dln-header">
        <BrandMark size={40} />
        <div>
          <h2 className="dln-title">{t('title')}</h2>
          <p className="dln-sub">{t('subtitle')}</p>
        </div>
      </div>

      <div className="dln-toolbar">
        <div className="dln-tabs">
          <button type="button" className={`dln-tab${tab === 'accounts' ? ' dln-tab-active' : ''}`} onClick={() => setTab('accounts')}>{t('tabAccounts')}</button>
          <button type="button" className={`dln-tab${tab === 'models' ? ' dln-tab-active' : ''}`} onClick={() => setTab('models')}>{t('tabModels')}</button>
          <button type="button" className={`dln-tab${tab === 'diagnostics' ? ' dln-tab-active' : ''}`} onClick={() => setTab('diagnostics')}>{t('tabDiagnostics')}</button>
        </div>
        <div className="dln-actions">
          {status !== undefined
            ? <span className={`dln-badge ${status.signedIn ? 'dln-badge-ok' : 'dln-badge-warn'}`}>
                {status.signedIn ? t('signedInCount', { count: status.accounts.filter(a => !a.disabled).length }) : t('signedOut')}
              </span>
            : null}
          <button
            type="button"
            className="dln-btn"
            disabled={busy}
            onClick={() => {
              void (async () => {
                try { await post(LOOMY_OPEN_CLIENT_PATH, {}) } catch { /* best effort */ }
              })()
            }}
          >
            {t('openClient')}
          </button>
          <button type="button" className="dln-btn" disabled={busy} onClick={() => void manualRefresh()}>
            {busy ? t('refreshing') : t('refresh')}
          </button>
        </div>
      </div>

      {notice !== undefined
        ? <div className={`dln-alert ${notice.kind === 'err' ? 'dln-alert-err' : ''}`}>{notice.text}</div>
        : null}
      {status?.problem !== undefined
        ? <div className="dln-alert dln-alert-warn">{status.problem}</div>
        : null}

      {tab === 'accounts' ? (
        <>
          <div className="dln-card">
            <div className="dln-card-head">
              <span className="dln-card-title">账号池</span>
            </div>
            <div className="dln-card-body" style={{ paddingBottom: 4 }}>
              <div className="dln-switch-line">
                <div>
                  <div>{t('poolEnabled')}</div>
                  <div className="dln-faint">{t('poolHint')}</div>
                </div>
                <Switch on={status?.poolEnabled !== false} label={t('poolEnabled')} onChange={next => void setConfig('poolEnabled', next)} />
              </div>
              <div className="dln-switch-line">
                <div>
                  <div>{t('followDesktop')}</div>
                  <div className="dln-faint">{t('followDesktopHint')}</div>
                </div>
                <Switch on={status?.followDesktopClient !== false} label={t('followDesktop')} onChange={next => void setConfig('followDesktopClient', next)} />
              </div>
              {status?.desktopSourceLabel !== undefined
                ? <div className="dln-faint" style={{ paddingBottom: 8 }}>桌面明文来源：{status.desktopSourceLabel}</div>
                : status?.desktopDetected === false ? <div className="dln-faint" style={{ paddingBottom: 8 }}>{status.desktopProblem}</div> : null}
            </div>

            <div style={{ borderTop: '1px solid var(--ln-line)' }}>
              {status === undefined
                ? <div className="dln-card-body dln-muted">Loading…</div>
                : status.accounts.length === 0
                  ? <div className="dln-card-body dln-muted">{t('signedOut')}</div>
                  : status.accounts.map(renderAccount)}
            </div>
          </div>

          <div className="dln-card">
            <div className="dln-card-head"><span className="dln-card-title">{t('addAccountTitle')}</span></div>
            <div className="dln-card-body">
              <div className="dln-muted">{t('addAccountHint')}</div>
              <div style={{ marginTop: 8 }}>
                <textarea
                  className="dln-textarea"
                  value={sessionText}
                  onChange={e => setSessionText(e.target.value)}
                  placeholder={t('sessionPlaceholder')}
                />
              </div>
              <div className="dln-field-row">
                <input
                  className="dln-input"
                  style={{ flex: 1, minWidth: 180 }}
                  value={nameText}
                  onChange={e => setNameText(e.target.value)}
                  placeholder={t('optionalNamePlaceholder')}
                />
                <button type="button" className="dln-btn dln-btn-primary" disabled={adding || sessionText.trim() === ''} onClick={() => void addAccount()}>
                  {adding ? t('adding') : t('addButton')}
                </button>
              </div>
            </div>
          </div>

          <div className="dln-card">
            <div className="dln-card-head"><span className="dln-card-title">{t('manualImportTitle')}</span></div>
            <div className="dln-card-body">
              <div className="dln-muted">{t('manualImportHint')}</div>
              <div className="dln-codebox">
                <code>{importCommand}</code>
                <button
                  type="button"
                  className="dln-btn dln-btn-sm"
                  onClick={() => {
                    void navigator.clipboard?.writeText(importCommand).then(() => {
                      setCopied(true)
                      window.setTimeout(() => setCopied(false), 1500)
                    }).catch(() => {})
                  }}
                >
                  {copied ? t('copied') : t('copy')}
                </button>
              </div>
            </div>
          </div>
        </>
      ) : null}

      {tab === 'models' ? (
        <div className="dln-card">
          <div className="dln-card-head">
            <span className="dln-card-title">{t('tabModels')}</span>
            <span className="dln-badge">{t('modelsCount', { count: status?.models.length ?? 0 })}</span>
          </div>
          <div className="dln-card-body" style={{ paddingBottom: 4 }}>
            <div className="dln-muted">{t('modelsHint')}</div>
          </div>
          <div style={{ overflowX: 'auto' }}>
            <table className="dln-table">
              <thead>
                <tr>
                  <th style={{ width: 40 }}></th>
                  <th>{t('colModel')}</th>
                  <th>{t('colContext')}</th>
                  <th>{t('colRate')}</th>
                  <th>{t('colTags')}</th>
                </tr>
              </thead>
              <tbody>
                {(status?.models ?? []).map(model => (
                  <tr key={model.id} style={model.enabled ? undefined : { opacity: 0.5 }}>
                    <td>
                      <input type="checkbox" checked={model.enabled} onChange={e => toggleModel(model, e.target.checked)} />
                    </td>
                    <td>
                      <div style={{ fontWeight: 500 }}>{model.name}</div>
                      <div className="dln-faint dln-mono">{model.id}</div>
                    </td>
                    <td className="dln-mono">{formatContext(model.contextWindow)}</td>
                    <td>
                      {model.rate !== undefined ? <span className={`dln-pill`}>{formatRate(model.rate)}</span> : '—'}
                    </td>
                    <td>
                      {model.promo !== undefined ? <span className="dln-pill">{model.promo}</span> : null}
                      {model.supportsImages ? <span className="dln-badge">Vision</span> : null}
                      {model.reasoning ? <span className="dln-badge" style={{ marginLeft: 4 }}>Reasoning</span> : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : null}

      {tab === 'diagnostics' ? (
        <>
          <div className="dln-card">
            <div className="dln-card-head"><span className="dln-card-title">{t('tabDiagnostics')}</span></div>
            <div className="dln-card-body">
              <dl className="dln-kv">
                <dt>{t('gatewayLabel')}</dt>
                <dd className="dln-mono">{status?.gatewayBaseUrl ?? '—'}</dd>
                <dt>Provider</dt>
                <dd className="dln-mono">loomy</dd>
              </dl>
              <div className="dln-field-row" style={{ marginTop: 16, justifyContent: 'space-between' }}>
                <span>{t('defaultEffortLabel')}</span>
                <select
                  className="dln-select"
                  style={{ width: 200 }}
                  value={''}
                  onChange={(e) => { if (e.target.value !== '') void setConfig('defaultReasoningEffort', e.target.value) }}
                >
                  <option value="">{t('defaultEffortAuto')}</option>
                  {['none', 'low', 'medium', 'high', 'xhigh'].map(e => <option key={e} value={e}>{e}</option>)}
                </select>
              </div>
            </div>
          </div>

          <div className="dln-card">
            <div className="dln-card-head">
              <span className="dln-card-title">{t('probeButton')}</span>
              <button type="button" className="dln-btn dln-btn-primary" disabled={probing} onClick={() => void runProbe()}>
                {probing ? t('probing') : t('probeButton')}
              </button>
            </div>
            <div className="dln-card-body">
              <div className="dln-muted">{t('probeHint')}</div>
              {status?.lastProbe !== undefined
                ? (
                  <div className={`dln-alert ${status.lastProbe.ok ? '' : 'dln-alert-err'}`} style={{ marginTop: 10, marginBottom: 0 }}>
                    <div>
                      {status.lastProbe.ok ? '✓ 测试通过' : '✗ 测试失败'} · {status.lastProbe.latencyMs} ms
                      {status.lastProbe.model !== undefined ? ` · ${status.lastProbe.model}` : ''}
                      {status.lastProbe.pointsConsumed !== undefined ? ` · 消耗积分 ${status.lastProbe.pointsConsumed}` : ''}
                    </div>
                    <div className="dln-muted" style={{ marginTop: 4 }}>
                      {status.lastProbe.ok ? status.lastProbe.reply : status.lastProbe.error}
                    </div>
                  </div>
                )
                : null}
            </div>
          </div>
        </>
      ) : null}
    </div>
  )
}

export function SettingsSectionIcon(props: { size?: number }): ReactElement {
  const size = typeof props.size === 'number' ? props.size : 18
  return <BrandMark size={size} />
}

const zhFallback: Record<string, string> = {
  title: 'DSH Connect Loomy Next',
  subtitle: 'Loomy 模型接入、多账号池与积分概览',
  tabAccounts: '账号与积分',
  tabModels: '模型',
  tabDiagnostics: '诊断与设置',
  refresh: '刷新',
  refreshing: '刷新中…',
  signedInCount: '{count} 个账号',
  signedOut: '尚未添加 Loomy 登录态',
  followDesktop: '跟随本机客户端明文登录态',
  followDesktopHint: '只读明文文件，绝不读取钥匙串。',
  poolEnabled: '多账号池自动切换',
  poolHint: '账号过期或限流时自动切换下一个账号。',
  openClient: '打开 Loomy 客户端',
  addAccountTitle: '添加 Loomy 会话',
  addAccountHint: '粘贴 session 字符串，验证通过后保存。',
  sessionPlaceholder: '粘贴 session…',
  optionalNamePlaceholder: '备注（可选）',
  addButton: '验证并添加',
  adding: '验证中…',
  manualImportTitle: '从本机客户端一键导入',
  manualImportHint: '手动运行此命令可导入桌面端登录态。',
  copy: '复制',
  copied: '已复制',
  activeAccount: '当前使用',
  disabledAccount: '已停用',
  sourceStore: '插件账号',
  sourceDesktop: '桌面明文',
  enable: '启用',
  disable: '停用',
  remove: '删除',
  balanceTotal: '可用总额',
  balancePerm: '永久积分',
  balanceDaily: '每日赠送',
  recentRecords: '近期积分流水',
  noRecords: '暂无积分流水',
  pointsError: '积分查询失败：{msg}',
  modelsCount: '{count} 个对话模型',
  modelsHint: '勾选控制是否在模型选择器中显示。',
  colModel: '模型',
  colContext: '上下文',
  colRate: '倍率',
  colTags: '标签',
  probeButton: '发送测试请求',
  probing: '测试中…',
  probeHint: '发送小请求验证登录态与连通性。',
  gatewayLabel: '本地网关地址',
  defaultEffortLabel: '默认推理档位',
  defaultEffortAuto: '跟随上游默认',
  loadFailed: '加载失败：{msg}',
  importCommand: 'node scripts/import-local-session.mjs --yes',
}
