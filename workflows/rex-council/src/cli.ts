import { parseArgs } from 'node:util'
import { join } from 'node:path'
import { mkdirSync, statSync, realpathSync } from 'node:fs'
import { agents } from './agents/registry'
import {
  findExecutables,
  resolveInterpreter,
  resolveApps,
  probeVersion,
  rexApp,
} from './agents/discovery'
import { loadConfig, validateConfig, modes } from './config'
import { discoveryLimits } from './limits'
import { dirname } from 'node:path'
import { root, configPath, save, message, type Config } from './storage'
import { prepare, launch } from './rex/layout'
import { native } from './native'
import { ConsoleUI } from './console'
import { direct, view } from './direct'

async function choose(config: Config) {
  if (!process.stdin.isTTY) throw Error('请选择交互终端')
  const ui = new ConsoleUI({
    context: () => 'direct',
    names: [],
    title: () => '',
    key: () => {},
    submit: () => {},
  })
  try {
    ui.start()
    const names = await ui.choose(
      '选择 Agent · 完整权限 · 共用目录可并发写入',
      Object.entries(agents).map(([id, a]) => {
        const path = findExecutables(id, config.paths[id])[0]
        return {
          id,
          label: a.title + '   ' + (path || '未安装') + '  ' + (config.models[id] || ''),
          disabled: !path,
        }
      }),
      config.agents,
      true,
    )
    if (!names) return false
    const mode = await ui.choose(
      '启动模式',
      Object.entries(modes).map(([id, label]) => ({ id, label })),
      [config.mode],
      false,
    )
    if (!mode) return false
    config.agents = [
      ...config.agents.filter((agentName) => names.includes(agentName)),
      ...names.filter((agentName) => !config.agents.includes(agentName)),
    ]
    config.mode = mode[0] as Config['mode']
    return true
  } finally {
    ui.stop()
  }
}

async function startPanel(args: string[]) {
  const [, role, folder, agentName] = args
  try {
    if (role === 'view') return await view(folder, agentName)
    const layout = await prepare(folder)
    if (layout.config.mode === 'direct') direct(layout)
    else native(layout)
    save(join(folder, 'ready.json'), [process.pid])
    return
  } catch (e) {
    save(join(folder, 'error.json'), [message(e)])
    throw e
  }
}

export function parseCli(argv: string[], readConfig = loadConfig) {
  const args = [...argv]
  const fresh = args.length > 0
  const flags = [
    'list',
    'doctor',
    'pick',
    'config',
    'direct',
    'send',
    'tui',
    'tun',
    'draft',
    'fill',
    'new',
    'save',
    'help',
  ] as const
  if (flags.some((f) => f === args[0])) args[0] = '--' + args[0]
  const { values: options, positionals } = parseArgs({
    args,
    allowPositionals: true,
    options: {
      ...(Object.fromEntries(flags.map((f) => [f, { type: 'boolean' }])) as Record<
        (typeof flags)[number],
        { type: 'boolean' }
      >),
      agents: { type: 'string' },
      model: { type: 'string', multiple: true },
      path: { type: 'string', multiple: true },
    },
  })
  if (options.help) return { command: 'help' } as const
  if (positionals.length > 1) throw Error('只接受一个目录')
  const config = readConfig()
  if (options.agents !== undefined) config.agents = options.agents.split(',').map((x) => x.trim())
  const draft = options.draft || options.fill
  const send = options.send || (!draft && (options.tui || options.tun))
  if ([draft, send, options.direct].filter(Boolean).length > 1) throw Error('请指定一种模式')
  if (draft) config.mode = 'draft'
  if (send) config.mode = 'send'
  if (options.direct) config.mode = 'direct'
  for (const [items, map] of [
    [options.model, config.models],
    [options.path, config.paths],
  ] as const) {
    for (const spec of items || []) {
      const idx = spec.indexOf('='),
        name = spec.slice(0, idx),
        value = spec.slice(idx + 1)
      if (idx < 1 || !Object.hasOwn(agents, name)) throw Error('请使用 agent=值')
      if (value) map[name] = value
      else delete map[name]
    }
  }

  validateConfig(config)
  let command: 'doctor' | 'list' | 'save' | 'launch' = 'launch'
  if (options.doctor) command = 'doctor'
  else if (options.list) command = 'list'
  else if (options.config || options.save) command = 'save'
  return {
    command,
    config,
    pick: options.config || options.pick,
    dir: positionals[0],
    fresh,
    separate: !!options.new,
  }
}

function entrySource(executable: string, override?: string) {
  if (override) return '指定'
  if (!executable) return ''
  if (executable === rexApp) return 'App'
  return process.env.PATH?.split(':').includes(dirname(executable)) ? 'PATH' : '本机'
}

async function describeAgent(name: string, config: Config, doctor: boolean) {
  const paths = findExecutables(name, config.paths[name])
  const executable = paths[0]
  let status = '缺失 ' + (config.paths[name] || '')
  if (executable) {
    try {
      resolveInterpreter(executable)
      const flag = name === 'rex' ? 'version' : '--version'
      status = doctor ? await probeVersion(executable, undefined, flag) : '可用'
    } catch (error) {
      status = message(error)
    }
  }
  return [
    config.agents.includes(name) ? '●' : '○',
    name.padEnd(9),
    status,
    config.models[name],
    entrySource(executable, config.paths[name]),
    paths.join(' · 其他入口 '),
  ]
    .filter(Boolean)
    .join('  ')
}

async function printList(config: Config, doctor: boolean) {
  console.log('完整权限 · ' + modes[config.mode] + ' · 登录状态未知')
  const names = [...Object.keys(agents), 'rex']
  const { concurrency } = discoveryLimits
  for (let index = 0; index < names.length; index += concurrency) {
    const batch = names.slice(index, index + concurrency)
    const rows = await Promise.all(batch.map((name) => describeAgent(name, config, doctor)))
    console.log(rows.join('\n'))
  }
}

async function main(args: string[]) {
  if (args[0] === '--internal') return startPanel(args)
  const options = parseCli(args)
  if (options.command === 'help') {
    console.log(
      'council-next [direct|tui|draft|config|pick|list|doctor] [目录] [--agents claude,codex,pi] [--model pi=ID] [--path pi=/绝对路径] [--new] [--save]\n完整权限 · 多个 Agent 可同时写入目录。底栏 / 查看命令。',
    )
    return
  }
  const { command, config, pick, dir, fresh, separate } = options
  if (command === 'list' || command === 'doctor') return printList(config, command === 'doctor')
  if (pick && !(await choose(config))) return
  const workspace = join(root, 'workspace')
  if (!dir) mkdirSync(workspace, { recursive: true, mode: 0o700 })
  const cwd = realpathSync(dir || (config.mode !== 'direct' && fresh ? '.' : workspace))
  if (!statSync(cwd).isDirectory()) throw Error('目录不存在')
  resolveApps(validateConfig(config), cwd)
  if (command === 'save') {
    save(configPath, config)
    console.log('已保存 ' + configPath)
    return
  }
  if (!process.env.REX_BLOCK) Bun.spawnSync(['/usr/bin/open', '-g', '-a', 'Rex'])
  const layout = await launch(config, cwd, fresh, separate)
  console.log('Rex ⌘K · ' + layout.title + ' · ' + layout.cwd + ' · 完整权限')
}
if (import.meta.main)
  main(process.argv.slice(2)).catch((e) => {
    console.error('Council · ' + message(e))
    process.exitCode = 1
  })
