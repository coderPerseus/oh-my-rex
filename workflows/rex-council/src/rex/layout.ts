import { basename, join } from 'node:path'
import { existsSync, mkdirSync, realpathSync, rmSync } from 'node:fs'
import { current, root, read, save, message, type Layout, type Config } from '../storage'
import { agents, nativeCommand } from '../agents/registry'
import { findExecutables, resolveApps } from '../agents/discovery'
import { runRexCommand, getPaneInfo } from './client'
import { rexLimits } from '../limits'

export const nativeExec = 'pid=$$; (umask 077; echo "$pid" > "$1") || exit 1; shift; exec "$@"'
export const self = import.meta.path.startsWith('/$bunfs/')
  ? [realpathSync(process.execPath)]
  : [process.execPath, Bun.main]

async function wait<T>(folder: string, file: string) {
  for (let i = 0; i < rexLimits.readyAttempts; i++) {
    if (existsSync(join(folder, 'error.json')))
      throw Error(read<string[]>(join(folder, 'error.json'))[0])
    if (existsSync(join(folder, file))) return read<T>(join(folder, file))
    await Bun.sleep(rexLimits.readyIntervalMs)
  }
  throw Error('等待 ' + file + ' 超时')
}

export async function prepare(folder: string) {
  const plan = read<Layout>(join(folder, 'plan.json'))
  if (realpathSync('.') !== plan.cwd) throw Error('Rex 当前目录不符 · ' + process.cwd())
  const apps = resolveApps(plan.config, plan.cwd)
  for (const [agentName, exe] of Object.entries(apps)) {
    if (realpathSync(exe) !== realpathSync(plan.apps[agentName]))
      throw Error(
        agentName + ' Rex 入口不符 · ' + exe + ' / ' + plan.apps[agentName] + ' 请用 --path 指定',
      )
  }

  save(join(folder, 'verified.json'), true)
  return wait<Layout>(folder, 'layout.json')
}

function splitPosition(layout: Layout, index: number, columns: number) {
  if (index === 0) return { anchor: layout.bar, dir: 'above', ratio: 79 }
  const { agents } = layout.config
  if (index >= columns) return { anchor: layout.panes[agents[index - columns]], dir: 'below', ratio: 50 }
  const remaining = columns - index
  return {
    anchor: layout.panes[agents[index - 1]],
    dir: 'right',
    ratio: Math.round((100 * remaining) / (remaining + 1)),
  }
}

export async function launch(config: Config, cwd: string, fresh = false, separate = false) {
  const apps = resolveApps(config, cwd),
    rex = findExecutables('rex')[0]
  if (!rex) throw Error('找不到 Rex CLI，请安装 Rex.app')
  const run = (...args: string[]) => runRexCommand(rex, args)
  const parent = process.env.REX_BLOCK
  const sessionId =
    parent && !separate && config.mode !== 'direct'
      ? JSON.parse(await run('block', 'inspect', parent, '--json')).session_id
      : ''
  if (!fresh && existsSync(current)) {
    try {
      const layout = read<Layout>(current)
      if (
        layout.rex === rex &&
        layout.cwd === cwd &&
        (!sessionId || layout.session === sessionId) &&
        JSON.stringify([layout.config, layout.apps]) === JSON.stringify([config, apps]) &&
        (
          await Promise.all(
            [layout.bar, ...Object.values(layout.panes)].map((block) =>
              getPaneInfo(layout, block, 'process'),
            ),
          )
        ).every((info) => info.child?.pid)
      ) {
        await run('focus', '-s', layout.session, layout.bar)
        return layout
      }
    } catch {}
  }
  const stamp = new Date().toISOString().replace(/[:.]/g, '-') + '-' + crypto.randomUUID().slice(0, 5)
  const folder = join(root, 'runs', stamp)
  mkdirSync(folder, { recursive: true, mode: 0o700 })
  const title = 'Council Next · ' + basename(cwd) + ' ' + stamp.slice(-5)
  const layout: Layout = {
    session: sessionId,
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

  save(join(folder, 'plan.json'), layout)
  const opts = ['--json', '--cwd', cwd]
  const data = JSON.parse(
    await run(
      ...(sessionId
        ? ['window', 'new', '-s', sessionId, title]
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
  const win = sessionId ? data : data.initial_windows[0]
  layout.session = sessionId || data.session_id
  layout.window = win.window_id
  layout.bar = win.block_ids[0]
  const scope = ['-s', layout.session]
  try {
    await wait(folder, 'verified.json')
    rmSync(join(folder, 'verified.json'))
    await run('block', 'rename', ...scope, layout.bar, '提问')
    const names = config.agents,
      cols = names.length <= 3 ? names.length : Math.ceil(names.length / 2)
    for (const [i, agentName] of names.entries()) {
      const { anchor, dir, ratio } = splitPosition(layout, i, cols)
      const child =
        config.mode === 'direct'
          ? ['--shell=none', '--', ...self, '--internal', 'view', folder, agentName]
          : [
              '--interactive',
              '--',
              '/bin/sh',
              '-c',
              nativeExec,
              '_',
              join(folder, agentName + '.pid'),
              ...nativeCommand(agentName, apps[agentName], config.models[agentName]),
            ]
      const block = JSON.parse(
        await run(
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
      layout.panes[agentName] = block
      await run('block', 'rename', ...scope, block, agents[agentName].title)
    }
    save(join(folder, 'layout.json'), layout)
    await wait(folder, 'ready.json')
    for (const [name, block] of Object.entries(layout.panes)) {
      if (!(await getPaneInfo(layout, block, 'process')).child?.pid)
        throw Error(name + ' 面板未启动，请检查 CLI 版本和登录')
    }
    await run('focus', ...scope, layout.bar)
    save(current, layout)
    return layout
  } catch (e) {
    save(join(folder, 'error.json'), [message(e)])
    try {
      await run(
        ...(sessionId
          ? ['window', 'close', ...scope, layout.window]
          : ['session', 'kill', layout.session]),
      )
    } catch {
      console.error('请检查未完成的窗口 ' + layout.window)
    }
    throw e
  }
}
