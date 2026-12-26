import type { Context as ClientContext } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-slots/client'
import { LoomyNextCard, SettingsSectionIcon, SidebarPanelIcon } from './LoomyNextCard.tsx'
import type { LoomyNextCardProps } from './LoomyNextCard.tsx'
import { LoomyPointsPill } from './ComposerPoints.tsx'
import { en, zh } from './locales.ts'
import type { LoomySettingsKey } from './locales.ts'
import { PLUGIN_ID } from '../shared.ts'
import { getCapabilities, setCapabilities, subscribeCapabilities } from './capability-store.ts'

export const name = 'dsh-connect-loomy-next-client'
export const inject = ['slots', 'locale']

interface SlotRegistrar {
  register(options: Record<string, unknown>, component: unknown): () => void
  inject(key: string, callback: () => (() => void)): () => void
  entries?(key: string): Array<{ store?: { create?: () => { actions?: { openSection?: (id: string) => void } } } }>
}

/** Open this plugin's settings section through the shell's own store seat. */
function makeOpenSettings(getSlots: () => SlotRegistrar | undefined): () => boolean {
  return (): boolean => {
    try {
      const slots = getSlots()
      const entry = slots?.entries?.('sidebar.settings')?.[0]
      const instance = entry?.store?.create?.()
      const openSection = instance?.actions?.openSection
      if (typeof openSection === 'function') {
        openSection(PLUGIN_ID)
        return true
      }
    } catch { /* host without the seat: caller falls back to its popover */ }
    return false
  }
}

export function apply(ctx: ClientContext): void {
  const namespace = 'settings.dsh-connect-loomy-next'
  const getSlots = (): SlotRegistrar | undefined => (ctx as unknown as { slots?: SlotRegistrar }).slots
  try {
    const locale = (ctx as unknown as { locale: { register(ns: string, tables: { zh: typeof zh; en: typeof en }): () => void; bind(ns: string): NonNullable<LoomyNextCardProps['t']> } }).locale
    ctx.effect(() => locale.register(namespace, { zh, en }), `${PLUGIN_ID}: locale`)
    const t = locale.bind(namespace)
    const openSettings = makeOpenSettings(getSlots)
    const softGet = (name: string): unknown => (ctx as unknown as { get?: (name: string) => unknown }).get?.(name)
    const backToConversation = (): void => {
      const layout = softGet('layout') as { selectPanel?: (panel: null) => void } | undefined
      try { layout?.selectPanel?.(null) } catch { /* best effort */ }
    }

    // --- Settings section page (账号与积分 / 模型 / 能力 / 诊断) ---
    ctx.effect(() => {
      const slots = getSlots()
      if (slots === undefined) return () => {}
      const disposers: Array<() => void> = []
      const offInject = slots.inject('settings.section', () => {
        const inner: Array<() => void> = []
        try {
          inner.push(slots.register({
            name: 'settings.section',
            id: PLUGIN_ID,
            order: 32,
            label: () => t?.('navLabel') ?? 'Loomy Next',
            locale: namespace,
            inject: (): LoomyNextCardProps & { surface: string } => ({ t, surface: 'settings' }),
          }, LoomyNextCard))

          try {
            const offIcon = slots.inject('settings.section.icon', () => slots.register({
              name: 'settings.section.icon',
              id: PLUGIN_ID,
              locale: namespace,
            }, SettingsSectionIcon))
            inner.push(() => { try { offIcon() } catch { /* disposed */ } })
          } catch (error) {
            console.error('[dsh-connect-loomy-next] settings icon registration skipped:', error)
          }
        } catch (error) {
          console.error('[dsh-connect-loomy-next] settings section registration failed:', error)
        }
        return () => {
          for (const dispose of inner) {
            try { dispose() } catch { /* already disposed */ }
          }
        }
      })
      disposers.push(offInject)
      return () => {
        for (const dispose of disposers) {
          try { dispose() } catch { /* already disposed */ }
        }
      }
    }, `${PLUGIN_ID}: settings section`)

    // --- Composer credits readout (two seats; gate decides which one renders) ---
    ctx.effect(() => {
      const slots = getSlots()
      if (slots === undefined) return () => {}
      const disposers: Array<() => void> = []
      const registerPill = (slotName: string, id: string, order: number, position: 'composer' | 'stats'): void => {
        const off = slots.inject(slotName, () => slots.register({
          name: slotName,
          id,
          order,
          locale: namespace,
          inject: () => ({ t, position, openSettings }),
        }, LoomyPointsPill))
        disposers.push(() => { try { off() } catch { /* disposed */ } })
      }
      try {
        registerPill('conversation.input.right', 'dsh-connect-loomy-next-composer-points', 4, 'composer')
        registerPill('conversation.composer.dock', 'dsh-connect-loomy-next-stats-points', 10, 'stats')
      } catch (error) {
        console.error('[dsh-connect-loomy-next] composer points slot failed:', error)
      }
      return () => {
        for (const dispose of disposers) {
          try { dispose() } catch { /* disposed */ }
        }
      }
    }, `${PLUGIN_ID}: composer points slots`)

    // --- Optional right-sidebar panel (opt-in via capabilities.sidebarPanel) ---
    ctx.effect(() => {
      const slots = getSlots()
      if (slots === undefined) return () => {}
      let panelDisposers: Array<() => void> = []
      const syncPanel = (): void => {
        const wanted = getCapabilities().sidebarPanel === true
        const has = panelDisposers.length > 0
        if (wanted === has) return
        if (!wanted) {
          for (const dispose of panelDisposers) {
            try { dispose() } catch { /* disposed */ }
          }
          panelDisposers = []
          return
        }
        const next: Array<() => void> = []
        const offRow = slots.inject('sidebar.panellist', () => slots.register({
          name: 'sidebar.panellist',
          id: PLUGIN_ID,
          order: 2,
          label: () => t?.('navLabel') ?? 'Loomy Next',
          locale: namespace,
        }, SidebarPanelIcon))
        next.push(() => { try { offRow() } catch { /* disposed */ } })
        const offMain = slots.inject('main', () => slots.register({
          name: 'main',
          key: PLUGIN_ID,
          locale: namespace,
          inject: (): LoomyNextCardProps & { surface: 'page' } => ({ t, surface: 'page', backToConversation }),
        }, LoomyNextCard))
        next.push(() => { try { offMain() } catch { /* disposed */ } })
        panelDisposers = next
      }
      const unsubscribe = subscribeCapabilities(syncPanel)
      syncPanel()
      // Seed from the host once (covers a page reload where the card hasn't been opened).
      void fetch(`/plugins/${PLUGIN_ID}/usage`, { headers: { accept: 'application/json' }, credentials: 'same-origin' })
        .then(r => r.ok ? r.json() : undefined)
        .then((data: { capabilities?: { sidebarPanel?: boolean } } | undefined) => {
          if (data?.capabilities?.sidebarPanel === true) setCapabilities(data.capabilities)
        }).catch(() => undefined)
      return () => {
        unsubscribe()
        for (const dispose of panelDisposers) {
          try { dispose() } catch { /* disposed */ }
        }
        panelDisposers = []
      }
    }, `${PLUGIN_ID}: sidebar panel opt-in`)
  } catch (error) {
    console.error('[dsh-connect-loomy-next] client apply failed (host provider unaffected):', error)
  }
}

export type { LoomySettingsKey }