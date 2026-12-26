import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { ReactElement } from 'react'
import {
  LOOMY_ACCOUNTS_PATH,
  LOOMY_CONFIG_PATH,
  LOOMY_OPEN_CLIENT_PATH,
  LOOMY_PROBE_PATH,
  LOOMY_REFRESH_INTERVAL_CHOICES,
  LOOMY_REFRESH_PATH,
  LOOMY_STATUS_PATH,
  defaultCapabilityPreferences,
} from '../shared.ts'
import type { LoomyAccountView, LoomyCapabilityPreferences, LoomyCreditsView, LoomyStatusView, LoomyWebModel } from '../shared.ts'
import type { LoomySettingsKey } from './locales.ts'
import { resolveRequestUrl } from './request-url.ts'
import { setCapabilities } from './capability-store.ts'
import { TRAE_CARD_CSS } from './styles.ts'
import { PluginIcon, IconStylePreference } from './plugin-icon.tsx'
import { BusyOverlay } from './BusyOverlay.tsx'

if (typeof document !== 'undefined') {
  const cssId = 'dsh-connect-loomy-next/card.css'
  if (!document.querySelector(`style[data-plugin-css="${cssId}"]`)) {
    const styleTag = document.createElement('style')
    styleTag.dataset.plugin = 'dsh-connect-loomy-next'
    styleTag.dataset.pluginCss = cssId
    styleTag.textContent = TRAE_CARD_CSS
    document.head.appendChild(styleTag)
  }
}

export interface LoomyNextCardProps {
  t?: (key: LoomySettingsKey, params?: Record<string, unknown>) => string
  close?: () => void
  surface?: 'settings' | 'page'
  backToConversation?: () => void
}

type TabKey = 'accounts' | 'models' | 'capabilities' | 'diagnostics'

function formatNum(value: number): string {
  return new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 }).format(value)
}

function formatClock(ms: number): string {
  return new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit' }).format(new Date(ms))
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

function SwitchPill({ on, label, onChange, disabled }: { on: boolean; label: string; onChange: (next: boolean) => void; disabled?: boolean }): ReactElement {
  return (
    <label className="dsm-trae-switch dsm-trae-switch-pill" title={label}>
      <input
        type="checkbox"
        checked={on}
        disabled={disabled}
        aria-label={label}
        onChange={event => onChange(event.currentTarget.checked)}
      />
    </label>
  )
}

function PrefCheck({ checked, label, hint, disabled, onChange }: { checked: boolean; label: string; hint: string; disabled?: boolean; onChange: (next: boolean) => void }): ReactElement {
  return (
    <label className="dsm-trae-pref">
      <input
        type="checkbox"
        className="dsm-trae-pref-check"
        checked={checked}
        disabled={disabled}
        onChange={event => onChange(event.currentTarget.checked)}
      />
      <span className="dsm-trae-pref-copy">
        <span className="dsm-trae-pref-label">{label}</span>
        <span className="dsm-trae-pref-hint">{hint}</span>
      </span>
    </label>
  )
}

function CreditsBlock({ credits, t }: { credits: LoomyCreditsView; t: NonNullable<LoomyNextCardProps['t']> }): ReactElement {
  return (
    <div className="dsm-trae-accounts" style={{ padding: '10px 12px', gap: 6 }}>
      <div className="dsm-trae-diag-row" style={{ padding: '2px 0' }}>
        <span className="dsm-trae-diag-label">{t('balanceTotal')}</span>
        <span className="dsm-trae-diag-value">{formatNum(credits.availableBalance)}</span>
      </div>
      <div className="dsm-trae-diag-row" style={{ padding: '2px 0' }}>
        <span className="dsm-trae-diag-label">{t('balancePerm')}</span>
        <span className="dsm-trae-diag-value">{formatNum(credits.balance)}</span>
      </div>
      <div className="dsm-trae-diag-row" style={{ padding: '2px 0' }}>
        <span className="dsm-trae-diag-label">{t('balanceDaily')}</span>
        <span className="dsm-trae-diag-value">{formatNum(credits.dailyBalance)}</span>
      </div>
      <div className="dsm-trae-faint" style={{ fontSize: 11.5, color: 'var(--dsw-alias-label-tertiary)' }}>
        {t('recentRecords')} · {formatClock(credits.fetchedAt)}
      </div>
      <div style={{ maxHeight: 140, overflowY: 'auto' }}>
        {credits.records.length === 0
          ? <div className="dsm-trae-faint" style={{ fontSize: 11.5, color: 'var(--dsw-alias-label-tertiary)' }}>{t('noRecords')}</div>
          : credits.records.slice(0, 8).map((r, i) => (
            <div key={`${r.createdAt}-${i}`} style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11.5, padding: '2px 0', borderBottom: '1px solid var(--dsw-alias-border-l1, rgba(127,127,127,.18))' }}>
              <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', maxWidth: '65%' }}>
                {r.model !== undefined ? `[${r.model}] ` : ''}{r.description}
              </span>
              <span style={{ fontVariantNumeric: 'tabular-nums', color: r.direction === 'credit' ? 'var(--dsw-alias-state-success-primary, #22c55e)' : undefined }}>
                {r.direction === 'credit' ? '+' : '-'}{formatNum(r.points)}
              </span>
            </div>
          ))}
      </div>
    </div>
  )
}

