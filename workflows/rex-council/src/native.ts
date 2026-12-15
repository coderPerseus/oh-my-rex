import type { Layout } from './storage'
import { message } from './storage'
import { Controls, identity, nativePid, onExit } from './controls'
import { call, info, target } from './rex'
import { ConsoleUI } from './console'
export function select(spec: string, names: string[]) {
  const items = [
    ...new Set(
      spec
        .split(/[,，\s]+/)
        .filter(Boolean)
        .map((x) => x.replace(/^@/, '')),
    ),
  ]
  if (items.length === 1 && items[0] === 'all') return [...names]
  if (!items.length || items.some((x) => !names.includes(x))) throw Error('可选 ' + names)
  return items
}
export function blocked(screen: string) {
  return /yes, i (?:accept|trust)|do you trust|folder access|enter to (?:confirm|select|approve)|select login method|sign in with|choose login|bypass permissions mode:|confirm you trust|trust this (?:folder|directory)|allow access to|accept (?:the )?terms|登录方式|确认信任|信任此目录/i.test(
    screen.slice(-1600),
  )
}
export function echoed(before: string, after: string, text: string) {
  const norm = (s: string) => s.replace(/\s/g, '')
  const key = norm(text).slice(-16)
  return (
    !!key &&
    after !== before &&
    (norm(after).split(key).length > norm(before).split(key).length ||
      after.split(/\[pasted (?:text|content|image)|\[paste #/i).length >
        before.split(/\[pasted (?:text|content|image)|\[paste #/i).length)
  )
}
export class Native {
  active: string[]
  pending = new Map<string, string>()
  controls: Controls
  mode: string
  busy = false
  constructor(public l: Layout) {
    this.active = l.config.agents
    this.mode = l.config.mode
    this.controls = new Controls(l)
  }
  check(n: string) {
    const block = this.l.panes[n]
    const pid = nativePid(this.l, n)
    const id = pid + ' ' + identity(pid, true)
    if (
      !info(this.l, block, 'modes').modes.some(
        (x: { number: number; set: boolean }) => x.number === 2004 && x.set,
      )
    )
      throw Error('输入框未就绪')
    const screen = call(this.l.rex, ['capture', ...target(this.l, block), '--trim'])
    if (blocked(screen)) throw Error('请先完成启动选择')
    return { id, screen }
  }
  async deliver(n: string, text: string, submit: boolean, epoch = this.controls.epoch) {
    const args = target(this.l, this.l.panes[n])
    const guard = () => {
      if (this.controls.paused || epoch !== this.controls.epoch) throw Error('已中断')
    }
    try {
      guard()
      const before = this.check(n)
      if (text) {
        if (this.pending.has(n)) throw Error('已有草稿，请先 /go 或 /done')
        if (/[\x00-\x08\x0b-\x1f\x7f-\x9f]/.test(text)) throw Error('含控制字符')
        call(this.l.rex, ['send', ...args], '\x1b[200~' + text + '\x1b[201~')
        for (let i = 0; i < 12; i++) {
          await Bun.sleep(i ? 100 : 280)
          const screen = call(this.l.rex, ['capture', ...args, '--trim'])
          if (echoed(before.screen, screen, text)) {
            if (blocked(screen)) throw Error('请先完成启动选择')
            this.pending.set(n, before.id)
            break
          }
        }
        if (!this.pending.has(n)) throw Error('未确认填入，请检查')
      }
      if (!submit) return '已填入'
      // Let a queued pause interrupt the operation before sending the return key.
      await Bun.sleep(10)
      guard()
      const after = this.check(n)
      if (this.pending.get(n) !== after.id || after.id !== before.id) throw Error('进程变化')
      if (text && !echoed(before.screen, after.screen, text)) throw Error('内容变化')
      this.pending.delete(n)
      try {
        call(this.l.rex, ['send-key', ...args, 'enter'])
      } catch {
        return '回车状态未知，请检查，勿重复发送'
      }
      return '已按回车'
    } catch (e) {
      return '未回车 · ' + message(e)
    }
  }
  async handle(raw: string, ui: ConsoleUI) {
    const names = this.l.config.agents
    let text = raw.trim(),
      dest = this.active,
      submit = this.mode === 'send'
    if (!text) return
    if (/^\/(pause|stop|resume|continue)$/.test(text)) {
      ui.handler.key(/^\/(pause|stop)$/.test(text) ? 'pause' : 'resume')
      return
    }
    if (this.busy) throw Error('投递中，请稍候')
    if (text === '/help') {
      ui.refresh(this.l.cwd + ' · /to 选人 · @名称 单发 · /go 提交 · /done 清标记 · /raw 透传')
      return
    }
    if (text === '/all') {
      this.active = names
      ui.refresh('已全选')
      return
    }
    if (text === '/to' || text.startsWith('/to ')) {
      this.active =
        text === '/to'
          ? ((await ui.choose(
              '本页接收者',
              names.map((id) => ({ id, label: id })),
              this.active,
              true,
            )) ?? this.active)
          : select(text.slice(4), names)
      ui.refresh('接收者 ' + this.active)
      return
    }
    if (text === '/done') {
      this.pending.clear()
      ui.refresh('已清除待提交标记，输入框内容保留')
      return
    }
    if (text === '/draft' || text === '/send') {
      this.mode = text.slice(1)
      ui.refresh('已切换')
      return
    }
    if (this.controls.paused) throw Error('暂停中，请先 F7')
    if (text === '/go') {
      dest = [...this.pending.keys()]
      text = ''
      submit = true
      if (!dest.length) throw Error('没有待提交草稿')
    } else {
      const prefix = text.match(/^\/(draft|send|raw)\s+([\s\S]+)$/)
      if (prefix) {
        if (prefix[1] !== 'raw') submit = prefix[1] === 'send'
        text = prefix[2]
      } else if (/^\/(?:[a-zA-Z-]*)(?:\s|$)/.test(text)) throw Error('未知或不完整指令，透传请用 /raw')
      if (text.startsWith('@') && prefix?.[1] !== 'raw') {
        const match = text.match(/^@([^\s]+)\s+([\s\S]+)$/)
        if (!match) throw Error('请输入 @名称 问题')
        dest = select(match[1], names)
        text = match[2]
      }
    }
    this.busy = true
    ui.refresh('投递中…')
    try {
      const results = await Promise.all(
        dest.map(async (n) => n + ' ' + (await this.deliver(n, text, submit))),
      )
      ui.refresh(results.join(' · '))
    } finally {
      this.busy = false
    }
  }
}
export function native(l: Layout) {
  const app = new Native(l),
    c = app.controls
  const ui: ConsoleUI = new ConsoleUI({
    context: () => 'native',
    names: l.config.agents,
    title: () =>
      [
        c.paused ? '已暂停' : '',
        app.mode === 'send' ? '直接发送' : '仅填入',
        app.active.join(','),
        app.pending.size ? '待提交 ' + [...app.pending.keys()] : '',
        '完整权限',
        l.cwd,
      ]
        .filter(Boolean)
        .join('  ·  '),
    key: (a) => {
      if (a === 'interrupt') {
        c.epoch++
        ui.refresh('已清空底栏，未提交的原生草稿保留')
        return
      }
      ui.refresh(a === 'pause' || (a === 'toggle' && !c.paused) ? c.pause() : c.resume())
    },
    submit: (text) => {
      app.handle(text, ui).catch((e) => {
        if (!ui.editor.getText()) ui.set(text)
        ui.refresh(message(e))
      })
    },
  })
  onExit(() => {
    c.releaseOnExit()
    ui.stop()
  })
  ui.start()
}
