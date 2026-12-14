import {
  accessSync,
  constants,
  statSync,
  realpathSync,
  existsSync,
  openSync,
  readSync,
  closeSync,
} from 'node:fs'
import { join, isAbsolute, dirname } from 'node:path'
import { execFile } from 'node:child_process'
import { home, configPath, read, clean, type Config } from './storage'
type Agent = { title: string; flags: string[]; batch: (out: string) => string[]; sub?: string }
export const agents: Record<string, Agent> = {
  claude: {
    title: 'Claude Code',
    flags: ['--dangerously-skip-permissions'],
    batch: () => ['-p', '--output-format', 'text', '--no-session-persistence'],
  },
  codex: {
    title: 'Codex',
    sub: 'exec',
    flags: ['--dangerously-bypass-approvals-and-sandbox', '--dangerously-bypass-hook-trust'],
    batch: (o) => ['--ephemeral', '--skip-git-repo-check', '-o', o, '-'],
  },
  pi: { title: 'Pi', flags: ['--approve'], batch: () => ['-p', '--no-session'] },
  omp: {
    title: 'Oh My Pi',
    flags: ['--auto-approve', '--approval-mode=yolo'],
    batch: () => ['-p', '--no-session'],
  },
  gemini: {
    title: 'Gemini',
    flags: ['--yolo', '--skip-trust'],
    batch: () => ['-p', '请处理标准输入中的请求。'],
  },
  opencode: { title: 'OpenCode', sub: 'run', flags: ['--auto'], batch: () => [] },
  kimi: { title: 'Kimi Code', flags: ['--yolo'], batch: () => ['-p'] },
}
export const modes = {
  direct: '汇总问答 · 并行执行',
  send: '原生 TUI · 填入并提交',
  draft: '原生 TUI · 仅填入',
}
export function command(name: string, exe: string, model?: string, out?: string) {
  const a = agents[name]
  return [
    exe,
    ...(out && a.sub ? [a.sub] : []),
    ...a.flags,
    ...(model ? ['--model', model] : []),
    ...(out ? a.batch(out) : []),
  ]
}
export function validate(c: Config) {
  if (
    !Array.isArray(c.agents) ||
    !c.agents.length ||
    new Set(c.agents).size !== c.agents.length ||
    c.agents.some((n) => typeof n !== 'string' || !Object.hasOwn(agents, n))
  )
    throw Error('请选择不重复的 Agent · ' + Object.keys(agents))
  if (typeof c.mode !== 'string' || !Object.hasOwn(modes, c.mode))
    throw Error('模式可选 direct / send / draft')
  for (const [kind, items] of Object.entries({ models: c.models, paths: c.paths })) {
    if (!items || typeof items !== 'object' || Array.isArray(items)) throw Error('无效配置 ' + kind)
    for (const [k, v] of Object.entries(items)) {
      if (
        !Object.hasOwn(agents, k) ||
        typeof v !== 'string' ||
        !v.trim() ||
        v.startsWith('-') ||
        /[\x00-\x1f\x7f]/.test(v) ||
        (kind === 'paths' && !isAbsolute(v))
      )
        throw Error('无效 ' + kind + ' · ' + k)
    }
  }
  return c
}
export function load() {
  const old = join(home, '.config/rex-council/config.json')
  const file = existsSync(configPath) ? configPath : old
  const c = existsSync(file) ? read<Partial<Config>>(file) : {}
  const available = Object.keys(agents).filter((n) => find(n, c.paths?.[n]).length)
  const preferred = available.filter((n) => ['pi', 'claude', 'codex'].includes(n))
  return validate({
    agents:
      c.agents ?? (preferred.length ? preferred : available.length ? available.slice(0, 3) : ['codex']),
    mode: c.mode ?? 'direct',
    models: c.models ?? {},
    paths: c.paths ?? {},
  })
}
export const rexApp = '/Applications/Rex.app/Contents/Helpers/Rex Server.rex/Contents/MacOS/rex'
export function directories(cwd = process.cwd(), path = process.env.PATH || '') {
  const extra = [
    '.local/bin',
    '.bun/bin',
    '.opencode/bin',
    '.kimi-code/bin',
    '.local/share/fnm/aliases/default/bin',
    '.nvm/current/bin',
  ].map((d) => join(home, d))
  const dirs = new Set<string>()
  for (const d of [
    ...path.split(':'),
    ...extra,
    '/opt/homebrew/bin',
    '/usr/local/bin',
    '/usr/bin',
    '/bin',
  ]) {
    if (!isAbsolute(d) || d.includes('\n')) continue
    try {
      const dir = realpathSync(d)
      if (
        dir !== cwd &&
        dir !== process.cwd() &&
        (!dir.startsWith(cwd + '/') ||
          extra.includes(d) ||
          d.startsWith('/usr/') ||
          d.startsWith('/opt/'))
      )
        dirs.add(dir)
    } catch {}
  }
  return [...dirs]
}
export function find(n: string, override?: string, dirs = directories()) {
  const seen = new Set<string>(),
    result: string[] = []
  for (const p of override
    ? [override]
    : [...dirs.map((d) => join(d, n)), ...(n === 'rex' ? [rexApp] : [])]) {
    try {
      if (!isAbsolute(p) || !statSync(p).isFile()) continue
      accessSync(p, constants.X_OK)
      const real = realpathSync(p)
      if (!override && real.startsWith(process.cwd() + '/') && process.cwd() !== home) continue
      if (!seen.has(real)) {
        seen.add(real)
        result.push(p)
      }
    } catch {}
  }
  return result
}
export function interpreter(path: string, dirs = directories()) {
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
  const exe = isAbsolute(name) ? find('', name)[0] : find(name, undefined, dirs)[0]
  if (!exe) throw Error('缺少解释器 ' + name + ' · ' + path)
  return exe
}
export function resolveApps(c: Config, cwd: string) {
  const dirs = directories(cwd),
    apps: Record<string, string> = {}
  for (const n of c.agents) {
    const paths = find(n, c.paths[n], dirs)
    if (!paths.length)
      throw Error('未找到可执行入口 ' + n + ' ' + (c.paths[n] || '') + ' · council-next config 调整')
    interpreter(paths[0], dirs)
    apps[n] = paths[0]
  }
  return apps
}
export function envFor(path: string, cwd: string) {
  const dirs = directories(cwd),
    runtime = interpreter(path, dirs)
  return [...new Set([...(runtime ? [dirname(runtime)] : []), ...dirs])].join(':')
}
export function version(path: string, timeout = 4000, flag = '--version') {
  return new Promise<string>((done) =>
    execFile(
      path,
      [flag],
      {
        timeout,
        killSignal: 'SIGKILL',
        maxBuffer: 16384,
        cwd: home,
        env: { ...process.env, PATH: envFor(path, process.cwd()) },
      },
      (e, out, err) =>
        done(
          e
            ? e.killed
              ? '超时或输出过长'
              : '探测失败 ' + e.code
            : clean(out || err)
                .split('\n')[0]
                .slice(0, 100) || '版本未知',
        ),
    ),
  )
}
