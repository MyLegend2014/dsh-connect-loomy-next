/**
 * Loomy credentials: the plugin's own account store plus read-only discovery of
 * PLAINTEXT desktop sign-in files.
 *
 * HARD SECURITY RULE: nothing in this module (or anywhere in the plugin's Host
 * runtime) ever invokes macOS `security`, Keychain, or Electron `safeStorage`.
 * Reading `Loomy Safe Storage` from an unsigned/DSH process triggers the system
 * keychain password prompt on every boot — that is an explicit non-goal here.
 * Newer macOS Loomy builds keep the model token encrypted in `session.enc`; for
 * those, the user either pastes the session in the settings card, or runs
 * `scripts/import-local-session.mjs` by hand in a terminal (an explicit,
 * one-off user action) to copy it into this store.
 */
import { randomBytes } from 'node:crypto'
import { mkdir, readFile, rename, stat, writeFile, chmod } from 'node:fs/promises'
import { dirname } from 'node:path'
import {
  accountsFilePath,
  authSessionCandidates,
  localStorageLevelDbCandidates,
} from './paths.ts'
import { extractLevelDbRecords, readLevelDbTexts } from './leveldb.ts'

export interface LoomyCredential {
  session: string
  userId?: string
  phone?: string
  nickname?: string
}

export interface StoredAccount {
  id: string
  name?: string
  phone?: string
  userId?: string
  session: string
  createdAt: number
  disabled?: boolean
}

interface AccountsDocument {
  version: 1
  accounts: StoredAccount[]
}

export interface ResolvedAccount {
  id: string
  label: string
  source: 'store' | 'desktop'
  disabled: boolean
  credential: LoomyCredential
}

export function maskPhone(value?: string): string | undefined {
  if (value === undefined) return undefined
  const text = value.trim()
  if (text === '') return undefined
  if (text.includes('*')) return text
  if (/^\d{11}$/u.test(text)) return `${text.slice(0, 3)}****${text.slice(7)}`
  if (text.length <= 4) return '****'
  return `${text.slice(0, 3)}****${text.slice(-2)}`
}

export function maskSession(session: string): string {
  if (session.length <= 8) return '****'
  return `${session.slice(0, 4)}****${session.slice(-4)}`
}

function isValidSessionShape(session: string): boolean {
  return session.length >= 16 && session.length <= 4096 && !/\s/u.test(session)
}

/**
 * Accept a bare session, `Bearer <s>`, `token: <s>`, a callback URL with
 * `?session=` / `?token=`, or JSON (`{"session":...}`, `{"value":{"session":...}}`,
 * or the desktop `{"session":...,"phone":...}` document).
 */
