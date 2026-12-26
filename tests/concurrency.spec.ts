import { describe, expect, it } from 'vitest'
import { AccountConcurrencyGate } from '../src/concurrency.ts'
import { createLoomyShim, DEFAULT_MAX_CONCURRENT_PER_ACCOUNT } from '../src/shim.ts'
import { LoomyUpstreamClient } from '../src/upstream.ts'
import type { ResolvedAccount } from '../src/auth.ts'
import { LoomyCatalog } from '../src/catalog.ts'

describe('AccountConcurrencyGate', () => {
  it('defaults to a conservative per-account limit of 3', () => {
    expect(DEFAULT_MAX_CONCURRENT_PER_ACCOUNT).toBe(3)
  })

  it('limits active holders per account and queues the rest FIFO', async () => {
    const gate = new AccountConcurrencyGate(2)
    const release1 = await gate.acquire('a')
    const release2 = await gate.acquire('a')
    expect(gate.active('a')).toBe(2)
    expect(gate.queued('a')).toBe(0)

    const order: number[] = []
    const p3 = gate.acquire('a').then((release) => { order.push(3); return release })
    const p4 = gate.acquire('a').then((release) => { order.push(4); return release })
    expect(gate.queued('a')).toBe(2)

    // Another account is independent.
    const releaseB = await gate.acquire('b')
    expect(gate.active('b')).toBe(1)

    release1()
    const r3 = await p3
    expect(order).toEqual([3])
    expect(gate.queued('a')).toBe(1)

    release2()
    const r4 = await p4
    expect(order).toEqual([3, 4])
    expect(gate.active('a')).toBe(2)

    r3(); r4(); releaseB()
    expect(gate.active('a')).toBe(0)
    expect(gate.active('b')).toBe(0)
    // release is idempotent
    r3()
    expect(gate.active('a')).toBe(0)
  })

  it('removes an aborted waiter from the queue and rejects with AbortError', async () => {
    const gate = new AccountConcurrencyGate(1)
    const release = await gate.acquire('a')
    const controller = new AbortController()
    const waiting = gate.acquire('a', controller.signal)
    expect(gate.queued('a')).toBe(1)
    controller.abort()
    await expect(waiting).rejects.toMatchObject({ name: 'AbortError' })
    expect(gate.queued('a')).toBe(0)
    release()
    expect(gate.active('a')).toBe(0)
  })
})

describe('shim integrates per-account concurrency gate', () => {
  it('never sends more upstream chat calls concurrently than maxConcurrentPerAccount', async () => {
    let inFlight = 0
    let maxObserved = 0
    const accounts: ResolvedAccount[] = [
      { id: 'a', label: '账号A', source: 'store', disabled: false, credential: { session: 'session-0123456789abcdef0123456789' } },
    ]
    const upstream = new LoomyUpstreamClient({
      fetchImpl: (async () => {
        inFlight += 1
        maxObserved = Math.max(maxObserved, inFlight)
        await new Promise(r => setTimeout(r, 60))
        const body = 'data: {"id":"c1","object":"chat.completion.chunk","created":1700000000,"model":"spark-x2.6","choices":[{"index":0,"delta":{"content":"OK"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n'
        inFlight -= 1
        return new Response(new ReadableStream({
          start(c) { c.enqueue(new TextEncoder().encode(body)); c.close() },
        }), { status: 200, headers: { 'content-type': 'text/event-stream' } })
      }) as unknown as typeof fetch,
    })
    const shim = createLoomyShim({
      catalog: new LoomyCatalog(),
      baseURL: () => 'https://loomyad.xunfei.cn/api/v1',
      loomyVersion: () => '2.0.2',
      resolveAccounts: async () => accounts,
      poolEnabled: () => true,
      maxConcurrentPerAccount: () => 1,
      upstream,
    })
    try {
      await shim.ready
      const url = `${shim.baseUrl()}/v1/chat/completions`
      const body = JSON.stringify({ model: 'spark-x2.6', messages: [{ role: 'user', content: 'hi' }] })
      const send = (): Promise<Response> => fetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${shim.token()}` },
        body,
      })
      const [r1, r2, r3] = await Promise.all([send(), send(), send()])
      expect(r1.status).toBe(200)
      expect(r2.status).toBe(200)
      expect(r3.status).toBe(200)
      expect(maxObserved).toBe(1)
    } finally {
      await shim.close()
    }
  })
})
