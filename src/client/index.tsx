import type { Context as ClientContext } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-slots/client'
import { LoomyNextCard, SettingsSectionIcon } from './LoomyNextCard.tsx'
import type { LoomyNextCardProps } from './LoomyNextCard.tsx'
import { en, zh } from './locales.ts'
import type { LoomySettingsKey } from './locales.ts'
import { PLUGIN_ID } from '../shared.ts'

export const name = 'dsh-connect-loomy-next-client'
export const inject = ['slots', 'locale']

interface SlotRegistrar {
  register(options: Record<string, unknown>, component: unknown): () => void
  inject(key: string, callback: () => (() => void)): () => void
}

export function apply(ctx: ClientContext): void {
  const namespace = 'settings.dsh-connect-loomy-next'
  try {
    const locale = (ctx as unknown as { locale: { register(ns: string, tables: { zh: typeof zh; en: typeof en }): () => void; bind(ns: string): NonNullable<LoomyNextCardProps['t']> } }).locale
    ctx.effect(() => locale.register(namespace, { zh, en }), `${PLUGIN_ID}: locale`)
    const t = locale.bind(namespace)

    ctx.effect(() => {
      const slots = (ctx as unknown as { slots: SlotRegistrar }).slots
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
  } catch (error) {
    console.error('[dsh-connect-loomy-next] client apply failed (host provider unaffected):', error)
  }
}

export type { LoomySettingsKey }
