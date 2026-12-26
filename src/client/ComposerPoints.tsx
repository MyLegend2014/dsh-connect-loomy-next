import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import type { ReactElement } from 'react'
import { createPortal } from 'react-dom'
import { useAnchoredPosition, useDismissOnOutsidePointer } from './popover.ts'
import { LOOMY_ACCOUNTS_PATH, LOOMY_REFRESH_PATH, LOOMY_STATUS_PATH } from '../shared.ts'
import type { LoomyStatusView } from '../shared.ts'
import type { LoomySettingsKey } from './locales.ts'
import { resolveRequestUrl } from './request-url.ts'
import { COMPOSER_POINTS_CSS } from './styles.ts'
import { getCapabilities, subscribeCapabilities } from './capability-store.ts'

if (typeof document !== 'undefined') {
  const cssId = 'dsh-connect-loomy-next/composer-points.css'
  if (!document.querySelector(`style[data-plugin-css="${cssId}"]`)) {
    const styleTag = document.createElement('style')
    styleTag.dataset.plugin = 'dsh-connect-loomy-next'
    styleTag.dataset.pluginCss = cssId
    styleTag.textContent = COMPOSER_POINTS_CSS
    document.head.appendChild(styleTag)
  }
}

export interface LoomyPointsPillProps {
  t?: (key: LoomySettingsKey, params?: Record<string, unknown>) => string
  position?: 'composer' | 'stats'
  useProjection?: (key: string) => unknown
  openSettings?: () => boolean
}

type ProjectionShape = {
  next?: { provider?: unknown } | null
  lastUsed?: { provider?: unknown } | null
}

export function selectedProviderOf(projection: unknown): string | undefined {
  if (typeof projection !== 'object' || projection === null) return undefined
  const rec = projection as ProjectionShape
  const candidate = rec.next ?? rec.lastUsed
  const provider = candidate?.provider
  if (typeof provider !== 'string' || provider === '') return undefined
  const SUFFIX = '-vision'
  return provider.endsWith(SUFFIX) ? provider.slice(0, -SUFFIX.length) : provider
}

function formatCredits(value: number): string {
  return new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 }).format(value)
}

function formatClock(ms: number): string {
  return new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit' }).format(new Date(ms))
}

/**
 * Loomy credits readout for the composer (and the bottom stats dock).
 * Mirrors dsh-connect-trae's ComposerPoints visually: bare trigger text,
 * anchored popover table, 刷新/设置 pills in the header, bottom refresh line.
 */
