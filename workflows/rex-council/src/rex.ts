import { basename, join } from 'node:path'
import { existsSync, mkdirSync, realpathSync, rmSync } from 'node:fs'
import { current, root, read, save, message, type Layout, type Config } from './storage'
import { agents, command, find, envFor, resolveApps } from './agents'

export const self = import.meta.path.startsWith('/$bunfs/')
  ? [realpathSync(process.execPath)]
  : [process.execPath, Bun.main]
export function call(exe: string, args: string[], input?: string) {
  const p = Bun.spawnSync([exe, ...args], {
    stdin: input === undefined ? 'ignore' : Buffer.from(input),
    stdout: 'pipe',
    stderr: 'pipe',
    timeout: 8000,
  })
  if (!p.success) throw Error(p.stderr.toString().trim() || 'Rex 无响应 · ' + args[0])
  return p.stdout.toString().trim()
}
export const target = (l: Layout, b: string) => ['-s', l.session, '-b', b]
export function info(l: Layout, b: string, method: string) {
  return JSON.parse(call(l.rex, ['block', 'call', ...target(l, b), method, '{}']))
}
async function wait<T>(folder: string, file: string) {
  for (let i = 0; i < 600; i++) {
    if (existsSync(join(folder, 'error.json')))
      throw Error(read<string[]>(join(folder, 'error.json'))[0])
    if (existsSync(join(folder, file))) return read<T>(join(folder, file))
    await Bun.sleep(50)
  }
  throw Error('等待 ' + file + ' 超时')
}
export async function prepare(folder: string) {
  const plan = read<Layout>(join(folder, 'plan.json'))
  if (realpathSync('.') !== plan.cwd) throw Error('Rex 当前目录不符 · ' + process.cwd())
  const apps = resolveApps(plan.config, plan.cwd)
  const paths: Record<string, string> = {}
  for (const [n, exe] of Object.entries(apps)) {
    if (realpathSync(exe) !== realpathSync(plan.apps[n]))
      throw Error(n + ' Rex 入口不符 · ' + exe + ' / ' + plan.apps[n] + ' 请用 --path 指定')
    paths[n] = envFor(exe, plan.cwd)
  }
  save(join(folder, 'verified.json'), paths)
  return wait<Layout>(folder, 'layout.json')
}
export async function launch(config: Config, cwd: string, fresh = false, separate = false) {
  const apps = resolveApps(config, cwd),
    rex = find('rex')[0]
  if (!rex) throw Error('找不到 Rex CLI，请安装 Rex.app')
  const run = (...args: string[]) => call(rex, args)
  const parent = process.env.REX_BLOCK
  const sid =
    parent && !separate && config.mode !== 'direct'
      ? JSON.parse(run('block', 'inspect', parent, '--json')).session_id
      : ''
  if (!fresh && existsSync(current)) {
    try {
      const l = read<Layout>(current)
      if (
        l.rex === rex &&
        l.cwd === cwd &&
        (!sid || l.session === sid) &&
        JSON.stringify([l.config, l.apps]) === JSON.stringify([config, apps]) &&
        [l.bar, ...Object.values(l.panes)].every((b) => info(l, b, 'process').child?.pid)
      ) {
        run('focus', '-s', l.session, l.bar)
        return l
      }
    } catch {
      /* stale session */
    }
  }
  const stamp = new Date().toISOString().replace(/[:.]/g, '-') + '-' + crypto.randomUUID().slice(0, 5)
  const folder = join(root, 'runs', stamp)
  mkdirSync(folder, { recursive: true, mode: 0o700 })
  const title = 'Council Next · ' + basename(cwd) + ' ' + stamp.slice(-5)
  const l: Layout = {
    session: sid,
    bar: '',
    window: '',
    panes: {},
    title,
    config,
    cwd,
    folder,
    apps,
    rex,
  }
  save(join(folder, 'plan.json'), l)
  const opts = ['--json', '--cwd', cwd]
  const data = JSON.parse(
    run(
      ...(sid
        ? ['window', 'new', '-s', sid, title]
        : ['new', title, '--window', config.mode === 'direct' ? 'Council' : 'TUI · 广播']),
      '--interactive',
      ...opts,
      '--',
      ...self,
      '--internal',
      'bar',
      folder,
    ),
  )
  const win = sid ? data : data.initial_windows[0]
  l.session = sid || data.session_id
  l.window = win.window_id
  l.bar = win.block_ids[0]
  const scope = ['-s', l.session]
  try {
    const paths = await wait<Record<string, string>>(folder, 'verified.json')
    rmSync(join(folder, 'verified.json'))
    run('block', 'rename', ...scope, l.bar, '提问')
    const names = config.agents,
      cols = names.length <= 3 ? names.length : Math.ceil(names.length / 2)
    for (const [i, n] of names.entries()) {
      const anchor = i === 0 ? l.bar : l.panes[names[i < cols ? i - 1 : i - cols]]
      const [dir, ratio] =
        i === 0
          ? ['above', 79]
          : i < cols
            ? ['right', Math.round((100 * (cols - i)) / (cols - i + 1))]
            : ['below', 50]
      const child =
        config.mode === 'direct'
          ? ['--shell=none', '--', ...self, '--internal', 'view', folder, n]
          : [
              '--interactive',
              '--',
              '/bin/sh',
              '-c',
              'umask 077; export PATH="$1"; echo $$ > "$2"; shift 2; exec "$@"',
              '_',
              paths[n],
              join(folder, n + '.pid'),
              ...command(n, apps[n], config.models[n]),
            ]
      const b = JSON.parse(
        run(
          'split',
          ...scope,
          '-b',
          anchor,
          '--focus=false',
          '--split',
          String(dir),
          '--ratio',
          String(ratio),
          ...opts,
          ...child,
        ),
      ).block_ids[0]
      l.panes[n] = b
      run('block', 'rename', ...scope, b, agents[n].title)
    }
    save(join(folder, 'layout.json'), l)
    await wait(folder, 'ready.json')
    for (const [name, b] of Object.entries(l.panes)) {
      if (!info(l, b, 'process').child?.pid) throw Error(name + ' 面板未启动，请检查 CLI 版本和登录')
    }
    run('focus', ...scope, l.bar)
    save(current, l)
    return l
  } catch (e) {
    save(join(folder, 'error.json'), [message(e)])
    try {
      run(...(sid ? ['window', 'close', ...scope, l.window] : ['session', 'kill', l.session]))
    } catch {
      console.error('请检查未完成的窗口 ' + l.window)
    }
    throw e
  }
}
