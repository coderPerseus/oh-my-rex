import { parseArgs } from 'node:util'
import { join } from 'node:path'
import { mkdirSync, statSync, realpathSync } from 'node:fs'
import { agents, load, validate, version, find, interpreter, resolveApps, modes } from './agents'
import { root, configPath, save, message, type Config } from './storage'
import { prepare, launch } from './rex'
import { native } from './native'
import { ConsoleUI } from './console'
import { direct, view } from './direct'
process.umask(0o077)
async function choose(c: Config) {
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
        const path = find(id, c.paths[id])[0]
        return {
          id,
          label: a.title + '   ' + (path || '未安装') + '  ' + (c.models[id] || ''),
          disabled: !path,
        }
      }),
      c.agents,
      true,
    )
    if (!names) return false
    const mode = await ui.choose(
      '启动模式',
      Object.entries(modes).map(([id, label]) => ({ id, label })),
      [c.mode],
      false,
    )
    if (!mode) return false
    c.agents = [
      ...c.agents.filter((n) => names.includes(n)),
      ...names.filter((n) => !c.agents.includes(n)),
    ]
    c.mode = mode[0] as Config['mode']
    return true
  } finally {
    ui.stop()
  }
}
async function main(args: string[]) {
  if (args[0] === '--internal') {
    const [, role, folder, n] = args
    try {
      if (role === 'view') return await view(folder, n)
      const l = await prepare(folder)
      if (l.config.mode === 'direct') direct(l)
      else native(l)
      save(join(folder, 'ready.json'), [process.pid])
      return
    } catch (e) {
      save(join(folder, 'error.json'), [message(e)])
      throw e
    }
  }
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
  const { values: v, positionals: p } = parseArgs({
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
  if (v.help) {
    console.log(
      'council-next [direct|tui|draft|config|pick|list|doctor] [目录] [--agents claude,codex,pi] [--model pi=ID] [--path pi=/绝对路径] [--new] [--save]\n完整权限 · 多个 Agent 可同时写入目录。底栏 / 查看命令。',
    )
    return
  }
  if (p.length > 1) throw Error('只接受一个目录')
  const c = load()
  if (v.agents !== undefined) c.agents = v.agents.split(',').map((x) => x.trim())
  const selected = [
    v.direct && 'direct',
    (v.send || (!(v.draft || v.fill) && (v.tui || v.tun))) && 'send',
    (v.draft || v.fill) && 'draft',
  ].filter(Boolean)
  if (selected.length > 1) throw Error('请指定一种模式')
  if (selected.length) c.mode = selected[0] as Config['mode']
  for (const [items, map] of [
    [v.model, c.models],
    [v.path, c.paths],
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
  validate(c)
  if (v.list || v.doctor) {
    console.log('完整权限 · ' + modes[c.mode] + ' · 登录状态未知')
    const names = [...Object.keys(agents), 'rex']
    for (let i = 0; i < names.length; i += 3) {
      const rows = await Promise.all(
        names.slice(i, i + 3).map(async (n) => {
          const paths = find(n, c.paths[n]),
            exe = paths[0]
          let status = '缺失 ' + (c.paths[n] || '')
          if (exe) {
            try {
              interpreter(exe)
              status = v.doctor
                ? await version(exe, 4000, n === 'rex' ? 'version' : '--version')
                : '可用'
            } catch (e) {
              status = message(e)
            }
          }
          return [
            c.agents.includes(n) ? '●' : '○',
            n.padEnd(9),
            status,
            c.models[n] || '',
            c.paths[n]
              ? '指定'
              : exe?.startsWith('/Applications/Rex.app/')
                ? 'App'
                : exe && process.env.PATH?.split(':').includes(exe.slice(0, exe.lastIndexOf('/')))
                  ? 'PATH'
                  : exe
                    ? '本机'
                    : '',
            paths.join(' · 其他入口 '),
          ]
            .filter(Boolean)
            .join('  ')
        }),
      )
      console.log(rows.join('\n'))
    }
    return
  }
  if ((v.config || v.pick) && !(await choose(c))) return
  const workspace = join(root, 'workspace')
  if (!p.length) mkdirSync(workspace, { recursive: true })
  const cwd = realpathSync(p[0] || (c.mode !== 'direct' && fresh ? '.' : workspace))
  if (!statSync(cwd).isDirectory()) throw Error('目录不存在')
  resolveApps(validate(c), cwd)
  if (v.config || v.save) {
    save(configPath, c)
    console.log('已保存 ' + configPath)
    return
  }
  if (!process.env.REX_BLOCK) Bun.spawnSync(['/usr/bin/open', '-g', '-a', 'Rex'])
  const l = await launch(c, cwd, fresh, !!v.new)
  console.log('Rex ⌘K · ' + l.title + ' · ' + l.cwd + ' · 完整权限')
}
main(process.argv.slice(2)).catch((e) => {
  console.error('Council · ' + message(e))
  process.exitCode = 1
})