export function LoomyPointsPill(props: LoomyPointsPillProps): ReactElement | null {
  const t = props.t ?? ((key: LoomySettingsKey, params?: Record<string, unknown>) => {
    let text: string = zhFallback[key] ?? key
    if (params !== undefined) for (const [k, v] of Object.entries(params)) text = text.replace(`{${k}}`, String(v))
    return text
  })
  const position = props.position ?? 'composer'
  const caps = useSyncExternalStore(subscribeCapabilities, getCapabilities, getCapabilities)

  const projection = props.useProjection === undefined ? undefined : props.useProjection('modelSelection')
  const provider = selectedProviderOf(projection)

  const [status, setStatus] = useState<LoomyStatusView | undefined>(undefined)
  const [lastRefresh, setLastRefresh] = useState<number | undefined>(undefined)
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  const [settingsFailed, setSettingsFailed] = useState(false)
  const mounted = useRef(true)
  const rootRef = useRef<HTMLSpanElement | null>(null)
  const panelRef = useRef<HTMLDivElement | null>(null)
  const inFlight = useRef<Promise<void> | undefined>(undefined)

  useEffect(() => {
    mounted.current = true
    return () => { mounted.current = false }
  }, [])

  const active = caps.showPointsInMainUi && provider === 'loomy' && caps.creditPosition === position

  const fetchUsage = useCallback(async (signal?: AbortSignal): Promise<void> => {
    const running = inFlight.current
    if (running !== undefined && !signal?.aborted) {
      await running
      return
    }
    const job = (async () => {
      try {
        const response = await fetch(resolveRequestUrl(LOOMY_STATUS_PATH), {
          headers: { accept: 'application/json' },
          credentials: 'same-origin',
          ...(signal === undefined ? {} : { signal }),
        })
        if (!response.ok) throw new Error(`HTTP ${response.status}`)
        const data = (await response.json()) as LoomyStatusView
        if (mounted.current && signal?.aborted !== true) {
          setStatus(data)
          setLastRefresh(Date.now())
          setFailed(false)
        }
      } catch {
        if (mounted.current && signal?.aborted !== true) setFailed(true)
      }
    })()
    inFlight.current = job
    try { await job } finally { if (inFlight.current === job) inFlight.current = undefined }
  }, [])

  // Poll while the readout is shown, at the configured cadence.
  useEffect(() => {
    if (!active) return
    const controller = new AbortController()
    void fetchUsage(controller.signal)
    const intervalMs = Math.max(0.5, caps.refreshIntervalMinutes) * 60_000
    const timer = window.setInterval(() => { void fetchUsage(controller.signal) }, intervalMs)
    return () => {
      window.clearInterval(timer)
      controller.abort()
    }
  }, [active, caps.refreshIntervalMinutes, fetchUsage])

  // Opening the panel re-reads balances (same as trae).
  useEffect(() => {
    if (!open) return
    const controller = new AbortController()
    void fetchUsage(controller.signal)
    const onKey = (event: KeyboardEvent): void => { if (event.key === 'Escape') setOpen(false) }
    document.addEventListener('keydown', onKey)
    return () => {
      controller.abort()
      document.removeEventListener('keydown', onKey)
    }
  }, [open, fetchUsage])

  const positionStyle = useAnchoredPosition({
    open,
    anchorRef: rootRef,
    panelRef,
    side: 'top',
    gap: 8,
    margin: 12,
  })
  useDismissOnOutsidePointer(rootRef, open, setOpen, panelRef)

  if (!active) return null

  const enabled = (status?.accounts ?? []).filter(a => !a.disabled)
  const current = enabled.find(a => a.active) ?? enabled[0]
  const general = current?.credits?.availableBalance
  const valueText = general === undefined ? '—' : formatCredits(general)
  const poolPicks = status?.poolEnabled === true

  const refresh = async (): Promise<void> => {
    setBusy(true)
    try {
      await fetch(resolveRequestUrl(LOOMY_REFRESH_PATH), {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-loomy-next-request': '1' },
        credentials: 'same-origin',
        body: '{}',
      })
      await fetchUsage()
    } catch {
      setFailed(true)
    } finally {
      if (mounted.current) setBusy(false)
    }
  }

  const switchTo = async (id: string): Promise<void> => {
    try {
      await fetch(resolveRequestUrl(LOOMY_ACCOUNTS_PATH), {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-loomy-next-request': '1' },
        credentials: 'same-origin',
        body: JSON.stringify({ action: 'prefer', id }),
      })
      await fetchUsage()
    } catch {
      setFailed(true)
    }
  }

  const openSettings = (): void => {
    if (props.openSettings !== undefined) {
      const ok = props.openSettings()
      if (ok) { setOpen(false); setSettingsFailed(false); return }
    }
    setSettingsFailed(true)
  }

  return (
    <span ref={rootRef} className="dsm-trae-composer-points">
      <button
        type="button"
        className="dsm-trae-composer-points-trigger"
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        {t('composerPoints')} · {valueText}
      </button>
      {open && createPortal(
        <div
          ref={panelRef}
          className="dsm-trae-composer-panel"
          style={positionStyle ?? { visibility: 'hidden', left: 0, top: 0 }}
          role="dialog"
          aria-label={t('composerPanelTitle')}
        >
          <div className="dsm-trae-composer-panel-head">
            <span className="dsm-trae-composer-panel-title">{t('composerPanelTitle')}</span>
            <span className="dsm-trae-composer-panel-actions">
              <button
                type="button"
                className="dsm-trae-composer-panel-test"
                title={t('composerTestHint')}
                aria-label={t('composerTestHint')}
                disabled={busy}
                onClick={() => { void refresh() }}
              >
                <svg
                  className={busy ? 'dsm-trae-composer-panel-test-icon dsm-trae-composer-panel-test-icon-spin' : 'dsm-trae-composer-panel-test-icon'}
                  viewBox="0 0 16 16"
                  width="12"
                  height="12"
                  fill="none"
                  aria-hidden="true"
                  focusable="false"
                >
                  <path d="M13.4 8a5.4 5.4 0 1 1-5.4-5.4c1.5 0 2.95.62 3.96 1.63L13.4 5.6" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
                  <path d="M13.4 2.6v3h-3" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
                <span className="dsm-trae-composer-panel-test-label">
                  {busy ? t('refreshing') : t('composerRefresh')}
                </span>
              </button>
              <button
                type="button"
                className="dsm-trae-composer-panel-settings"
                title={t('composerOpenSettingsHint')}
                onClick={openSettings}
              >
                <svg className="dsm-trae-composer-panel-settings-icon" viewBox="0 0 16 16" width="12" height="12" fill="none" aria-hidden="true" focusable="false">
                  <path d="M8 10.2a2.2 2.2 0 1 0 0-4.4 2.2 2.2 0 0 0 0 4.4Z" stroke="currentColor" strokeWidth="1.5" />
                  <path d="M12.9 9.6a1.2 1.2 0 0 0 .24 1.32l.04.04a1.4 1.4 0 1 1-1.98 1.98l-.04-.04a1.2 1.2 0 0 0-1.32-.24 1.2 1.2 0 0 0-.72 1.1v.12a1.4 1.4 0 1 1-2.8 0v-.07a1.2 1.2 0 0 0-.7-.81" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
                <span className="dsm-trae-composer-panel-settings-label">{t('composerSettings')}</span>
              </button>
            </span>
          </div>

          {status?.signedIn !== true
            ? <p className="dsm-trae-composer-panel-empty">{t('composerSignedOut')}</p>
            : enabled.length === 0
              ? <p className="dsm-trae-composer-panel-empty">{t('composerNoAccounts')}</p>
              : (
                <table className="dsm-trae-composer-panel-table">
                  <thead>
                    <tr>
                      <th scope="col">{t('composerAccount')}</th>
                      <th scope="col" className="dsm-trae-composer-panel-num">{t('composerGeneralCredits')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {enabled.map((account) => {
                      const isCurrent = account.id === current?.id
                      const available = account.credits?.availableBalance
                      return (
                        <tr key={account.id} className={isCurrent ? 'dsm-trae-composer-panel-row-current' : undefined}>
                          <th scope="row">
                            {poolPicks || isCurrent
                              ? (
                                <span className="dsm-trae-composer-panel-account">
                                  <span className="dsm-trae-composer-panel-dot" aria-hidden="true" />
                                  <span className="dsm-trae-composer-panel-name">{account.label}</span>
                                </span>
                              )
                              : (
                                <button
                                  type="button"
                                  className="dsm-trae-composer-panel-switch"
                                  aria-label={t('composerSwitchTo', { account: account.label })}
                                  onClick={() => { void switchTo(account.id) }}
                                >
                                  <span className="dsm-trae-composer-panel-dot" aria-hidden="true" />
                                  <span className="dsm-trae-composer-panel-name">{account.label}</span>
                                </button>
                              )}
                          </th>
                          <td className="dsm-trae-composer-panel-num">
                            {available === undefined ? '—' : formatCredits(available)}
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              )}

          <div className="dsm-trae-composer-panel-foot">
            <span>{t('composerLastRefresh')} {lastRefresh === undefined ? '—' : formatClock(lastRefresh)}</span>
          </div>
          {poolPicks ? <p className="dsm-trae-composer-panel-note" role="status">{t('composerPoolPicks')}</p> : null}
          {failed ? <p className="dsm-trae-composer-panel-error" role="status">{t('composerRefreshFailed')}</p> : null}
          {settingsFailed ? <p className="dsm-trae-composer-panel-error" role="status">{t('composerSettingsFailed')}</p> : null}
        </div>,
        document.body,
      )}
    </span>
  )
}

const zhFallback: Record<string, string> = {
  composerPoints: 'Loomy',
  composerPanelTitle: 'Loomy 积分',
  composerAccount: '账号',
  composerGeneralCredits: '通用积分',
  composerRefresh: '刷新',
  refreshing: '刷新中…',
  composerSettings: '设置',
  composerLastRefresh: '最近刷新',
  composerSignedOut: '尚未添加 Loomy 登录态。',
  composerNoAccounts: '没有启用的 Loomy 账号。',
  composerRefreshFailed: '积分刷新失败。',
  composerSettingsFailed: '无法打开设置页。',
  composerSwitchTo: '切换到 {account}',
  composerPoolPicks: '账号池正在自动选择扣费账号，行只作展示。',
  composerTestHint: '发送一个极小的测试请求验证当前账号与模型。',
  composerOpenSettingsHint: '打开 DSH Connect Loomy Next 设置页',
}
