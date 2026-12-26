/**
 * Minimal read-only reader for Chromium LevelDB `localStorage` logs.
 * Adapted from MIT-licensed `dsh-loomy-connect` (see THIRD_PARTY_NOTICES.md).
 */
import { readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'

export function readJsonObject(text: string, start: number): string | undefined {
  if (text[start] !== '{') return undefined
  let depth = 0
  let inString = false
  let escaped = false
  for (let i = start; i < text.length; i += 1) {
    const ch = text[i]
    if (ch === undefined) break
    if (inString) {
      if (escaped) escaped = false
      else if (ch === '\\') escaped = true
      else if (ch === '"') inString = false
      continue
    }
    if (ch === '"') inString = true
    else if (ch === '{') depth += 1
    else if (ch === '}') {
      depth -= 1
      if (depth === 0) return text.slice(start, i + 1)
      if (depth < 0) return undefined
    }
  }
  return undefined
}

export function extractLevelDbRecords(text: string, key: string): string[] {
  const found: string[] = []
  let index = text.indexOf(key)
  while (index !== -1) {
    const brace = text.indexOf('{', index + key.length)
    if (brace !== -1) {
      const raw = readJsonObject(text, brace)
      if (raw !== undefined) found.push(raw)
    }
    index = text.indexOf(key, index + key.length)
  }
  return found
}

export async function readLevelDbTexts(dir: string): Promise<string[]> {
  const names = (await readdir(dir))
    .filter(name => name.endsWith('.log') || name.endsWith('.ldb'))
    .sort()
  const texts: string[] = []
  for (const name of names) texts.push(await readFile(join(dir, name), 'latin1'))
  return texts
}
