import { describe, expect, it } from 'vitest'
import { createWebStatusHandler } from '../src/web-status.ts'
import { AccountStore } from '../src/auth.ts'
import { createServer } from 'node:http'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { LOOMY_CONFIG_PATH, LOOMY_STATUS_PATH, defaultCapabilityPreferences } from '../src/shared.ts'
import { LoomyUpstreamClient } from '../src/upstream.ts'

describe('capability preferences (能力 tab)', () => {
  it('exposes all capability defaults through the status route and accepts validated writes', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'loomy-next-caps-'))
    const store = new AccountStore({ filePath: join(dir, 'accounts.json') })
    let caps = defaultCapabilityPreferences()
    const upstream = new LoomyUpstreamClient({
      fetchImpl: (async () => new Response('{}', { status: 200 })) as unknown as typeof fetch,
    })
    const handler = createWebStatusHandler({
      accountStore: store,
      listAccounts: async () => ({ accounts: [], desktopDetected: false }),
      statusExtra: () => ({ poolEnabled: true, followDesktopClient: true, gatewayBaseUrl: 'http://127.0.0.1:1/v1', models: [], capabilities: caps }),
      baseURL: () => 'https://loomyad.xunfei.cn/api/v1',
      loomyVersion: () => '2.0.2',
      writeSetting: async (field, value) => { caps = { ...caps, [field]: value } },
      refreshCatalog: async () => {},
      recordProbe: () => {},
      upstream,
    })
    const server = createServer((req, res) => { void handler(req, res) })
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
    const addr = server.address()
    if (addr === null || typeof addr === 'string') throw new Error('not listening')
    const origin = `http://127.0.0.1:${addr.port}`
    try {
      const status = (await (await fetch(`${origin}${LOOMY_STATUS_PATH}`)).json()) as { capabilities: unknown }
      expect(status.capabilities).toEqual(defaultCapabilityPreferences())

      const write = await fetch(`${origin}${LOOMY_CONFIG_PATH}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-loomy-next-request': '1' },
        body: JSON.stringify({ field: 'showPointsInMainUi', value: true }),
      })
      expect(write.status).toBe(200)
      expect(caps.showPointsInMainUi).toBe(true)

      const bad = await fetch(`${origin}${LOOMY_CONFIG_PATH}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-loomy-next-request': '1' },
        body: JSON.stringify({ field: 'creditPosition', value: 'sidebar' }),
      })
      expect(bad.status).toBe(400)
      expect(caps.creditPosition).toBe('composer')
    } finally {
      await new Promise<void>(resolve => server.close(() => resolve()))
      await rm(dir, { recursive: true, force: true })
    }
  })
})
