import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

export const STORAGE_DIR_NAME = 'dsh-connect-loomy-next'
export const ACCOUNTS_FILENAME = 'accounts.json'
export const AUTH_SESSION_FILENAME = 'auth-session.json'

export function resolveDshHome(env: Record<string, string | undefined> = process.env): string {
  const override = env.DSH_HOME
  return override !== undefined && override.trim() !== '' ? override : join(homedir(), '.dsh')
}

export function pluginStorageDir(env: Record<string, string | undefined> = process.env): string {
  return join(resolveDshHome(env), 'storages', STORAGE_DIR_NAME)
}

export function accountsFilePath(env: Record<string, string | undefined> = process.env): string {
  return join(pluginStorageDir(env), ACCOUNTS_FILENAME)
}

/** Candidate plaintext `auth-session.json` paths written by older/other Loomy builds. */
export function authSessionCandidates(
  override?: string,
  env: Record<string, string | undefined> = process.env,
): string[] {
  const pinned = override?.trim() || env.LOOMY_AUTH_SESSION_FILE?.trim()
  if (pinned) return [pinned]
  const home = homedir()
  const out: string[] = [
    join(home, 'Library', 'Application Support', 'loomy', AUTH_SESSION_FILENAME),
    join(home, 'Library', 'Application Support', 'Loomy', AUTH_SESSION_FILENAME),
    join(home, '.loomy', AUTH_SESSION_FILENAME),
    join(home, '.config', 'loomy', AUTH_SESSION_FILENAME),
  ]
  const appData = env.APPDATA || (process.platform === 'win32' ? join(home, 'AppData', 'Roaming') : undefined)
  if (appData !== undefined) {
    for (const dir of ['loomy', 'Loomy', 'iFlytek/loomy', 'iFlytek/Loomy', '讯飞办公助手', 'iflytek-loomy']) {
      out.push(join(appData, ...dir.split('/'), AUTH_SESSION_FILENAME))
    }
  }
  const localAppData = env.LOCALAPPDATA || (process.platform === 'win32' ? join(home, 'AppData', 'Local') : undefined)
  if (localAppData !== undefined) {
    for (const dir of ['loomy', 'Loomy']) {
      out.push(join(localAppData, dir, AUTH_SESSION_FILENAME))
    }
  }
  return [...new Set(out)].filter(path => existsSync(path))
}

/** Electron localStorage LevelDB directories that may hold a plaintext session. */
export function localStorageLevelDbCandidates(
  env: Record<string, string | undefined> = process.env,
): string[] {
  const home = homedir()
  const candidates: string[] = [
    join(home, 'Library', 'Application Support', 'loomy', 'Local Storage', 'leveldb'),
    join(home, 'Library', 'Application Support', 'Loomy', 'Local Storage', 'leveldb'),
    join(home, '.loomy', 'Local Storage', 'leveldb'),
  ]
  const appData = env.APPDATA || (process.platform === 'win32' ? join(home, 'AppData', 'Roaming') : undefined)
  if (appData !== undefined) candidates.push(join(appData, 'loomy', 'Local Storage', 'leveldb'))
  return candidates.filter(path => existsSync(path))
}

/** Local plaintext model catalog cache written by Loomy (no secrets inside). */
export function localModelCacheCandidates(env: Record<string, string | undefined> = process.env): string[] {
  const home = homedir()
  const candidates = [
    join(home, '.loomy', 'cache', 'official-models', 'models.json'),
    env.APPDATA !== undefined ? join(env.APPDATA, 'loomy', 'cache', 'official-models', 'models.json') : '',
  ].filter(p => p !== '')
  return candidates.filter(path => existsSync(path))
}
