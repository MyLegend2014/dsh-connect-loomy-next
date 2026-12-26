import { defaultCapabilityPreferences } from '../shared.ts'
import type { LoomyCapabilityPreferences } from '../shared.ts'

/**
 * Browser-side mirror of the host's capability preferences. The card writes
 * here after every verified settings save (and on first status load), and the
 * composer pill / sidebar panel subscribe so a click in the card takes effect
 * immediately without a page reload.
 */
let current: LoomyCapabilityPreferences = defaultCapabilityPreferences()
const listeners = new Set<() => void>()

export function getCapabilities(): LoomyCapabilityPreferences {
  return current
}

export function setCapabilities(next: Partial<LoomyCapabilityPreferences> | undefined): void {
  if (next === undefined) return
  const merged = { ...current, ...next }
  if (
    merged.showPointsInMainUi === current.showPointsInMainUi
    && merged.creditPosition === current.creditPosition
    && merged.refreshIntervalMinutes === current.refreshIntervalMinutes
    && merged.sidebarPanel === current.sidebarPanel
    && merged.cacheUsageBackfill === current.cacheUsageBackfill
  ) return
  current = merged
  for (const listener of [...listeners]) listener()
}

export function subscribeCapabilities(listener: () => void): () => void {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}