export function extractSessionInput(raw: string): string {
  const input = raw.trim()
  if (input === '') throw new Error('请输入 Loomy session 会话串')

  const fromObject = (obj: unknown): string | undefined => {
    if (typeof obj !== 'object' || obj === null || Array.isArray(obj)) return undefined
    const rec = obj as Record<string, unknown>
    if (typeof rec.session === 'string' && rec.session.trim() !== '') return rec.session.trim()
    if (rec.value !== undefined) return fromObject(rec.value)
    if (rec.data !== undefined) return fromObject(rec.data)
    return undefined
  }

  if (input.startsWith('{')) {
    try {
      const session = fromObject(JSON.parse(input))
      if (session !== undefined) {
        if (!isValidSessionShape(session)) throw new Error('JSON 中的 session 字段不是有效会话串')
        return session
      }
    } catch (err) {
      if (err instanceof Error && err.message.startsWith('JSON 中')) throw err
    }
  }

  try {
    const url = new URL(input)
    const fromUrl = url.searchParams.get('session') ?? url.searchParams.get('token')
    if (fromUrl !== null && fromUrl.trim() !== '') {
      if (!isValidSessionShape(fromUrl.trim())) throw new Error('链接中的 session 参数不是有效会话串')
      return fromUrl.trim()
    }
  } catch (err) {
    if (err instanceof Error && err.message.includes('链接中')) throw err
  }

  const stripped = input
    .replace(/^Bearer\s+/iu, '')
    .replace(/^token\s*:\s*/iu, '')
    .replace(/^['"]|['"]$/gu, '')
    .trim()
  if (!isValidSessionShape(stripped)) {
    throw new Error('会话串格式不正确（需要至少 16 位、不含空白的 Loomy session）')
  }
  return stripped
}

export function parseAuthSessionDocument(text: string): LoomyCredential | undefined {
  try {
    const parsed: unknown = JSON.parse(text)
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return undefined
    const rec = parsed as Record<string, unknown>
    const session = typeof rec.session === 'string' ? rec.session.trim() : ''
    if (!isValidSessionShape(session)) return undefined
    const phone = typeof rec.phone === 'string' && rec.phone.trim() !== '' ? rec.phone.trim() : undefined
    const userId = typeof rec.userid === 'string' ? rec.userid.trim() : typeof rec.userId === 'string' ? rec.userId.trim() : undefined
    return {
      session,
      ...(phone === undefined ? {} : { phone }),
      ...(userId === undefined || userId === '' ? {} : { userId }),
    }
  } catch {
    return undefined
  }
}

function parseLocalStorageRecord(raw: string): LoomyCredential | undefined {
  try {
    const parsed: unknown = JSON.parse(raw)
    if (typeof parsed !== 'object' || parsed === null) return undefined
    const rec = parsed as Record<string, unknown>
    const session = typeof rec.session === 'string' ? rec.session.trim() : ''
    if (!isValidSessionShape(session)) return undefined
    const phone = typeof rec.phone === 'string' && rec.phone.trim() !== '' ? rec.phone.trim() : undefined
    const maskedPhone = typeof rec.maskedPhone === 'string' && rec.maskedPhone.trim() !== '' ? rec.maskedPhone.trim() : undefined
    const userId = typeof rec.userId === 'string' ? rec.userId.trim() : typeof rec.userid === 'string' ? rec.userid.trim() : undefined
    return {
      session,
      ...(maskedPhone !== undefined ? { phone: maskedPhone } : phone !== undefined ? { phone } : {}),
      ...(userId === undefined || userId === '' ? {} : { userId }),
    }
  } catch {
    return undefined
  }
}

export const LOOMY_LOCAL_STORAGE_SESSION_KEY = 'loomy-auth-session'

export async function readDesktopPlaintextFromLevelDb(dirs?: readonly string[]): Promise<LoomyCredential | undefined> {
  const best: Array<{ credential: LoomyCredential; time: number }> = []
  for (const dir of dirs ?? localStorageLevelDbCandidates()) {
    try {
      for (const text of await readLevelDbTexts(dir)) {
        for (const raw of extractLevelDbRecords(text, LOOMY_LOCAL_STORAGE_SESSION_KEY)) {
          const credential = parseLocalStorageRecord(raw)
          if (credential !== undefined) {
            let time = -Infinity
            try {
              const parsed = JSON.parse(raw) as { loggedInAt?: string }
              if (typeof parsed.loggedInAt === 'string') time = Date.parse(parsed.loggedInAt)
            } catch { /* keep -Infinity */ }
            best.push({ credential, time: Number.isNaN(time) ? -Infinity : time })
          }
        }
      }
    } catch { /* directory missing or unreadable */ }
  }
  best.sort((a, b) => a.time - b.time)
  return best.at(-1)?.credential
}

export async function readDesktopPlaintext(
  override?: string,
): Promise<{ credential: LoomyCredential; path: string } | undefined> {
  for (const path of authSessionCandidates(override)) {
    try {
      const info = await stat(path)
      if (!info.isFile()) continue
      const text = await readFile(path, 'utf8')
      const credential = parseAuthSessionDocument(text)
      if (credential !== undefined) return { credential, path }
    } catch { /* try next */ }
  }
  if (override?.trim()) return undefined
  const fromStorage = await readDesktopPlaintextFromLevelDb()
  if (fromStorage !== undefined) return { credential: fromStorage, path: 'localStorage:loomy-auth-session' }
  return undefined
}

async function writeFileAtomic0600(path: string, content: string): Promise<void> {
  await mkdir(dirname(path), { recursive: true, mode: 0o700 })
  const tmp = `${path}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`
  await writeFile(tmp, content, { encoding: 'utf8', mode: 0o600 })
  await chmod(tmp, 0o600)
  await rename(tmp, path)
  await chmod(path, 0o600).catch(() => {})
}

export interface AccountStoreOptions {
  filePath?: string
  now?: () => number
}

export class AccountStore {
  private readonly path: string
  private readonly now: () => number
  private cache: AccountsDocument | undefined
  private cacheMtime = -1
  private writeChain: Promise<unknown> = Promise.resolve()

  constructor(options: AccountStoreOptions = {}) {
    this.path = options.filePath ?? accountsFilePath()
    this.now = options.now ?? (() => Date.now())
  }

  get file(): string { return this.path }

  async read(): Promise<AccountsDocument> {
    try {
      const st = await stat(this.path)
      if (this.cache !== undefined && st.mtimeMs === this.cacheMtime) return structuredClone(this.cache)
      const raw = await readFile(this.path, 'utf8')
      const parsed: unknown = JSON.parse(raw)
      const doc = normalizeDocument(parsed)
      this.cache = doc
      this.cacheMtime = st.mtimeMs
      return structuredClone(doc)
    } catch {
      return { version: 1, accounts: [] }
    }
  }

  private enqueue<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.writeChain.then(fn, fn)
    this.writeChain = next.then(() => undefined, () => undefined)
    return next
  }

  private async persist(doc: AccountsDocument): Promise<void> {
    await writeFileAtomic0600(this.path, `${JSON.stringify(doc, null, 2)}\n`)
    const st = await stat(this.path)
    this.cache = structuredClone(doc)
    this.cacheMtime = st.mtimeMs
  }

  async add(input: { session: string; name?: string; phone?: string; userId?: string }): Promise<{ account: StoredAccount; replaced: boolean }> {
    const session = extractSessionInput(input.session)
    return this.enqueue(async () => {
      const doc = await this.read()
      const existing = doc.accounts.find(a => a.session === session)
      if (existing !== undefined) {
        const next: StoredAccount = {
          ...existing,
          ...input.name?.trim() ? { name: input.name.trim() } : {},
          ...input.phone !== undefined ? { phone: input.phone } : {},
          ...input.userId !== undefined ? { userId: input.userId } : {},
        }
        doc.accounts = doc.accounts.map(a => a.id === existing.id ? next : a)
        await this.persist(doc)
        return { account: next, replaced: true }
      }
      const id = `acc-${randomBytes(6).toString('hex')}`
      const account: StoredAccount = {
        id,
        ...input.name?.trim() ? { name: input.name.trim() } : {},
        ...input.phone !== undefined ? { phone: input.phone } : {},
        ...input.userId !== undefined ? { userId: input.userId } : {},
        session,
        createdAt: this.now(),
      }
      doc.accounts.push(account)
      await this.persist(doc)
      return { account, replaced: false }
    })
  }

  async remove(id: string): Promise<boolean> {
    return this.enqueue(async () => {
      const doc = await this.read()
      const before = doc.accounts.length
      doc.accounts = doc.accounts.filter(a => a.id !== id)
      if (doc.accounts.length === before) return false
      await this.persist(doc)
      return true
    })
  }

  async setDisabled(id: string, disabled: boolean): Promise<boolean> {
    return this.enqueue(async () => {
      const doc = await this.read()
      let found = false
      doc.accounts = doc.accounts.map((a) => {
        if (a.id !== id) return a
        found = true
        return { ...a, disabled }
      })
      if (found) await this.persist(doc)
      return found
    })
  }

  /** Move one account to the front (first enabled account serves requests first). */
  async prefer(id: string): Promise<boolean> {
    return this.enqueue(async () => {
      const doc = await this.read()
      const index = doc.accounts.findIndex(a => a.id === id)
      if (index < 0) return false
      if (index !== 0) {
        const [account] = doc.accounts.splice(index, 1)
        if (account !== undefined) doc.accounts.unshift(account)
        await this.persist(doc)
      }
      return true
    })
  }

  async rename(id: string, name: string): Promise<boolean> {
    return this.enqueue(async () => {
      const doc = await this.read()
      let found = false
      doc.accounts = doc.accounts.map((a) => {
        if (a.id !== id) return a
        found = true
        return { ...a, ...(name.trim() !== '' ? { name: name.trim() } : {}) }
      })
      if (found) await this.persist(doc)
      return found
    })
  }
}

function normalizeDocument(value: unknown): AccountsDocument {
  if (typeof value !== 'object' || value === null) return { version: 1, accounts: [] }
  const raw = (value as Record<string, unknown>).accounts
  if (!Array.isArray(raw)) return { version: 1, accounts: [] }
  const accounts: StoredAccount[] = []
  const seen = new Set<string>()
  for (const entry of raw) {
    if (typeof entry !== 'object' || entry === null) continue
    const rec = entry as Record<string, unknown>
    const session = typeof rec.session === 'string' ? rec.session.trim() : ''
    if (!isValidSessionShape(session) || seen.has(session)) continue
    seen.add(session)
    accounts.push({
      id: typeof rec.id === 'string' && rec.id !== '' ? rec.id : `acc-${randomBytes(4).toString('hex')}`,
      ...(typeof rec.name === 'string' && rec.name.trim() !== '' ? { name: rec.name.trim() } : {}),
      ...(typeof rec.phone === 'string' && rec.phone !== '' ? { phone: rec.phone } : {}),
      ...(typeof rec.userId === 'string' && rec.userId !== '' ? { userId: rec.userId } : {}),
      session,
      createdAt: typeof rec.createdAt === 'number' && Number.isFinite(rec.createdAt) ? rec.createdAt : 0,
      ...(rec.disabled === true ? { disabled: true } : {}),
    })
  }
  return { version: 1, accounts }
}

export function accountLabel(credential: LoomyCredential, fallbackName?: string): string {
  const masked = maskPhone(credential.phone)
  if (fallbackName !== undefined && fallbackName !== '') {
    return masked !== undefined ? `${fallbackName}（${masked}）` : fallbackName
  }
  if (masked !== undefined) return masked
  return `Loomy 账号 ${maskSession(credential.session)}`
}
