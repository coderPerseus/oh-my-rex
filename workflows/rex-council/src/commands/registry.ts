export type Context = 'native' | 'direct' | 'busy'

type Definition = { hint: string; aliases?: string[]; argument?: 'required' | 'optional' }
const pause = { hint: '暂停本页全部 Agent  F6', aliases: ['stop'] }
const resume = { hint: '恢复已暂停的进程  F7', aliases: ['continue'] }
const help = { hint: '查看操作说明和当前目录' }
const shared = { pause, resume, help }

export const commands = {
  native: {
    ...shared,
    draft: { hint: '仅填入，手动回车', argument: 'optional' },
    send: { hint: '填入并提交', argument: 'optional' },
    to: { hint: '选择接收者', argument: 'optional' },
    all: { hint: '全部接收' },
    go: { hint: '提交待发送草稿' },
    done: { hint: '清除手动处理的标记' },
    raw: { hint: '透传给原生 CLI', argument: 'required' },
  },
  direct: {
    sum: { hint: '汇总上一轮回答', argument: 'optional' },
    retry: { hint: '重试失败项' },
    new: { hint: '清空对话上下文' },
    open: { hint: '打开问答记录' },
    tui: { hint: '打开原生发送页', aliases: ['tun'] },
    draft: { hint: '打开原生草稿页' },
    text: { hint: '跳过附件解析', argument: 'required' },
    help,
  },
  busy: { ...shared, cancel: { hint: '取消本轮，不可恢复  Ctrl+C' } },
} satisfies Record<Context, Record<string, Definition>>

type Name<C extends Context> = C extends Context ? keyof (typeof commands)[C] & string : never

type Handlers<C extends Context> = { [K in Name<C>]: (args: string) => void | Promise<void> }

function entries(context: Context): [string, Definition][] {
  return Object.entries(commands[context])
}

export function resolveCommand<C extends Context>(context: C, text: string) {
  const match = text.match(/^\/([a-z]+)(?:\s+([\s\S]*))?$/)
  if (!match) return
  const entry = entries(context).find(
    ([name, spec]) => name === match[1] || spec.aliases?.includes(match[1]),
  )
  if (!entry) return
  const [name, spec] = entry
  return { name: name as Name<C>, argument: match[2] || '', spec }
}

export async function dispatch<C extends Context>(context: C, text: string, handlers: Handlers<C>) {
  const command = resolveCommand(context, text)
  if (!command) return false
  const { name, argument, spec } = command
  if (!argument && spec.argument === 'required') throw Error('请补充 /' + name + ' 的内容')
  if (argument && !spec.argument) throw Error('/' + name + ' 不接受参数')
  await handlers[name](argument)
  return true
}

export function commandHelp(context: Context, cwd: string) {
  return [
    cwd,
    ...entries(context)
      .filter(([name]) => name !== 'help')
      .map(([name, spec]) => '/' + name + ' ' + spec.hint),
  ].join(' · ')
}

export function menu(context: Context, text: string, names: string[]) {
  if (/^@[a-z]*$/.test(text))
    return names
      .filter((name) => ('@' + name).startsWith(text))
      .map((name) => ['@' + name, '单次指定接收者'])
  if (!/^\/[a-z]*$/.test(text)) return []
  const items = entries(context).map(([name, spec]) => ['/' + name, spec.hint])
  if (text.length > 1)
    for (const [, spec] of entries(context))
      for (const alias of spec.aliases || []) items.push(['/' + alias, spec.hint])
  return items.filter(([name]) => name.startsWith(text))
}
