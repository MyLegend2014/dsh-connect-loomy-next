/**
 * Per-account concurrency gate for Loomy upstream chat calls.
 *
 * Loomy's gateway enforces a per-account concurrency ceiling (observed around
 * 5 simultaneous chat requests) and answers HTTP 429 `模型服务当前繁忙，请稍候`
 * with no Retry-After. DSH can issue multiple concurrent requests (parallel
 * tool calls, subagents, multiple sessions). This gate keeps at most
 * `limit` in-flight upstream requests per account and queues the rest FIFO.
 */
export interface ConcurrencyGateStats {
  accountId: string
  active: number
  queued: number
  limit: number
}

interface Waiter {
  resolve: (release: () => void) => void
  reject: (error: Error) => void
  signal?: AbortSignal
  onAbort?: (() => void) | undefined
}

interface AccountState {
  active: number
  queue: Waiter[]
}

export function abortError(): Error {
  const error = new Error('Aborted while waiting for a Loomy concurrency slot')
  error.name = 'AbortError'
  return error
}

export class AccountConcurrencyGate {
  private readonly states = new Map<string, AccountState>()
  private readonly limit: number | (() => number)

  constructor(limit: number | (() => number)) {
    this.limit = limit
  }

  /** Current effective limit (always a positive integer). */
  currentLimit(): number {
    const raw = typeof this.limit === 'function' ? this.limit() : this.limit
    if (!Number.isFinite(raw)) return 1
    return Math.max(1, Math.trunc(raw))
  }

  private state(accountId: string): AccountState {
    let st = this.states.get(accountId)
    if (st === undefined) {
      st = { active: 0, queue: [] }
      this.states.set(accountId, st)
    }
    return st
  }

  active(accountId: string): number {
    return this.states.get(accountId)?.active ?? 0
  }

  queued(accountId: string): number {
    return this.states.get(accountId)?.queue.length ?? 0
  }

  stats(): ConcurrencyGateStats[] {
    const out: ConcurrencyGateStats[] = []
    for (const [accountId, st] of this.states) {
      out.push({ accountId, active: st.active, queued: st.queue.length, limit: this.currentLimit() })
    }
    return out
  }

  /**
   * Wait for a slot on `accountId`. Resolves to an idempotent release function.
   * If `signal` aborts while queued, the promise rejects with an AbortError and
   * the waiter is removed from the queue.
   */
  acquire(accountId: string, signal?: AbortSignal): Promise<() => void> {
    if (signal?.aborted) return Promise.reject(abortError())
    const st = this.state(accountId)
    if (st.active < this.currentLimit()) {
      st.active += 1
      return Promise.resolve(this.makeRelease(st))
    }
    return new Promise<() => void>((resolve, reject) => {
      const waiter: Waiter = { resolve, reject }
      if (signal !== undefined) {
        waiter.signal = signal
        waiter.onAbort = () => {
          const index = st.queue.indexOf(waiter)
          if (index >= 0) st.queue.splice(index, 1)
          waiter.onAbort = undefined
          reject(abortError())
        }
        signal.addEventListener('abort', waiter.onAbort, { once: true })
      }
      st.queue.push(waiter)
    })
  }

  private makeRelease(st: AccountState): () => void {
    let released = false
    return () => {
      if (released) return
      released = true
      st.active = Math.max(0, st.active - 1)
      this.pump(st)
    }
  }

  private pump(st: AccountState): void {
    const limit = this.currentLimit()
    while (st.active < limit && st.queue.length > 0) {
      const waiter = st.queue.shift()
      if (waiter === undefined) break
      if (waiter.signal?.aborted === true) {
        if (waiter.onAbort !== undefined) waiter.signal.removeEventListener('abort', waiter.onAbort)
        waiter.reject(abortError())
        continue
      }
      if (waiter.signal !== undefined && waiter.onAbort !== undefined) {
        waiter.signal.removeEventListener('abort', waiter.onAbort)
      }
      st.active += 1
      waiter.resolve(this.makeRelease(st))
    }
  }
}