export function LoomyNextCard(props: LoomyNextCardProps): ReactElement {
  const t = props.t ?? ((key: LoomySettingsKey, params?: Record<string, unknown>) => {
    let text: string = zhFallback[key] ?? key
    if (params !== undefined) for (const [k, v] of Object.entries(params)) text = text.replace(`{${k}}`, String(v))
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
  const [modelQuery, setModelQuery] = useState('')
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

  const loadStatus = useCallback(async (signal?: AbortSignal): Promise<void> => {
    const response = await fetch(resolveRequestUrl(LOOMY_STATUS_PATH), {
      headers: { accept: 'application/json' },
      credentials: 'same-origin',
      ...(signal === undefined ? {} : { signal }),
    })
    const data = (await response.json().catch(() => undefined)) as LoomyStatusView | undefined
    if (!response.ok || data === undefined) throw new Error(`HTTP ${response.status}`)
    if (mounted.current && signal?.aborted !== true) setStatus(data)
  }, [])

  useEffect(() => {
    const controller = new AbortController()
    loadStatus(controller.signal).catch((error: unknown) => {
      if (mounted.current && !controller.signal.aborted) setNotice({ kind: 'err', text: t('loadFailed', { msg: error instanceof Error ? error.message : String(error) }) })
    })
    const timer = window.setInterval(() => { void loadStatus(controller.signal).catch(() => {}) }, 60_000)
    return () => {
      window.clearInterval(timer)
      controller.abort()
    }
  }, [loadStatus, t])

  useEffect(() => { setCapabilities(status?.capabilities) }, [status?.capabilities])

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
      else await loadStatus()
    } catch (error) {
      setNotice({ kind: 'err', text: error instanceof Error ? error.message : String(error) })
    } finally {
      if (mounted.current) setProbing(false)
    }
  }

  const caps: LoomyCapabilityPreferences = status?.capabilities ?? defaultCapabilityPreferences()
  const visibleModels = useMemo(() => {
    const q = modelQuery.trim().toLowerCase()
    const all = status?.models ?? []
    return q === '' ? all : all.filter(m => m.name.toLowerCase().includes(q) || m.id.toLowerCase().includes(q))
  }, [modelQuery, status?.models])

  const renderAccount = (account: LoomyAccountView): ReactElement => (
    <div className="dsm-trae-account-row" key={account.id} style={{ gridTemplateColumns: '1.8fr 1fr auto' }}>
      <div className="dsm-trae-account-who">
        <span className={`dsm-trae-tab-dot`} style={{ background: account.disabled ? 'var(--dsw-alias-label-tertiary)' : 'var(--dsw-alias-state-success-primary, #22c55e)' }} />
        <span className="dsm-trae-account-name">
          {account.label}
          {account.source === 'desktop' ? <span className="dsm-trae-badge" style={{ marginLeft: 6 }}>{t('sourceDesktop')}</span> : null}
          {account.active ? <span className="dsm-trae-badge" style={{ marginLeft: 6 }}>{t('activeAccount')}</span> : null}
          {account.disabled ? <span className="dsm-trae-badge" style={{ marginLeft: 6 }}>{t('disabledAccount')}</span> : null}
        </span>
      </div>
      <div className="dsm-trae-account-meta">
        <span className="dsm-trae-account-value-muted">{account.maskedSession}</span>
      </div>
      <div className="dsm-trae-account-actions">
        {account.source === 'store' ? (
          <>
            <button type="button" className="dsm-btn dsm-btn-outline" onClick={() => void accountAction('toggle', account.id, { disabled: !account.disabled })}>
              {account.disabled ? t('enable') : t('disable')}
            </button>
            <button type="button" className="dsm-btn dsm-btn-outline" onClick={() => void accountAction('remove', account.id)}>
              {t('remove')}
            </button>
          </>
        ) : null}
      </div>
      {account.credits !== undefined
        ? <div style={{ gridColumn: '1 / -1' }}><CreditsBlock credits={account.credits} t={t} /></div>
        : account.error !== undefined && !account.disabled
          ? <div className="dsm-trae-usage-error" style={{ gridColumn: '1 / -1' }}>{t('pointsError', { msg: account.error })}</div>
          : null}
    </div>
  )

  const importCommand = t('importCommand')

  const sectionHead = props.surface === 'settings'
    ? (
      <div className="dsm-trae-section-head">
        <h2 className="dsm-trae-section-title">{t('title')}</h2>
        <p className="dsm-trae-section-desc">{t('subtitle')}</p>
      </div>
    )
    : null

  const pageHead = props.surface === 'page'
    ? (
      <div className="dsm-trae-page-head">
        {props.backToConversation === undefined
          ? null
          : (
            <button type="button" className="dsm-trae-page-back" onClick={props.backToConversation}>
              <span aria-hidden="true" className="dsm-trae-page-back-caret" />
              <span>返回对话</span>
            </button>
          )}
        <PluginIcon className="dsm-trae-page-icon" />
        <span className="dsm-trae-page-title">{t('title')}</span>
        <span className="dsm-trae-page-desc">{t('subtitle')}</span>
      </div>
    )
    : null

  const cardBody = (
    <div className="dsm-trae-usage">
      {notice !== undefined
        ? <p className={`dsm-trae-usage-error`} role="alert">{notice.text}</p>
        : null}
      {status?.problem !== undefined ? <p className="dsm-trae-usage-text">{status.problem}</p> : null}

      <div className="dsm-trae-panels" role="tablist" aria-label={t('title')}>
        {([
          ['accounts', t('tabAccounts')],
          ['models', t('tabModels')],
          ['capabilities', t('tabCapabilities')],
          ['diagnostics', t('tabDiagnostics')],
        ] as Array<[TabKey, string]>).map(([key, label]) => (
          <button
            key={key}
            type="button"
            role="tab"
            id={`dsm-trae-tab-${key}`}
            aria-controls={`dsm-trae-panel-${key}`}
            aria-selected={tab === key}
            className={`dsm-trae-panel-tab${tab === key ? ' dsm-trae-panel-tab-active' : ''}`}
            onClick={() => setTab(key)}
          >
            {label}
          </button>
        ))}
      </div>

      <div className="dsm-trae-panel" role="tabpanel" id="dsm-trae-panel-accounts" aria-labelledby="dsm-trae-tab-accounts" hidden={tab !== 'accounts'}>
        <div className="dsm-trae-usage">
          <div className="dsm-trae-accounts">
            <div className="dsm-trae-accounts-head">
              <div>
                <p className="dsm-trae-accounts-title">{t('accountsSectionTitle')}</p>
                <p className="dsm-trae-accounts-hint">{t('accountsSectionHint')}</p>
              </div>
              <button type="button" className="dsm-btn dsm-btn-outline" disabled={busy} onClick={() => void manualRefresh()}>
                {busy ? t('refreshing') : t('refresh')}
              </button>
            </div>
            <div className="dsm-trae-prefs" style={{ padding: 0 }}>
              <PrefCheck
                checked={status?.poolEnabled !== false}
                disabled={false}
                label={t('poolEnabled')}
                hint={t('poolHint')}
                onChange={next => void setConfig('poolEnabled', next)}
              />
              <PrefCheck
                checked={status?.followDesktopClient !== false}
                disabled={false}
                label={t('followDesktop')}
                hint={t('followDesktopHint')}
                onChange={next => void setConfig('followDesktopClient', next)}
              />
            </div>
            {status?.desktopSourceLabel !== undefined
              ? <p className="dsm-trae-faint" style={{ margin: 0, fontSize: 12, color: 'var(--dsw-alias-label-tertiary)' }}>桌面明文来源：{status.desktopSourceLabel}</p>
              : status?.desktopDetected === false
                ? <p className="dsm-trae-accounts-hint">{status.desktopProblem}</p>
                : null}
            {status === undefined
              ? <p className="dsm-trae-usage-text">加载中…</p>
              : status.accounts.length === 0
                ? <p className="dsm-trae-usage-text">{t('signedOut')}</p>
                : (
                  <div className="dsm-trae-account-table">
                    {status.accounts.map(renderAccount)}
                  </div>
                )}
          </div>

          <div className="dsm-trae-accounts">
            <div className="dsm-trae-accounts-head">
              <div>
                <p className="dsm-trae-accounts-title">{t('addAccountSectionTitle')}</p>
                <p className="dsm-trae-accounts-hint">{t('addAccountHint')}</p>
              </div>
            </div>
            <textarea
              className="dsm-trae-models-search-input"
              style={{ width: '100%', resize: 'vertical', minHeight: 72, fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace', fontSize: 12 }}
              value={sessionText}
              onChange={e => setSessionText(e.target.value)}
              placeholder={t('sessionPlaceholder')}
            />
            <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
              <input
                className="dsm-trae-models-search-input"
                style={{ flex: 1, minWidth: 160 }}
                value={nameText}
                onChange={e => setNameText(e.target.value)}
                placeholder={t('optionalNamePlaceholder')}
              />
              <button type="button" className="dsm-btn dsm-btn-primary" disabled={adding || sessionText.trim() === ''} onClick={() => void addAccount()}>
                {adding ? t('adding') : t('addButton')}
              </button>
            </div>
          </div>

          <div className="dsm-trae-accounts">
            <div className="dsm-trae-accounts-head">
              <div>
                <p className="dsm-trae-accounts-title">{t('importSectionTitle')}</p>
                <p className="dsm-trae-accounts-hint">{t('manualImportHint')}</p>
              </div>
            </div>
            <div className="dsm-trae-codebox" style={{ display: 'flex', alignItems: 'center', gap: 8, background: 'var(--dsw-alias-bg-layer-3, #1e1f22)', border: '1px solid var(--dsw-alias-border-l2, #36373b)', borderRadius: 8, padding: '8px 10px' }}>
              <code style={{ flex: 1, overflowX: 'auto', whiteSpace: 'nowrap', fontSize: 11.5 }}>{importCommand}</code>
              <button
                type="button"
                className="dsm-btn dsm-btn-outline"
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
      </div>

      <div className="dsm-trae-panel" role="tabpanel" id="dsm-trae-panel-models" aria-labelledby="dsm-trae-tab-models" hidden={tab !== 'models'}>
        <div className="dsm-trae-models">
          <div className="dsm-trae-models-head">
            <h3 className="dsm-trae-models-title">{t('tabModels')}</h3>
            <span className="dsm-trae-models-search-count">{t('modelSearchCount', { shown: visibleModels.length, total: status?.models.length ?? 0 })}</span>
          </div>
          <div className="dsm-trae-models-search">
            <input
              className="dsm-trae-models-search-input"
              value={modelQuery}
              onChange={e => setModelQuery(e.target.value)}
              placeholder={t('modelSearchPlaceholder')}
            />
          </div>
          <p className="dsm-trae-models-hint">{t('modelsHint')}</p>
          <div className="dsm-trae-model-list">
            {visibleModels.length === 0
              ? <p className="dsm-trae-models-empty">{t('noModels')}</p>
              : visibleModels.map(model => (
                <div className={`dsm-trae-model${model.enabled ? '' : ' dsm-trae-model-disabled'}`} key={model.id}>
                  <div className="dsm-trae-model-head">
                    <label className="dsm-trae-model-enabled">
                      <input type="checkbox" checked={model.enabled} onChange={e => toggleModel(model, e.target.checked)} />
                      <span className="dsm-trae-model-copy">
                        <span className="dsm-trae-model-name">
                          {model.name}
                          {model.rate !== undefined ? <span className="dsm-trae-model-name-rate">· {formatRate(model.rate)}</span> : null}
                        </span>
                      </span>
                    </label>
                  </div>
                  <div className="dsm-trae-model-meta">
                    <span>上下文 {formatContext(model.contextWindow)}</span>
                    {model.maxTokens !== undefined ? <span>输出 {formatContext(model.maxTokens)}</span> : null}
                    {model.promo !== undefined ? <span>{model.promo}</span> : null}
                    {model.supportsImages ? <span>Vision</span> : null}
                    {model.reasoning ? <span>Reasoning</span> : null}
                    <span>{model.id}</span>
                  </div>
                </div>
              ))}
          </div>
        </div>
      </div>

      <div className="dsm-trae-panel" role="tabpanel" id="dsm-trae-panel-capabilities" aria-labelledby="dsm-trae-tab-capabilities" hidden={tab !== 'capabilities'}>
        <div className="dsm-trae-usage">
          <p className="dsm-trae-panel-note">{t('capHint')}</p>
          <div className="dsm-trae-prefs">
            <PrefCheck
              checked={caps.showPointsInMainUi}
              label={t('capShowPointsLabel')}
              hint={t('capShowPointsHint')}
              onChange={next => void setConfig('showPointsInMainUi', next)}
            />
            <label className="dsm-trae-pref">
              <span className="dsm-trae-pref-copy">
                <span className="dsm-trae-pref-lead">
                  <span className="dsm-trae-pref-label">{t('capPositionLabel')}</span>
                  <select
                    className="dsm-trae-credit-position"
                    value={caps.creditPosition}
                    onChange={e => void setConfig('creditPosition', e.target.value === 'stats' ? 'stats' : 'composer')}
                  >
                    <option value="composer">{t('capPositionComposer')}</option>
                    <option value="stats">{t('capPositionStats')}</option>
                  </select>
                </span>
                <span className="dsm-trae-pref-hint">{t('capPositionHint')}</span>
              </span>
            </label>
            <label className="dsm-trae-pref">
              <span className="dsm-trae-pref-copy">
                <span className="dsm-trae-pref-lead">
                  <span className="dsm-trae-pref-label">{t('capRefreshLabel')}</span>
                  <select
                    className="dsm-trae-credit-position"
                    value={String(caps.refreshIntervalMinutes)}
                    onChange={e => void setConfig('refreshIntervalMinutes', Number(e.target.value))}
                  >
                    {LOOMY_REFRESH_INTERVAL_CHOICES.map(m => (
                      <option key={m} value={String(m)}>{m} {t('capRefreshSuffix')}</option>
                    ))}
                  </select>
                </span>
                <span className="dsm-trae-pref-hint">{t('capRefreshHint')}</span>
              </span>
            </label>
            <PrefCheck
              checked={caps.sidebarPanel}
              label={t('capSidebarLabel')}
              hint={t('capSidebarHint')}
              onChange={next => void setConfig('sidebarPanel', next)}
            />
            <PrefCheck
              checked={caps.cacheUsageBackfill}
              label={t('capBackfillLabel')}
              hint={t('capBackfillHint')}
              onChange={next => void setConfig('cacheUsageBackfill', next)}
            />
          </div>
          <IconStylePreference t={t as (key: string) => string} />
        </div>
      </div>

      <div className="dsm-trae-panel" role="tabpanel" id="dsm-trae-panel-diagnostics" aria-labelledby="dsm-trae-tab-diagnostics" hidden={tab !== 'diagnostics'}>
        <div className="dsm-trae-usage">
          <div className="dsm-trae-diag">
            <div className="dsm-trae-diag-row"><span className="dsm-trae-diag-label">{t('diagGateway')}</span><span className="dsm-trae-diag-value dsm-trae-diag-mono">{status?.gatewayBaseUrl ?? '—'}</span></div>
            <div className="dsm-trae-diag-row"><span className="dsm-trae-diag-label">{t('diagSignedIn')}</span><span className="dsm-trae-diag-value">{status?.signedIn ? t('capStateOn') : t('capStateOff')}</span></div>
            <div className="dsm-trae-diag-row"><span className="dsm-trae-diag-label">{t('diagAccountCount')}</span><span className="dsm-trae-diag-value">{status?.accountCount ?? 0}</span></div>
            <div className="dsm-trae-diag-row"><span className="dsm-trae-diag-label">{t('diagModelCount')}</span><span className="dsm-trae-diag-value">{status?.modelCount ?? 0}</span></div>
          </div>
          <div className="dsm-trae-models-head">
            <h3 className="dsm-trae-models-title">{t('probeButton')}</h3>
            <button type="button" className="dsm-btn dsm-btn-primary" disabled={probing} onClick={() => void runProbe()}>
              {probing ? t('probing') : t('probeButton')}
            </button>
          </div>
          <p className="dsm-trae-models-hint">{t('probeHint')}</p>
          {status?.lastProbe !== undefined
            ? (
              <div className={status.lastProbe.ok ? 'dsm-trae-usage-text' : 'dsm-trae-usage-error'} role="status">
                <div>
                  {status.lastProbe.ok ? t('probePassed') : t('probeFailed')} · {status.lastProbe.latencyMs} ms
                  {status.lastProbe.model !== undefined ? ` · ${status.lastProbe.model}` : ''}
                  {status.lastProbe.pointsConsumed !== undefined ? ` · 消耗积分 ${status.lastProbe.pointsConsumed}` : ''}
                </div>
                <div className="dsm-trae-usage-text">{status.lastProbe.ok ? status.lastProbe.reply : status.lastProbe.error}</div>
              </div>
            )
            : null}
        </div>
      </div>
    </div>
  )

  if (props.surface === 'page') {
    return (
      <div className="dsm-trae-page">
        {pageHead}
        <div className="dsm-trae-page-body">{cardBody}</div>
        <BusyOverlay visible={busy || adding || probing} message={busy ? t('refreshing') : adding ? t('adding') : t('probing')} />
      </div>
    )
  }

  return (
    <div className="dsm-trae-section">
      {sectionHead}
      {cardBody}
      <BusyOverlay visible={busy || adding || probing} message={busy ? t('refreshing') : adding ? t('adding') : t('probing')} />
    </div>
  )
}

export function SidebarPanelIcon(props: { size?: number; active?: boolean }): ReactElement {
  const edge = typeof props.size === 'number' && props.size > 0 ? props.size : 16
  return <PluginIcon className="dsm-trae-panel-icon" size={edge} />
}

export function SettingsSectionIcon(props: { size?: number; active?: boolean }): ReactElement {
  const edge = typeof props.size === 'number' && props.size > 0 ? props.size : 16
  return <PluginIcon className="dsm-trae-section-icon" size={edge} style={{ opacity: props.active === false ? 0.75 : 1 }} />
}

const zhFallback: Record<string, string> = {
  title: 'DSH Connect Loomy Next',
  subtitle: 'Loomy 模型接入、多账号池与积分概览',
  tabAccounts: '账号与积分',
  tabModels: '模型',
  tabCapabilities: '能力',
  tabDiagnostics: '诊断与设置',
  refresh: '刷新',
  refreshing: '刷新中…',
  signedInCount: '{count} 个账号',
  signedOut: '尚未添加 Loomy 登录态',
  followDesktop: '跟随本机客户端明文登录态',
  followDesktopHint: '只读明文文件，绝不读取钥匙串。',
  poolEnabled: '多账号池自动切换',
  poolHint: '账号过期或限流时自动切换下一个账号。',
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
  probeButton: '发送测试请求',
  probing: '测试中…',
  probeHint: '发送小请求验证登录态与连通性。',
  gatewayLabel: '本地网关地址',
  loadFailed: '加载失败：{msg}',
  importCommand: 'node scripts/import-local-session.mjs --yes',
  capTitle: '插件可以替你做什么',
  capHint: '这些开关点一下立即生效 —— 没有保存按钮。',
  capShowPointsLabel: '在主界面积分显示',
  capShowPointsHint: '当会话选中的模型属于 Loomy 时，在输入框旁显示一个积分读数按钮。',
  capPositionLabel: '积分读数位置',
  capPositionComposer: '模型选择器旁边',
  capPositionStats: '输入框底部统计栏',
  capPositionHint: '两个位置都会常驻注册；这里只决定哪一个用来显示读数。',
  capRefreshLabel: '积分刷新间隔',
  capRefreshHint: '输入框读数重新拉取余额的频率。',
  capRefreshSuffix: '分钟',
  capSidebarLabel: '侧边栏面板',
  capSidebarHint: '在右侧边栏面板列表中显示 Loomy Next 入口。',
  capBackfillLabel: '对话完成后回填积分',
  capBackfillHint: '每轮对话结束后在后台刷新一次账号积分快照。',
  capStateOn: '已开启',
  capStateOff: '已关闭',
  accountsSectionTitle: '账号与积分池',
  accountsSectionHint: '每个账号是一个 Loomy 会话；首选可用账号处理请求，开启账号池后会自动切换。',
  addAccountSectionTitle: '添加 Loomy 会话',
  importSectionTitle: '从本机客户端手动导入（可选）',
  modelSearchPlaceholder: '搜索模型…',
  modelSearchCount: '{shown} / {total}',
  noModels: '没有匹配的模型。',
  probePassed: '✓ 测试通过',
  probeFailed: '✗ 测试失败',
  diagGateway: '本地网关',
  diagSignedIn: '已登录',
  diagAccountCount: '账号数',
  diagModelCount: '模型数',
}
