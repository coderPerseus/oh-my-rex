import { message, type Layout, type Config } from './storage'
import { NativeControls, identity, nativePid, onExit } from './controls'
import { getPaneInfo, runRexCommand, paneTarget } from './rex/client'
import { ConsoleUI, controlMessage } from './console'
import { parseRecipients } from './commands/recipients'
import { dispatch, commandHelp, resolveCommand } from './commands/registry'
import { rexLimits } from './limits'

type Receipt = { state: 'draft' | 'submitted' | 'unknown' } | { state: 'skipped'; reason: string }

function receiptMessage(receipt: Receipt) {
  switch (receipt.state) {
    case 'submitted':
      return '已按回车'
    case 'draft':
      return '已填入'
    case 'unknown':
      return '回车状态未知，请检查，勿重复发送'
    case 'skipped':
      return '未回车 · ' + receipt.reason
  }
}

export function blocked(screen: string) {
  return /yes, i (?:accept|trust)|do you trust|folder access|enter to (?:confirm|select|approve)|select login method|sign in with|choose login|bypass permissions mode:|confirm you trust|trust this (?:folder|directory)|allow access to|accept (?:the )?terms|登录方式|确认信任|信任此目录/i.test(
    screen.slice(-rexLimits.screenTail),
  )
}

export function echoed(before: string, after: string, text: string) {
  const norm = (s: string) => s.replace(/\s/g, '')
  const key = norm(text).slice(-rexLimits.echoTail)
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
  controls: NativeControls
  mode: Exclude<Config['mode'], 'direct'>
  busy = false
  constructor(public layout: Layout) {
    this.active = layout.config.agents
    this.mode = layout.config.mode === 'send' ? 'send' : 'draft'
    this.controls = new NativeControls(layout)
  }

  async verifyPaneReady(agentName: string) {
    const block = this.layout.panes[agentName]
    const pid = await nativePid(this.layout, agentName)
    const id = pid + ' ' + identity(pid, true)
    const { modes } = await getPaneInfo(this.layout, block, 'modes')
    if (!modes.some((mode) => mode.number === 2004 && mode.set)) throw Error('输入框未就绪')
    const screen = await runRexCommand(this.layout.rex, [
      'capture',
      ...paneTarget(this.layout, block),
      '--trim',
    ])
    if (blocked(screen)) throw Error('请先完成启动选择')
    return { id, screen }
  }

  async deliver(
    agentName: string,
    text: string,
    submit: boolean,
    epoch = this.controls.epoch,
  ): Promise<Receipt> {
    const args = paneTarget(this.layout, this.layout.panes[agentName])
    const guard = () => {
      if (this.controls.paused || epoch !== this.controls.epoch) throw Error('已中断')
    }
    try {
      guard()
      const before = await this.verifyPaneReady(agentName)
      if (text) {
        if (this.pending.has(agentName)) throw Error('已有草稿，请先 /go 或 /done')
        if (/[\x00-\x08\x0b-\x1f\x7f-\x9f]/.test(text)) throw Error('含控制字符')
        guard()
        await runRexCommand(this.layout.rex, ['send', ...args], '\x1b[200~' + text + '\x1b[201~')
        for (let i = 0; i < rexLimits.echoAttempts; i++) {
          await Bun.sleep(i ? rexLimits.echoIntervalMs : rexLimits.firstEchoMs)
          const screen = await runRexCommand(this.layout.rex, ['capture', ...args, '--trim'])
          if (echoed(before.screen, screen, text)) {
            if (blocked(screen)) throw Error('请先完成启动选择')
            this.pending.set(agentName, before.id)
            break
          }
        }
        if (!this.pending.has(agentName)) throw Error('未确认填入，请检查')
      }
      if (!submit) return { state: 'draft' }
      await Bun.sleep(10)
      guard()
      const after = await this.verifyPaneReady(agentName)
      if (this.pending.get(agentName) !== after.id || after.id !== before.id) throw Error('进程变化')
      if (text && !echoed(before.screen, after.screen, text)) throw Error('内容变化')
      guard()
      this.pending.delete(agentName)
      try {
        await runRexCommand(this.layout.rex, ['send-key', ...args, 'enter'])
      } catch {
        return { state: 'unknown' }
      }
      return { state: 'submitted' }
    } catch (e) {
      return { state: 'skipped', reason: message(e) }
    }
  }

  private async broadcast(ui: ConsoleUI, text: string, submit: boolean, raw = false) {
    if (this.controls.paused) throw Error('暂停中，请先 F7')
    let targets = this.active
    if (!text) {
      targets = [...this.pending.keys()]
      if (!targets.length) throw Error('没有待提交草稿')
    } else if (!raw && text.startsWith('@')) {
      const match = text.match(/^@([^\s]+)\s+([\s\S]+)$/)
      if (!match) throw Error('请输入 @名称 问题')
      targets = parseRecipients(match[1], this.layout.config.agents)
      text = match[2]
    }
    this.busy = true
    ui.refresh('投递中…')
    try {
      const results = await Promise.all(
        targets.map(async (name) => name + ' ' + receiptMessage(await this.deliver(name, text, submit))),
      )
      ui.refresh(results.join(' · '))
    } finally {
      this.busy = false
    }
  }

  async handle(raw: string, ui: ConsoleUI) {
    const text = raw.trim()
    if (!text) return
    const names = this.layout.config.agents
    const command = resolveCommand('native', text)
    if (this.busy && command?.name !== 'pause' && command?.name !== 'resume' && command?.name !== 'help')
      throw Error('投递中，请稍候')
    const modeOrSend = (mode: 'send' | 'draft', body: string) => {
      if (body) return this.broadcast(ui, body, mode === 'send')
      this.mode = mode
      ui.refresh('已切换')
    }
    const handled = await dispatch('native', text, {
      pause: () => ui.handler.key('pause'),
      resume: () => ui.handler.key('resume'),
      help: () => ui.refresh(commandHelp('native', this.layout.cwd)),
      draft: (body) => modeOrSend('draft', body),
      send: (body) => modeOrSend('send', body),
      all: () => {
        this.active = names
        ui.refresh('已全选')
      },
      to: async (spec) => {
        if (spec) this.active = parseRecipients(spec, names)
        else
          this.active =
            (await ui.choose(
              '本页接收者',
              names.map((id) => ({ id, label: id })),
              this.active,
              true,
            )) ?? this.active
        ui.refresh('接收者 ' + this.active)
      },
      done: () => {
        this.pending.clear()
        ui.refresh('已清除待提交标记，输入框内容保留')
      },
      go: () => this.broadcast(ui, '', true),
      raw: (body) => this.broadcast(ui, body, this.mode === 'send', true),
    })
    if (handled) return
    if (/^\/[a-zA-Z-]*(?:\s|$)/.test(text)) throw Error('未知或不完整指令，透传请用 /raw')
    return this.broadcast(ui, text, this.mode === 'send')
  }
}

export function native(layout: Layout) {
  const app = new Native(layout),
    controls = app.controls
  const ui: ConsoleUI = new ConsoleUI({
    context: () => 'native',
    names: layout.config.agents,
    title: () =>
      [
        controls.paused ? '已暂停' : '',
        app.mode === 'send' ? '直接发送' : '仅填入',
        app.active.join(','),
        app.pending.size ? '待提交 ' + [...app.pending.keys()] : '',
        '完整权限',
        layout.cwd,
      ]
        .filter(Boolean)
        .join('  ·  '),
    key: (action) => {
      if (action === 'interrupt') {
        controls.epoch++
        ui.refresh('已清空底栏，未提交的原生草稿保留')
        return
      }
      void controls.change(action).then((result) => ui.refresh(controlMessage(result)))
    },
    submit: (text) => {
      app.handle(text, ui).catch((e) => {
        if (!ui.editor.getText()) ui.set(text)
        ui.refresh(message(e))
      })
    },
  })
  onExit(() => {
    controls.releaseOnExit()
    ui.stop()
  })
  ui.start()
}
