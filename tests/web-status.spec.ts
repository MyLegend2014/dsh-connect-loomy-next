import { createServer } from 'node:http'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { AccountStore } from '../src/auth.ts'
import { createWebStatusHandler } from '../src/web-status.ts'
import { LoomyUpstreamClient } from '../src/upstream.ts'
import { LOOMY_ACCOUNTS_PATH, LOOMY_STATUS_PATH } from '../src/shared.ts'
import type { ResolvedAccount } from '../src/auth.ts'
import { resolveRequestUrl } from '../src/client/request-url.ts'

const SESSION = 'abcdef0123456789abcdef0123456789'

describe('web status routes security and session redaction', () => {
  let dir: string
  let server: ReturnType<typeof createServer>
  let origin: string
  let store: AccountStore
  let storedAccounts: ResolvedAccount[]

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'loomy-next-web-'))
    store = new AccountStore({ filePath: join(dir, 'accounts.json') })
    storedAccounts = []
    const upstream = new LoomyUpstreamClient({
      fetchImpl: (async (input: string | URL | Request) => {
        const url = String(input)
        if (url.includes('/user/identity')) {
          return new Response(JSON.stringify({ code: '000000', data: { userId: '999888' } }), { status: 200, headers: { 'content-type': 'application/json' } })
        }
        if (url.includes('/points/records')) {
          return new Response(JSON.stringify({ code: '000000', data: { balance: 120, dailyBalance: 30, availableBalance: 150, list: [{ pointsActual: 5, balanceAfter: 115, direction: 'debit', description: 'chat', modelName: 'spark-x2.6', createdAt: 1798249000000 }] } }), { status: 200, headers: { 'content-type': 'application/json' } })
        }
        return new Response('{}', { status: 200 })
      }) as unknown as typeof fetch,
    })
    const handler = createWebStatusHandler({
      accountStore: store,
      listAccounts: async () => {
        const doc = await store.read()
        storedAccounts = doc.accounts.map(a => ({ id: a.id, label: a.name ?? a.id, source: 'store', disabled: a.disabled === true, credential: { session: a.session } }))
        return { accounts: storedAccounts, desktopDetected: false }
      },
      statusExtra: () => ({
        poolEnabled: true,
        followDesktopClient: true,
        gatewayBaseUrl: 'http://127.0.0.1:1234/v1',
        models: [],
        capabilities: {
          showPointsInMainUi: false,
          creditPosition: 'composer',
          refreshIntervalMinutes: 2,
          sidebarPanel: false,
          cacheUsageBackfill: false,
        },
      }),
      baseURL: () => 'https://loomyad.xunfei.cn/api/v1',
      loomyVersion: () => '2.0.2',
      writeSetting: async () => {},
      refreshCatalog: async () => {},
      recordProbe: () => {},
      upstream,
    })
    server = createServer((req, res) => { void handler(req, res) })
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
    const addr = server.address()
    if (addr === null || typeof addr === 'string') throw new Error('server not listening')
    origin = `http://127.0.0.1:${addr.port}`
  })

  afterEach(async () => {
    await new Promise<void>(resolve => server.close(() => resolve()))
    await rm(dir, { recursive: true, force: true })
  })

  it('enforces CSRF header on POST and never exposes raw session in status JSON', async () => {
    const bad = await fetch(`${origin}${LOOMY_ACCOUNTS_PATH}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ action: 'add', session: SESSION }),
    })
    expect(bad.status).toBe(403)

    const ok = await fetch(`${origin}${LOOMY_ACCOUNTS_PATH}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-loomy-next-request': '1' },
      body: JSON.stringify({ action: 'add', session: SESSION, name: '主账号' }),
    })
    expect(ok.status).toBe(200)

    const res = await fetch(`${origin}${LOOMY_STATUS_PATH}`)
    expect(res.status).toBe(200)
    const text = await res.text()
    expect(text).not.toContain(SESSION)
    const view = JSON.parse(text)
    expect(view.signedIn).toBe(true)
    expect(view.accounts[0].label).toContain('主账号')
    expect(view.accounts[0].credits.availableBalance).toBe(150)
  })
})

describe('resolveRequestUrl', () => {
  it('resolves against sub-path mounts and keeps root unchanged', () => {
    expect(resolveRequestUrl('/plugins/dsh-connect-loomy-next/usage', 'http://127.0.0.1:13080/')).toBe('/plugins/dsh-connect-loomy-next/usage')
    expect(resolveRequestUrl('/plugins/dsh-connect-loomy-next/usage', 'http://nas.local/app/dsh/')).toBe('/app/dsh/plugins/dsh-connect-loomy-next/usage')
  })
})
