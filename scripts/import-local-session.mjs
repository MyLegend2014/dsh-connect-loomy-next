#!/usr/bin/env node
/**
 * Optional MANUAL helper: import the Loomy desktop client's session into the
 * plugin's own account store (`~/.dsh/storages/dsh-connect-loomy-next/accounts.json`).
 *
 * SECURITY NOTE: the plugin's Host runtime NEVER runs this script automatically.
 * Only when you run it yourself in a terminal does it read the macOS Keychain
 * entry `Loomy Safe Storage` (which may trigger ONE macOS password prompt).
 * After import, DSH reads only the plugin's 0600-protected `accounts.json`.
 *
 * Usage:
 *   node scripts/import-local-session.mjs --yes
 *   node scripts/import-local-session.mjs --yes --from-file /path/to/auth-session.json
 *   node scripts/import-local-session.mjs --yes --check
 */
import { chmod, mkdir, readFile, rename, stat, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { createDecipheriv, pbkdf2Sync, randomBytes } from 'node:crypto'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { createInterface } from 'node:readline/promises'
import process from 'node:process'

function argValue(flag) {
  const i = process.argv.indexOf(flag)
  return i !== -1 ? process.argv[i + 1] : undefined
}

const assumeYes = process.argv.includes('--yes') || process.argv.includes('-y')
const checkOnly = process.argv.includes('--check')
const fromFile = argValue('--from-file')
const dshHome = argValue('--dsh-home') || process.env.DSH_HOME || join(homedir(), '.dsh')
const accountsPath = join(dshHome, 'storages', 'dsh-connect-loomy-next', 'accounts.json')

function mask(s) {
  return s.length > 8 ? `${s.slice(0, 4)}****${s.slice(-4)}` : '****'
}

async function readMacEncryptedCredential() {
  const base = process.env.LOOMY_MAC_USERDATA || join(homedir(), '.loomy')
  const encPath = join(base, 'cache', 'official-models', 'session.enc')
  if (!existsSync(encPath)) throw new Error(`找不到 Loomy 客户端加密凭据：${encPath}`)
  const raw = await readFile(encPath)
  if (raw.subarray(0, 3).toString('ascii') !== 'v10') throw new Error('session.enc 文件格式不是 Chromium v10 加密格式')
  const password = execFileSync('security', [
    'find-generic-password', '-s', 'Loomy Safe Storage', '-a', 'Loomy Key', '-w',
  ], { encoding: 'utf8', timeout: 15_000 }).trim()
  const key = pbkdf2Sync(password, 'saltysalt', 1003, 16, 'sha1')
  const decipher = createDecipheriv('aes-128-cbc', key, Buffer.alloc(16, 0x20))
  let plain = Buffer.concat([decipher.update(raw.subarray(3)), decipher.final()])
  const pad = plain[plain.length - 1]
  if (pad >= 1 && pad <= 16 && plain.subarray(-pad).equals(Buffer.alloc(pad, pad))) {
    plain = plain.subarray(0, -pad)
  }
  const obj = JSON.parse(plain.toString('utf8'))
  const value = obj?.value ?? obj
  if (typeof value?.session !== 'string' || value.session.length < 16) throw new Error('解密结果中缺少 session')
  let phone
  try {
    const profile = JSON.parse(await readFile(join(base, 'Cache', 'auth', 'profile.json'), 'utf8'))
    phone = profile?.identity?.maskedPhone
  } catch { /* optional */ }
  return { session: value.session, phone, userId: typeof value.userId === 'string' ? value.userId : undefined }
}

async function readFromPlainFile(path) {
  const parsed = JSON.parse(await readFile(path, 'utf8'))
  if (typeof parsed.session !== 'string') throw new Error(`${path} 中缺少 session 字段`)
  return { session: parsed.session, phone: parsed.phone, userId: parsed.userid }
}

async function verify(session) {
  const base = 'https://loomyad.xunfei.cn/api/v1'
  const res = await fetch(`${base}/desktop/models`, {
    headers: { Authorization: `Bearer ${session}`, accept: 'application/json' },
    signal: AbortSignal.timeout(15_000),
  })
  if (!res.ok) return { ok: false, error: `HTTP ${res.status}` }
  const json = await res.json().catch(() => undefined)
  const count = Array.isArray(json?.data) ? json.data.length : 0
  return count > 0 ? { ok: true, models: count } : { ok: false, error: '上游未返回模型（session 可能已过期）' }
}

async function main() {
  if (!assumeYes && process.stdin.isTTY) {
    console.log('本脚本将读取 Loomy 桌面客户端的本地登录态，并写入本插件独立账号库（0600 权限）。')
    if (!fromFile && process.platform === 'darwin') {
      console.log('注意：macOS 会弹一次「访问钥匙串 Loomy Safe Storage」授权框，这是手动导入的正常行为；导入后插件日常运行不再读取钥匙串。')
    }
    const rl = createInterface({ input: process.stdin, output: process.stdout })
    const answer = (await rl.question('继续？[y/N] ')).trim().toLowerCase()
    rl.close()
    if (answer !== 'y' && answer !== 'yes') {
      console.log('已取消。')
      return
    }
  } else if (!assumeYes) {
    throw new Error('非交互环境下请加 --yes 确认执行')
  }

  const cred = fromFile ? await readFromPlainFile(fromFile) : await readMacEncryptedCredential()
  const v = await verify(cred.session)
  if (!v.ok) {
    throw new Error(`提取到的 session 验证失败：${v.error}。请在 Loomy 客户端里重新登录后再试。`)
  }
  console.log(`验证通过：${mask(cred.session)}${cred.phone ? ` · 账号 ${cred.phone}` : ''} · 可用模型 ${v.models} 个`)

  if (checkOnly) {
    console.log('--check 模式：未写入文件。')
    return
  }

  let doc = { version: 1, accounts: [] }
  try { doc = JSON.parse(await readFile(accountsPath, 'utf8')) } catch { /* new file */ }
  if (!Array.isArray(doc.accounts)) doc.accounts = []

  const existing = doc.accounts.find(a => a.session === cred.session)
  if (existing) {
    existing.disabled = false
    if (cred.phone) existing.phone = cred.phone
    console.log('该 session 已在账号库中，已启用并更新资料。')
  } else {
    doc.accounts.push({
      id: `acc-${randomBytes(6).toString('hex')}`,
      name: cred.phone ? `Loomy 桌面端 (${cred.phone})` : 'Loomy 桌面端',
      ...(cred.phone ? { phone: cred.phone } : {}),
      ...(cred.userId ? { userId: cred.userId } : {}),
      session: cred.session,
      createdAt: Date.now(),
    })
  }

  await mkdir(dirname(accountsPath), { recursive: true, mode: 0o700 })
  const tmp = `${accountsPath}.${randomBytes(4).toString('hex')}.tmp`
  await writeFile(tmp, `${JSON.stringify({ version: 1, accounts: doc.accounts }, null, 2)}\n`, { mode: 0o600 })
  await rename(tmp, accountsPath)
  await chmod(accountsPath, 0o600)
  console.log(`已写入账号库：${accountsPath}`)
  console.log('回到 DSH 的「设置 → DSH Connect Loomy Next」点击「刷新」即可看到账号与积分。')
}

main().catch((err) => {
  console.error(`导入失败：${err.message}`)
  process.exitCode = 1
})
