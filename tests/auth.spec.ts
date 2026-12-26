import { readFile, stat } from 'node:fs/promises'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { AccountStore, extractSessionInput, maskPhone, parseAuthSessionDocument } from '../src/auth.ts'

const SESSION_A = '0123456789abcdef0123456789abcdef'
const SESSION_B = 'fedcba9876543210fedcba9876543210'

describe('extractSessionInput', () => {
  it('accepts bare session, Bearer, token:, JSON and URL forms', () => {
    expect(extractSessionInput(SESSION_A)).toBe(SESSION_A)
    expect(extractSessionInput(`Bearer ${SESSION_A}`)).toBe(SESSION_A)
    expect(extractSessionInput(`token: ${SESSION_A}`)).toBe(SESSION_A)
    expect(extractSessionInput(`"${SESSION_A}"`)).toBe(SESSION_A)
    expect(extractSessionInput(JSON.stringify({ session: SESSION_A, phone: '138****0000' }))).toBe(SESSION_A)
    expect(extractSessionInput(JSON.stringify({ value: { session: SESSION_A } }))).toBe(SESSION_A)
    expect(extractSessionInput(`http://127.0.0.1:8080/callback?session=${SESSION_A}`)).toBe(SESSION_A)
  })

  it('rejects empty or malformed session values', () => {
    expect(() => extractSessionInput('')).toThrow()
    expect(() => extractSessionInput('short')).toThrow()
    expect(() => extractSessionInput('has spaces inside session value 1234')).toThrow()
  })
})

describe('AccountStore', () => {
  let dir: string
  let file: string
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'loomy-next-auth-'))
    file = join(dir, 'nested', 'accounts.json')
  })
  afterEach(async () => { await rm(dir, { recursive: true, force: true }) })

  it('adds, dedupes, disables, renames and removes accounts with 0600 permissions', async () => {
    const store = new AccountStore({ filePath: file })
    const a = await store.add({ session: SESSION_A, name: '主号' })
    expect(a.replaced).toBe(false)
    const info = await stat(file)
    expect(info.mode & 0o777).toBe(0o600)

    const dup = await store.add({ session: SESSION_A, name: '改名主号' })
    expect(dup.replaced).toBe(true)
    expect((await store.read()).accounts).toHaveLength(1)

    await store.add({ session: SESSION_B, phone: '13812340000' })
    expect(await store.setDisabled(a.account.id, true)).toBe(true)
    let doc = await store.read()
    expect(doc.accounts.find(x => x.id === a.account.id)?.disabled).toBe(true)

    expect(await store.rename(a.account.id, '工作号')).toBe(true)
    doc = await store.read()
    expect(doc.accounts.find(x => x.id === a.account.id)?.name).toBe('工作号')

    expect(await store.remove(a.account.id)).toBe(true)
    doc = await store.read()
    expect(doc.accounts).toHaveLength(1)
    expect(await store.remove('missing-id')).toBe(false)
  })
})

describe('desktop plaintext parser & masking', () => {
  it('parses auth-session.json shape and masks phone', () => {
    const cred = parseAuthSessionDocument(JSON.stringify({ session: SESSION_A, userid: '12345', phone: '13812340000' }))
    expect(cred?.session).toBe(SESSION_A)
    expect(cred?.userId).toBe('12345')
    expect(maskPhone(cred?.phone)).toBe('138****0000')
    expect(parseAuthSessionDocument('{"encrypted":true,"data":"xxx"}')).toBeUndefined()
  })
})

describe('keychain safety guard (no runtime keychain prompts)', () => {
  it('never touches security CLI, Keychain or session.enc in src host runtime', async () => {
    for (const fileName of ['index.ts', 'auth.ts', 'upstream.ts', 'shim.ts', 'web-status.ts', 'catalog.ts', 'paths.ts']) {
      const raw = await readFile(join(import.meta.dirname, '..', 'src', fileName), 'utf8')
      const text = raw.replace(/\/\*[\s\S]*?\*\//gu, '').replace(/\/\/.*$/gmu, '')
      expect(text).not.toContain('find-generic-password')
      expect(text).not.toContain('Loomy Safe Storage')
      expect(text).not.toContain('session.enc')
      expect(text).not.toContain('safeStorage')
    }
  })
})
