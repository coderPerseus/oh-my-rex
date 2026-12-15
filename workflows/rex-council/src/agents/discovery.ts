import { accessSync, constants, statSync, realpathSync, openSync, readSync, closeSync } from 'node:fs'
import { join, isAbsolute } from 'node:path'
import { execFile } from 'node:child_process'
import { home, clean, type Config } from '../storage'
import { discoveryLimits } from '../limits'
export const rexApp = '/Applications/Rex.app/Contents/Helpers/Rex Server.rex/Contents/MacOS/rex'

export function directories(cwd = process.cwd(), path = process.env.PATH || '') {
  const extra = [
    '.local/bin',
    '.bun/bin',
    '.opencode/bin',
    '.kimi-code/bin',
    '.local/share/fnm/aliases/default/bin',
    '.nvm/current/bin',
  ].map((directory) => join(home, directory))
  const dirs = new Set<string>()
  for (const directory of [
    ...path.split(':'),
    ...extra,
    '/opt/homebrew/bin',
    '/usr/local/bin',
    '/usr/bin',
    '/bin',
  ]) {
    if (!isAbsolute(directory) || directory.includes('\n')) continue
    try {
      const dir = realpathSync(directory)
      if (
        dir !== cwd &&
        dir !== process.cwd() &&
        (cwd === home ||
          !dir.startsWith(cwd + '/') ||
          extra.includes(directory) ||
          directory.startsWith('/usr/') ||
          directory.startsWith('/opt/'))
      )
        dirs.add(dir)
    } catch {}
  }
  return [...dirs]
}

export function findExecutables(name: string, override?: string, dirs = directories()) {
  const seen = new Set<string>(),
    result: string[] = []
  for (const candidate of override
    ? [override]
    : [...dirs.map((directory) => join(directory, name)), ...(name === 'rex' ? [rexApp] : [])]) {
    try {
      if (!isAbsolute(candidate) || !statSync(candidate).isFile()) continue
      accessSync(candidate, constants.X_OK)
      const real = realpathSync(candidate)
      if (!override && real.startsWith(process.cwd() + '/') && process.cwd() !== home) continue
      if (!seen.has(real)) {
        seen.add(real)
        result.push(candidate)
      }
    } catch {}
  }
  return result
}

export function resolveInterpreter(path: string, dirs = directories()) {
  const fd = openSync(path, 'r'),
    buf = Buffer.alloc(256)
  try {
    readSync(fd, buf, 0, 256, 0)
  } finally {
    closeSync(fd)
  }
  const first = buf.toString().split('\n')[0]
  const match = first.match(/^#!\s*(\S+)(?:\s+(?:-S\s+)?(\S+))?/)
  if (!match) return
  const name = match[1] === '/usr/bin/env' ? match[2] : match[1]
  if (!name) throw Error('缺少解释器 · ' + path)
  const exe = isAbsolute(name) ? findExecutables('', name)[0] : findExecutables(name, undefined, dirs)[0]
  if (!exe) throw Error('缺少解释器 ' + name + ' · ' + path)
  return exe
}

export function resolveApps(config: Config, cwd: string) {
  const dirs = directories(cwd),
    apps: Record<string, string> = {}
  for (const name of config.agents) {
    const paths = findExecutables(name, config.paths[name], dirs)
    if (!paths.length)
      throw Error(
        '未找到可执行入口 ' + name + ' ' + (config.paths[name] || '') + ' · council-next config 调整',
      )
    resolveInterpreter(paths[0], dirs)
    apps[name] = paths[0]
  }
  return apps
}

export function probeVersion(
  path: string,
  timeout = discoveryLimits.versionTimeoutMs,
  flag = '--version',
) {
  return new Promise<string>((done) =>
    execFile(
      path,
      [flag],
      {
        timeout,
        killSignal: 'SIGKILL',
        maxBuffer: discoveryLimits.versionBytes,
        cwd: home,
      },
      (error, stdout, stderr) => {
        if (error) return done(error.killed ? '超时或输出过长' : '探测失败 ' + error.code)
        done(
          clean(stdout || stderr)
            .split('\n')[0]
            .slice(0, 100) || '版本未知',
        )
      },
    ),
  )
}
