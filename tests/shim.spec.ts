import { afterEach, describe, expect, it } from 'vitest'
import { createLoomyShim, prepareLoomyChatBody } from '../src/shim.ts'
import { LoomyCatalog } from '../src/catalog.ts'
import { LoomyUpstreamClient, LoomyUpstreamError } from '../src/upstream.ts'
import type { ResolvedAccount } from '../src/auth.ts'

const accounts: ResolvedAccount[] = [
  { id: 'bad', label: '坏号', source: 'store', disabled: false, credential: { session: 'dead-session-0123456789abcdef' } },
  { id: 'good', label: '好号', source: 'store', disabled: false, credential: { session: 'good-session-0123456789abcdef' } },
]

function sseBody(text: string): ReadableStream<Uint8Array> {
  return new ReadableStream({
    start(controller) {
      controller.enqueue(new TextEncoder().encode(text))
      controller.close()
    },
  })
}

describe('prepareLoomyChatBody', () => {
  it('normalizes developer role, stream flags and reasoning field', () => {
    const catalog = new LoomyCatalog()
    const out = JSON.parse(prepareLoomyChatBody(JSON.stringify({
      model: 'spark-x2.6',
      reasoningEffort: 'low',
      messages: [{ role: 'developer', content: 'be brief' }, { role: 'user', content: 'hi' }],
    }), catalog))
    expect(out.stream).toBe(true)
    expect(out.stream_options.include_usage).toBe(true)
    expect(out.reasoning_effort).toBe('low')
    expect(out.reasoningEffort).toBeUndefined()
    expect(out.messages[0].role).toBe('system')
  })
})

describe('loopback gateway with pool failover and SSE finish guard', () => {
  let shim: ReturnType<typeof createLoomyShim> | undefined
  afterEach(async () => { await shim?.close() })

  it('rejects unauthorized callers and fails over from dead account to healthy account', async () => {
    const upstream = new LoomyUpstreamClient({
      fetchImpl: (async (_url: string | URL | Request, init?: RequestInit) => {
        const auth = (init?.headers as Record<string, string>).authorization
        if (auth === `Bearer ${accounts[0]!.credential.session}`) {
          return new Response(JSON.stringify({ code: '100002', desc: '登录已失效，请重新登录' }), { status: 200, headers: { 'content-type': 'application/json' } })
        }
        // Stream deliberately WITHOUT finish_reason to exercise the guard.
        return new Response(sseBody('data: {"id":"c1","object":"chat.completion.chunk","created":1700000000,"model":"spark-x2.6","choices":[{"index":0,"delta":{"content":"OK"}}]}\n\ndata: [DONE]\n\n'), { status: 200, headers: { 'content-type': 'text/event-stream' } })
      }) as unknown as typeof fetch,
    })

    shim = createLoomyShim({
      catalog: new LoomyCatalog(),
      baseURL: () => 'https://loomyad.xunfei.cn/api/v1',
      loomyVersion: () => '2.0.2',
      resolveAccounts: async () => accounts,
      poolEnabled: () => true,
      upstream,
    })
    await shim.ready

    const url = `${shim.baseUrl()}/v1/chat/completions`
    const body = JSON.stringify({ model: 'spark-x2.6', messages: [{ role: 'user', content: 'hi' }] })

    const unauth = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body })
    expect(unauth.status).toBe(401)

    const res = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${shim.token()}` }, body })
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toContain('text/event-stream')
    const text = await res.text()
    expect(text).toContain('"content":"OK"')
    expect(text).toContain('"finish_reason":"stop"')
    expect(text).toContain('data: [DONE]')
  })
})
