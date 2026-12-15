import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { mkdirSync, writeFileSync, renameSync, readFileSync, rmSync } from 'node:fs'
import { stripVTControlCharacters } from 'node:util'
export const home = homedir(),
  root = join(home, '.local/share/rex-council-next'),
  configPath = join(home, '.config/rex-council-next/config.json')
export const current = join(root, 'current.json')

export function read<T>(path: string): T {
  return JSON.parse(readFileSync(path, 'utf8'))
}

export function save(path: string, data: unknown) {
  mkdirSync(dirname(path), { mode: 0o700, recursive: true })
  const tmp = path + '.' + crypto.randomUUID()
  try {
    writeFileSync(tmp, typeof data === 'string' ? data : JSON.stringify(data, null, 2) + '\n', {
      mode: 0o600,
      flag: 'wx',
    })
    renameSync(tmp, path)
  } finally {
    rmSync(tmp, { force: true })
  }
}
export const clean = (s: string) =>
  stripVTControlCharacters(s)
    .replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f]/g, '')
    .trim()
export const message = (e: unknown) => clean(e instanceof Error ? e.message : String(e))

export type Config = {
  agents: string[]
  mode: 'direct' | 'send' | 'draft'
  models: Record<string, string>
  paths: Record<string, string>
}

export type Layout = {
  session: string
  window: string
  bar: string
  panes: Record<string, string>
  folder: string
  title: string
  cwd: string
  config: Config
  apps: Record<string, string>
  rex: string
}

export function currentUid() {
  if (!process.getuid) throw Error('需要 Unix 用户身份')
  return process.getuid()
}
